import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import pg from 'pg';
import { createMcpHandler } from './mcp.js';

const domainConfig = {
  orbitplanner: { entity: 'reservation', required: ['requestId', 'satelliteId'] },
  groundlink: { entity: 'transfer', required: ['requestId', 'stationId'] },
  geofactory: { entity: 'product', required: ['requestId', 'manifestId'] },
  missioncontrol: { entity: 'review', required: ['requestId', 'planId'] }
};

const fleet = Object.freeze({ satellites: 30, radar: 15, optical: 15, orbitalPlanes: 5, satellitesPerPlane: 6 });
const stations = Object.freeze([
  { id: 'gs-norway', name: 'Svalbard, Norway', antennas: 2 },
  { id: 'gs-spain', name: 'Southern Europe Station (Maspalomas area)', antennas: 1 },
  { id: 'gs-kenya', name: 'Equatorial Station (Malindi area)', antennas: 1 }
]);
const instanceIdPattern = '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$';
const validInstanceId = value => typeof value === 'string' && new RegExp(instanceIdPattern).test(value);

function illustrativeOpportunities() {
  return {
    simulated: true, fleet,
    opportunities: [{ satelliteId: 'OPT-04', stationId: 'gs-norway', note: 'Illustrative only; not an orbital prediction.' }]
  };
}

async function simulateOpportunity(requestId, simulatorUrl, fetchImpl, headers) {
  if (!simulatorUrl) throw new Error('SIMULATOR_URL is required for simulation');
  const upstream = await fetchImpl(new URL('/opportunities', simulatorUrl), {
    signal: AbortSignal.timeout(5000), ...(headers ? { headers } : {})
  });
  if (!upstream.ok) throw new Error(`Simulator returned HTTP ${upstream.status}`);
  const data = await upstream.json();
  return { simulated: true, requestId: requestId.trim(), reservationCreated: false, opportunities: data.opportunities };
}

