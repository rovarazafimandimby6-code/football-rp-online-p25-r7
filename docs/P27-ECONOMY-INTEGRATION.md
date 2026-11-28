# Football RP Online P27 V1 — économie, banque et sponsoring

## Architecture cible

Un système économique central, avec deux patrimoines strictement séparés :
- portefeuille personnel du joueur humain ;
- trésorerie du club.

Les paiements sont enregistrés côté serveur, idempotents et attribués à leur bénéficiaire. Les modules ne doivent pas créer de soldes parallèles.

## Ordre d'intégration

1. Consolider les comptes et le grand livre joueur/club.
2. Relier récompenses, salaires, primes et revenus des compétitions.
3. Relier les opérations du mercato et leurs indemnités.
4. Ajouter le catalogue, les contrats et le cycle de vie des sponsors.
5. Ajouter les comptes bancaires, l'épargne et les crédits.
6. Ajouter les écrans DLS mobile-first.
7. Simuler l'économie sur les 156 clubs et vérifier les flux.

## Décisions validées

- Une seule monnaie : les pièces.
- Portefeuille joueur et trésorerie club séparés.
- Les salaires et primes contractuelles sont payés par le club.
- Les récompenses individuelles vont au joueur ; les récompenses collectives vont au club.
- Les clubs humains et ceux du système suivent les mêmes règles économiques.
- Répartition du budget de sponsoring : 60 % clubs, 25 % joueurs, 15 % compétitions/événements.
- Versements fixes de sponsoring : 30 % à l'activation, 40 % à mi-saison, 30 % en fin de saison.
- Les bonus de sponsoring sont payés séparément après validation côté serveur.
- Les joueurs du système ne possèdent pas de compte bancaire personnel ni de sponsoring individuel en V1.
- L'interface doit rester visuelle, courte et inspirée des conventions UX de DLS ; la complexité reste côté serveur.

## Catalogue sponsor P27 V1

Sponsors accessibles (D1 à D5) : Orange, Airtel, Decathlon, Puma, Ford, Coca-Cola, MAVOKA, TELOZA, KAVERO, AXION.

Sponsors rares (D1/D2) : Nike, Adidas, Samsung, Emirates, Red Bull.

Types de contrats : sponsor principal de club, sponsor secondaire de club, sponsor personnel de joueur humain, sponsor d'événement/compétition.

## Paramètres à ne pas figer avant simulation

- Montants de départ du joueur et du nouveau club.
- Budgets totaux et budgets individuels des sponsors.
- Capacités de contrats par sponsor.
- Montants fixes et bonus par division/type.
- Durées et limites de contrats non encore confirmées.
- Taux d'épargne et de crédit, plafonds, durées et critères chiffrés.
- Seuils de santé financière et ratios de masse salariale.

Les valeurs 1 000 pièces (joueur), 100 000 pièces (club D5) et 475 000 pièces (budget sponsor agrégé) sont des hypothèses de travail à simuler, pas des valeurs finales verrouillées.

## Règles de paiement et de sécurité

- Identifiants uniques pour contrats, échéances et transactions.
- Réservation du budget sponsor à la signature, après validation du budget disponible.
- Paiement d'une échéance au plus une fois, y compris après redémarrage/reprise.
- Validation serveur des objectifs avant paiement des bonus.
- Journal d'audit des paiements, annulations et résiliations.
- Aucun transfert libre de pièces entre joueurs.
- Aucun découvert et aucun solde négatif.
- Pas de remboursement de prêt par un nouveau prêt.
- Les économies ne sont pas saisies automatiquement pour rembourser un crédit sans consentement contractuel explicite.

## UX cible

- Banque accessible depuis le portefeuille de pièces et la gestion financière du club.
- Sponsoring accessible depuis Carrière et la gestion du club.
- Banque : Mon compte, Épargne, Emprunter, Historique.
- Sponsoring : Mes sponsors, Propositions, Objectifs, Historique.
- Une action principale par écran ; soldes, montants, dates et coûts visibles.
- Aucun écran de comptabilité complexe dans le parcours courant.

## État technique

Le dépôt contient déjà un grand livre de trésorerie des clubs, un suivi de contrats sponsor simple, des paiements programmés, des prêts club, ainsi que le suivi des salaires et indemnités de transfert. Le travail P27 V1 doit étendre ces mécanismes plutôt que créer un second système financier.

Le module `server/p27-sponsorship-rules.js` contient les règles validées du catalogue, de répartition budgétaire et des trois échéances fixes. Il ne signe pas encore de contrat et ne déclenche aucun paiement réel.

Le portefeuille personnel actuel est encore représenté par le solde de progression du joueur ; son rapprochement avec le grand livre central reste une étape d'intégration à effectuer avec migration et tests de non-régression.
