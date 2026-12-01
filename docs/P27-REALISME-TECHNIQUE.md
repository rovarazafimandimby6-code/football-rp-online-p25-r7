# P27 — Spécification technique du semi-réalisme footballistique

Statut : direction de conception validée, réalisation progressive à effectuer sur `p27-dev`.

## 1. Identité produit

Football RP Online conserve la sensation DLS : commandes tactiles simples et réactives, joystick et boutons A/B/C contextuels, matchs mobiles lisibles, contrôle d'un seul footballeur par joueur humain.

La cible visuelle et comportementale évolue vers un semi-réalisme avancé à réaliste. Le réalisme renforce le RP individuel sans transformer le jeu en simulation lourde ni sacrifier la fluidité Android.

## 2. État technique constaté dans le dépôt

- Le projet utilise Three.js.
- `src/player-models.js` charge des personnages GLTF/GLB et des animations.
- Le modèle de base référencé est `assets/players/base/Superhero_Male_FullBody.gltf`.
- Les animations proviennent de `assets/players/animations/UAL1_Standard.glb`.
- Plusieurs coiffures GLTF existent sous `assets/players/hairstyles/`.
- `src/player-profile.js` sauvegarde actuellement teint, coiffure, couleur des cheveux, corpulence et tenue.
- `src/main.js` possède déjà un aperçu 3D rotatif du footballeur.

**Attention :** un modèle humanoïde en 3D n'est pas automatiquement semi-réaliste. Le modèle nommé `Superhero_Male_FullBody` reste provisoire jusqu'à inspection visuelle et validation de ses proportions, de son visage et de ses matériaux. Ne pas le déclarer conforme par défaut.

## 3. Application universelle à tous les footballeurs

La même chaîne d'apparence s'applique sans exception à :
- tous les joueurs du système déjà présents dans les effectifs ;
- les joueurs du système générés ultérieurement ;
- tous les nouveaux joueurs humains qui rejoindront le monde ;
- les joueurs transférés, prêtés ou libérés, sans perdre leur identité visuelle.

Chaque instance de match passe par le même résolveur d'apparence. L'identifiant persistant du joueur est la clé prioritaire : il garantit que visage, teint, coiffure, morphologie et autres attributs cosmétiques restent cohérents d'un club, d'une saison et d'un match à l'autre. Les joueurs humains utilisent leur identifiant de carrière/profil persistant ; les joueurs du système utilisent leur identifiant de roster persistant. Pour les anciens enregistrements sans identifiant, un identifiant de compatibilité stable basé sur équipe, poste, numéro et emplacement d'effectif est créé afin d'éviter une apparence aléatoire à chaque chargement. Il devra être remplacé par un véritable ID persistant lors de la prochaine migration sûre du roster.

Les choix personnalisés valides d'un humain ont toujours priorité sur les valeurs générées. Les anciens profils sont complétés sans écraser les choix déjà sauvegardés. Aucun joueur ne doit être exclu de cette chaîne visuelle selon son origine humaine ou système.

## 4. Exigences visuelles obligatoires

À exclure : cartoon, chibi, avatars pixelisés, low-poly manifestement anguleux, têtes disproportionnées, peau plastique et cheveux en blocs.

À rechercher :
- anatomie masculine sportive et proportions humaines ;
- visages individualisés et volumes crédibles ;
- textures PBR de peau avec roughness/normal maps maîtrisées ;
- yeux, sourcils, barbe et cheveux détaillés ;
- maillots avec tissu, plis et coutures ;
- cohérence reconnaissable entre portrait, aperçu 3D et modèle en match.

Le rendu doit être semi-réaliste à réaliste, avec une qualité ajustable selon le téléphone.

## 5. Créateur de footballeur

### Visage
Forme du visage, mâchoire, menton, nez, oreilles, yeux, sourcils, teint, détails de peau, coiffures, longueur, texture, couleur, barbe et moustache.

### Morphologie
Taille, corpulence, largeur des épaules, volume du torse et proportions des membres, dans des plages anatomiquement crédibles. La morphologie reste cosmétique et ne donne aucun bonus artificiel.

