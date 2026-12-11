import { expect, test } from '@playwright/test';
import { api, createProject, registerViaApi } from './helpers';

test('place, edit, undo, save and reload objects in the 3D editor', async ({ page }) => {
  await page.goto('/');
  await registerViaApi(page);
  const { envId } = await createProject(page);

  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`/workspace/${envId}`);
  const canvas = page.locator('[data-testid="viewport"] canvas');
  await expect(canvas).toBeVisible();
  await expect(page.getByTestId('object-count')).toHaveText('0 obj');
  await page.waitForTimeout(1500); // terrain + first frames

  // place an office tower by clicking the centre of the terrain
  await page.getByTestId('tpl-office').click();
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId('object-count')).toHaveText('1 obj');
  await expect(page.getByTestId('inspector-name')).toHaveValue('Office tower');

  // place a tree (Shift keeps the place tool active), then undo it
  await page.getByTestId('tpl-tree').click();
  await page.mouse.click(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60);
  await expect(page.getByTestId('object-count')).toHaveText('2 obj');
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('object-count')).toHaveText('1 obj');
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('object-count')).toHaveText('2 obj');

  // rename the selected tree through the inspector
  const name = page.getByTestId('inspector-name');
  await name.fill('Old oak');
  await name.press('Enter');

  // draw a road with the pen tool
  await page.getByTestId('tool-road').click();
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.7);
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.7);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('object-count')).toHaveText('3 obj');

  await page.getByTestId('save').click();
  await expect(page.getByTestId('save')).toHaveText(/Saved/);

  const { objects } = await api<{ objects: { type: string; name: string; geometry: unknown[] | null }[] }>(page.request, page, 'GET', `/environments/${envId}/objects`);
  expect(objects.map((o) => o.type).sort()).toEqual(['BUILDING', 'ROAD', 'TREE']);
  expect(objects.find((o) => o.type === 'TREE')!.name).toBe('Old oak');
  expect(objects.find((o) => o.type === 'ROAD')!.geometry).toHaveLength(2);

  // reload: the scene comes back from the database
  await page.reload();
  await expect(page.getByTestId('object-count')).toHaveText('3 obj');
  await page.getByRole('button', { name: 'Outliner' }).click();
  await page.getByTestId('outliner').getByText('Old oak').click();
  await page.getByTestId('delete').click();
  await expect(page.getByTestId('object-count')).toHaveText('2 obj');
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save')).toHaveText(/Saved/);
  const after = await api<{ objects: unknown[] }>(page.request, page, 'GET', `/environments/${envId}/objects`);
  expect(after.objects).toHaveLength(2);

  await page.screenshot({ path: 'test-results/editor.png' });
  expect(errors).toEqual([]);
});
