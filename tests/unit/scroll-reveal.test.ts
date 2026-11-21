import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ScrollReveal } from '@/components/shared/scroll-reveal';
import { getEffectiveThreshold, shouldArmReveal } from '@/hooks/use-in-view';

describe('ScrollReveal SSR output', () => {
  it('renders visible markup without reveal-hidden or animation styles', () => {
    const html = renderToString(
      createElement(
        ScrollReveal,
        { className: 'custom-section', delay: 150 },
        createElement('p', null, 'Pricing content')
      )
    );

    expect(html).toContain('data-scroll-reveal="visible"');
    expect(html).toContain('class="custom-section"');
    expect(html).not.toContain('reveal-hidden');
    expect(html).not.toContain('reveal-visible');
    expect(html).not.toContain('animation-delay');
    expect(html).toContain('Pricing content');
  });

  it('supports custom wrapper elements on SSR', () => {
    const html = renderToString(
      createElement(
        ScrollReveal,
        { as: 'section', className: 'featured' },
        'Section body'
      )
    );

    expect(html).toMatch(
      /^<section[^>]*data-scroll-reveal="visible"[^>]*>Section body<\/section>$/
    );
  });
});

describe('shouldArmReveal', () => {
  const belowFoldInput = {
    prefersReducedMotion: false,
    hasIntersectionObserver: true,
    hasFocusWithin: false,
    isHashTarget: false,
    rectTop: 900,
    viewportHeight: 800,
  };

  it('arms reveal only for elements strictly below the viewport', () => {
    expect(shouldArmReveal(belowFoldInput)).toBe(true);
    expect(shouldArmReveal({ ...belowFoldInput, rectTop: 800 })).toBe(true);
  });

  it('keeps elements already in or above the viewport visible', () => {
    expect(shouldArmReveal({ ...belowFoldInput, rectTop: 799 })).toBe(false);
    expect(shouldArmReveal({ ...belowFoldInput, rectTop: 0 })).toBe(false);
    expect(shouldArmReveal({ ...belowFoldInput, rectTop: -450 })).toBe(false);
  });

  it('keeps elements above or within an initial hash target viewport visible', () => {
    expect(
      shouldArmReveal({
        ...belowFoldInput,
        rectTop: 1200,
        hashTargetTop: 3000,
      })
    ).toBe(false);
    expect(
      shouldArmReveal({
        ...belowFoldInput,
        rectTop: 3799,
        hashTargetTop: 3000,
      })
    ).toBe(false);
    expect(
      shouldArmReveal({
        ...belowFoldInput,
        rectTop: 3800,
        hashTargetTop: 3000,
      })
    ).toBe(true);
  });

  it('keeps content visible when reduced motion, focus, hash target, or missing APIs apply', () => {
    expect(
      shouldArmReveal({ ...belowFoldInput, prefersReducedMotion: true })
    ).toBe(false);
    expect(
      shouldArmReveal({ ...belowFoldInput, hasIntersectionObserver: false })
    ).toBe(false);
    expect(shouldArmReveal({ ...belowFoldInput, hasFocusWithin: true })).toBe(
      false
    );
    expect(shouldArmReveal({ ...belowFoldInput, isHashTarget: true })).toBe(
      false
    );
    expect(shouldArmReveal({ ...belowFoldInput, viewportHeight: 0 })).toBe(
      false
    );
  });
});

describe('getEffectiveThreshold', () => {
  it('preserves normal thresholds for viewport-sized elements', () => {
    expect(getEffectiveThreshold(0.1, 400, 800)).toBe(0.1);
  });

  it('caps threshold for tall elements and falls back to 0 for extreme heights', () => {
    expect(getEffectiveThreshold(0.25, 4000, 800)).toBeCloseTo(0.1, 5);
    expect(getEffectiveThreshold(0.15, 60000, 600)).toBe(0);
  });

  it('clamps out-of-range thresholds into [0, 1]', () => {
    expect(getEffectiveThreshold(-0.5, 400, 800)).toBe(0);
    expect(getEffectiveThreshold(2, 100, 800)).toBe(1);
  });
});
