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

Le catalogue P27 V1 comprend 25 marques réparties en cinq niveaux commerciaux de cinq sponsors chacun : 18 marques réelles (72 %) et 7 marques fictives (28 %).

- Niveau 1 — Local : Orange, Airtel, Decathlon, MAVOKA, TELOZA.
- Niveau 2 — Régional : Puma, Ford, Coca-Cola, Pepsi, KAVERO.
- Niveau 3 — National : Nike, Adidas, Samsung, Visa, AXION.
- Niveau 4 — International : Spotify, Sony, DHL, Emirates, VEYRA.
- Niveau 5 — Mondial : Mastercard, Toyota, Red Bull, AUREON, STRIVEX.

Les niveaux décrivent la portée commerciale du sponsor, pas une division sportive. Les cinq niveaux sont référencés dans toutes les divisions D1 à D5 ; les seuils de réputation qui débloqueront progressivement les offres restent à calibrer et ne sont pas inventés dans cette étape.

Types de contrats : sponsor principal de club, sponsor secondaire de club, sponsor personnel de joueur humain, sponsor d'événement/compétition.

Cycle d'offre intégré côté service serveur : création d'une invitation avec montant fixe, enveloppe de bonus, dates de contrat et date limite de réponse ; acceptation atomique avec réservation du budget et création du contrat ; refus idempotent ; expiration automatique au règlement économique ; consultation filtrée par bénéficiaire. Une offre refusée ou expirée ne réserve aucune pièce. Une acceptation répétée renvoie le même contrat sans nouveau paiement ni nouvelle réservation. L'API authentifiée expose la liste via `GET /api/sponsorships` et les décisions via `POST /api/sponsorships/offers/{id}/accept` ou `/decline`, avec contrôle du bénéficiaire (joueur connecté ou club géré). La création autonome des invitations n'est pas encore raccordée au monde des sponsors.

Les dates et montants d'une offre doivent être fournis explicitement. Le service ne fabrique pas de prix, de durée ou de seuil de réputation. La lecture d'une réputation de carrière et les seuils qui débloquent les niveaux commerciaux restent à raccorder à un système de réputation autoritaire avant d'activer la génération autonome d'offres. Les contre-propositions et renouvellements restent à développer.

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

Le module `server/p27-sponsorship-rules.js` contient le catalogue de 25 sponsors (18 réels, 7 fictifs) organisé en cinq niveaux et les règles validées. `server/p27-sponsorship-service.js` gère la réservation des enveloppes, les invitations sponsor persistantes, leur acceptation/refus/expiration, les contrats, les paiements fixes 30/40/30, les bonus validés et le registre des financements d'événements. Le budget global est configuré par `P27_SPONSOR_PROGRAM_BUDGET` et reste à 0 par défaut : aucun contrat sponsor ne peut donc être signé avant validation d'une enveloppe réelle.

Le portefeuille joueur est raccordé à la progression dans les deux parcours :
- hors ligne, `src/p27-local-economy.js` relie le solde du profil, les salaires et les trésoreries de clubs ;
- côté serveur, `server/player-economy-service.js` importe une fois l'ancien portefeuille des contrats et crédite ensuite les événements de salaire avec des identifiants idempotents.

`server/economy-settlement-service.js` coordonne les paiements club-vers-joueur, les primes contractuelles validées, les récompenses collectives, les primes de compétition et la billetterie. Les opérations transverses sont journalisées et peuvent être reprises après une interruption. Le serveur exécute une réconciliation périodique et expose un audit d'intégrité économique réservé à l'administration.

Dans le parcours local, les indemnités de transfert sont débitées du nouveau club et créditées à l'ancien club ; elles ne sont plus retirées du portefeuille personnel. Les salaires sont débités du club employeur avant le crédit au joueur.

## Limites et validations restantes

