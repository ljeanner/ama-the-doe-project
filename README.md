# ama-the-doe-project

Accélérateur de démo Meridian : une version simplifiée de l'architecture cible, déployable sur Azure.
Les données sont synthétiques. La couche réseau privée (Private Link, VNet, Front Door, Firewall) est volontairement hors périmètre ; le périmètre fonctionnel est le même que celui de l'architecture cible.

## Contenu

| Dossier | Rôle | État |
| --- | --- | --- |
| `services/` | Faux services : API qui simulent les systèmes du client (CRM, simulator, OrbitPlanner, GroundLink, GeoFactory, MissionControl) sur Azure Container Apps, déployés avec `azd` (`infra/`, `azure.yaml`) ; contrats MCP dans `docs/`, collection `bruno/`. | Repris du projet existant |
| `services/infra` | APIM qui expose les API REST et les MCP (6 serveurs MCP, lecture seule sauf `submit_human_review`). | Repris du projet existant |
| `foundry/` | Projet Foundry `meridian-agents` : 5 agents, Foundry IQ (MCP comme sources de connaissance), évaluations. | Repris du projet existant |
| `rayfin/` | Application Rayfin : plan de contrôle des agents, approbation humaine. | Repris du projet existant |
| `mission-operations/` | Console Mission Operations : appelle les agents Foundry et envoie les événements à l'Eventstream Fabric (`MERIDIAN_FABRIC_EVENTSTREAM_SOURCE_URL`). | Repris, URL Fabric rendue configurable |
| `fabric/` | Script de déploiement Fabric (espace de travail, Eventstream, Eventhouse, Lakehouse). Source Custom endpoint à ajouter à la main. | **Nouveau, non testé** |

`scenarios/` et `eo-operator-explorer/` (sources partagées, sans application) sont requis par `mission-operations/`.

## Hors périmètre de la démo

Export Control, Teams / Microsoft 365, Agent 365, bases PostgreSQL dédiées par service, Fabric IQ, Activator, réseau privé.

## Régions

Foundry en Sweden Central (l'Agent Service n'est pas disponible en North Europe) ; applications, AI Search, Log Analytics en North Europe.

## Démarrage

Chaque dossier contient son propre README. Ordre prévu : `services/` (azd up) → `foundry/` → `rayfin/` → Fabric.

## Schémas

Les schémas d'architecture cible (existant / nouveau / inclus dans l'accélérateur) sont dans `docs/` : `meridian_blog_architecture.html` et `meridian_azure_landing_zone.html`.




