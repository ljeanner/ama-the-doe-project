# Mission operations workspaces

Four core English-language applications, with customer and intake entry points, represent
**current, manual Earth-observation operations**.
The experience is based on the supplied operational blueprint and public software-category research;
it does not reproduce a vendor interface or assert a customer's actual stack. Agents can be invoked
manually for read-only analysis; they do not carry out the operational workflow. The explorer, film, corporate network and operational workspaces now share
the Attica incident and station references. Existing video exports and Azure deployments are not replaced.

## Simplified default experience

The four core applications are **OrbitPlanner**, **GroundLink**, **GeoFactory** and **MissionControl**.
**Customer Tasking Portal** and **Tasking Desk** are the customer/intake entry points. Catalogue,
publication and delivery are views inside GeoFactory; Operations overview is transverse, not a fifth
core application. `server/applications.ts` owns this shared navigation and scope registry.

The default operator screens show one current decision, its essential
facts and the next responsible workspace. **Technical details & advanced controls** opens the earlier
detailed workspace instead; source tabs, incidents, full queues and lineage remain available there.
Customer image thresholds and clock explanations are collapsed by default.

- **TD:** one consolidated human attestation of the displayed intake evidence, then acceptance.
- **MP:** manually compare chronological windows, select a satellite and ground contact, review the
  consolidated source summary, simulate without mutation, then explicitly reserve the acquisition plan.
  Simulation is not reservation; reservation is not command authorization. No agent ranking or automatic selection.
  A late option still requires separate acknowledgement of the unchanged customer deadline.
- **GN:** simulate the direct downlink, attach existing operator capacity from the prior-day partner reservation list, then record reception.
  Two seeded Svalbard reservations support the reference story. Their prior-day confirmations are a
  demonstration assumption, not live partner API responses, not a confirmed KSAT relationship, and not
  proof that an emergency request can book new capacity minutes before a pass. No urgent booking
  negotiation is implemented. First-come allocation is the supplied baseline policy, not value optimization.
- **MissionControl:** one explicit human authorization records deterministic validation, command approval and release.
  It requires the exact plan version and attached contact. Upload and acquisition confirmations are
  separate operator-triggered source-event controls in MissionControl.
- **GeoFactory / processing:** one action records queue creation, emergency priority and processing, without preempting reserved
  work. The analyst still separately accepts or rejects measured image quality.
- **GeoFactory / delivery:** publish and deliver in one action after quality approval; both underlying events remain distinct.

### Data sources and locality

Each operator application exposes a collapsed **Data objects, sources & access boundaries** panel:
business objects, responsible agents, hosting target, source exchanges and proposed relationships.
CRM owns customer/contract/entitlement/SLA records; SharePoint owns internal guidelines and procedures.
The operational applications do not connect to either system. The separately invoked Foundry agents
can consult their configured synthetic CRM and delegated procedure sources. Flight-safety validation is
deterministic, not a SharePoint document lookup.

OrbitPlanner and GroundLink target on-prem/private cloud; GeoFactory keeps restricted imagery and
workers in the permitted on-prem/private environment. MissionControl targets an isolated operational
environment. These are architecture targets, not deployed infrastructure or real access-control
enforcement: the application switcher is not authentication. No VM, image store, raster engine, CRM,
or SharePoint integration is configured in the operational applications. Customer catalogue access serves authorized metadata
manifests, not pixels, thumbnails or image analysis; no image content is sent to Azure.

`server/integration-model.ts` projects versioned acquisition plans/reservations, transfer sessions and
`DataTransferManifest` links, dataset/job/product/quality lineage, command revisions, human approvals
and actual recorded acknowledgements. `IMAGE_QUALITY_FAILED` derives from a recorded unacceptable
quality hold and remains visible to OrbitPlanner through replanning; no event bus is connected.
Elapsed clock time alone never creates execution evidence. Storage references remain null.

