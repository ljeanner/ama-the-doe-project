import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../server/http.js';
import { Store } from '../server/store.js';

const directory = mkdtempSync(join(tmpdir(), 'mission-browser-test-'));
const app = express();
app.use((request, _response, next) => {
  if (request.headers.origin === 'http://127.0.0.1:5197') request.headers.origin = 'http://127.0.0.1:5196';
  next();
});
app.use(createApp(new Store(join(directory, 'state.json'))));
const server = app.listen(5197, '127.0.0.1', () => console.log('Isolated browser test server ready on 5197.'));
const cleanup = () => rmSync(directory, { recursive: true, force: true });
server.on('error', error => { console.error('Browser test server failed:', error); cleanup(); process.exitCode = 1; });
process.on('SIGINT', () => server.close(() => { cleanup(); process.exit(0); }));
process.on('SIGTERM', () => server.close(() => { cleanup(); process.exit(0); }));
process.on('exit', cleanup);
