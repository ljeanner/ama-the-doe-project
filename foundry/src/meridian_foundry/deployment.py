"""Create persistent, versioned prompt agents with the Python Foundry SDK."""

import hashlib
import json
import logging
from pathlib import Path
from typing import Any

from azure.ai.projects import AIProjectClient
from azure.ai.projects.models import MCPTool, PromptAgentDefinition, RaiConfig, StructuredInputDefinition
from azure.core.credentials import TokenCredential

from .agents import AGENTS, AgentSpec, agent_instructions
from .cloud import ACCOUNT_API, ARM, SEARCH_API, AzureApi, resource_ids
from .knowledge import validate_apim_url

LOGGER = logging.getLogger(__name__)
RESULT_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "request_id": {"type": ["string", "null"]},
        "correlation_id": {"type": "string"},
        "agent": {"type": "string"},
        "status": {"type": "string", "enum": ["completed", "proposed", "blocked", "needs_input", "human_review"]},
        "summary": {"type": "string"},
        "evidence": {"type": "array", "items": {"type": "string"}},
        "actions": {"type": "array", "items": {"type": "string"}},
        "missing_capabilities": {"type": "array", "items": {"type": "string"}},
        "next_agent": {"type": ["string", "null"]},
    },
    "required": [
        "request_id", "correlation_id", "agent", "status", "summary",
        "evidence", "actions", "missing_capabilities", "next_agent",
    ],
}


def project_endpoint(config: dict[str, Any]) -> str:
    """Return the single project endpoint shared by all five agents."""
    return (
        f"https://{config['account_name']}.services.ai.azure.com"
        f"/api/projects/{config['project_name']}"
    )


def build_definition(config: dict[str, Any], spec: AgentSpec) -> PromptAgentDefinition:
    """Build only configured and confirmed capabilities; never invent endpoints."""
    kb = f"meridian-{spec.slug}"
    interactive = spec.slug in config.get("interactive_agents", [])
    correlation_headers = {} if interactive else {
        "x-meridian-correlation-id": "{{correlation_id}}",
        "traceparent": "{{traceparent}}",
    }
    iq_headers = {} if interactive else {"x-ms-query-source-authorization": "{{search_auth_token}}"}
    for source in config["iq_mcp_sources"]:
        if spec.slug not in source["agents"]:
            continue
        for index, (header, value) in enumerate(correlation_headers.items(), 1):
            iq_headers[f"{source['name']}-header-name{index}"] = header
            iq_headers[f"{source['name']}-header-value{index}"] = value
    tools = [MCPTool(
        server_label="foundry-iq",
        server_url=f"https://{config['search_name']}.search.windows.net/knowledgebases/{kb}/mcp?api-version={SEARCH_API}",
        project_connection_id=f"{kb}-iq",
        require_approval="never", allowed_tools=["knowledge_base_retrieve"],
        headers=iq_headers,
    )]
    for connection in config["business_connections"]:
        if spec.slug not in connection["agents"]:
            continue
        validate_apim_url(connection["url"], config["apim_origin"])
        for key, suffix, approval in (
            ("read_only_tools", "read", "never"),
            ("approval_tools", "review", "always"),
        ):
            allowed = connection[key]
            if not allowed:
                continue
            if key == "approval_tools" and set(allowed) != {"submit_human_review"}:
                raise ValueError("Only confirmed submit_human_review is currently approved as a mutating tool.")
            tools.append(MCPTool(
                server_label=f"{connection['name']}-{suffix}",
                server_url=connection["url"],
                project_connection_id=connection["name"],
                allowed_tools=allowed, require_approval=approval,
                headers=correlation_headers,
            ))
    instructions = agent_instructions(spec, retrieval_manifest="\n".join(
        f"- {source['name']}: {', '.join(source['tools'])}; source URL {source['url']}."
        for source in config["iq_mcp_sources"] if spec.slug in source["agents"]
    ))
    result_schema = RESULT_SCHEMA
    if interactive:
        instructions += (
            "\n\nINTERACTIVE INVOCATION\n"
            "Foundry supplies the signed-in user's authorization context to IQ. "
            "Never ask the user to paste access tokens, correlation headers or traceparent into chat. "
            "Copy a caller-provided correlation_id if present; otherwise return correlation_id:null. "
            "Do not invent a tracking identifier or claim end-to-end trace correlation. "
            "A customer list is not a request backlog: no task backlog source is configured."
        )
        result_schema = {
            **RESULT_SCHEMA,
            "properties": {
                **RESULT_SCHEMA["properties"],
                "correlation_id": {"type": ["string", "null"]},
            },
        }
    definition = PromptAgentDefinition(
        model=config["model"]["deployment"],
        instructions=instructions,
        tools=tools,
        rai_config=RaiConfig(
            rai_policy_name=resource_ids(config)["account"] + f"/raiPolicies/{config['policy_name']}",
        ),
        text={"format": {
            "type": "json_schema", "name": "meridian_result",
            "strict": True, "schema": result_schema,
        }},
    )
    if not interactive:
        definition.structured_inputs = {
            "search_auth_token": StructuredInputDefinition(
                description="Current signed-in user's Search token for permission-aware IQ/SharePoint retrieval.",
                required=True, schema={"type": "string"},
            ),
            "correlation_id": StructuredInputDefinition(
                description="Client-generated UUID for this business exchange; not an authorization identity.",
                required=True, schema={"type": "string"},
            ),
            "traceparent": StructuredInputDefinition(
                description="Valid lowercase W3C version-00 traceparent from the current client OTel span.",
                required=True, schema={"type": "string"},
            ),
        }
    return definition


