# P27 — Données de réputation pour le sponsoring

## Première étape : preuves de carrière joueur

Le module `server/p27-sponsor-reputation.js` expose des indicateurs bruts issus de `JsonCareerStore.getPlayerCareer()`, donc des matchs finalisés et enregistrés côté serveur. Il fournit notamment les matchs, victoires/nuls/défaites, taux de victoire, buts, passes décisives, ratios par match, minutes, distinctions, notes disponibles et forme récente.

La sortie précise la taille de l'échantillon de notes et indique si l'historique conservé est tronqué. Les totaux de carrière restent distincts des statistiques calculées sur les matchs encore conservés.

## Ce qui n'est volontairement pas activé

- Aucun score global de réputation.
- Aucun poids arbitraire entre résultats, notes, buts ou régularité.
- Aucun seuil de déblocage des cinq niveaux de sponsors.
- Aucune génération automatique d'offre.
- Aucune réputation de club : les indicateurs de classement/résultats des clubs doivent être raccordés à leur source compétitive autoritaire avant calcul.

Cette étape prépare une calibration fondée sur les données réelles. Les règles de score et de déblocage seront ajoutées seulement après validation des critères et des seuils.

## Exposition API

La réponse authentifiée de `GET /api/sponsorships` inclut maintenant `playerEvidence` pour le joueur lié à la session. Cette propriété contient uniquement les indicateurs bruts ci-dessus ; elle ne détermine ni admissibilité ni niveau sponsor. Les propositions et contrats restent inchangés.
