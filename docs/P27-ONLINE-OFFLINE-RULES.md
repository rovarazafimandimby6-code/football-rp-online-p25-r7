# P27 V1 — règles Online / Offline

## Modes de match
Les trois entrées de match sont Saison, Coupe et Match amical. Chacune peut être jouée hors ligne ou en ligne selon les participants humains réels.

## Connexion
- Un seul humain participant au match : connexion facultative ; les autres postes sont occupés par les joueurs du système.
- Deux humains ou plus participant réellement au même match : connexion Internet obligatoire.
- La présence d'humains dans un effectif ou un club ne rend pas le match en ligne obligatoire. Un humain indisponible est simplement écarté de la composition du match.
- Un joueur humain ne peut pas participer simultanément à deux matchs. Le serveur bloque la seconde entrée en recherchant le compte et l'identifiant du footballeur carrière dans toutes les salles actives, y compris lorsqu'il est déconnecté temporairement, contrôlé par le système ou remplacé et placé sur le banc. La réservation est libérée à la fin du match.

## Univers partagé
Les clubs et joueurs du système appartiennent au même univers persistant en ligne et hors ligne. Les effectifs ne sont pas dupliqués selon le mode. Les clubs continuent de fonctionner et les joueurs du système complètent les postes non occupés.

## Disponibilité humaine
États : disponible, occupé, indisponible et déconnecté. Un joueur indisponible ou absent ne bloque jamais son club ni un match amical contre ce club.

## Déconnexion pendant un match en ligne
1. Dès que la déconnexion est détectée, le système prend temporairement le contrôle du footballeur humain avec des capacités réduites, sans bonus artificiel.
2. Le délai de reconnexion est de 15 secondes.
3. Si le joueur revient avant la fin du délai, il reprend son avatar et le contrôle humain.
4. À expiration du délai, un joueur du système le remplace. La sélection privilégie le même poste et un niveau comparable.
5. Le joueur humain qui revient après remplacement est rétabli sur le banc ; il peut demander sa réentrée selon les règles normales de substitution et de réentrée.
6. Le match continue sans interruption. L'interface signale discrètement le relais, le compte à rebours et le remplacement.

Le délai de détection d'une connexion perdue (heartbeat) reste distinct de la fenêtre de reconnexion de 15 secondes.

## Hors ligne
Un joueur seul peut jouer Saison, Coupe et Match amical contre les joueurs du système sans connexion. Les données locales sont enregistrées même sans accès au serveur. Les fonctions nécessitant des données serveur récentes restent indisponibles jusqu'au retour de la connexion.

## Synchronisation et intégrité
- Mettre les résultats et changements locaux en attente dans une file persistante.
- Synchroniser automatiquement au retour d'Internet.
- Dédupliquer les opérations à l'aide d'identifiants uniques.
- Vérifier les versions et conflits avant application.
- Ne jamais écraser une progression locale plus récente avec un instantané serveur ancien.
- Conserver un historique limité de sauvegardes de sécurité.
- Les résultats officiels partagés et classements sont actualisés après validation serveur.

## Équilibrage et comportement
Les joueurs du système respectent leur poste, leurs attributs, leur niveau, leur forme et leur fatigue. Le relais temporaire d'un avatar déconnecté utilise les capacités réduites déjà prévues ; le remplaçant permanent suit les capacités normales de son profil système. Les remplacements privilégient le même poste et évitent les déséquilibres artificiels.

## Déconnexions abusives
Enregistrer les abandons et déconnexions répétées. Prévoir des sanctions progressives en cas d'abus avéré, sans pénaliser automatiquement une coupure réseau occasionnelle ni attribuer une défaite sans validation du résultat.

## États d'interface
Afficher sobrement : Connecté, Hors ligne, Synchronisation en attente, Disponible, Occupé, Indisponible, Déconnecté, Contrôle temporaire par le système, Reconnexion et Remplacé.

## Évolution
La V1 privilégie la disponibilité des matchs malgré une faible population humaine. Le matchmaking et la proportion d'humains peuvent évoluer avec la communauté sans séparer les univers Online et Offline.

## Statut d'implémentation
Ce document décrit la cible produit. Le module src/match-connectivity.js formalise les règles de connectivité, de disponibilité et de sélection d'une réserve. server/room-manager.js gère le relais temporaire, le remplacement après expiration du délai et le blocage serveur d'une double participation par compte ou identifiant de carrière.

La synchronisation du profil cosmétique dispose d'une file locale persistante dans src/player-sync-outbox.js et d'un coordinateur dans src/profile-sync-coordinator.js. Les demandes de vidage simultanées sont maintenant regroupées en une seule livraison par onglet ; un échec libère le verrou pour permettre une nouvelle tentative.

Les résultats des matchs solo hors ligne sont désormais copiés dans src/offline-match-outbox.js après l'enregistrement local de la carrière et des statistiques de saison. La file persiste sur l'appareil, attribue un identifiant d'opération conforme au format accepté par le serveur (16 à 128 caractères alphanumériques, tirets ou tirets bas), déduplique par joueur et match, borne les statistiques et conserve les tentatives avec temporisation exponentielle. Le statut de joueur du match (`playerOfMatch`) est conservé dans la preuve et transmis à la carrière officielle uniquement après acceptation de la revue. La sélection des opérations à transmettre est filtrée par l'identifiant du joueur et le compte actuellement lié ; les événements portent explicitement la source « offline-unverified ». Un échec de stockage de la file ne bloque pas la fin du match local et est signalé dans les diagnostics.

Les événements de carrière finalisés par l'autorité de match disposent d'une file serveur persistante et d'une livraison HMAC vers le Worker D1, avec reprise différée et déduplication.

Limite importante : cette file serveur concerne les résultats finalisés par l'autorité en ligne. Elle ne prouve pas encore la validation ni la remontée des résultats d'une carrière jouée entièrement hors ligne. La transmission authentifiée de la file locale est désormais raccordée à un registre D1 de preuves en attente (`pending_review`), via `POST /api/offline-match-submissions`. Le compte et l'identité du joueur sont vérifiés, l'identifiant d'opération rend l'envoi idempotent et le client ne retire la ligne locale qu'après accusé durable. Cela ne rend pas le score officiel : aucune donnée envoyée par le client hors ligne ne modifie les totaux, classements ou récompenses. Une revue interne est maintenant implémentée : le secret `P27_ADMIN_TOKEN` protège la liste et la décision d'acceptation/rejet. La décision d'acceptation est enregistrée de façon conditionnelle avant la promotion vers la carrière officielle, afin de rendre les décisions acceptation/rejet mutuellement exclusives en cas de requêtes concurrentes. La promotion appelle la repository de carrière officielle, qui déduplique par joueur et identifiant de match. Si cette écriture échoue temporairement après l'enregistrement de la décision, il faut rejouer la même action `accept` avec le même `operationId` : une preuve déjà acceptée est alors repoussée vers la carrière officielle de façon idempotente. Le rejet n'insère pas de match canonique et ne peut pas remplacer une décision d'acceptation. Le secret doit être configuré côté hébergeur et jamais dans l'APK ou le code client. Cette procédure est une revue humaine, pas une détection automatique de triche. Les sanctions d'abandon et l'interface des modes restent également à réaliser ou vérifier.
