import { expect, test, type Locator, type Page } from '@playwright/test';

interface DisplayMode {
  name: string;
  theme: 'light' | 'dark';
  colorScheme: 'light' | 'dark';
  forcedColors: 'none' | 'active';
}

const DISPLAY_MODES: DisplayMode[] = [
  {
    name: 'light mode',
    theme: 'light',
    colorScheme: 'light',
    forcedColors: 'none',
  },
  {
    name: 'dark mode',
    theme: 'dark',
    colorScheme: 'dark',
    forcedColors: 'none',
  },
  {
    name: 'forced-colors mode',
    theme: 'light',
    colorScheme: 'light',
    forcedColors: 'active',
  },
];

interface FocusIndicatorSnapshot {
  matchesFocusVisible: boolean;
  outlineStyle: string;
  outlineWidth: number;
  outlineOffset: number;
  outlineColor: string;
  backgroundColor: string;
}

async function readFocusSnapshot(
  locator: Locator
): Promise<FocusIndicatorSnapshot> {
  return locator.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return {
      matchesFocusVisible: element.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: Number.parseFloat(style.outlineWidth) || 0,
      outlineOffset: Number.parseFloat(style.outlineOffset) || 0,
      outlineColor: style.outlineColor,
      backgroundColor: style.backgroundColor,
    };
  });
}

async function expectVisibleKeyboardOutline(
  locator: Locator,
  unfocused: FocusIndicatorSnapshot
) {
  await expect(locator).toBeFocused();
  const focused = await readFocusSnapshot(locator);

  expect(focused.matchesFocusVisible).toBe(true);
  expect(focused.outlineStyle).not.toBe('none');
  expect(focused.outlineWidth).toBeGreaterThanOrEqual(2);
  expect(focused.outlineOffset).toBeGreaterThan(0);
  expect(focused.outlineColor).not.toBe('rgba(0, 0, 0, 0)');
  expect(focused.outlineColor).not.toBe('transparent');
  expect(
    focused.outlineStyle !== unfocused.outlineStyle ||
      focused.outlineWidth !== unfocused.outlineWidth
  ).toBe(true);
}

async function configureDisplayMode(page: Page, mode: DisplayMode) {
  await page.emulateMedia({
    colorScheme: mode.colorScheme,
    forcedColors: mode.forcedColors,
  });
  await page.addInitScript((theme) => {
    window.localStorage.setItem('theme', theme);
  }, mode.theme);
}

async function expectActiveDisplayMode(page: Page, mode: DisplayMode) {
  const state = await page.evaluate(() => ({
    hasDarkClass: document.documentElement.classList.contains('dark'),
    forcedColorsActive: window.matchMedia('(forced-colors: active)').matches,
  }));

  expect(state.hasDarkClass).toBe(mode.theme === 'dark');
  expect(state.forcedColorsActive).toBe(mode.forcedColors === 'active');
}

for (const mode of DISPLAY_MODES) {
  test.describe(`keyboard focus indicators in ${mode.name}`, () => {
    test('preserves visible focus outlines on active and inactive AI preset buttons', async ({
      page,
    }) => {
      await configureDisplayMode(page, mode);
      await page.goto('/ai#image-captioning');
      await page.waitForLoadState('networkidle');
      await expectActiveDisplayMode(page, mode);

      const activePreset = page.getByTestId('ai-caption-preset-0');
      const inactivePreset = page.getByTestId('ai-caption-preset-1');
      await expect(activePreset).toHaveAttribute('aria-pressed', 'true');
      await expect(inactivePreset).toHaveAttribute('aria-pressed', 'false');

      const unfocusedActive = await readFocusSnapshot(activePreset);
      const unfocusedInactive = await readFocusSnapshot(inactivePreset);

      // Focus the first preset, Tab to the second (inactive), then Shift+Tab
      // back to the first (active) so both are entered via keyboard navigation.
      await activePreset.focus();
      await page.keyboard.press('Tab');
      await expectVisibleKeyboardOutline(inactivePreset, unfocusedInactive);

      await page.keyboard.press('Shift+Tab');
      await expectVisibleKeyboardOutline(activePreset, unfocusedActive);
    });

    test('preserves visible focus outline on the login password visibility toggle', async ({
      page,
    }) => {
      await configureDisplayMode(page, mode);
      await page.goto('/auth/login');
      await page.waitForLoadState('networkidle');
      await expectActiveDisplayMode(page, mode);

      const passwordInput = page.locator('input[name="password"]');
      const passwordToggle = page.getByTestId('auth-login-password-toggle');
      await expect(passwordToggle).toBeVisible();

      const unfocusedToggle = await readFocusSnapshot(passwordToggle);

      await passwordInput.focus();
      await page.keyboard.press('Tab');
      await expectVisibleKeyboardOutline(passwordToggle, unfocusedToggle);
    });

    test('preserves visible focus outlines on the mobile menu trigger and close button', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await configureDisplayMode(page, mode);
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      await expectActiveDisplayMode(page, mode);

      const trigger = page.getByTestId('mobile-nav-toggle');
      await expect(trigger).toBeVisible();
      const unfocusedTrigger = await readFocusSnapshot(trigger);

      // Move off and back onto the mobile menu trigger via keyboard so Chromium
      // enters keyboard focus modality and matches :focus-visible.
      await trigger.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expectVisibleKeyboardOutline(trigger, unfocusedTrigger);

      await page.keyboard.press('Enter');
      const dialog = page.getByTestId('mobile-navigation');
      const closeButton = page.getByTestId('mobile-nav-close');
      await expect(dialog).toBeVisible();
      await expect(closeButton).toBeFocused();

      // Compare against an unfocused snapshot using Tab away and Shift+Tab back.
      await page.keyboard.press('Tab');
      const unfocusedClose = await readFocusSnapshot(closeButton);
      await page.keyboard.press('Shift+Tab');
      await expectVisibleKeyboardOutline(closeButton, unfocusedClose);

      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expectVisibleKeyboardOutline(trigger, unfocusedTrigger);
    });
  });
}
