import { expect, test, type Page } from '@playwright/test';
import { installPageHealthMonitor } from '../fixtures/page-health';

async function getScrollRevealOpacities(page: Page, selector?: string) {
  const targetSelector = selector
    ? `${selector} [data-scroll-reveal]`
    : '[data-scroll-reveal]';

  return page.locator(targetSelector).evaluateAll((elements) =>
    elements.map((element) => {
      const style = window.getComputedStyle(element);
      return {
        state: element.getAttribute('data-scroll-reveal'),
        opacity: style.opacity,
        animationName: style.animationName,
      };
    })
  );
}

test.describe('scroll-reveal progressive visibility', () => {
  test('keeps pricing and homepage scroll-reveal sections visible without JavaScript', async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();

    try {
      for (const path of ['/#pricing', '/']) {
        const response = await page.goto(path);
        expect(response?.ok(), `${path} should return 2xx`).toBeTruthy();

        const pricingSections = await getScrollRevealOpacities(
          page,
          '#pricing'
        );
        expect(pricingSections.length).toBeGreaterThan(0);
        for (const section of pricingSections) {
          expect(section.opacity).toBe('1');
        }

        const allSections = await getScrollRevealOpacities(page);
        expect(allSections.length).toBeGreaterThan(pricingSections.length);
        for (const section of allSections) {
          expect(section.opacity).toBe('1');
        }
      }
    } finally {
      await context.close();
    }
  });

  test('reveals below-fold sections on scroll without hydration errors', async ({
    page,
  }) => {
    const monitor = installPageHealthMonitor(page);

    const response = await page.goto('/');
    expect(response?.ok()).toBeTruthy();
    await page.waitForLoadState('networkidle');

    // Hydration arms below-fold sections for scroll-entry reveal.
    await expect(
      page.locator('[data-scroll-reveal="hidden"]').first()
    ).toBeAttached();

    // Scroll through pricing and FAQs and confirm they settle to full opacity.
    for (const sectionSelector of ['#pricing', '#faqs']) {
      const reveals = page.locator(`${sectionSelector} [data-scroll-reveal]`);
      const count = await reveals.count();
      expect(count).toBeGreaterThan(0);

      for (let i = 0; i < count; i++) {
        await reveals.nth(i).scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            reveals.nth(i).evaluate((el) => window.getComputedStyle(el).opacity)
          )
          .toBe('1');
      }
    }

    monitor.expectNoErrors('homepage scroll-reveal');
  });

  test('keeps anchor target and above-fold content visible on /#pricing load', async ({
    page,
  }) => {
    const monitor = installPageHealthMonitor(page);

    const response = await page.goto('/#pricing');
    expect(response?.ok()).toBeTruthy();
    await page.waitForLoadState('networkidle');

    const pricingSections = await getScrollRevealOpacities(page, '#pricing');
    expect(pricingSections.length).toBeGreaterThan(0);
    for (const section of pricingSections) {
      expect(section.opacity).toBe('1');
    }

    const inOrAboveViewportOpacities = await page
      .locator('[data-scroll-reveal]')
      .evaluateAll((elements) =>
        elements
          .filter((el) => el.getBoundingClientRect().top < window.innerHeight)
          .map((el) => window.getComputedStyle(el).opacity)
      );
    expect(inOrAboveViewportOpacities.length).toBeGreaterThan(0);
    for (const opacity of inOrAboveViewportOpacities) {
      expect(opacity).toBe('1');
    }

    monitor.expectNoErrors('pricing anchor load');
  });

  test('reveals hidden below-fold sections immediately on keyboard focus', async ({
    page,
  }) => {
    const monitor = installPageHealthMonitor(page);

    const response = await page.goto('/');
    expect(response?.ok()).toBeTruthy();
    await page.waitForLoadState('networkidle');

    const faqReveal = page.locator('#faqs [data-scroll-reveal]').nth(1);
    await expect(faqReveal).toHaveAttribute('data-scroll-reveal', 'hidden');

    const focusableTrigger = faqReveal.locator('button').first();
    await focusableTrigger.evaluate((button) => {
      (button as HTMLElement).focus({ preventScroll: true });
    });

    await expect(faqReveal).toHaveAttribute('data-scroll-reveal', 'visible');
    const opacity = await faqReveal.evaluate(
      (el) => window.getComputedStyle(el).opacity
    );
    expect(opacity).toBe('1');

    monitor.expectNoErrors('scroll-reveal keyboard focus');
  });

  test('keeps all sections immediately visible under prefers-reduced-motion', async ({
    browser,
  }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await context.newPage();
    const monitor = installPageHealthMonitor(page);

    try {
      const response = await page.goto('/');
      expect(response?.ok()).toBeTruthy();
      await page.waitForLoadState('networkidle');

      const allSections = await getScrollRevealOpacities(page);
      expect(allSections.length).toBeGreaterThan(0);
      for (const section of allSections) {
        expect(section.state).toBe('visible');
        expect(section.opacity).toBe('1');
        expect(section.animationName).toBe('none');
      }

      monitor.expectNoErrors('reduced-motion homepage');
    } finally {
      await context.close();
    }
  });
});
