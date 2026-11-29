# P27 — Replays et gestion du temps additionnel

## Référentiel de durée

- Temps réglementaire d'un match : 4 minutes réelles de jeu effectif.
- Deux mi-temps de 2 minutes réelles chacune.
- Horloge affichée : 90 minutes, soit 45 minutes par mi-temps.
- Conversion immuable : 1 minute affichée = 4/90 minute réelle (environ 2,6667 secondes).
- Pause de mi-temps : 15 secondes réelles, hors temps de jeu.
- Les prolongations, lorsqu'elles sont activées : deux périodes de 15 minutes affichées, soit 40 secondes réelles chacune, séparées par une pause dédiée de 15 secondes.

## Temps additionnel indépendant par période

Chaque période possède son propre compteur de temps perdu :
1. Première mi-temps.
2. Deuxième mi-temps.
3. Première période de prolongation.
4. Deuxième période de prolongation.

Aucun reliquat n'est transféré à la période suivante. Le temps additionnel d'une période est calculé à partir des interruptions réellement survenues pendant cette période, puis converti avec le même rapport que le temps réglementaire. L'affichage est arrondi à la minute supérieure pour ne jamais sous-compenser une interruption.

Le serveur est l'autorité unique pour mesurer les interruptions, calculer le temps additionnel, annoncer la fin de période et synchroniser tous les clients.

## Interruptions à comptabiliser

- Replays obligatoires partagés par les deux équipes (buts et occasions franches reconnues).
- Séquences de célébration ou de remise en jeu qui suspendent effectivement le chronomètre.
- Toute séquence de remise en jeu qui suspend le chronomètre après le début de la période.
- Interruptions techniques pendant lesquelles le jeu est réellement gelé.

Le compte à rebours initial de coup d'envoi de 1,2 seconde précède le lancement du chronomètre et ne constitue donc pas du temps additionnel. Ne pas comptabiliser deux fois une même interruption. Une pause déjà exclue du temps de jeu ne doit pas être ajoutée une seconde fois. Les événements rapprochés appartenant à la même action sont regroupés dans un seul replay.

## Règles de replay

- Replay obligatoire et synchronisé pour les deux équipes.
- Pas de vote individuel et pas de bouton Passer.
- Le chronomètre de jeu est suspendu pendant le replay.
- Un but est prioritaire sur une occasion simple.
- Les événements liés à une même action sont regroupés dans une séquence unique.
- Les tirs ordinaires ne déclenchent pas de replay.
- Le replay ne doit jamais modifier le score, les positions finales ou l'issue de l'action enregistrée : il rejoue une séquence déjà produite par la simulation.

## Fin de période

À l'atteinte des 45 minutes (ou 15 minutes en prolongation), le serveur clôt la période réglementaire et détermine son temps additionnel à partir des interruptions de cette période. La période se termine après écoulement du temps additionnel. Si une action offensive décisive est déjà engagée à l'instant de fin, l'arbitre laisse cette action se terminer avant le coup de sifflet final.

Le temps additionnel d'une période ne prolonge jamais le temps réglementaire de la période suivante. La mi-temps conserve sa pause fixe de 15 secondes.

## Statut d'implémentation

