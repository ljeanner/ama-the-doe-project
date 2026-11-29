# Contrats et opérations des API Meridian

Cette référence décrit les API de démonstration publiées par API Management (APIM). Elle est destinée à la validation Bruno et à l'intégration future des interfaces de démonstration.

## Accès et conventions

* Base URL APIM : `https://apim-meridian-7kofkzjakzdsq.azure-api.net`
* Préfixes des API : `/simulator`, `/orbitplanner`, `/groundlink`, `/geofactory` et `/missioncontrol`.
* Les opérations APIM exigent une clé de souscription dans l'en-tête `Ocp-Apim-Subscription-Key`. Sans clé, APIM répond `401`.
* Les opérations qui reçoivent ou renvoient du JSON utilisent `Content-Type: application/json` et/ou `Accept: application/json`.
* Une réponse métier réussie contient `simulated: true`. Les identifiants sont sensibles à la casse.
* Les exemples et valeurs retournés sont fictifs. L'API n'effectue aucune commande de satellite, opération réelle de station, génération d'image ni approbation réelle.

Le contrat OpenAPI de chaque service est accessible avec `GET /{application}/openapi.json`. Par exemple : `GET /orbitplanner/openapi.json`. Le simulateur publie le sien sur `GET /simulator/openapi.json`.

## Opérations du simulateur

| Méthode et chemin APIM | Entrée | Réponse `200` |
|---|---|---|
| `GET /simulator/health` | Aucune | `{ "service": "simulator", "status": "ok", "simulated": true }` |
| `GET /simulator/stations` | Aucune | `{ "simulated": true, "stations": [...] }` : trois stations avec `id`, `name` et nombre d'antennes. |
| `GET /simulator/opportunities` | Aucune | `{ "simulated": true, "fleet": {...}, "opportunities": [...] }` : faits synthétiques sur la flotte et opportunité illustrative. |
| `GET /simulator/openapi.json` | Aucune | Contrat OpenAPI du simulateur. |

Une opportunité peut contenir `satelliteId`, `stationId` et `note`. Elle est illustrative et ne constitue pas un calcul orbital.

## Opérations métier

`{application}` vaut `orbitplanner`, `groundlink`, `geofactory` ou `missioncontrol`.

| Méthode et chemin APIM | Entrée | Réponse et effet |
|---|---|---|
| `GET /{application}/health` | Aucune | `200` : `{ "service": "<application>", "status": "ok", "simulated": true }`. |
| `GET /{application}/openapi.json` | Aucune | Contrat OpenAPI de l'application. |
| `GET /{application}/records` | Filtres optionnels `?requestId=AR-1842&instanceId=demo-a` | `200` : `{ "service": "<application>", "simulated": true, "records": [...] }`. Liste les enregistrements persistés pour cette application seulement. Filtres exacts combinés par ET ; aucun résultat donne une liste vide. |
| `POST /{application}/records` | Corps spécifique à chaque application, ci-dessous | `201` : crée et retourne un enregistrement fictif. |
| `DELETE /{application}/records?instanceId=demo-a` | `instanceId` obligatoire, unique et valide ; aucun autre paramètre | `200` : `{ "service": "<application>", "simulated": true, "instanceId": "demo-a", "deleted": 2 }`. Supprime uniquement les enregistrements de cette application et de cette instance. |

Chaque champ indiqué comme requis est une chaîne non vide, de 128 caractères au maximum. Les champs non prévus pour une application ne sont pas utilisés.

| Application | Champs requis dans `POST /records` | Type `record.entity` | Valeur de `record.payload.status` |
|---|---|---|---|
| OrbitPlanner | `requestId`, `satelliteId` | `reservation` | `demo-recorded` |
| GroundLink | `requestId`, `stationId` | `transfer` | `demo-recorded` |
| GeoFactory | `requestId`, `manifestId` | `product` | `demo-recorded` |
| MissionControl | `requestId`, `planId` | `review` | `submitted-for-human-review` |

Exemple de création OrbitPlanner :

```http
POST /orbitplanner/records
Content-Type: application/json
Ocp-Apim-Subscription-Key: <clé-de-souscription>

{
  "requestId": "AR-1842",
  "satelliteId": "OPT-04"
}
```

Réponse `201` :

```json
{
  "simulated": true,
  "record": {
    "id": "<uuid généré>",
    "entity": "reservation",
    "payload": {
      "requestId": "AR-1842",
      "satelliteId": "OPT-04",
      "status": "demo-recorded"
    },
    "created_at": "<horodatage ISO 8601>"
  }
}
```

