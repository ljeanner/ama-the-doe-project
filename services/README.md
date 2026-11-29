# Meridian — démonstration Azure d'observation de la Terre

Ce dépôt prépare une démonstration **fictive** de Meridian. Il ne contient pas les applications privées de l'architecture actuelle : il propose quatre API de démonstration sur Azure et un simulateur pour les systèmes privés et opérationnels. Les données, opportunités et résultats sont illustratifs.

La cible de démonstration a été validée et déployée avec `azd` en North Europe le 12 novembre 2026. Les API ont été vérifiées via APIM et les quatre bases PostgreSQL avec des données fictives. Cette démonstration n'est pas une architecture de production ; chaque nouveau déploiement reste soumis aux quotas, politiques et permissions de sa souscription.

## Architecture proposée pour la démonstration

```mermaid
flowchart LR
    Client --> APIM[Azure API Management]
    APIM --> OP[OrbitPlanner API]
    APIM --> GL[GroundLink API]
    APIM --> GF[GeoFactory API]
    APIM --> MC[MissionControl API]
    APIM --> SIM[Simulateur API]
    OP --> SIM
    OP & GL & GF & MC --> DB[(PostgreSQL Flexible Server)]
```

Les quatre API et le simulateur sont hébergés dans Azure Container Apps. PostgreSQL héberge une base par application, toutes sur un même serveur. Azure Container Registry conserve les images et Log Analytics collecte les journaux. APIM expose les routes métier et celles du simulateur. La construction de l'image est configurée via Azure Container Registry ; Azure Developer CLI (`azd`) déploie les cinq services.