- **Replay de but — première fondation serveur ajoutée :** tampon de positions/ballon sur les derniers ticks, création d'une séquence partagée de quatre secondes, état `playing`/`completed` exposé dans l'état public, commandes de jeu gelées pendant la séquence et durée de replay comptabilisée dans l'interruption de la période.
- **Lecture 3D en ligne — première intégration client ajoutée :** interpolation des positions et du ballon à partir des images serveur, progression recalée sur le temps restant fourni par le serveur, commandes tactiles masquées et neutralisées pendant la lecture, puis réactivées à la fin. Les deux clients suivent donc le même point temporel serveur, sous réserve du délai réseau. Les images sont désormais envoyées au premier poll de chaque client puis conservées en mémoire côté mobile, afin d'éviter de retransmettre le tampon complet à chaque interrogation.
- **Lecture locale — première intégration client ajoutée :** tampon de 300 images, interpolation des positions et du ballon, commandes tactiles neutralisées pendant la lecture, replays de but, de poteau/barre, de parade exceptionnelle, de face-à-face manqué et de dégagement proche de la ligne. Les événements d'un même tir sont regroupés avant lecture.
- **Mode local — premier moteur de replay intégré :** tampon borné d'images des joueurs et du ballon, interpolation des positions, orientations et animations, lecture des buts et occasions importantes, gel du chronomètre et des commandes, puis reprise automatique sans bouton de saut. Les événements d'un même tir sont regroupés avant lecture.
- **Parade exceptionnelle — détection initiale ajoutée :** la simulation qualifie une parade sur un tir rapide (vitesse de balle d'au moins 9,5 unités/s) et déclenche un replay partagé de 3,5 secondes. Ce seuil est un premier critère technique à équilibrer avec les tests de gameplay.
- **Montants et barre transversale — première détection physique ajoutée :** le serveur détecte le franchissement du plan du but au voisinage d'un poteau ou de la barre, applique un rebond au ballon et émet un événement identifié au tir. Le replay de bois est différé de 900 ms pour laisser une possibilité de but sur le rebond ; un but pendant cette fenêtre annule l'attente et déclenche le replay de but prioritaire. Les événements de même tir peuvent être regroupés.
- **Occasions franches — première détection serveur ajoutée :** un tir qui sort devant le but après une frappe proche de la zone offensive peut être qualifié de face-à-face manqué ; un défenseur qui récupère un tir adverse dans la zone proche de la ligne peut produire un événement de dégagement. Ces critères sont des heuristiques initiales à calibrer avec le gameplay.
- **Regroupement d'action — ajouté :** les événements d'un même tir sont associés par identifiant temporel du tir, la fenêtre de regroupement repart du dernier événement et les événements sont transmis avec le replay. Les buts annulent la séquence en attente et restent prioritaires.
- **Limite actuelle :** les détections de bois et d'occasions franches disposent de tests automatisés, mais leur justesse physique et leur fréquence doivent encore être vérifiées en match réel. La lecture 3D en ligne et locale n'a pas encore été validée sur deux téléphones Android ; les performances et le cadrage restent à traiter.
- **Occasions franches :** la détection initiale des parades exceptionnelles, des face-à-face manqués, des dégagements proches de la ligne et des collisions avec le bois est implémentée côté serveur. Les heuristiques doivent être équilibrées et validées en gameplay réel.
- **Temps additionnel réglementaire — première intégration serveur ajoutée :** chaque mi-temps attend son allowance propre, calculée à partir du total des interruptions de cette période et arrondie à la minute affichée supérieure. Le temps de la première mi-temps est clôturé à la pause et l'horloge repart à 45:00 ; son allowance ne se reporte pas sur la seconde mi-temps. La seconde période se termine à 90:00 plus son propre allowance.
- **Fin d'action décisive :** si une attaque est encore en cours à l'échéance, le serveur attend sa résolution, avec une limite de sécurité de cinq secondes. Une interruption/replay déclenché pendant cette fenêtre peut encore augmenter l'allowance de la période concernée.
- **Affichage du chronomètre :** les minutes additionnelles restent visibles au HUD sous la forme `45+N:SS` et `90+N:SS` ; le chronomètre ne se bloque plus artificiellement à 90:00.
- **Prolongations — moteur serveur optionnel ajouté :** un match créé avec `extraTimeEnabled: true` (ou une fixture portant ce drapeau) passe en cas d'égalité à 90:00 à deux périodes de 40 secondes réelles, séparées par une pause de 15 secondes. Chaque période d'extra-time possède son propre ledger de temps additionnel ; l'horloge affiche 90:00 → 105:00 → 120:00. À 120:00, un match encore nul se termine nul. L'activation par défaut des fixtures de coupe et une éventuelle séance de tirs au but restent à décider ; le comportement actuel des fixtures non configurées ne change pas.