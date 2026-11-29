import { once } from 'node:events';
import { createServer, MemoryStore } from '../src/server.js';

export async function start(role, options = {}) {
  const store = role === 'simulator' ? null : new MemoryStore();
  const server = createServer({ role, store, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    store,
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  };
}

export async function json(url, method = 'GET', body) {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}
