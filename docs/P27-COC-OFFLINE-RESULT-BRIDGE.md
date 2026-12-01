# P27 — Liaison des résultats hors ligne à la CUP OF CHAMPION

## Décision d'architecture

**Aucun résultat COC hors ligne ne doit modifier le classement officiel sur la seule base d'un `fixtureId` envoyé par le navigateur.** La file locale et les preuves D1 sont contrôlées par le client ; elles ne constituent pas une autorité sportive.

Le raccordement doit conserver la règle produit :
- un match avec exactement un participant humain peut être joué hors ligne ; les autres joueurs sont des joueurs du système ;
- à partir de deux participants humains dans le même match, Internet est obligatoire ;
- cette règle dépend des participants réels du match, pas du type de club.

## État vérifié dans le dépôt

- `src/offline-match-outbox.js` conserve actuellement `matchId`, le résultat personnel et des statistiques individuelles. Il ne conserve ni identifiant de fixture officielle, ni score collectif domicile/extérieur, ni identité des deux clubs.
- `src/online-account-client.js` envoie ces éléments à `POST /api/offline-match-submissions`.
- `src/cloudflare/offline-match-submission-repository.js` enregistre une preuve D1 en `pending_review`. L'acceptation promeut actuellement la preuve vers la carrière individuelle via `D1PlayerCareerRepository`.
- `server/competition-store.js` possède séparément les fixtures officielles et la méthode `recordFixtureResult`, qui exige notamment un identifiant de salle et applique les règles de résultat de la compétition.
- `server/index.js` utilise le store JSON de compétition ; le Worker Cloudflare utilise D1. Aucun dépôt D1 de compétition ni pont transactionnel entre ces deux autorités n'est présent dans cette version.

Conséquence : ajouter simplement `fixtureId` au payload de la file locale serait insuffisant et permettrait au client de tenter d'associer une preuve à une rencontre qu'il ne contrôle pas.

## Architecture cible avant activation

1. **Affectation officielle préalable.** Le serveur de compétition attribue au joueur une fixture éligible et émet un identifiant d'affectation opaque, à usage unique, lié côté serveur au joueur, à la fixture, aux deux clubs, à la saison et à une date d'expiration.
2. **Contrôle de l'éligibilité hors ligne.** L'affectation est créée uniquement si le match est officiellement prévu, si le joueur est autorisé à représenter l'un des deux clubs et si le serveur confirme qu'un seul humain participera. Aucun second participant humain ne peut rejoindre cette affectation hors ligne.
3. **Preuve minimale du résultat.** Le client conserve l'identifiant d'affectation, l'identifiant local de match et le rapport de score complet. Les noms de clubs ou le résultat individuel ne servent jamais à déterminer l'affiche officielle.
4. **Validation serveur.** À la reconnexion, le serveur vérifie l'affectation, son propriétaire, son expiration, l'état encore ouvert de la fixture, la participation humaine unique, l'identité des clubs et l'absence de rejeu. Une affectation ne peut être consommée qu'une fois.
5. **Autorité sportive unique.** Le résultat accepté est appliqué à la fixture par une seule autorité transactionnelle. Le classement, les qualifications et le tableau éliminatoire sont recalculés par le moteur officiel, jamais par le navigateur.
6. **Idempotence et reprise.** Une répétition du même envoi retourne le résultat déjà enregistré. Une affectation consommée, expirée, annulée ou déjà clôturée ne peut pas déplacer une autre fixture.
7. **Revue des preuves.** Les preuves suspectes ou incomplètes restent en attente de revue et ne changent aucun classement officiel.

## Choix technique à trancher par l'implémentation

Le Worker D1 et le store JSON Node de compétition sont deux systèmes distincts. Avant d'ouvrir les endpoints de résultat, il faut choisir et tester une seule stratégie d'autorité :
- migrer l'état des compétitions et le calcul officiel vers D1, afin que l'affectation, la consommation de preuve et la mise à jour du classement puissent être coordonnées côté serveur ; ou
- faire du serveur Node de compétition l'autorité pour les fixtures et fournir au Worker une intégration serveur-à-serveur authentifiée, avec idempotence et reprise explicites.

