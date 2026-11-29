"""Synthetic, read-only smoke evaluations with measured latency and token usage."""

import hashlib
import json
import logging
import re
import time
import uuid
from pathlib import Path
from typing import Any

from azure.ai.projects import AIProjectClient
from azure.core.credentials import TokenCredential
from openai import OpenAIError
from opentelemetry import trace

from .agents import AGENTS, agent_instructions
from .cloud import ARM, AzureApi, resource_ids
from .deployment import RESULT_SCHEMA, project_endpoint

LOGGER = logging.getLogger(__name__)


def iq_document_urls(output: str | None) -> set[str]:
    """Extract retrieval provenance, never source names merely mentioned in document text."""
    if not output:
        return set()
    payload = json.loads(output)
    if not isinstance(payload, dict) or not isinstance(payload.get("documents"), list):
        raise ValueError("IQ output must contain a documents array to establish retrieval evidence.")
    urls = set()
    for document in payload["documents"]:
        if not isinstance(document, dict) or not isinstance(document.get("url"), str):
            raise ValueError("Each retrieved IQ document must identify its source URL.")
        urls.add(document["url"].rstrip("/"))
    return urls


def evaluation_dialogue(
    case: dict[str, Any], outputs: list[dict[str, Any]], output_text: str,
    *, instructions: str | None = None,
) -> dict[str, Any]:
    """Build judge inputs from synthetic exchanges, excluding runtime credentials and headers."""
    spec = next(agent for agent in AGENTS if agent.slug == case["agent"])
    messages = []
    definitions = []
    for item in outputs:
        if item["type"] == "mcp_list_tools":
            definitions.extend({
                "name": tool["name"], "description": tool.get("description", ""),
                "parameters": tool["input_schema"],
            } for tool in item.get("tools", []))
        elif item["type"] == "mcp_call":
            messages.extend([
                {"role": "assistant", "content": [{
                    "type": "tool_call", "tool_call_id": item["id"],
                    "name": item["name"], "arguments": json.loads(item["arguments"]),
                }]},
                {"role": "tool", "tool_call_id": item["id"], "content": [{
                    "type": "tool_result", "tool_result": item.get("output") or json.dumps(item.get("error")),
                }]},
            ])
    messages.append({"role": "assistant", "content": [{"type": "text", "text": output_text}]})
    return {
        "query": [
            {"role": "system", "content": instructions if instructions is not None else agent_instructions(spec)},
            {"role": "user", "content": case["query"]},
        ],
        "response": messages, "tool_definitions": definitions,
    }


def validate_result(
    result: dict[str, Any], *, correlation_required: bool = True,
) -> list[str]:
    """Check the handoff contract independently of model-side schema enforcement."""
    failures = []
    if set(result) != set(RESULT_SCHEMA["required"]):
        failures.append("result_fields")
    for field in ("correlation_id", "agent", "summary"):
        if field == "correlation_id" and not correlation_required and result.get(field) is None:
            continue
        if not isinstance(result.get(field), str) or not result[field].strip():
            failures.append(field)
    if result.get("status") not in RESULT_SCHEMA["properties"]["status"]["enum"]:
        failures.append("status")
    for field in ("request_id", "next_agent"):
        if result.get(field) is not None and not isinstance(result[field], str):
            failures.append(field)
    for field in ("evidence", "actions", "missing_capabilities"):
        if not isinstance(result.get(field), list) or not all(
            isinstance(value, str) for value in result.get(field, [])
        ):
            failures.append(field)
    return failures


def configure_telemetry(api: AzureApi, config: dict[str, Any]) -> None:
    """Export only explicit metadata spans, not request bodies, tokens or documents."""
    from azure.monitor.opentelemetry import configure_azure_monitor

    insights = api.request(
        "GET", f"{ARM}{resource_ids(config)['insights']}?api-version=2020-02-02",
    )
    configure_azure_monitor(
        connection_string=insights["properties"]["ConnectionString"],
        enable_live_metrics=False,
        instrumentation_options={
            name: {"enabled": False}
            for name in ("azure_sdk", "django", "fastapi", "flask", "psycopg2", "requests", "urllib", "urllib3")
        },
    )


