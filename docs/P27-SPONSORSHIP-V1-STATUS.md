# P27 — État de finalisation du sponsoring V1

## Fonctionnalités présentes dans la branche

- Catalogue de 25 sponsors, 5 niveaux commerciaux, 18 marques réelles et 7 fictives.
- Répartition de programme 60 % clubs / 25 % joueurs / 15 % compétitions et événements.
- Paiements fixes de contrat 30 % activation / 40 % mi-saison / 30 % fin de saison ; bonus distincts et soumis à validation.
- Preuves de performance joueur et club issues des données officielles du serveur.
- Dépôt, retrait et consultation authentifiés des candidatures.
- Revue administrative protégée par `P27_ADMIN_TOKEN`, avec décision et note.
- File administrative filtrable par statut.
- Création d'une offre explicite depuis une candidature approuvée ; les termes commerciaux sont fournis par l'administrateur, les plafonds techniques sont validés, et les attributs du bénéficiaire sont verrouillés depuis la candidature.
- Acceptation/refus côté bénéficiaire, contrôle de propriété, idempotence, réservation du budget et création du contrat à l'acceptation uniquement.
- Expiration/refus sans prélèvement ; rétablissement de la candidature à l'état approuvé lorsque le cycle le prévoit.

## Validation technique

La CI GitHub sur les derniers commits de cette branche a validé :
- suite complète de tests ;
- compilation du jeu et vérification UI ;
- migrations D1 locales ;
- syntaxe Cloudflare Worker ;
- syntaxe du dépôt carrière D1.

Ces validations sont celles du pipeline CI, pas une recette en production ni un test APK sur appareil.

## Activation et éléments non finalisés

- Le secret de production `P27_ADMIN_TOKEN` doit être configuré séparément dans l'environnement Worker ; aucun secret n'est créé ni affiché par ce document.
- Aucun déploiement ni migration distante n'a été effectué.
- Les offres autonomes, la prospection automatique, les négociations et renouvellements automatiques restent désactivés : critères, pondérations, plafonds et montants commerciaux ne sont pas encore calibrés et approuvés.
- Le bonus variable reste conditionné à une validation d'objectif côté serveur.
- La réconciliation financière entre le portefeuille local hors ligne et le ledger serveur doit encore être validée avant d'annoncer la banque/économie complète prête pour production.
- La PR de finance/sponsoring reste ouverte en brouillon et n'est pas fusionnée.

## Critère de clôture V1

Le parcours manuel candidature → décision admin → offre explicite → acceptation bénéficiaire → contrat et échéancier est implémenté et couvert par les tests. La clôture de l'ensemble économique P27 nécessite encore la configuration d'environnement, une validation en recette, les règles commerciales approuvées et la vérification de la réconciliation offline/online.


## Durcissement final du flux d'offre

La route administrative contrôle maintenant les bornes de montant (maximum
technique de 1 000 000 000 unités pour le fixe et le bonus), les dates et
l'ordre de l'expiration avant la mi-saison. Ces plafonds sont des protections
de validation de données du service, pas un barème commercial ni une valeur
de contrat recommandée.

## Exécution automatique de l'échéancier

- Le serveur appelle le règlement de l'économie au démarrage : les paiements sponsor déjà échus sont rattrapés.
- Un cycle serveur réexécute le règlement toutes les 60 secondes ; le service sponsor traite les échéances activation / mi-saison / fin de saison et les offres expirées.
- Le paiement utilise une référence déterministe par contrat et jalon. Si le registre destinataire a accepté le paiement mais que l'état du contrat n'a pas pu être sauvegardé, la relance repose sur l'idempotence du registre pour éviter un second crédit.
- Le tick minute est un mécanisme de rattrapage serveur, pas une promesse d'heure exacte : l'hôte doit maintenir le processus en fonctionnement. Un arrêt ou une mise en veille retarde le traitement jusqu'au prochain démarrage/cycle.
- Cette intégration est couverte par les tests du service et du règlement économique ; elle n'a pas encore été vérifiée sur un déploiement de production.
