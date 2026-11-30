import { createFileRoute } from '@tanstack/react-router';
import { getCatalogGames } from '@/api/games';
import { HomePage } from '@/components/blocks/homepage';
import { websiteConfig } from '@/config/website';
import { seo } from '@/lib/seo';

export const Route = createFileRoute('/')({
  loader: () => getCatalogGames(),
  head: () => {
    const title = websiteConfig.metadata?.title ?? '';
    const description = websiteConfig.metadata?.description ?? '';
    const metadata = seo('/', { title, description });
    return metadata;
  },
  component: IndexRoute,
});

function IndexRoute() {
  const catalogGames = Route.useLoaderData();
  return <HomePage games={catalogGames} />;
}