`id` est généré par le service. `created_at` est un horodatage ISO 8601. La liste `GET /records` retourne le même enregistrement, avec son payload.

Le filtre `requestId` doit être unique, non vide et limité à 128 caractères ; les espaces de bord sont retirés. Une valeur invalide donne `400`. La lecture SQL filtrée est paramétrée et indexée. Les connexions et requêtes PostgreSQL sont limitées à 3 secondes chacune ; une panne reste une erreur `500`, jamais une liste vide de remplacement. PostgreSQL doit rester démarré pour les appels métier.

Sur les quatre API, le corps POST accepte aussi le champ optionnel `instanceId`, conservé dans
`record.payload.instanceId`. Même règle que pour les flows : 1 à 128 caractères ASCII
alphanumériques, tirets ou underscores, commençant par une lettre ou un chiffre, sans trim.
Une valeur fournie mais invalide (y compris `null` ou chaîne vide) donne `400`.
Sans ce champ, l'enregistrement reste **non affecté** : aucun défaut d'instance n'est déduit.
Cela préserve les anciens clients et les anciens enregistrements.

Le GET accepte `instanceId` avec la même validation, une seule fois ; s'il est omis, le GET
historique continue de lister tous les enregistrements (y compris non affectés).
Le DELETE refuse l'absence de filtre, les filtres vides/dupliqués/invalides et tout autre
paramètre (`400`), même `requestId`. Aucun reset global, wildcard ou suppression des anciens
enregistrements non affectés n'est possible. Un second DELETE sur une instance vide retourne
`deleted: 0`. Cette opération n'efface ni les autres applications ni les flows.

Pour le bouton Reset de Demo settings, arrêter les écritures et retries de l'instance, puis
appeler les quatre DELETE `/records?instanceId=...`, et enfin le DELETE des flows de la même
instance (ci-dessous) : **cinq appels**. Il n'y a pas de transaction distribuée entre les quatre
bases. En cas d'erreur, afficher les résultats partiels, ne pas annoncer un reset complet ;
les DELETE peuvent être rejoués sans supprimer une autre instance. Ne jamais lancer ce reset
automatiquement au démarrage. Toute nouvelle écriture issue de cette démo doit porter le même
`instanceId`, sinon elle restera non affectée et hors reset. L'identifiant d'instance ne remplace
pas l'authentification/autorisation utilisateur ; conserver le choix d'instance dans le BFF.

Ces enregistrements ne constituent pas un snapshot complet des demandes : ils ne conservent pas les versions, décisions humaines, transitions ou tous les champs de l'interface. Ils ne peuvent donc pas remplacer à eux seuls la persistance métier de Mission Operations.

## Persistance partagée Mission Operations

MissionControl propose en complément une persistance JSON explicite, distincte des `/records` illustratifs.
Elle utilise la table PostgreSQL `missionops_flow` dans la base MissionControl ; la clé primaire
est `(instance_id, request_id)`. Les déploiements ne vident pas cette table. Les réplicas utilisent
la même base, avec des écritures conditionnelles atomiques sur la révision.

Préfixe APIM : `/missioncontrol/demo-instances/{instanceId}/flows`.
La clé Starter reste exigée. Le contrat figure dans `/missioncontrol/openapi.json`.

| Méthode et suffixe | Réponse |
|---|---|
| `GET` sur le préfixe | `200` : `{ "simulated": true, "flows": [<record>, ...] }`, trié par `request_id`, uniquement cette instance. |
| `GET /{requestId}` | `200` : `{ "simulated": true, "record": <record> }` ; `404` si absent. |
| `PUT /{requestId}` | `200` : même enveloppe et révision acceptée ; `409` si conflit, sans écrasement. |
| `DELETE` sur le préfixe | `200` : `{ "simulated": true, "instanceId": "...", "deleted": 25 }`. Supprime uniquement les flux de cette instance. |

Exemple de corps PUT :

```json
{
  "expectedRevision": 0,
  "mutationId": "4cf24eca-4018-416b-83b8-2f62e59f18ec",
  "flow": {
    "step": "planning",
    "satelliteId": "OPT-04",
    "stationId": "gs-norway",
    "events": []
  }
}
```

Le `record` retourné contient `instance_id`, `request_id`, `flow`, `revision`, `updated_at`.
`expectedRevision: 0` crée le flux à la révision 1. Pour modifier la révision `n`,
envoyer `expectedRevision: n` avec un **nouveau** `mutationId` UUID ; la réponse est à `n+1`.
Une lecture n'exige pas de `mutationId`. `updated_at` est l'heure réelle PostgreSQL,
pas l'heure simulée du scénario.