Il ne faut pas maintenir deux copies modifiables du classement officiel ni accepter une synchronisation navigateur-vers-serveur comme preuve suffisante.

## Tests de sécurité et de cohérence requis

- un joueur ne peut pas soumettre une affectation appartenant à un autre joueur ;
- un identifiant de fixture inventé ou une affectation expirée est refusé ;
- une fixture déjà terminée ou reportée ne peut pas être consommée ;
- deux humains dans le même match rendent l'affectation hors ligne invalide ;
- une deuxième soumission identique est idempotente ;
- deux soumissions concurrentes ne peuvent pas enregistrer deux scores ;
- un rejet de revue ne change ni le classement COC ni le tableau ;
- un résultat de groupe ne peut contenir ni prolongation ni tirs au but ;
- un résultat éliminatoire nul au terme du temps réglementaire doit respecter la chaîne prolongation puis tirs au but ;
- le résultat accepté met à jour exactement une fixture, ses classements et, si nécessaire, le tour suivant.

## Statut

Cette étape documente le contrat de sécurité et le choix d'architecture nécessaire. **Le raccordement fonctionnel n'est pas activé** : la file locale, l'API D1 et le store de compétition ne partagent pas encore une autorité de fixture. Les classements COC ne doivent donc pas être présentés comme synchronisés par les matchs COC hors ligne.

## Progrès de l'intégration des matchs officiels en ligne

Le serveur de match Node sait déjà rattacher un salon à une fixture officielle via `competitionFixtureId`. À la finalisation, il transmet le score réglementaire et, pour une phase éliminatoire COC, sépare les buts de prolongation à partir des événements horodatés par période. Le store COC applique ensuite les règles de phase et met à jour le classement ou le tableau.

Une protection supplémentaire empêche désormais d'ouvrir deux salons non finalisés pour la même fixture. Le verrou reste actif si un salon est passé en fin de match mais que sa finalisation officielle a échoué ; il est libéré lorsque le résultat du salon est enregistré avec succès. Les tests couvrent également le crédit d'un match de groupe nul dans les deux classements du groupe.

Cette intégration concerne les salons autoritaires en ligne. Elle ne change pas le statut des résultats COC joués entièrement hors ligne : leur affectation officielle et leur validation serveur restent à construire selon l'architecture décrite plus haut.


## Résultat des tirs au but : cohérence du vainqueur

Le moteur de compétition refuse déjà un résultat éliminatoire COC à égalité après prolongation tant qu'un score de tirs au but décisif n'est pas fourni. Le gestionnaire de salon transmet ce score au store officiel lorsqu'il est présent et valide.

Une correction complémentaire aligne désormais le résultat du match et les conséquences carrière sur ce vainqueur : si le score du match reste à égalité mais que les tirs au but départagent les clubs, le résultat public du salon indique le club gagnant et les joueurs reçoivent une victoire ou une défaite dans leur historique carrière. Le score de jeu reste distinct du score de la séance.

**Limite fonctionnelle conservée :** l'interface et la séquence interactive de tirs au but (choix du tireur, direction/hauteur du tir, action du gardien, alternance des tentatives et mort subite) ne sont pas encore implémentées. Le champ serveur ne doit pas être considéré comme une séance jouable. Aucun score de tirs au but ne doit être fabriqué par le client ou par le moteur de match ordinaire.


## Renforcement des tests de frontière (décembre 2026)

- Le salon COC ne finalise pas une fixture si le score de tirs au but est lui-même à égalité ; le résultat reste non validé et la fixture reste disponible pour une reprise contrôlée.
- Un score de tirs au but injecté dans un salon sans fixture COC n'est pas exposé comme vainqueur et ne transforme pas un match nul ordinaire en victoire.
- La file hors ligne ignore les champs d'autorité que le client pourrait tenter d'ajouter (fixtureId, compétition, clubs, score collectif ou nombre de participants humains). Elle ne conserve que le rapport individuel normalisé et étiqueté non vérifié.

Ces tests renforcent la frontière de confiance, mais ne remplacent pas l'affectation opaque côté serveur décrite plus haut. Ils ne rendent donc pas les résultats COC hors ligne officiels.