- Les montants de départ restent à simuler ; les valeurs historiques 250 pièces de progression et 2 500 pièces de portefeuille de carrière sont fusionnées lors de la migration locale, sans décider le montant définitif de départ P27.
- Les anciens soldes de clubs servent de soldes d'ouverture du nouveau registre local. Les anciennes dépenses salariales des saisons passées ne sont pas reconstituées automatiquement.
- Les montants de récompenses, primes contractuelles, billetterie et sponsoring ne sont pas encore calibrés sur les 156 clubs. Les fonctions de règlement existent, mais les barèmes définitifs ne sont pas activés.
- Les paiements de sponsoring d'événement sont conservés dans un registre d'affectation ; le compte de trésorerie des compétitions reste à raccorder.
- Le catalogue est aligné sur 25 sponsors (18 réels, 7 fictifs) en cinq niveaux. Le cycle invitation/acceptation/refus/expiration est intégré au service serveur. La réputation autoritaire, les seuils de déblocage, les contre-propositions et les renouvellements restent à raccorder/développer.
- Le parcours de banque (épargne, crédits, remboursements) et les écrans financiers finaux ne sont pas encore intégrés.
- Les modifications sont sur une branche de travail. Aucun déploiement, migration distante ou APK de production n'a été lancé.


## Banque centrale — première intégration technique

Le service `server/p27-bank-service.js` introduit CAPITAL ONEIR comme registre bancaire central. Les comptes courants restent adossés aux soldes faisant autorité (portefeuille de progression du joueur et trésorerie du club) ; le registre bancaire conserve séparément l'épargne et l'historique des opérations.

Fonctions actuellement raccordées :
- consultation du solde courant et de l'épargne du joueur ;
- consultation des comptes d'épargne des clubs gérés par le joueur ;
- dépôts et retraits pour joueur et club ;
- journal d'opérations idempotent, reprise des opérations interrompues et audit d'intégrité ;
- accès API authentifié et contrôle de propriété pour les comptes de club.

Les intérêts d'épargne et les crédits restent désactivés : les taux, durées, plafonds, critères d'éligibilité, réserve bancaire et règles de défaut n'ont pas encore été validés par simulation. Le service ne promet donc aucun rendement et ne crée aucune dette implicite. Les taxes détaillées restent hors V1 ; aucune retenue fiscale non approuvée n'est appliquée.

La première interface locale CAPITAL ONEIR est maintenant accessible depuis le compteur de pièces et le résumé de carrière. Elle permet les dépôts/retraits joueur et, lorsqu'un club est associé à la carrière, les dépôts/retraits de sa trésorerie. L'écran présente aussi les mouvements récents et indique clairement que crédits et intérêts sont désactivés. La présentation finale Emprunter/Épargne/Historique reste à perfectionner.


Le parcours hors ligne utilise également `src/p27-local-bank.js` : le portefeuille local et la trésorerie locale des clubs sont les comptes courants de référence, tandis que l'épargne est conservée séparément. Le raccourci du solde de pièces ouvre l'écran CAPITAL ONEIR ; un accès complémentaire est présent dans le résumé de carrière. Les dépôts et retraits locaux sont journalisés et protégés contre les doubles opérations.

Le chargement du registre local vérifie désormais l'intégrité croisée des comptes, opérations et mouvements d'historique : chaque opération terminée doit posséder exactement son mouvement correspondant, chaque opération en attente doit rester sans mouvement final, les identifiants doivent être uniques et chaque opération doit référencer un compte existant. L'historique n'est plus tronqué indépendamment du journal des opérations, ce qui évite de rendre incohérents les anciens comptes après un grand nombre de mouvements. Des tests couvrent les historiques absents, falsifiés, les dates invalides et les comptes manquants. Cette validation porte sur le stockage local ; elle ne remplace pas encore le rapprochement avec le registre serveur.


**Limite de synchronisation à traiter avant une sortie en ligne :** le registre local d'épargne et le registre serveur sont deux stockages distincts. Les opérations hors ligne sont conservées sur l'appareil ; elles ne sont pas encore réconciliées avec le compte bancaire serveur lors de la synchronisation Google. Ne pas présenter l'épargne locale comme synchronisée entre appareils avant cette étape.


## Simulation économique — première couche de référence

Le module `server/p27-economy-simulation.js` et la commande `npm run simulate:p27:economy` ajoutent un audit déterministe du catalogue des 156 clubs avant de calibrer les flux de saison.

