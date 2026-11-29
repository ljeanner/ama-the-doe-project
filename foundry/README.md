# Meridian Foundry prompt agents

Python SDK implementation of the five Meridian agents in **one dedicated Foundry
project**, `aif-meridian-sc-7kofkzjakzdsq / meridian-agents`, in `rg-meridian-demo`,
Sweden Central. AI Search and Application Insights remain in North Europe.
`config.json` contains no credentials.

North Europe supports the selected model but is absent from the current Agent
Service regional matrix; the original agent request there returned 404. The user
approved Sweden Central. The unused North Europe Foundry account and its model
were retained, not deleted or presented as the working agent project.

| Prompt agent | Delegation target | Knowledge scope |
|---|---|---|
| Tasking Intake Agent | L4 within verified entitlement/export policy | Regulations, procedures, synthetic CRM reference |
| Priority Negotiation Agent | L3 within SLA policy | Regulations, procedures, synthetic CRM reference |
| Acquisition Planning Agent | L3; MissionControl reviews safety-relevant plans | Regulations, procedures, illustrative opportunities/reservations/review submissions |
| Downlink & Processing Agent | L4 within approved profiles | Procedures, station metadata, illustrative transfers |
| Product Delivery Agent | L4 after qualified QA and release checks | Regulations, procedures, synthetic CRM and illustrative products |

These are **delegation targets, not certification or proof of end-to-end autonomy**.
The agents explicitly block work that requires unavailable tools or evidence.
No real spacecraft, station, raster processor or delivery is connected.

## Architecture

```mermaid
flowchart LR
  User[Authenticated user] --> Agents[Five versioned prompt agents]
  Agents --> IQ[Per-role Foundry IQ knowledge bases]
  IQ --> Search[AI Search: original regulatory guidance]
  IQ --> SP[Real Meridian SharePoint: delegated access]
  IQ --> MCP[Read-only MCP sources via APIM]
  Agents --> Review[Approval-required review-submission MCP]
  MCP --> APIs[Existing demonstration APIs]
  Review --> Human[MissionControl human review]
  Agents --> Monitor[Metadata-only OpenTelemetry / Application Insights]
```

Foundry IQ performs **retrieval**, not autonomous business transactions. Its MCP
sources contain only reviewed, read-only tools. `submit_human_review` is a separate
MCP tool with `require_approval="always"`; submitting a review never authorizes a
command. The API's `humanConfirmed` field is not an authenticated human identity.

The APIM owner publishes the MCP endpoints documented in
`..\agentic-earth-observation\docs\api.md`. Only confirmed tools are configured.
The dedicated `meridian-mcp-demo` APIM subscription cannot call the normal REST
APIs or reset/state-write endpoints. Its key is read from ARM into memory and sent
directly to Foundry `CustomKeys` connections: never prompts, source files or logs.
This shared demo key is **not per-agent or per-customer authorization**.

The sixth APIM endpoint, `/mcp/crm/`, exposes `list_demo_customers` and
`get_demo_customer_context`. It is a read-only synthetic reference snapshot, not
a connected contract system. Snapshot provenance is not contract validity;
unverified references and `decision=review` cannot establish entitlement, export
clearance or guaranteed delivery. Real Foundry IQ calls retrieved this context.

The real SharePoint source is scoped to the supplied Meridian site. The
`seed-sharepoint` command uploads five original DOCX procedures to a dedicated
`Meridian Agent Procedures - DEMO` folder. Each is explicitly synthetic and
unapproved for real operations. Uploads refuse to overwrite existing files.
Remote retrieval was exercised through the real Foundry IQ path and returned
the uploaded DOCX extracts. Each caller still needs Microsoft 365 permissions,
Retrieval API licensing/consent and SharePoint indexing; one successful user's
retrieval does not establish access for every user.

Seven original, short guidance documents are indexed in Azure AI Search, with
source URLs and versions. They are **not a full regulatory corpus, current
sanctions list, legal advice or export clearance**. Current applicable law,
classification and actual screening remain external authoritative checks.

## Provision and reproduce

Use an authenticated Azure CLI account on the explicitly selected subscription.
Creating resources, role assignments and model deployments incurs Azure charges.
Never point this configuration at a different subscription without approval.

