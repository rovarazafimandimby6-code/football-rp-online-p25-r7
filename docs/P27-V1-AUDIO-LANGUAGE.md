# Football RP Online P27 V1 — Audio et langues

## Périmètre V1 validé

- Langue de l'interface : malagasy et français ; anglais proposé comme option d'extension.
- Langue du commentateur : français, anglais ou désactivé. Le commentaire vocal malagasy est hors périmètre V1.
- Les deux choix sont indépendants et persistés localement dans `fpro-menu-preferences`.
- Réglages séparés : volume des effets, ambiance et commentateur, plus coupure générale.
- Aucun fond musical.

## Implémentation commencée

- `src/p27-language.js` : normalisation des langues, dictionnaire de base et application des libellés marqués.
- `src/p27-audio.js` : gestionnaire audio léger, clic UI synthétisé, effets procéduraux déclenchés par événement (passe, tir, but, arrêt, faute, tacle, rebond, poteau, coup d'envoi), lecture de ressources audio optionnelles et gestion start/stop d'une boucle d'ambiance.
- `src/main.js` : écran Paramètres connecté aux préférences persistantes ; retour au menu sans réinitialiser la carrière.
- `p27-game-ui.css` : présentation compacte adaptée au hub mobile.
- `tests/p27-audio-language.test.mjs` : tests unitaires et intégration des réglages.

## Limites explicites — non validé comme terminé

- Le dictionnaire actuel couvre les libellés des paramètres, pas encore l'ensemble des écrans du jeu.
- Aucun fichier audio réaliste de ballon, filet, public, ambiance de stade ou de voix de commentateur n'a encore été ajouté au dépôt. Les effets actuels sont des signaux synthétisés légers, pas des enregistrements réalistes.
- Les événements réels du moteur sont raccordés au gestionnaire ; les signaux synthétisés fournissent un retour sonore provisoire. Les sons réalistes et la boucle d'ambiance nécessitent des ressources audio sous licence compatible.
- La disponibilité d'une voix française ou anglaise doit être vérifiée avant de l'afficher comme opérationnelle.
- Les essais sur appareil Android restent à faire.

## Ordre de réalisation restant

1. Étendre le dictionnaire à tous les écrans V1 et vérifier les textes malagasy/français.
2. Ajouter des ressources courtes sous licence compatible : ballon, tirs, poteaux, filet, sifflet, UI.
3. Raccorder les événements réels du match au gestionnaire audio, sans déclencher de sons sur des actions non confirmées.
4. Ajouter une boucle d'ambiance de stade légère, activée uniquement pendant un match.
5. Intégrer les voix de commentaire français/anglais et les déclencheurs contextuels anti-répétition.
6. Vérifier la mise en cache, la reprise après interruption, les volumes et la consommation mémoire sur Android.
7. Exécuter la suite complète et tester sur téléphone.

Aucune fusion, aucun déploiement distant et aucune génération d'APK ne sont inclus dans ce chantier sans autorisation distincte.
