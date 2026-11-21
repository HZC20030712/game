import { expect, test, type Locator, type Page } from '@playwright/test';

async function expectFocusInside(dialog: Locator) {
  await expect
    .poll(() =>
      dialog.evaluate((element) => element.contains(document.activeElement))
    )
    .toBe(true);
}

for (const touch of [false, true]) {
  test.describe(`mobile navigation with ${touch ? 'touch' : 'mouse and keyboard'}`, () => {
    test.use({
      viewport: { width: 390, height: 844 },
      isMobile: touch,
      hasTouch: touch,
    });

    async function openMenu(page: Page) {
      const trigger = page.getByTestId('mobile-nav-toggle');
      if (touch) {
        await trigger.tap();
      } else {
        await trigger.focus();
        await page.keyboard.press('Enter');
      }
      await expect(page.getByTestId('mobile-navigation')).toBeVisible();
      await expect(page.getByTestId('mobile-nav-close')).toBeFocused();
    }

    test('contains focus and restores it after Escape or the close button', async ({
      page,
    }) => {
      await page.goto('/');
      await openMenu(page);
      const dialog = page.getByTestId('mobile-navigation');
      const trigger = page.getByTestId('mobile-nav-toggle');

      for (const key of ['Shift+Tab', 'Tab']) {
        for (let step = 0; step < 20; step++) {
          await page.keyboard.press(key);
          await expectFocusInside(dialog);
        }
      }

      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(trigger).toBeFocused();

      await openMenu(page);
      const close = page.getByTestId('mobile-nav-close');
      if (touch) await close.tap();
      else await close.click();
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    });

    test('operates groups by keyboard and closes after navigation without button warnings', async ({
      page,
    }) => {
      const warnings: string[] = [];
      page.on('console', (message) => {
        if (
          ['warning', 'error'].includes(message.type()) &&
          /nativeButton|Base UI.*button|hydrat/i.test(message.text())
        ) {
          warnings.push(message.text());
        }
      });
      await page.goto('/');
      await openMenu(page);
      await expect(page.getByTestId('mobile-nav-fallback')).toHaveCount(0);
      const dialog = page.getByTestId('mobile-navigation');
      const group = dialog.getByTestId('mobile-nav-group-pages');
      await group.focus();
      await page.keyboard.press('Enter');
      await expect(group).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Space');
      await expect(group).toHaveAttribute('aria-expanded', 'false');
      await page.keyboard.press('Enter');
      await expect(group).toHaveAttribute('aria-expanded', 'true');
      await dialog.locator('a[href="/about"]').click();
      await expect(page).toHaveURL(/\/about\/?$/);
      await expect(dialog).toBeHidden();
      await openMenu(page);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      expect(warnings).toEqual([]);
    });

    test('keeps login and registration routes reachable', async ({ page }) => {
      for (const [testId, pathname] of [
        ['mobile-nav-login-trigger', '/auth/login'],
        ['mobile-nav-signup-link', '/auth/register'],
      ]) {
        await page.goto('/');
        await openMenu(page);
        await page.getByTestId(testId).click();
        await expect(page).toHaveURL((url) => url.pathname === pathname);
        await expect(page.getByTestId('mobile-navigation')).toBeHidden();
      }
    });

    test('dismisses the modal at the desktop breakpoint and can reopen', async ({
      page,
    }) => {
      await page.goto('/');
      await openMenu(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      await expect(page.getByTestId('mobile-navigation')).toBeHidden();
      await page.setViewportSize({ width: 390, height: 844 });
      await openMenu(page);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('mobile-navigation')).toBeHidden();
      await expect(page.getByTestId('mobile-nav-toggle')).toBeFocused();
    });
  });
}

test.describe('mobile navigation without JavaScript', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    javaScriptEnabled: false,
  });

  test('renders brand link and native details navigation on narrow viewports', async ({
    page,
  }) => {
    await page.goto('/about');

    const fallback = page.getByTestId('mobile-nav-fallback');
    await expect(fallback).toBeVisible();
    await expect(page.getByTestId('mobile-nav-toggle')).toHaveCount(0);

    const brandLink = fallback.locator('a[href="/"]');
    await expect(brandLink).toBeVisible();

    const toggle = fallback.getByTestId('mobile-nav-fallback-toggle');
    const menu = fallback.getByTestId('mobile-nav-fallback-menu');
    await expect(toggle).toBeVisible();
    await expect(menu).toBeHidden();

    await toggle.click();
    await expect(menu).toBeVisible();

    for (const href of [
      '/pricing',
      '/blog',
      '/about',
      '/auth/login',
      '/auth/register',
    ]) {
      await expect(menu.locator(`a[href="${href}"]`)).toBeVisible();
    }

    await menu.locator('a[href="/pricing"]').click();
    await expect(page).toHaveURL(/\/pricing\/?$/);

    await page
      .getByTestId('mobile-nav-fallback')
      .locator('a[href="/"]')
      .click();
    await expect(page).toHaveURL(/\/$/);

    const homeFallback = page.getByTestId('mobile-nav-fallback');
    await homeFallback.getByTestId('mobile-nav-fallback-toggle').click();
    const homeMenu = homeFallback.getByTestId('mobile-nav-fallback-menu');
    await expect(homeMenu).toBeVisible();
    await homeMenu.locator('a[href="/auth/login"]').click();
    await expect(page).toHaveURL(/\/auth\/login\/?$/);
  });
});
