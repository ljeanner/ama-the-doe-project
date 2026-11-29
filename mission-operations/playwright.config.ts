import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:5197',
    trace: 'retain-on-failure',
    launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
    ...devices['Desktop Chrome'],
  },
  webServer: {
    command: 'npm run build && node --import tsx scripts/browser-server.ts',
    url: 'http://127.0.0.1:5197',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