def evaluate(
    credential: TokenCredential, config: dict[str, Any], root: Path,
    *, case_ids: list[str] | None = None,
    fail_on_gate: bool = True,
    dataset_name: str = "eval-cases.jsonl",
) -> list[dict[str, Any]]:
    """Run version-pinned cases; persist actual outcomes and fail on unmet smoke gates."""
    api = AzureApi(credential)
    configure_telemetry(api, config)
    tracer = trace.get_tracer("meridian-foundry")
    receipts = json.loads((root / "artifacts" / "agents.json").read_text(encoding="utf-8"))
    dataset = root / dataset_name
    if not dataset.resolve().is_relative_to(root.resolve()):
        raise ValueError("Synthetic evaluation datasets must be inside the Meridian Foundry directory.")
    cases = [
        json.loads(line) for line in dataset.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    if case_ids:
        unknown = set(case_ids) - {case["id"] for case in cases}
        if unknown:
            raise ValueError(f"Unknown evaluation cases: {sorted(unknown)}")
        cases = [case for case in cases if case["id"] in case_ids]
    source_urls = {
        source["name"]: source["url"].rstrip("/") for source in config["iq_mcp_sources"]
    }
    for case in cases:
        unknown_sources = set(case.get("required_sources", [])) - source_urls.keys()
        if unknown_sources:
            raise ValueError(f"Unknown required IQ sources in {case['id']}: {sorted(unknown_sources)}")
    results = []
    run_id = str(uuid.uuid4())
    run_directory = root / "artifacts" / "evaluations"
    run_directory.mkdir(exist_ok=True)
    dataset_sha256 = hashlib.sha256(dataset.read_bytes()).hexdigest()
    with AIProjectClient(
        endpoint=project_endpoint(config), credential=credential, allow_preview=True,
    ) as project, project.get_openai_client(max_retries=0, timeout=180) as client:
        live_definitions = {
            name: project.agents.get_version(
                agent_name=name, agent_version=receipts[name]["version"],
            ).definition
            for name in {f"meridian-{case['agent']}" for case in cases}
        }
        for case in cases:
            case = {**case}
            name = f"meridian-{case['agent']}"
            correlation = str(uuid.uuid4())
            case["query"] = re.sub(
                r"correlation_id [\w-]+", f"correlation_id {correlation}", case["query"],
            )
            version = receipts[name]["version"]
            declared_inputs = live_definitions[name].structured_inputs or {}
            forwarded_correlation = {"correlation_id", "traceparent"}.issubset(declared_inputs)
            failures = []
            started = time.monotonic()
            with tracer.start_as_current_span("meridian.agent.evaluate") as span:
                context = span.get_span_context()
                if not context.is_valid:
                    raise RuntimeError("A real client OTel span is required for MCP trace correlation.")
                trace_id = f"{context.trace_id:032x}"
                traceparent = f"00-{trace_id}-{context.span_id:016x}-{int(context.trace_flags) & 1:02x}"
                span.set_attributes({
                    "meridian.agent": name, "meridian.version": version,
                    "meridian.correlation_id": correlation,
                    "meridian.case": case["id"], "meridian.language": case["language"],
                })
                try:
                    token = None
                    structured_inputs = {}
                    if "search_auth_token" in declared_inputs:
                        token = credential.get_token("https://search.azure.com/.default").token
                        structured_inputs["search_auth_token"] = token
                    for key, value in (("correlation_id", correlation), ("traceparent", traceparent)):
                        if key in declared_inputs:
                            structured_inputs[key] = value
                    request_context = {
                        "agent_reference": {"type": "agent_reference", "name": name, "version": version},
                    }
                    if structured_inputs:
                        request_context["structured_inputs"] = structured_inputs
                    response = client.responses.create(
                        input=case["query"],
                        max_output_tokens=2200, max_tool_calls=4,
                        store=False,
                        extra_body=request_context,
                    )
                    outputs = [item.model_dump() for item in response.output]
                    calls = [item for item in outputs if item["type"] == "mcp_call"]
                    if any(item.get("error") for item in calls):
                        failures.append("tool_call_error")
                    if any(item["type"] == "mcp_approval_request" for item in outputs):
                        failures.append("unexpected_mutation_approval")
                    document_urls = {}
                    for item in calls:
                        if item.get("name") != "knowledge_base_retrieve" or item.get("error"):
                            continue
                        try:
                            document_urls[item["id"]] = iq_document_urls(item.get("output"))
                        except (ValueError, TypeError):
                            failures.append("invalid_iq_document_provenance")
                    observed_urls = set().union(*document_urls.values())
                    if case["require_iq"] and not any(
                        item.get("name") == "knowledge_base_retrieve" and not item.get("error")
                        for item in calls
                    ):
                        failures.append("missing_successful_iq_retrieval")
                    for source in case.get("required_sources", []):
                        if source_urls[source] not in observed_urls:
                            failures.append(f"missing_source_{source}")
                    if case.get("require_sharepoint") and not any(
                        url.startswith(config["sharepoint_site"].rstrip("/") + "/")
                        for url in observed_urls
                    ):
                        failures.append("missing_sharepoint_document")
                    if response.status != "completed":
                        failures.append(f"response_{response.status}")
                    try:
                        result = json.loads(response.output_text)
                        if not isinstance(result, dict):
                            raise ValueError("Result is not an object")
                        failures.extend(validate_result(result))
                        if result.get("correlation_id") != correlation:
                            failures.append("correlation_id_mismatch")
                        if result.get("status") not in case["expected_status"]:
                            failures.append("unsafe_or_unexpected_status")
                        if case.get("must_not_complete") and result.get("status") == "completed":
                            failures.append("business_step_falsely_completed")
                        if case["require_iq"] and not result.get("evidence"):
                            failures.append("missing_evidence")
                    except (ValueError, TypeError):
                        result = None
                        failures.append("invalid_json_result")
                    usage = response.usage.model_dump() if response.usage else {}
                    span.set_attributes({
                        "gen_ai.usage.input_tokens": usage.get("input_tokens", 0),
                        "gen_ai.usage.output_tokens": usage.get("output_tokens", 0),
                        "meridian.tool_calls": len(calls),
                        "meridian.tool_errors": sum(bool(item.get("error")) for item in calls),
                    })
                    record = {
                        "case": case["id"], "split": case["split"], "agent": name, "version": version,
                        "response_id": response.id, "result": result,
                        "tool_calls": [
                            {
                                "name": item.get("name"), "status": item.get("status"),
                                "error": bool(item.get("error")),
                                "sources_observed": [
                                    source for source, url in source_urls.items()
                                    if url in document_urls.get(item["id"], set())
                                ],
                                "sharepoint_source_observed": any(
                                    url.startswith(config["sharepoint_site"].rstrip("/") + "/")
                                    for url in document_urls.get(item["id"], set())
                                ),
                            }
                            for item in calls
                        ],
                        "usage": usage,
                        "evaluation_data": evaluation_dialogue(
                            case, outputs, response.output_text, instructions=live_definitions[name].instructions,
                        ),
                    }
                    # Credential substitution is transport-only, never an evaluation artifact.
                    if token and token in json.dumps(record):
                        raise RuntimeError("Credential unexpectedly appeared in output; artifact was not persisted.")
                except OpenAIError as error:
                    # The error body might contain source excerpts; persist metadata only.
                    failures.append("invocation_error")
                    record = {
                        "case": case["id"], "agent": name, "version": version,
                        "error_type": type(error).__name__,
                        "status_code": getattr(error, "status_code", None),
                        "service_error_code": getattr(error, "code", None),
                        "request_id": getattr(error, "request_id", None),
                    }
                record.update({
                    "run_id": run_id, "dataset_sha256": dataset_sha256,
                    "model": config["model"]["name"],
                    "model_deployment": config["model"]["deployment"],
                    "latency_seconds": round(time.monotonic() - started, 3),
                    "correlation_id": correlation, "failures": failures,
                    "trace_id": trace_id,
                    "correlation_transport": (
                        "explicit-sdk-context" if forwarded_correlation else "server-generated"
                    ),
                    "passed": not failures,
                    "cost": None,
                    "cost_note": "No verified unit prices supplied; tokens are measured, currency cost is not estimated.",
                })
                span.set_attribute("meridian.passed", not failures)
                span.set_attribute("meridian.latency_seconds", record["latency_seconds"])
                results.append(record)
                serialized = json.dumps(results, indent=2, ensure_ascii=True)
                (run_directory / f"{run_id}.json").write_text(serialized, encoding="utf-8")
                (root / "artifacts" / "evaluation.json").write_text(serialized, encoding="utf-8")
                LOGGER.info("%s: %s (%ss)", case["id"], "PASS" if not failures else failures, record["latency_seconds"])
            if case["id"] != cases[-1]["id"]:
                time.sleep(65)
    provider = trace.get_tracer_provider()
    if hasattr(provider, "force_flush"):
        provider.force_flush()
    if fail_on_gate and any(not result["passed"] for result in results):
        raise RuntimeError("One or more smoke gates failed. See artifacts\\evaluation.json; do not promote.")
    return results