Après un timeout, rejouer **le même corps et le même mutationId**, jamais un nouvel UUID :
la dernière écriture identique est reconnue et ne fait pas monter la révision.
Si une autre mutation a déjà été acceptée, le rejeu retourne `409` ; relire et résoudre
le conflit, sans écrasement automatique. Ce mécanisme n'est pas un historique illimité
de clés d'idempotence. Une révision manquante ou invalide donne `400`.

`instanceId` est obligatoire, stable et partagé par les réplicas d'une même démonstration :
1 à 128 caractères ASCII alphanumériques, tirets ou underscores, commençant par une lettre
ou un chiffre. Ne pas générer une nouvelle valeur à chaque démarrage.
`requestId` est décodé depuis le chemin puis trimé, non vide et limité à 128 caractères.
Encoder chaque segment avec `encodeURIComponent`. Le corps est limité à 64 KiB (`413`
au-delà) et `flow` doit être un objet JSON. Ses champs métier sont opaques : le serveur
Mission Operations reste responsable de leur validation et de sauvegarder **tout**
l'état nécessaire, y compris les horloges/approbations/configurations si elles sont
nécessaires à sa reconstruction. Aucun événement satellite réel n'est déclenché.

Avant un reset, arrêter les écritures et les retries des clients de l'instance.
Le reset remet les révisions à zéro pour les nouvelles créations ; un ancien PUT
de création rejoué après reset pourrait recréer un flux. Préférer un nouvel
`instanceId` pour une nouvelle démonstration si des anciens clients restent actifs.
Aucun reset global n'est publié. Cette partition est une isolation de données de démo,
pas une autorisation par utilisateur : toute clé Starter autorisée peut accéder aux
instances. Conserver la clé et la sélection d'instance dans le BFF ; aucune donnée sensible.

Le serveur front charge les flux au démarrage puis après conflit/action, sans polling
par seconde (quota partagé 30 appels/minute, 1 000/semaine). Un cache JSON local peut
servir en lecture avec un indicateur dégradé explicite ; ne jamais annoncer une écriture
Azure réussie après une erreur ni écraser un état Azure plus récent avec ce cache.
Une liste vide valide et une panne PostgreSQL sont deux cas distincts : l'erreur reste
`500`. Les délais PostgreSQL restent limités à 3 secondes par connexion/requête,
pas un SLA global de 3 secondes pour une opération composée.

## MCP pour Foundry : première version limitée

Les six endpoints utilisent le SDK MCP officiel et le transport **Streamable HTTP stateless**,
réponses JSON, sur `https://apim-meridian-7kofkzjakzdsq.azure-api.net` :

| Endpoint (inclure le slash final) | Outils réellement exposés |
|---|---|
| `/mcp/simulator/` | `list_ground_stations`, `list_illustrative_opportunities` |
| `/mcp/orbitplanner/` | `list_demo_reservations`, `simulate_opportunity` |
| `/mcp/groundlink/` | `list_demo_transfers` |
| `/mcp/geofactory/` | `list_demo_products` |
| `/mcp/missioncontrol/` | `list_review_submissions`, `submit_human_review` |
| `/mcp/crm/` | `list_demo_customers`, `get_demo_customer_context` |

`initialize`, `notifications/initialized`, `tools/list` et `tools/call` utilisent POST.
Pas de session serveur, pas d'ancien transport SSE dédié ; GET et DELETE répondent `405`.
Les schémas JSON d'entrée et de sortie sont publiés par `tools/list`. Les entrées inconnues
sont rejetées et les résultats métier validés avant leur retour. Corps MCP maximal : 64 KiB.

Les outils de lecture des records et `list_review_submissions` exigent `{ "instanceId": "demo-a" }`,
avec `requestId` optionnel pour un filtre exact. Ils retournent
`{ "simulated": true, "records": [...], "truncated": false }`, maximum 100 enregistrements.
Ce sont des références illustratives, pas des preuves d'opérations réelles.
Les outils du simulateur acceptent `{}` et retournent les données synthétiques REST existantes.
`simulate_opportunity` accepte `{ "requestId": "AR-1842" }` et retourne impérativement
`reservationCreated: false`. Aucun outil ne crée de réservation ou de transfert.

`submit_human_review` accepte uniquement :

