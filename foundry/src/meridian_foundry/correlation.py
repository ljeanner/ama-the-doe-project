"""Verify ingested backend log correlation against actual client OpenTelemetry spans."""

import json
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .cloud import ARM, AzureApi, resource_ids


def verify_correlation(
    api: AzureApi, config: dict[str, Any], artifacts: Path, records: list[dict[str, Any]],
) -> dict[str, Any]:
    """Prove transport joins independently of quality gates; preserve both outcomes."""
    if not records or any(not record.get("trace_id") or not record.get("tool_calls") for record in records):
        raise ValueError("Correlation verification requires traced exchanges with actual tool calls.")
    correlations = [str(uuid.UUID(record["correlation_id"])) for record in records]
    literals = ",".join(f"'{value}'" for value in correlations)
    root = resource_ids(config)["root"]
    workspace = api.request(
        "GET", f"{ARM}{root}/providers/Microsoft.OperationalInsights/workspaces/"
        f"{config['log_workspace_name']}?api-version=2023-09-01",
    )
    workspace_id = workspace["properties"]["customerId"]

    def query(kql: str) -> list[dict[str, Any]]:
        result = api.request(
            "POST", f"https://api.loganalytics.azure.com/v1/workspaces/{workspace_id}/query",
            scope="https://api.loganalytics.io/.default", body={"query": kql},
        )
        if result.get("error"):
            raise RuntimeError("Log Analytics returned an incomplete correlation query.")
        return [
            dict(zip((column["name"] for column in table["columns"]), row, strict=True))
            for table in result["tables"] for row in table["rows"]
        ]

    logs = query(
        "ContainerAppConsoleLogs_CL | where TimeGenerated > ago(1d) "
        "| extend entry=parse_json(Log_s) "
        f"| where tostring(entry.correlationId) in ({literals}) "
        "| project correlationId=tostring(entry.correlationId), traceId=tostring(entry.traceId), "
        "callId=tostring(entry.callId), event=tostring(entry.event), "
        "service=tostring(entry.service), tool=tostring(entry.tool), outcome=tostring(entry.outcome)"
    )
    spans = query(
        "AppDependencies | where TimeGenerated > ago(1d) "
        "| where Name == 'meridian.agent.evaluate' "
        f"| where tostring(Properties['meridian.correlation_id']) in ({literals}) "
        "| project correlationId=tostring(Properties['meridian.correlation_id']), traceId=OperationId"
    )
    services = {
        source["name"]: urlparse(source["url"]).path.strip("/").split("/")[-1]
        for source in config["iq_mcp_sources"]
    }
    failures = []
    for record in records:
        correlation = record["correlation_id"]
        trace_id = record["trace_id"]
        if not any(row["correlationId"] == correlation and row["traceId"] == trace_id for row in spans):
            failures.append(f"{record['case']}: client span not ingested with the expected trace")
        observed = [
            row for row in logs if row["correlationId"] == correlation and row["traceId"] == trace_id
        ]
        requests = {row["callId"] for row in observed if row["event"] == "mcp.request"}
        required_services = {
            services[source] for call in record["tool_calls"] for source in call["sources_observed"]
        }
        if not required_services:
            failures.append(f"{record['case']}: no backend source was exercised")
        for service in required_services:
            if not any(
                row["service"] == service and row["event"] == "mcp.tool"
                and row["callId"] in requests and row["outcome"] == "success"
                for row in observed
            ):
                failures.append(f"{record['case']}: no correlated successful {service} tool/request pair")
    receipt = {
        "source_run_ids": sorted({record["run_id"] for record in records}),
        "evaluated_cases": [
            {
                "case": record["case"], "agent": record["agent"], "version": record["version"],
                "source_run_id": record["run_id"], "correlation_id": record["correlation_id"],
                "trace_id": record["trace_id"],
                "evaluation_passed": record["passed"],
                "evaluation_failures": record.get("failures", []),
            }
            for record in records
        ],
        "workspace_id": workspace_id, "backend_events": logs, "client_spans": spans,
        "failures": failures, "passed": not failures,
        "all_evaluation_gates_passed": all(record["passed"] for record in records),
        "agents_observed": sorted({record["agent"] for record in records}),
        "backend_services_observed": sorted({
            services[source] for record in records for call in record["tool_calls"]
            for source in call["sources_observed"]
        }),
        "boundary": "Header/log correlation only; backends do not export OpenTelemetry child spans.",
    }
    with (artifacts / "correlation-verification.json").open("w", encoding="utf-8") as handle:
        json.dump(receipt, handle, indent=2)
    if failures:
        raise RuntimeError("Correlation is not proven. Inspect correlation-verification.json; "
                           "allow log ingestion, then rerun the same immutable run without invoking tools again.")
    return receipt
