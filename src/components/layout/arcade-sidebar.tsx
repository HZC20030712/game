import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from '@tanstack/react-router';
import {
  IconBrandDiscord,
  IconBrandGithub,
  IconBrandX,
  IconBrandYoutube,
  IconCompass,
  IconDots,
  IconHome,
  IconLogin2,
  IconMenu2,
  IconPlayerPlayFilled,
  IconPlus,
  IconSearch,
  IconUser,
  IconWorld,
  IconX,
} from '@tabler/icons-react';
import type { CatalogGame } from '@/api/games';
import { authClient } from '@/auth/client';
import { LoginWrapper } from '@/components/auth/login-wrapper';
import { LocaleSwitcher } from '@/components/layout/locale-switcher';
import { ModeSwitcher } from '@/components/theme/mode-switcher';
import { websiteConfig } from '@/config/website';
import { Routes } from '@/lib/routes';
import { cn } from '@/lib/utils';

type ActiveSheet = 'search' | 'more' | null;

function ArcadeStarLogo({ className = 'size-9' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      className={cn('shrink-0', className)}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="arcade-star-grad"
          x1="0%"
          y1="0%"
          x2="0%"
          y2="100%"
        >
          <stop offset="0%" stopColor="#FF4288" />
          <stop offset="100%" stopColor="#C42FED" />
        </linearGradient>
      </defs>
      <path
        d="M24 4.5l5.4 10.6 11.8 1.9-8.5 8.4 1.9 11.7L24 31.7l-10.6 5.4 1.9-11.7-8.5-8.4 11.8-1.9L24 4.5z"
        fill="url(#arcade-star-grad)"
        stroke="#FFFFFF"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      <circle cx="20.2" cy="23.5" r="1.7" fill="#FFFFFF" />
      <circle cx="27.8" cy="23.5" r="1.7" fill="#FFFFFF" />
      <path
        d="M21.5 27.2c1.4 1.2 3.6 1.2 5 0"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface ArcadeSidebarProps {
  onPlayGame?: (game: CatalogGame) => void;
}

export function ArcadeSidebar({ onPlayGame }: ArcadeSidebarProps) {
  const pathname = useLocation().pathname;
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [catalogGames, setCatalogGames] = useState<CatalogGame[]>([]);
  const [mounted, setMounted] = useState(false);
  const { data: session, isPending } = authClient.useSession();
  const user = session?.user;

  useEffect(() => {
    const onCatalogLoaded = (e: Event) => {
      const detail = (e as CustomEvent<CatalogGame[]>).detail;
      if (Array.isArray(detail)) {
        setCatalogGames(detail);
      }
    };
    window.addEventListener('arcade:catalog-loaded', onCatalogLoaded);
    return () =>
      window.removeEventListener('arcade:catalog-loaded', onCatalogLoaded);
  }, []);

  useEffect(() => {
    setMounted(true);
    setActiveSheet(null);
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveSheet(null);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isCollapsed = activeSheet !== null;

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return catalogGames.slice(0, 12);
    return catalogGames
      .filter(
        (g) =>
          g.titleEn.toLowerCase().includes(q) ||
          (g.titleZh ?? '').toLowerCase().includes(q) ||
          (g.creatorName ?? '').toLowerCase().includes(q) ||
          g.genres.some((genre) => genre.toLowerCase().includes(q)) ||
          g.aiModels.some((model) => model.toLowerCase().includes(q))
      )
      .slice(0, 24);
  }, [searchQuery, catalogGames]);

  const toggleSheet = (sheet: Exclude<ActiveSheet, null>) => {
    setActiveSheet((prev) => (prev === sheet ? null : sheet));
  };

  const handleQuickPlay = () => {
    const pool = catalogGames.filter((g) => g.embeddable);
    const list = pool.length > 0 ? pool : catalogGames;
    const randomGame = list[Math.floor(Math.random() * list.length)];
    if (!randomGame) return;
    if (onPlayGame) {
      onPlayGame(randomGame);
    } else {
      window.dispatchEvent(
        new CustomEvent('arcade:play-game', { detail: randomGame })
      );
    }
  };

  const handleSelectGame = (game: CatalogGame) => {
    setActiveSheet(null);
    if (onPlayGame) {
      onPlayGame(game);
    } else {
      window.dispatchEvent(
        new CustomEvent('arcade:play-game', { detail: game })
      );
    }
  };

  const isHomeActive =
    (pathname === '/' || pathname === '/zh' || pathname === '/en') &&
    activeSheet === null;
  const isCreateActive = pathname.includes('/ai') && activeSheet === null;
  const isWorldActive = pathname.includes('/world') && activeSheet === null;

  const brandName = websiteConfig.metadata?.name || 'Arcade';

  return (
    <>
      {/* ── Desktop Fixed Left Sidebar (replaces Top Navbar completely) ── */}
      <aside
        aria-label="Primary Sidebar Navigation"
        className={cn(
          'fixed inset-y-0 left-0 z-40 hidden md:flex flex-col bg-[#0b0510] text-white border-r border-white/[0.06] transition-[width] duration-300 ease-in-out select-none',
          isCollapsed ? 'w-[88px] px-4' : 'w-[260px] px-4'
        )}
      >
        {/* Brand Header */}
        <div
          className={cn(
            'flex h-16 items-center',
            isCollapsed ? 'justify-center' : 'gap-2.5 px-2'
          )}
        >
          <Link
            to="/"
            className="flex items-center gap-2.5 focus-visible:outline-none"
            aria-label={brandName}
          >
            <ArcadeStarLogo className="size-9" />
            {!isCollapsed && (
              <span className="text-[21px] font-extrabold tracking-tight text-white">
                {brandName}
              </span>
            )}
          </Link>
        </div>

        {/* Primary Play CTA Pill */}
        <div className="mt-1 mb-4">
          <button
            type="button"
            onClick={handleQuickPlay}
            className={cn(
              'arcade-play-cta flex h-13 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full font-bold text-white shadow-[0_6px_24px_rgba(255,66,136,0.32)] transition-all duration-200 hover:brightness-110 active:scale-[0.98]',
              isCollapsed ? 'px-0' : 'px-5 text-base'
            )}
            aria-label="Play"
          >
            <IconPlayerPlayFilled className="size-5 shrink-0" />
            {!isCollapsed && <span>Play</span>}
          </button>
        </div>

        {/* Main Navigation Items */}
        <nav className="flex flex-1 flex-col gap-1.5 overflow-y-auto scrollbar-hide">
          <Link
            to="/"
            onClick={() => setActiveSheet(null)}
            className={cn(
              'flex h-13 items-center rounded-xl font-bold transition-colors',
              isCollapsed ? 'justify-center px-0' : 'gap-4 px-4 text-[15px]',
              isHomeActive
                ? 'bg-white/10 text-white'
                : 'text-white/85 hover:bg-white/[0.06] hover:text-white'
            )}
            title="Home"
          >
            <IconHome className="size-6 shrink-0" />
            {!isCollapsed && <span>Home</span>}
          </Link>

          <button
            type="button"
            onClick={() => toggleSheet('search')}
            className={cn(
              'flex h-13 w-full cursor-pointer items-center rounded-xl font-bold transition-colors',
              isCollapsed ? 'justify-center px-0' : 'gap-4 px-4 text-[15px]',
              activeSheet === 'search'
                ? 'bg-white/10 text-white'
                : 'text-white/85 hover:bg-white/[0.06] hover:text-white'
            )}
            title="Search"
          >
            <IconSearch className="size-6 shrink-0" />
            {!isCollapsed && <span>Search</span>}
          </button>

          <Link
            to="/ai"
            onClick={() => setActiveSheet(null)}
            className={cn(
              'flex h-13 items-center rounded-xl font-bold transition-colors',
              isCollapsed ? 'justify-center px-0' : 'gap-4 px-4 text-[15px]',
              isCreateActive
                ? 'bg-white/10 text-white'
                : 'text-white/85 hover:bg-white/[0.06] hover:text-white'
            )}
            title="Create"
          >
            <IconPlus className="size-6 shrink-0" />
            {!isCollapsed && <span>Create</span>}
          </Link>

          {mounted && !isPending && user ? (
            <Link
              to={Routes.Dashboard}
              onClick={() => setActiveSheet(null)}
              className={cn(
                'flex h-13 items-center rounded-xl font-bold text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white',
                isCollapsed ? 'justify-center px-0' : 'gap-4 px-4 text-[15px]'
              )}
              title="Profile"
            >
              <IconUser className="size-6 shrink-0" />
              {!isCollapsed && (
                <span className="truncate">{user.name || 'Profile'}</span>
              )}
            </Link>
          ) : (
            websiteConfig.auth?.enable && (
              <>
                <LoginWrapper mode="modal" asChild>
                  <button
                    type="button"
                    className={cn(
                      'flex h-13 w-full cursor-pointer items-center rounded-xl font-bold text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white',
                      isCollapsed
                        ? 'justify-center px-0'
                        : 'gap-4 px-4 text-[15px]'
                    )}
                    title="Profile"
                  >
                    <IconUser className="size-6 shrink-0" />
                    {!isCollapsed && <span>Profile</span>}
                  </button>
                </LoginWrapper>

                <LoginWrapper mode="modal" asChild>
                  <button
                    type="button"
                    data-testid="navbar-login-trigger"
                    className={cn(
                      'flex h-13 w-full cursor-pointer items-center rounded-xl font-bold text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white',
                      isCollapsed
                        ? 'justify-center px-0'
                        : 'gap-4 px-4 text-[15px]'
                    )}
                    title="Sign In"
                  >
                    <IconLogin2 className="size-6 shrink-0" />
                    {!isCollapsed && <span>Sign In</span>}
                  </button>
                </LoginWrapper>
              </>
            )
          )}

          <button
            type="button"
            onClick={() => toggleSheet('more')}
            className={cn(
              'flex h-13 w-full cursor-pointer items-center rounded-xl font-bold transition-colors',
              isCollapsed ? 'justify-center px-0' : 'gap-4 px-4 text-[15px]',
              activeSheet === 'more'
                ? 'bg-white/10 text-white'
                : 'text-white/85 hover:bg-white/[0.06] hover:text-white'
            )}
            title="More"
          >
            <IconDots className="size-6 shrink-0" />
            {!isCollapsed && <span>More</span>}
          </button>

          {/* 3D Metaverse World Lobby Entry (right below More) */}
          <Link
            to="/world"
            onClick={() => setActiveSheet(null)}
            className={cn(
              'mt-2 flex h-13 items-center rounded-xl border font-bold transition-all',
              isCollapsed ? 'justify-center px-0' : 'gap-3.5 px-4 text-[15px]',
              isWorldActive
                ? 'border-[#ff4288]/60 bg-gradient-to-r from-[#ff4288]/25 to-[#c42fed]/25 text-white shadow-[0_0_20px_rgba(255,66,136,0.28)]'
                : 'border-white/12 bg-white/[0.04] text-white/90 hover:border-[#c42fed]/50 hover:bg-white/[0.08] hover:text-white'
            )}
            title="World Lobby"
          >
            <IconWorld className="size-6 shrink-0 text-[#ff4288]" />
            {!isCollapsed && (
              <div className="flex flex-1 items-center justify-between">
                <span>元宇宙大厅</span>
                <span className="rounded-full bg-[#ff4288]/20 px-1.5 py-0.5 text-[10px] font-extrabold text-[#ff8ab5]">
                  3D
                </span>
              </div>
            )}
          </Link>
        </nav>

        {/* Bottom Social Icons Row */}
        <div
          className={cn(
            'mt-auto flex items-center py-4',
            isCollapsed ? 'flex-col gap-2' : 'gap-2 px-2'
          )}
        >
          {websiteConfig.social?.discord && (
            <a
              href={websiteConfig.social.discord}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Discord"
              className="flex size-7 items-center justify-center rounded-full text-white/50 transition-colors hover:bg-white/10 hover:text-white"
            >
              <IconBrandDiscord className="size-4" />
            </a>
          )}
          {websiteConfig.social?.twitter && (
            <a
              href={websiteConfig.social.twitter}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="X"
              className="flex size-7 items-center justify-center rounded-full text-white/50 transition-colors hover:bg-white/10 hover:text-white"
            >
              <IconBrandX className="size-4" />
            </a>
          )}
          {websiteConfig.social?.github && (
            <a
              href={websiteConfig.social.github}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub"
              className="flex size-7 items-center justify-center rounded-full text-white/50 transition-colors hover:bg-white/10 hover:text-white"
            >
              <IconBrandGithub className="size-4" />
            </a>
          )}
          {websiteConfig.social?.youtube && (
            <a
              href={websiteConfig.social.youtube}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="YouTube"
              className="flex size-7 items-center justify-center rounded-full text-white/50 transition-colors hover:bg-white/10 hover:text-white"
            >
              <IconBrandYoutube className="size-4" />
            </a>
          )}
        </div>
      </aside>

      {/* ── Slide-out Backdrop (Desktop) ── */}
      {activeSheet && (
        <div
          className="fixed inset-0 z-30 hidden md:block bg-black/45 backdrop-blur-[2px]"
          onClick={() => setActiveSheet(null)}
          aria-hidden="true"
        />
      )}

      {/* ── Slide-out Search Sheet (Astrocade 384px sheet at left: 88px) ── */}
      {activeSheet === 'search' && (
        <div
          role="dialog"
          aria-label="Search Games"
          className="arcade-sheet-shadow fixed inset-y-0 left-0 md:left-[88px] z-40 flex w-full max-w-[384px] flex-col rounded-r-2xl border-r border-white/10 bg-[#120919] p-5 text-white"
        >
          <div className="flex items-center justify-between pb-4">
            <h2 className="text-xl font-extrabold tracking-tight">Search</h2>
            <button
              type="button"
              onClick={() => setActiveSheet(null)}
              aria-label="Close search"
              className="flex size-8 cursor-pointer items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
            >
              <IconX className="size-5" />
            </button>
          </div>

          <div className="relative mb-5">
            <IconSearch className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-white/45" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Discover games, creators, genres..."
              autoFocus
              className="h-11 w-full rounded-xl border border-white/10 bg-white/[0.06] pr-4 pl-10 text-sm text-white placeholder:text-white/40 focus:border-[#ff4288]/70 focus:outline-none"
            />
          </div>

          <div className="flex-1 overflow-y-auto scrollbar-hide">
            <div className="mb-3 text-xs font-bold uppercase tracking-wider text-white/45">
              {searchQuery.trim() ? 'Results' : 'Trending Now'}
            </div>
            {filteredGames.length === 0 ? (
              <p className="py-8 text-center text-sm text-white/50">
                No games matched &ldquo;{searchQuery}&rdquo;
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                {filteredGames.map((game) => (
                  <button
                    key={game.slug}
                    type="button"
                    onClick={() => handleSelectGame(game)}
                    className="group/thumb flex cursor-pointer flex-col text-left"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl border border-white/10 bg-[#181224]">
                      {game.coverWebpUrl || game.coverUrl ? (
                        <img
                          src={game.coverWebpUrl || game.coverUrl || ''}
                          alt={game.titleEn}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover/thumb:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center p-2 text-center text-xs font-bold text-white">
                          {game.titleEn}
                        </div>
                      )}
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent px-2 pt-6 pb-2">
                        <div className="line-clamp-2 text-[11px] font-bold leading-tight text-white">
                          {game.titleEn}
                        </div>
                      </div>
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 px-0.5">
                      <span className="truncate text-xs text-white/70">
                        {game.creatorName || 'Indie Creator'}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Slide-out More Sheet (Astrocade 384px sheet at left: 88px) ── */}
      {activeSheet === 'more' && (
        <div
          role="dialog"
          aria-label="More Links"
          className="arcade-sheet-shadow fixed inset-y-0 left-0 md:left-[88px] z-40 flex w-full max-w-[384px] flex-col rounded-r-2xl border-r border-white/10 bg-[#120919] p-5 text-white"
        >
          <div className="flex items-center justify-between pb-4">
            <h2 className="text-xl font-extrabold tracking-tight">More</h2>
            <button
              type="button"
              onClick={() => setActiveSheet(null)}
              aria-label="Close menu"
              className="flex size-8 cursor-pointer items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
            >
              <IconX className="size-5" />
            </button>
          </div>

          <div className="flex flex-1 flex-col gap-1">
            {[
              { label: 'About', href: Routes.About },
              ...(websiteConfig.blog?.enable
                ? [{ label: 'Blog', href: Routes.Blog }]
                : []),
              ...(websiteConfig.payment?.enable
                ? [{ label: 'Pricing', href: Routes.Pricing }]
                : []),
              { label: 'Roadmap', href: Routes.Roadmap },
              { label: 'Changelog', href: Routes.Changelog },
              { label: 'Contact', href: Routes.Contact },
            ].map((item) => (
              <Link
                key={item.href}
                to={item.href}
                onClick={() => setActiveSheet(null)}
                className="flex h-12 items-center rounded-xl px-3.5 text-[15px] font-bold text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                {item.label}
              </Link>
            ))}

            <div className="mt-4 flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5">
              <span className="text-xs font-semibold text-white/60">
                Preferences
              </span>
              <div className="flex items-center gap-2">
                <LocaleSwitcher />
                <ModeSwitcher />
              </div>
            </div>
          </div>

          <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-4 text-xs text-white/50">
            <Link
              to={Routes.TermsOfService}
              onClick={() => setActiveSheet(null)}
              className="hover:text-white"
            >
              Terms
            </Link>
            <span>·</span>
            <Link
              to={Routes.PrivacyPolicy}
              onClick={() => setActiveSheet(null)}
              className="hover:text-white"
            >
              Privacy
            </Link>
            <span>·</span>
            <Link
              to={Routes.CookiePolicy}
              onClick={() => setActiveSheet(null)}
              className="hover:text-white"
            >
              Cookies
            </Link>
          </div>
        </div>
      )}

      {/* ── Mobile Header (< 768px) ── */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-white/[0.06] bg-[#0b0510]/95 px-4 text-white backdrop-blur-md md:hidden">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open menu"
          className="flex size-9 cursor-pointer items-center justify-center rounded-full text-white/85 hover:bg-white/10"
        >
          <IconMenu2 className="size-5" />
        </button>

        <Link to="/" className="flex items-center gap-2">
          <ArcadeStarLogo className="size-7" />
          <span className="text-lg font-extrabold tracking-tight">
            {brandName}
          </span>
        </Link>

        <button
          type="button"
          onClick={() => setActiveSheet('search')}
          aria-label="Search"
          className="flex size-9 cursor-pointer items-center justify-center rounded-full text-white/85 hover:bg-white/10"
        >
          <IconSearch className="size-5" />
        </button>
      </header>

      {/* ── Mobile Slide-out Drawer ── */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex w-72 flex-col bg-[#120919] p-5 text-white">
            <div className="mb-6 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ArcadeStarLogo className="size-7" />
                <span className="text-lg font-extrabold">{brandName}</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="flex size-8 items-center justify-center rounded-full text-white/60 hover:bg-white/10"
              >
                <IconX className="size-5" />
              </button>
            </div>
            <div className="flex flex-col gap-1">
              <Link
                to="/"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-sm font-bold hover:bg-white/10"
              >
                Home
              </Link>
              <Link
                to={Routes.About}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-sm font-bold hover:bg-white/10"
              >
                About
              </Link>
              <Link
                to="/blog"
                search={{ page: 1 }}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-sm font-bold hover:bg-white/10"
              >
                Blog
              </Link>
              <Link
                to={Routes.Contact}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-sm font-bold hover:bg-white/10"
              >
                Contact
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* ── Mobile Bottom Tab Bar (< 768px, Astrocade 5-item bar) ── */}
      <nav
        aria-label="Mobile Navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex h-16 items-center justify-around border-t border-white/[0.08] bg-[#0b0510]/95 px-2 text-white backdrop-blur-md md:hidden"
      >
        <Link
          to="/"
          className={cn(
            'flex flex-col items-center gap-0.5 text-[10px] font-bold',
            isHomeActive ? 'text-white' : 'text-white/55'
          )}
        >
          <IconHome className="size-5" />
          <span>Home</span>
        </Link>

        <button
          type="button"
          onClick={() => setActiveSheet('search')}
          className="flex flex-col items-center gap-0.5 text-[10px] font-bold text-white/55"
        >
          <IconCompass className="size-5" />
          <span>Discover</span>
        </button>

        <button
          type="button"
          onClick={handleQuickPlay}
          aria-label="Play"
          className="-mt-4 flex size-12 items-center justify-center rounded-full bg-white text-[#0b0510] shadow-[0_4px_20px_rgba(255,255,255,0.28)]"
        >
          <IconPlayerPlayFilled className="size-5" />
        </button>

        <Link
          to="/ai"
          className="flex flex-col items-center gap-0.5 text-[10px] font-bold text-white/55"
        >
          <IconPlus className="size-5" />
          <span>Create</span>
        </Link>

        {mounted && user ? (
          <Link
            to={Routes.Dashboard}
            className="flex flex-col items-center gap-0.5 text-[10px] font-bold text-white/55"
          >
            <IconUser className="size-5" />
            <span>Profile</span>
          </Link>
        ) : (
          <LoginWrapper mode="modal" asChild>
            <button
              type="button"
              className="flex flex-col items-center gap-0.5 text-[10px] font-bold text-white/55"
            >
              <IconUser className="size-5" />
              <span>Profile</span>
            </button>
          </LoginWrapper>
        )}
      </nav>
    </>
  );
}
