# Scénario Bruno — de la demande à la revue

Cette collection valide les API de démonstration exposées par APIM. Elle passe par le simulateur, OrbitPlanner, GroundLink, GeoFactory et MissionControl, puis vérifie la lecture des enregistrements créés dans chaque application.

## Préparer Bruno

Vérifier que le serveur PostgreSQL Flexible Server `pg-meridian-7kofkzjakzdsq` est à l'état **Ready** avant d'exécuter le parcours ; les API métier en dépendent pour démarrer et enregistrer les résultats.

1. Ouvrir le dossier `bruno` comme collection dans Bruno.
2. Sélectionner l'environnement **North Europe**.
3. Dans les variables secrètes de cet environnement, créer `apimKey` et y coller une clé de souscription APIM autorisée. La valeur est conservée dans le stockage local chiffré de Bruno et n'est pas écrite dans les fichiers de la collection.
4. Lancer la collection complète en séquence. La première requête vérifie volontairement qu'APIM refuse un appel sans clé ; les suivantes utilisent `apimKey`.

Les API de démonstration sont publiées dans le produit **Starter**, dont le quota de démonstration est de 30 appels par minute et 1 000 par semaine. Récupérer une clé de souscription à ce produit dans le portail Azure, sous le service APIM `apim-meridian-7kofkzjakzdsq`. Ne pas l'ajouter au dépôt ni la partager dans une capture d'écran ou un journal.

## Déroulement

La collection lit les stations et l'opportunité illustrative du simulateur, puis réutilise le même `requestId` et les références d'identifiants pour enchaîner :

1. Simuler une acquisition avec OrbitPlanner. Le test exige `reservationCreated: false`.
2. Créer et relire une réservation fictive dans OrbitPlanner.
3. Créer et relire un transfert fictif dans GroundLink, associé à la même demande et à la station suggérée.
4. Créer et relire un produit fictif dans GeoFactory, avec un manifeste lié à la réservation.
5. Soumettre et relire une revue fictive dans MissionControl, avec un plan lié à la réservation.
6. Lire les cinq contrats OpenAPI et vérifier les opérations et champs attendus par les interfaces.

Les scripts Bruno créent un nouvel identifiant de demande à chaque exécution et vérifient les réponses et leur persistance. Les données sont conservées dans les quatre bases PostgreSQL de démonstration ; les exécutions ajoutent donc de nouveaux enregistrements.

## Ce que le scénario valide — et ne valide pas

Il valide l'accès APIM avec une clé, les routes publiées, la communication OrbitPlanner → simulateur, les contrats OpenAPI et les écritures/lectures PostgreSQL des quatre applications. Les autres liens sont des références partagées dans les corps des requêtes : les API ne s'appellent pas entre elles, n'appliquent pas de workflow de bout en bout et ne vérifient pas la cohérence de ces références.

Toutes les réponses sont simulées. Aucune commande satellite, opération de station, génération réelle de produit d'imagerie ni approbation opérationnelle n'est effectuée. Les Container Apps ont aussi des URL publiques directes qui contournent APIM ; ne pas utiliser ces API avec des données sensibles ou en production.
