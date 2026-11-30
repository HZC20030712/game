import { createServerFn } from '@tanstack/react-start';
import { asc, desc, eq } from 'drizzle-orm';
import { games } from '@/db/app.schema';
import { getDb } from '@/db/index';

export interface CatalogGame {
  id: string;
  slug: string;
  titleEn: string;
  titleZh: string | null;
  taglineEn: string | null;
  taglineZh: string | null;
  descriptionEn: string | null;
  descriptionZh: string | null;
  creatorName: string | null;
  creatorUrl: string | null;
  playUrl: string;
  coverUrl: string | null;
  coverWebpUrl: string | null;
  sourceUrl: string;
  genres: string[];
  platforms: string[];
  aiModels: string[];
  aiUsage: string[];
  engine: string | null;
  pricingType: string;
  priceText: string | null;
  isOpenSource: boolean;
  curationTier: string;
  embeddable: boolean;
  releaseDate: string | null;
  trendingXRank: number | null;
  trendingSteamRank: number | null;
  trendingSteamPlayers: number | null;
}

function safeParseArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string')
      : [];
  } catch {
    return [];
  }
}

export const getCatalogGames = createServerFn({ method: 'GET' }).handler(
  async (): Promise<CatalogGame[]> => {
    const db = getDb();
    const rows = await db
      .select()
      .from(games)
      .where(eq(games.isPublished, true))
      .orderBy(desc(games.embeddable), asc(games.slug));

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      titleEn: row.titleEn,
      titleZh: row.titleZh,
      taglineEn: row.taglineEn,
      taglineZh: row.taglineZh,
      descriptionEn: row.descriptionEn,
      descriptionZh: row.descriptionZh,
      creatorName: row.creatorName,
      creatorUrl: row.creatorUrl,
      playUrl: row.playUrl,
      coverUrl: row.coverUrl,
      coverWebpUrl: row.coverWebpUrl,
      sourceUrl: row.sourceUrl,
      genres: safeParseArray(row.genresJson),
      platforms: safeParseArray(row.platformsJson),
      aiModels: safeParseArray(row.aiModelsJson),
      aiUsage: safeParseArray(row.aiUsageJson),
      engine: row.engine,
      pricingType: row.pricingType,
      priceText: row.priceText,
      isOpenSource: row.isOpenSource,
      curationTier: row.curationTier,
      embeddable: row.embeddable,
      releaseDate: row.releaseDate,
      trendingXRank: row.trendingXRank,
      trendingSteamRank: row.trendingSteamRank,
      trendingSteamPlayers: row.trendingSteamPlayers,
    }));
  }
);
