# P27 V1 — sources candidates pour les ressources audio

Les pages ci-dessous annoncent explicitement une licence CC0 1.0 et l'usage commercial autorisé. Les fichiers ne sont pas encore copiés dans le dépôt : cette liste est un registre de provenance, pas une déclaration d'intégration.

Vérification des sources effectuée le 29 novembre 2026 : la bibliothèque publique SFXMint indique une licence CC0 1.0 pour ses sons, y compris l'usage commercial sans attribution. Les pages précisent que les sons sont générés par IA ou synthèse procédurale : ce sont des effets sonores de bibliothèque, pas des enregistrements de terrain/stade. Voir https://sfxmint.com/license et https://sfxmint.com/about.

| Usage P27 | Ressource candidate | Format / durée annoncée | Source directe | Page licence |
|---|---|---:|---|---|
| Passe / contact ballon | Inflated Soccer Ball Kick 01 | MP3 / 0,8 s | https://sfxmint.com/dl/soccer-ball-kick-01.mp3 | https://sfxmint.com/sounds/soccer-ball-kick-01 |
| Tir puissant | Hard Kick Soccer Ball Kick 05 | MP3 / 0,3 s | https://sfxmint.com/dl/soccer-ball-kick-05.mp3 | https://sfxmint.com/sounds/soccer-ball-kick-05 |
| Filet | Goal Net Soccer Ball Kick 09 | MP3 / 1,4 s | https://sfxmint.com/dl/soccer-ball-kick-09.mp3 | https://sfxmint.com/sounds/soccer-ball-kick-09 |
| Poteau / barre | Goal Post Soccer Ball Kick 10 | MP3 / 1,6 s | https://sfxmint.com/dl/soccer-ball-kick-10.mp3 | https://sfxmint.com/sounds/soccer-ball-kick-10 |
| Ambiance de fond | Murmuring Stadium Crowd 03 | 18,9 s, WAV préparé pour boucle ; MP3 avec petite coupure au rebouclage | https://sfxmint.com/dl/stadium-crowd-03.mp3 (MP3) ; WAV à récupérer depuis la page | https://sfxmint.com/sounds/stadium-crowd-03 |
| Réaction après but | Goal Cheering Stadium Crowd 02 | MP3 / 5,7 s | https://sfxmint.com/dl/stadium-crowd-02.mp3 | https://sfxmint.com/sounds/stadium-crowd-02 |
| Sifflet arbitre | Referee Whistle Blow (variantes) | MP3/WAV / env. 1–2 s | https://sfxmint.com/sounds/instrument-whistle | https://sfxmint.com/sounds/instrument-whistle |

## Conditions d'intégration

1. Vérifier la licence CC0 et conserver une copie locale de la page de provenance au moment de l'import.
2. Préférer OGG ou MP3 mono à débit raisonnable pour les effets courts. Pour l'ambiance Murmuring Stadium Crowd 03, récupérer le WAV : la page source indique que le WAV est préparé pour une boucle sans couture, alors que le MP3 ajoute une courte coupure à chaque répétition.
3. Ne pas charger les sons en préchargement complet au lancement ; les charger à la demande et les mettre en cache après première utilisation.
4. Déclencher les sons de public uniquement sur les événements de match confirmés. Ne pas superposer une réaction de but à un but annulé.
5. Garder le fallback synthétisé léger si une ressource est absente ou si l'appareil refuse la lecture.
6. Les voix du commentateur FR/EN doivent faire l'objet d'un sourcing distinct ; aucune voix n'est déclarée disponible à ce stade.

## État

- Effets procéduraux : intégrés et couverts par tests automatisés ; routage vers le volume maître ajouté.
- Événements gameplay : raccordés et testés.
- Ressources audio CC0 listées : oui.
- Fichiers audio binaires intégrés : non.
- Commentaire vocal FR/EN : non intégré.
- Gestion de lecture/bouclage d'ambiance : présente dans le gestionnaire ; piste réelle absente et non démarrée en match.
