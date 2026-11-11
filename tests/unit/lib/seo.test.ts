import { describe, expect, it, vi } from 'vitest';

vi.mock('@/config/website', () => ({
  websiteConfig: { metadata: { name: 'Example' }, social: {} },
}));
vi.mock('@/lib/locale', () => ({
  baseLocale: 'en',
  getLocale: () => 'zh',
  isLocalizedPath: (path: string) => path === '/blog',
  locales: ['en', 'zh'],
  localeConfig: { en: { hreflang: 'en' }, zh: { hreflang: 'zh-CN' } },
}));
vi.mock('@/lib/urls', () => ({
  getCanonicalUrlForLocale: (path: string, locale: string) =>
    `https://example.com${locale === 'zh' ? '/zh' : ''}${path}`,
  getOgImage: () => undefined,
  twitterHandleFromUrl: () => null,
}));

import { seo } from '@/lib/seo';

describe('paginated SEO metadata', () => {
  it('uses the same page for canonical, reciprocal alternates, social URLs and JSON-LD', () => {
    const head = seo('/blog', { title: 'Blog', search: '?page=2' });
    const canonical = 'https://example.com/zh/blog?page=2';
    expect(head.links).toEqual([
      { rel: 'canonical', href: canonical },
      {
        rel: 'alternate',
        hrefLang: 'en',
        href: 'https://example.com/blog?page=2',
      },
      { rel: 'alternate', hrefLang: 'zh-CN', href: canonical },
      {
        rel: 'alternate',
        hrefLang: 'x-default',
        href: 'https://example.com/blog?page=2',
      },
    ]);
    expect(head.meta).toContainEqual({
      property: 'og:url',
      content: canonical,
    });
    expect(head.meta).toContainEqual({
      name: 'twitter:url',
      content: canonical,
    });
    const graph = JSON.parse(head.scripts[0].children)['@graph'];
    expect(graph[2].url).toBe(canonical);
    expect(graph[2]['@type']).toBe('CollectionPage');
  });

  it('keeps the first page URLs free of pagination parameters', () => {
    const head = seo('/blog', { title: 'Blog' });
    expect(head.links[0].href).toBe('https://example.com/zh/blog');
    for (const link of head.links) expect(link.href).not.toContain('?');
  });
});
