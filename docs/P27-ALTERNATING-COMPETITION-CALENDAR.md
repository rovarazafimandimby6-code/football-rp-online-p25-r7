# P27 — calendrier officiel à alternance automatique

## Décision produit

Le calendrier officiel utilise le mode **Alternance automatique** :
- championnat ;
- CUP OF CHAMPION (COC) ;
- championnat ;
- COC ;
- puis répétition selon les journées et tours encore à jouer.

Le moteur ne donne pas de priorité permanente au championnat ou à la coupe. Il construit des créneaux logiques et décale une rencontre lorsqu'un club est déjà engagé ou n'a pas terminé son intervalle minimal de repos.

## Contraintes

- Un club ne peut jamais jouer deux rencontres officielles dans le même créneau.
- Un même club doit conserver au moins un créneau complet de repos entre deux rencontres officielles.
- Les rencontres qui entrent en conflit sont reportées au prochain créneau disponible, sans être supprimées.
- Les matchs de championnat et de coupe utilisent le même planificateur.
- Le calendrier est déterministe à partir des journées et rencontres qui lui sont fournies.
- Un créneau est un ordre de programmation logique, pas une date ou une heure réelle. Les dates précises restent à raccorder au calendrier de saison.

## Disponibilité et mode hors ligne

La disponibilité d'un joueur humain ne doit pas bloquer la programmation du club. Le mode de connexion est décidé au niveau de chaque match :
- exactement un joueur humain participant : match jouable hors ligne, les autres joueurs étant des joueurs du système ;
- deux joueurs humains ou plus participants : connexion Internet obligatoire.

Un résultat solo hors ligne reste local/provisoire jusqu'à sa synchronisation et sa validation serveur. La nature humaine du club n'impose pas à elle seule le mode en ligne.

## Défi match libre

L'événement **Défi match libre** est hors périmètre de cette étape. Il sera conçu après l'installation du système de coupe.

## État technique

Le module `src/competition-calendar-scheduler.js` construit et audite les créneaux alternés. `server/competition-store.js` expose ce plan dans `snapshot().alternatingCalendar`. Les tests couvrent l'alternance, les conflits de clubs, le repos et l'exposition depuis le store.

**Limite à ne pas masquer :** le modèle de coupe actuellement présent dans le store est encore l'ancien tableau à élimination directe. Le nouveau format CUP OF CHAMPION (156 clubs, 6 pots de 26, 26 groupes de 6, phase de groupes puis 64 qualifiés) doit être installé avant que ce calendrier soit considéré comme entièrement raccordé à la COC V1. Les créneaux exposés ici constituent le socle du planificateur, pas la preuve que le nouveau format de coupe est déjà opérationnel.
