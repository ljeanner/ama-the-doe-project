# Fabric

Plateforme analytique de la démo : Eventstream, Eventhouse (télémétrie et événements), Lakehouse (historique métier).

## Déploiement

```powershell
az login --tenant <tenant>
.\deploy.ps1 -WorkspaceName ama-meridian [-CapacityName <capacité>]
```

Le script crée l'espace de travail, le Lakehouse, l'Eventhouse et l'Eventstream (idempotent). Il demande une capacité Fabric active.

**Non testé** : il n'a pas été exécuté contre un tenant Fabric. À valider au premier passage.

## Étape manuelle

Dans le portail Fabric, sur l'Eventstream : ajouter une source « Custom endpoint », la router vers l'Eventhouse et le Lakehouse. Renseigner ensuite l'URL de connexion de la source :

```powershell
$env:MERIDIAN_FABRIC_EVENTSTREAM_SOURCE_URL = 'https://api.fabric.microsoft.com/v1/workspaces/<ws>/eventstreams/<es>/sources/<source>/connection'
```

Mission Operations (`../mission-operations`) envoie à cet Eventstream les instantanés de demandes, les événements d'audit et les résultats d'agents. Sans cette variable, lancer avec `MERIDIAN_FABRIC_ENABLED=false`.

## Reste à faire

- Automatiser la source Custom endpoint et le routage (définition de l'Eventstream).
- Export de Log Analytics vers Fabric pour la télémétrie des agents.
- Modèle sémantique et rapport Power BI.
