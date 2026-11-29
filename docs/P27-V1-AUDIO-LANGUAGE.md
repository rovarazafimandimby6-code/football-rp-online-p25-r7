# Football RP Online P27 V1 — Audio et langues

## Périmètre V1 validé

- Langue de l'interface : malagasy et français ; anglais activable si les traductions de l'écran sont disponibles.
- Langue du commentateur : français, anglais ou désactivé. Le commentaire vocal malagasy est hors périmètre V1.
- Les deux choix sont indépendants et persistés localement dans `fpro-menu-preferences`.
- Réglages séparés : volume des effets, ambiance et commentateur, plus coupure générale.
- Aucun fond musical.

## Implémentation commencée

- `src/p27-language.js` : normalisation des langues, dictionnaire de base et application des libellés marqués.
- `src/p27-audio.js` : gestionnaire audio léger, volumes centralisés, effets procéduraux et directeur de commentaire contextuel FR/EN utilisant la synthèse vocale native du navigateur lorsqu'une voix système est disponible.
- Les effets des événements de match sont centralisés dans ce gestionnaire : volume des effets et coupure générale s'appliquent sans doublons aux passes, tirs, buts, arrêts, fautes, tacles, rebonds, poteaux et coups d'envoi.
- `src/main.js` : écran Paramètres connecté aux préférences persistantes ; retour au menu sans réinitialiser la carrière.
- `p27-game-ui.css` : présentation compacte adaptée au hub mobile.
- `tests/p27-audio-language.test.mjs` : tests unitaires et intégration des réglages.

## Limites explicites — non validé comme terminé

- Le dictionnaire actuel couvre les libellés des paramètres, pas encore l'ensemble des écrans du jeu.
- Aucun fichier audio binaire de ballon, filet, public, ambiance de stade ou de voix de commentateur n'a encore été ajouté au dépôt. Les effets de match restent synthétisés ; ils ne sont pas des enregistrements réalistes.
- Le gestionnaire possède les fonctions de lecture/bouclage/arrêt d'une piste d'ambiance, mais aucune ressource locale d'ambiance n'est encore fournie ni démarrée en match : le curseur d'ambiance ne produit donc pas encore de son réel.
- Les événements réels du moteur transmettent minute virtuelle, score, période, nom du club, équipe et joueur lorsque ces informations sont disponibles. Le directeur priorise les buts, arrêts et poteaux, limite les interventions et alterne les formulations.
- Les séquences de trois passes ou plus sont reconnues comme construction collective. Une récupération réussie sur un porteur adverse ouvre une fenêtre de 12 secondes réelles pour identifier une contre-attaque ; elle est refermée après le tir, une faute, un but, un coup d'envoi ou un changement d'équipe.
- Les tirs transmettent leur distance au but et leur statut cadré selon le même seuil que les statistiques du match. Le commentateur peut donc qualifier une frappe cadrée de près de grosse occasion, sans prétendre qu'un tir non cadré l'est.
- Les buts peuvent nommer le buteur et distinguer la seconde période ; les annonces de mi-temps et de fin de match sont désormais transmises au commentateur comme événements prioritaires. Le redémarrage de la seconde période est également annoncé, y compris en match en ligne. Une voix système installée correspondant à la langue choisie est privilégiée lorsqu'elle est exposée par le navigateur.
- Le commentaire vocal utilise provisoirement la synthèse vocale native Android/navigateur ; le rendu, les voix installées et la prononciation dépendent de l'appareil. Ce n'est pas encore une voix de commentateur enregistrée en studio.
- La voix système est choisie parmi celles exposées par Android/navigateur ; si la liste des voix est disponible mais qu'aucune ne correspond à la langue sélectionnée, le commentaire est bloqué plutôt que prononcé avec une voix connue comme incorrecte. Si le navigateur ne fournit aucune liste, la sélection de langue reste une indication système.
- Les essais sur appareil Android restent à faire.

## Ordre de réalisation restant

1. Étendre le dictionnaire à tous les écrans V1 et vérifier les textes malagasy/français.
2. Vérifier les licences et intégrer des ressources courtes : ballon, tirs, poteaux, filet, sifflet et interface.
3. Ajouter et intégrer les ressources audio réelles sous licence compatible, sans remplacer les effets provisoires avant vérification.
4. Fournir puis raccorder une boucle d'ambiance de stade légère, activée uniquement pendant un match et arrêtée à la sortie/fin du match.
5. Tester la synthèse vocale sur Android, puis remplacer/compléter par des voix FR/EN enregistrées de qualité si les ressources et licences sont validées.
6. Vérifier la mise en cache, la reprise après interruption, les volumes et la consommation mémoire sur Android.
7. Exécuter la suite complète et tester sur téléphone.

Aucune fusion, aucun déploiement distant et aucune génération d'APK ne sont inclus dans ce chantier sans autorisation distincte.


### Suite d'amélioration — transitions et occasions
- Le moteur marque une contre-attaque uniquement après une récupération confirmée sur un porteur adverse ; la fenêtre de détection utilise 12 secondes réelles de match, pas le chronomètre virtuel.
- Les annonces de transition sont disponibles en français et anglais.
- Les tirs transmettent la distance au but et le statut cadré calculé avec le même seuil que les statistiques.
- Les annonces de grosse occasion sont limitées aux tirs cadrés à courte distance ; elles ne sont pas déclenchées pour un tir simplement puissant ou non cadré.
- Tests ajoutés pour les annonces de contre-attaque, de frappe cadrée de près et les arrêts contextuels. La CI complète du head `d60b6b9fa1054feae569190b224e1f66c8be834c` est réussie (push et pull request).


### Précision du commentaire de but
- Le commentaire tient compte de l'équipe qui vient réellement de marquer et du score après le but.
- Il distingue désormais la prise de l'avantage, l'augmentation d'une avance déjà acquise et la réduction d'un retard.
- Si l'équipe qui marque n'est pas identifiable dans les données de l'événement, le texte reste neutre au lieu d'attribuer une avance à la mauvaise équipe.
- Tests de non-régression ajoutés pour les trois situations et le cas où l'équipe n'est pas fournie.

### Fiabilité des réglages audio
- Lors de l'enregistrement des paramètres, le directeur annule immédiatement toute phrase vocale déjà en attente avant d'appliquer le nouveau volume, la langue ou la coupure générale.
- Cette annulation ne détruit pas le directeur : les commentaires suivants restent possibles si les réglages le permettent.
- Test dédié ajouté pour distinguer l'annulation ponctuelle de l'arrêt définitif du commentateur.