La première couche vérifie :
- l'unicité des identifiants et la présence exacte de 156 clubs ;
- les effectifs attendus par division (D1 16, D2 20, D3 24, D4 32, D5 64) ;
- les conférences D4 (2 × 16) et D5 (4 × 16) ;
- les budgets d'ouverture actuellement présents dans le catalogue, avec total, minimum, maximum et médiane par division ;
- la répartition 60/25/15 du budget sponsor fourni en entrée, sans activer de budget par défaut.

Exemple de lancement : `npm run simulate:p27:economy -- --sponsor-budget=475000`. Le montant passé en argument est une hypothèse de scénario, pas une approbation du budget sponsor de 475 000 pièces.

Cette étape n'est pas encore une simulation complète de saison : les salaires, primes, transferts, recettes de billetterie, renouvellements et risques de trésorerie restent exclus du rapport. Les budgets catalogués sont des soldes d'ouverture historiques du monde P27, pas les soldes de départ définitifs des nouveaux clubs. La prochaine couche doit brancher les contrats et événements réellement générés avant toute calibration des barèmes.


## Simulation des flux de trésorerie de saison

Le module `server/p27-season-cashflow-simulator.js` rejoue une liste d'événements économiques fournie en entrée sur les soldes d'ouverture du catalogue. Il ne génère aucun salaire, bonus, tarif de billet ou indemnité de transfert. Les montants doivent provenir d'un scénario explicitement construit ou d'événements émis par les services de jeu.

Catégories d'événements acceptées :
- recettes : `ticketing`, `sponsorship`, `competition-prize`, `transfer-income`, `other-income` ;
- dépenses : `salary`, `player-bonus`, `transfer-fee`, `operating-cost`, `other-expense`.

Chaque événement fournit un identifiant unique, un club, une catégorie, une direction cohérente, un montant entier positif et un horodatage entier. Les événements sont rejoués par ordre chronologique. Une dépense supérieure au solde disponible est marquée impayée et ne crée pas de découvert ni de prêt automatique ; les recettes ultérieures ne règlent pas automatiquement cette obligation.

Commandes : `npm run simulate:p27:cashflow -- --events=./scenario.json` pour un tableau JSON d'événements explicites, ou `npm run simulate:p27:cashflow -- --finance-store=./finance-store.json` pour rejouer une sauvegarde JSON du `ClubFinanceStore` (format version 1, lecture seule). Les deux options sont mutuellement exclusives. Sans fichier, le rapport donne l'état d'ouverture sans flux. Le rapport détaille la trésorerie, les recettes, les dépenses payées/impayées et les clubs à risque, par club et par division. Les catégories existantes du grand livre sont converties vers les catégories du simulateur ; les écritures de prêt sont refusées tant que la politique de crédit n'est pas validée.

Cette simulation est un moteur de relecture de scénario, pas encore un générateur complet de saison. Elle doit ensuite consommer les événements réels de match, de contrats, de transferts, de billetterie et de sponsoring ; les règles de crédit, d'intérêts et de recouvrement restent désactivées jusqu'à validation.



## Audit de synchronisation — portefeuille, carrière et banque (29/11/2026)

La revue du code de synchronisation confirme plusieurs protections déjà présentes :
- `src/player-sync-outbox.js` conserve les instantanés en attente dans un stockage local, avec identifiants d'opération, séquences ordonnées, limite de taille/capacité et validation stricte de l'état persisté ;
- une réponse serveur ne peut acquitter que la première opération en attente ; un accusé de réception hors ordre ou une révision serveur plus ancienne est refusé ;
- `reconcileRemote()` conserve les changements locaux en attente et refuse une révision distante plus ancienne lorsque la file est vide ;
- `src/profile-sync-coordinator.js` bloque l'envoi si le compte connecté ne correspond pas à l'identité locale du joueur ;
- la file de carrière serveur conserve les matchs finalisés, applique des délais de reprise et permet de rejouer un envoi après perte d'accusé de réception sans dupliquer les totaux de carrière.