Six endpoints MCP distincts sont également exposés via APIM, dont `/mcp/crm/` hébergé
par le simulateur : lecture des huit clients synthétiques de Mission Operations et
de leurs références non vérifiées, avec provenance versionnée/datée. Les contrats
ou droits inconnus restent en revue humaine, sans clearance juridique ni garantie SLA.
Voir le [contrat MCP et ses limites](docs/api.md#mcp-pour-foundry--première-version-limitée).

Dans le scénario d'architecture existante, les applications et leurs données sont dans le cloud privé, et la self-hosted gateway est dans ce cloud. **La démo les déplace dans Azure et n'installe pas de self-hosted gateway** : elle ne démontre donc pas une connectivité hybride réelle.

| API | Rôle du prototype | Données enregistrées |
|---|---|---|
| OrbitPlanner | Simuler des opportunités, puis créer séparément une réservation fictive | Demande et satellite |
| GroundLink | Enregistrer un transfert fictif | Demande et station |
| GeoFactory | Enregistrer un produit fictif, sans traiter d'image | Demande et référence de manifeste |
| MissionControl | Soumettre un plan à une revue humaine fictive | Demande, plan et statut de revue |
| Simulateur | Fournir des opportunités et stations synthétiques | Aucune |

Une simulation OrbitPlanner ne crée pas de réservation. MissionControl ne propose **aucun endpoint de commande ou d'autorisation de vol**. Les API n'appliquent pas de workflow complet ni de contrôle de cohérence entre leurs enregistrements : les identifiants échangés sont des références de démonstration.

Les chiffres de référence viennent du dataset Meridian du scénario : 30 satellites (15 radar et 15 optiques), cinq plans orbitaux, trois stations et quatre antennes. L'opportunité renvoyée par le simulateur est une simple illustration, pas une prédiction orbitale.

## Prérequis

* Azure Developer CLI (`azd`), Azure CLI avec Bicep, Node.js 22 ou plus récent et npm.
* Une souscription et une région Azure **validées par le propriétaire** ; les fournisseurs `Microsoft.App`, `Microsoft.ContainerRegistry`, `Microsoft.DBforPostgreSQL`, `Microsoft.ApiManagement`, `Microsoft.ManagedIdentity` et `Microsoft.OperationalInsights` doivent être disponibles.
* Des droits pour créer un groupe de ressources, les ressources ci-dessus et l'attribution de rôle **AcrPull** au niveau du registre. Vérifier également l'autorisation d'utiliser Azure Container Registry Tasks pour les constructions distantes.
* Une adresse e-mail d'administration APIM et un mot de passe PostgreSQL répondant aux règles Azure.

## Après validation de la cible : déploiement avec `azd`

Depuis la racine du dépôt, après avoir sélectionné la souscription et obtenu l'accord sur la région et les coûts :

```powershell
azd auth login
azd env new meridian-demo
azd env set AZURE_SUBSCRIPTION_ID "<subscription-id>"
azd env set AZURE_LOCATION "<region-azure>"
azd env set APIM_PUBLISHER_EMAIL "<email-administrateur>"
azd env set AZURE_POSTGRES_PASSWORD "<mot-de-passe>"
$mcpBackendKey = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
azd env set AZURE_MCP_BACKEND_KEY $mcpBackendKey
Remove-Variable mcpBackendKey
azd up
```

`azd up` provisionne l'infrastructure puis construit et déploie les cinq services. `azd provision` puis `azd deploy` constituent les étapes séparées équivalentes. Les images initiales de démonstration Container Apps sont remplacées lors de `azd deploy` : un provisionnement sans déploiement du code ne fournit pas les API Meridian. La sortie `AZURE_API_MANAGEMENT_ENDPOINT` indique l'URL de la passerelle. Les noms des applications sont découverts par les tags `azd-service-name`.

**Secrets :** `azd env set` enregistre les valeurs dans `.azure\<environnement>\.env`, en clair sur la machine. Le dossier est exclu de Git, mais il faut protéger le poste, ne pas partager le fichier et éviter d'exposer le mot de passe dans l'historique du terminal. En Azure, le paramètre Bicep est sécurisé et Container Apps le stocke comme secret. Le compte PostgreSQL administrateur est partagé par les quatre prototypes : il n'isole pas les privilèges entre domaines.

`AZURE_MCP_BACKEND_KEY` est le secret interne entre APIM et les endpoints MCP ; le générer une seule fois
par environnement, puis conserver la valeur pour les déploiements suivants. Ce n'est pas la clé
d'abonnement APIM à configurer dans Foundry. Une rotation coordonnée nécessite provisionnement puis
redéploiement et peut interrompre temporairement l'accès MCP.

### Vérification après déploiement

Récupérer une clé de souscription APIM autorisée via le portail Azure, sans la committer ni l'inscrire dans les journaux. Remplacer les placeholders ci-dessous dans une session de terminal privée :

```powershell
$gateway = (azd env get-value AZURE_API_MANAGEMENT_ENDPOINT).TrimEnd('/')
$headers = @{ 'Ocp-Apim-Subscription-Key' = '<cle-apim>' }
Invoke-RestMethod "$gateway/simulator/stations" -Headers $headers
Invoke-RestMethod "$gateway/orbitplanner/simulate" -Method Post -Headers $headers `
  -ContentType 'application/json' -Body '{"requestId":"AR-1842"}'
```

Les réponses doivent indiquer `simulated: true` ; la simulation doit également renvoyer `reservationCreated: false`. Les autres appels et exemples figurent dans [le contrat des API](docs/api.md). Une réponse HTTP 500 indique une erreur réelle du service ou du simulateur : consulter les logs Container Apps au lieu de la considérer comme un résultat métier.

### Scénario complet dans Bruno

La collection [Bruno](bruno/README.md) exécute un parcours séquentiel du simulateur à OrbitPlanner, GroundLink, GeoFactory et MissionControl. Elle crée puis relit des enregistrements fictifs dans les quatre API, réutilise leurs références et vérifie chaque réponse. Ouvrir le dossier `bruno` dans Bruno, renseigner la clé APIM comme variable secrète de l'environnement **North Europe**, puis lancer toute la collection. Le parcours montre les intégrations illustratives ; il ne constitue pas un workflow métier automatisé.

## Vérification locale sans abonnement Azure

```powershell
npm ci
az bicep build --file .\infra\main.bicep --stdout > $null
npm run test:api
npm run test:flow
```

Les tests HTTP utilisent un stockage mémoire injecté ; ils ne prouvent pas la connexion à PostgreSQL ni la configuration d'APIM sur Azure. La compilation Bicep vérifie la syntaxe et les types du modèle, pas les quotas, politiques, permissions ou la disponibilité des SKU de la région.

## Coûts et suppression

Les postes facturables incluent APIM Developer, PostgreSQL Flexible Server et son stockage, Azure Container Registry, Container Apps et Log Analytics. Pour accélérer la démo, les cinq Container Apps gardent une réplique minimale (`minReplicas: 1`) au lieu de passer à zéro : cela réduit les démarrages à froid mais maintient un coût compute continu. Repasser cette valeur à zéro hors démonstration si la priorité redevient le coût. APIM Developer n'est pas une offre de production avec SLA et peut représenter un coût permanent. Obtenir une estimation dans la région validée avant `azd up` ; aucun prix n'est garanti ici.

Après vérification de l'environnement et de la souscription ciblés, `azd down` supprime les ressources de l'environnement et peut supprimer des données persistées. **Ne pas utiliser un groupe de ressources partagé** : le modèle crée un groupe dédié `rg-<environmentName>`. Avant suppression, confirmer son contenu et conserver toute donnée nécessaire. `azd down --purge` peut supprimer définitivement des ressources récupérables ; ne pas l'utiliser sans en mesurer les conséquences.

## Limites à examiner lors de la validation de la cible

* Les API Container Apps utilisent une entrée externe : elles peuvent être appelées directement, en contournant la clé APIM. La clé de souscription APIM ne protège donc pas les backends ; aucune authentification métier ou autorisation par rôle n'est implémentée.
* PostgreSQL utilise un accès réseau public avec la règle « autoriser les services Azure ». Celle-ci ne se limite pas à cette souscription. L'isolation réseau, l'identité, les secrets et la segmentation des données doivent être revus avant toute utilisation réelle.
* Les bases sont distinctes mais partagent le même serveur et le même compte administrateur. Pas de haute disponibilité, de reprise validée, d'audit métier, ni de garanties de production.
* Les données sont fictives. Aucun satellite, aucune station, aucun stockage d'images, aucun système client et aucune commande réelle ne sont connectés.
* La création d'images ACR à distance, le pull via identité managée, la configuration APIM et l'exécution PostgreSQL ont fonctionné lors du déploiement de démonstration en North Europe ; leur disponibilité dépend des paramètres et des politiques de chaque souscription.

Documentation Microsoft : [schéma `azure.yaml`](https://learn.microsoft.com/en-us/azure/developer/azure-developer-cli/azd-schema), [variables d'environnement `azd`](https://learn.microsoft.com/en-us/azure/developer/azure-developer-cli/manage-environment-variables), [self-hosted gateway APIM](https://learn.microsoft.com/en-us/azure/api-management/self-hosted-gateway-overview).
