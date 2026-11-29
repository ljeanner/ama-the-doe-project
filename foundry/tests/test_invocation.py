"""Read-only invocation protocol and failure-boundary regression tests."""

import base64
import io
import json
import logging
import unittest
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from azure.core.credentials import AccessToken

from meridian_foundry import invocation

ROOT = Path(__file__).resolve().parents[1]
CORRELATION = "66d4526d-8fab-4546-be68-d40f0eaf02dc"
SOURCE = "https://example.invalid/mcp/crm"


def response_fixture(*, approval: bool = False) -> SimpleNamespace:
    """Build a minimal service-shaped fixture, not a local replacement for live invocations."""
    result = {
        "request_id": "AR-1842", "correlation_id": CORRELATION,
        "agent": "Tasking Intake Agent", "status": "human_review",
        "summary": "Synthetic reference requires review.", "evidence": [SOURCE],
        "actions": [], "missing_capabilities": ["Authoritative screening"], "next_agent": None,
    }
    item = {
        "type": "mcp_call", "name": "knowledge_base_retrieve",
        "server_label": "foundry-iq", "error": None,
        "output": json.dumps({"documents": [{"url": SOURCE, "content": "synthetic"}]}),
    }
    if approval:
        item = {"type": "mcp_approval_request"}
    return SimpleNamespace(
        status="completed", id="resp_fixture", output_text=json.dumps(result),
        output=[SimpleNamespace(model_dump=lambda: item)],
    )


