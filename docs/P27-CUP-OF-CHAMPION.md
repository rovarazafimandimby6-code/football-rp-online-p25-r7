# P27 — CUP OF CHAMPION (COC)

## Format V1 installé dans le moteur

- 156 clubs engagés, chaque club une seule fois.
- Classement sportif préalable et 6 pots de 26 clubs.
- Tirage aléatoire des pots vers 26 groupes nommés A à Z.
- Chaque groupe reçoit exactement un club de chaque pot.
- Le répartiteur de tirage cherche à limiter les concentrations de clubs d'une même division dans un groupe. Cette contrainte reste souple : la validité du tirage et la présence d'un club de chaque pot priment.
- Phase de groupes en aller simple : chaque club joue les cinq autres une fois.
- 5 journées par groupe, 15 matchs par groupe, soit 390 matchs au total.
- Barème : victoire 3 points, nul 1 point, défaite 0 point. Un nul en groupe reste un nul, sans prolongation ni tirs au but.
- Qualification : les 26 premiers, les 26 deuxièmes et les 12 meilleurs troisièmes, soit 64 clubs.
- Élimination directe : 32es de finale, 16es de finale, 8es de finale, quarts de finale, demi-finales et finale, en match unique. 63 matchs à élimination directe ; 453 matchs sur l'ensemble de la compétition.
- En phase à élimination directe, une égalité après le temps réglementaire se décide par prolongation, puis tirs au but si nécessaire. Le serveur refuse les prolongations ou tirs au but ajoutés après une victoire réglementaire, refuse les tirs au but si la prolongation départage déjà les clubs, et interdit tout départage supplémentaire en phase de groupes. L'audit vérifie également ces règles sur les résultats enregistrés.

## Coefficient et tirage

Le moteur utilise un coefficient technique V1 gelé dans le dossier du tirage :
- poids de division : D1 5 000 ; D2 4 000 ; D3 3 000 ; D4 2 000 ; D5 1 000 ;
- ajout de la note du club multipliée par 10 ;
- classement décroissant, puis identifiant du club pour stabiliser les égalités ;
- découpage consécutif du classement en six pots de 26.

Cette formule est la règle technique actuellement codée, et non une formule de coefficient historique déjà validée sur plusieurs saisons. Le tirage conserve sa graine (drawSeed) pour permettre l'audit et la reproduction du résultat. Le tirage des clubs au sein des pots est aléatoire.

## Classements et égalités

Dans un groupe :
1. Points.
2. Confrontations directes entre les clubs à égalité : mini-classement (points, différence de buts, buts marqués).
3. Différence de buts générale.
4. Buts marqués.
5. Moins de buts encaissés.
6. Fair-play (valeur la plus basse favorisée).
7. Rang de tirage aléatoire enregistré.

Pour comparer les troisièmes de groupes différents, le moteur compare les points, la différence de buts, les buts marqués, les buts encaissés (moins est mieux), le fair-play, le coefficient sportif, puis le rang de tirage aléatoire enregistré et la lettre du groupe comme ultime départage stable.

Les valeurs de fair-play peuvent être fournies avec le résultat du match (fairPlay.home et fairPlay.away). Si elles ne sont pas fournies, elles restent à zéro ; le barème disciplinaire des cartons doit encore être raccordé aux événements de match.

## Tirage des phases finales

Les 64 qualifiés sont mélangés pour former 32 affiches. Le moteur évite une confrontation entre deux clubs issus du même groupe en 32es de finale. Le tirage est conservé avec les rencontres et les qualifiés pour permettre l'audit. Les tours suivants reçoivent les vainqueurs des rencontres précédentes.

## Calendrier partagé avec le championnat

Le planificateur src/competition-calendar-scheduler.js reçoit les journées de championnat et les journées/tours COC comme événements distincts :
- alternance automatique championnat puis COC, puis championnat, puis COC tant que les deux compétitions ont des rencontres à programmer ;
- les cinq journées de groupes précèdent les tours à élimination directe ;
- aucun club ne peut être programmé deux fois dans le même créneau ;
- au moins un créneau complet de repos est laissé entre deux matchs officiels d'un même club ;
- une rencontre en conflit est reportée au prochain créneau disponible.

Les créneaux sont un ordre logique de programmation. Leur conversion en dates/heures réelles de la saison reste à raccorder au calendrier global et à ses disponibilités.

## Connexion et hors ligne

La règle s'applique match par match, indépendamment du type de club :
- exactement un joueur humain participant : match jouable hors ligne, les autres joueurs étant des joueurs du système ;
- deux joueurs humains ou plus participant réellement au même match : connexion Internet obligatoire.

La règle de connexion est conservée pour la COC, mais le raccordement entre un résultat de match COC joué hors ligne et l'identifiant de sa rencontre officielle n'est pas encore installé dans la file locale/D1. Il faut terminer cette liaison avant de considérer le classement COC comme synchronisé après une partie hors ligne.

## Périmètre différé

L'événement **Défi match libre** n'est pas inclus dans cette étape. Il sera traité après stabilisation du système de coupe.

## Statut technique

- Création des pots, groupes, tirage, journées et rencontres : implémentée dans src/cup-of-champion.js.
- Classements de groupes, qualification des 64 clubs, tirage des 32es, progression des tours et attribution du trophée : implémentés dans server/competition-store.js.
- Audit des 156 clubs, pots, groupes, matchs, qualifiés et progression : auditCupOfChampion.
- Exposition du calendrier alterné : snapshot().alternatingCalendar.
- Interface COC : affichage des 26 groupes avec classements et cinq journées repliables, des 64 qualifiés et des six tours à élimination directe ; le compteur de progression utilise le nombre réel de fixtures du tableau.
- Migration d'une ancienne coupe active sans résultat : remplacée par la COC. Une ancienne coupe comportant déjà des résultats terminés n'est pas écrasée automatiquement.
- Le moteur de match sait prolonger automatiquement un match COC à élimination directe lorsque le score est nul après le temps réglementaire ; les buts sont séparés par période et transmis au store.
- Le store accepte les scores de tirs au but après une prolongation à égalité, mais la séquence jouable de tirs au but et son API de soumission restent à développer.
- Le raccordement des événements de cartons au calcul automatique du fair-play, la liaison des résultats COC hors ligne à leurs fixtures et la conversion des créneaux en dates/heures réelles restent à terminer.