Array-based links avoid encoding one-to-one assumptions as target contracts. The executable reference
journey still has one acquisition per plan and one direct transfer per observation; general multi-acquisition
plans, split/combined transfers and laser relays are not implemented. Target API disclosures are **design
contracts, not implemented endpoints**. MCP remains read-only. General administrative CRUD, cancellation,
retention management and live command execution are outside this demo. No sixth agent is introduced.

The shortcut endpoints run the existing guarded transitions and persist the result atomically. A failure
does not leave a half-prepared plan, partial authorization, processing job or publication behind. All source
events, durations, version guards, safety gates and failed-image history remain in the audit. Consolidated
reviews/approvals intentionally compress operator interactions for the presentation; they do not represent
autonomous agents or assert actual role-separation procedures. The end-to-end default journey requires no
test-bench detour. The detailed walkthrough below remains available in the advanced workspace.

## Parallel reference workload

The shared operational dataset contains **25 requests across eight fictional customer accounts**:
the pilotable Attica request plus 24 read-only reference requests. At the 14 July 14:00 UTC reference
instant, the other requests include five awaiting intake, three awaiting planning, six scheduled
acquisitions, one received image, four queued/running jobs, one quality hold, one approved product
awaiting publication and two completed deliveries. Their submitted dates precede acquisitions;
unassigned intake records have no invented satellite, raw dataset, job or product identifiers.

The compact **Parallel requests** panel is open in TD and collapsed in other operator workspaces.
It shows at most eight rows, supports customer/area/satellite search and stage filtering, and opens
the same request context across applications. MissionControl exposes committed activities, GroundLink exposes per-antenna
allocations and prior-day reservation references, GeoFactory shows explicit finite processing slots and
keeps quality-held products separate from approved or delivered products. The customer portal sees
only Greek Civil Protection requests and published products.

These are reference workflow snapshots, not 24 extra executable missions. Only jobs already queued
advance from their recorded processing slots as the shared clock advances; no reference request is
automatically accepted, replanned, quality-approved or published. All ground-contact reservations are
seeded assumptions, with Svalbard represented as a partner network. Per-antenna windows and recorded
processing jobs are checked for overlaps, including the two Attica processing slots. Non-Attica contact
geometry is illustrative, not certified. The protected OPT-01 commitment and reserved processing work
create visible operational contention without altering Attica's acquisition windows or 24-hour story.

| Route | Workspace | Responsibility |
|---|---|---|
| `#portal` | Customer Tasking Portal | Customer-scoped request submission, progress, clarification and published products |
| `#tasking` | Tasking Desk | Intake and priority register, CRM/SharePoint reference evidence, acceptance, rejection and amendments |
| `#planner` | OrbitPlanner | Observation opportunities, read-only simulation, acquisition plans and explicit reservations |
| `#control` | MissionControl | Engineering checks, human authorization, command revisions and recorded execution evidence |
| `#ground` | GroundLink | Downlink simulation, prior-day reservations, transfer sessions, manifests and reception |
| `#production` | GeoFactory | Raw-data lineage, processing, quality and reacquisition feedback |
| `#production?view=catalogue` | GeoFactory / catalogue | Image product metadata, not a connected imagery viewer |
| `#production?view=delivery` | GeoFactory / delivery | Quality-gated publication, delivery acknowledgement and manifests |
| `#delivery` | Legacy delivery link | Opens the GeoFactory delivery view, preserving request context |
| `#occ` | Operations overview | Transverse request journey, exact work/wait accounting, SLA exposure and audit |

