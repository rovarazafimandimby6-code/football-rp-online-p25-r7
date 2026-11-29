# P27 — Indicateurs de réputation pour le sponsoring

## Joueurs
Le module expose les indicateurs bruts issus des carrières serveur finalisées : matchs, résultats, buts, passes, notes disponibles, distinctions et forme récente. Les données indiquent la taille de l'échantillon et les limites de conservation de l'historique.

## Clubs
Les indicateurs de club sont agrégés depuis `CompetitionStore.competitionHistoricalRecords()`, qui reconstruit les statistiques à partir des rencontres officielles finalisées. Cette première version limite volontairement l'agrégation aux compétitions de type `league` afin de ne pas mélanger championnats, coupes et barrages. Les saisons/compétitions sont conservées séparément dans l'historique.

## Limites
- Aucun score global de réputation.
- Aucun poids arbitraire entre résultats, notes, buts ou régularité.
- Aucun seuil de déblocage des cinq niveaux de sponsors.
- Les coupes et barrages ne sont pas encore inclus dans l'évidence club.
- Aucune génération automatique d'offre ni candidature n'est activée par ces indicateurs.

Les règles de score et de déblocage ne seront ajoutées qu'après calibration et validation.