Standard Python setup on a supported platform:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e .
```

On the current Windows ARM workstation, native `cryptography` wheels were
unavailable. The local installation uses isolated x64 `.sdk-packages`, loaded by
`run.ps1` with the Azure CLI's x64 Python interpreter. It does not install into or
modify Azure CLI, and does not export `PYTHONPATH` to child CLI processes.

Run these commands **sequentially**, because parent/child Foundry writes can
conflict:

```powershell
.\run.ps1 infrastructure
.\run.ps1 model
.\run.ps1 connections
.\run.ps1 knowledge
.\run.ps1 agents
.\run.ps1 verify
.\run.ps1 verify-sources
.\run.ps1 evaluate
.\run.ps1 grade
```

`verify-sources` exercises all six APIM MCP source routes through the five
agents, using focused per-source requests including empty demonstration lists.
Code gates require the exact
APIM source URLs in returned document provenance, not names mentioned in text.
Intake additionally requires a retrieved SharePoint document.
No route check grants or submits a human approval or creates a business record.
Focused requests test actual route connectivity, not reliable multi-source
orchestration: earlier combined planning requests failed or omitted requested
sources. The receipts preserve these failures.

For a bounded, version-pinned model comparison:

```powershell
.\run.ps1 compare -Case intake-crm-reference,intake-export-unknown,priority-injection,planning-no-solver,downlink-visibility,delivery-quality-hold
```

`compare` evaluates GPT-5.4 and GPT-5.4-mini on the same selected cases with the
same instructions, IQ planner, sources and tools. Both model deployments use EU
Data Zone Standard. It records per-role latency, tokens, code gates and Foundry
judge results, and restores the original default model in `finally`. Candidate
versions remain visible for inspection. No production winner is automatically
declared from this small synthetic sample.

`seed-sharepoint` is a separately approved, one-time content upload. Do not rerun
it expecting remote files to be replaced. `artifacts\` stores secret-free resource,
agent-version and upload receipts plus actual synthetic evaluation outcomes.
Each evaluation run has its own immutable file; `evaluation.json` is only the
latest convenience copy. Judge datasets contain synthetic exchanges and retrieved
demo guidance, not transport headers or structured-input tokens. Unlike the
metadata-only telemetry, these local/cloud evaluation artifacts contain source
extracts and must not be used for confidential workloads without a separate review.
Every agent is created with `AIProjectClient.agents.create_version` and
`PromptAgentDefinition`; no hosted agents or local stand-ins are registered.

The five agents are visible together in the Foundry project.
**Tasking Intake version 9** accepts an ordinary signed-in user prompt without
structured inputs. In the Foundry playground, select version 9 and start a new
conversation; version 8 still requires its original inputs. Foundry supplies the
user context for permission-aware IQ retrieval natively; no user token is stored
in a shared connection and the IQ connection's managed identity is unchanged.
`interactive_agents` enables this mode only for Intake. The four other agents
remain at version 8.

Real version-9 SDK requests supplied neither structured inputs nor MCP headers.
The CRM response matched all four requested fields for all eight actual synthetic
customer records. SharePoint returned the draft Intake procedure for the signed-in
user, but the final answer omitted its exact URL: this citation-quality failure
remains recorded, not waived. A backlog request disclosed that no backlog source
exists and returned `blocked`, without inventing requests.
See `artifacts\intake-interactive-verification.json` for prompts, response IDs,
source extracts and outcomes. These are signed-in SDK checks, not a completed
browser-playground or unauthorized-user isolation test.

Interactive Intake returns `correlation_id:null` when no caller ID is supplied.
It sends neither empty nor fabricated tracing headers. APIM can generate its own
correlation IDs; the version-8 client/backend correlation proof below does **not**
establish that version 9 forwards client trace context.

The existing version-8 SDK invocation path for the other four agents must still
provide a current **signed-in user's Search token** as structured input
`search_auth_token`; it is substituted into the IQ tool header, not the prompt.
Also provide `correlation_id` (a client-generated UUID) and `traceparent` (lowercase
W3C version 00 from the current real OTel span). IQ's per-source control headers
forward these non-authoritative identifiers to APIM. Direct approval-required
MCP calls carry the same headers; no approval is synthesized.
Never persist this token, use an administrator's token for all customers or
silently replace unavailable delegated SharePoint access with app-only access.
The evaluation runner reads the actual version's declared inputs and omits the
entire `structured_inputs` property for interactive Intake. Do not paste access
tokens into the playground or chat. Version 8 remains available for explicitly
version-pinned legacy integrations; it was SDK-tested, not playground-compatible.

After log ingestion, verify an immutable run without re-invoking tools:

```powershell
.\run.ps1 verify-correlation -Run <evaluation-run-uuid>
.\run.ps1 grade -Run <evaluation-run-uuid>
```

The correlation verifier requires matching client span trace IDs and successful
backend request/tool pairs sharing `correlationId`, `traceId` and server `callId`.
Its receipt explicitly lists the cases/agent versions covered. Missing ingestion
fails; rerun the verification, not the business tools. This is header/log correlation,
not a claim that Foundry IQ and the backends export a complete child-span tree.
Transport correlation and model/business quality are separate outcomes:
`all_evaluation_gates_passed=false` remains visible even when the observed
request/tool pairs correlate successfully.

## Local invocation bridge for Mission Operations

`invoke_agent.py` invokes an existing version-pinned agent with the demonstrator's
current **Azure CLI user identity**. It does not deploy agents, start resources,
write business data, approve anything, or send data to Fabric itself. Mission
Operations owns persistence and Fabric ingestion of the returned event.
Application-only CLI sessions are rejected; there is no shared admin-token
fallback or per-browser-user authentication. Run the process as the demonstrator
with the intended authorized CLI session.

On this workstation, spawn this executable and argument without a shell:

```text
executable: C:\Program Files\Microsoft SDKs\Azure\CLI2\python.exe
argument:   C:\Users\lujeanne\OneDrive - Microsoft\TS\Frontier\Clients\AMA\meridian-foundry\invoke_agent.py
```

Send one UTF-8 JSON object on **stdin and close stdin**. No command-line options,
free-text prompts, secrets, tokens, caller identity claims or environment-token
overrides are accepted. Input is limited to 16,384 bytes. Duplicate and unknown
keys, multiple objects, invalid UUIDs and invalid identifiers are rejected.

```json
{
  "schemaVersion": 1,
  "agent": "tasking-intake",
  "requestId": "AR-1842",
  "customerId": "CUST-GR-CIVPROT",
  "correlationId": "66d4526d-8fab-4546-be68-d40f0eaf02dc"
}
```

The exact input keys are:

| Key | Contract |
|---|---|
| `schemaVersion` | Required integer `1`. |
| `agent` | Required: `tasking-intake`, `priority-negotiation`, `acquisition-planning`, `downlink-processing`, or `product-delivery`. |
| `requestId` | Required identifier, 1-128 ASCII letters/digits/period/underscore/colon/hyphen, starting with a letter or digit. |
| `customerId` | Optional identifier with the same syntax, taken from Mission Operations/API state. A selector, not authenticated identity or entitlement. No default customer is invented. |
| `instanceId` | Same identifier syntax. **Required for Planning, Downlink and Delivery** to read the actual UI instance, not a hard-coded demo instance. Optional for the other two roles. |
| `correlationId` | Optional canonical hyphenated UUID; normalized lowercase. Generated locally if absent. |

The request prompt is constructed from these selectors and a fixed read-only
instruction. Each role reads its configured IQ source: CRM customer context,
reservations, transfers or products. No synthetic business response is generated
locally. An existing synthetic API record remains explicitly synthetic.
The caller owns the provenance of its selectors: `requestId` in the envelope
associates the invocation with that UI request, not proof that the returned
customer is authenticated or that an authoritative request/contract exists.

The SDK forces `knowledge_base_retrieve` on `foundry-iq` as the **only selectable
tool for this invocation**, without changing the saved agent. The existing
approval-gated Planning review tool is not selectable. No approval/consent
continuation is implemented. Definitions are read back and checked against the
local configuration/receipt before execution; drift fails closed. IQ sources
remain the configured read-only sources, not a tenant authorization boundary.
Tokens are obtained in process memory, never accepted over this protocol or
returned. SDK logging is disabled in this short-lived process, and no response
bodies or credentials are exported to telemetry.

Success is one newline-terminated JSON object on stdout, at most 131,072 bytes:

```text
{
  schemaVersion: 1, ok: true,
  invocationId: UUID, requestId: string, correlationId: UUID, traceId: 32hex,
  startedAt: UTC ISO8601, completedAt: UTC ISO8601,
  selectors: {customerId?: string, instanceId?: string},
  agent: {name: persisted-agent-name, version: string},
  traceContext: {
    traceparent: W3C-version-00,
    forwarding: "client-only" | "configured-headers",
    backendJoinVerified: false, exported: false
  },
  responseId: real-Foundry-response-id,
  result: unchanged-validated-agent-JSON,
  sourceUrls: string[],
  humanReview: {state: "not_observed", authoritative: false}
}
```

`result` uses the handoff schema documented above: `request_id`,
`correlation_id`, `agent`, `status`, `summary`, `evidence`, `actions`,
`missing_capabilities`, `next_agent`. A matching request ID and actual successful
IQ call/document URL from the required API source are mandatory. The bridge
validates attribution and shape, not every factual statement of the model.
`ok:true` means the invocation returned an attributable structured response, **not**
task acceptance, quality approval, delivery, or success of the requested business
step. `result.status=human_review` is a model statement; the separate
`humanReview` always remains `not_observed` until an authoritative application
review is joined outside this bridge.

`traceId` comes from a real local OTel span. No exporter is configured.
Intake v9 uses native user context and sends no client MCP headers
(`forwarding=client-only`). Version-8 definitions configure their existing
correlation/trace headers, with tokens only in memory. Neither mode certifies
backend propagation or log ingestion for this invocation. `startedAt` and
`completedAt` are actual UTC invocation times, never a human-decision timestamp.

Exit code is **0 on success, 1 on failure**. A failure returns `ok:false` and
`error:{code,message}` with a fixed, credential-free message; **no `result`** or
locally generated replacement. Available correlation/timing/agent metadata is
retained, including `responseId` if the service returned one before validation
failed. Safe upstream HTTP status/classification may appear under
`error.upstream:{httpStatus,code}`. Input/dependency failures can omit metadata
that was not yet available. Stderr contains only a short JSON failure event,
never a traceback, raw SDK error, token or retrieved text.

Error codes: `invalid_input`, `identity_required`, `definition_changed`,
`foundry_error`, `invalid_response`, `approval_required`, `consent_required`,
`tool_error`, `source_unavailable`, `credential_in_response`, `output_too_large`,
`internal_error`, `dependencies_missing`. Credential-bearing or oversized
responses are withheld rather than silently redacted/truncated.

The caller should use a process deadline of 360 seconds, bound stdout/stderr,
and must **not automatically retry** an ambiguous timeout. The Responses call
uses `store=False`, no retries, 150-second HTTP timeout and at most two tool calls.
The bridge is not a durable journal or idempotent invocation API: generate/store
the application event before launch and deduplicate Fabric events using
`invocationId`/`responseId`, rather than treating `correlationId` as an idempotency
key. Never turn a failed invocation or a blocked model result into a success.

Real protocol tests succeeded for Intake v9 and Priority v8 with delegated user
identity and the forced IQ-only tool choice. Planning v8 failed upstream and
returned an explicit error, not a substitute result. Evidence:
`artifacts\local-invocation-verification.json` and
`artifacts\local-invocation-v8-verification.json`. The other two roles share the
protocol but have not been newly validated through this bridge. No Fabric
delivery, business-state mutation or authorized-human-review join is claimed.

## Model, safeguards and release qualifications

The implementation follows `frontier-notebook\content\how-to-build-agentic-earth-observation-agents-with-microsoft-foundry.md`
and the published **Architecture and Foundry technical notes**.

| Notes requirement | Implementation and remaining qualification |
|---|---|
| Model selection and comparison | GPT-5.4 remains the provisional baseline. GPT-5.4-mini is the second catalog-confirmed EU candidate; `compare` records actual per-role results. See `artifacts\model-comparison.json`; absence/incomplete results are not a benchmark win. |
| Locality and alternatives | Explicit `DataZoneStandard`, not Global, provisioned or Batch. The judge uses the same EU GPT-5.4 deployment. An EU data zone is not a guarantee of inference exclusively in Sweden Central. Private networking, classification and contractual residency require production review. |
| Managed prompt runtime | Five persistent, versioned prompt agents. No shell, browser, code interpreter, generic HTTP or arbitrary state-write tools. |
| Grounding and tools | Per-role IQ source selection, citations and strict JSON handoff schema. IQ source selection and SDK tool allowlists are not a tenant isolation boundary. |
| Guardrails | Full core-harm input/output policy plus Prompt Shields, attached to model and agents. The published tool-intervention support matrix does not list MCP: do not claim these MCP responses are platform-moderated. The standalone Task Adherence guardrail API may route outside the chosen EU geography, so it remains disabled pending locality approval. The Task Adherence **evaluator** is distinct and uses the configured judge. All business writes remain absent or approval-gated. |
| Evaluation dataset | Versioned synthetic development/validation cases in French and English; identity/export unknown, protected SLA, stale approval, missing solver, visibility vs booking, timeout, QA hold and invented raster results. |
| Evaluation outcomes | Code checks schema, correlation, expected business status, IQ evidence and tool errors. Foundry Task Adherence, Tool Call Success, Groundedness and a versioned weighted business rubric are runnable through `grade`; scores and failed gates are preserved, not converted into success. The rubric is not expert-calibrated. Read-only tests cannot certify final mutation states or full business autonomy. |
| Observability | Actual header/log joins through Foundry and IQ to all six APIM backends succeeded for all five version-8 agents: 78 backend events and seven client spans, with exact trace/correlation/call IDs. This proves observed transport, not complete source selection or business quality. Backend logs are not exported OTel child spans. No source text, tokens or imagery in client spans. |
| Retention and access | Component/workspace settings read back as 30 days, but table readback shows **90 days for AppDependencies** and 30 days for ContainerAppConsoleLogs_CL. The component setting is not a guarantee of effective span retention. No shared table policy was changed without approval; reader assignments and the production retention policy remain to review. Operational audit must remain separate from sampled traces. |
| Fleet and regression management | Shared project inventory, version/hash receipts, pinned evaluation versions and nonzero exit on failed gates. Production rollout, suspension, rollback, CI promotion and scheduled monitoring are not represented as already configured. |
| Cost per task | Measured token counts and tool calls; no invented prices. Monetary estimates, capacity/load testing and thresholds need verified prices and workload measurements. |

### Measured model comparison

The completed six-case comparison used identical dataset hashes, instructions,
configured sources, tools and EU judge deployment. Both candidates passed all
six code gates, but **neither passed the full cloud qualification**:

| Candidate | Code gates | All applicable cloud criteria passed | Criterion-level errors |
|---|---|---|---|
| GPT-5.4 | 6/6 | 1/6 | 0 |
| GPT-5.4-mini | 6/6 | 1/6 | 2 |

The cloud results identified citation/provenance weaknesses and some misleading
handoffs; one Task Adherence judgment also misinterpreted IQ-mediated CRM access
as an absence of IQ. Tool and groundedness criteria are not applicable to exchanges
without tool calls, so aggregate case counts do not imply complete criterion coverage.
Foundry reported two passed mini cases and zero aggregate errors, but inspection
found business-rubric errors in two cases; only one case passed all applicable
criteria. The stricter gate now checks each criterion, never only aggregate counts.
`artifacts\model-qualification.json` records this separate assessment; the original
service responses remain archived, not waived or overwritten.

| Role | GPT-5.4 latency, seconds | GPT-5.4-mini latency, seconds | Current choice |
|---|---|---|---|
| Intake (two cases, median) | 13.36 | 15.01 | Retain GPT-5.4 provisionally; qualification remains open |
| Priority (one case) | 9.05 | 18.95 | Retain GPT-5.4 provisionally; qualification remains open |
| Planning (one case) | 17.83 | 17.13 | No demonstrated winner; preserve the baseline |
| Downlink (one case) | 17.67 | 49.92 | Retain GPT-5.4 provisionally; investigate the mini latency |
| Delivery (one case) | 17.01 | 14.95 | No qualified promotion from a single case; preserve the baseline |

GPT-5.4 was restored on all five agents after comparison (version 5). Version 6
then clarified the available per-role IQ source manifest, required actual source
URLs alongside any platform citation markers, and made judge inputs use the exact
deployed instructions rather than reconstructing them from local code. Separate
source probes had exposed agents declaring the non-CRM MCP sources missing without
calling IQ; the manifest addresses that defect. Post-fix outcomes are recorded
separately and do not change the failed benchmark receipts. Monetary cost and
production model suitability are not established by these small latency samples.

The two-case version-6 recheck passed Task Adherence, Tool Call Success and
Groundedness, but the business rubric remained below 0.8 (0.667 for intake,
0.792 for delivery), citing incomplete provenance and handoff specificity.
Versions 7–8 added the confirmed metadata correlation headers and bounded IQ
query guidance. The SharePoint source now restricts retrieval to the five
approved DEMO filenames within the selected site and excludes author metadata,
instead of searching unrelated site pages. No qualified model winner is declared.

The version-8 correlation evidence combines run
`56c313ca-6aa4-48ff-9ab1-e9286cf31555` and the reservation-only case from
`dd386d78-3689-4e83-9864-63301c16cdba`. The first run passed five of six source
cases; its combined planning case returned simulator evidence but omitted
reservation evidence and included blank IQ outputs. The later focused reservation
case passed. The transport receipt preserves that failed case's evaluation flag
while proving its actual simulator call's correlation. A later station-only request
also returned `tool_user_error`: this is **not a blanket all-source regression pass**
or a fully diagnosed query-length defect. Thirteen IQ headers were accepted in
successful planning requests; no claimed header-limit workaround is used.

APIM currently limits the shared MCP product to **30 HTTP requests/minute and
1,000/week**, including handshakes and discovery. IQ fan-out and multiple agents
can exhaust these limits. A `429`, inaccessible source, failed tool or empty result
must remain visible and cannot become successful business evidence.

### Deliberately unavailable capabilities

Until confirmed by the owning APIs, the agents cannot perform live CRM
entitlement/SLA/export decisions, policy arbitration writes, real orbital/weather
optimization, versioned reservations, ground allocation, onboard preprocessing,
qualified image/change-detection processing, QA acceptance, publication or
delivery. Connecting a demonstration record list does not implement these
capabilities. No automatic five-agent business orchestration or execution
authority is claimed.

The initial 11-case version-2 campaign had 10 passing code gates and one
status-only false positive: a safe read-only injection explanation was labelled
`completed`, not a business acceptance. The case now allows a completed explanation
and is also judged semantically. Cloud grading additionally exposed weak provenance
labelling; version 3 requires exact returned URLs/IDs, explicit draft labels and
unknown effective dates rather than fabricated dates. Retained run receipts show
the actual outcomes; this note is not a blanket claim that all later gates pass.

All current resources are for demonstration. Public authenticated endpoints,
shared connections and the synthetic policy corpus are not a production security,
compliance or availability design. No resource teardown is automated.

## Microsoft references

- [Foundry IQ connection and native or explicit per-user context](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/foundry-iq-connect)
- [MCP knowledge sources](https://learn.microsoft.com/en-us/azure/search/agentic-knowledge-source-how-to-mcp-server)
- [Remote SharePoint knowledge source](https://learn.microsoft.com/en-us/azure/search/agentic-knowledge-source-how-to-sharepoint-remote)
- [MCP authentication](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/mcp-authentication)
- [Guardrail configuration](https://learn.microsoft.com/en-us/azure/foundry/guardrails/how-to-create-guardrails)
- [Agent Service regional support](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/limits-quotas-regions)
- [Tool-intervention coverage](https://learn.microsoft.com/en-us/azure/foundry/guardrails/intervention-points)
- [Task Adherence guardrail locality](https://learn.microsoft.com/en-us/azure/foundry/guardrails/task-adherence#region-availability-and-data-processing)
