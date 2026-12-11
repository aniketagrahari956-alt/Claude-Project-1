import { expect, test } from '@playwright/test';

/**
 * Optional large-scene check. Prepare data with
 *   BENCH_KEEP_FOR=<email> npx tsx --env-file=.env apps/api/src/scripts/bench-scene.ts 20000
 * then run with PERF_ENV=<environment id> PERF_EMAIL=<email> PERF_PASSWORD=<password>.
 */
test('large scene chunk streaming', async ({ page }) => {
  test.skip(!process.env.PERF_ENV, 'set PERF_ENV to run');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/login');
  await page.request.post('/api/auth/login', { data: { email: process.env.PERF_EMAIL, password: process.env.PERF_PASSWORD }, headers: { Origin: 'http://localhost:3000' } });
  const t0 = Date.now();
  await page.goto('/workspace/' + process.env.PERF_ENV);
  await expect(page.getByText(/Streaming \d+ chunks/)).toBeVisible({ timeout: 30000 });
  await expect.poll(async () => Number((await page.getByTestId('object-count').innerText()).replace(/\D/g, '')), { timeout: 30000 }).toBeGreaterThan(1000);
  console.log('first chunks after', Date.now() - t0, 'ms; objects:', await page.getByTestId('object-count').innerText());
  await page.waitForTimeout(3000);
  const fps = await page.evaluate(() => new Promise<number>((res) => { let n = 0; const s = performance.now(); const f = () => { n++; if (performance.now() - s < 3000) requestAnimationFrame(f); else res(n / 3); }; requestAnimationFrame(f); }));
  console.log('objects loaded:', await page.getByTestId('object-count').innerText(), 'fps (swiftshader, software GL):', fps.toFixed(1));
  await page.screenshot({ path: 'test-results/perf.png' });
  expect(errors).toEqual([]);
});
