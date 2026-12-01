import { expect, test } from './test.js';

test('opens the map with markers, the data banner and the global card', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByText('Dados históricos até 09/03/2023 · Fonte: API Ninjas')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Brasil:/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Geral' })).toContainText('Total: 1.000.000');
  await expect(page).toHaveTitle('Mapp — COVID-19');
});

test('clicking the Brazil marker opens the country', async ({ page }) => {
  await page.goto('/');

  await page.getByRole('button', { name: /^Brasil:/ }).click();

  await expect(page).toHaveURL(/\/paises\/BRA$/);
  await expect(page.getByRole('region', { name: 'Brasil' })).toContainText('300.000');
  await expect(page.locator('.leaflet-popup-content')).toContainText('Brasil');
});

test('clicking Greenland opens its sovereign country, Denmark', async ({ page }) => {
  await page.goto('/');
  const greenland = page.locator('path[data-iso3="GRL"]');
  await expect(greenland).toHaveAttribute('data-code', 'DNK');

  await greenland.click();

  await expect(page).toHaveURL(/\/paises\/DNK$/);
  await expect(page.getByRole('region', { name: 'Dinamarca' })).toBeVisible();
});

test('a marker can be selected with the keyboard', async ({ page }) => {
  await page.goto('/');

  await page.getByRole('button', { name: /^Índia:/ }).focus();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/paises\/IND$/);
});

test('a direct link keeps the whole popup inside the map', async ({ page }) => {
  // On a phone the map is shorter than twice the popup: centering the country is not enough.
  await page.setViewportSize({ width: 390, height: 844 });
  // The popup grows when the series arrives: make it land while the map is still flying.
  await page.route(/granularity=week/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await route.fallback();
  });
  await page.goto('/paises/BRA');
  const popup = page.locator('.leaflet-popup');
  await expect(popup.locator('svg.recharts-surface').first()).toBeVisible();

  // The flight to the country and the popup pan both have to finish.
  await expect(async () => {
    const map = await page.locator('.leaflet-container').boundingBox();
    const box = await popup.boundingBox();
    expect(map && box).toBeTruthy();
    expect(box!.y).toBeGreaterThanOrEqual(map!.y);
    expect(box!.y + box!.height).toBeLessThanOrEqual(map!.y + map!.height);
  }).toPass({ timeout: 5000 });
});
