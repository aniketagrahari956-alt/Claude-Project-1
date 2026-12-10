import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

/** Applies migrations to the test database once before the suite. */
export default function setup() {
  const envFile = path.resolve(import.meta.dirname, '../.env');
  let url = process.env.TEST_DATABASE_URL;
  if (!url && existsSync(envFile)) {
    url = /^TEST_DATABASE_URL=(.*)$/m.exec(readFileSync(envFile, 'utf8'))?.[1];
  }
  url ??= 'postgresql://dt:dt@localhost:5432/digitaltwin_test?schema=public';
  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
