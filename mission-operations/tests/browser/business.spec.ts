import { test, expect, type Page } from '@playwright/test';

test.beforeEach(async ({ request }) => {
  const data = await (await request.get('/api/snapshot')).json();
  const reset = await request.post('/api/action', { data: { action: 'reset', revision: data.state.revision } });
  expect(reset.ok()).toBe(true);
});
const advanced = async (page: Page) => {
  const details = page.locator('.technical-workspace');
  if (/^#(tasking|planner|control|ground|production|delivery)(\?|$)/.test(new URL(page.url()).hash)) {
    await expect(details).toBeVisible();
    if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  }
};
const space = async (page: Page, name: string) => {
  const targets: Record<string, { id: string; name: string }> = {
    'Tasking Desk Tasking Operations Console': { id: 'tasking', name: 'Tasking Desk Request Intake & Priority Management' },
    'OrbitPlan Mission Planning System': { id: 'planner', name: 'OrbitPlanner Mission Planning System' },
    'Flight Operations Mission Control & Flight Operations': { id: 'control', name: 'MissionControl Satellite Operations / Mission Control' },
    'GroundLink Ground Network Operations': { id: 'ground', name: 'GroundLink Ground Station & Downlink Management' },
    'GeoFactory Payload Data Operations / PDGS': { id: 'production', name: 'GeoFactory Imagery Processing & Quality Control' },
    'EO Delivery Product Delivery': { id: 'production', name: 'GeoFactory Imagery Processing & Quality Control' },
    'Customer Tasking Customer Tasking Portal': { id: 'portal', name },
  };
  if (name === 'Operations Center Operations Control Center') {
    await page.locator('.sidebar-bottom').getByRole('link', { name: 'Operations overview', exact: true }).click();
    await expect(page.locator('.si-shell')).toHaveAttribute('data-workspace', 'occ');
  } else {
    const target = targets[name];
    if (!target) throw new Error(`Unknown application test target: ${name}`);
    await page.getByRole('navigation', { name: 'Business workspaces' }).getByRole('link', { name: target.name, exact: true }).click();
    await expect(page.locator('.si-shell')).toHaveAttribute('data-workspace', target.id);
    await expect(page.locator('.si-shell')).toHaveAttribute('data-view', 'workflow');
    if (name === 'EO Delivery Product Delivery') {
      await page.getByRole('tab', { name: 'Publication & delivery', exact: true }).click();
      await expect(page.locator('.si-shell')).toHaveAttribute('data-view', 'delivery');
    }
  }
  await expect(page.locator('.loading')).toHaveCount(0);
  await advanced(page);
};
const updated = async (page: Page) => { await expect(page.locator('.success-banner')).toContainText('Operational record updated.'); };
const reviewIntake = async (page: Page) => {
  for (const name of ['Request completeness', 'Customer entitlement', 'Permitted use & export review', 'Licensing & distribution rights', 'Service tier & requested deadline']) await page.getByLabel(name, { exact: true }).check();
};
const reviewWindow = async (page: Page, satellite: string, pass: string) => {
  await page.getByRole('radio', { name: `Select ${satellite}`, exact: true }).check();
  for (const [tab, check] of [
    [/^1 · Orbit & instrument/, 'Orbit and instrument reviewed'],
    [/^2 · Weather/, 'Weather evidence reviewed'],
    [/^3 · Commitments/, 'Existing commitments reviewed'],
    [/^4 · Ground contacts/, 'Ground contact evidence reviewed'],
    [/^5 · Processing & SLA/, 'Processing and SLA reviewed'],
  ] as const) {
    await page.getByRole('tab', { name: tab }).click();
    if (check === 'Ground contact evidence reviewed') await page.getByRole('radio', { name: `Study ${pass}`, exact: true }).check();
    await page.getByLabel(check, { exact: true }).check();
  }
  await page.getByLabel('Operator disposition', { exact: true }).selectOption('retain');
  const acknowledge = page.getByLabel('I acknowledge this option misses the original customer deadline; retaining it does not amend the SLA.', { exact: true });
  if (await acknowledge.count()) await acknowledge.check();
  await page.getByLabel('Planning rationale', { exact: true }).fill('Orbit, forecast, commitments, contact capacity and processing checked by the mission planner.');
  await page.getByRole('button', { name: 'Record operator assessment', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Assign selected opportunity', exact: true })).toBeEnabled();
};
const planAndExecute = async (page: Page, satellite: string, pass: string) => {
  await space(page, 'OrbitPlan Mission Planning System');
  await page.getByRole('button', { name: 'Open planning worksheet' }).click();
  await reviewWindow(page, satellite, pass);
  await page.getByRole('button', { name: 'Assign selected opportunity' }).click();
  await page.getByRole('button', { name: 'Approve mission plan', exact: true }).click();
  await space(page, 'Flight Operations Mission Control & Flight Operations');
  await page.getByRole('button', { name: 'Validate command plan', exact: true }).click();
  await page.getByRole('button', { name: 'Approve command plan', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Release activity', exact: true })).toBeDisabled();
  await space(page, 'GroundLink Ground Network Operations');
  await page.getByRole('radio', { name: `Select ${pass}`, exact: true }).check();
  await page.getByRole('button', { name: 'Allocate selected pass' }).click();
  await space(page, 'Flight Operations Mission Control & Flight Operations');
  await page.getByLabel('I authorize release of this reviewed command-plan version.').check();
  await page.getByRole('button', { name: 'Release activity', exact: true }).click();
  await page.goto('/#workbench');
  for (const name of ['Record uplink acknowledgement', 'Record acquisition complete', 'Record ground reception complete']) await page.getByRole('button', { name, exact: true }).click();
  await space(page, 'GeoFactory Payload Data Operations / PDGS');
  await page.getByRole('button', { name: 'Create processing job' }).click();
  await page.getByRole('button', { name: 'Raise processing priority' }).click();
  await page.goto('/#workbench');
  await page.getByRole('button', { name: 'Record processing complete' }).click();
  await space(page, 'GeoFactory Payload Data Operations / PDGS');
};
test('recorded customer dates distinguish receipt, acceptance and pending mission approval', async ({ page, request }) => {
  await page.goto('/#portal');
  await expect(page.locator('[data-milestone="received"]')).toContainText('Pending');
  await page.getByRole('button', { name: 'Submit emergency request' }).click();
  await page.getByRole('button', { name: 'Pause clock', exact: true }).click();
  await expect(page.locator('[data-milestone="received"] time')).toHaveText('14 Jul 2026 · 14:00:00 UTC');
  await expect(page.locator('[data-milestone="accepted"]')).toContainText('Pending');
  const paused = await (await request.get('/api/snapshot')).json();
  await space(page, 'Tasking Desk Tasking Operations Console');
  await reviewIntake(page);
  await page.getByRole('button', { name: 'Accept and validate request' }).click();
  const accepted = await (await request.get('/api/snapshot')).json();
  expect(Date.parse(accepted.state.intake.reviewedAt) - Date.parse(paused.state.clock)).toBe(120_000);
  await space(page, 'Customer Tasking Customer Tasking Portal');
  await expect(page.locator('[data-milestone="accepted"] time')).toHaveAttribute('datetime', accepted.state.intake.reviewedAt);
  await expect(page.locator('[data-milestone="accepted"] time')).toHaveText(`14 Jul 2026 · ${accepted.state.intake.reviewedAt.slice(11, 19)} UTC`);
  await expect(page.locator('[data-milestone="scheduled"]')).toContainText('Pending');
});
test('simplified journey uses one review per role and reserved contacts without the test bench', async ({ page, request }) => {
  test.setTimeout(90_000);
  const flow = page.getByRole('region', { name: 'Simplified operational workflow' });
  const go = async (id: string) => {
    await page.goto(`/#${id}?request=AR-1842`);
    await expect(flow).toBeVisible();
    await expect(page.locator('.technical-workspace')).not.toHaveAttribute('open', '');
  };
  await page.goto('/#portal');
  await page.getByRole('button', { name: 'Submit emergency request' }).click();
  await page.getByRole('button', { name: 'Pause clock', exact: true }).click();
  await go('tasking');
  await expect(flow.getByRole('button', { name: 'Accept request for planning' })).toBeDisabled();
  await flow.getByLabel('I have reviewed the request and its contract checks.', { exact: true }).check();
  await flow.getByRole('button', { name: 'Accept request for planning' }).click();
  for (const [satellite, pass, late] of [['OPT-02', 'GP-99182', false], ['OPT-04', 'GP-99186', true]] as const) {
    await go('planner');
    await expect(page.getByRole('tab', { name: /^1 · Orbit/ })).toHaveCount(0);
    await flow.getByRole('radio', { name: `Inspect ${satellite}`, exact: true }).check();
    await flow.getByLabel('Mission ground contact', { exact: true }).selectOption(pass);
    const beforeSimulation = await (await request.get('/api/snapshot')).json();
    await flow.getByRole('button', { name: 'Simulate acquisition plan', exact: true }).click();
    await expect(flow.getByRole('region', { name: 'Acquisition plan simulation' })).toContainText('Candidate · not reserved');
    const afterSimulation = await (await request.get('/api/snapshot')).json();
    expect(afterSimulation.state).toEqual(beforeSimulation.state);
    expect(afterSimulation.entities.acquisitionReservations).toHaveLength(late ? 1 : 0);
    await expect(flow.getByRole('button', { name: 'Reserve acquisition plan' })).toBeDisabled();
    await flow.getByLabel('I reviewed the satellite, weather, commitments, contact and processing summary.', { exact: true }).check();
    if (late) {
      await expect(flow.getByRole('button', { name: 'Reserve acquisition plan' })).toBeDisabled();
      await flow.getByLabel('I acknowledge delivery would miss the original deadline.', { exact: true }).check();
    }
    await flow.getByRole('button', { name: 'Reserve acquisition plan' }).click();
    await go('ground');
    await expect(flow).toContainText('reserved the day before');
    await expect(flow).toContainText(late ? '14 Jul 2026 · 12:00' : '13 Jul 2026 · 12:00');
    await expect(flow.getByRole('button', { name: 'Attach reserved contact' })).toBeDisabled();
    const beforeContact = await (await request.get('/api/snapshot')).json();
    await flow.getByRole('button', { name: 'Simulate downlink plan' }).click();
    await expect(flow.getByRole('region', { name: 'Downlink plan simulation' })).toContainText('180 seconds');
    expect((await (await request.get('/api/snapshot')).json()).state).toEqual(beforeContact.state);
    await flow.getByRole('button', { name: 'Attach reserved contact' }).click();
    await go('control');
    await expect(flow.getByRole('button', { name: 'Authorize mission execution' })).toBeDisabled();
    await flow.getByLabel('I authorize execution of this mission-plan version.', { exact: true }).check();
    await flow.getByRole('button', { name: 'Authorize mission execution' }).click();
    await flow.getByRole('button', { name: 'Record command upload' }).click();
    await flow.getByRole('button', { name: 'Record image acquisition' }).click();
    await go('ground');
    await flow.getByRole('button', { name: 'Record image reception' }).click();
    await go('production');
    await flow.getByRole('button', { name: 'Process this image' }).click();
    if (!late) {
      await expect(flow).toContainText('82%');
      await expect(flow.getByRole('button', { name: 'Approve image quality' })).toHaveCount(0);
      await flow.getByRole('button', { name: 'Reject this image' }).click();
      await flow.getByRole('button', { name: 'Plan a replacement observation' }).click();
    }
  }
  await flow.getByRole('button', { name: 'Approve image quality' }).click();
  await go('delivery');
  await flow.getByRole('button', { name: 'Publish and deliver to customer' }).click();
  const snapshot = await (await request.get('/api/snapshot')).json();
  expect(snapshot.consistency.ok).toBe(true);
  expect(snapshot.state.phase).toBe('delivered');
  expect(snapshot.journey.elapsedMin).toBe(1440);
  expect(snapshot.state.completedAttempts).toHaveLength(1);
  expect(page.url()).not.toContain('workbench');
});
test('parallel request register filters 25 requests and preserves read-only context across applications', async ({ page, request }) => {
  await page.goto('/#tasking');
  const workload = page.locator('.workload-panel');
  await expect(workload).toContainText('25 total');
  await expect(workload).toHaveAttribute('open', '');
  await expect(workload.locator('tbody tr')).toHaveCount(8);
  await workload.getByLabel('Filter parallel request stage').selectOption('Awaiting validation');
  await expect(workload.locator('tbody tr')).toHaveCount(5);
  await workload.getByLabel('Filter parallel request stage').selectOption('');
  await workload.getByLabel('Search parallel requests').fill('AR-1837');
  await expect(workload.locator('tbody tr')).toHaveCount(1);
  await workload.getByRole('link', { name: 'AR-1837', exact: true }).click();
  await expect(page.getByLabel('Working request')).toHaveValue('AR-1837');
  await expect(page.locator('main')).toContainText('River flood follow-up');
  await expect(page.locator('main')).toContainText('Reference order · read-only');
  await expect(page.locator('main')).toContainText('SAR-03');
  await page.getByRole('navigation', { name: 'Business workspaces' }).getByRole('link', { name: 'MissionControl Satellite Operations / Mission Control' }).click();
  await expect(page.getByLabel('Working request')).toHaveValue('AR-1837');
  await expect(page.getByRole('button', { name: 'Authorize mission execution' })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Business workspaces' }).getByRole('link', { name: 'GroundLink Ground Station & Downlink Management' }).click();
  await expect(page.locator('main')).toContainText('GP-BG-1837');
  const snapshot = await (await request.get('/api/snapshot')).json();
  expect(snapshot.state.phase).toBe('draft');
  expect(snapshot.state.audit).toHaveLength(0);
  await page.goto('/#portal');
  await expect(page.getByLabel('Working request').locator('option')).toHaveCount(3);
  await expect(page.locator('main')).not.toContainText('River flood follow-up');
});
test('shared clock starts, changes speed, pauses across applications and resets only after confirmation', async ({ page, request }) => {
  await page.goto('/#portal');
  const toolbar = page.getByRole('region', { name: 'Shared operational clock controls' });
  await expect(toolbar.getByLabel('Elapsed scenario time')).toHaveText('T+ 00:00:00');
  await toolbar.getByLabel('Operational clock speed').selectOption('30');
  await expect(toolbar.getByLabel('Operational clock speed')).toHaveValue('30');
  await expect(toolbar.getByRole('button', { name: 'Starts on submission', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Submit emergency request' }).click();
  await expect(toolbar.getByRole('button', { name: 'Pause clock', exact: true })).toBeVisible();
  await expect.poll(async () => (await (await request.get('/api/customer')).json()).clock).not.toBe('2026-07-14T14:00:00.000Z');
  await toolbar.getByRole('button', { name: 'Pause clock', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: 'Start clock', exact: true })).toBeVisible();
  const paused = await (await request.get('/api/customer')).json();
  await page.reload();
  await expect(toolbar.getByLabel('Operational clock speed')).toHaveValue('30');
  await space(page, 'Tasking Desk Tasking Operations Console');
  await expect(toolbar).toContainText('Paused');
  expect((await (await request.get('/api/snapshot')).json()).state.clock).toBe(paused.clock);
  await toolbar.getByRole('button', { name: 'Reset scenario · T+0', exact: true }).click();
  expect((await (await request.get('/api/snapshot')).json()).state.revision).toBe(paused.revision);
  await toolbar.getByRole('button', { name: 'Cancel reset', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: 'Confirm reset and open request', exact: true })).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Reset scenario · T+0', exact: true }).click();
  await toolbar.getByRole('button', { name: 'Confirm reset and open request', exact: true }).click();
  await expect(page).toHaveURL(/#portal/);
  await expect(toolbar.getByLabel('Elapsed scenario time')).toHaveText('T+ 00:00:00');
  await expect(toolbar.getByLabel('Operational clock speed')).toHaveValue('1');
  await expect(page.getByRole('button', { name: 'Submit emergency request' })).toBeVisible();
  const reset = await (await request.get('/api/customer')).json();
  expect(reset.clockControl.running).toBe(false);
  expect(reset.request.submittedAt).toBeNull();
});
test('complete manual optical journey traverses all eight systems and delivers the same product late', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/#portal');
  await expect(page.getByLabel('Request title')).toHaveValue('Wildfire observation — Attica, Greece');
  await page.getByRole('button', { name: 'Submit emergency request' }).click();
  await page.getByRole('button', { name: 'Pause clock', exact: true }).click();
  await expect(page.locator('.context-bar')).toContainText('Awaiting validation');
  await space(page, 'Tasking Desk Tasking Operations Console');
  await reviewIntake(page);
  await page.getByRole('button', { name: 'Accept and validate request' }).click();
  await expect(page.locator('.context-bar')).toContainText('Ready for planning');
  await planAndExecute(page, 'OPT-02', 'GP-99182');
  await expect(page.getByRole('button', { name: 'Approve product quality' })).toBeDisabled();
  await expect(page.locator('main')).toContainText('82%');
  await page.getByRole('button', { name: 'Mark product unsuitable' }).click();
  await space(page, 'Customer Tasking Customer Tasking Portal');
  await expect(page.locator('main')).toContainText('New observation required');
  await space(page, 'GeoFactory Payload Data Operations / PDGS');
  await page.getByRole('button', { name: 'Request new observation' }).click();
  await planAndExecute(page, 'OPT-04', 'GP-99186');
  await expect(page.locator('main')).toContainText('JOB-8822');
  await page.getByRole('button', { name: 'Approve product quality' }).click();
  await space(page, 'EO Delivery Product Delivery');
  await page.getByRole('button', { name: 'Publish to catalogue' }).click();
  await expect(page.getByRole('link', { name: 'Download product manifest' })).toBeVisible();
  await page.getByRole('button', { name: 'Complete customer delivery' }).click();
  await expect(page.locator('.context-bar')).toContainText('Delivered');
  await page.reload();
  await advanced(page);
  await expect(page.locator('main')).toContainText('EO-2026-88292');
  await space(page, 'Customer Tasking Customer Tasking Portal');
  await page.getByRole('tab', { name: /Available products/ }).click();
  await expect(page.locator('main')).toContainText('EO-2026-88292');
  const download = page.getByRole('row').filter({ hasText: 'EO-2026-88292' }).getByRole('link', { name: 'Download product manifest' });
  const downloadEvent = page.waitForEvent('download');
  await download.click();
  expect((await downloadEvent).suggestedFilename()).toBe('EO-2026-88292.json');
  await space(page, 'Operations Center Operations Control Center');
  await expect(page.locator('.metrics > div').first()).toContainText('24h 00m');
  await expect(page.locator('.metrics > div').nth(3)).toContainText('18:00');
  await expect(page.locator('main')).toContainText('15 Jul 2026');
  await expect(page.locator('.page-title')).toContainText('SLA Breached');
  await page.getByRole('tab', { name: /Audit trail/ }).click();
  await expect(page.locator('main')).toContainText('DEL-44183');
  expect(errors).toEqual([]);
});
test('portal only fetches customer projection and never receives defence or commanding records', async ({ page }) => {
  const endpoints: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) endpoints.push(new URL(request.url()).pathname); });
  await page.goto('/#portal');
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.getByLabel('Request title')).toBeVisible();
  expect(endpoints).toContain('/api/customer');
  expect(endpoints).not.toContain('/api/snapshot');
  const payload = await page.evaluate(async () => JSON.stringify(await (await fetch('/api/customer')).json()));
  expect(payload).not.toMatch(/AR-1739|AR-1732|CUST-DEFENCE|CP-20260714|GP-99182|JOB-8821/);
  await page.getByRole('tab', { name: /My requests/ }).click();
  await expect(page.locator('main')).not.toContainText('AgriCo');
});
test('draft edits survive polling; restrictive coverage gives no feasible assignment', async ({ page }) => {
  await page.goto('/#portal');
  await page.getByLabel('Request title').fill('Emergency optical assessment');
  await page.waitForTimeout(4300);
  await expect(page.getByLabel('Request title')).toHaveValue('Emergency optical assessment');
  await page.locator('.request-requirements > summary').click();
  await page.getByLabel('Minimum AOI coverage (%)').fill('100');
  await page.getByRole('button', { name: 'Save request details' }).click();
  await updated(page);
  await page.getByRole('button', { name: 'Submit emergency request' }).click();
  await space(page, 'Tasking Desk Tasking Operations Console');
  await reviewIntake(page);
  await page.getByRole('button', { name: 'Accept and validate request' }).click();
  await space(page, 'OrbitPlan Mission Planning System');
  await page.getByRole('button', { name: 'Open planning worksheet' }).click();
  await page.getByRole('radio', { name: 'Select OPT-02', exact: true }).check();
  await expect(page.getByRole('button', { name: 'Assign selected opportunity' })).toBeDisabled();
  await page.getByText('System constraints ·', { exact: false }).click();
  await expect(page.locator('main')).toContainText('AOI coverage below contractual threshold.');
});
test('background request context is preserved between distinct applications', async ({ page }) => {
  await page.goto('/#tasking');
  await advanced(page);
  await page.getByRole('link', { name: 'AR-1826', exact: true }).click();
  await expect(page.getByLabel('Working request')).toHaveValue('AR-1826');
  await space(page, 'OrbitPlan Mission Planning System');
  await expect(page.getByLabel('Working request')).toHaveValue('AR-1826');
  await expect(page.locator('main')).toContainText('EO-2026-1826');
  await space(page, 'GeoFactory Payload Data Operations / PDGS');
  await expect(page.locator('main')).toContainText('JOB-AR-1826');
  await space(page, 'EO Delivery Product Delivery');
  await expect(page.getByRole('link', { name: 'Download product manifest' })).toBeVisible();
  await expect(page.getByLabel('Working request')).toHaveValue('AR-1826');
});
test('four core apps, entry points and legacy views have consistent identities and no mobile overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [id, name] of [['portal', 'Customer Tasking'], ['tasking', 'Tasking Desk'], ['planner', 'OrbitPlanner'], ['control', 'MissionControl'], ['ground', 'GroundLink'], ['production', 'GeoFactory'], ['delivery', 'GeoFactory'], ['occ', 'Operations overview'], ['home', 'EO Operations'], ['workbench', 'EO Operations']]) {
    await page.goto(`/#${id}`);
    await expect(page.locator('.app-identity strong')).toHaveText(name);
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('.loading')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    if (id !== 'workbench') {
      await expect(page.locator('.context-bar')).not.toContainText(/\b(?:ficti\w*|mock|demo\w*|simulat\w*|synthetic)\b/i);
      await expect(page.getByRole('button', { name: 'Record acquisition complete', exact: true })).toHaveCount(0);
    }
  }
  await expect(page.locator('.tool-list code')).toHaveCount(13);
});
test('customer clarification and re-submission propagate through intake', async ({ page }) => {
  await page.goto('/#portal');
  await page.getByRole('button', { name: 'Submit emergency request' }).click();
  await space(page, 'Tasking Desk Tasking Operations Console');
  await page.getByLabel('Review note', { exact: true }).fill('Please confirm the authorized recipients.');
  await page.getByRole('button', { name: 'Request information', exact: true }).click();
  await space(page, 'Customer Tasking Customer Tasking Portal');
  await expect(page.locator('main')).toContainText('Please confirm the authorized recipients.');
  await page.getByRole('button', { name: 'Send additional information' }).click();
  await expect(page.locator('.context-bar')).toContainText('Awaiting validation');
});
test('all five intake reviews are required and acceptance is not mission approval', async ({ page }) => {
  await page.goto('/#portal');
  await page.getByRole('button', { name: 'Submit emergency request' }).click();
  await space(page, 'Tasking Desk Tasking Operations Console');
  const accept = page.getByRole('button', { name: 'Accept and validate request' });
  await expect(accept).toBeDisabled();
  await page.getByLabel('Request completeness', { exact: true }).check();
  await expect(accept).toBeDisabled();
  await reviewIntake(page);
  await expect(accept).toBeEnabled();
  await accept.click();
  await expect(page.locator('.context-bar')).toContainText('Ready for planning');
  await expect(page.locator('main')).toContainText('Accepted by Tasking Operator');
  await expect(accept).toBeDisabled();
});

