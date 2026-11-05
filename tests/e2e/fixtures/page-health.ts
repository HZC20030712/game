import { expect, type Page } from '@playwright/test';

export type LocaleMode = 'en' | 'zh';

export interface PageHealthMonitor {
  reset: () => void;
  expectNoErrors: (context: string) => void;
}

export function installPageHealthMonitor(page: Page): PageHealthMonitor {
  const errors: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`[console.error] ${message.text()}`);
    }
  });

  page.on('pageerror', (error) => {
    errors.push(`[pageerror] ${error.message}`);
  });

  return {
    reset: () => {
      errors.length = 0;
    },
    expectNoErrors: (context) => {
      expect(errors, `${context} should not log browser errors`).toEqual([]);
    },
  };
}

export function localizedPath(path: string, locale: LocaleMode) {
  if (locale === 'en') return path;
  return path === '/' ? '/zh' : `/zh${path}`;
}

export async function expectHealthyPage(
  page: Page,
  monitor: PageHealthMonitor,
  path: string,
  options: {
    expectedPath?: RegExp;
  } = {}
) {
  monitor.reset();

  const response = await page.goto(path);
  expect(response?.ok(), `${path} should return 2xx`).toBeTruthy();
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('body')).toBeVisible();

  if (options.expectedPath) {
    await expect(page).toHaveURL(options.expectedPath);
  } else {
    const expected =
      new URL(path, page.url()).pathname.replace(/\/$/, '') || '/';
    await expect
      .poll(() => new URL(page.url()).pathname.replace(/\/$/, '') || '/')
      .toBe(expected);
  }

  await page.waitForTimeout(100);
  monitor.expectNoErrors(path);
}
