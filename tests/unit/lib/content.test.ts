import { describe, expect, it, vi } from 'vitest';
import { renderMarkdown } from '../../../scripts/lib/markdown';

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    const builder = {
      validator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock('@/config/website', () => ({
  websiteConfig: { blog: { paginationSize: 1 } },
}));
vi.mock('content-collections', () => {
  const doc = (slug: string, locale: string, date = '2026-01-01') => ({
    slug,
    locale,
    date,
    title: slug,
    description: 'Summary',
    category: 'test',
    image: '/image.png',
    _meta: { path: slug },
    markdown: { markup: `<p>${slug}-${locale}</p>` },
  });
  return {
    allBlogs: [
      doc('first', 'en'),
      doc('second', 'en', '2026-02-01'),
      doc('first', 'zh'),
    ],
    allPages: [doc('terms', 'en'), doc('terms', 'zh'), doc('privacy', 'en')],
    allChangelogs: [
      { ...doc('release', 'en'), published: true },
      { ...doc('release', 'zh'), published: true },
      { ...doc('draft', 'en'), published: false },
    ],
  };
});

import {
  getBlogPage,
  getBlogPost,
  getChangelog,
  getLegalPage,
} from '@/api/content';

// Invoke the handlers directly; the framework's transport is exercised in E2E.
const call = (fn: unknown, data: unknown) =>
  (fn as (context: { data: unknown }) => any)({ data });

describe('content delivery', () => {
  it('paginates locale-specific summaries without document bodies', () => {
    const first = call(getBlogPage, { page: 1, locale: 'en' });
    expect(first.totalPages).toBe(2);
    expect(first.posts[0].slug).toBe('second');
    expect(first.posts[0]).not.toHaveProperty('markdown');
    expect(first.posts[0]).not.toHaveProperty('content');
    expect(first.posts[0]).not.toHaveProperty('_meta');
    expect(call(getBlogPage, { page: 99, locale: 'en' }).currentPage).toBe(2);
    expect(call(getBlogPage, { page: 1, locale: 'zh' }).posts[0].locale).toBe(
      'zh'
    );
  });

  it('uses the explicit locale independently on each request', () => {
    for (const locale of ['en', 'zh', 'en']) {
      const result = call(getBlogPost, { slug: 'first', locale });
      expect(result.markdown.markup).toBe(`<p>first-${locale}</p>`);
      expect(result.alternateLocales).toEqual(['en', 'zh']);
      expect(result).not.toHaveProperty('_meta');
    }
  });

  it('preserves source-language fallback and missing documents', () => {
    expect(call(getBlogPost, { slug: 'second', locale: 'zh' }).locale).toBe(
      'en'
    );
    expect(call(getBlogPost, { slug: 'missing', locale: 'en' })).toBeNull();
    const page = call(getLegalPage, { slug: 'privacy', locale: 'zh' });
    expect(page.locale).toBe('en');
    expect(page.alternateLocales).toEqual(['en']);
  });

  it('returns only published releases in the requested locale', () => {
    for (const locale of ['en', 'zh']) {
      const result = call(getChangelog, { locale });
      expect(result).toHaveLength(1);
      expect(result[0].locale).toBe(locale);
      expect(result[0].slug).toBe('release');
      expect(result[0]).not.toHaveProperty('_meta');
    }
  });
});

describe('build-time Markdown rendering', () => {
  it('preserves GFM, trusted HTML, heading IDs and anchor links', async () => {
    const { markup } = await renderMarkdown(
      '## Example\n\n## Example\n\n~~old~~\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n<aside data-example="yes">Note</aside>'
    );
    expect(markup).toContain('id="example"');
    expect(markup).toContain('href="#example"');
    expect(markup).toContain('id="example-1"');
    expect(markup).toContain('<del>old</del>');
    expect(markup).toContain('<table>');
    expect(markup).toContain('<aside data-example="yes">Note</aside>');
  });
});