**Frontière fonctionnelle à ne pas confondre :** la file `PlayerSyncOutbox` accepte actuellement des instantanés de profil, carrière, progression et statistiques de saison. Elle ne constitue pas, à elle seule, un journal de transactions économiques joueur/club ou bancaires. La synchronisation des matchs finalisés est un parcours distinct. Il ne faut donc pas annoncer que chaque mouvement de pièces, salaire, indemnité, dépôt ou retrait bancaire est synchronisé et réconcilié entre appareils.

### Points de clôture avant activation multi-appareils

1. Définir un journal économique portable avec identifiants idempotents par transaction, compte source/destination, montant, devise, horodatage et état de règlement ; le solde distant doit rester autoritaire en ligne.
2. Ajouter une file dédiée aux opérations économiques hors ligne, sans les convertir en simples instantanés de solde. Une opération déjà acceptée côté serveur doit être reconnue comme doublon lors d'une reprise.
3. Définir une règle explicite de conflit : ne jamais remplacer un solde serveur plus récent par un instantané local ancien ; conserver les opérations locales non acquittées jusqu'à résolution.
4. Raccorder séparément l'épargne CAPITAL ONEIR locale au registre bancaire serveur. Tant que ce raccordement n'existe pas, l'épargne locale reste propre à l'appareil.
5. Tester les scénarios de coupure réseau, redémarrage, double envoi, changement de compte Google, deux appareils hors ligne simultanément et réponse serveur perdue après validation.
6. Ajouter un audit de rapprochement qui compare les écritures et signale les écarts ; ne jamais corriger silencieusement un écart en modifiant le solde.

**État de cette étape :** revue statique des modules et tests existants uniquement. Aucun nouveau protocole de transaction économique multi-appareils n'est déclaré implémenté ici ; les points ci-dessus restent des travaux requis avant d'activer cette promesse en production.


## File dédiée de synchronisation économique hors ligne — première brique (29/11/2026)

Le module `src/economic-sync-outbox.js` ajoute une file locale dédiée aux **faits économiques**, distincte de `PlayerSyncOutbox` et de ses instantanés de profil/carrière. Une opération contient un identifiant idempotent, le compte Google propriétaire, le type de propriétaire (joueur/club), le bénéficiaire, une séquence locale, un horodatage, des métadonnées et une ou deux écritures en pièces. Une opération à deux écritures doit être équilibrée en montant, avec un débit et un crédit sur deux comptes distincts.

Protections présentes dans cette première brique :
- stockage durable local et validation stricte à la relecture ;
- identifiants d'opération uniques, séquences ordonnées, limite de capacité et taille maximale ;
- devise unique `coins`, montants entiers positifs et catégories économiques autorisées ;
- blocage de l'envoi si le compte connecté ne correspond pas au compte qui a créé l'opération ;
- envoi séquentiel, accusé de réception lié à l'identifiant exact et à une révision serveur strictement croissante ;
- refus des accusés hors ordre, des révisions périmées et des instantanés distants lorsque des opérations locales restent en attente ;
- conservation de l'identifiant après une coupure réseau afin de permettre une reprise idempotente ;
- verrou local contre deux appels simultanés à `flush()`.

Le transport est injecté via la fonction `send(operation, { serverVersion })`. **Cette brique n'est pas encore raccordée à une route serveur de règlement économique** : aucun endpoint D1/API n'est déclaré opérationnel pour accepter atomiquement ces opérations, enregistrer leur reçu idempotent et retourner la révision canonique. Les services de portefeuille, banque, transferts, salaires et sponsoring ne remplissent pas encore automatiquement cette file. Elle ne doit donc pas être présentée comme une synchronisation multi-appareils activée.

### Contrat serveur requis avant activation

