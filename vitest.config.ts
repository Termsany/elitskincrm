import { defineConfig, configDefaults } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolatedDb } from './scripts/test-db-guard.mjs';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: 'node',
    exclude: [...configDefaults.exclude, '**/.next/**', '**/out/**', 'backups/**'],
    // strips a DATABASE_URL that is not a disposable test database before any test file loads
    setupFiles: ['./tests/helpers/setup-db-guard.ts'],
    // several suites write real rows to the one test database (plans, notifications, merges): side by side they see
    // each other's rows and fail at random, so with a database the files run one after another
    fileParallelism: !isolatedDb().ok,
  },
  resolve: { alias: { '@': path.resolve(rootDir, 'src') } },
});