```json
{
  "instanceId": "demo-a",
  "requestId": "AR-1842",
  "planId": "PLAN-AR-1842",
  "humanConfirmed": true
}
```

Il crée un enregistrement `submitted-for-human-review`, sans approuver ni exécuter le plan.
`humanConfirmed` est une attestation du client, pas une preuve d'identité humaine : Foundry
doit imposer son propre mécanisme d'approbation avant cet outil. Il est annoncé comme
**non idempotent** : aucun retry automatique après timeout ; réconcilier via la liste des
soumissions. Les outils de lecture sont annoncés read-only/idempotents. Une erreur métier
MCP a `isError: true` et n'est jamais transformée en faux résultat réussi.

### CRM de référence, lecture seule

`list_demo_customers` accepte `{}` et retourne les huit clients synthétiques existants
de Mission Operations (IDs, noms, pays et libellés de tier), sans données personnelles.
`get_demo_customer_context` accepte uniquement `{ "customerId": "CUST-GR-CIVPROT" }`
(identifiant trimé, 1–128 caractères) ; pas de recherche libre ni d'écriture.

Les réponses portent `simulated:true`, `source:"synthetic-reference"` et `provenance`
avec `referenceVersion:1`, `publishedAt:"2026-11-15"` et les chemins/hash SHA-256 des
deux sources de référence. Ce sont la version/date de publication du **snapshot**,
pas les versions ou dates d'effet de contrats validés. Le snapshot est embarqué dans
l'image : aucun accès au CRM réel ni synchronisation automatique. Après modification
des références, réconcilier ce snapshot et ses hashes puis redéployer le simulateur.

Pour Greek Civil Protection, les références existantes `CONTRACT-GR-EMERGENCY`,
`LIC-GR-CIVPROT`, `SLA-GR-EMERGENCY`, la collecte optique d'urgence et l'usage de
protection civile sont repris sans les transformer en droits accordés. Chaque référence
porte `status:"unverified-reference"`, `version:null`, `validFrom:null`, `validUntil:null` :
ces informations ne sont pas documentées dans les sources. `sla.request` restitue
uniquement AR-1842, son produit et ses heures de scénario (14 juillet 2026, 14–18 h UTC).
Ce délai demandé n'est **pas** un engagement contractuel ; `deliveryGuaranteed:false`.

Les autres clients ont leurs métadonnées existantes mais aucun contrat ni droit inféré
de leur tier : `contract:null`, `entitlements:[]`, `sla.request:null`.
Un client inconnu retourne en plus `customer:null`. **Tous** les contextes retournent
`decision:"review"`, des `reviewReasons` et `exportScreening.status:"review"`.
Aucune clearance juridique/export, acceptation d'intake ou autorisation de diffusion
n'est implémentée ; une connaissance manquante n'est jamais convertie en succès.

Le CRM partage le compute du simulateur, mais dispose de son endpoint et de son
allowlist d'outils distincts. Il utilise la même souscription MCP dédiée et son quota,
sans accès aux outils MissionControl, records, flows ou resets.

### Accès et limites

Utiliser le produit APIM **Meridian MCP demo** (`meridian-mcp`), souscription dédiée
`meridian-mcp-demo` / **Meridian Foundry MCP demo**. Sa clé s'obtient dans le portail APIM,
jamais dans ce document. Configurer le header secret `Ocp-Apim-Subscription-Key` dans une
connexion Foundry protégée côté serveur (ou son magasin de secrets/Key Vault).
Ne jamais l'insérer dans un prompt, un dépôt, un navigateur ou les arguments d'un outil.
La clé Starter des UI ne donne pas accès aux nouvelles API MCP ; inversement la clé MCP
n'autorise pas les API REST des flows, records ou resets.

Le produit dédié conserve les quotas de démo : 30 requêtes HTTP/minute et 1 000/semaine
(handshake et notifications inclus). Réutiliser les métadonnées et limiter les découvertes
répétées. Respecter `Retry-After` sur `429`, sans retry automatique des écritures.
L'authentification choisie ici est une clé de démonstration, **pas Entra/OAuth par agent** :
elle ne fournit ni identité utilisateur, ni droits différents selon chaque agent.
Les annotations MCP ne remplacent pas une autorisation serveur.

APIM injecte un secret interne dans le header `x-meridian-mcp-key`, écrase tout header
entrant de même nom et retire la clé d'abonnement avant le backend. Les endpoints `/mcp`
des Container Apps refusent les appels sans ce secret (`401`) et tout Origin navigateur
(`403`). Le secret interne reste dans les secrets ACA et une named value APIM marquée
secrète. Les journaux n'enregistrent ni clés, ni corps métier : uniquement service, méthode,
outil, identifiant technique d'abonnement et résultat/durée.