test('planning exposes raw windows and source facts without pre-assessing the operators decision', async ({ page }) => {
  await page.goto('/#portal');
  await page.getByRole('button', { name: 'Submit emergency request' }).click();
  await space(page, 'Tasking Desk Tasking Operations Console');
  await reviewIntake(page);
  await page.getByRole('button', { name: 'Accept and validate request' }).click();
  await space(page, 'OrbitPlan Mission Planning System');
  await page.getByRole('button', { name: 'Open planning worksheet' }).click();
  await page.getByText('Open detailed access timeline', { exact: true }).click();
  const firstDay = page.getByRole('region', { name: 'Observation windows 2026-07-14' });
  const nextDay = page.getByRole('region', { name: 'Observation windows 2026-07-15' });
  await expect(firstDay.locator('.gantt-row')).toHaveCount(4);
  await expect(nextDay.locator('.gantt-row')).toHaveCount(1);
  await expect(firstDay.locator('[data-opportunity="OPP-7712"]')).toContainText('14:12:00–14:12:38');
  await expect(firstDay.locator('[data-opportunity="OPP-7712"]')).toContainText('Not reviewed');
  await expect(firstDay.locator('[data-opportunity="OPP-7710"] .gantt-assessment')).not.toContainText('Blocked');
  await expect(firstDay.locator('[data-opportunity="OPP-7711"] .gantt-assessment')).not.toContainText('78%');
  await expect(nextDay.locator('.gantt-assessment')).not.toContainText('Earliest delivery');
  await expect(nextDay).toContainText('Overnight gap omitted');
  const geometry = await firstDay.locator('[data-opportunity="OPP-7712"] .gantt-track').evaluate(track => {
    const acquisition = track.querySelector('.gantt-bar')!.getBoundingClientRect();
    const contact = track.querySelector('.gantt-contact')!.getBoundingClientRect();
    return { width: acquisition.width, fraction: acquisition.width / track.getBoundingClientRect().width, separateLanes: acquisition.bottom < contact.top };
  });
  expect(geometry.width).toBeGreaterThan(3);
  expect(geometry.fraction).toBeLessThan(0.1);
  expect(geometry.separateLanes).toBe(true);
});

