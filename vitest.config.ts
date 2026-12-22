import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { projects: [
  { test: { name: 'core', include: ['packages/core/test/**/*.test.ts'] } },
  { test: { name: 'api', include: ['apps/api/test/**/*.test.ts'], testTimeout: 60000, hookTimeout: 120000 } },
] } });
