"""Transfer the dedicated APIM key directly from ARM to encrypted Foundry connections."""

import logging
from typing import Any

from .cloud import ARM, AzureApi, resource_ids
from .knowledge import validate_apim_url

LOGGER = logging.getLogger(__name__)


def provision_connections(api: AzureApi, config: dict[str, Any]) -> None:
    """Create only reviewed APIM RemoteTool connections; keep secrets in memory."""
    ids = resource_ids(config)
    apim = f"{ids['root']}/providers/Microsoft.ApiManagement/service/{config['apim_service_name']}"
    secret_response = api.request(
        "POST",
        f"{ARM}{apim}/subscriptions/{config['apim_subscription_name']}/listSecrets?api-version=2024-05-01",
    )
    key = secret_response["primaryKey"]
    for connection in config["business_connections"]:
        validate_apim_url(connection["url"], config["apim_origin"])
        api.arm_put(
            ids["project"] + f"/connections/{connection['name']}",
            {"properties": {
                "category": "RemoteTool", "authType": "CustomKeys",
                "target": connection["url"], "isSharedToAll": True,
                "credentials": {"keys": {"Ocp-Apim-Subscription-Key": key}},
                "metadata": {"ApiType": "Azure"},
            }},
            api_version="2025-10-01-preview",
        )
        LOGGER.info("Configured APIM connection %s (credential not logged)", connection["name"])
