import { expect, test } from '@playwright/test';
import { registerViaApi } from './helpers';

test('profile, organizations and admin gate', async ({ page }) => {
  await page.goto('/');
  await registerViaApi(page, 'Settings Person');
  await page.goto('/settings');
  await page.getByTestId('profile-name').fill('Renamed Person');
  await page.getByTestId('profile-save').click();
  await expect(page.getByText('Profile updated')).toBeVisible();

  await page.getByRole('button', { name: 'Organizations' }).click();
  await page.getByPlaceholder('New organization').fill('Campus Ops');
  await page.getByPlaceholder('New organization').press('Enter');
  await expect(page.getByText('Organization created')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Organization name' })).toHaveValue('Campus Ops');

  await page.getByRole('button', { name: 'Security & sessions' }).click();
  await expect(page.getByText('this device')).toBeVisible();

  await page.goto('/admin');
  await expect(page.getByText('Administrators only')).toBeVisible();
});
