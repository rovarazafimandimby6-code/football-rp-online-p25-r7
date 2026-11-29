# Football RP Online P27 V1 — Audio et langues

## Périmètre V1 validé

- Langue de l'interface : malagasy et français ; anglais proposé comme option d'extension.
- Langue du commentateur : français, anglais ou désactivé. Le commentaire vocal malagasy est hors périmètre V1.
- Les deux choix sont indépendants et persistés localement dans `fpro-menu-preferences`.
- Réglages séparés : volume des effets, ambiance et commentateur, plus coupure générale.
- Aucun fond musical.

## Implémentation commencée

- `src/p27-language.js` : normalisation des langues, dictionnaire de base et application des libellés marqués.
- `src/p27-audio.js` : gestionnaire audio léger, effets procéduraux et directeur de commentaire contextuel FR/EN utilisant la synthèse vocale native du navigateur lorsqu'une voix système est disponible.
- `src/main.js` : écran Paramètres connecté aux préférences persistantes ; retour au menu sans réinitialiser la carrière.
- `p27-game-ui.css` : présentation compacte adaptée au hub mobile.
- `tests/p27-audio-language.test.mjs` : tests unitaires et intégration des réglages.

## Limites explicites — non validé comme terminé

- Le dictionnaire actuel couvre les libellés des paramètres, pas encore l'ensemble des écrans du jeu.
- Aucun fichier audio réaliste de ballon, filet, public, ambiance de stade ou de voix de commentateur n'a encore été ajouté au dépôt. Les effets actuels sont des signaux synthétisés légers, pas des enregistrements réalistes.
- Les événements réels du moteur transmettent maintenant minute virtuelle, score, période, nom du club, équipe et joueur lorsque ces informations sont disponibles. Le directeur de commentaire priorise les buts, arrêts et poteaux, limite les interventions, alterne les formulations et respecte la langue choisie. Il détecte aussi les séquences de trois passes ou plus et peut qualifier la frappe qui suit de combinaison collective. Les buts peuvent nommer le buteur et distinguer la seconde période ; une voix système installée correspondant à la langue choisie est privilégiée lorsqu'elle est exposée par le navigateur.
- Le commentaire vocal utilise provisoirement la synthèse vocale native Android/navigateur ; le rendu, les voix installées et la prononciation dépendent de l'appareil. Ce n'est pas encore une voix de commentateur enregistrée en studio.
- La disponibilité d'une voix française ou anglaise doit être vérifiée avant de l'afficher comme opérationnelle.
- Les essais sur appareil Android restent à faire.

## Ordre de réalisation restant

1. Étendre le dictionnaire à tous les écrans V1 et vérifier les textes malagasy/français.
2. Ajouter des ressources courtes sous licence compatible : ballon, tirs, poteaux, filet, sifflet, UI.
3. Raccorder les événements réels du match au gestionnaire audio, sans déclencher de sons sur des actions non confirmées.
4. Ajouter une boucle d'ambiance de stade légère, activée uniquement pendant un match.
5. Tester la synthèse vocale sur Android, puis remplacer/compléter par des voix FR/EN enregistrées de qualité si les ressources et licences sont validées.
6. Vérifier la mise en cache, la reprise après interruption, les volumes et la consommation mémoire sur Android.
7. Exécuter la suite complète et tester sur téléphone.

Aucune fusion, aucun déploiement distant et aucune génération d'APK ne sont inclus dans ce chantier sans autorisation distincte.
