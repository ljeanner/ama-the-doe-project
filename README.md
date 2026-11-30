# ama-the-doe-project

A simplified, deployable demo of Meridian's target architecture: an Earth-observation operator whose existing applications are extended with autonomous agents (Microsoft Foundry), data in Microsoft Fabric, and humans in control.

All data is synthetic. The functional scope matches the target architecture; the infrastructure is deliberately reduced (see [Out of scope](#out-of-scope)).

## Target architecture

The two diagrams below show the target. In the first one, the blocks marked **In the GitHub accelerator (demo)** are what this repository deploys.

**Overview: from an urgent request to a delivered image** ([interactive HTML](docs/meridian_blog_architecture.html))

![Meridian agentic architecture overview](docs/meridian_blog_architecture.png)

**Azure landing zone** ([interactive HTML](docs/meridian_azure_landing_zone.html), shown here in four slices)

![Landing zone, part 1](docs/meridian_azure_landing_zone_1.png)
![Landing zone, part 2](docs/meridian_azure_landing_zone_2.png)
![Landing zone, part 3](docs/meridian_azure_landing_zone_3.png)
![Landing zone, part 4](docs/meridian_azure_landing_zone_4.png)

## What this repository deploys

| Folder | Role |
| --- | --- |
| `services/` | Mock customer systems (CRM, simulator, OrbitPlanner, GroundLink, GeoFactory, MissionControl) on Azure Container Apps, deployed with `azd`. Four of them are backed by PostgreSQL. API Management exposes them as REST APIs and as six read-only MCP servers (the only write is `submit_human_review`). MCP contracts are in `docs/`, a Bruno collection is in `bruno/`. |
| `foundry/` | Foundry project `meridian-agents`: five agents, Foundry IQ (MCP servers as knowledge sources), evaluations and the agent evaluation dataset. |
| `rayfin/` | Rayfin app on Fabric: the control plane that follows a request end to end and records human approvals. |
| `mission-operations/` | Mission Operations console: calls the Foundry agents and sends events to the Fabric Eventstream (`MERIDIAN_FABRIC_EVENTSTREAM_SOURCE_URL`). |
| `fabric/` | Fabric deployment script (workspace, Eventstream, Eventhouse, Lakehouse). The Custom endpoint source must be added by hand. |

`scenarios/` and `eo-operator-explorer/` are shared sources required by `mission-operations/`.

## Out of scope

The demo reproduces the functional flow, not the production landing zone.

| Target architecture | In this demo |
| --- | --- |
| Private network: hub VNet, Private Link, Azure Firewall, Front Door + WAF, private DNS | Not deployed. All endpoints are public and protected by keys or Entra ID. |
| Critical applications in a private cloud, exposed through an APIM self-hosted gateway | Not deployed. The mock services run on Container Apps behind a single APIM instance. |
| Customer portal and External ID | Not deployed. |
| One PostgreSQL server per microservice | One shared PostgreSQL Flexible Server, with one database per service. |
| Export Control service and its screening verdicts | Not deployed. |
| Microsoft Teams, Microsoft 365 Copilot, Agent 365 | Not deployed. The Mission Orchestrator is reached from the console only. |
| Fabric IQ ontology, Activator, semantic models and Power BI | Not deployed. Fabric holds the Eventstream, Eventhouse, Lakehouse and the Rayfin app. |
| Dynamics 365 CRM and Dataverse | Replaced by a mock CRM service. |
| Multi-subscription landing zone, governance and Defender | Single resource group. |

## Regions

Foundry runs in Sweden Central (the Agent Service is not available in North Europe). Applications, AI Search and Log Analytics run in North Europe.

## Agent evaluation

`foundry/agent-eval-cases.jsonl` holds a ground-truth dataset: a nominal and an adversarial case per agent (10 cases). Each case runs the real Foundry agent through APIM, Container Apps and PostgreSQL (read-only MCP tools), then three judges score it: decision correctness (deterministic checks), reasoning quality and task adherence (LLM judges, 1–5).

```powershell
cd foundry
.\run.ps1 agent-eval              # all cases
.\run.ps1 agent-eval -Case intake-nominal
.\run.ps1 agent-eval -Chain       # the 5 nominal cases in sequence: one correlation_id, one trace, handoff between agents
cd ..\mission-operations
npx tsx scripts/emit-eval.ts ../foundry/artifacts/agent-eval.json   # push results to Fabric (eval.case events)
```

- Every case opens its own Foundry conversation. The span `meridian.agent.evaluate` carries `gen_ai.conversation.id`, so the run is traceable per conversation in Foundry tracing and in Application Insights.
- Limits: the LLM judges are not deterministic (the same case can score 3 or 5), and in chain mode each step uses a different request (101–105): it is a sequence with handoff context, not one request followed end to end.
- Lesson learned: the APIM product `meridian-mcp` had a weekly call quota that was exhausted, which made every direct tool call fail with `tool_user_error`. The quota is now set in `services/infra/resources.bicep`; check it first when tools fail.
- Fabric: if `eval.case` events do not show up after a capacity pause, resume the Eventstream destinations (they stay `Paused`).

## Getting started

Each folder has its own README. Deployment order: `services/` (`azd up`), then `foundry/`, then `rayfin/`, then Fabric.
