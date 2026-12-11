import { expect, test } from '@playwright/test';
import { api, createProject, registerViaApi } from './helpers';

test('register simulated and external sensors, ingest data, alert, analytics report', async ({ page }) => {
  await page.goto('/');
  await registerViaApi(page);
  const { envId, projectId } = await createProject(page, 'Monitor City');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`/monitoring?env=${envId}`);
  // simulated sensor
  await page.getByTestId('sensor-new').click();
  await page.getByTestId('sensor-name').fill('Roof temperature');
  await page.getByTestId('sensor-create').click();
  await expect(page.getByTestId('sensor-list')).toContainText('Roof temperature');
  await expect(page.getByTestId('sensor-detail')).toContainText('simulated data');
  await expect(page.getByTestId('sensor-detail').locator('svg path').first()).toBeVisible(); // 24 h backfill chart

  // external sensor with a high threshold
  await page.getByTestId('sensor-new').click();
  await page.getByTestId('sensor-name').fill('Gateway noise');
  await page.getByTestId('sensor-type').selectOption('NOISE');
  await page.getByRole('group', { name: 'Data source' }).getByRole('button', { name: /External device/ }).click();
  await page.getByLabel(/Alert above/).fill('80');
  await page.getByLabel(/Alert above/).blur();
  await page.getByTestId('sensor-create').click();
  const key = (await page.getByTestId('api-key').innerText()).trim();
  expect(key).toMatch(/^dtk_/);
  await page.getByRole('button', { name: 'Done' }).click();

  // device pushes a reading above the threshold → live value + alert
  const res = await page.request.post('/api/ingest/readings', { headers: { 'X-Sensor-Key': key }, data: { readings: [{ value: 91.5 }] } });
  expect(res.status()).toBe(202);
  await expect(page.getByTestId('sensor-value')).toContainText('91.50');
  await expect(page.getByTestId('alerts')).toContainText('Gateway noise');
  // bad key rejected
  const bad = await page.request.post('/api/ingest/readings', { headers: { 'X-Sensor-Key': 'dtk_wrong' }, data: { readings: [{ value: 1 }] } });
  expect(bad.status()).toBe(401);
  await page.screenshot({ path: 'test-results/monitoring.png' });

  // analytics page + CSV report
  await page.goto(`/analytics?project=${projectId}`);
  await expect(page.getByTestId('analytics')).toContainText('Sensor health');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('report-csv').click()]);
  const csv = await (await import('node:fs/promises')).readFile((await dl.path())!, 'utf8');
  expect(csv).toContain('notes,dataProvenance');
  expect(csv).toContain('Gateway noise,NOISE,EXTERNAL');
  await page.screenshot({ path: 'test-results/analytics.png' });

  const { alerts } = await api<{ alerts: { message: string }[] }>(page.request, page, 'GET', `/environments/${envId}/alerts?open=true`);
  expect(alerts.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
