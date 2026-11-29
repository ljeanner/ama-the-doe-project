"""Foundry IQ sources and per-responsibility knowledge bases."""

import json
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .agents import AGENTS
from .cloud import SEARCH_API, AzureApi, resource_ids

SEARCH_SCOPE = "https://search.azure.com/.default"


def procedure_filter(site_id: str) -> str:
    """Limit delegated SharePoint retrieval to the five approved demo filenames."""
    identifier = str(uuid.UUID(site_id))
    filenames = " OR ".join(f'Filename:"DEMO-{agent.slug}-v1.docx"' for agent in AGENTS)
    return f'SiteID:"{identifier}" AND ({filenames})'


def validate_apim_url(url: str, origin: str) -> None:
    """Prevent accidentally forwarding tool credentials to an unapproved host."""
    parsed = urlparse(url)
    if (
        parsed.scheme != "https" or parsed.netloc != urlparse(origin).netloc
        or parsed.username or parsed.password or parsed.fragment
    ):
        raise ValueError(f"MCP endpoint must be HTTPS on the approved APIM origin: {origin}")


def provision_knowledge(api: AzureApi, config: dict[str, Any], root: Path) -> list[str]:
    """Upload original public guidance and create real SharePoint/MCP source definitions."""
    endpoint = f"https://{config['search_name']}.search.windows.net"

    def search(method: str, path: str, body: dict[str, Any]) -> dict[str, Any]:
        return api.request(
            method, f"{endpoint}/{path}?api-version={SEARCH_API}",
            scope=SEARCH_SCOPE, body=body,
        )

    documents = json.loads((root / "knowledge.json").read_text(encoding="utf-8"))
    for collection in ("operations", "regulations"):
        index = f"meridian-{collection}"
        search("PUT", f"indexes/{index}", {
            "name": index,
            "fields": [
                {"name": "id", "type": "Edm.String", "key": True, "filterable": True},
                *[
                    {"name": field, "type": "Edm.String", "searchable": field in ("title", "content")}
                    for field in ("title", "content", "url", "version")
                ],
            ],
            "semantic": {
                "defaultConfiguration": "meridian",
                "configurations": [{
                    "name": "meridian",
                    "prioritizedFields": {
                        "titleField": {"fieldName": "title"},
                        "prioritizedContentFields": [{"fieldName": "content"}],
                    },
                }],
            },
        })
        result = search("POST", f"indexes/{index}/docs/index", {
            "value": [
                {"@search.action": "mergeOrUpload",
                 **{key: value for key, value in doc.items() if key != "collection"}}
                for doc in documents if doc["collection"] == collection
            ],
        })
        if any(not entry["status"] for entry in result["value"]):
            raise RuntimeError(f"Some {collection} documents failed indexing; inspect Search diagnostics.")
        search("PUT", f"knowledgesources/{index}", {
            "name": index, "kind": "searchIndex",
            "description": f"Original Meridian {collection} guidance; not legal clearance.",
            "searchIndexParameters": {
                "searchIndexName": index, "semanticConfigurationName": "meridian",
                "searchFields": [{"name": "title"}, {"name": "content"}],
                "sourceDataFields": [{"name": f} for f in ("id", "title", "content", "url", "version")],
            },
        })
    if config["sharepoint_enabled"]:
        search("PUT", "knowledgesources/meridian-procedures", {
            "name": "meridian-procedures", "kind": "remoteSharePoint",
            "description": "Real Meridian SharePoint procedures, delegated user access only.",
            "remoteSharePointParameters": {
                "filterExpression": procedure_filter(config["sharepoint_site_id"]),
                "resourceMetadata": ["Title"],
            },
        })
    for source in config["iq_mcp_sources"]:
        validate_apim_url(source["url"], config["apim_origin"])
        if not source["read_only"]:
            raise ValueError("Foundry IQ MCP sources must contain only reviewed read-only retrieval tools.")
        search("PUT", f"knowledgesources/{source['name']}", {
            "name": source["name"], "kind": "mcpServer",
            "description": source["description"],
            "mcpServerParameters": {
                "serverURL": source["url"],
                "authentication": {
                    "kind": "foundryConnection",
                    "foundryConnectionParameters": {
                        "connectionId": resource_ids(config)["project"] + f"/connections/{source['connection_id']}",
                    },
                },
                "tools": [
                    {"name": name, "outputParsing": {"kind": "auto"}, "maxOutputTokens": 1500}
                    for name in source["tools"]
                ],
            },
        })
    names = []
    for agent in AGENTS:
        names.append(f"meridian-{agent.slug}")
        source_names = ["meridian-operations"] + [
            f"meridian-{name}" for name in agent.sources
            if name != "procedures" or config["sharepoint_enabled"]
        ] + [
            source["name"] for source in config["iq_mcp_sources"]
            if agent.slug in source["agents"]
        ]
        search("PUT", f"knowledgebases/{names[-1]}", {
            "name": names[-1],
            "description": f"Scoped knowledge for {agent.title}",
            "knowledgeSources": [{"name": name} for name in source_names],
            "models": [{
                "kind": "azureOpenAI", "azureOpenAIParameters": {
                    "resourceUri": f"https://{config['account_name']}.openai.azure.com",
                    "deploymentId": config["model"]["deployment"],
                    "modelName": config["model"]["name"],
                },
            }],
            "outputMode": "extractiveData",
            "retrievalReasoningEffort": {"kind": "medium"},
            "retrievalInstructions": (
                "When the query names a read-only tool (list_candidate_windows, list_satellites, "
                "get_product_quality, get_demo_customer_context, get_customer_authorizations, "
                "get_request_details, list_station_contacts), you MUST run exactly that tool on its source, "
                "passing the requestId, productId or customerId found in the query, and return its raw "
                "result. Do not substitute regulations or procedures for an operational read. "
                "Use operations for authority boundaries; regulations for legal guidance; "
                "procedures for synthetic, unapproved SharePoint demonstration procedures; CRM sources only for facts "
                "actually returned. If a customerId such as CUST-GR-CIVPROT is present and the CRM "
                "source is configured, retrieve its get_demo_customer_context result, not only "
                "documents that mention CRM. For requests combining customer facts and procedures, "
                "retrieve both sources. Cite sources. Never treat missing data as authorization."
                " When a request names a configured MCP source or read-only tool, query its "
                "actual result rather than substitute procedural guidance. Empty illustrative "
                "lists are valid read results, not approval or a missing integration. "
                "For meridian-reviews, retrieve list_review_submissions for the supplied "
                "instanceId/requestId. Never invoke a write or submit_human_review."
            ),
            "retrieveDefaults": {
                "maxRuntimeInSeconds": 45, "maxOutputDocuments": 6,
                "maxOutputSizeInTokens": 5000,
            },
        })
        api.arm_put(
            resource_ids(config)["project"] + f"/connections/{names[-1]}-iq",
            {"properties": {
                "category": "RemoteTool", "authType": "ProjectManagedIdentity",
                "target": f"{endpoint}/knowledgebases/{names[-1]}/mcp?api-version={SEARCH_API}",
                "audience": "https://search.azure.com/", "isSharedToAll": True,
                "metadata": {"ApiType": "Azure"},
            }},
            api_version="2025-10-01-preview",
        )
    return names