### Corrélation des appels MCP

Sur les six endpoints, les headers optionnels sont :

| Header | Validation et comportement |
|---|---|
| `x-meridian-correlation-id` | UUID, normalisé en minuscules. Absent : UUID généré pour cet appel. |
| `traceparent` | W3C **version 00 seulement** : 55 caractères hexadécimaux minuscules, trace ID de 32 caractères et parent ID de 16, tous deux non nuls, puis flags de 2 caractères. Absent : `traceId:null`, aucun span inventé. |
| `x-meridian-context` | Transport compact optionnel, JSON brut de 256 octets maximum : exactement `correlationId` (UUID) et `traceparent` (mêmes règles v00). |

Exemple de valeur du header compact (ni Base64, ni URL encoding) :

```json
{"correlationId":"712421c3-6b3a-4eb1-88d8-0a42e85207be","traceparent":"00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"}
```

Les deux ordres de propriétés sont acceptés, mais pas de clé/valeur échappée, clé
dupliquée, clé supplémentaire, champ manquant, type autre que chaîne, tableau,
contexte concaténé ou JSON malformé. Les mêmes validations UUID/W3C s'appliquent.
Des headers séparés peuvent coexister seulement s'ils correspondent exactement
au contexte (UUID comparé sans distinction de casse, `traceparent` à l'identique).
Toute contradiction retourne `400` avant l'outil, sans recopier la valeur invalide.

Le compact est décodé vers les **mêmes** `correlationId`, `traceId`, `callId` existants :
aucun nouveau champ log, argument métier ou décision. Il n'est ni journalisé ni
renvoyé dans les réponses et ne remplace jamais l'authentification APIM/backend.
Seuls les deux headers séparés validés sont utilisés pour l'appel au simulateur.
Les anciens clients avec headers séparés ou sans corrélation restent compatibles.
La policy APIM conserve explicitement ce troisième header optionnel. Ce format
compact ne démontre ni l'existence d'un quota Foundry sur les headers, ni sa résolution :
ces points doivent être vérifiés depuis Foundry/IQ.

Un header présent mais invalide (y compris doublon/valeurs concaténées, version non
prise en charge, ID nul ou suffixe v00) est rejeté avec HTTP `400` avant l'outil.
La validation est effectuée côté backend après authentification. Les valeurs invalides
ne sont ni journalisées ni réutilisées. Les anciens clients sans headers restent compatibles.

Chaque POST HTTP authentifié possède aussi un **`callId` UUID généré côté serveur**,
distinct par appel même si le client réutilise son identifiant de corrélation ou sa trace.
Les événements `mcp.request`, `mcp.tool` (success/error), `mcp.request.error` portent
les champs exacts `correlationId`, `traceId`, `callId`. Une erreur de validation des
headers utilise un identifiant généré et `traceId:null`, sans copier la valeur invalide.
Le champ `client` préexistant reste uniquement l'ID technique de souscription APIM.
Aucun argument métier, secret ou identité supplémentaire n'est journalisé.

Les réponses backend exposent `x-meridian-correlation-id` et `x-meridian-call-id`,
ainsi que `traceparent` lorsqu'il était valide. La policy APIM conserve explicitement
les deux headers entrants. L'appel MCP `simulate_opportunity` transmet uniquement
la corrélation validée et `traceparent` au GET `/opportunities` du simulateur :
pas de clé APIM, secret backend ni autre header client. Les REST UI ne sont pas modifiés.

Il s'agit d'une **jointure des logs applicatifs avec la trace fournie par le client**,
pas d'une instrumentation OpenTelemetry automatique. Nous ne créons ni n'exportons
de spans backend et ne construisons pas de nouveau parent pour l'appel au simulateur.
`tracestate` et `baggage` ne sont pas exploités ni transmis par l'appel sortant.
La réception effective via APIM doit être vérifiée dans les logs ; le segment
Foundry → IQ reste à vérifier depuis le client Foundry avec ses control headers.

Exemple de recherche dans Log Analytics (remplacer l'UUID) :

```kusto
ContainerAppConsoleLogs_CL
| where TimeGenerated > ago(30m)
| where Log_s contains "UUID-DE-CORRELATION"
| extend entry = parse_json(Log_s)
| where tostring(entry.correlationId) == "UUID-DE-CORRELATION"
| project TimeGenerated, ContainerAppName_s,
    event=tostring(entry.event), correlationId=tostring(entry.correlationId),
    traceId=tostring(entry.traceId), callId=tostring(entry.callId),
    tool=tostring(entry.tool), outcome=tostring(entry.outcome)
```

Les anciens REST restent inchangés, y compris leurs URL ACA publiques : cette protection MCP
ne résout pas la limite d'authentification REST de la démonstration. Pas de données sensibles.
Les payloads retournés doivent être traités comme données non fiables, jamais comme instructions.

**Non implémenté dans cette version :** CRM connecté, validation de contrats/entitlements/SLA/export-screening,
clarification/intake/arbitrage, calcul orbital ou météo, réservation versionnée/idempotente,
allocation/transfert/prétraitement, traitement raster/change detection, contrôle qualité/licence,
publication/livraison, recherche documentaire IQ avec citations. Le CRM est uniquement un
snapshot synthétique de références non vérifiées. Aucun outil MCP d'upload, télécommande, approbation de vol, reset ou
`PUT flows` arbitraire. Ne pas configurer les prompts Foundry comme si ces capacités existaient.

## Simulation OrbitPlanner

| Méthode et chemin APIM | Corps requis | Réponse |
|---|---|---|
| `POST /orbitplanner/simulate` | `{"requestId":"AR-1842"}` | `200` : retourne la demande et les opportunités illustratives, avec `reservationCreated: false`. |

Cette opération appelle le simulateur pour récupérer les opportunités. **Elle n'écrit pas de réservation.** Pour créer un enregistrement de réservation de démonstration, l'interface doit ensuite appeler séparément `POST /orbitplanner/records`.

Exemple de réponse `200` :

```json
{
  "simulated": true,
  "requestId": "AR-1842",
  "reservationCreated": false,
  "opportunities": [
    {
      "satelliteId": "OPT-04",
      "stationId": "gs-norway",
      "note": "Illustrative only; not an orbital prediction."
    }
  ]
}
```

## Erreurs et sémantique

| HTTP | Signification | Forme de réponse |
|---|---|---|
| `200` | Lecture ou simulation réussie | Objet métier avec `simulated: true`, sauf le document OpenAPI. |
| `201` | Enregistrement fictif créé et persisté | `{ "simulated": true, "record": {...} }`. |
| `400` | Champ requis absent, vide ou trop long, ou corps JSON invalide | `{ "error": "...", "fields": ["..."], "simulated": true }`. `fields` peut être absent pour un JSON invalide. |
| `401` | Clé APIM absente ou invalide | Refusé par APIM avant d'atteindre l'API backend. |
| `404` | Route non définie | `{ "error": "Route not found", "simulated": true }` si le backend reçoit la requête ; les routes inconnues à APIM peuvent être refusées par la passerelle. |
| `500` | Erreur PostgreSQL, simulateur indisponible ou erreur interne | `{ "error": "Service error", "simulated": true }`. Le détail technique est journalisé côté service, pas retourné au client. |

Les clients doivent traiter `400`, `401`, `404` et `500` comme des erreurs, et ne pas interpréter une erreur `500` comme un résultat métier.

## Parcours de démonstration et limites d'intégration

La collection [Bruno](../bruno/README.md) exécute un parcours séquentiel :

1. Lire stations et opportunités depuis le simulateur.
2. Simuler une acquisition avec OrbitPlanner, sans réservation.
3. Créer et relire une réservation OrbitPlanner.
4. Créer et relire un transfert GroundLink avec le même `requestId` et la station suggérée.
5. Créer et relire un produit GeoFactory avec une référence de manifeste.
6. Soumettre et relire une revue MissionControl avec une référence de plan.

Les quatre API métier conservent leurs données dans des bases distinctes. Elles ne s'appellent pas entre elles : `requestId`, `stationId`, `satelliteId`, `manifestId` et `planId` sont des références que le client de démonstration peut réutiliser, mais les services ne vérifient ni leur existence dans une autre base ni leur cohérence. L'ordre du parcours est une narration côté client, pas un workflow implémenté par le backend. MissionControl ne commande et n'autorise aucun vol.

La collection Bruno décrit des échanges d'interface concrets. Avant de connecter une interface, utiliser aussi les contrats OpenAPI exposés par les services et ne pas supposer de capacités absentes (authentification utilisateur, corrélation interservices, mise à jour ou suppression d'enregistrements).