class InvocationTests(unittest.TestCase):
    def test_strict_input_rejects_unknown_credentials_duplicates_and_unbounded_content(self) -> None:
        valid = {"schemaVersion": 1, "agent": "tasking-intake", "requestId": "AR-1842"}
        self.assertEqual(invocation.read_request(io.BytesIO(json.dumps(valid).encode())), valid)
        invalid = [
            json.dumps({**valid, "search_auth_token": "do-not-accept"}),
            json.dumps({**valid, "prompt": "Do something else"}),
            json.dumps({**valid, "schemaVersion": True}),
            json.dumps({**valid, "agent": []}),
            json.dumps({**valid, "requestId": "bad\nidentifier"}),
            json.dumps({**valid, "requestId": "eyJheader.eyJbody.signature"}),
            json.dumps({**valid, "correlationId": None}),
            json.dumps({**valid, "agent": "product-delivery"}),
            '{"schemaVersion":1,"agent":"tasking-intake","requestId":"A","requestId":"B"}',
            json.dumps(valid) + json.dumps(valid),
            " " * (invocation.MAX_INPUT_BYTES + 1),
        ]
        for data in invalid:
            with self.subTest(data=data[:100]), self.assertRaises(invocation.InvocationError):
                invocation.read_request(io.BytesIO(data.encode()))

    def test_prompt_uses_selectors_not_invented_customer_or_scenario(self) -> None:
        config = json.loads((ROOT / "config.json").read_text())
        request = {"agent": "tasking-intake", "requestId": "AR-OTHER"}
        prompt, _ = invocation.invocation_prompt(request, config, CORRELATION)
        self.assertIn("requestId=AR-OTHER", prompt)
        self.assertNotIn("CUST-GR-CIVPROT", prompt)
        self.assertNotIn("2026-07-14", prompt)
        self.assertIn("never invent it", prompt)
        request["customerId"] = "CUST-ATLAS"
        prompt, _ = invocation.invocation_prompt(request, config, CORRELATION)
        self.assertIn("customerId=CUST-ATLAS", prompt)
        self.assertIn("not authenticated identity", prompt)
        request = {
            "agent": "acquisition-planning", "requestId": "AR-OTHER", "instanceId": "actual-ui-instance",
        }
        prompt, _ = invocation.invocation_prompt(request, config, CORRELATION)
        self.assertIn("instanceId=actual-ui-instance", prompt)
        self.assertNotIn("instanceId=meridian-demo", prompt)

    def test_planning_call_excludes_review_tool_without_changing_cloud_definition(self) -> None:
        config = json.loads((ROOT / "config.json").read_text())
        spec = next(spec for spec in invocation.AGENTS if spec.slug == "acquisition-planning")
        actual = invocation.build_definition(config, spec)
        self.assertEqual(len(actual.tools), 2)
        response = response_fixture()
        source = next(source["url"].rstrip("/") for source in config["iq_mcp_sources"]
                      if source["name"] == "meridian-reservations")
        original = response.output[0].model_dump()
        original["output"] = json.dumps({"documents": [{"url": source, "content": "synthetic"}]})
        response.output = [SimpleNamespace(model_dump=lambda: original)]
        project = MagicMock()
        project.agents.get_version.return_value.definition = actual
        client = project.get_openai_client.return_value.__enter__.return_value
        client.responses.create.return_value = response
        credential = SimpleNamespace(get_token=lambda *args: AccessToken("memory-only", 9999999999))
        envelope = {
            "correlationId": CORRELATION,
            "traceContext": {"traceparent": "00-" + "1" * 32 + "-" + "2" * 16 + "-01"},
        }
        with patch.object(invocation, "AIProjectClient") as factory:
            factory.return_value.__enter__.return_value = project
            result = invocation.invoke(
                ROOT,
                {"agent": spec.slug, "requestId": "AR-1842", "instanceId": "ui-instance"},
                envelope, credential,
            )
        arguments = client.responses.create.call_args.kwargs
        self.assertEqual(arguments["tool_choice"], {
            "type": "mcp", "server_label": "foundry-iq",
            "name": "knowledge_base_retrieve",
        })
        self.assertFalse(arguments["store"])
        self.assertEqual(arguments["extra_body"]["structured_inputs"]["search_auth_token"], "memory-only")
        self.assertNotIn("structured_inputs", result)
        self.assertEqual(result["humanReview"], {"state": "not_observed", "authoritative": False})
        project.agents.create_version.assert_not_called()
        self.assertEqual(envelope["traceContext"]["forwarding"], "configured-headers")

    def test_actual_provenance_and_request_binding_are_required(self) -> None:
        response = response_fixture()
        kwargs = {"request_id": "AR-1842", "correlation_id": CORRELATION, "source_url": SOURCE}
        result, urls = invocation.checked_result(response, **kwargs)
        self.assertEqual(result["status"], "human_review")
        self.assertEqual(urls, [SOURCE])
        for field, value in (
            ("request_id", "AR-OTHER"),
            ("correlation_id", str(uuid.uuid4())),
            ("status", "authorized"),
        ):
            response = response_fixture()
            payload = json.loads(response.output_text)
            payload[field] = value
            response.output_text = json.dumps(payload)
            with self.subTest(field=field), self.assertRaises(invocation.InvocationError):
                invocation.checked_result(response, **kwargs)
        with self.assertRaises(invocation.InvocationError):
            invocation.checked_result(response_fixture(), **{**kwargs, "source_url": SOURCE + "-missing"})

    def test_approval_and_tool_errors_are_never_success(self) -> None:
        kwargs = {"request_id": "AR-1842", "correlation_id": CORRELATION, "source_url": SOURCE}
        with self.assertRaises(invocation.InvocationError) as caught:
            invocation.checked_result(response_fixture(approval=True), **kwargs)
        self.assertEqual(caught.exception.code, "approval_required")
        for changes in (
            {"error": {"message": "failure"}},
            {"name": "submit_human_review"},
            {"output": '{"documents":[]}'},
            {"server_label": "untrusted"},
        ):
            response = response_fixture()
            original = response.output[0].model_dump()
            response.output = [SimpleNamespace(model_dump=lambda: {**original, **changes})]
            with self.subTest(changes=changes), self.assertRaises(invocation.InvocationError):
                invocation.checked_result(response, **kwargs)

    def test_application_identity_is_rejected_without_printing_token(self) -> None:
        credential = invocation.DelegatedCredential()
        for claims, accepted in (
            ({"idtyp": "app", "oid": "object"}, False),
            ({"idtyp": "user", "oid": "object", "scp": "user_impersonation"}, True),
        ):
            part = base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=")
            token = AccessToken("header." + part + ".signature", 9999999999)
            with patch.object(credential._credential, "get_token", return_value=token):
                if accepted:
                    self.assertEqual(credential.get_token("scope"), token)
                else:
                    with self.assertRaises(invocation.InvocationError) as caught:
                        credential.get_token("scope")
                    self.assertEqual(caught.exception.code, "identity_required")
        credential.close()

    def test_output_is_withheld_not_redacted_on_secret_or_size(self) -> None:
        for envelope, tokens, code in (
            ({"result": "known-secret"}, {"known-secret"}, "credential_in_response"),
            ({"result": "eyJheader.eyJbody.signature"}, set(), "credential_in_response"),
            ({"result": "x" * invocation.MAX_OUTPUT_BYTES}, set(), "output_too_large"),
        ):
            with self.assertRaises(invocation.InvocationError) as caught:
                invocation.encode_envelope(envelope, tokens)
            self.assertEqual(caught.exception.code, code)

    def test_protocol_returns_real_trace_timestamps_and_explicit_failure_without_result(self) -> None:
        request = {"schemaVersion": 1, "agent": "tasking-intake", "requestId": "AR-1842"}
        for fails in (False, True):
            stdout = io.BytesIO()
            stderr = io.StringIO()
            credentials = SimpleNamespace(tokens=set(), close=lambda: None)
            outcome = {
                "responseId": "resp_fixture", "result": {"status": "human_review"},
                "sourceUrls": [SOURCE],
                "humanReview": {"state": "not_observed", "authoritative": False},
            }
            level = logging.root.manager.disable
            try:
                with (
                    patch.object(invocation.sys, "stdin", SimpleNamespace(buffer=io.BytesIO(json.dumps(request).encode()))),
                    patch.object(invocation.sys, "stdout", SimpleNamespace(buffer=stdout)),
                    patch.object(invocation.sys, "stderr", stderr),
                    patch.object(invocation, "DelegatedCredential", return_value=credentials),
                    patch.object(
                        invocation, "invoke", return_value=outcome,
                        side_effect=RuntimeError("secret-upstream-body") if fails else None,
                    ),
                ):
                    code = invocation.main(ROOT)
            finally:
                logging.disable(level)
            payload = json.loads(stdout.getvalue())
            self.assertEqual(code, int(fails))
            self.assertEqual(payload["ok"], not fails)
            self.assertRegex(payload["traceId"], r"^[0-9a-f]{32}$")
            self.assertLessEqual(payload["startedAt"], payload["completedAt"])
            self.assertNotIn("secret-upstream-body", stdout.getvalue().decode() + stderr.getvalue())
            if fails:
                self.assertNotIn("result", payload)
                self.assertEqual(payload["error"]["code"], "internal_error")
            else:
                self.assertEqual(payload["humanReview"]["state"], "not_observed")

    def test_upstream_error_outputs_only_safe_classification_and_retains_response_identifier(self) -> None:
        stdout = io.BytesIO()
        stderr = io.StringIO()
        request = {"schemaVersion": 1, "agent": "tasking-intake", "requestId": "AR-1842"}
        upstream = invocation.OpenAIError("secret-source-body")
        upstream.status_code = 400
        upstream.code = "tool_user_error"

        def fail(root, request, envelope, credential):
            envelope["responseId"] = "resp_received_before_failure"
            raise upstream

        level = logging.root.manager.disable
        try:
            with (
                patch.object(invocation.sys, "stdin", SimpleNamespace(buffer=io.BytesIO(json.dumps(request).encode()))),
                patch.object(invocation.sys, "stdout", SimpleNamespace(buffer=stdout)),
                patch.object(invocation.sys, "stderr", stderr),
                patch.object(
                    invocation, "DelegatedCredential",
                    return_value=SimpleNamespace(tokens=set(), close=lambda: None),
                ),
                patch.object(invocation, "invoke", side_effect=fail),
            ):
                code = invocation.main(ROOT)
        finally:
            logging.disable(level)
        payload = json.loads(stdout.getvalue())
        self.assertEqual(code, 1)
        self.assertFalse(payload["ok"])
        self.assertNotIn("result", payload)
        self.assertEqual(payload["responseId"], "resp_received_before_failure")
        self.assertEqual(payload["error"]["upstream"], {"httpStatus": 400, "code": "tool_user_error"})
        self.assertNotIn("secret-source-body", stdout.getvalue().decode() + stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
