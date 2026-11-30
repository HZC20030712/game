import { useEffect, useMemo, useRef, useState } from 'react';
import {
  IconArrowLeft,
  IconChevronLeft,
  IconChevronRight,
  IconExternalLink,
  IconPlayerPlayFilled,
  IconSparkles,
  IconX,
} from '@tabler/icons-react';
import type { CatalogGame } from '@/api/games';
import { getLocale } from '@/lib/locale';
import { cn } from '@/lib/utils';

interface CatalogSection {
  id: string;
  title: string;
  featured?: boolean;
  games: CatalogGame[];
}

const AVATAR_COLORS = [
  '#ff4288',
  '#c42fed',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#06b6d4',
  '#8b5cf6',
];

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function getCreatorColor(name: string): string {
  return AVATAR_COLORS[hashString(name) % AVATAR_COLORS.length] ?? '#ff4288';
}

function getDisplayTitle(game: CatalogGame, isZh: boolean): string {
  return isZh && game.titleZh ? game.titleZh : game.titleEn;
}

function getDisplayTagline(game: CatalogGame, isZh: boolean): string {
  return (
    (isZh && game.taglineZh ? game.taglineZh : game.taglineEn) ??
    game.genres.join(' · ')
  );
}

function getDisplayDescription(game: CatalogGame, isZh: boolean): string {
  return (
    (isZh && game.descriptionZh ? game.descriptionZh : game.descriptionEn) ??
    getDisplayTagline(game, isZh)
  );
}