`#home` opens the application directory. `#workbench` contains source-event controls and MCP details,
outside the business workspaces. Context follows navigation using `?request=AR-1842`. Background
orders also link across applications; they are read-only reference records.
OrbitPlanner uses an original map/search/result/detail composition inspired by the
[Copernicus Browser interaction model](https://documentation.dataspace.copernicus.eu/Applications/Browser.html).
No vendor branding, interface assets or implementation is copied. Copernicus Browser itself is an
imagery discovery/visualization surface, not the operator's spacecraft command console.
ESA and Copernicus are ecosystem references in the brief, not proof of installed applications or live integrations.
The geographic map uses OpenStreetMap tiles with attribution; it supports pan, zoom, fitting the fixed
customer AOI and an optional reported-event overlay. Tile failures are explicit; AOI coordinates remain
available. It is a basemap, not an acquired image or a scientific product.
Search dates and instrument filters expose chronological raw access windows without a best-option
ranking, automatic contact selection or global eligible/blocked assessment. Source-specific
deterministic technical prohibitions still prevent invalid assignments.
The optional detailed timeline separates observation windows by UTC day with independently fitted
minute-scale timelines, separate acquisition/ground-visibility lanes and exact times. The overnight
gap is explicitly omitted; its assessment column contains only recorded human dispositions.
Ground visibility is not a reservation; assignment and mission approval remain separate actions.
Click a spacecraft in OrbitPlanner (search result, schedule or constellation status) to open the
interactive globe. Clicking an acquisition previews its exact UTC time. This reuses the explorer's
renderer and orbit propagator, but not its independent generic daily plan: activities, assignments,
history and bookings come from the current operational snapshot. Preview playback is read-only and
explicitly separate from the operational clock. The globe supports spacecraft selection, target focus,
tracking, rotation and zoom, including the next-day OPT-04 observation.
Two countdowns track the selected acquisition window and its next registered ground-visibility window
at the displayed UTC time. Target ground separation and station slant range are computed from the same
analytic satellite position, not used as substitutes for scheduled arrival times. Window-open and
window-passed states are explicit, as are below-mask station visibility and unbooked contacts.
The approach shortcut starts two minutes before acquisition; preview playback updates both clocks
without changing the persisted mission. The request's long title is not superimposed on the globe.
The selected spacecraft ID stays visible in the viewport and beside its 3D model when in view.
Acquisition, contact, focus and follow controls name that same spacecraft explicitly:
changing preview time moves it along its orbit rather than selecting another satellite.

Only the two shared incident orbits have attached target geometry; other reference activities retain
their register times and areas without invented acquisition beams. Transmission links require an
actual booking, its exact transfer interval and geometric station visibility. Missing activity geometry
and spacecraft with no recorded tasks are stated explicitly; this is not a complete flight schedule.
Globe textures are served locally under `/globe-assets/textures` from the explorer's `public\textures`.
Keep that sibling asset directory with this folder-backed deployment; no external preview server is needed.
Operational screens have no fictional/mock/simulation suffixes. Technical metadata, the test bench
and this documentation explicitly describe the boundaries.

## Run locally

Node.js 22+ and the existing dependencies are required:

```powershell
npm run dev
```

- UI: <http://127.0.0.1:5195/#portal>
- REST and MCP: <http://127.0.0.1:5196>
- Streamable HTTP MCP: <http://127.0.0.1:5196/mcp>
- stdio MCP: `npm run mcp --silent`

`npm run build` builds the application; `npm start` serves that build on port 5196.
The combined dev script does not watch backend files; restart it after server changes.

### Fabric control and agent calls

The local server queues synthetic request snapshots and scenario audit events to the existing
Meridian Control Eventstream. It uses the signed-in Azure CLI user's Fabric access; sign in to the
appropriate tenant before starting. Set `MERIDIAN_FABRIC_ENABLED=false` to disable delivery and
agent invocation. The durable local outbox is `.runtime\fabric-outbox.json`; delivery is retried
and may duplicate an event, so consumers must deduplicate by `eventId`. **Demo settings** shows
the queue and Eventstream acceptance, not proof of Lakehouse visibility. Fabric ingestion can be delayed.

On **Operations overview**, choose a request and explicitly run a Foundry agent. The bridge in
`..\meridian-foundry` uses the demonstrator's Azure CLI user identity and existing read-only sources;
it does not receive the complete local request state, perform operations or approve a human review.
The start and bounded, possibly truncated result or failure are queued for Fabric. A model's
`human_review` status is not a recorded human decision. An interrupted or timed-out call may have
an unknown outcome and is never automatically retried. Playground calls are not captured.

## Attica current-state journey

The separate **Scenario clock** toolbar is available in all workspaces. **Reset scenario · T+0**
requires confirmation, clears the current operational journey and opens the customer request at
14 July 2026 14:00 UTC (16:00 Rome), at 1×, waiting for submission. It does not reset until explicitly confirmed.
The counter stays at zero before submission, including during draft preparation. Sending the request
atomically records its receipt time and starts the shared clock at the selected speed. The elapsed counter
is measured from that actual receipt, not from application opening or the scenario reset.
Resume/pause and 1×, 10×, 30×, 60×, 300× and 600× controls share a server-owned persisted
wall-time anchor. Refreshes and multiple browsers read the same clock; reads do not write state,
create events or increment revisions. Running playback continues across a server restart and stops
progressing at the 48-hour scenario horizon. Morning reference state is migrated once by shifting scenario
events six hours, preserving its exact original bytes in a `.before-afternoon-rN.json` backup and retaining
decisions and lineage. Wall-time anchors are not shifted. Explicit pauses are preserved; a submitted
legacy request without clock controls starts when migrated. Unsupported or inconsistent state is rejected.
Earlier rendered video exports remain unchanged; the shared source scenario and explorer use afternoon times.
Controls use revision guards and zero-duration audit events; speed changes do not invalidate approvals.
The UI polls once per second. Satellite positions, operational globe mode, window expiry and SLA
exposure follow the same UTC time. Read-only globe previews remain explicitly separate.

**Pause during detailed manual reviews.** Existing work and source-event controls also advance time
by their recorded duration or to their canonical scheduled window. Running playback adds waiting
between these actions; it does not automatically execute or approve commands, acquire imagery or
deliver products. Missed upload/acquisition/reception/processing reference starts produce explicit
errors instead of inventing catch-up events or moving the clock backwards. Reset is the way to replay
a missed reference sequence, not a recovery action for a real satellite.

Customer request milestones show recorded dates, seconds and UTC, with **Pending** for unperformed
steps. Intake acceptance is explicitly separate from acquisition-plan approval. Failed first-observation
milestones remain visible after replacement planning; only recorded customer-safe milestones are exposed,
not internal command, pass, processing-job identifiers or the full audit. Missing historical approval
times in background customer records are explicitly marked **Not recorded**, not estimated.

The shared incident begins on **14 July 2026 at 14:00 UTC (16:00 Rome)**, with request **AR-1842**
and the original **18:00 UTC** deadline. `..\scenarios\attica.ts` is the common source
for incident identity, AOI, optical acquisitions, analytic Svalbard contacts, product suitability
and next-day delivery. Shared `constellation.json` and `stations.json` define the fleet and network.
The earlier November reference fixtures remain isolated.

The agreed product is an **optical fire-impact map**, not thermal/flame detection and not SAR
focusing. It uses a July 10 optical baseline. Minimum AOI coverage is 95%; maximum cloud
cover is 20%. Quality evidence and engineering clearance are seeded inputs, not computed science.

The first planned optical satellite is **OPT-02**. OPT-01 remains protected, OPT-03
is rejected on forecast cloud cover, and SAR-01 is not a contractual optical substitute.
**OPT-04** provides the replacement on 15 July. The shared fleet has 30 satellites:
15 optical and 15 SAR; operational status inputs remain 27 nominal, 2 degraded and 1 maintenance.
The two incident spacecraft use the same analytic reference orbits as the film and explorer.

1. **Customer Tasking:** review/save the prefilled AR-1842 request, then submit it.
2. **Tasking Desk:** review the five separate intake checks; accept the request for planning only.
   Alternatively, request information with a reason, let the customer resubmit, or reject it.
3. **OrbitPlanner:** open the planning worksheet and inspect an access result. Review its orbit/instrument,
   weather, commitments, ground contacts and processing/SLA sources separately. Explicitly choose
   GP-99182 for study, write a rationale and record a retained assessment of OPT-02 / OPP-7712.
   Only then assign the opportunity and approve MP-20260714-042. An escalation does not cancel another order.
4. **MissionControl:** validate CP-20260714-021 and record separate human approval.
5. **GroundLink:** allocate **GP-99182 at Svalbard**, not Tromsø. Nine decimal GB at 400 Mbps
   require exactly three minutes inside the calculated visibility window.
6. **MissionControl:** explicitly authorize release of the reviewed version. A booking and
   current mission/command approvals are mandatory.
7. **Test bench:** acknowledge the distinct Fucino TT&C upload (14:09–14:09:30), then the
   first optical acquisition (14:12–14:12:38) and Svalbard reception (14:18:42–14:21:42).
8. **GeoFactory:** create JOB-8821 from RAW-66291. Six optical stages run 14:38–14:51.
9. **GeoFactory:** inspect measured image evidence: 82% scene cloud and insufficient usable
   target coverage. The 12% forecast was not a measurement or a guarantee. Mark the product unsuitable
   at 14:55 and request a new observation. It cannot be approved, published or delivered.
10. **OrbitPlanner / MissionControl / GroundLink:** retain the first acquisition, raw dataset,
    product and approvals in history; prepare a new version for OPT-04 / OPP-7714 and GP-99186.
    Repeat the five source checks and record a new assessment, acknowledging that the original
    deadline cannot be met. Then repeat mission approval, command checks, human approval, ground booking and release.
11. **Test bench:** acknowledge the replacement upload (15 July 12:47–12:47:30),
    acquisition (12:50–12:50:38), Svalbard reception (12:56:42–12:59:42) and processing completion.
    JOB-8822 / RAW-66292 run the same optical chain at 13:19:40–13:32:40.
12. **GeoFactory:** separately approve replacement EO-2026-88292 at 13:36:40.
    A recoverable quality hold still requires an analyst approval; a failed image cannot be approved.
13. **GeoFactory / delivery:** publish at 13:57 and deliver DEL-44183 at **15 July 14:00 UTC**.
    The customer receives only the approved replacement. No raster or scientific analysis is generated.
14. **Operations overview:** inspect the **24-hour** journey, both acquisitions and the **20-hour SLA breach**.

Work and waiting are derived from disjoint audit intervals across both attempts. The original deadline
is never silently extended. Replanning does not replay or erase the first acquisition.

### Intake validation

The five checks distinguish request qualification from feasibility, command safety and image quality:

| Check | Review source / decision |
|---|---|
| Completeness | Customer request, AOI, product, UTC deadline, coverage, resolution and cloud requirements |
| Entitlement | Customer register and emergency optical service contract |
| Permitted use / export | Declared purpose, authorized recipients and operator compliance case |
| Distribution rights | Civil-protection licence and authorized redistribution |
| Service tier / SLA | Requested priority and deadline; not an assurance that a satellite can meet it |

All five manual confirmations are required by both UI and API. Acceptance records operator, timestamp
and request version. Request amendments clear intake as well as mission approvals. Missing information
can be requested with a reason; unauthorized requests can be rejected. The evidence records are seeded
context, not actual screening against export-control systems or a legal certification.

### Manual planning assessment

Five source confirmations, a human retain/exclude decision and a rationale are required before
recording an assessment. The record includes the studied contact, request and plan versions, role,
timestamp and explicit acknowledgement for a retained late option. It survives refresh and is projected
consistently through REST and the read-only MCP planner view. Recording it does not assign a satellite,
reserve a station, approve commands or advance the scenario clock.
The worksheet opens once per planning cycle rather than repeatedly burning the same preparation window.
Request amendments, station changes, booking reallocation and replacement planning invalidate current
assessments by version without erasing their history. Legacy v3 files load with an empty assessment
array; previous actions are not rewritten and no retrospective human reviews are invented.
New assignments require a retained assessment for the current request and plan. Technical constraints
remain server-enforced even when an operator chooses to retain a window.
GroundLink also allows pre-assignment contact inspection; only the assigned spacecraft can be booked.
Tasking Desk exposes contract tiers and existing commitments. Every internal workspace includes the
responsible human role and handoff; these are not agent-generated tasks.

### Estimates are not actual delivery

The retained source-level capacity-only API estimate is contact completion + 10 minute handoff +
13 minute processing + 5 minute delivery. It is not a global recommendation in the planning UI.
The manual worksheet calculation uses the operator's chosen contact and the later of data-handoff
completion and the registered processing-lane availability, plus 13 minute processing and 5 minute
delivery. It remains conditional on image suitability and quality review, not an autonomous route selection.
The initial
OCC forecast is conditional on successful quality review; failed measured suitability changes it to
the replacement path. Forecast data is distinct from measured product evidence and actual delivery.

AgriCo's commercial Spain booking remains a separate protected reference order. Moving it requires
a reason and preserves the order; it does not invent a Spain contact for the Attica spacecraft.
A Svalbard outage therefore exposes no compatible reference chain, rather than a fabricated substitute.
The 24-hour outcome is this incident's chronology, not a measured fleet-wide average or a promised AI gain.

## Shared state, consistency and visibility

`..\scenarios\` owns shared incident, fleet and station references. `server/operations.ts`
owns schemas, constraints, manual transitions and invariants.
`server/service.ts` retains eight internal system projections for persisted audit/MCP compatibility;
they are not eight separate core applications. `src/workspaces/` contains modular
application screens. `server/store.ts` reuses strict validation, optimistic revisions and atomic
file replacement. HTTP and stdio read the same `.runtime/operations-state.json`, resolved relative
to the server code; `MISSION_STATE_FILE` isolates a different instance. Only one HTTP writer per
file is supported.

On first v3 load, the previous July 18 `.runtime/operations-state.json` is preserved byte-for-byte
as `operations-state.json.before-unification-r<revision>.json`, and a new July 14 journey starts with
a higher revision. A warning records that migration. Corrupt or unknown state is not silently reset.
The previous `.runtime/state.json` is also preserved. The November
planner/fixtures and reference regressions remain isolated in `seed.ts`, `planner.ts`, `consistency.ts`,
`business.ts`, `reference-store.ts` and `reference-service.ts`; they are not published by the current UI/MCP.

Mutations bind to the current revision; stale actions return 409. Bookings and mission/command
approvals bind to the exact plan version. Constraint changes and station incidents invalidate them.
Once released, an activity is locked against ad hoc request/outage changes. The explicit quality-failure
replan retains the complete first attempt and starts a second version with fresh approvals. Broader
operational recovery is outside this local scenario. No execution can precede command approval, human release or the
distinct TT&C acknowledgement. Unknown or corrupt state fails explicitly.
Each optical attempt has its own explicit pre-acquisition Fucino TT&C upload window. Replanning
checks whether remaining approvals can finish before it; a future acquisition is not automatically
executable. First-attempt timing can be lost during clarification or other operational decisions.
Atomic replacement retries bounded transient Windows/OneDrive file locks; persistent errors
are reported and preserve the last committed revision.

Publication checks keys, customer/AOI, optical compatibility, forecast validity, resource limits,
decimal GB/Mbps capacity, versioned approvals, exact acquisition/reception windows, TT&C chronology,
pipeline lineage, background references and disjoint latency accounting.

The customer screen fetches **only `/api/customer`**, not the internal snapshot. It receives
Greek Civil Protection orders, customer-visible status/messages and published products. Its manifest
endpoint also enforces that scope. Defence activity, other customers, commanding and internal
processing references are absent from this projection.
**The application switcher is a presentation role switch, not authentication.** Internal APIs and
MCP remain trusted local operator interfaces; this is not multi-tenant security.

## REST and MCP

Internal REST: `GET /api/snapshot`, `/api/catalog`, `/api/consistency`, `/api/systems`, `/api/business`;
`POST /api/evaluate` (read-only what-if) and `/api/action` (version-guarded manual actions).

Customer REST: `GET /api/customer`, `POST /api/customer/action` (only draft/clarification edits,
submission and resubmission), `GET /api/customer/products/:id/manifest`.
Internal manifests use `/api/products/:id/manifest`. Unpublished or unauthorized customer products
return 404.

The official MCP SDK exposes **13 read-only tools** over Streamable HTTP and stdio:

| Tool | Result |
|---|---|
| `get_mission_snapshot` | Complete internal canonical state, references, derived records and eight projections |
| `list_satellites` | Fleet; optional `sensor: "radar" \| "optical"` |
| `get_tasking_request` | AR-1842, constraints, phase, AOI and five intake checks |
| `list_ground_contacts` | Stations, contacts, booking, incidents; optional `satelliteId` |
| `get_weather_and_processing` | Per-window forecasts, queue, optical baseline and estimate assumptions |
| `evaluate_mission_options` | Read-only optional `deadline` ISO UTC / `stationOutage` Norway what-if |
| `get_mission_audit` | Precise work intervals, human roles and plan version |
| `get_emergency_context` | Seeded wildfire alert, perimeter, weather and pre-event reference |
| `list_scenarios` | Shared July 14 Attica optical incident |
| `get_data_consistency` | Publication invariants; not flight certification |
| `get_business_system` | `system: portal \| tasking \| planner \| control \| ground \| production \| delivery \| occ` |
| `get_customer_portal` | Customer-safe projection only |
| `get_request_journey` | Derived work/wait intervals and SLA results |

JSON resources retain their existing URIs:
`mission://scenario/snapshot`, `mission://scenario/catalog`, `mission://scenario/systems`,
`mission://scenario/business-systems`. All are projections of the same operational state/revision.
Technical responses include `simulated: true` and `fabricConnected: false`.

HTTP configuration example (VS Code format; see `mcp.example.json`):

```json
{"servers":{"mission-operations":{"type":"http","url":"http://127.0.0.1:5196/mcp"}}}
```

For stdio use `npm run mcp --silent` from this folder, or an absolute Node/tsx launch configured
for your MCP client. Localhost is not reachable by a remote client. The app does not automatically
install or register a connector. Fabric Lakehouse/Eventhouse mappings are proposed targets only.

## Verification

```powershell
npm test
npm run build
npm run test:ui
```

Browser checks build the app and start `scripts/browser-server.ts` on port 5197 with a disposable
state file. They never reuse or reset the operator's live 5195/5196 instance. The test-only outer
server adapts its own same-origin requests; production origin guards are unchanged.

Domain and SDK HTTP/stdio tests use isolated temporary files. Browser tests reset the live local
scenario and require Playwright Chromium; do not run them during a presentation.

## Before shared hosting

Everything is local and synthetic: analytic reference orbits and windows, engineering clearances,
quality evidence, data reception and commands. The SVG map is geographic context, not satellite
imagery or a generated scientific product. No real compliance screening, flight-grade orbital calculation,
external reservation, spacecraft commanding, science processing or Fabric ingestion is performed.

The server retains loopback-host/origin restrictions and JSON input limits. Do not expose it publicly
as-is. Authentication, role/tenant authorization, TLS, transactional multi-writer storage, audited
real-system integrations and operational recovery require separate implementation. No Azure
deployment is performed here.

## Azure demo API mirror (optional)

If `.env.local` (git-ignored) defines `MERIDIAN_APIM_KEY`, `server/demo-api.ts` mirrors selected operator actions to the Azure demo APIs from the server: evaluate -> `/orbitplanner/simulate`, select -> orbitplanner record, book/attach pass -> groundlink record, publish -> geofactory record, release -> missioncontrol record. Calls are sequential, 8 s timeout, one retry after `Retry-After` on 429. Local state stays the source of truth; records are `demo-recorded` and never real reservations, approvals or executions. The journal is shown in Overview > Systems (`GET /api/demo-api`). The key never reaches the browser bundle.
