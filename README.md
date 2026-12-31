# Flips Skyblock

Page web qui analyse en direct le bazar et l'Hôtel des ventes d'Hypixel Skyblock pour proposer des flips détaillés : orders bazar, crafts, forge, achats PNJ et fusions à l'enclume. Chaque flip explique comment le faire, ce qu'il faut faire ou éviter, son risque et sa difficulté.

- `index.html`, `app.js`, `style.css` : la page (aucune dépendance, données chargées depuis l'API publique Hypixel par le navigateur).
- `data/recipes.json` : recettes tirées de NotEnoughUpdates-REPO (mis à jour chaque semaine par `.github/workflows/recipes.yml`).
- `data/history.json`, `data/snap/` : photo du bazar toutes les 2 h et historique 7 jours (`.github/workflows/snapshot.yml`), pour détecter les manipulations et servir de secours.

## Mode Long (1 à 2 jours)
`pepites.js` calcule les flips du mode « Long » (fusions de shards, livres combinés, forge, crafts, orders calmes, vente au PNJ) à partir de `data/history.json`. Les paires de fusion sont dans `data/fusions.json`, établies depuis les listes d'attributs du wiki SkyBlock ; à refaire si Hypixel change les recettes.

## Ventes de l'Hôtel des ventes
`scripts/ah_sales.py` (workflow `ah.yml`, toutes les 3 h) observe les ventes terminées pendant 20 minutes et écrit `data/ah.json`. La page s'en sert pour le prix et la vitesse de vente des crafts vendus à l'AH.

## Vitesse des orders
`scripts/fills.py` (workflow `fills.yml`, toutes les 3 h) enregistre le carnet toutes les 20 s pendant 1 h, y rejoue un buy order et un sell offer par item, et cumule les vitesses obtenues dans `data/flow.json`. La page en tire les temps et les quantités (`fillPlan` dans `app.js`).
