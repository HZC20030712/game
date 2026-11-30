import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getD1Database, LOCAL_STATE_PATH } from './cloudflare-config';

interface CuratedGameInput {
  slug: string;
  titleEn: string;
  titleZh?: string;
  taglineEn?: string;
  taglineZh?: string;
  descriptionEn?: string;
  descriptionZh?: string;
  creatorName?: string;
  creatorUrl?: string;
  playUrl?: string;
  normalizedPlayUrl?: string;
  coverUrl?: string;
  coverWebpUrl?: string;
  sourceUrl: string;
  genres?: string[];
  platforms?: string[];
  aiModels?: string[];
  aiUsage?: string[];
  engine?: string;
  pricingType?: string;
  priceText?: string;
  isOpenSource?: boolean;
  curationTier: string;
  releaseDate?: string;
  trending?: {
    xRank?: number;
    steamRank?: number;
    steamPlayersNow?: number;
  };
  linkHealth?: {
    httpStatus: number | null;
    embeddable: boolean;
    embedReason: string;
  };
}

const DEFAULT_INPUT = path.resolve(
  process.cwd(),
  '..',
  'data-pipeline',
  'tryaigame',
  'curated',
  'games.ready.json'
);

const BATCH_SIZE = 15;

function runCfLocal(args: string[]) {
  const isWin = process.platform === 'win32';
  const result = spawnSync(
    isWin ? 'pnpm.cmd' : 'pnpm',
    ['exec', 'cf', ...args],
    {
      encoding: 'utf8',
      shell: isWin,
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120_000,
      env: { ...process.env, CF_SEND_TELEMETRY: 'false' },
    }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || 'cf failed');
  }
  return result.stdout;
}

function sqlVal(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return `'${v.replace(/'/g, "''")}'`;
}

function buildUpsertSql(g: CuratedGameInput, now: number): string {
  const vals = [
    sqlVal(`tryaigame:${g.slug}`),
    sqlVal(g.slug),
    sqlVal(g.titleEn),
    sqlVal(g.titleZh),
    sqlVal(g.taglineEn),
    sqlVal(g.taglineZh),
    sqlVal(g.descriptionEn),
    sqlVal(g.descriptionZh),
    sqlVal(g.creatorName),
    sqlVal(g.creatorUrl),
    sqlVal(g.playUrl ?? g.sourceUrl),
    sqlVal(g.normalizedPlayUrl),
    sqlVal(g.coverUrl),
    sqlVal(g.coverWebpUrl),
    sqlVal(g.sourceUrl),
    sqlVal('tryaigame'),
    sqlVal(JSON.stringify(g.genres ?? [])),
    sqlVal(JSON.stringify(g.platforms ?? [])),
    sqlVal(JSON.stringify(g.aiModels ?? [])),
    sqlVal(JSON.stringify(g.aiUsage ?? [])),
    sqlVal(g.engine),
    sqlVal(g.pricingType ?? 'free'),
    sqlVal(g.priceText),
    sqlVal(Boolean(g.isOpenSource)),
    sqlVal(g.curationTier),
    sqlVal(Boolean(g.linkHealth?.embeddable)),
    sqlVal(g.linkHealth?.embedReason),
    sqlVal(g.linkHealth?.httpStatus),
    sqlVal(g.releaseDate),
    sqlVal(g.trending?.xRank),
    sqlVal(g.trending?.steamRank),
    sqlVal(g.trending?.steamPlayersNow),
    '0',
    '1',
    String(now),
    String(now),
  ];

  return `INSERT INTO games (
  id, slug, title_en, title_zh, tagline_en, tagline_zh,
  description_en, description_zh, creator_name, creator_url,
  play_url, normalized_play_url, cover_url, cover_webp_url,
  source_url, source_site, genres_json, platforms_json,
  ai_models_json, ai_usage_json, engine, pricing_type, price_text,
  is_open_source, curation_tier, embeddable, embed_reason, http_status,
  release_date, trending_x_rank, trending_steam_rank, trending_steam_players,
  play_count, is_published, created_at, updated_at
) VALUES (${vals.join(', ')})
ON CONFLICT(slug) DO UPDATE SET
  title_en = excluded.title_en,
  title_zh = excluded.title_zh,
  tagline_en = excluded.tagline_en,
  tagline_zh = excluded.tagline_zh,
  description_en = excluded.description_en,
  description_zh = excluded.description_zh,
  creator_name = excluded.creator_name,
  creator_url = excluded.creator_url,
  play_url = excluded.play_url,
  normalized_play_url = excluded.normalized_play_url,
  cover_url = excluded.cover_url,
  cover_webp_url = excluded.cover_webp_url,
  source_url = excluded.source_url,
  genres_json = excluded.genres_json,
  platforms_json = excluded.platforms_json,
  ai_models_json = excluded.ai_models_json,
  ai_usage_json = excluded.ai_usage_json,
  engine = excluded.engine,
  pricing_type = excluded.pricing_type,
  price_text = excluded.price_text,
  is_open_source = excluded.is_open_source,
  curation_tier = excluded.curation_tier,
  embeddable = excluded.embeddable,
  embed_reason = excluded.embed_reason,
  http_status = excluded.http_status,
  release_date = excluded.release_date,
  trending_x_rank = excluded.trending_x_rank,
  trending_steam_rank = excluded.trending_steam_rank,
  trending_steam_players = excluded.trending_steam_players,
  updated_at = excluded.updated_at;`;
}

async function main() {
  const inputPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_INPUT;
  const raw = await fs.readFile(inputPath, 'utf8');
  const games: CuratedGameInput[] = JSON.parse(raw);
  const db = await getD1Database();
  const now = Date.now();

  console.log(`Importing ${games.length} curated games into local D1 (${db.name} / ${db.id})...`);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'd1-import-'));
  try {
    let imported = 0;
    for (let i = 0; i < games.length; i += BATCH_SIZE) {
      const slice = games.slice(i, i + BATCH_SIZE);
      const batch = slice.map((g) => ({ sql: buildUpsertSql(g, now) }));

      const batchFile = path.join(tmpDir, `batch-${i}.json`);
      await fs.writeFile(batchFile, JSON.stringify(batch), 'utf8');

      runCfLocal([
        'd1',
        'raw',
        db.id,
        '--batch',
        `@${batchFile}`,
        '--local',
        '--persist-to',
        LOCAL_STATE_PATH,
      ]);

      imported += slice.length;
      console.log(`[UPSERT] ${imported}/${games.length}`);
    }

    // Verify final row count and tier breakdown in local D1
    const verifyOut = runCfLocal([
      'd1',
      'raw',
      db.id,
      '--sql',
      'SELECT curation_tier, COUNT(*) as cnt FROM games GROUP BY curation_tier ORDER BY cnt DESC;',
      '--local',
      '--persist-to',
      LOCAL_STATE_PATH,
    ]);
    console.log('\n=== LOCAL D1 VERIFICATION ===');
    console.log(verifyOut.trim());
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
