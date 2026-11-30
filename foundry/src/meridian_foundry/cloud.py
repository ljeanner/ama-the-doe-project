"""Explicit, keyless Azure provisioning for a dedicated demonstration project."""

import base64
import json
import logging
import time
import uuid
from typing import Any
from urllib.parse import urlparse

import requests
from azure.core.credentials import AccessToken, TokenCredential

LOGGER = logging.getLogger(__name__)
ARM = "https://management.azure.com"
ACCOUNT_API = "2025-06-01"
SEARCH_API = "2026-08-01-preview"


class AzureApi:
    """Make bounded Azure requests without logging tokens, headers or content."""

    def __init__(self, credential: TokenCredential) -> None:
        self.credential = credential
        self.session = requests.Session()
        self._tokens: dict[str, AccessToken] = {}

    def request(
        self, method: str, url: str, *, scope: str = "https://management.azure.com/.default",
        body: dict[str, Any] | None = None, headers: dict[str, str] | None = None,
        content: bytes | None = None,
    ) -> dict[str, Any]:
        """Send one request; mutations aren't automatically retried."""
        token = self._tokens.get(scope)
        if token is None or token.expires_on <= time.time() + 300:
            token = self.credential.get_token(scope)
            self._tokens[scope] = token
        auth_headers = {
            "Authorization": "Bearer " + token.token,
            "Content-Type": "application/json",
            **(headers or {}),
        }
        response = self.session.request(
            method, url, json=body, data=content, headers=auth_headers, timeout=(15, 180),
        )
        if not response.ok:
            # Azure may echo request bodies containing credentials in its diagnostics.
            error = response.json().get("error", {}) if "json" in response.headers.get(
                "Content-Type", ""
            ) else {}
            code = error.get("code", "unknown")
            raise RuntimeError(
                f"{method} {urlparse(url).hostname}{urlparse(url).path}: "
                f"HTTP {response.status_code}, code={code}, "
                f"request_id={response.headers.get('x-ms-request-id', 'unavailable')}. "
                "Inspect Azure diagnostics; no credentials or request body were logged."
            )
        return response.json() if response.content else {}

    def arm_put(
        self, resource_id: str, body: dict[str, Any], *, api_version: str = ACCOUNT_API,
    ) -> dict[str, Any]:
        """Create/update a resource and wait for its terminal provisioning state."""
        url = f"{ARM}{resource_id}?api-version={api_version}"
        result = self.request("PUT", url, body=body)
        deadline = time.monotonic() + 900
        while result.get("properties", {}).get("provisioningState", "Succeeded").lower() not in (
            "succeeded", "failed", "canceled",
        ):
            if time.monotonic() >= deadline:
                raise TimeoutError(f"Provisioning has not completed for {resource_id}; inspect Azure.")
            time.sleep(5)
            result = self.request("GET", url)
        if result.get("properties", {}).get("provisioningState", "").lower() in ("failed", "canceled"):
            raise RuntimeError(f"Provisioning failed for {resource_id}; inspect Azure activity log.")
        return result


def resource_ids(config: dict[str, Any]) -> dict[str, str]:
    """Return all explicitly selected resource identifiers."""
    root = f"/subscriptions/{config['subscription_id']}/resourceGroups/{config['resource_group']}"
    account = f"{root}/providers/Microsoft.CognitiveServices/accounts/{config['account_name']}"
    return {
        "root": root,
        "account": account,
        "project": f"{account}/projects/{config['project_name']}",
        "search": f"{root}/providers/Microsoft.Search/searchServices/{config['search_name']}",
        "insights": f"{root}/providers/Microsoft.Insights/components/{config['insights_name']}",
    }


def assign_role(api: AzureApi, scope: str, principal: str, role_name: str, *, service: bool) -> None:
    """Assign one named built-in role idempotently at the narrowest resource scope."""
    response = api.request(
        "GET", f"{ARM}{scope}/providers/Microsoft.Authorization/roleDefinitions"
        f"?api-version=2022-04-01&$filter=roleName eq '{role_name}'",
    )
    roles = response.get("value", [])
    if len(roles) != 1:
        raise RuntimeError(f"Expected one built-in role named {role_name!r}, found {len(roles)}.")
    role_id = roles[0]["id"]
    assignment_id = uuid.uuid5(uuid.NAMESPACE_URL, f"{scope}/{principal}/{role_id}")
    api.arm_put(
        f"{scope}/providers/Microsoft.Authorization/roleAssignments/{assignment_id}",
        {"properties": {
            "roleDefinitionId": role_id, "principalId": principal,
            "principalType": "ServicePrincipal" if service else "User",
        }},
        api_version="2022-04-01",
    )


def current_principal(credential: TokenCredential) -> str:
    """Read the caller object ID locally without printing its bearer token."""
    token = credential.get_token("https://management.azure.com/.default").token
    payload = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))["oid"]


