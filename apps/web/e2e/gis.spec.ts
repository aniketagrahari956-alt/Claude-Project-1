import path from 'node:path';
import { expect, test } from '@playwright/test';
import { api, createProject, registerViaApi } from './helpers';

const SAMPLES = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../samples');

test('import GeoJSON on the GIS map and get 3D scene objects', async ({ page }) => {
  await page.goto('/');
  await registerViaApi(page);
  const { envId } = await createProject(page, 'GIS City');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`/map?env=${envId}`);
  await expect(page.getByTestId('map')).toBeVisible();

  // invalid file is rejected with a readable message
  await page.getByTestId('gis-import-open').click();
  await page.getByTestId('gis-file').setInputFiles({ name: 'bad.geojson', mimeType: 'application/geo+json', buffer: Buffer.from('{"type":"Feature"}') });
  await page.getByTestId('gis-import-submit').click();
  await expect(page.getByTestId('gis-error')).toBeVisible();

  await page.getByTestId('gis-file').setInputFiles(path.join(SAMPLES, 'demo-district.geojson'));
  await page.getByTestId('gis-import-submit').click();
  await expect(page.getByTestId('gis-layers')).toContainText('demo-district');
  await expect(page.getByTestId('gis-layers')).toContainText('101 features');

  const { objects } = await api<{ objects: { type: string }[] }>(page.request, page, 'GET', `/environments/${envId}/objects`);
  const count = (t: string) => objects.filter((o) => o.type === t).length;
  expect(count('BUILDING')).toBe(60);
  expect(count('ROAD')).toBe(10);
  expect(count('TREE')).toBe(30);
  expect(count('ZONE')).toBe(1);

  // elevation grid becomes terrain
  await page.getByTestId('gis-import-open').click();
  await page.getByTestId('gis-file').setInputFiles(path.join(SAMPLES, 'elevation.asc'));
  await page.getByTestId('gis-import-submit').click();
  await expect(page.getByTestId('gis-layers')).toContainText('terrain');

  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/map.png' });

  // the 3D editor shows the imported district
  await page.goto(`/workspace/${envId}`);
  await expect(page.getByTestId('object-count')).toHaveText('101 obj');
  await page.waitForTimeout(2000);
  await page.screenshot({ path: 'test-results/editor-gis.png' });
  expect(errors).toEqual([]);
});
