# P27 — Candidatures de sponsoring

## Parcours V1

Les joueurs humains et les clubs contrôlés par un compte peuvent déposer une candidature auprès d'une marque du catalogue. La candidature contient un instantané des indicateurs construits côté serveur :

- Joueur : carrière et matchs finalisés côté serveur.
- Club : résultats officiels de championnat reconstruits depuis les archives de compétitions.
- La division est déterminée depuis l'inscription réelle du joueur ou le club possédé ; elle n'est pas acceptée depuis le client.
- Le type de candidature est limité à un contrat personnel pour un joueur, ou principal/secondaire pour un club.

## Cycle de vie actuel

1. Dépôt authentifié de la candidature.
2. Conservation persistante de la candidature et de ses justificatifs.
3. Consultation par le candidat dans `GET /api/sponsorships`.
4. Retrait possible tant que la candidature est en attente.

Une candidature répétée vers le même sponsor pour le même bénéficiaire et le même type de contrat est idempotente. Les candidatures ne réservent aucun budget et ne créent aucun contrat.

## Routes

- `POST /api/sponsorships/applications` — body : `{ "applicantType": "club" | "player", "clubId?": "...", "sponsorId": "...", "contractType": "club-main" | "club-secondary" | "player-personal" }`.
- `POST /api/sponsorships/applications/:id/withdraw` — retrait par le bénéficiaire propriétaire.
- `GET /api/sponsorships` — renvoie aussi les candidatures du compte et de ses clubs.

## Limites explicites

- Pas de score global de réputation ni de seuil d'accès inventé.
- Pas de montant demandé par le client.
- Pas de génération automatique d'offre, de négociation, ni de contrat à la suite d'une candidature.
- La décision sponsor et les règles d'évaluation autonomes constituent l'étape suivante ; les montants et pondérations doivent être calibrés avant activation.

## Décision et offre

Le service interne `reviewApplication` permet à un opérateur sponsor autorisé par la couche appelante d'approuver ou de refuser une candidature. Cette méthode n'est pas exposée en route publique tant que l'autorisation administrative dédiée n'est pas configurée.

Une offre peut être liée à une candidature approuvée. Le service vérifie le sponsor, la division, le bénéficiaire et le type de contrat. La création de l'offre ne réserve pas de budget ; seule son acceptation réserve le montant fixe et l'enveloppe de bonus, puis crée le contrat. Une offre refusée ou expirée ne consomme pas de budget et remet la candidature au statut approuvé.

États : `pending`, `withdrawn`, `approved`, `rejected`, `offered`, `contracted`.


## Revue administrative des candidatures

La décision sponsor est exposée uniquement sur la route protégée
`POST /api/admin/sponsorships/applications/:id/review`. Elle exige le
`P27_ADMIN_TOKEN` configuré (au moins 32 octets) dans l'en-tête
`Authorization: Bearer …`. Sans secret configuré, la route renvoie
`503 ADMIN_TOKEN_NOT_CONFIGURED`; un jeton absent ou invalide renvoie
`401 ADMIN_UNAUTHORIZED`. La comparaison du secret réutilise la comparaison
à temps constant déjà employée par les autres routes administratives.

Le corps accepte `decision: "approved" | "rejected"` et une note facultative
de 240 caractères maximum. L'identité de revue est attribuée côté serveur
(`p27-admin`) et ne peut pas être fournie par le client. Une approbation ne
crée aucun contrat et ne réserve aucun budget : une offre explicite reste
nécessaire, puis le bénéficiaire doit l'accepter.


La file administrative est consultable via
`GET /api/admin/sponsorships/applications`, protégée par le même jeton.
Par défaut, elle retourne les candidatures `pending`. Le paramètre
`status` accepte `pending`, `withdrawn`, `approved`, `rejected`,
`offered`, `contracted` ou `all`. La réponse ne contient que les
candidatures et leurs preuves déjà enregistrées côté serveur.
