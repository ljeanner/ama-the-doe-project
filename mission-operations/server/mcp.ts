import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { Store } from './store.js';
import { catalog, customerPortal, getSystem, snapshot } from './service.js';
import { attica, evaluateOperations, intakeValidation, journey, systemIds } from './operations.js';

export function createMcpServer(store = new Store()) {
  const server = new McpServer({ name: 'mission-operations-sandbox', version: '0.2.0' });
  const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const result = (data: object) => {
    const payload = { simulated: true, fabricConnected: false, ...data };
    return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }], structuredContent: payload };
  };
  server.registerTool('get_mission_snapshot', { description: 'Read canonical current-state Attica workflow across eight applications. Synthetic data, no live telemetry, real commands or Fabric.', inputSchema: {}, annotations }, async () => result(snapshot(store)));
  server.registerTool('list_satellites', { description: 'Read 30 synthetic spacecraft propagated analytically at the incident clock. These are illustrative reference orbits, not live or flight-grade ephemerides.', inputSchema: { sensor: z.enum(['radar', 'optical']).optional() }, annotations }, async ({ sensor }) => {
    const data = snapshot(store);
    return result({ revision: data.state.revision, satellites: data.reference.satellites.filter(item => !sensor || item.sensor === (sensor === 'radar' ? 'SAR' : 'OPTICAL')) });
  });
  server.registerTool('get_tasking_request', { description: 'Read AR-1842, the optical fire-impact mapping contract and current manual phase. Not thermal detection; compliance is operator-reviewed seeded context.', inputSchema: {}, annotations }, async () => {
    const data = snapshot(store);
    return result({ revision: data.state.revision, request: data.state.request, phase: data.state.phase, aoi: data.reference.aoi, validation: intakeValidation(data.state) });
  });
  server.registerTool('list_ground_contacts', { description: 'Read synthetic windows, reservations, displaced agriculture booking and station incidents.', inputSchema: { satelliteId: z.string().max(40).optional() }, annotations }, async ({ satelliteId }) => {
    const data = snapshot(store);
    return result({ revision: data.state.revision, stations: data.reference.stations, contacts: data.reference.passes.filter(pass => !satelliteId || pass.satelliteId === satelliteId), booking: data.business.booking, outages: data.state.outages, movedAgricultureBooking: data.state.movedAgricultureBooking });
  });
  server.registerTool('get_weather_and_processing', { description: 'Read per-window forecast validity, optical pipeline, canonical job queue and pre-event reference. Measurements are seeded, not generated science.', inputSchema: {}, annotations }, async () => {
    const data = snapshot(store);
    return result({ revision: data.state.revision, weather: data.evaluation.map(option => ({ opportunityId: option.id, cloudPct: option.cloudPct, issuedAt: option.weatherIssuedAt, validUntil: option.weatherValidUntil })), processing: data.systems.production, reference: data.reference.emergency.baseline, optimisticAssumptions: catalog.optimisticEstimate });
  });
  server.registerTool('evaluate_mission_options', {
    description: 'Read-only optical acquisition/contact/capacity calculation. Optional deadline or Norway outage is a what-if, not an actual replan. Optimistic delivery assumes available compute/quality and must not be confused with the delayed manual journey.',
    inputSchema: { deadline: z.string().datetime().optional(), stationOutage: z.boolean().optional() }, annotations,
  }, async overrides => {
    const state = store.read();
    return result({ revision: state.revision, whatIf: Object.keys(overrides).length > 0, evaluation: evaluateOperations(state, overrides), assumptions: catalog.optimisticEstimate });
  });
  server.registerTool('get_mission_audit', { description: 'Read persistent synthetic operational events, human approvals and precise UTC work intervals.', inputSchema: {}, annotations }, async () => {
    const state = store.read();
    return result({ revision: state.revision, phase: state.phase, planVersion: state.planVersion, audit: state.audit });
  });
  server.registerTool('get_emergency_context', { description: 'Read seeded Attica wildfire alert, schematic perimeter, conditions and optical reference. Not emergency advice, a live fire model or detected thermal observations.', inputSchema: {}, annotations }, async () => {
    const data = snapshot(store);
    return result({ revision: data.state.revision, clock: data.state.clock, emergency: data.reference.emergency, aoi: data.reference.aoi });
  });
  server.registerTool('list_scenarios', { description: 'Read the shared July 14 film/explorer/manual optical incident. November reference fixtures remain isolated.', inputSchema: {}, annotations }, async () => result({ active: store.read().scenarioId, scenarios: [{ id: attica.id, name: attica.title, date: attica.start.slice(0, 10), requestId: attica.requestId }] }));
  server.registerTool('get_data_consistency', { description: 'Read lineage, sensor, units, timing, booking capacity and versioned-approval checks. These are local data invariants, not flight certification.', inputSchema: {}, annotations }, async () => {
    const data = snapshot(store);
    return result({ revision: data.state.revision, consistency: data.consistency });
  });
  server.registerTool('get_business_system', { description: 'Read one of eight canonical workspace projections. Portal projection excludes internal conflicts, command data, other customers and defence records. Internal systems are trusted local operator interfaces.', inputSchema: { system: z.enum(systemIds) }, annotations }, async ({ system }) => result({ system, ...getSystem(store, system) }));
  server.registerTool('get_customer_portal', { description: 'Read only Greek Civil Protection customer-safe orders, messages and published products. No defence, planning conflicts or commanding data.', inputSchema: {}, annotations }, async () => result(customerPortal(store.read())));
  server.registerTool('get_request_journey', { description: 'Read actual disjoint work/wait intervals derived from audit timestamps, plus actual SLA status. No invented 24h average or guaranteed future savings.', inputSchema: {}, annotations }, async () => {
    const data = snapshot(store);
    return result({ revision: data.state.revision, requestId: data.state.request.id, journey: journey(data.state), sla: data.sla });
  });
  for (const [name, uri, description, read] of [
    ['mission-snapshot', 'mission://scenario/snapshot', 'Canonical eight-workspace state.', () => snapshot(store)],
    ['mission-catalog', 'mission://scenario/catalog', 'Units, assumptions, limits and proposed Fabric destinations.', () => catalog],
    ['mission-systems', 'mission://scenario/systems', 'Eight projections sharing a revision; portal is separately scoped.', () => ({ simulated: true, fabricConnected: false, systems: snapshot(store).systems })],
    ['mission-business-systems', 'mission://scenario/business-systems', 'Canonical requests, plans, booking, acquisition, raw data, jobs, quality, products and delivery.', () => ({ ...snapshot(store).business, fabricConnected: false })],
  ] as const) {
    server.registerResource(name, uri, { description, mimeType: 'application/json' }, async url => ({ contents: [{ uri: url.href, mimeType: 'application/json', text: JSON.stringify(read(), null, 2) }] }));
  }
  return server;
}
