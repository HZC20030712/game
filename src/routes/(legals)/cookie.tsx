import { createFileRoute, notFound } from '@tanstack/react-router';
import Container from '@/components/layout/container';
import { MarkdownPage } from '@/components/page/markdown-page';
import { getLegalPage } from '@/api/content';
import { getLocale } from '@/lib/locale';
import { websiteConfig } from '@/config/website';
import { seo } from '@/lib/seo';

export const Route = createFileRoute('/(legals)/cookie')({
  loader: async () => {
    const page = await getLegalPage({
      data: { slug: 'cookie', locale: getLocale() },
    });
    if (!page) throw notFound();
    return page;
  },
  head: ({ loaderData }) => {
    const p = loaderData;
    if (!p) return {};
    return seo('/cookie', {
      title: `${p.title} | ${websiteConfig.metadata?.name}`,
      description: p.description,
      canonicalLocale: p.locale,
      alternateLocales: p.alternateLocales,
    });
  },
  component: CookiePage,
});

function CookiePage() {
  const page = Route.useLoaderData();
  if (!page) throw notFound();
  return (
    <Container className="py-16 px-4">
      <MarkdownPage page={page} />
    </Container>
  );
}