### Équipement et identité
Maillot, short, chaussettes, chaussures, accessoires autorisés, numéro, nom, poste et pied dominant.

### Présentation
Aperçu 3D rotatif à 360°, zoom visage, vue en pied, mise à jour immédiate du portrait, sauvegarde locale et cohérence dans le profil, l'effectif, le mercato et les matchs.

Le schéma d'apparence doit évoluer sans casser les anciens profils : migration rétrocompatible et valeurs par défaut sûres.

## 6. Portraits photographiques

Le portrait est une ressource distincte du modèle 3D : cadrage sportif cohérent, image nette, éclairage naturel, apparence photographique et correspondance avec le footballeur 3D. Ne pas étirer une image 2D sur la tête du modèle. Respecter les droits d'utilisation des images.

La fonctionnalité d'avatar photo du joueur humain reste liée à la décision déjà prise : déblocage après 20 matchs terminés, sous réserve de validation technique et de protection des données.

## 7. Animations et locomotion

Priorités : idle, marche, course, sprint, freinage, démarrage, pivots, changements de direction, réception, contrôle, passe, tir, centre, tête, tacle, saut, duel, chute, relevé et célébration.

Critères : inertie, appuis crédibles, pieds ancrés autant que possible, transitions sans coupure, gestes adaptés à la vitesse, au poste et au pied dominant. Les commandes DLS doivent rester réactives.

## 8. Physique et interactions

Ballon avec roulement, rebond, friction et trajectoires cohérents. Contrôle variable selon vitesse, posture, pied et pression. Contacts corps-corps et corps-ballon sans traversée visible. Protection de balle, duels aériens, fatigue progressive. Pas de téléportation ni d'immobilisation artificielle lors des collisions.

## 9. Intelligence collective RP

Les joueurs humains et les joueurs du système partagent les règles spatiales : respect du poste, appels, démarquages, couverture, soutien, orientation avant réception, réaction aux pertes de balle et transitions. Les gardiens disposent d'un placement, d'une anticipation, de plongeons et de prises de balle crédibles. Le joueur humain garde le contrôle exclusif de son footballeur.

## 10. Stade et retransmission

Pelouse lisible, éclairage et ombres cohérents, public réactif, caméra TV 2.5D fluide, ralentis brefs sur les buts et actions exceptionnelles, interface sobre et aucune musique de fond.

## 11. Performance Android

LOD par distance, textures compressées, nombre de matériaux/draw calls maîtrisé, ombres et post-traitement ajustables, animations et collisions mesurées, chargement asynchrone, libération des ressources et profils graphiques optimisé/équilibré/élevé. La fréquence d'images stable prime sur les effets visuels.

## 12. Ordre de réalisation

- **P0 — couverture universelle :** vérifier tous les constructeurs et toutes les sources de joueurs (système existant, génération future, humains, transferts et prêts) ; garantir un identifiant visuel persistant.
- **P0 — personnage :** inspecter et valider/remplacer le modèle provisoire ; vérifier squelette, proportions, matériaux et textures ; fiabiliser chargement et fallback.
- **P0 — personnalisation :** étendre le profil d'apparence, aperçu visage/corps/tenue, sauvegarde et migration rétrocompatible.
- **P0 — match :** locomotion, transitions, première touche, conduite, frappes, ballon et contacts.
- **P1 — football :** gardiens, duels, animations contextuelles et intelligence collective.
- **P2 — immersion :** stade, foule, éclairage, ralentis et optimisation finale.

## 13. Critères d'acceptation

Un lot n'est validé que si le personnage n'est ni cartoon ni pixelisé, reste proportionné, si portrait et modèle correspondent, si la personnalisation est sauvegardée et restaurée, si les anciens profils et tous les types de joueurs (système et humains) restent compatibles, si les animations préservent le contrôle tactile, si aucun défaut critique de collision n'est introduit et si les tests automatisés ainsi qu'un test visuel sur appareil sont réalisés.

Ce document fixe la cible de conception ; il ne prétend pas que les fonctions non développées sont déjà intégrées.
