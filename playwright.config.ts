import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default defineConfig({
  testMatch: '**/migration.spec.ts',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4175' },
  webServer: {
    command: 'npm run dev -- --port 4175 --strictPort',
    url: 'http://127.0.0.1:4175',
    env: { MIGRATION_QA_DATA: mkdtempSync(join(tmpdir(), 'migration-qa-')), MIGRATION_QA_REDIRECT_HOSTS: '' },
  },
});