export class PostgresStore {
  constructor(options = {}) {
    this.pool = new pg.Pool({ connectionTimeoutMillis: 3000, query_timeout: 3000, statement_timeout: 3000, ...options });
    this.pool.on('error', error => console.error('[postgres] idle connection failed:', error));
  }
  async initialize() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS demo_records (
      id UUID PRIMARY KEY, entity TEXT NOT NULL, payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    await this.pool.query("CREATE INDEX IF NOT EXISTS demo_records_request_id_idx ON demo_records ((payload->>'requestId'))");
    await this.pool.query("CREATE INDEX IF NOT EXISTS demo_records_instance_id_idx ON demo_records ((payload->>'instanceId'))");
  }
  async list(requestId, instanceId) {
    const filters = [];
    const args = [];
    for (const [field, value] of [['requestId', requestId], ['instanceId', instanceId]]) {
      if (value !== undefined) {
        args.push(value);
        filters.push(`payload->>'${field}' = $${args.length}`);
      }
    }
    const result = await this.pool.query(
      `SELECT id, entity, payload, created_at FROM demo_records${filters.length ? ` WHERE ${filters.join(' AND ')}` : ''} ORDER BY created_at, id`,
      args
    );
    return result.rows;
  }
  async deleteRecords(instanceId) {
    if (!validInstanceId(instanceId)) throw new Error('A valid instanceId is required for deleting records');
    const result = await this.pool.query("DELETE FROM demo_records WHERE payload->>'instanceId' = $1", [instanceId]);
    return result.rowCount;
  }
  async initializeFlows() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS missionops_flow (
      instance_id TEXT NOT NULL, request_id TEXT NOT NULL,
      flow JSONB NOT NULL, revision INTEGER NOT NULL CHECK (revision > 0),
      last_mutation_id UUID NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (instance_id, request_id)
    )`);
  }
  async listFlows(instanceId) {
    const result = await this.pool.query(
      'SELECT instance_id, request_id, flow, revision, updated_at FROM missionops_flow WHERE instance_id=$1 ORDER BY request_id',
      [instanceId]
    );
    return result.rows;
  }
  async getFlow(instanceId, requestId) {
    const result = await this.pool.query(
      'SELECT instance_id, request_id, flow, revision, updated_at FROM missionops_flow WHERE instance_id=$1 AND request_id=$2',
      [instanceId, requestId]
    );
    return result.rows[0];
  }
  async putFlow(instanceId, requestId, flow, expectedRevision, mutationId) {
    const args = [instanceId, requestId, expectedRevision, mutationId, JSON.stringify(flow)];
    const columns = 'instance_id, request_id, flow, revision, updated_at';
    const result = await this.pool.query(`
      INSERT INTO missionops_flow (instance_id, request_id, flow, revision, last_mutation_id)
      SELECT $1, $2, $5::jsonb, 1, $4::uuid WHERE $3::int=0
      ON CONFLICT (instance_id, request_id) DO NOTHING
      RETURNING ${columns}`, args);
    if (result.rows[0]) return result.rows[0];
    const updated = await this.pool.query(`
      UPDATE missionops_flow SET flow=$5::jsonb, revision=revision+1, last_mutation_id=$4::uuid, updated_at=clock_timestamp()
      WHERE instance_id=$1 AND request_id=$2 AND revision=$3::int AND last_mutation_id<>$4::uuid
      RETURNING ${columns}`, args);
    if (updated.rows[0]) return updated.rows[0];
    const replay = await this.pool.query(`
      SELECT ${columns} FROM missionops_flow
      WHERE instance_id=$1 AND request_id=$2 AND revision=$3::int+1
        AND last_mutation_id=$4::uuid AND flow=$5::jsonb`, args);
    return replay.rows[0];
  }
  async deleteFlows(instanceId) {
    const result = await this.pool.query('DELETE FROM missionops_flow WHERE instance_id=$1', [instanceId]);
    return result.rowCount;
  }
  async add(entity, payload) {
    const result = await this.pool.query(
      'INSERT INTO demo_records (id, entity, payload) VALUES ($1, $2, $3) RETURNING id, entity, payload, created_at',
      [randomUUID(), entity, payload]
    );
    return result.rows[0];
  }
  async close() {
    await this.pool.end();
  }
}

export class MemoryStore {
  constructor() {
    this.records = [];
    this.flows = new Map();
    this.flowMutations = new Map();
  }
  async initialize() {}
  async list(requestId, instanceId) {
    return this.records.filter(record =>
      (requestId === undefined || record.payload.requestId === requestId)
      && (instanceId === undefined || record.payload.instanceId === instanceId));
  }
  async deleteRecords(instanceId) {
    if (!validInstanceId(instanceId)) throw new Error('A valid instanceId is required for deleting records');
    const before = this.records.length;
    this.records = this.records.filter(record => record.payload.instanceId !== instanceId);
    return before - this.records.length;
  }
  async add(entity, payload) {
    const record = { id: randomUUID(), entity, payload, created_at: new Date().toISOString() };
    this.records.push(record);
    return record;
  }
  async listFlows(instanceId) {
    return [...this.flows.values()].filter(record => record.instance_id === instanceId)
      .sort((a, b) => a.request_id.localeCompare(b.request_id));
  }
  async getFlow(instanceId, requestId) {
    return this.flows.get(JSON.stringify([instanceId, requestId]));
  }
  async putFlow(instanceId, requestId, flow, expectedRevision, mutationId) {
    const key = JSON.stringify([instanceId, requestId]);
    const previous = this.flows.get(key);
    const lastMutation = this.flowMutations.get(key);
    if (previous?.revision === expectedRevision + 1 && lastMutation?.id === mutationId
      && isDeepStrictEqual(previous.flow, flow)) return previous;
    if ((previous?.revision ?? 0) !== expectedRevision || lastMutation?.id === mutationId) return undefined;
    const record = {
      instance_id: instanceId, request_id: requestId, flow: structuredClone(flow),
      revision: expectedRevision + 1, updated_at: new Date().toISOString()
    };
    this.flows.set(key, record);
    this.flowMutations.set(key, { id: mutationId });
    return record;
  }
  async deleteFlows(instanceId) {
    let deleted = 0;
    for (const [key, record] of this.flows) {
      if (record.instance_id === instanceId) {
        this.flows.delete(key);
        this.flowMutations.delete(key);
        deleted++;
      }
    }
    return deleted;
  }
  async close() {}
}

function respond(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function bodyJson(req, maxBytes = 16_384) {
  let content = '';
  for await (const chunk of req) {
    content += chunk;
    if (Buffer.byteLength(content) > maxBytes) {
      const error = new Error(`Request body exceeds ${maxBytes / 1024} KiB`);
      error.status = 413;
      throw error;
    }
  }
  try {
    const value = JSON.parse(content);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Expected object');
    return value;
  } catch {
    const error = new Error('A JSON object is required');
    error.status = 400;
    throw error;
  }
}

function requiredStrings(body, required) {
  return required.filter(key => typeof body[key] !== 'string' || body[key].trim().length === 0 || body[key].length > 128);
}

function instanceQuery(url, required = false) {
  const values = url.searchParams.getAll('instanceId');
  if ((!values.length && required) || values.length > 1 || (values.length === 1 && !validInstanceId(values[0]))) {
    const error = new Error('A single valid instanceId query parameter is required');
    error.status = 400;
    throw error;
  }
  return values[0];
}

function contract(role) {
  const ref = name => ({ $ref: `#/components/schemas/${name}` });
  const jsonResponse = (description, schema) => ({
    description,
    content: { 'application/json': { schema } }
  });
  const errorResponse = description => jsonResponse(description, ref('Error'));
  const instanceSchema = { type: 'string', pattern: instanceIdPattern, description: 'Optional on record creation. Omitted means unassigned; no default demo instance is inferred.' };
  const request = (keys, extraProperties = {}) => ({
    required: true,
    content: { 'application/json': { schema: {
      type: 'object',
      required: keys,
      properties: { ...Object.fromEntries(keys.map(key => [key, { type: 'string', minLength: 1, maxLength: 128 }])), ...extraProperties }
    } } }
  });
  const paths = {
    '/health': { get: {
      operationId: 'getHealth',
      summary: 'Service health',
      description: 'Returns the health state of this demo API.',
      responses: {
      200: jsonResponse('Service is available', ref('Health')),
      401: errorResponse('APIM subscription key is missing or invalid'),
      500: errorResponse('Service error')
    } } },
    '/openapi.json': { get: {
      operationId: 'getOpenApiContract',
      summary: 'Get this API contract',
      responses: {
        200: jsonResponse('OpenAPI contract', { type: 'object' }),
        401: errorResponse('APIM subscription key is missing or invalid')
      }
    } }
  };
  const schemas = {
    Error: {
      type: 'object',
      required: ['error', 'simulated'],
      properties: {
        error: { type: 'string' },
        simulated: { type: 'boolean' },
        fields: { type: 'array', items: { type: 'string' } }
      }
    },
    Health: {
      type: 'object',
      required: ['service', 'status', 'simulated'],
      properties: {
        service: { type: 'string', enum: [role] },
        status: { type: 'string', enum: ['ok'] },
        simulated: { type: 'boolean', enum: [true] }
      }
    },
    Opportunity: {
      type: 'object',
      required: ['satelliteId', 'stationId', 'note'],
      properties: {
        satelliteId: { type: 'string' },
        stationId: { type: 'string' },
        note: { type: 'string' }
      }
    }
  };
  if (role === 'simulator') {
    schemas.Station = {
      type: 'object',
      required: ['id', 'name', 'antennas'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        antennas: { type: 'integer', minimum: 0 }
      }
    };
    schemas.SimulatorStations = {
      type: 'object',
      required: ['simulated', 'stations'],
      properties: {
        simulated: { type: 'boolean', enum: [true] },
        stations: { type: 'array', items: ref('Station') }
      }
    };
    schemas.SimulatorOpportunities = {
      type: 'object',
      required: ['simulated', 'fleet', 'opportunities'],
      properties: {
        simulated: { type: 'boolean', enum: [true] },
        fleet: {
          type: 'object',
          required: ['satellites', 'radar', 'optical', 'orbitalPlanes', 'satellitesPerPlane'],
          properties: {
            satellites: { type: 'integer' },
            radar: { type: 'integer' },
            optical: { type: 'integer' },
            orbitalPlanes: { type: 'integer' },
            satellitesPerPlane: { type: 'integer' }
          }
        },
        opportunities: { type: 'array', items: ref('Opportunity') }
      }
    };
    paths['/stations'] = { get: {
      operationId: 'listStations',
      summary: 'List synthetic ground stations',
      responses: {
      200: jsonResponse('Synthetic station list', ref('SimulatorStations')),
      401: errorResponse('APIM subscription key is missing or invalid'),
      500: errorResponse('Service error')
    } } };
    paths['/opportunities'] = { get: {
      operationId: 'listOpportunities',
      summary: 'List illustrative observation opportunities',
      responses: {
      200: jsonResponse('Synthetic fleet facts and illustrative opportunities', ref('SimulatorOpportunities')),
      401: errorResponse('APIM subscription key is missing or invalid'),
      500: errorResponse('Service error')
    } } };
  } else {
    const config = domainConfig[role];
    const payloadProperties = Object.fromEntries(config.required.map(key => [
      key, { type: 'string', minLength: 1, maxLength: 128 }
    ]));
    payloadProperties.status = {
      type: 'string',
      enum: [role === 'missioncontrol' ? 'submitted-for-human-review' : 'demo-recorded']
    };
    payloadProperties.instanceId = instanceSchema;
    schemas.RecordPayload = {
      type: 'object',
      required: [...config.required, 'status'],
      properties: payloadProperties
    };
    schemas.Record = {
      type: 'object',
      required: ['id', 'entity', 'payload', 'created_at'],
      properties: {
        id: { type: 'string', format: 'uuid' },
        entity: { type: 'string', enum: [config.entity] },
        payload: ref('RecordPayload'),
        created_at: { type: 'string', format: 'date-time' }
      }
    };
    schemas.RecordList = {
      type: 'object',
      required: ['service', 'simulated', 'records'],
      properties: {
        service: { type: 'string', enum: [role] },
        simulated: { type: 'boolean', enum: [true] },
        records: { type: 'array', items: ref('Record') }
      }
    };
    schemas.CreateRecordResponse = {
      type: 'object',
      required: ['simulated', 'record'],
      properties: {
        simulated: { type: 'boolean', enum: [true] },
        record: ref('Record')
      }
    };
    paths['/records'] = {
      get: {
        operationId: 'listRecords',
        summary: 'List records for this application',
        description: 'Returns only records persisted by this application; it does not aggregate other domains.',
        parameters: [{
          name: 'requestId', in: 'query', required: false,
          description: 'Exact request identifier. Omit to list all records.',
          schema: { type: 'string', minLength: 1, maxLength: 128 }
        }, { name: 'instanceId', in: 'query', required: false, schema: instanceSchema }],
        responses: {
        200: jsonResponse('Persisted demo records', ref('RecordList')),
        400: errorResponse('Invalid requestId or instanceId query parameter'),
        401: errorResponse('APIM subscription key is missing or invalid'),
        500: errorResponse('Database or service error')
      } },
      post: {
        operationId: 'createRecord',
        summary: `Create a simulated ${config.entity}`,
        description: 'Persists a fictional record in this application database. Cross-application references are not validated.',
        requestBody: request(config.required, { instanceId: instanceSchema }),
        responses: {
          201: jsonResponse('Demo record created', ref('CreateRecordResponse')),
          400: errorResponse('Missing or invalid fields'),
          401: errorResponse('APIM subscription key is missing or invalid'),
          500: errorResponse('Database or service error')
        }
      },
      delete: {
        operationId: 'deleteInstanceRecords',
        description: 'Deletes records belonging to the exact required instanceId only. Does not delete unassigned records, other applications or Mission Operations flows.',
        parameters: [{ name: 'instanceId', in: 'query', required: true, schema: { type: 'string', pattern: instanceIdPattern } }],
        responses: {
          200: jsonResponse('Records in this instance deleted', {
            type: 'object', required: ['service', 'simulated', 'instanceId', 'deleted'],
            properties: {
              service: { type: 'string', enum: [role] }, simulated: { type: 'boolean', enum: [true] },
              instanceId: { type: 'string' }, deleted: { type: 'integer', minimum: 0 }
            }
          }),
          400: errorResponse('A single valid instanceId is required; other query parameters are rejected'),
          401: errorResponse('APIM subscription key is missing or invalid'),
          500: errorResponse('Database or service error')
        }
      }
    };
    if (role === 'orbitplanner') paths['/simulate'] = {
      post: {
        operationId: 'simulateOpportunity',
        summary: 'Simulate an opportunity without creating a reservation',
        description: 'Calls the simulator for illustrative opportunities. Does not persist a reservation.',
        requestBody: request(['requestId']),
        responses: {
          200: jsonResponse('Illustrative opportunities; no reservation is created', {
            type: 'object',
            required: ['simulated', 'requestId', 'reservationCreated', 'opportunities'],
            properties: {
              simulated: { type: 'boolean', enum: [true] },
              requestId: { type: 'string', minLength: 1, maxLength: 128 },
              reservationCreated: { type: 'boolean', enum: [false] },
              opportunities: { type: 'array', items: ref('Opportunity') }
            }
          }),
          400: errorResponse('Missing or invalid fields'),
          401: errorResponse('APIM subscription key is missing or invalid'),
          500: errorResponse('Simulator or service error')
        }
      }
    };
  }
  if (role === 'missioncontrol') {
    schemas.FlowRecord = {
      type: 'object', required: ['instance_id', 'request_id', 'flow', 'revision', 'updated_at'],
      properties: {
        instance_id: { type: 'string' }, request_id: { type: 'string' },
        flow: { type: 'object', additionalProperties: true },
        revision: { type: 'integer', minimum: 1 }, updated_at: { type: 'string', format: 'date-time' }
      }
    };
    const collectionPath = '/demo-instances/{instanceId}/flows';
    const parameters = [{
      name: 'instanceId', in: 'path', required: true,
      schema: { type: 'string', pattern: instanceIdPattern }
    }];
    const flowResponse = jsonResponse('Persisted demo flow', {
      type: 'object', required: ['simulated', 'record'],
      properties: { simulated: { type: 'boolean', enum: [true] }, record: ref('FlowRecord') }
    });
    const errors = {
      400: errorResponse('Invalid identifier or request body'),
      401: errorResponse('APIM subscription key is missing or invalid'),
      500: errorResponse('Database or service error')
    };
    paths[collectionPath] = {
      parameters,
      get: { operationId: 'listMissionOpsFlows', responses: {
        200: jsonResponse('Flows for this demo instance only', {
          type: 'object', required: ['simulated', 'flows'],
          properties: { simulated: { type: 'boolean', enum: [true] }, flows: { type: 'array', items: ref('FlowRecord') } }
        }), ...errors
      } },
      delete: { operationId: 'resetMissionOpsInstance', description: 'Deletes flows only in the named demo instance. Stop writers before reset; no global reset is available.', responses: {
        200: jsonResponse('Instance flows deleted', {
          type: 'object', required: ['simulated', 'instanceId', 'deleted'],
          properties: { simulated: { type: 'boolean', enum: [true] }, instanceId: { type: 'string' }, deleted: { type: 'integer' } }
        }), ...errors
      } }
    };
    paths[`${collectionPath}/{requestId}`] = {
      parameters: [...parameters, {
        name: 'requestId', in: 'path', required: true,
        schema: { type: 'string', minLength: 1, maxLength: 128 }
      }],
      get: { operationId: 'getMissionOpsFlow', responses: { 200: flowResponse, ...errors, 404: errorResponse('Flow not found') } },
      put: {
        operationId: 'putMissionOpsFlow',
        description: 'Compare-and-swap. expectedRevision=0 creates. Retry the identical body/mutationId only; replay succeeds while this remains the latest mutation. Otherwise re-read after 409. Maximum body: 64 KiB.',
        requestBody: { required: true, content: { 'application/json': { schema: {
          type: 'object', required: ['flow', 'expectedRevision', 'mutationId'], additionalProperties: false,
          properties: {
            flow: { type: 'object', additionalProperties: true },
            expectedRevision: { type: 'integer', minimum: 0, maximum: 2147483646 },
            mutationId: { type: 'string', format: 'uuid' }
          }
        } } } },
        responses: { 200: flowResponse, ...errors, 409: errorResponse('Revision conflict or mutationId reused with different content'), 413: errorResponse('Request exceeds 64 KiB') }
      }
    };
  }
  return {
    openapi: '3.0.3',
    info: { title: `Meridian ${role} demo API`, version: '0.1.0', description: 'Synthetic demonstration only; no real operational control.' },
    paths,
    components: {
      schemas,
      securitySchemes: {
        apimSubscriptionKey: {
          type: 'apiKey',
          in: 'header',
          name: 'Ocp-Apim-Subscription-Key',
          description: 'Required when calling this API through API Management.'
        }
      }
    },
    security: [{ apimSubscriptionKey: [] }]
  };
}

