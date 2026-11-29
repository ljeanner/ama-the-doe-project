"""Command-line entry point; all mutating operations require an explicit command."""

import argparse
import json
import logging
import uuid
from pathlib import Path

from azure.identity import AzureCliCredential

from .cloud import AzureApi, provision_infrastructure, provision_model
from .knowledge import provision_knowledge

LOGGER = logging.getLogger(__name__)


def main() -> None:
    """Provision the selected, dedicated Azure resources and persist a secret-free receipt."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("infrastructure", "model", "connections", "knowledge", "seed-sharepoint", "agents", "verify", "evaluate", "grade", "compare", "verify-sources", "verify-correlation", "agent-eval"))
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--case", action="append", dest="case_ids", help="Run only a named synthetic evaluation case.")
    parser.add_argument("--chain", action="store_true", help="agent-eval: run the five nominal cases as one chain with a shared correlation_id.")
    parser.add_argument("--run", type=uuid.UUID, help="Immutable evaluation run UUID for grading or correlation verification.")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    logging.getLogger("azure").setLevel(logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    config = json.loads((args.root / "config.json").read_text(encoding="utf-8"))
    credential = AzureCliCredential(process_timeout=60)
    api = AzureApi(credential)
    artifacts = args.root / "artifacts"
    artifacts.mkdir(exist_ok=True)
    if args.command == "infrastructure":
        result = provision_infrastructure(api, config)
        (artifacts / "infrastructure.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    elif args.command == "model":
        provision_model(api, config)
    elif args.command == "connections":
        from .connections import provision_connections
        provision_connections(api, config)
    elif args.command == "knowledge":
        provision_knowledge(api, config, args.root)
    elif args.command == "seed-sharepoint":
        from .sharepoint import seed_sharepoint
        seed_sharepoint(api, config, artifacts)
    elif args.command == "agents":
        from .deployment import deploy_agents
        deploy_agents(api, config, artifacts)
    elif args.command == "verify":
        from .deployment import verify_agents
        verify_agents(credential, config, artifacts)
    elif args.command == "evaluate":
        from .evaluation import evaluate
        evaluate(credential, config, args.root, case_ids=args.case_ids)
    elif args.command == "grade":
        from .grading import grade_records
        record_path = artifacts / "evaluations" / f"{args.run}.json" if args.run else artifacts / "evaluation.json"
        records = json.loads(record_path.read_text(encoding="utf-8"))
        grade_records(credential, config, artifacts, records)
    elif args.command == "agent-eval":
        from .agent_eval import agent_eval
        agent_eval(credential, config, args.root, case_ids=args.case_ids, chain=args.chain)
    elif args.command == "compare":
        from .comparison import compare_models
        compare_models(api, config, args.root, case_ids=args.case_ids)
    elif args.command == "verify-sources":
        from .evaluation import evaluate
        evaluate(credential, config, args.root, case_ids=args.case_ids, dataset_name="mcp-eval-cases.jsonl")
    elif args.command == "verify-correlation":
        from .correlation import verify_correlation
        if not args.run:
            parser.error("verify-correlation requires --run with an immutable evaluation UUID.")
        records = json.loads((artifacts / "evaluations" / f"{args.run}.json").read_text(encoding="utf-8"))
        verify_correlation(api, config, artifacts, records)
    LOGGER.info("%s completed", args.command)


if __name__ == "__main__":
    main()
