import { defineConfig, devices } from '@playwright/test';
// CHROMIUM lets a machine with a preinstalled browser skip `playwright install`.
const launchOptions = { executablePath: process.env.CHROMIUM || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }, db = process.env.E2E_DATABASE_URL;
export default defineConfig({
  testDir: 'e2e', timeout: 150_000, expect: { timeout: 20_000 }, workers: 2, fullyParallel: true, retries: process.env.CI ? 1 : 0, reporter: [['list']],
  use: { baseURL: 'http://localhost:4173', launchOptions, contextOptions: { reducedMotion: 'reduce' }, trace: 'retain-on-failure' },
  projects: [
    { name: 'demo', testMatch: 'demo.spec.ts', use: { viewport: { width: 940, height: 560 } } },
    { name: 'phone', testMatch: 'phone.spec.ts', use: { ...devices['Pixel 7'], launchOptions } },
    ...(db ? [{ name: 'server', testMatch: 'server.spec.ts', use: { ...devices['Pixel 7'], launchOptions, baseURL: 'http://localhost:4174' } }] : []),
  ],
  webServer: [
    { command: 'npx vite build --logLevel error && npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', timeout: 60_000, reuseExistingServer: !process.env.CI },
    ...(db ? [
      { command: 'npm run migrate -w @kshetra/api && npm run seed -w @kshetra/api && npm start -w @kshetra/api', cwd: '../..', url: 'http://localhost:8099/healthz', timeout: 90_000, env: { DATABASE_URL: db, JWT_SECRET: 'only-for-browser-tests-0123456789abcdef', SEED_PASSWORD: 'browser-tests', PORT: '8099', CORS_ORIGINS: 'http://localhost:4174' } },
      { command: 'npx vite build --outDir dist-server --logLevel error && npx vite preview --outDir dist-server --port 4174 --strictPort', url: 'http://localhost:4174', timeout: 60_000, env: { VITE_API_URL: 'http://localhost:8099' } },
    ] : []),
  ],
});