function buildSections(games: CatalogGame[]): CatalogSection[] {
  const sections: CatalogSection[] = [];
  const embeddable = games.filter((g) => g.curationTier === 'tier1_embeddable');
  const trendingFirst = [...games].sort((a, b) => {
    const aScore =
      (a.trendingXRank ? 200 - a.trendingXRank : 0) +
      (a.trendingSteamRank ? 150 - a.trendingSteamRank : 0) +
      (a.embeddable ? 50 : 0) +
      (a.coverWebpUrl || a.coverUrl ? 20 : 0);
    const bScore =
      (b.trendingXRank ? 200 - b.trendingXRank : 0) +
      (b.trendingSteamRank ? 150 - b.trendingSteamRank : 0) +
      (b.embeddable ? 50 : 0) +
      (b.coverWebpUrl || b.coverUrl ? 20 : 0);
    return bScore - aScore;
  });

  if (trendingFirst.length > 0) {
    sections.push({
      id: 'recommended',
      title: 'Recommended For You',
      featured: true,
      games: trendingFirst.slice(0, 16),
    });
  }

  if (embeddable.length > 0) {
    sections.push({
      id: 'instant-play',
      title: 'Play Instantly',
      games: embeddable,
    });
  }

  const genreOrder = [
    'Action',
    'Casual',
    'Adventure',
    'Simulation',
    'Strategy',
    'Sports & Racing',
    'RPG',
    'Puzzle',
  ];

  for (const genre of genreOrder) {
    const matched = games.filter((g) => g.genres.includes(genre));
    if (matched.length >= 3) {
      sections.push({
        id: `genre-${genre.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        title: genre,
        games: matched,
      });
    }
  }

  const externalAndSteam = games.filter(
    (g) => g.curationTier !== 'tier1_embeddable'
  );
  if (externalAndSteam.length > 0) {
    sections.push({
      id: 'discover-more',
      title: 'Discover More & Steam',
      games: externalAndSteam,
    });
  }

  return sections;
}

interface GameCardProps {
  game: CatalogGame;
  isZh: boolean;
  featured?: boolean;
  showBadge?: boolean;
  onSelect: (game: CatalogGame) => void;
}

function GameCard({
  game,
  isZh,
  featured = false,
  showBadge = false,
  onSelect,
}: GameCardProps) {
  const title = getDisplayTitle(game, isZh);
  const creator = game.creatorName || 'Indie Creator';
  const coverSrc = game.coverWebpUrl || game.coverUrl;
  const fallbackHue = hashString(game.slug) % 360;

  return (
    <button
      type="button"
      onClick={() => onSelect(game)}
      className={cn(
        'group/thumb flex shrink-0 cursor-pointer flex-col text-left focus-visible:outline-none',
        showBadge
          ? 'w-full'
          : featured
            ? 'w-[172px] sm:w-[192px]'
            : 'w-[116px] sm:w-[132px]'
      )}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl border border-white/[0.09] bg-[#181224] transition-colors duration-200 group-hover/thumb:border-white/25">
        {coverSrc ? (
          <img
            src={coverSrc}
            alt={title}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover/thumb:scale-105"
          />
        ) : (
          <div
            className="flex h-full w-full items-center justify-center p-3 text-center transition-transform duration-300 ease-out group-hover/thumb:scale-105"
            style={{
              background: `linear-gradient(155deg, hsl(${fallbackHue}, 68%, 42%) 0%, hsl(${(fallbackHue + 45) % 360}, 62%, 22%) 100%)`,
            }}
          >
            <span className="text-sm font-extrabold tracking-tight text-white drop-shadow">
              {title}
            </span>
          </div>
        )}

        {/* Bottom gradient title overlay so every card reads cleanly */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent px-2.5 pt-8 pb-2.5">
          <div
            className={cn(
              'line-clamp-2 font-extrabold leading-tight tracking-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
              featured ? 'text-sm' : 'text-xs'
            )}
          >
            {title}
          </div>
        </div>

        {/* Frosted-glass badge in Category Grid view */}
        {showBadge && (
          <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-[10px]">
            <IconPlayerPlayFilled className="size-2.5 text-[#ff4288]" />
            <span>{game.embeddable ? 'Instant' : 'Web'}</span>
          </div>
        )}
      </div>

      {/* Compact creator footer (16px circular avatar + truncated username) */}
      <div className="flex h-9 items-center gap-1.5 px-0.5">
        <span
          className="flex size-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
          style={{ backgroundColor: getCreatorColor(creator) }}
          aria-hidden="true"
        >
          {creator.charAt(0).toUpperCase()}
        </span>
        <span className="truncate text-xs font-medium text-white/80 transition-colors group-hover/thumb:text-white">
          {creator}
        </span>
      </div>
    </button>
  );
}

interface SectionRowProps {
  section: CatalogSection;
  isZh: boolean;
  onShowAll: (section: CatalogSection) => void;
  onSelectGame: (game: CatalogGame) => void;
}

function SectionRow({
  section,
  isZh,
  onShowAll,
  onSelectGame,
}: SectionRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const scrollByAmount = (direction: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    const delta = Math.max(el.clientWidth * 0.72, 320);
    el.scrollBy({
      left: direction === 'right' ? delta : -delta,
      behavior: 'smooth',
    });
  };

  return (
    <section className="relative">
      <div className="mb-3 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => onShowAll(section)}
          className="cursor-pointer text-left text-[19px] leading-none font-extrabold tracking-tight text-white transition-opacity hover:opacity-85"
        >
          {section.title}
        </button>

        <button
          type="button"
          onClick={() => onShowAll(section)}
          className="cursor-pointer text-xs font-bold text-white/55 transition-colors hover:text-white sm:text-sm"
        >
          Show All
        </button>
      </div>

      <div className="group/row relative">
        <div
          ref={scrollRef}
          className="scrollbar-hide flex gap-3.5 overflow-x-auto pb-1"
        >
          {section.games.slice(0, 16).map((game) => (
            <GameCard
              key={`${section.id}-${game.slug}`}
              game={game}
              isZh={isZh}
              featured={section.featured}
              onSelect={onSelectGame}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={() => scrollByAmount('left')}
          aria-label={`Scroll ${section.title} left`}
          className="absolute top-[42%] left-2 z-10 hidden size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-[#0b0510]/85 text-white opacity-0 shadow-lg backdrop-blur-md transition-opacity hover:bg-[#1a1026] group-hover/row:opacity-100 md:flex"
        >
          <IconChevronLeft className="size-4" />
        </button>

        <button
          type="button"
          onClick={() => scrollByAmount('right')}
          aria-label={`Scroll ${section.title} right`}
          className="absolute top-[42%] right-2 z-10 hidden size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-[#0b0510]/85 text-white shadow-lg backdrop-blur-md transition-all hover:bg-[#1a1026] md:flex"
        >
          <IconChevronRight className="size-4" />
        </button>
      </div>
    </section>
  );
}

interface ArcadeHomeProps {
  games: CatalogGame[];
}

export function ArcadeHome({ games }: ArcadeHomeProps) {
  const isZh = getLocale() === 'zh';
  const [activeCategory, setActiveCategory] = useState<CatalogSection | null>(
    null
  );
  const [selectedGame, setSelectedGame] = useState<CatalogGame | null>(null);
  const [playingInFrame, setPlayingInFrame] = useState(false);

  const sections = useMemo(() => buildSections(games), [games]);

  // Share loaded D1 catalog with the left sidebar Search sheet & Play CTA
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('arcade:catalog-loaded', { detail: games })
    );
  }, [games]);

  useEffect(() => {
    const onPlayEvent = (event: Event) => {
      const detail = (event as CustomEvent<CatalogGame>).detail;
      if (detail) {
        setSelectedGame(detail);
        setPlayingInFrame(false);
      }
    };
    window.addEventListener('arcade:play-game', onPlayEvent);
    return () => window.removeEventListener('arcade:play-game', onPlayEvent);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedGame(null);
        setPlayingInFrame(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSelectGame = (game: CatalogGame) => {
    setSelectedGame(game);
    setPlayingInFrame(false);
  };

  return (
    <div className="min-h-screen w-full bg-[#0b0510] px-4 pt-5 pb-12 text-white md:px-7 md:pt-6">
      {activeCategory ? (
        <div>
          <div className="mb-6 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveCategory(null)}
              aria-label="Back to Home"
              className="flex size-9 cursor-pointer items-center justify-center rounded-full bg-white/[0.08] text-white transition-colors hover:bg-white/15"
            >
              <IconArrowLeft className="size-5" />
            </button>
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              {activeCategory.title}
            </h1>
            <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-bold text-white/70">
              {activeCategory.games.length}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {activeCategory.games.map((game) => (
              <GameCard
                key={`grid-${game.slug}`}
                game={game}
                isZh={isZh}
                showBadge
                onSelect={handleSelectGame}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {sections.map((section) => (
            <SectionRow
              key={section.id}
              section={section}
              isZh={isZh}
              onShowAll={setActiveCategory}
              onSelectGame={handleSelectGame}
            />
          ))}
        </div>
      )}

      {/* ── Game Preview & In-App iframe Player Modal ── */}
      {selectedGame && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={getDisplayTitle(selectedGame, isZh)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-6"
          onClick={() => {
            setSelectedGame(null);
            setPlayingInFrame(false);
          }}
        >
          <div
            className={cn(
              'relative overflow-hidden rounded-2xl border border-white/12 bg-[#140c1c] text-white shadow-2xl',
              playingInFrame
                ? 'flex h-[88vh] w-full max-w-6xl flex-col'
                : 'w-full max-w-lg p-5'
            )}
            onClick={(e) => e.stopPropagation()}
          >
            {playingInFrame ? (
              <>
                <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-[#0b0510] px-4">
                  <div className="flex items-center gap-2.5 truncate">
                    <span className="truncate text-sm font-extrabold">
                      {getDisplayTitle(selectedGame, isZh)}
                    </span>
                    {selectedGame.creatorName && (
                      <span className="hidden text-xs text-white/50 sm:inline">
                        by {selectedGame.creatorName}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={selectedGame.playUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex h-8 items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/20"
                    >
                      <IconExternalLink className="size-3.5" />
                      <span>New Tab</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setPlayingInFrame(false);
                        setSelectedGame(null);
                      }}
                      aria-label="Close player"
                      className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                    >
                      <IconX className="size-4" />
                    </button>
                  </div>
                </div>
                <iframe
                  src={selectedGame.playUrl}
                  title={getDisplayTitle(selectedGame, isZh)}
                  className="h-full w-full flex-1 bg-black"
                  allow="autoplay; fullscreen; gamepad; pointer-lock"
                  allowFullScreen
                />
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedGame(null)}
                  aria-label="Close modal"
                  className="absolute top-4 right-4 z-10 flex size-8 cursor-pointer items-center justify-center rounded-full bg-black/50 text-white/80 hover:bg-black/75 hover:text-white"
                >
                  <IconX className="size-4" />
                </button>

                <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
                  <div className="aspect-[2/3] w-36 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#181224]">
                    {selectedGame.coverWebpUrl || selectedGame.coverUrl ? (
                      <img
                        src={
                          selectedGame.coverWebpUrl ||
                          selectedGame.coverUrl ||
                          ''
                        }
                        alt={getDisplayTitle(selectedGame, isZh)}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center p-2 text-center text-xs font-bold">
                        {getDisplayTitle(selectedGame, isZh)}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col text-center sm:text-left">
                    <div className="flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                      {selectedGame.genres.slice(0, 2).map((genre) => (
                        <span
                          key={genre}
                          className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-white/85"
                        >
                          {genre}
                        </span>
                      ))}
                      {selectedGame.aiModels.slice(0, 2).map((model) => (
                        <span
                          key={model}
                          className="inline-flex items-center gap-1 rounded-full bg-[#ff4288]/20 px-2.5 py-0.5 text-[11px] font-bold uppercase text-[#ff8ab5]"
                        >
                          <IconSparkles className="size-3" />
                          {model}
                        </span>
                      ))}
                    </div>

                    <h3 className="mt-2 text-xl font-extrabold tracking-tight">
                      {getDisplayTitle(selectedGame, isZh)}
                    </h3>

                    <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-white/70">
                      {getDisplayDescription(selectedGame, isZh)}
                    </p>

                    <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-white/75 sm:justify-start">
                      <span className="font-semibold">
                        {selectedGame.creatorName || 'Indie Creator'}
                      </span>
                      {selectedGame.engine && (
                        <>
                          <span className="text-white/35">·</span>
                          <span className="uppercase">
                            {selectedGame.engine}
                          </span>
                        </>
                      )}
                      {selectedGame.priceText && (
                        <>
                          <span className="text-white/35">·</span>
                          <span>{selectedGame.priceText}</span>
                        </>
                      )}
                    </div>

                    <div className="mt-5 flex items-center gap-2">
                      {selectedGame.embeddable ? (
                        <button
                          type="button"
                          onClick={() => setPlayingInFrame(true)}
                          className="arcade-play-cta flex h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full text-sm font-bold text-white shadow-[0_6px_20px_rgba(255,66,136,0.35)] hover:brightness-110"
                        >
                          <IconPlayerPlayFilled className="size-4" />
                          <span>Play Now</span>
                        </button>
                      ) : (
                        <a
                          href={selectedGame.playUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="arcade-play-cta flex h-11 flex-1 items-center justify-center gap-2 rounded-full text-sm font-bold text-white shadow-[0_6px_20px_rgba(255,66,136,0.35)] hover:brightness-110"
                        >
                          <IconExternalLink className="size-4" />
                          <span>Open Game</span>
                        </a>
                      )}

                      {selectedGame.embeddable && (
                        <a
                          href={selectedGame.playUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Open in new tab"
                          className="flex size-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-white hover:bg-white/15"
                        >
                          <IconExternalLink className="size-4" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
