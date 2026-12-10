import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { api, baseOrigin, createProject, registerViaApi } from './helpers';

const SAMPLES = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../samples');

test('configure, run, watch and stop a simulation on an imported road network', async ({ page }) => {
  await page.goto('/');
  await registerViaApi(page);
  const { envId } = await createProject(page, 'Sim City');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const imp = await page.request.post(`/api/environments/${envId}/gis/import`, {
    headers: { Origin: baseOrigin(page) },
    multipart: { file: { name: 'demo-district.geojson', mimeType: 'application/geo+json', buffer: readFileSync(path.join(SAMPLES, 'demo-district.geojson')) } },
  });
  expect(imp.status()).toBe(201);

  await page.goto(`/simulations?env=${envId}`);
  await page.getByTestId('sim-new').click();
  await page.getByTestId('sim-name').fill('Peak test');
  await page.getByTestId('sim-create').click();
  await expect(page.getByTestId('sim-configs')).toContainText('Peak test');
  await expect(page.getByText('Junctions')).toBeVisible();

  await page.getByTestId('sim-run').click();
  const live = page.getByTestId('live-run');
  await expect(live).toBeVisible();
  await live.getByRole('combobox', { name: 'Speed' }).selectOption('60');
  // vehicles appear and charts start drawing
  await expect.poll(async () => Number((await live.locator('[data-stat="Vehicles"] [data-stat-value]').innerText()).match(/\d+/)?.[0] ?? 0), { timeout: 20_000 }).toBeGreaterThan(0);
  await expect(live.getByText('Average speed (km/h)')).toBeVisible();
  await page.screenshot({ path: 'test-results/simulation.png' });

  await page.getByTestId('sim-stop-run').click();
  await expect(live.getByText('stopped')).toBeVisible();
  await page.getByRole('button', { name: /History/ }).click();
  await expect(page.getByRole('cell', { name: 'stopped' })).toBeVisible();

  const { simulations } = await api<{ simulations: { latestRun: { status: string; summary: Record<string, number> } }[] }>(page.request, page, 'GET', `/environments/${envId}/simulations`);
  expect(simulations[0]!.latestRun.status).toBe('STOPPED');
  expect(simulations[0]!.latestRun.summary['traffic.spawned']).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
