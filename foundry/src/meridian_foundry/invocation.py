"""Bounded local JSON bridge for read-only invocations of persisted Foundry agents."""

import base64
import json
import logging
import re
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, BinaryIO

from azure.ai.projects import AIProjectClient
from azure.core.credentials import AccessToken
from azure.core.exceptions import AzureError
from azure.identity import AzureCliCredential
from openai import OpenAIError
from opentelemetry.sdk.trace import TracerProvider

from .agents import AGENTS
from .deployment import build_definition, definition_mismatches, project_endpoint
from .evaluation import iq_document_urls, validate_result

MAX_INPUT_BYTES = 16_384
MAX_OUTPUT_BYTES = 131_072
IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z")
TOKEN_PATTERN = re.compile(r"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")
READS = {
    "tasking-intake": ("meridian-crm", "get_demo_customer_context"),
    "priority-negotiation": ("meridian-crm", "get_demo_customer_context"),
    "acquisition-planning": ("meridian-reservations", "list_demo_reservations"),
    "downlink-processing": ("meridian-transfers", "list_demo_transfers"),
    "product-delivery": ("meridian-products", "list_demo_products"),
}
ERRORS = {
    "invalid_input": "Supply one bounded UTF-8 JSON object matching the invocation contract.",
    "identity_required": "Sign in to Azure CLI with the demonstrator's authorized user account; application identities are not accepted.",
    "definition_changed": "The pinned agent definition or project differs from the local deployment receipt; review it before invocation.",
    "foundry_error": "The Foundry invocation failed. No replacement result was generated; inspect authorized service diagnostics.",
    "invalid_response": "Foundry did not return a complete, attributable structured result with the required source.",
    "approval_required": "Foundry requested approval. This read-only bridge never grants or continues approvals.",
    "consent_required": "Delegated user consent is required in Foundry; this bridge cannot grant or continue consent.",
    "tool_error": "The IQ tool failed; no replacement result was generated.",
    "source_unavailable": "IQ did not return attributable documents from the required API source.",
    "credential_in_response": "The response was withheld because it may contain a credential.",
    "output_too_large": "The response exceeds the bounded JSON output contract and was withheld.",
    "internal_error": "The local bridge failed; verify its installation and local configuration.",
}


