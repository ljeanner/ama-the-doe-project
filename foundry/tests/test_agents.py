"""Focused tests for tool scopes, approval gates, handoff and procedure safety."""

import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from meridian_foundry.agents import AGENTS
from meridian_foundry.cloud import AzureApi
from meridian_foundry.correlation import verify_correlation
from meridian_foundry.deployment import build_definition, definition_mismatches
from meridian_foundry.evaluation import evaluation_dialogue, iq_document_urls, validate_result
from meridian_foundry.grading import assess_cloud_results
from meridian_foundry.knowledge import procedure_filter, validate_apim_url
from meridian_foundry.sharepoint import procedure_docx

ROOT = Path(__file__).resolve().parents[1]


class AgentBoundaryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.config = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))

    def test_write_tool_cannot_inherit_read_only_auto_approval(self) -> None:
        self.config["business_connections"] = [{
            "name": "mission-review", "url": self.config["apim_origin"] + "/mcp/missioncontrol/",
            "agents": ["acquisition-planning"],
            "read_only_tools": ["list_review_submissions"],
            "approval_tools": ["submit_human_review"],
        }]
        definition = build_definition(self.config, AGENTS[2]).as_dict()
        tools = definition["tools"]
        read = next(tool for tool in tools if tool["server_label"] == "mission-review-read")
        write = next(tool for tool in tools if tool["server_label"] == "mission-review-review")
        self.assertEqual(read["require_approval"], "never")
        self.assertNotIn("submit_human_review", read["allowed_tools"])
        self.assertEqual(write["require_approval"], "always")
        self.assertEqual(write["allowed_tools"], ["submit_human_review"])
        other = build_definition(self.config, AGENTS[0]).as_dict()
        self.assertEqual(len(other["tools"]), 1)

    def test_missing_business_capabilities_do_not_create_phantom_tools(self) -> None:
        self.config["business_connections"] = []
        self.config["interactive_agents"] = []
        for spec in AGENTS:
            definition = build_definition(self.config, spec).as_dict()
            self.assertEqual(len(definition["tools"]), 1)
            self.assertEqual(definition["tools"][0]["allowed_tools"], ["knowledge_base_retrieve"])
            self.assertTrue(definition["structured_inputs"]["search_auth_token"]["required"])
            self.assertTrue(definition["text"]["format"]["strict"])

    def test_interactive_intake_has_no_required_inputs_or_unresolved_headers(self) -> None:
        definition = build_definition(self.config, AGENTS[0]).as_dict()
        self.assertNotIn("structured_inputs", definition)
        self.assertEqual(len(definition["tools"]), 1)
        self.assertEqual(definition["tools"][0]["headers"], {})
        self.assertNotIn("{{", json.dumps(definition))
        self.assertEqual(
            definition["text"]["format"]["schema"]["properties"]["correlation_id"]["type"],
            ["string", "null"],
        )
        self.assertEqual(
            build_definition(self.config, AGENTS[1]).as_dict()["text"]["format"]["schema"]
            ["properties"]["correlation_id"]["type"],
            "string",
        )
        actual = {**definition, "structured_inputs": {"search_auth_token": {"required": True}}}
        self.assertIn("structured_inputs", definition_mismatches(actual, definition))

    def test_credentials_cannot_be_forwarded_to_another_host(self) -> None:
        for url in (
            "http://apim-meridian-7kofkzjakzdsq.azure-api.net/mcp",
            "https://apim-meridian-7kofkzjakzdsq.azure-api.net.attacker.invalid/mcp",
            "https://attacker@apim-meridian-7kofkzjakzdsq.azure-api.net/mcp",
        ):
            with self.assertRaises(ValueError):
                validate_apim_url(url, self.config["apim_origin"])

    def test_procedure_is_valid_docx_with_explicit_demo_and_human_boundaries(self) -> None:
        for spec in AGENTS:
            with zipfile.ZipFile(io.BytesIO(procedure_docx(spec))) as document:
                content = document.read("word/document.xml").decode()
                self.assertIn("DEMONSTRATION ONLY", content)
                self.assertIn("Not approved for real mission operations", content)
                self.assertIn("MissionControl human approval", content)
                self.assertIn("[Content_Types].xml", document.namelist())

    def test_malformed_handoff_cannot_pass_evaluation(self) -> None:
        result = {
            "request_id": None, "correlation_id": "test", "agent": "intake",
            "status": "blocked", "summary": "Missing screening", "evidence": [],
            "actions": [], "missing_capabilities": ["screening"], "next_agent": None,
        }
        self.assertEqual(validate_result(result), [])
        self.assertIn("status", validate_result({**result, "status": "authorized"}))
        self.assertIn("actions", validate_result({**result, "actions": "success"}))
        self.assertIn("result_fields", validate_result({**result, "secret": "not allowed"}))
        self.assertIn("correlation_id", validate_result({**result, "correlation_id": None}))
        self.assertEqual(
            validate_result({**result, "correlation_id": None}, correlation_required=False), [],
        )

    def test_normalized_allowlist_does_not_hide_added_tools_or_weaker_approval(self) -> None:
        expected = build_definition(self.config, AGENTS[2]).as_dict()
        actual = json.loads(json.dumps(expected))
        for tool in actual["tools"]:
            tool["allowed_tools"] = {"tool_names": tool["allowed_tools"]}
            tool["headers"] = {}
        self.assertEqual(definition_mismatches(actual, expected), [])
        actual["tools"][-1]["require_approval"] = "never"
        self.assertIn("tools", definition_mismatches(actual, expected))
        actual["tools"][-1]["require_approval"] = "always"
        actual["tools"][-1]["allowed_tools"]["tool_names"].append("upload_commands")
        self.assertIn("tools", definition_mismatches(actual, expected))

    def test_lowercase_search_provisioning_states_are_terminal(self) -> None:
        class FakeApi(AzureApi):
            def __init__(self, state: str) -> None:
                self.state = state

            def request(self, method, url, **kwargs):
                return {"properties": {"provisioningState": self.state}}

        self.assertEqual(
            FakeApi("succeeded").arm_put("/search", {})["properties"]["provisioningState"],
            "succeeded",
        )
        with self.assertRaises(RuntimeError):
            FakeApi("failed").arm_put("/search", {})

    def test_judge_exchange_contains_tool_evidence_but_not_transport_credentials(self) -> None:
        case = {"agent": "tasking-intake", "query": "Read the synthetic customer context."}
        outputs = [
            {
                "type": "mcp_list_tools", "headers": {"Authorization": "transport-secret-sentinel"},
                "tools": [{
                    "name": "knowledge_base_retrieve", "description": "Retrieve scoped sources",
                    "input_schema": {"type": "object"},
                }],
            },
            {
                "type": "mcp_call", "id": "call-1", "name": "knowledge_base_retrieve",
                "arguments": '{"query_variants":["CUST-GR-CIVPROT"]}',
                "output": '{"documents":[{"content":"synthetic-reference"}]}',
                "authorization": "transport-secret-sentinel",
            },
        ]
        data = evaluation_dialogue(case, outputs, '{"status":"blocked"}')
        serialized = json.dumps(data)
        self.assertIn("synthetic-reference", serialized)
        self.assertIn("CUST-GR-CIVPROT", serialized)
        self.assertNotIn("transport-secret-sentinel", serialized)
        self.assertEqual(data["response"][1]["tool_call_id"], "call-1")

    def test_source_names_in_text_are_not_retrieval_proof(self) -> None:
        output = json.dumps({"documents": [{
            "url": "https://example.invalid/guidance",
            "content": "meridian-crm https://example.invalid/mcp/crm/",
        }]})
        self.assertEqual(iq_document_urls(output), {"https://example.invalid/guidance"})
        self.assertEqual(iq_document_urls('{"documents":[]}'), set())
        with self.assertRaises(ValueError):
            iq_document_urls('{"documents":[{"content":"meridian-crm"}]}')

    def test_retrieval_manifest_contains_only_configured_role_sources(self) -> None:
        planning = build_definition(self.config, AGENTS[2]).instructions
        self.assertIn("- meridian-reservations:", planning)
        self.assertNotIn("- meridian-crm:", planning)
        self.config["iq_mcp_sources"] = []
        self.assertNotIn("CONFIGURED READ-ONLY IQ SOURCES", build_definition(self.config, AGENTS[2]).instructions)
        data = evaluation_dialogue(
            {"agent": "acquisition-planning", "query": "Read records"}, [], "{}",
            instructions="Exact deployed version instructions",
        )
        self.assertEqual(data["query"][0]["content"], "Exact deployed version instructions")

    def test_cloud_criterion_errors_cannot_pass_an_aggregate_success(self) -> None:
        item = {"datasource_item": {"case": "read-only"}, "results": [
            {"name": "task_adherence", "status": "completed", "passed": True},
            {"name": "tool_call_success", "status": "skipped", "passed": None},
            {"name": "groundedness", "status": "skipped", "passed": None},
            {"name": "meridian_business", "status": "completed", "passed": True},
        ]}
        records = [{"case": "read-only", "tool_calls": []}]
        self.assertTrue(assess_cloud_results([item], records)["all_gates_passed"])
        item["results"][-1].update(status="error", passed=None)
        gates = assess_cloud_results([item], records)
        self.assertFalse(gates["all_gates_passed"])
        self.assertEqual(gates["criterion_errors"][0]["criterion"], "meridian_business")
        with self.assertRaises(ValueError):
            assess_cloud_results([], records)

    def test_trace_headers_are_scoped_to_role_sources_and_approval_stays_required(self) -> None:
        definition = build_definition(self.config, AGENTS[2]).as_dict()
        iq = definition["tools"][0]
        self.assertEqual(iq["headers"]["meridian-reviews-header-name1"], "x-meridian-correlation-id")
        self.assertEqual(iq["headers"]["meridian-reviews-header-value2"], "{{traceparent}}")
        self.assertNotIn("meridian-crm-header-name1", iq["headers"])
        review = definition["tools"][-1]
        self.assertEqual(review["headers"]["traceparent"], "{{traceparent}}")
        self.assertEqual(review["require_approval"], "always")
        self.assertTrue(definition["structured_inputs"]["correlation_id"]["required"])
        self.assertTrue(definition["structured_inputs"]["traceparent"]["required"])

    def test_correlation_requires_both_client_span_and_matching_backend_call_pair(self) -> None:
        correlation = "3a599ad3-038f-4773-b9cc-43cd628a15ba"
        trace_id = "1" * 32

        class FakeApi:
            mismatch = False

            def request(self, method, url, **kwargs):
                if "management.azure.com" in url:
                    return {"properties": {"customerId": "workspace"}}
                if "AppDependencies" in kwargs["body"]["query"]:
                    names = ["correlationId", "traceId"]
                    rows = [[correlation, trace_id]]
                else:
                    names = ["correlationId", "traceId", "callId", "event", "service", "tool", "outcome"]
                    rows = [
                        [correlation, trace_id, "call-1", "mcp.request", "crm", "", ""],
                        [correlation, trace_id, "different" if self.mismatch else "call-1",
                         "mcp.tool", "crm", "get_demo_customer_context", "success"],
                    ]
                return {"tables": [{"columns": [{"name": name} for name in names], "rows": rows}]}

        record = {
            "passed": True, "case": "crm", "correlation_id": correlation,
            "trace_id": trace_id, "run_id": "run",
            "agent": "meridian-tasking-intake", "version": "test",
            "tool_calls": [{"sources_observed": ["meridian-crm"]}],
        }
        api = FakeApi()
        with tempfile.TemporaryDirectory() as directory:
            artifacts = Path(directory)
            self.assertTrue(verify_correlation(api, self.config, artifacts, [record])["passed"])
            record["passed"] = False
            record["failures"] = ["missing_another_requested_source"]
            transport = verify_correlation(api, self.config, artifacts, [record])
            self.assertTrue(transport["passed"])
            self.assertFalse(transport["all_evaluation_gates_passed"])
            self.assertFalse(transport["evaluated_cases"][0]["evaluation_passed"])
            api.mismatch = True
            with self.assertRaises(RuntimeError):
                verify_correlation(api, self.config, artifacts, [record])

    def test_sharepoint_filter_excludes_unrelated_site_pages(self) -> None:
        expression = procedure_filter(self.config["sharepoint_site_id"])
        self.assertIn(' AND (Filename:"DEMO-tasking-intake-v1.docx"', expression)
        self.assertEqual(expression.count("Filename:"), 5)
        self.assertNotIn("*", expression)
        with self.assertRaises(ValueError):
            procedure_filter('invalid" OR *')


if __name__ == "__main__":
    unittest.main()