Le futur endpoint devra, dans une transaction atomique :
1. authentifier le compte et vérifier son association au joueur ou au club géré ;
2. valider l'identifiant, la devise, les comptes, la catégorie, les montants et l'équilibre débit/crédit ;
3. imposer une contrainte d'unicité sur `operationId` et renvoyer le reçu original en cas de répétition identique ;
4. refuser un même identifiant réutilisé avec un contenu différent ;
5. appliquer les écritures au grand livre autoritaire, sans accepter un solde client comme source de vérité ;
6. incrémenter une révision économique monotone et retourner `{ ok, operationId, serverVersion }` ;
7. conserver un reçu d'idempotence durable même si la réponse réseau au client est perdue.

Il faudra ensuite raccorder chaque producteur d'événement économique à la file, migrer l'épargne locale vers le registre bancaire serveur avec les mêmes garanties, puis tester deux appareils hors ligne, les changements de compte, les reprises après redémarrage, les doubles envois et les réponses perdues. Tant que ces étapes ne sont pas terminées, les soldes locaux et distants ne doivent pas être fusionnés automatiquement.


## Intégrité des reçus économiques — migration 0015

La migration `0015_economic_receipt_integrity.sql` durcit le schéma de reçus : les opérations enregistrées ne peuvent plus être modifiées ni supprimées. Lorsqu'une opération comporte deux écritures, la base exige une première écriture d'index 0, puis impose à la seconde le même montant, le sens opposé (débit/crédit) et un propriétaire distinct. Les opérations à une seule écriture restent possibles pour les émissions ou destructions explicitement autorisées par le futur règlement serveur.

Cette protection garantit l'intégrité structurelle des paires, pas l'application des soldes. Le Worker ne possède toujours pas de route de synchronisation économique, de dépôt D1 économique ni de transaction atomique qui mette à jour les soldes joueurs/clubs. Les reçus ne doivent donc pas être considérés comme des paiements réglés. La migration 0015 est uniquement validée dans le CI local et n'a pas été appliquée à distance.


## Audit des sources de vérité avant règlement D1

L'audit du code actuel confirme que les soldes ne résident pas encore dans un registre D1 économique unique :

