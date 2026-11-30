import type { CatalogGame } from '@/api/games';
import { ArcadeHome } from '@/components/blocks/arcade/arcade-home';

interface HomePageProps {
  games?: CatalogGame[];
}

export function HomePage({ games = [] }: HomePageProps) {
  return <ArcadeHome games={games} />;
}
