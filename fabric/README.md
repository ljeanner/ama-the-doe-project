# Fabric

Plateforme analytique de la démo : Eventstream, Eventhouse (télémétrie et événements), Lakehouse (historique métier).

## Déploiement

```powershell
az login --tenant <tenant>
.\deploy.ps1 -WorkspaceName ama-meridian [-CapacityName <capacité>]
```

Le script crée l'espace de travail, le Lakehouse, l'Eventhouse et l'Eventstream (idempotent). Il demande une capacité Fabric active.

Le script crée aussi la table KQL `events`, la définition de l'Eventstream (source Custom endpoint, destinations Eventhouse et Lakehouse) et affiche l'URL de connexion. `-EnvFile <fichier>` y ajoute `MERIDIAN_FABRIC_EVENTSTREAM_SOURCE_URL`.

Validé le 29/11/2026 sur un tenant réel (capacité F8). Les destinations passent par l'état « Creating » quelques minutes.

Mission Operations (`../mission-operations`) envoie à cet Eventstream les instantanés de demandes, les événements d'audit et les résultats d'agents. Sans cette variable, lancer avec `MERIDIAN_FABRIC_ENABLED=false`.

## Reste à faire

- Export de Log Analytics vers Fabric pour la télémétrie des agents.
- Modèle sémantique et rapport Power BI.
