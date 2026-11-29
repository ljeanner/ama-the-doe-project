import express from 'express';
import type { ErrorRequestHandler } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ZodError, z } from 'zod';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createMcpServer } from './mcp.js';
import { Store, actionInput, DomainError } from './store.js';
import { catalog, customerPortal, productManifest, scenarioClock, snapshot, applyFlow } from './service.js';
import { evaluateOperations } from './operations.js';
import { DemoApiMirror, flowCalls } from './demo-api.js';
import { FlowError, flowActionSchema } from './flows.js';
import { FlowSync } from './flow-sync.js';
import { FabricSync } from './fabric-sync.js';
import { AgentInvoker, agentRequest } from './agents.js';

export function createApp(store = new Store(), demoApi = new DemoApiMirror(), flowSync = new FlowSync(), fabricSync?: FabricSync) {
  const app = express();
  const agents = fabricSync ? new AgentInvoker(fabricSync, flowSync.instanceId) : undefined;
  const captureFabric = () => {
    if (!fabricSync) return;
    try {
      fabricSync.capture(snapshot(store));
      void fabricSync.flush();
    } catch (error) {
      console.error('Fabric snapshot capture failed:', error instanceof Error ? error.message : 'unknown error');
    }
  };
  if (flowSync.enabled) void flowSync.hydrate(store.flows.read()).then(flows => store.flows.write(flows));
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    // Local demo only. Reject DNS rebinding and cross-origin browser mutation.
    const host = req.hostname;
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
      res.status(403).json({ error: 'Local demo host required.' }); return;
    }
    const origin = req.headers.origin;
    if (origin && !['http://127.0.0.1:5195', 'http://localhost:5195', 'http://127.0.0.1:5196', 'http://localhost:5196'].includes(origin)) {
      res.status(403).json({ error: 'Origin not allowed.' }); return;
    }
    next();
  });
  app.use(express.json({ limit: '16kb' }));
  app.get('/api/health', (_req, res) => res.json({ ok: true, simulated: true }));
  app.get('/api/fabric-status', (_req, res) => res.json(fabricSync?.status() ?? { enabled: false }));
  app.get('/api/snapshot', (_req, res) => res.json(snapshot(store)));
  app.get('/api/catalog', (_req, res) => res.json(catalog));
  app.get('/api/consistency', (_req, res) => res.json(snapshot(store).consistency));
  app.get('/api/systems', (_req, res) => res.json({ simulated: true, systems: snapshot(store).systems }));
  app.get('/api/business', (_req, res) => res.json(snapshot(store).business));
  app.get('/api/customer', (_req, res) => res.json(customerPortal(store.read())));
  app.post('/api/agents/invoke', async (req, res, next) => {
    try {
      if (!agents) { res.status(503).json({ error: 'Fabric event delivery must be enabled before invoking an agent.' }); return; }
      const input = agentRequest.parse(req.body);
      const data = snapshot(store);
      if (!data.consistency.ok) { res.status(409).json({ error: 'The current operational snapshot is inconsistent.' }); return; }
      const record = data.business.records.find(item => item.id === input.requestId);
      if (!record) { res.status(404).json({ error: 'Request not found in the operational snapshot.' }); return; }
      const outcome = await agents.invoke(input, record.customerId, data.state.clock);
      res.status(outcome.ok ? 200 : 502).json(outcome);
    } catch (error) { next(error); }
  });
  app.post('/api/scenario/control', (req, res) => {
    const action = actionInput.parse(req.body);
    if (!['reset', 'set-clock'].includes(action.action)) throw new DomainError('Only scenario reset and clock controls are allowed here.', 403);
    store.apply(action);
    if (action.action === 'reset') void demoApi.idle().then(() => flowSync.reset());
    captureFabric();
    res.json(scenarioClock(store.read()));
  });
  app.post('/api/customer/action', (req, res) => {
    const action = actionInput.parse(req.body);
    if (!['submit', 'resubmit', 'edit-request'].includes(action.action)) throw new DomainError('Customer action not allowed.', 403);
    if (!['draft', 'needs-info'].includes(store.read().phase)) throw new DomainError('This request is not editable in the customer portal.', 403);
    store.apply(action);
    captureFabric();
    res.json(customerPortal(store.read()));
  });
  for (const [path, customerOnly] of [['/api/customer/products/:id/manifest', true], ['/api/products/:id/manifest', false]] as const) {
    app.get(path, (req, res) => {
      const manifest = productManifest(store, req.params.id, customerOnly);
      if (!manifest) { res.status(404).json({ error: 'Published product not found.' }); return; }
      res.attachment(`${manifest.productId}.json`).json(manifest);
    });
  }
  app.get('/api/demo-api', (_req, res) => res.json({ enabled: demoApi.enabled, simulated: true, entries: demoApi.entries, flowSync: flowSync.status() }));
  app.get('/api/demo-api/azure', async (_req, res, next) => { try { res.json(await demoApi.readAzure()); } catch (error) { next(error); } });
  app.post('/api/action', (req, res) => {
    const action = actionInput.parse(req.body);
    const after = store.apply(action);
    if (action.action === 'reset') void demoApi.idle().then(() => flowSync.reset());
    demoApi.mirror(action, after);
    captureFabric();
    res.json(snapshot(store));
  });
  app.post('/api/flow/:id/action', (req, res) => {
    const input = flowActionSchema.parse(req.body);
    const flow = applyFlow(store, req.params.id, input);
    flowSync.push(req.params.id, flow);
    demoApi.enqueue(input.action, flowCalls(input.action, req.params.id, flow));
    captureFabric();
    res.json(snapshot(store));
  });
  app.post('/api/evaluate', (req, res) => {
    const overrides = z.object({ deadline: z.string().datetime().optional(), stationOutage: z.boolean().optional() }).strict().parse(req.body);
    res.json(evaluateOperations(store.read(), overrides));
  });
  app.post('/mcp', async (req, res, next) => {
    const server = createMcpServer(store);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close().catch(error => console.error('MCP transport close failed:', error));
      void server.close().catch(error => console.error('MCP server close failed:', error));
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) { next(error); }
  });
  app.all('/mcp', (_req, res) => {
    res.set('Allow', 'POST').status(405).json({ error: 'Stateless Streamable HTTP: use POST.' });
  });
  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  app.use('/globe-assets/textures', express.static(fileURLToPath(new URL('../../eo-operator-explorer/public/textures', import.meta.url))));
  if (existsSync(resolve(dist, 'index.html'))) {
    app.use(express.static(dist));
    app.get('/', (_req, res) => res.sendFile(resolve(dist, 'index.html')));
  }
  app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
  const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    if (res.headersSent) { console.error(error); return; }
    if (error instanceof ZodError) {
      res.status(400).json({ error: error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join(' · ') }); return;
    }
    if (error instanceof DomainError || error instanceof FlowError) { res.status(error.status).json({ error: error.message }); return; }
    if (error instanceof SyntaxError && 'body' in error) { res.status(400).json({ error: 'Invalid JSON body.' }); return; }
    console.error('Mission API error:', error);
    res.status(500).json({ error: 'Server error. Check the service log; the operation could not be confirmed.' });
  };
  app.use(errorHandler);
  return app;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const store = new Store();
  const flowSync = new FlowSync();
  const fabricSync = process.env.MERIDIAN_FABRIC_ENABLED === 'false' ? undefined : new FabricSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '..', '.runtime', 'fabric-outbox.json'),
    flowSync.instanceId,
  );
  createApp(store, new DemoApiMirror(), flowSync, fabricSync).listen(5196, '127.0.0.1', () => {
    console.log('Mission sandbox: http://127.0.0.1:5196 · MCP: /mcp · local synthetic data only');
  });
  if (fabricSync) {
    const sync = () => {
      try {
        fabricSync.capture(snapshot(store));
        void fabricSync.flush();
      } catch (error) {
        console.error('Fabric snapshot capture failed:', error instanceof Error ? error.message : 'unknown error');
      }
    };
    sync();
    setInterval(sync, 10_000);
  }
}