def definition_mismatches(actual: dict[str, Any], expected: dict[str, Any]) -> list[str]:
    """Compare persisted settings while accounting for normalized filters and write-only headers."""
    def comparable(definition: dict[str, Any]) -> dict[str, Any]:
        value = json.loads(json.dumps(definition))
        for tool in value.get("tools", []):
            allowed = tool.get("allowed_tools")
            if isinstance(allowed, list):
                tool["allowed_tools"] = {"tool_names": allowed}
            # Foundry omits these secret fields from GET. Verify forwarding at runtime.
            tool.pop("headers", None)
        return value

    persisted = comparable(actual)
    desired = comparable(expected)
    mismatches = [key for key, value in desired.items() if persisted.get(key) != value]
    if not desired.get("structured_inputs") and persisted.get("structured_inputs"):
        mismatches.append("structured_inputs")
    return mismatches


def deploy_agents(api: AzureApi, config: dict[str, Any], artifacts: Path) -> None:
    """Create five versioned prompt agents, recording each success immediately."""
    policy_id = resource_ids(config)["account"] + f"/raiPolicies/{config['policy_name']}"
    api.request("GET", f"{ARM}{policy_id}?api-version={ACCOUNT_API}")
    receipt_path = artifacts / "agents.json"
    receipts = json.loads(receipt_path.read_text(encoding="utf-8")) if receipt_path.exists() else {}
    with AIProjectClient(
        endpoint=project_endpoint(config), credential=api.credential, allow_preview=True,
    ) as client:
        for spec in AGENTS:
            definition = build_definition(config, spec)
            digest = hashlib.sha256(
                json.dumps(definition.as_dict(), sort_keys=True).encode()
            ).hexdigest()
            name = f"meridian-{spec.slug}"
            existing = receipts.get(name)
            if (
                existing and existing["definition_sha256"] == digest
                and existing["project_endpoint"] == project_endpoint(config)
            ):
                live = client.agents.get_version(agent_name=name, agent_version=existing["version"])
                if not definition_mismatches(live.definition.as_dict(), definition.as_dict()):
                    LOGGER.info("Unchanged %s version %s", name, existing["version"])
                    continue
            created = client.agents.create_version(
                agent_name=name, definition=definition,
                description=f"{spec.title} | {spec.autonomy} within policy | metadata-only demo",
                metadata={
                    "owner": "meridian", "autonomy": spec.autonomy,
                    "release": digest[:32], "stage": "demo-unqualified",
                },
            )
            receipts[name] = {
                "name": created.name, "version": created.version, "id": created.id,
                "title": spec.title, "autonomy": spec.autonomy,
                "definition_sha256": digest,
                "model": config["model"]["deployment"],
                "knowledge_base": name, "project_endpoint": project_endpoint(config),
                "header_readback": "write-only; delegated forwarding requires runtime verification",
                "invocation_mode": (
                    "signed-in-user" if spec.slug in config.get("interactive_agents", [])
                    else "explicit-sdk-context"
                ),
            }
            receipt_path.write_text(json.dumps(receipts, indent=2), encoding="utf-8")
            LOGGER.info("Created %s version %s", name, created.version)


def verify_agents(
    credential: TokenCredential, config: dict[str, Any], artifacts: Path,
) -> None:
    """Read back all five definitions, including actual model, IQ and policy attachment."""
    receipts = json.loads((artifacts / "agents.json").read_text(encoding="utf-8"))
    expected_names = {f"meridian-{spec.slug}" for spec in AGENTS}
    if set(receipts) != expected_names:
        raise RuntimeError("The deployment receipt does not contain exactly the five expected agents.")
    with AIProjectClient(
        endpoint=project_endpoint(config), credential=credential, allow_preview=True,
    ) as client:
        listed = {agent.name for agent in client.agents.list()}
        if not expected_names.issubset(listed):
            raise RuntimeError("Not all five agents are visible in the selected Foundry project.")
        for spec in AGENTS:
            name = f"meridian-{spec.slug}"
            actual = client.agents.get_version(
                agent_name=name, agent_version=receipts[name]["version"],
            ).definition.as_dict()
            expected = build_definition(config, spec).as_dict()
            mismatches = definition_mismatches(actual, expected)
            if mismatches:
                raise RuntimeError(f"Readback mismatch for {name}: {mismatches}.")
            LOGGER.info("Verified %s version %s", name, receipts[name]["version"])
