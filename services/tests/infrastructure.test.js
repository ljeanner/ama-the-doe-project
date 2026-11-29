import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('azd and infrastructure declare all five services and API operations', async () => {
  const [yaml, bicep] = await Promise.all([
    readFile(new URL('../azure.yaml', import.meta.url), 'utf8'),
    readFile(new URL('../infra/resources.bicep', import.meta.url), 'utf8')
  ]);
  for (const role of ['orbitplanner', 'groundlink', 'geofactory', 'missioncontrol', 'simulator']) {
    assert.match(yaml, new RegExp(`^  ${role}:$`, 'm'));
    assert.match(bicep, new RegExp(`(?:name: '${role}'|'azd-service-name': '${role}')`));
  }
  for (const route of ['/health', '/openapi.json', '/records', '/simulate', '/stations', '/opportunities']) {
    assert.ok(bicep.includes(`'${route}'`), `Missing APIM route ${route}`);
  }
  assert.match(bicep, /subscriptionRequired: true/);
  assert.match(bicep, /'azd-service-name'/);
});
