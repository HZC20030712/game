import { useEffect, useRef, useState } from 'react';

export type ScrollRevealState = 'visible' | 'hidden' | 'revealed';

interface UseInViewOptions {
  threshold?: number;
  rootMargin?: string;
  once?: boolean;
}

export interface ShouldArmRevealInput {
  prefersReducedMotion: boolean;
  hasIntersectionObserver: boolean;
  hasFocusWithin: boolean;
  isHashTarget: boolean;
  rectTop: number;
  viewportHeight: number;
  hashTargetTop?: number | null;
}

export function shouldArmReveal({
  prefersReducedMotion,
  hasIntersectionObserver,
  hasFocusWithin,
  isHashTarget,
  rectTop,
  viewportHeight,
  hashTargetTop = null,
}: ShouldArmRevealInput): boolean {
  if (
    prefersReducedMotion ||
    !hasIntersectionObserver ||
    hasFocusWithin ||
    isHashTarget ||
    viewportHeight <= 0
  ) {
    return false;
  }

  const effectiveFoldY =
    hashTargetTop !== null
      ? Math.max(viewportHeight, hashTargetTop + viewportHeight)
      : viewportHeight;

  return rectTop >= effectiveFoldY;
}

export function getEffectiveThreshold(
  threshold: number,
  elementHeight: number,
  viewportHeight: number
): number {
  const clamped = Math.max(0, Math.min(1, threshold));
  if (clamped === 0 || elementHeight <= 0 || viewportHeight <= 0) {
    return clamped;
  }

  // Cap threshold relative to viewport height so tall sections always reveal.
  const maxSafeRatio = (viewportHeight * 0.5) / elementHeight;
  if (maxSafeRatio < 0.01) {
    return 0;
  }

  return Math.min(clamped, maxSafeRatio);
}

function getViewportHeight(): number {
  if (typeof window === 'undefined') {
    return 0;
  }
  return window.innerHeight || document.documentElement.clientHeight || 0;
}

function hasElementFocusWithin(el: HTMLElement): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  const active = document.activeElement;
  return Boolean(active && el.contains(active));
}

function getHashTargetElement(): HTMLElement | null {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !window.location.hash
  ) {
    return null;
  }

  let targetId: string;
  try {
    targetId = decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return null;
  }

  if (!targetId) {
    return null;
  }

  return document.getElementById(targetId);
}

function isElementInHashTarget(
  el: HTMLElement,
  target: HTMLElement | null = getHashTargetElement()
): boolean {
  if (!target) {
    return false;
  }

  return target === el || target.contains(el) || el.contains(target);
}

export function useInView<T extends HTMLElement = HTMLDivElement>({
  threshold = 0.1,
  rootMargin = '0px',
  once = true,
}: UseInViewOptions = {}) {
  const ref = useRef<T>(null);
  const [revealState, setRevealState] = useState<ScrollRevealState>('visible');

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof window === 'undefined') return;
    const el: T = node;

    const reducedMotionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const viewportHeight = getViewportHeight();
    const rect = el.getBoundingClientRect();
    const hashTarget = getHashTargetElement();
    const hashTargetTop = hashTarget
      ? hashTarget.getBoundingClientRect().top
      : null;

    const shouldArm = shouldArmReveal({
      prefersReducedMotion: reducedMotionQuery?.matches ?? false,
      hasIntersectionObserver: typeof IntersectionObserver === 'function',
      hasFocusWithin: hasElementFocusWithin(el),
      isHashTarget: isElementInHashTarget(el, hashTarget),
      rectTop: rect.top,
      viewportHeight,
      hashTargetTop,
    });

    if (!shouldArm) {
      setRevealState((current) => (current === 'hidden' ? 'visible' : current));
      return;
    }

    setRevealState('hidden');

    let rafId: number | null = null;
    let observerDisconnected = false;
    let listenersDetached = false;

    const effectiveThreshold = getEffectiveThreshold(
      threshold,
      rect.height,
      viewportHeight
    );

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;

        if (entry.isIntersecting) {
          setRevealState('revealed');
          if (once) {
            disconnectObserver();
            window.removeEventListener('hashchange', handleHashChange);
          }
        } else if (once && entry.boundingClientRect.bottom <= 0) {
          revealImmediately();
        } else if (!once) {
          setRevealState('hidden');
        }
      },
      { threshold: effectiveThreshold, rootMargin }
    );

    function disconnectObserver() {
      if (observerDisconnected) return;
      observerDisconnected = true;
      observer.disconnect();
    }

    function detachAll() {
      disconnectObserver();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (listenersDetached) return;
      listenersDetached = true;
      el.removeEventListener('focusin', handleFocusIn);
      el.removeEventListener('animationend', handleAnimationEnd);
      window.removeEventListener('hashchange', handleHashChange);
      reducedMotionQuery?.removeEventListener?.(
        'change',
        handleReducedMotionChange
      );
    }

    function revealImmediately() {
      setRevealState('visible');
      if (once) {
        detachAll();
      }
    }

    function handleFocusIn() {
      revealImmediately();
    }

    function handleAnimationEnd(event: AnimationEvent) {
      if (event.target !== el || event.animationName !== 'fade-up') return;
      revealImmediately();
    }

    function handleHashChange() {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const currentViewportHeight = getViewportHeight();
        if (
          isElementInHashTarget(el) ||
          (currentViewportHeight > 0 &&
            el.getBoundingClientRect().top < currentViewportHeight)
        ) {
          revealImmediately();
        }
      });
    }

    function handleReducedMotionChange(event: MediaQueryListEvent) {
      if (event.matches) {
        revealImmediately();
      }
    }

    el.addEventListener('focusin', handleFocusIn);
    el.addEventListener('animationend', handleAnimationEnd);
    window.addEventListener('hashchange', handleHashChange);
    reducedMotionQuery?.addEventListener?.('change', handleReducedMotionChange);
    observer.observe(el);

    return () => {
      detachAll();
    };
  }, [threshold, rootMargin, once]);

  return {
    ref,
    isInView: revealState !== 'hidden',
    revealState,
  };
}