export function createServer({ role, store, simulatorUrl, fetchImpl = fetch, mcpBackendKey }) {
  if (role !== 'simulator' && !domainConfig[role]) throw new Error(`Unknown SERVICE_ROLE: ${role}`);
  if (role !== 'simulator' && !store) throw new Error('A persistent store is required for business APIs');
  const mcp = createMcpHandler({
    role, accessKey: mcpBackendKey, readBody: bodyJson,
    listStations: async () => ({ simulated: true, stations }),
    listOpportunities: async () => illustrativeOpportunities(),
    listRecords: ({ instanceId, requestId }) => store.list(requestId, instanceId),
    simulate: ({ requestId }, headers) => simulateOpportunity(requestId, simulatorUrl, fetchImpl, headers),
    submitReview: async ({ instanceId, requestId, planId }) => ({
      simulated: true,
      record: await store.add('review', { instanceId, requestId, planId, status: 'submitted-for-human-review' })
    })
  });
  const crm = role === 'simulator'
    ? createMcpHandler({ role: 'crm', accessKey: mcpBackendKey, readBody: bodyJson })
    : null;

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    try {
      if (crm && (path === '/mcp/crm' || path === '/mcp/crm/')) return await crm(req, res);
      if (path === '/mcp' || path === '/mcp/') return await mcp(req, res);
      if (req.method === 'GET' && path === '/health') {
        return respond(res, 200, { service: role, status: 'ok', simulated: true });
      }
      if (req.method === 'GET' && path === '/openapi.json') return respond(res, 200, contract(role));
      if (role === 'simulator') {
        if (req.method === 'GET' && path === '/stations') return respond(res, 200, { simulated: true, stations });
        if (req.method === 'GET' && path === '/opportunities') {
          return respond(res, 200, illustrativeOpportunities());
        }
        return respond(res, 404, { error: 'Route not found', simulated: true });
      }
      const config = domainConfig[role];
      if (role === 'missioncontrol' && path.startsWith('/demo-instances/')) {
        const match = path.match(/^\/demo-instances\/([^/]+)\/flows(?:\/([^/]+))?$/);
        if (!match) return respond(res, 404, { error: 'Route not found', simulated: true });
        let instanceId, requestId;
        try {
          instanceId = decodeURIComponent(match[1]);
          requestId = match[2] === undefined ? undefined : decodeURIComponent(match[2]).trim();
        } catch {
          return respond(res, 400, { error: 'Invalid path encoding', simulated: true });
        }
        if (!validInstanceId(instanceId)
          || (requestId !== undefined && requiredStrings({ requestId }, ['requestId']).length)) {
          return respond(res, 400, { error: 'Invalid instanceId or requestId', simulated: true });
        }
        if (req.method === 'GET') {
          if (requestId === undefined) return respond(res, 200, { simulated: true, flows: await store.listFlows(instanceId) });
          const record = await store.getFlow(instanceId, requestId);
          return record ? respond(res, 200, { simulated: true, record })
            : respond(res, 404, { error: 'Flow not found', simulated: true });
        }
        if (req.method === 'PUT' && requestId !== undefined) {
          const body = await bodyJson(req, 65_536);
          if (!body.flow || typeof body.flow !== 'object' || Array.isArray(body.flow)
            || !Number.isInteger(body.expectedRevision) || body.expectedRevision < 0 || body.expectedRevision > 2147483646
            || typeof body.mutationId !== 'string'
            || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.mutationId)
            || Object.keys(body).some(key => !['flow', 'expectedRevision', 'mutationId'].includes(key))) {
            return respond(res, 400, { error: 'Expected flow object, expectedRevision integer and mutationId UUID', simulated: true });
          }
          const record = await store.putFlow(instanceId, requestId, body.flow, body.expectedRevision, body.mutationId.toLowerCase());
          return record ? respond(res, 200, { simulated: true, record })
            : respond(res, 409, { error: 'Revision conflict; re-read before updating', simulated: true });
        }
        if (req.method === 'DELETE' && requestId === undefined) {
          return respond(res, 200, { simulated: true, instanceId, deleted: await store.deleteFlows(instanceId) });
        }
        return respond(res, 404, { error: 'Route not found', simulated: true });
      }
      if (req.method === 'GET' && path === '/records') {
        const instanceId = instanceQuery(url);
        const values = url.searchParams.getAll('requestId');
        if (values.length > 1 || (values.length === 1 && requiredStrings({ requestId: values[0] }, ['requestId']).length)) {
          return respond(res, 400, { error: 'Invalid requestId query parameter', simulated: true });
        }
        const requestId = values.length ? values[0].trim() : undefined;
        return respond(res, 200, { service: role, simulated: true, records: await store.list(requestId, instanceId) });
      }
      if (req.method === 'DELETE' && path === '/records') {
        const instanceId = instanceQuery(url, true);
        if ([...url.searchParams.keys()].some(key => key !== 'instanceId')) {
          return respond(res, 400, { error: 'DELETE records accepts only instanceId', simulated: true });
        }
        return respond(res, 200, { service: role, simulated: true, instanceId, deleted: await store.deleteRecords(instanceId) });
      }
      if (req.method === 'POST' && path === '/records') {
        const body = await bodyJson(req);
        const missing = requiredStrings(body, config.required);
        if (Object.hasOwn(body, 'instanceId') && !validInstanceId(body.instanceId)) missing.push('instanceId');
        if (missing.length) return respond(res, 400, { error: 'Missing or invalid fields', fields: missing });
        const payload = Object.fromEntries(config.required.map(key => [key, body[key].trim()]));
        if (body.instanceId !== undefined) payload.instanceId = body.instanceId;
        if (role === 'missioncontrol') payload.status = 'submitted-for-human-review';
        else payload.status = 'demo-recorded';
        const record = await store.add(config.entity, payload);
        return respond(res, 201, { simulated: true, record });
      }
      if (role === 'orbitplanner' && req.method === 'POST' && path === '/simulate') {
        const body = await bodyJson(req);
        const missing = requiredStrings(body, ['requestId']);
        if (missing.length) return respond(res, 400, { error: 'Missing or invalid fields', fields: missing });
        return respond(res, 200, await simulateOpportunity(body.requestId, simulatorUrl, fetchImpl));
      }
      return respond(res, 404, { error: 'Route not found', simulated: true });
    } catch (error) {
      console.error(`[${role}] request failed:`, error);
      return respond(res, error.status ?? 500, { error: error.status ? error.message : 'Service error', simulated: true });
    }
  });
}

async function main() {
  const role = process.env.SERVICE_ROLE;
  if (!role) throw new Error('SERVICE_ROLE is required');
  const store = role === 'simulator' ? null : new PostgresStore();
  if (store) await store.initialize();
  if (role === 'missioncontrol') await store.initializeFlows();
  const server = createServer({ role, store, simulatorUrl: process.env.SIMULATOR_URL, mcpBackendKey: process.env.MCP_BACKEND_KEY });
  const port = Number(process.env.PORT ?? 8080);
  server.listen(port, '0.0.0.0', () => console.log(`${role} listening on ${port}`));
  const stop = () => server.close(async () => { if (store) await store.close(); });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error('Startup failed:', error); process.exitCode = 1; });
}
