// Runs in each test worker before any test module is imported.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const envFile = path.resolve(import.meta.dirname, '../.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!;
  }
}
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://dt:dt@localhost:5432/digitaltwin_test?schema=public';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123456';
process.env.SENSOR_SIMULATOR_ENABLED = 'false';
process.env.SCRYPT_COST_LOG2 = '12';
process.env.STORAGE_DIR = path.resolve(import.meta.dirname, '../.test-storage');
process.env.CORS_ORIGINS = 'http://localhost:3000';