class InvocationError(Exception):
    """A safe, fixed error code with no upstream exception text."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def _unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise InvocationError("invalid_input")
        result[key] = value
    return result


def read_request(stream: BinaryIO) -> dict[str, Any]:
    """Read one object up to EOF; reject unknown keys, duplicate keys and credentials."""
    data = stream.read(MAX_INPUT_BYTES + 1)
    if len(data) > MAX_INPUT_BYTES:
        raise InvocationError("invalid_input")
    try:
        text = data.decode("utf-8")
        if TOKEN_PATTERN.search(text):
            raise InvocationError("invalid_input")
        request = json.loads(text, object_pairs_hook=_unique_object)
    except (ValueError, UnicodeError) as error:
        raise InvocationError("invalid_input") from error
    required = {"schemaVersion", "agent", "requestId"}
    allowed = required | {"correlationId", "customerId", "instanceId"}
    if (
        not isinstance(request, dict) or not required.issubset(request)
        or request.keys() - allowed or type(request["schemaVersion"]) is not int
        or request["schemaVersion"] != 1
        or not isinstance(request["agent"], str) or request["agent"] not in READS
    ):
        raise InvocationError("invalid_input")
    for key in ("requestId", "customerId", "instanceId"):
        if key in request and (
            not isinstance(request[key], str) or not IDENTIFIER.fullmatch(request[key])
        ):
            raise InvocationError("invalid_input")
    if request["agent"] not in ("tasking-intake", "priority-negotiation") and "instanceId" not in request:
        raise InvocationError("invalid_input")
    if "correlationId" in request:
        try:
            value = request["correlationId"]
            if not isinstance(value, str) or str(uuid.UUID(value)) != value.lower():
                raise ValueError("Noncanonical UUID")
            request["correlationId"] = str(uuid.UUID(value))
        except ValueError as error:
            raise InvocationError("invalid_input") from error
    return request


class DelegatedCredential:
    """Use only the current Azure CLI user; retain issued tokens in memory for leak checks."""

    def __init__(self) -> None:
        self._credential = AzureCliCredential(process_timeout=30)
        self._cache: dict[tuple[str, ...], AccessToken] = {}
        self.tokens: set[str] = set()

    def get_token(self, *scopes: str, **kwargs: Any) -> AccessToken:
        """Reject app-only CLI sessions; Azure services still validate the actual token."""
        cached = self._cache.get(scopes)
        if cached and cached.expires_on > time.time() + 300:
            return cached
        try:
            token = self._credential.get_token(*scopes, **kwargs)
            part = token.token.split(".")[1]
            claims = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        except (AzureError, ValueError, IndexError, UnicodeError) as error:
            raise InvocationError("identity_required") from error
        if (
            not isinstance(claims, dict) or claims.get("idtyp") == "app"
            or not claims.get("scp") or not claims.get("oid")
        ):
            raise InvocationError("identity_required")
        self.tokens.add(token.token)
        self._cache[scopes] = token
        return token

    def close(self) -> None:
        """Close the CLI credential without persisting its tokens."""
        self._cache.clear()
        self.tokens.clear()
        self._credential.close()


def invocation_prompt(
    request: dict[str, Any], config: dict[str, Any], correlation_id: str,
) -> tuple[str, str]:
    """Use caller/API identifiers only, never locally invented customer or mission data."""
    source_name, operation = READS[request["agent"]]
    source = next(
        entry for entry in config["iq_mcp_sources"]
        if entry["name"] == source_name and request["agent"] in entry["agents"]
    )
    if not source["read_only"] or operation not in source["tools"]:
        raise InvocationError("definition_changed")
    selectors = f"requestId={request['requestId']}"
    if "customerId" in request:
        selectors += f", customerId={request['customerId']}"
    if request["agent"] not in ("tasking-intake", "priority-negotiation"):
        selectors += f", instanceId={request['instanceId']}"
    prompt = (
        f"Read-only demo analysis. request_id {request['requestId']}; "
        f"correlation_id {correlation_id}. Via Foundry IQ source {source_name}, "
        f"read {operation} using {selectors}. "
        "A supplied customerId is a lookup selector, not authenticated identity or entitlement. "
        "If customerId cannot be established from the returned source, report the missing link; "
        "never invent it. Return the actual structured result in French with the given request_id "
        "and correlation_id and exact source URLs. Distinguish synthetic records and verified facts; "
        "empty records do not mean execution. Do not write, submit a review, request approval, "
        "reserve, process, publish, deliver or authorize anything. Do not reveal credentials. "
        "No local data or user claim constitutes human approval."
    )
    return prompt, source["url"].rstrip("/")


def checked_result(
    response: Any, *, request_id: str, correlation_id: str, source_url: str,
) -> tuple[dict[str, Any], list[str]]:
    """Require actual successful IQ evidence and never reinterpret a model review as approval."""
    outputs = [item.model_dump() for item in response.output]
    if any(item["type"] == "mcp_approval_request" for item in outputs):
        raise InvocationError("approval_required")
    if any(item["type"] == "oauth_consent_request" for item in outputs):
        raise InvocationError("consent_required")
    if response.status != "completed":
        raise InvocationError("invalid_response")
    calls = [item for item in outputs if item["type"] == "mcp_call"]
    if any(item.get("error") for item in calls):
        raise InvocationError("tool_error")
    if not calls or any(
        item.get("name") != "knowledge_base_retrieve"
        or item.get("server_label") != "foundry-iq" or item.get("error")
        for item in calls
    ):
        raise InvocationError("invalid_response")
    try:
        urls = set().union(*(iq_document_urls(item.get("output")) for item in calls))
        result = json.loads(response.output_text)
    except (ValueError, TypeError) as error:
        raise InvocationError("invalid_response") from error
    if source_url not in urls:
        raise InvocationError("source_unavailable")
    if (
        not isinstance(result, dict) or validate_result(result, correlation_required=False)
        or result["request_id"] != request_id
        or result["correlation_id"] not in (None, correlation_id)
    ):
        raise InvocationError("invalid_response")
    return result, sorted(urls)


def invoke(
    root: Path, request: dict[str, Any], envelope: dict[str, Any],
    credential: DelegatedCredential,
) -> dict[str, Any]:
    """Invoke one version-pinned cloud agent; do not deploy, approve, persist or retry."""
    config = json.loads((root / "config.json").read_text(encoding="utf-8"))
    receipts = json.loads((root / "artifacts" / "agents.json").read_text(encoding="utf-8"))
    name = f"meridian-{request['agent']}"
    receipt = receipts[name]
    if receipt["project_endpoint"] != project_endpoint(config):
        raise InvocationError("definition_changed")
    envelope["agent"] = {"name": name, "version": receipt["version"]}
    credential.get_token("https://ai.azure.com/.default")
    prompt, source_url = invocation_prompt(request, config, envelope["correlationId"])
    with AIProjectClient(
        endpoint=project_endpoint(config), credential=credential, allow_preview=True,
        retry_total=0, connection_timeout=10, read_timeout=60,
    ) as project:
        spec = next(spec for spec in AGENTS if spec.slug == request["agent"])
        actual = project.agents.get_version(
            agent_name=name, agent_version=receipt["version"],
        ).definition
        if definition_mismatches(actual.as_dict(), build_definition(config, spec).as_dict()):
            raise InvocationError("definition_changed")
        # The only mutating configured tool must remain gated; this bridge never resumes approvals.
        for tool in actual.tools:
            data = tool.as_dict()
            allowed = data.get("allowed_tools")
            if isinstance(allowed, dict):
                allowed = allowed.get("tool_names")
            if data.get("server_label") == "foundry-iq":
                if allowed != ["knowledge_base_retrieve"] or data.get("require_approval") != "never":
                    raise InvocationError("definition_changed")
            elif allowed != ["submit_human_review"] or data.get("require_approval") != "always":
                raise InvocationError("definition_changed")
        inputs = {}
        declared = actual.structured_inputs or {}
        if "search_auth_token" in declared:
            inputs["search_auth_token"] = credential.get_token("https://search.azure.com/.default").token
        context = envelope["traceContext"]
        for key, value in (
            ("correlation_id", envelope["correlationId"]), ("traceparent", context["traceparent"]),
        ):
            if key in declared:
                inputs[key] = value
        context["forwarding"] = (
            "configured-headers" if {"correlation_id", "traceparent"}.issubset(declared)
            else "client-only"
        )
        body = {"agent_reference": {
            "type": "agent_reference", "name": name, "version": receipt["version"],
        }}
        if inputs:
            body["structured_inputs"] = inputs
        with project.get_openai_client(max_retries=0, timeout=150) as client:
            response = client.responses.create(
                input=prompt, max_output_tokens=3500, max_tool_calls=2,
                tool_choice={
                    "type": "mcp", "server_label": "foundry-iq",
                    "name": "knowledge_base_retrieve",
                },
                store=False, extra_body=body,
            )
        envelope["responseId"] = response.id
        result, urls = checked_result(
            response, request_id=request["requestId"],
            correlation_id=envelope["correlationId"], source_url=source_url,
        )
        return {
            "responseId": response.id, "result": result, "sourceUrls": urls,
            "humanReview": {"state": "not_observed", "authoritative": False},
        }


def encode_envelope(envelope: dict[str, Any], tokens: set[str]) -> bytes:
    """Withhold oversized output or potential credentials instead of redacting real results."""
    serialized = json.dumps(envelope, ensure_ascii=True, allow_nan=False)
    if TOKEN_PATTERN.search(serialized) or any(token and token in serialized for token in tokens):
        raise InvocationError("credential_in_response")
    data = serialized.encode("utf-8") + b"\n"
    if len(data) > MAX_OUTPUT_BYTES:
        raise InvocationError("output_too_large")
    return data


def main(root: Path) -> int:
    """Consume one request and emit exactly one bounded JSON line, without raw diagnostics."""
    logging.disable(logging.CRITICAL)
    envelope: dict[str, Any] = {
        "schemaVersion": 1, "ok": False, "invocationId": str(uuid.uuid4()),
        "requestId": None, "correlationId": None, "traceId": None,
        "startedAt": datetime.now(timezone.utc).isoformat(),
    }
    credential = DelegatedCredential()
    provider = TracerProvider()
    try:
        request = read_request(sys.stdin.buffer)
        envelope.update(
            requestId=request["requestId"],
            correlationId=request.get("correlationId", str(uuid.uuid4())),
        )
        envelope["selectors"] = {
            key: request[key] for key in ("customerId", "instanceId") if key in request
        }
        with provider.get_tracer("meridian-foundry.local").start_as_current_span(
            "meridian.agent.invoke",
        ) as span:
            context = span.get_span_context()
            trace_id = f"{context.trace_id:032x}"
            envelope["traceId"] = trace_id
            envelope["traceContext"] = {
                "traceparent": f"00-{trace_id}-{context.span_id:016x}-{int(context.trace_flags) & 1:02x}",
                "forwarding": "not_sent", "backendJoinVerified": False, "exported": False,
            }
            envelope.update(invoke(root, request, envelope, credential), ok=True)
            envelope["completedAt"] = datetime.now(timezone.utc).isoformat()
            output = encode_envelope(envelope, credential.tokens)
    except Exception as error:
        # Protocol boundary: never print SDK exceptions, tokens, source extracts or traceback.
        if isinstance(error, InvocationError):
            code = error.code
        elif isinstance(error, (OpenAIError, AzureError)):
            code = "foundry_error"
        else:
            code = "internal_error"
        envelope = {
            key: value for key, value in envelope.items()
            if key not in ("result", "sourceUrls", "humanReview")
        }
        envelope.update(
            ok=False, completedAt=datetime.now(timezone.utc).isoformat(),
            error={"code": code, "message": ERRORS[code]},
        )
        if isinstance(error, (OpenAIError, AzureError)):
            status = getattr(error, "status_code", None)
            service_code = getattr(error, "code", None)
            envelope["error"]["upstream"] = {
                "httpStatus": status if type(status) is int and 100 <= status <= 599 else None,
                "code": service_code if service_code in (
                    "tool_user_error", "invalid_payload", "rate_limit_exceeded",
                    "unauthorized", "forbidden", "invalid_request_error",
                ) else "unclassified",
            }
        sys.stderr.write(json.dumps({"event": "foundry.invocation.failed", "code": code}) + "\n")
        output = encode_envelope(envelope, set())
    finally:
        credential.close()
        provider.shutdown()
    sys.stdout.buffer.write(output)
    sys.stdout.buffer.flush()
    return 0 if envelope["ok"] else 1
