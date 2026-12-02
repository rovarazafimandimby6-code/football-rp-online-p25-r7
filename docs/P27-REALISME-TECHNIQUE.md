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

## 5. Piste de remplacement du modèle provisoire

Le modèle actuel `Superhero_Male_FullBody.gltf` n'est pas homologué comme modèle final : son atlas de matériau unique mélange des zones corporelles et ne permet pas une personnalisation propre de la peau et de la tenue. Le moteur ne doit donc jamais teinter cet atlas entier avec la couleur du club. Les matériaux sont désormais clonés par instance afin d'éviter qu'un joueur recolore un autre joueur.

Candidat de recherche prioritaire : **Ara 3D Gen / MakeHuman CC0** (https://github.com/TuriaArt/3d-gen-TU). Sa documentation annonce des personnages humains réalistes, 935 morph targets, 20 textures de peau photographiques, cheveux/barbes, vêtements, export GLB PBR et un squelette jeu 65 os à noms Mixamo. Le générateur est annoncé MIT et les données MakeHuman CC0 ; les ressources source demandent environ 420 Mo au premier setup et les assets générés environ 85 Mo. Ce candidat est prometteur, mais **pas encore intégré ni homologué**.

Protocole obligatoire avant adoption : générer un footballeur masculin adulte en niveau Low (5–10k triangles) et Medium (30–40k), vérifier les textures PBR dans Three.js, les proportions et visages, comparer le squelette de 65 os au rig actuel, créer une table de retargeting vers les clips UAL1, tester coiffures/maillots/teints, puis mesurer mémoire et FPS sur Android 4 Go. Ne pas importer les 420 Mo de données de génération dans le jeu final : seuls les GLB optimisés validés doivent être livrés. Prévoir une version LOD pour les joueurs éloignés et une qualité supérieure pour le joueur contrôlé.

Autres points à vérifier avant intégration : licence de chaque export, poids compressé, transparence des cheveux, draw calls, skinning, normal maps et stabilité du chargement. Aucun modèle ne devient le modèle officiel avant aperçu visuel et test réel sur appareil.

## 6. Créateur de footballeur

### Visage
Forme du visage, mâchoire, menton, nez, oreilles, yeux, sourcils, teint, détails de peau, coiffures, longueur, texture, couleur et pilosité faciale. Une première option de barbe utilise le modèle GLTF `Hair_Beard.gltf`, dont le squelette de 65 os correspond au rig du personnage provisoire ; l'option est facultative et sa couleur suit celle des cheveux. La palette de cheveux enregistrée comprend désormais noir, brun, auburn, blond et gris, en plus de la teinte foncée par défaut. La couleur est appliquée au matériau de cheveux distinct `MI_Hair_1` ainsi qu'aux accessoires capillaires isolés ; elle ne doit jamais recolorer la peau ni l'atlas du corps. La forme des yeux dispose aussi d'un ajustement de proportions sur le mesh `Eyes`, sans modifier les matériaux cutanés.

### Morphologie
Taille, corpulence, largeur des épaules, volume du torse et proportions des membres, dans des plages anatomiquement crédibles. La morphologie reste cosmétique et ne donne aucun bonus artificiel.

### Équipement et identité
Maillot, short, chaussettes, chaussures, accessoires autorisés, numéro, nom, poste et pied dominant.

### Présentation
Aperçu 3D rotatif à 360°, zoom visage, vue en pied, mise à jour immédiate du portrait, sauvegarde locale et cohérence dans le profil, l'effectif, le mercato et les matchs.

Le schéma d'apparence doit évoluer sans casser les anciens profils : migration rétrocompatible et valeurs par défaut sûres.

## 7. Portraits photographiques

Le portrait est une ressource distincte du modèle 3D : cadrage sportif cohérent, image nette, éclairage naturel, apparence photographique et correspondance avec le footballeur 3D. Ne pas étirer une image 2D sur la tête du modèle. Respecter les droits d'utilisation des images.

La fonctionnalité d'avatar photo du joueur humain reste liée à la décision déjà prise : déblocage après 20 matchs terminés, sous réserve de validation technique et de protection des données.

## 8. Animations et locomotion

Priorités : idle, marche, course, sprint, freinage, démarrage, pivots, changements de direction, réception, contrôle, passe, tir, centre, tête, tacle, saut, duel, chute, relevé et célébration.

Critères : inertie, appuis crédibles, pieds ancrés autant que possible, transitions sans coupure, gestes adaptés à la vitesse, au poste et au pied dominant. Les commandes DLS doivent rester réactives.

## 9. Physique et interactions

Ballon avec roulement, rebond, friction et trajectoires cohérents. Contrôle variable selon vitesse, posture, pied et pression. Contacts corps-corps et corps-ballon sans traversée visible. Protection de balle, duels aériens, fatigue progressive. Pas de téléportation ni d'immobilisation artificielle lors des collisions.

## 10. Intelligence collective RP

Les joueurs humains et les joueurs du système partagent les règles spatiales : respect du poste, appels, démarquages, couverture, soutien, orientation avant réception, réaction aux pertes de balle et transitions. Les gardiens disposent d'un placement, d'une anticipation, de plongeons et de prises de balle crédibles. Le joueur humain garde le contrôle exclusif de son footballeur.

## 11. Stade et retransmission

Pelouse lisible, éclairage et ombres cohérents, public réactif, caméra TV 2.5D fluide, ralentis brefs sur les buts et actions exceptionnelles, interface sobre et aucune musique de fond.

## 12. Performance Android

LOD par distance, textures compressées, nombre de matériaux/draw calls maîtrisé, ombres et post-traitement ajustables, animations et collisions mesurées, chargement asynchrone, libération des ressources et profils graphiques optimisé/équilibré/élevé. La fréquence d'images stable prime sur les effets visuels.

## 13. Ordre de réalisation

- **P0 — couverture universelle :** vérifier tous les constructeurs et toutes les sources de joueurs (système existant, génération future, humains, transferts et prêts) ; garantir un identifiant visuel persistant.
- **P0 — matériaux :** isoler les matériaux par instance ; ne jamais recolorer un atlas peau/corps entier pour simuler un maillot.
- **P0 — modèle :** évaluer Ara 3D Gen/MakeHuman comme candidat, sans adoption avant tests Three.js, rig et Android.
- **P0 — personnage :** inspecter et valider/remplacer le modèle provisoire ; vérifier squelette, proportions, matériaux et textures ; fiabiliser chargement et fallback.
- **P0 — personnalisation :** étendre le profil d'apparence, aperçu visage/corps/tenue, sauvegarde et migration rétrocompatible.
- **P0 — match :** locomotion, transitions, première touche, conduite, frappes, ballon et contacts.
- **P1 — football :** gardiens, duels, animations contextuelles et intelligence collective.
- **P2 — immersion :** stade, foule, éclairage, ralentis et optimisation finale.

## 14. Critères d'acceptation

Un lot n'est validé que si le personnage n'est ni cartoon ni pixelisé, reste proportionné, si portrait et modèle correspondent, si la personnalisation est sauvegardée et restaurée, si les anciens profils et tous les types de joueurs (système et humains) restent compatibles, si les animations préservent le contrôle tactile, si aucun défaut critique de collision n'est introduit et si les tests automatisés ainsi qu'un test visuel sur appareil sont réalisés.

Ce document fixe la cible de conception ; il ne prétend pas que les fonctions non développées sont déjà intégrées.


## 15. Robustesse de l'aperçu morphologique

L'application d'une forme d'yeux doit toujours repartir de l'échelle GLTF d'origine. Les rafraîchissements de l'aperçu, le chargement du profil et les changements successifs d'apparence ne doivent pas cumuler les transformations et déformer progressivement le visage. Le test automatisé vérifie que la transformation est idempotente.


## 16. Audit technique du modèle actuellement embarqué

Inspection du GLTF `Superhero_Male_FullBody.gltf` et des accessoires capillaires :

- Le modèle de base expose un rig de 65 os, dont `Head` ; la barbe et la coiffure `Hair_SimpleParted` utilisent les mêmes noms d'os et le même nombre de joints. Cela confirme une compatibilité structurelle de rig pour ces accessoires, pas une validation visuelle ou d'animation.
- Le modèle de base possède trois matériaux (`MI_Hair_1`, `MI_Eyes`, `MI_Superhero_Male`). L'atlas `MI_Superhero_Male` regroupe le corps : aucun matériau indépendant clairement nommé peau, maillot, short ou pantalon n'est présent.
- Les primitives du modèle ne déclarent aucun morph target. Les choix de forme du visage et de morphologie ne peuvent donc pas être considérés comme une personnalisation morphologique réelle sur ce GLTF.
- Le test `tests/p27-player-asset-compatibility.test.mjs` vérifie ces propriétés et rend visible toute modification future de l'asset. Il sert de garde-fou jusqu'à l'approbation d'un modèle de remplacement.

Conséquence : ne pas présenter le modèle actuel comme réaliste ni annoncer que toutes les options du créateur modifient réellement ce personnage. L'intégration finale exige des matériaux PBR séparés, des morph targets faciaux/corporels ou une méthode équivalente validée, un rig retargetable et une vérification visuelle sur Android.


## 17. Fiabilité du chargement asynchrone des personnages

Les promesses de chargement du modèle de base, des animations, de la barbe et des coiffures sont désormais invalidées après un échec réseau/lecture. Une tentative ultérieure peut donc relancer le chargement au lieu de réutiliser éternellement une promesse rejetée. Le montage vérifie aussi si l'instance du joueur a été supprimée pendant le chargement des accessoires ; dans ce cas, le GLTF tardif n'est pas attaché à la scène et ses ressources géométriques/matérielles sont libérées. Les tests vérifient la présence de ces protections. Ce correctif améliore la robustesse du modèle provisoire, sans changer son statut visuel ni prétendre résoudre ses limites de réalisme.


## 18. Propriété des ressources et transition de rendu

La suppression d'une instance de joueur ne doit pas libérer les géométries GLTF partagées par le cache, car d'autres clones peuvent encore les utiliser. Les matériaux clonés par instance sont libérés, tandis que seules les géométries explicitement créées pour les accessoires (cheveux/barbe) sont détruites. Le test de régression vérifie cette séparation. Lors du montage, le modèle GLTF reste masqué jusqu'à la première mise à jour d'animation : le corps de secours reste visible pendant cette transition, ce qui évite le chevauchement des deux représentations sur une frame.


## 19. Propriété explicite des matériaux clonés

La libération est désormais fondée sur une propriété explicite : seuls les matériaux effectivement clonés pour une instance portent le marqueur `p27OwnedByPlayer`. Un matériau source partagé ou non clonable n'est jamais détruit par le nettoyage d'un joueur. La routine de libération est idempotente, afin qu'un double appel de suppression ne déclenche pas une seconde destruction des ressources. Le test couvre à la fois les matériaux partagés et les matériaux détenus par l'instance.


## 20. Coût d'ombres et culling des meshes de joueur

Le rendu des personnages applique une politique mobile mesurée par type de mesh : le corps skinné principal peut projeter l'ombre, les accessoires ne créent pas de passe d'ombre supplémentaire et aucun mesh de joueur ne reçoit les ombres de la scène. Le culling est désactivé sur les meshes skinnés pour éviter qu'une animation étende les membres au-delà d'une bounding sphere statique et fasse disparaître un joueur en bord de caméra. Cette politique réduit les passes d'ombre, mais doit encore être mesurée sur le ZTE Blade A33+ en match complet avant de fixer le profil graphique final.


### Lot 33 — politique de rendu appliquée aux accessoires
La configuration de performance des meshes est maintenant exécutée après le chargement et l'attachement des cheveux et de la barbe. Les accessoires asynchrones reçoivent donc les mêmes règles de rendu mobile que le corps. Un test d'intégration statique verrouille cet ordre afin d'éviter qu'un futur accessoire réintroduise des passes d'ombres coûteuses.


### Lot 34 — poses procédurales des remises en jeu et gestes techniques
Le personnage humanoïde dispose désormais de poses procédurales dédiées aux touches, corners, six mètres et gestes techniques. Les frappes sur coup de pied arrêté utilisent le pied préféré transmis par le joueur ; les gestes techniques produisent un transfert latéral du poids. Ces poses complètent le socle d'animations existant sans prétendre remplacer les clips mocap/animés finaux.


### Lot 35 — signatures corporelles distinctes des gestes techniques
Le moteur transmet désormais l'identifiant du geste choisi (roulette, stepover, double-touch ou body-feint) au modèle humanoïde. Chaque geste possède une pose spécifique : rotation du bassin et contre-rotation du tronc pour la roulette, trajectoire alternée des jambes pour le passement de jambes, touches rapides alternées pour le double contact et transfert latéral pour la feinte de corps. La progression temporelle de l'action pilote ces poses afin qu'elles restent bornées à la durée du geste. Les tests verrouillent la transmission de l'identifiant et la présence des quatre signatures. Il s'agit de poses procédurales complémentaires ; elles ne remplacent pas encore une animation mocap complète ni un test visuel sur téléphone.


### Lot 36 — locomotion orientée et appuis contextuels
La vitesse est maintenant décomposée dans le repère du footballeur (avant/arrière et latéral) avant de calculer la démarche. Le profil d'animation distingue sprint, freinage, marche arrière et pas chassés ; il ajuste cadence, amplitude, flexion de genou, inclinaison du torse et contre-rotation tête/torse pendant les changements de direction. Les entrées sont bornées pour éviter les poses extrêmes. Cette couche ne modifie pas la simulation autoritaire du déplacement ni les collisions : elle améliore uniquement la lecture visuelle des mouvements. Les tests couvrent les quatre situations et les valeurs extrêmes.


### Lot 37 — conduite et protection du ballon sous pression
La physique de conduite identifie maintenant l'adversaire le plus proche du porteur, mesure la pression dans le repère local du joueur et déplace légèrement la trajectoire de touche du côté opposé au défenseur. La qualité de contrôle, la vitesse et le sprint modulent l'allongement de la touche et sa cadence : un joueur technique conserve des touches plus compactes, tandis qu'un joueur moins précis expose davantage le ballon. L'effet reste progressif et borné ; il ne garantit pas la conservation de la possession et ne modifie pas les règles de duel ou les collisions. Des tests couvrent la pression latérale, les écarts de contrôle et les limites numériques.


### Lot 38 — première touche orientée sous pression
La réception d'un ballon libre prend maintenant en compte l'alignement du corps, la vitesse entrante, la note de contrôle, le pied réellement sollicité et la proximité du défenseur le plus proche. Le moteur combine de façon bornée la trajectoire entrante avec une sortie légèrement orientée vers l'avant ; sous pression latérale, la première touche s'écarte du défenseur. Le contact du pied faible et une réception dans le dos augmentent la vitesse résiduelle et rendent le contrôle moins propre. Les informations de réception sont enregistrées sur le joueur pour permettre aux animations contextuelles de s'y raccorder. Les tests couvrent l'orientation, le pied faible, la pression et l'intégration dans la physique. Cela ne remplace pas encore une animation mocap dédiée à chaque type de réception.


### Lot 39 — animation de réception reliée à la première touche
Le modèle humanoïde reçoit maintenant les métadonnées calculées lors de la prise de balle : pied de contact, utilisation du pied faible, qualité de l'amorti, alignement du corps et pression adverse. La pose de contrôle distingue l'appui du pied sollicité, écarte davantage les bras lorsque la réception est difficile et ajoute une protection corporelle discrète sous pression. Les mêmes paramètres alimentent le modèle GLTF et la représentation procédurale de secours. Les tests vérifient la transmission des cinq paramètres et la présence des branches d'animation correspondantes. Ces poses procédurales améliorent la différenciation visuelle mais ne constituent pas encore des clips mocap dédiés ni une validation visuelle sur appareil Android.


## Lot 40 — duels physiques et stabilité au contact

- Profil de duel calculé à partir des attributs déjà existants : force, équilibre, contrôle et stamina en valeurs de repli, sans ajouter de statistique obligatoire au profil.
- La masse de contact répartit le déplacement : un joueur plus puissant est moins repoussé, tandis que le joueur léger absorbe davantage le déplacement.
- La stabilité module la réponse de vitesse au contact et conserve une différence mesurée entre joueurs, sans collision spectaculaire ni avantage absolu.
- Les collisions entre adversaires enregistrent l'intensité et l'identifiant du rival pour permettre une réaction animée ultérieure.
- Les collisions entre coéquipiers gardent une réponse neutre pour éviter que les duels ne perturbent les déplacements collectifs.
- Tests couvrant les profils d'attributs, la répartition du déplacement, la conservation de vitesse et les métadonnées de contact.
- Limite : ce lot n'implémente pas encore le déclenchement visuel complet d'une épaule, la chute, ni la perte automatique du ballon. Ces réactions doivent être raccordées au système d'animation et de possession séparément.


## Lot 41 — réaction visuelle aux contacts

- Le résultat de collision transmet l'intensité du duel et le côté du contact dans le repère du footballeur.
- Au-dessus d'un seuil d'impact, le joueur déclenche une courte animation de déséquilibre et de récupération, avec délai anti-répétition.
- Le rig humanoïde et le mannequin de secours disposent d'une pose de contact : flexion du bassin et du tronc, bras d'équilibre, appuis décalés.
- Les gestes majeurs déjà actifs (tacle, plongeon, frappe, passe et geste technique) ne sont pas interrompus par cette réaction.
- Les tests contrôlent le raccord collision → état d'animation → données du rig.
- Limite : cette réaction ne simule pas encore une chute complète ni une perte de possession automatique ; elle reste une réponse visuelle courte au contact.


## 19. Protection de balle et réaction individuelle au contact — Lot42 à Lot45

La conduite sous pression exploite désormais les attributs existants de contrôle, force et équilibre. Le profil de dribble calcule une qualité de protection bornée : elle réduit légèrement la dégradation de la fréquence des touches et module l'écart latéral du ballon, sans supprimer la pression adverse ni garantir la conservation.

La simulation expose cette qualité sur le porteur pour faciliter les futurs retours visuels et gameplay. Lors d'un duel, l'intensité de réaction individuelle est pondérée par la stabilité corporelle de chaque joueur ; deux joueurs au même contact ne subissent donc pas nécessairement la même réaction. Les tests couvrent l'avantage physique borné et l'effet de stabilité.

Limite actuelle : ces lots n'implémentent pas encore un système complet de tacle avec perte de possession, faute, chute et récupération automatique. Ils améliorent la conduite et la réponse au contact existantes sans prétendre remplacer cette future couche de duel.


## 20. Ajustement de la première touche par stabilité corporelle — Lot48/Lot49

La première touche conserve son socle technique (contrôle, vitesse entrante, orientation et pied faible). Sous pression, une stabilité corporelle issue de l'équilibre et de la force réduit légèrement la pénalité de réception. Cet effet est borné et ne compense pas une mauvaise orientation, un ballon trop rapide ou le pied faible. Des tests de monotonie vérifient l'avantage sans supprimer les autres facteurs.


## 21. Résistance physique du porteur aux tacles — Lot51/Lot52

Le calcul de réussite d'un tacle tient désormais compte de la force et de l'équilibre du porteur, en plus du contrôle, de la défense, du tacleur, de la distance et de la vitesse de fermeture. La résistance est une correction modérée de la probabilité, puis le résultat reste borné par les limites existantes. Elle ne signifie pas qu'un porteur robuste ne peut plus être taclé.


## 22. Fatigue et qualité de conduite sous pression — Lot57/Lot58

La fatigue réelle du match (stamina normalisée 0–1) réduit progressivement la qualité de protection de balle : la fréquence de toucher est un peu moins favorable sous pression et l'écart de protection latéral diminue. L'effet est cumulatif avec la baisse de vitesse et d'accélération déjà appliquée dans le déplacement, mais reste borné pour préserver la maniabilité. Le test compare un joueur frais et fatigué à attributs identiques.


## 23. Synthèse de cohérence physique — Lots42 à Lot60

Les attributs physiques et techniques agissent désormais à plusieurs moments distincts et testés :

1. **Conduite :** contrôle, vitesse, pression, force, équilibre et fatigue modulent le toucher et la protection.
2. **Réception :** orientation, pied dominant/faible, contrôle, pression et stabilité modulent l'absorption du ballon.
3. **Tacle :** défense/tacle du défenseur et contrôle/force/équilibre du porteur modulent le score borné.
4. **Contact corps-corps :** masse et stabilité modulent déplacement, vitesse résiduelle et réaction animée.
5. **Fatigue :** diminue progressivement vitesse, accélération et qualité de conduite ; elle ne bloque pas les commandes.

Ces systèmes restent des approximations de gameplay et non une simulation médicale ou biomécanique complète. Les prochaines couches doivent s'intégrer aux résultats de tacle déjà existants plutôt que créer un second système concurrent de possession.
