import '@tanstack/react-start/server-only';
import { allBlogs } from 'content-collections';
import type { Blog } from 'content-collections';
import { websiteConfig } from '@/config/website';
import { baseLocale, getLocale, type Locale } from '@/lib/locale';

export type BlogPost = Blog & { locale: Locale; slug: string };

export type BlogSummary = Omit<BlogPost, 'markdown' | '_meta'>;

const DEFAULT_PAGE_SIZE = 6;

function getPageSize(): number {
  return websiteConfig.blog?.paginationSize ?? DEFAULT_PAGE_SIZE;
}

export function getSortedPosts(locale: Locale = getLocale()): BlogPost[] {
  return [...(allBlogs as BlogPost[])]
    .filter((p) => p.locale === locale)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export function getPostBySlug(
  slug: string,
  locale: Locale = getLocale()
): BlogPost | undefined {
  const posts = allBlogs as BlogPost[];
  return (
    posts.find((p) => p.slug === slug && p.locale === locale) ??
    posts.find((p) => p.slug === slug && p.locale === baseLocale)
  );
}

export function getPaginatedPosts(
  page: number,
  locale: Locale = getLocale()
): {
  posts: BlogSummary[];
  totalPages: number;
  currentPage: number;
} {
  const pageSize = getPageSize();
  const sorted = getSortedPosts(locale);
  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.max(1, Math.min(page, totalPages));
  const start = (currentPage - 1) * pageSize;
  return {
    posts: sorted
      .slice(start, start + pageSize)
      .map(({ markdown, _meta, ...summary }) => summary),
    totalPages,
    currentPage,
  };
}

export function getPostLocales(slug: string): Locale[] {
  return (allBlogs as BlogPost[])
    .filter((item) => item.slug === slug)
    .map((item) => item.locale);
}