| Domaine | Source actuellement utilisée | Limite pour la synchronisation économique |
| --- | --- | --- |
| Pièces du joueur sur les routes Cloudflare | \`p27_player_progression.coins\` | D1 existe déjà ; les achats et dépenses de progression l'utilisent, mais les producteurs ne publient pas encore de faits dans l'outbox économique. |
| Trésorerie du club | \`ClubFinanceStore\` dans le serveur Node ; dépôt \`D1ClubRepository\` séparé | Les tables D1 0011/0012 et le dépôt existent, mais le dépôt n'est pas encore raccordé au Worker ni au serveur Node. |
| Épargne CAPITAL ONEIR | \`p27-bank.json\` via \`P27BankService\` (et stockage local hors ligne) | Aucun schéma D1 d'épargne ou de journal bancaire portable n'est présent. |
| Journal de synchronisation économique | \`EconomicSyncOutbox\` local + reçus 0014/0015 | La file locale n'a pas de producteurs métier raccordés et aucun endpoint Worker de règlement n'est exposé. |

### Décision technique de sécurité

Ne pas exposer une route qui accepterait aveuglément les écritures envoyées par le client. Les catégories (\`salary\`, \`sponsorship\`, \`transfer-fee\`, \`match-reward\`, etc.) décrivent un type de fait ; elles ne prouvent ni que l'événement a réellement eu lieu, ni que le client a le droit de créer un crédit.

Avant d'activer le relais, chaque producteur doit être classé selon son autorité :
- récompenses de match : résultat final émis par l'autorité de match côté serveur ;
- salaires, transferts et sponsoring : événement validé par les services métier concernés, avec identifiant idempotent et contrôle du contrat ;
- achats/reventes : catalogue, inventaire, prix et admissibilité recalculés côté serveur ;
- banque : transfert entre compte courant et épargne avec journal bancaire D1 et mécanisme de reprise ;
- mouvements de club : propriétaire du club vérifié depuis la source d'identité canonique, jamais depuis un \`ownerId\` fourni seul par le client.

Le futur dépôt de règlement devra écrire dans une seule transaction D1 : la vérification de l'autorité et du propriétaire, la mutation du solde concerné, le reçu \`operation_id\`, les écritures immuables et la nouvelle révision serveur. Une même clé rejouée avec le même contenu doit renvoyer le reçu initial ; la même clé avec un contenu différent doit être rejetée. Une interruption doit laisser soit toutes les mutations validées, soit aucune.

### Séquence de migration requise

1. Définir les contrats d'événements autorisés par producteur et leurs preuves serveur.
2. Migrer les soldes et journaux de banque dans D1, puis rapprocher chaque compte avec \`p27-bank.json\`.
3. Raccorder la trésorerie des clubs à D1 après export, import et rapprochement complet des 156 clubs ; ne pas activer de double-écriture avant validation.
4. Ajouter les dépôts de règlement atomiques et les tests d'intégration avec rollback, double envoi, perte de réponse, changement de compte et tentative de falsification.
5. Raccorder les producteurs un par un, puis activer le transport de l'outbox uniquement après validation.

La file locale et les migrations 0014/0015 constituent des fondations de transport et d'intégrité, pas une synchronisation financière opérationnelle. Aucun solde bancaire, de joueur ou de club ne doit être considéré comme migré ou synchronisé globalement sur la seule base de ces reçus.


## Contrôle d'accès au registre de trésorerie des clubs

Le dépôt D1 des clubs fournit désormais des méthodes explicitement limitées au propriétaire :
- \`postFinanceEntryForOwner(clubId, actorAccountId, entry)\` vérifie le propriétaire dans la même instruction atomique que la mise à jour du solde ; un compte non propriétaire ne peut ni débiter ni créditer la trésorerie via cette méthode.
- \`listFinanceEntriesForOwner(clubId, actorAccountId)\` filtre les écritures par jointure avec le propriétaire canonique du club ; un autre compte reçoit une liste vide.
- les méthodes historiques sans acteur restent réservées aux appels internes de confiance pour import et orchestration métier ; elles ne doivent jamais être exposées directement à une requête client.

Les tests couvrent le refus d'un propriétaire incorrect sans modification du solde, l'accès du propriétaire légitime, la reprise idempotente et le rejet d'une réutilisation d'identifiant avec un montant différent. Les méthodes de lecture sont désormais exposées par une route Worker authentifiée et strictement en lecture seule ; les écritures financières restent non exposées jusqu'à l'intégration des événements métier.


### Exposition API — lecture de trésorerie du club

La route \`GET /api/clubs/me/finance\` est maintenant raccordée au Worker Cloudflare. Elle résout le compte depuis la session D1 (cookie HttpOnly ou Bearer), recherche uniquement les clubs dont \`owner_account_id\` correspond à ce compte, puis renvoie le solde, la révision et au maximum 25 écritures récentes par club via la méthode filtrée par propriétaire.

La route est volontairement en lecture seule : toute méthode autre que GET renvoie \`405\`. Aucun montant, propriétaire, catégorie ou événement économique envoyé par le client ne peut donc modifier le solde. Les opérations d'écriture restent bloquées jusqu'au raccordement des producteurs métier et d'un règlement atomique D1. Les tests vérifient l'absence de D1, l'absence de session et le refus des écritures HTTP.


## Producteurs D1 signés — récompenses de match, salaires et primes (travail de branche)

Deux frontières serveur-à-serveur sont ajoutées dans le Worker :

- `POST /internal/matches/reward` accepte un résultat de match signé avec `P27_MATCH_INGEST_SECRET`, vérifie la correspondance compte/joueur dans D1, puis appelle `D1PlayerProgressionRepository.grantMatchReward`. Les pièces et l'expérience sont calculées côté dépôt depuis le résultat, le temps joué et la note ; le client ne peut pas soumettre directement une récompense.
- `POST /internal/payroll/settlement` utilise un secret distinct `P27_PAYROLL_INGEST_SECRET`. Le Worker résout le propriétaire du club et le compte du joueur depuis D1, puis appelle `D1ClubRepository.payPlayerFromClub` pour un salaire ou une prime. Les identifiants de compte fournis par l'appelant ne servent pas à déterminer les propriétaires ou bénéficiaires.

Le dépôt de paiement club exige désormais une identité joueur D1 canonique en plus du compte de progression et vérifie toutes les écritures du lot. Une date hors plage ISO est rejetée avant toute mutation. Les règlements sponsor club écrivent aussi dans l'historique de trésorerie du club, en plus du registre économique.

**Limites maintenues :** les routes de match, paie et cycle sponsor sont des frontières serveur-à-serveur signées, mais elles ne sont pas déployées et leurs secrets ne sont pas configurés. Elles n'exécutent pas elles-mêmes un calendrier de paie ni un cron de saison : les producteurs de match, de paie et de saison doivent encore émettre les événements HMAC depuis leurs états métier canoniques. Le dépôt sponsor D1 accepte actuellement les bénéficiaires joueurs et clubs ; les contrats `competition-event` et les règlements vers une trésorerie d'événement ne sont pas encore pris en charge. Les pools ne sont pas financés en production.


### Financement des pools sponsor — migration 0018

La migration `0018_sponsor_pool_funding.sql` ajoute un reçu de financement immuable pour chaque allocation sponsor externe. `D1SponsorshipRepository.fundPool()` augmente ensemble l'allocation et le disponible du pool, avec identifiant idempotent, empreinte de contenu et plafond global D1. Le financement ne crédite pas directement un portefeuille joueur ou une trésorerie de club.

La route `POST /internal/sponsors/pools/fund` est réservée au jeton administrateur `P27_ADMIN_TOKEN`, comparé en temps constant. Sans secret configuré, elle répond en indisponibilité ; avec un jeton incorrect, elle refuse la requête. Aucun montant n'est alloué par défaut. Le token n'est pas configuré dans l'environnement d'hébergement et aucun pool de production n'a été financé.


### Cycle de vie des contrats sponsor raccordé au Worker

La route serveur-à-serveur `POST /internal/sponsors/lifecycle` utilise le secret HMAC distinct `P27_SPONSOR_INGEST_SECRET`. Elle orchestre désormais les actions suivantes, uniquement sur événements signés provenant du producteur de confiance :

- `create-contract` : réservation du budget et création du calendrier de versement.
- `settle-installment` : règlement d'une échéance activation, mi-saison ou fin de saison.
- `validate-bonus` : enregistrement de la preuve et réservation du bonus dans le plafond du contrat.
- `settle-bonus` : versement idempotent du bonus validé.
- `close-contract` : clôture après règlement des échéances et bonus, puis libération du reliquat non utilisé.

Les trois versements fixes sont toujours 30/40/30. Le montant fixe minimal est maintenant de 10 pièces afin que chaque échéance soit strictement positive après arrondi. Les tests vérifient le partage 3/4/3 au minimum et les refus de signature HMAC absente ou incorrecte.

**Ce qui reste avant activation réelle :** le producteur de saison doit encore émettre les événements d'échéance et le producteur de résultats doit fournir les preuves de bonus. La route est une frontière sécurisée, pas un cron autonome. Les secrets ne sont pas configurés, le Worker n'est pas déployé et les migrations ne sont pas appliquées en production.


### Paie humaine — checkpoint D1 rapproché

Les paiements `salary` effectués par `D1ClubRepository.payPlayerFromClub()` écrivent maintenant le checkpoint `p27_club_player_wage_checkpoints` de la migration 0012 dans le même batch atomique que le débit de trésorerie, l'écriture de journal, le crédit du portefeuille joueur et les deux lignes du registre économique. Un identifiant de paiement salarial déjà enregistré dans les checkpoints est refusé avant mutation ; un rejeu identique est reconnu par le reçu économique existant. Les primes joueur ne sont pas classées comme salaires et n'occupent pas ce checkpoint.

Le test D1 vérifie la ligne checkpoint exacte (identifiant, club, montant, date, état publié) et confirme qu'une prime ne crée pas de checkpoint salarial. Le fixture SQLite applique maintenant explicitement la migration 0012. Cela relie le paiement salarial à la piste d'audit existante, mais ne remplace pas encore le producteur périodique de paie : les événements salariaux doivent toujours être émis par le service de saison/contrats autorisé.
