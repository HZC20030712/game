import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { getPaginatedPosts, getPostBySlug, getPostLocales } from '@/lib/blog';
import { getChangelogReleases } from '@/lib/changelog';
import { locales } from '@/lib/locale';
import { getPageBySlug, getPageLocales } from '@/lib/pages';

const localeSchema = z.enum(locales);

export const getBlogPage = createServerFn({ method: 'GET' })
  .validator(z.object({ page: z.number(), locale: localeSchema }))
  .handler(({ data }) => getPaginatedPosts(data.page, data.locale));

export const getBlogPost = createServerFn({ method: 'GET' })
  .validator(z.object({ slug: z.string(), locale: localeSchema }))
  .handler(({ data }) => {
    const post = getPostBySlug(data.slug, data.locale);
    if (!post) return null;
    const { _meta, ...document } = post;
    return { ...document, alternateLocales: getPostLocales(data.slug) };
  });

export const getLegalPage = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      slug: z.enum(['privacy', 'terms', 'cookie']),
      locale: localeSchema,
    })
  )
  .handler(({ data }) => {
    const page = getPageBySlug(data.slug, data.locale);
    if (!page) return null;
    const { _meta, ...document } = page;
    return { ...document, alternateLocales: getPageLocales(data.slug) };
  });

export const getChangelog = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: localeSchema }))
  .handler(({ data }) =>
    getChangelogReleases(data.locale).map(({ _meta, ...release }) => release)
  );