test('map-led source study requires an explicit persistent human assessment before assignment', async ({ page, request }) => {
    await page.goto('/#portal');
    await page.getByRole('button', { name: 'Submit emergency request' }).click();
    await space(page, 'Tasking Desk Tasking Operations Console');
    await reviewIntake(page);
    await page.getByRole('button', { name: 'Accept and validate request' }).click();
    await space(page, 'OrbitPlan Mission Planning System');
    await expect(page.getByRole('region', { name: 'Area of interest map' })).toBeVisible();
    await expect(page.locator('.access-result')).toHaveCount(5);
    await page.getByLabel('Instrument filter', { exact: true }).selectOption('OPTICAL');
    await expect(page.locator('.access-result')).toHaveCount(4);
    await page.getByLabel('Acquisition through', { exact: true }).fill('2026-07-14');
    await expect(page.locator('.access-result')).toHaveCount(3);
    await page.getByRole('button', { name: 'Clear search filters', exact: true }).click();
    await expect(page.locator('.access-result')).toHaveCount(5);
    await page.getByRole('button', { name: 'Zoom in on area map', exact: true }).click();
    await expect(page.locator('.planning-map svg')).toHaveAttribute('data-zoom', '12');
    await page.getByRole('button', { name: 'Fit AOI', exact: true }).click();
    await expect(page.locator('.planning-map svg')).toHaveAttribute('data-zoom', '11');
    await expect(page.locator('.planning-map svg')).toHaveAttribute('data-aoi', 'AOI-ATTICA-01');
    await page.getByRole('button', { name: 'Open planning worksheet', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Open planning worksheet', exact: true })).toBeDisabled();
    await page.getByRole('radio', { name: 'Select OPT-02', exact: true }).check();
    await expect(page.getByRole('button', { name: 'Assign selected opportunity', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Record operator assessment', exact: true })).toBeDisabled();
    await reviewWindow(page, 'OPT-02', 'GP-99182');
    const saved = await (await request.get('/api/snapshot')).json();
    expect(saved.state.selectedOpportunityId).toBeNull();
    expect(saved.state.bookedPassId).toBeNull();
    expect(saved.manualPlanning.assessments[0].disposition).toBe('retain');
    await page.reload();
    await advanced(page);
    await page.getByRole('radio', { name: 'Select OPT-02', exact: true }).check();
    await expect(page.locator('.planning-review')).toContainText('Retained by planner');
    await expect(page.getByLabel('Planning rationale', { exact: true })).toHaveValue(/Orbit, forecast/);
    await expect(page.getByRole('button', { name: 'Assign selected opportunity', exact: true })).toBeEnabled();
});

test('satellite click opens shared globe at the same clock, activity previews are read-only', async ({ page, request }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/#planner');
  await advanced(page);
  const before = await (await request.get('/api/snapshot')).json();
  await page.getByRole('button', { name: 'Show OPT-02 on globe', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Satellite activity globe' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.mission-globe-stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  await expect(dialog.locator('.mission-globe-stage')).toHaveAttribute('data-time', before.state.clock);
  await expect(dialog.locator('canvas')).toBeVisible();
  await expect(dialog.locator('.globe-label.request')).toBeHidden();
  await expect(dialog.locator('.globe-art-error')).toHaveCount(0);
  await expect(dialog.locator('.globe-activity')).toContainText('Candidate — not assigned');
  await expect(dialog.getByTestId('acquisition-countdown')).toContainText('00:12:00');
  await expect(dialog.getByTestId('contact-countdown')).toContainText('00:18:42');
  await expect(dialog.locator('.globe-selected-identity')).toContainText('Selected spacecraft · OPT-02');
  await dialog.getByRole('button', { name: 'View OPT-02 at acquisition time', exact: true }).click();
  await expect(dialog.locator('.mission-globe-stage')).toHaveAttribute('data-time', '2026-07-14T14:12:00.000Z');
  await expect(dialog).toContainText('Time preview — not execution');
  await expect(dialog).toContainText('38.08000°');
  await expect(dialog).toContainText('23.75000°');
  await expect(dialog.getByTestId('acquisition-countdown')).toContainText('00:00:38');
  await expect(dialog.getByTestId('contact-countdown')).toContainText('00:06:42');
  await expect(dialog.getByTestId('acquisition-countdown')).toContainText('Ground separation to target now: 0 km');
  await expect(dialog.getByRole('button', { name: 'Selected spacecraft OPT-02', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Selected spacecraft OPT-02', exact: true }).click();
  await expect(dialog.locator('.mission-globe-stage')).toHaveAttribute('data-time', '2026-07-14T14:12:00.000Z');
  await dialog.getByLabel('Globe spacecraft', { exact: true }).selectOption('OPT-01');
  await expect(dialog.locator('.globe-activity').filter({ hasText: 'Scheduled activity' })).toContainText('AR-1739');
  await dialog.getByLabel('Globe spacecraft', { exact: true }).selectOption('OPT-04');
  await dialog.getByRole('button', { name: 'View OPT-04 at acquisition time', exact: true }).click();
  await expect(dialog.locator('.mission-globe-stage')).toHaveAttribute('data-time', '2026-07-15T12:50:00.000Z');
  await expect(dialog.getByRole('button', { name: 'Selected spacecraft OPT-04', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'View OPT-04 at contact opening', exact: true }).click();
  await expect(dialog.locator('.mission-globe-stage')).toHaveAttribute('data-time', '2026-07-15T12:56:42.000Z');
  await expect(dialog.locator('.globe-selected-identity')).toContainText('Same spacecraft');
  await expect(dialog.locator('.mission-globe-stage')).toHaveAttribute('data-satellite', 'OPT-04');
  await expect(dialog.getByRole('button', { name: 'Selected spacecraft OPT-04', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Return to operational time', exact: true }).click();
  await expect(dialog.locator('.mission-globe-stage')).toHaveAttribute('data-time', before.state.clock);
  await dialog.getByRole('button', { name: 'Close globe', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const after = await (await request.get('/api/snapshot')).json();
  expect(after.state).toEqual(before.state);
  expect(errors).toEqual([]);
  await space(page, 'Customer Tasking Customer Tasking Portal');
  await page.getByRole('button', { name: 'Submit emergency request' }).click();
  await page.getByRole('button', { name: 'Pause clock', exact: true }).click();
  await space(page, 'OrbitPlan Mission Planning System');
  await page.getByLabel('Operational clock speed').selectOption('30');
  await expect(page.getByLabel('Operational clock speed')).toHaveValue('30');
  await page.getByRole('button', { name: 'Show OPT-02 on globe', exact: true }).click();
  await dialog.getByRole('button', { name: 'Start operational clock', exact: true }).click();
  await expect.poll(async () => Date.parse(await dialog.locator('.mission-globe-stage').getAttribute('data-time') ?? '')).toBeGreaterThan(Date.parse(before.state.clock));
  await dialog.getByRole('button', { name: 'Pause operational clock', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Start operational clock', exact: true })).toBeVisible();
  const paused = await (await request.get('/api/snapshot')).json();
  await expect(dialog.locator('.mission-globe-stage')).toHaveAttribute('data-time', paused.state.clock);
  expect(paused.state.phase).toBe('submitted');
  expect(paused.state.audit.some((event: { action: string }) => event.action === 'Acquisition completed')).toBe(false);
  await dialog.getByRole('button', { name: 'Close globe', exact: true }).click();
});
