import { z } from 'zod';

const customerSchema = z.object({
  id: z.string(), name: z.string(), tier: z.string(), country: z.string()
}).strict();
const provenanceSchema = z.object({
  referenceVersion: z.literal(1), publishedAt: z.literal('2026-11-15'),
  sources: z.array(z.object({ path: z.string(), sha256: z.string() }).strict())
}).strict();
const provenance = {
  referenceVersion: 1,
  publishedAt: '2026-11-15',
  sources: [
    { path: 'mission-operations/server/operations.ts', sha256: '9f4380c5b8547d5825da48fb8d4796ccf3815754271cb54667b205671cebed5f' },
    { path: 'scenarios/attica.ts', sha256: 'c7d13a3f9e0f7ed71793e4f8eecbabcac62b495b417fbd514b7a4627bcd982cc' }
  ]
};
const customers = [
  { id: 'CUST-GR-CIVPROT', name: 'Greek Civil Protection', tier: 'Emergency response', country: 'Greece' },
  { id: 'CUST-AGRICO', name: 'AgriCo Europe', tier: 'Standard', country: 'Italy' },
  { id: 'CUST-DEFENCE', name: 'Defence Operations', tier: 'Priority', country: 'Italy' },
  { id: 'CUST-ATLAS', name: 'Atlas Mapping', tier: 'Standard', country: 'France' },
  { id: 'CUST-MARITIME', name: 'Mediterranean Maritime', tier: 'Priority', country: 'Italy' },
  { id: 'CUST-CIVIL-IT', name: 'Italian Civil Protection', tier: 'Emergency response', country: 'Italy' },
  { id: 'CUST-WATER', name: 'Iberian Water Authority', tier: 'Priority', country: 'Spain' },
  { id: 'CUST-ENV', name: 'European Habitat Observatory', tier: 'Standard', country: 'France' }
];
const unverifiedReference = z.object({
  id: z.string(), statement: z.string(), status: z.literal('unverified-reference'),
  version: z.null(), validFrom: z.null(), validUntil: z.null()
}).strict();
const reference = (id, statement) => ({
  id, statement, status: 'unverified-reference', version: null, validFrom: null, validUntil: null
});

export const customerListSchema = z.object({
  simulated: z.literal(true), source: z.literal('synthetic-reference'),
  provenance: provenanceSchema, customers: z.array(customerSchema).max(8)
}).strict();
export const customerContextSchema = z.object({
  simulated: z.literal(true), source: z.literal('synthetic-reference'),
  provenance: provenanceSchema, customerId: z.string(), customer: customerSchema.nullable(),
  contract: unverifiedReference.nullable(), entitlements: z.array(unverifiedReference).max(1),
  distributionRights: unverifiedReference.nullable(),
  sla: z.object({
    reference: unverifiedReference.nullable(),
    request: z.object({
      requestId: z.literal('AR-1842'), product: z.literal('Optical fire-impact map'),
      scenarioAt: z.literal('2026-07-14T14:00:00.000Z'),
      requestedDeadline: z.literal('2026-07-14T18:00:00.000Z')
    }).strict().nullable(),
    deliveryGuaranteed: z.literal(false)
  }).strict(),
  exportScreening: z.object({ status: z.literal('review'), reason: z.string() }).strict(),
  decision: z.literal('review'), reviewReasons: z.array(z.string()).min(1)
}).strict();

export function listDemoCustomers() {
  return { simulated: true, source: 'synthetic-reference', provenance, customers };
}

export function getDemoCustomerContext({ customerId }) {
  const customer = customers.find(item => item.id === customerId) ?? null;
  const attica = customer?.id === 'CUST-GR-CIVPROT';
  return {
    simulated: true, source: 'synthetic-reference', provenance, customerId, customer,
    contract: attica ? reference('CONTRACT-GR-EMERGENCY', 'Scenario reference only; not a validated contract.') : null,
    entitlements: attica ? [reference('CONTRACT-GR-EMERGENCY', 'Emergency optical collection.')] : [],
    distributionRights: attica ? reference('LIC-GR-CIVPROT', 'Civil-protection use in Greece; redistribution only to authorized response agencies.') : null,
    sla: {
      reference: attica ? reference('SLA-GR-EMERGENCY', 'Emergency service reference. Requested deadline is not a contractual guarantee.') : null,
      request: attica ? {
        requestId: 'AR-1842', product: 'Optical fire-impact map',
        scenarioAt: '2026-07-14T14:00:00.000Z', requestedDeadline: '2026-07-14T18:00:00.000Z'
      } : null,
      deliveryGuaranteed: false
    },
    exportScreening: { status: 'review', reason: 'No legal, sanctions or export-control verification is implemented.' },
    decision: 'review',
    reviewReasons: [
      customer ? 'Customer identity is a synthetic reference, not authenticated customer access.' : 'Unknown customer; no entitlement may be inferred.',
      'Contract, entitlement and SLA versions and effective dates are unknown; referenceVersion and publishedAt describe this snapshot only.',
      'Human review is required. No contract acceptance, distribution authorization or delivery feasibility is confirmed.'
    ]
  };
}