def provision_infrastructure(api: AzureApi, config: dict[str, Any]) -> dict[str, str]:
    """Provision only dedicated Foundry/Search/Insights resources, never existing APIs."""
    ids = resource_ids(config)
    location = config["location"]
    foundry_location = config.get("foundry_location", location)
    tags = {"workload": "meridian-agents", "environment": "synthetic-demo"}
    LOGGER.info("Provisioning dedicated Foundry account in %s", foundry_location)
    account = api.arm_put(ids["account"], {
        "location": foundry_location, "kind": "AIServices", "sku": {"name": "S0"},
        "identity": {"type": "SystemAssigned"}, "tags": tags,
        "properties": {
            "allowProjectManagement": True,
            "customSubDomainName": config["account_name"],
            "disableLocalAuth": True, "publicNetworkAccess": "Enabled",
        },
    })
    project = api.arm_put(ids["project"], {
        "location": foundry_location, "identity": {"type": "SystemAssigned"},
        "properties": {
            "displayName": "Meridian - Earth Observation Agents",
            "description": "Five bounded prompt agents; synthetic business metadata only.",
        },
    })
    LOGGER.info("Provisioning dedicated Azure AI Search (Basic, one replica)")
    search_body = {
        "location": location, "sku": {"name": "basic"},
        "identity": {"type": "SystemAssigned"}, "tags": tags,
        "properties": {
            "replicaCount": 1, "partitionCount": 1, "hostingMode": "default",
            "publicNetworkAccess": "Enabled", "disableLocalAuth": True,
            "semanticSearch": "free",
        },
    }
    services = api.request(
        "GET", f"{ARM}{ids['root']}/providers/Microsoft.Search/searchServices?api-version=2025-05-01",
    )["value"]
    search = next((service for service in services if service["name"] == config["search_name"]), None)
    if not (
        search
        and search["properties"].get("provisioningState", "").lower() == "succeeded"
        and search["location"].replace(" ", "").lower() == location.replace(" ", "").lower()
        and search["sku"]["name"].lower() == "basic"
        and search.get("identity", {}).get("type") == "SystemAssigned"
        and all(search["properties"].get(key) == value for key, value in search_body["properties"].items())
    ):
        search = api.arm_put(ids["search"], search_body, api_version="2025-05-01")
    workspace = (
        f"{ids['root']}/providers/Microsoft.OperationalInsights/workspaces/"
        f"{config['log_workspace_name']}"
    )
    insights = api.arm_put(ids["insights"], {
        "location": location, "kind": "web", "tags": tags,
        "properties": {
            "Application_Type": "web", "WorkspaceResourceId": workspace,
            "RetentionInDays": 30, "IngestionMode": "LogAnalytics",
        },
    }, api_version="2020-02-02")
    user = current_principal(api.credential)
    assign_role(api, ids["account"], user, "Foundry User", service=False)
    assign_role(api, ids["search"], user, "Search Service Contributor", service=False)
    assign_role(api, ids["search"], user, "Search Index Data Contributor", service=False)
    assign_role(
        api, ids["search"], project["identity"]["principalId"],
        "Search Index Data Reader", service=True,
    )
    assign_role(
        api, ids["account"], search["identity"]["principalId"],
        "Cognitive Services User", service=True,
    )
    for principal in (project["identity"]["principalId"], account["identity"]["principalId"]):
        assign_role(api, ids["insights"], principal, "Monitoring Metrics Publisher", service=True)
    api.arm_put(ids["project"] + "/connections/meridian-app-insights", {
        "properties": {
            "category": "AppInsights", "authType": "ProjectManagedIdentity",
            "target": ids["insights"], "isSharedToAll": True,
            "metadata": {
                "ApiType": "Azure", "ResourceId": ids["insights"],
                "ApplicationInsightsConnectionString": insights["properties"]["ConnectionString"],
            },
        },
    }, api_version="2025-10-01-preview")
    return {
        **ids,
        "project_endpoint": f"https://{config['account_name']}.services.ai.azure.com/api/projects/{config['project_name']}",
        "search_endpoint": f"https://{config['search_name']}.search.windows.net",
        "account_endpoint": account["properties"]["endpoint"],
    }


def provision_model(api: AzureApi, config: dict[str, Any]) -> None:
    """Create the explicit EU Data Zone model deployment and full model safety policy."""
    account = resource_ids(config)["account"]
    policy = {
        "basePolicyName": "Microsoft.Default", "mode": "Blocking",
        "contentFilters": [
            {"name": name, "source": source, "enabled": True,
             "blocking": True, "severityThreshold": "Medium"}
            for name in ("Hate", "Sexual", "Violence", "Selfharm")
            for source in ("Prompt", "Completion")
        ] + [
            {"name": name, "source": "Prompt", "enabled": True, "blocking": True}
            for name in ("Jailbreak", "Indirect Attack")
        ],
    }
    api.arm_put(account + f"/raiPolicies/{config['policy_name']}", {"properties": policy})
    model = config["model"]
    if model["sku"] != "DataZoneStandard":
        raise ValueError("This demo approval is for EU Data Zone inference, not Global or provisioned capacity.")
    api.arm_put(account + f"/deployments/{model['deployment']}", {
        "sku": {"name": model["sku"], "capacity": model["capacity"]},
        "properties": {
            "model": {"format": "OpenAI", "name": model["name"], "version": model["version"]},
            "raiPolicyName": config["policy_name"],
            "versionUpgradeOption": "NoAutoUpgrade",
        },
    })
