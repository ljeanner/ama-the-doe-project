"""Reproducible, read-only model comparison with baseline restoration."""

import copy
import json
import logging
import statistics
from pathlib import Path
from typing import Any

from .cloud import AzureApi, provision_model
from .deployment import deploy_agents, verify_agents
from .evaluation import evaluate
from .grading import grade_records

LOGGER = logging.getLogger(__name__)


def compare_models(
    api: AzureApi, config: dict[str, Any], root: Path,
    *, case_ids: list[str] | None = None,
) -> None:
    """Evaluate the same dataset and scoped tools; leave the original model as default."""
    candidates = [config["model"], *config["comparison_models"]]
    if not 2 <= len(candidates) <= 3:
        raise ValueError("A comparison requires two or three explicitly configured candidates.")
    artifacts = root / "artifacts"
    summary: dict[str, Any] = {
        "baseline_model": config["model"]["name"],
        "judge_deployment": config["judge_deployment"],
        "qualified_winner": None,
        "limitations": [
            "Small synthetic sample; expert rubric calibration and workload testing remain necessary.",
            "IQ planner and sources are identical; live read-only results can vary between queries.",
            "Token usage is measured; no verified monetary prices were supplied.",
            "The original default is restored, not automatically replaced by a benchmark winner.",
        ],
        "candidates": [],
    }
    try:
        for model in candidates:
            candidate = copy.deepcopy(config)
            candidate["model"] = model
            provision_model(api, candidate)
            deploy_agents(api, candidate, artifacts)
            verify_agents(api.credential, candidate, artifacts)
            records = evaluate(
                api.credential, candidate, root, case_ids=case_ids, fail_on_gate=False,
            )
            metrics = []
            for name in sorted({record["agent"] for record in records}):
                samples = [record for record in records if record["agent"] == name]
                metrics.append({
                    "agent": name, "cases": len(samples),
                    "code_gate_passes": sum(record["passed"] for record in samples),
                    "median_latency_seconds": statistics.median(record["latency_seconds"] for record in samples),
                    "input_tokens": sum(record.get("usage", {}).get("input_tokens", 0) for record in samples),
                    "output_tokens": sum(record.get("usage", {}).get("output_tokens", 0) for record in samples),
                })
            entry = {
                "model": model, "source_run_id": records[0]["run_id"],
                "dataset_sha256": records[0]["dataset_sha256"], "metrics": metrics,
            }
            summary["candidates"].append(entry)
            (artifacts / "model-comparison.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
            grading = grade_records(api.credential, candidate, artifacts, records, fail_on_gate=False)
            entry["cloud_evaluation"] = {
                key: grading[key] for key in (
                    "eval_id", "run_id", "result_counts", "report_url", "quality_gates",
                )
            }
            (artifacts / "model-comparison.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
            LOGGER.info("Compared %s on %s cases", model["name"], len(records))
    finally:
        LOGGER.info("Restoring the original default model and version receipts")
        deploy_agents(api, config, artifacts)
        verify_agents(api.credential, config, artifacts)
