import type { Page, Route } from '@playwright/test';
import { CORS_HEADERS, resolveApi } from './api-routes.js';
import { expect, test } from './test.js';

// Regressions of the state machines in docs/state-machines.md (front, issues #48 to #50).

function apiError(route: Route) {
  return route.fulfill({
    status: 500,
    contentType: 'application/json',
    headers: CORS_HEADERS,
    body: JSON.stringify({
      error: { code: 'INTERNAL_ERROR', message: 'boom', details: null, requestId: 'test' },
    }),
  });
}

// Answers like the mocked API, after `ms`.
function delayed(ms: number) {
  return async (route: Route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    const { status, body } = resolveApi(new URL(route.request().url()));
    await route.fulfill({
      status,
      contentType: 'application/json',
      headers: CORS_HEADERS,
      body: JSON.stringify(body),
    });
  };
}

// Counts the failed answers of a route, so a test can wait for the app's own retry to give up.
function failing(page: Page, pattern: RegExp) {
  let failures = 0;
  void page.route(pattern, async (route) => {
    failures += 1;
    await apiError(route);
  });
  return () => failures;
}

test.describe('stale or provisional data (#48)', () => {
  test('a metric switch never labels the previous numbers with the new metric', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: /^Brasil: 300\.000 casos/ })).toBeVisible();
    await page.route(/\/countries\?metric=deaths/, delayed(1500));

    await page.getByRole('radio', { name: 'Mortes' }).click();

    // While the deaths list loads, the cases totals are not called deaths.
    await expect(page.getByRole('status', { name: 'Carregando países' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Brasil: 300\.000 mortes/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Brasil: 6\.000 mortes/ })).toBeVisible();
    await expect(page.getByRole('status', { name: 'Carregando países' })).toHaveCount(0);
  });

  test('a failed retry of the reference data keeps the data already shown', async ({ page }) => {
    await page.route(/\/countries\/BRA\/timeseries\?.*granularity=day/, apiError);
    await page.goto('/paises/BRA');
    const cumulative = page.getByRole('region', { name: 'Crescimento acumulado' });
    await expect(cumulative.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
    await expect(page.getByText('Dados históricos até 09/03/2023')).toBeVisible();
    const metaFailures = failing(page, /\/api\/v1\/meta$/);

    await cumulative.getByRole('button', { name: 'Tentar de novo' }).click();

    // The retry refreshes /meta first; it fails (with the app's retry) and the cache is kept.
    await expect.poll(metaFailures, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    await expect(page.getByText('Não foi possível carregar a data de referência')).toHaveCount(0);
    await expect(page.getByText('Dados históricos até 09/03/2023')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Por tempo' })).not.toContainText(
      'Não foi possível',
    );
  });
});

test.describe('a failed chunk stays in its area (#49)', () => {
  test('the popup shows an error and the rest of the page keeps working', async ({ page }) => {
    let aborted = 0;
    await page.route(/country-sparkline-[\w-]+\.js$/, async (route) => {
      if (aborted === 0) {
        aborted += 1;
        await route.abort();
        return;
      }
      await route.continue();
    });
    await page.goto('/');

    await page.getByRole('button', { name: /^Brasil: 300\.000 casos/ }).click();

    const popup = page.locator('.leaflet-popup');
    await expect(popup.getByRole('alert')).toContainText(
      'Não foi possível carregar a série do país.',
    );
    await expect(page.getByRole('region', { name: 'Geral' })).toBeVisible();
    await expect(page.getByText('Dados históricos até 09/03/2023')).toBeVisible();

    await popup.getByRole('button', { name: 'Tentar de novo' }).click();

    await expect(popup.getByRole('alert')).toHaveCount(0);
    await expect(popup.getByRole('figure')).toBeVisible();
  });

  test('a failed page chunk keeps the layout and the source attribution', async ({ page }) => {
    await page.route(/about-page-[\w-]+\.js$/, (route) => route.abort());
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Geral' })).toBeVisible();

    await page.getByRole('link', { name: 'Sobre' }).first().click();

    await expect(page.getByRole('alert')).toContainText('Não foi possível carregar a página.');
    await expect(page.getByRole('contentinfo')).toContainText('Fonte:');
    await page.goBack();
    await expect(page.getByRole('region', { name: 'Geral' })).toBeVisible();
  });
});

test.describe('navigation (#50)', () => {
  test('selecting the open country again never stacks history entries', async ({ page }) => {
    await page.goto('/');
    const brazil = page.getByRole('button', { name: /^Brasil: 300\.000 casos/ });
    await brazil.click();
    await expect(page).toHaveURL(/\/paises\/BRA$/);

    await brazil.click();
    await brazil.focus();
    await page.keyboard.press('Enter');
    const search = page.getByRole('combobox', { name: 'Buscar país' });
    await search.fill('brasil');
    await search.press('Enter');
    await page
      .getByRole('region', { name: /^Top 10/ })
      .getByRole('link', { name: 'Brasil' })
      .click();
    await expect(page.locator('.leaflet-popup')).toContainText('Brasil');

    await page.goBack();

    await expect(page).toHaveURL(/\/$/);
  });
});
