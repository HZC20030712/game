import { useEffect, useMemo, useRef, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import {
  IconArrowLeft,
  IconBuildingSkyscraper,
  IconExternalLink,
  IconPlayerSkipForward,
  IconRefresh,
  IconSun,
  IconSunset2,
  IconUsers,
} from '@tabler/icons-react';
import { getCatalogGames, type CatalogGame } from '@/api/games';
import {
  WORLD_ZONES,
  type LightingPreset,
  type QualityTier,
  type ZoneId,
  type ZoneScreenProjection,
} from '@/core/world-engine/types';
import { WorldEngine } from '@/core/world-engine/WorldEngine';
import { cn } from '@/lib/utils';

export const Route = createFileRoute('/world')({
  loader: () => getCatalogGames(),
  component: WorldLobbyPage,
});

const CHANNELS = [
  { id: 'ch-01', label: 'Channel #01', crowd: 28, seed: 1 },
  { id: 'ch-02', label: 'Channel #02', crowd: 54, seed: 2 },
  { id: 'ch-03', label: 'Channel #03 (Peak)', crowd: 76, seed: 3 },
] as const;

function mapGamesToZones(games: CatalogGame[]): Record<ZoneId, CatalogGame[]> {
  const buckets: Record<ZoneId, CatalogGame[]> = {
    plaza: [],
    beach: [],
    racing: [],
    forest: [],
    airport: [],
  };

  const sorted = [...games].sort(
    (a, b) => Number(b.embeddable) - Number(a.embeddable)
  );

  buckets.plaza = sorted.slice(0, 18);

  for (const game of sorted) {
    const g = game.genres.join(' ').toLowerCase();
    if (g.includes('racing') || g.includes('sport')) {
      buckets.racing.push(game);
    } else if (g.includes('casual') || g.includes('puzzle')) {
      buckets.beach.push(game);
    } else if (
      g.includes('adventure') ||
      g.includes('rpg') ||
      g.includes('simulation')
    ) {
      buckets.forest.push(game);
    } else if (
      g.includes('action') ||
      g.includes('strategy') ||
      g.includes('roguelite')
    ) {
      buckets.airport.push(game);
    } else {
      buckets.beach.push(game);
    }
  }

  return buckets;
}

function WorldLobbyPage() {
  const catalogGames = Route.useLoaderData();
  const zoneGames = useMemo(() => mapGamesToZones(catalogGames), [catalogGames]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<WorldEngine | null>(null);

  const [channelIdx, setChannelIdx] = useState(0);
  const [quality, setQuality] = useState<QualityTier>('ultra');
  const [lighting, setLighting] = useState<LightingPreset>('daylight');
  const [projections, setProjections] = useState<ZoneScreenProjection[]>([]);
  const [telemetry, setTelemetry] = useState({
    fps: 60,
    p95Ms: 0,
    drawCalls: 0,
    triangles: 0,
  });
  const [hoveredZone, setHoveredZone] = useState<ZoneId | null>(null);
  const [nearZone, setNearZone] = useState<ZoneId | null>(null);
  const [loadedMs, setLoadedMs] = useState<number | null>(null);

  // Active Unified Lobby Game Stage
  const [activeZoneId, setActiveZoneId] = useState<ZoneId | null>(null);
  const [activeGameIndex, setActiveGameIndex] = useState(0);
  const [isDiving, setIsDiving] = useState(false);

  const enterZone = async (zoneId: ZoneId) => {
    if (isDiving) return;
    setIsDiving(true);
    try {
      await engineRef.current?.flyToZone(zoneId, { diveIntoFeed: true });
      engineRef.current?.pause();
      setActiveZoneId(zoneId);
      setActiveGameIndex(0);
    } finally {
      setIsDiving(false);
    }
  };

  const exitStage = () => {
    setActiveZoneId(null);
    engineRef.current?.resume();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new WorldEngine();
    engineRef.current = engine;

    const unsubReady = engine.on('ready', ({ loadTimeMs, quality: q }) => {
      setLoadedMs(loadTimeMs);
      setQuality(q);
    });
    const unsubQuality = engine.on('qualityChanged', ({ quality: q }) => {
      setQuality(q);
    });
    const unsubProj = engine.on(
      'projections',
      ({ zones, fps, p95Ms, drawCalls, triangles }) => {
        setProjections(zones);
        setTelemetry({ fps, p95Ms, drawCalls, triangles });
      }
    );
    const unsubHover = engine.on('hoverZone', ({ zoneId }) => {
      setHoveredZone(zoneId);
    });
    const unsubNear = engine.on('nearZone', ({ zoneId }) => {
      setNearZone(zoneId);
    });
    const unsubEnter = engine.on('enterZone', ({ zoneId }) => {
      void enterZone(zoneId);
    });

    void engine.mount(canvas, {
      quality: 'auto',
      lighting: 'daylight',
      crowdCount: CHANNELS[0].crowd,
    });

    return () => {
      unsubReady();
      unsubQuality();
      unsubProj();
      unsubHover();
      unsubNear();
      unsubEnter();
      engine.unmount();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && nearZone && !activeZoneId) {
        void enterZone(nearZone);
      } else if (e.key === 'Escape' && activeZoneId) {
        exitStage();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [nearZone, activeZoneId]);

  const handleChannelChange = (idx: number) => {
    setChannelIdx(idx);
    const ch = CHANNELS[idx];
    engineRef.current?.setCrowdCount(ch.crowd, ch.seed);
  };

  const activeZone = WORLD_ZONES.find((z) => z.id === activeZoneId) ?? null;
  const activeList = activeZoneId ? zoneGames[activeZoneId] : [];
  const activeGame = activeList[activeGameIndex] ?? null;
  const currentChannel = CHANNELS[channelIdx];

  return (
    <div className="relative h-screen w-full overflow-hidden bg-[#27586b] text-white select-none">
      {/* ── True 3D Free-Camera Three.js Canvas (Real CC0 GLB Metropolis) ── */}
      <canvas ref={canvasRef} className="block h-full w-full" />

      {/* ── 3D-Projected Floating Landmark Labels ── */}
      {!activeZoneId &&
        projections.map((p) => {
          if (!p.visible) return null;
          const zone = WORLD_ZONES.find((z) => z.id === p.id);
          if (!zone) return null;
          const count = zoneGames[zone.id].length;
          const isActive = hoveredZone === zone.id || nearZone === zone.id;
          return (
            <button
              key={zone.id}
              type="button"
              onClick={() => void enterZone(zone.id)}
              style={{
                transform: `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)`,
              }}
              className={cn(
                'absolute top-0 left-0 z-10 flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-left backdrop-blur-md transition-all',
                isActive
                  ? 'scale-105 border-white/60 bg-[#160b24]/95 shadow-[0_0_24px_rgba(255,66,136,0.45)]'
                  : 'border-white/20 bg-[#0b0510]/80 hover:border-white/45'
              )}
            >
              <span
                className="size-2.5 shrink-0 rounded-full ring-2 ring-white/35"
                style={{ backgroundColor: zone.accentColor }}
              />
              <div>
                <div className="whitespace-nowrap text-xs font-extrabold leading-none text-white">
                  {zone.labelZh}
                </div>
                <div className="mt-0.5 whitespace-nowrap text-[10px] font-medium leading-none text-white/70">
                  {zone.subtitleZh} · {count} 款
                </div>
              </div>
            </button>
          );
        })}

      {/* ── Top-Left HUD: True 3D Free-Camera Controls ── */}
      <div className="pointer-events-none absolute top-4 left-4 z-20 flex flex-col gap-2">
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-white/15 bg-[#0b0510]/82 px-4 py-2.5 backdrop-blur-md">
          <IconBuildingSkyscraper className="size-5 text-[#ff4288]" />
          <div>
            <div className="flex items-center gap-2 text-sm font-extrabold tracking-tight">
              <span>真 3D 自由视角滨海都会</span>
              <span className="rounded-full bg-[#10b981]/20 px-2 py-0.5 text-[10px] font-bold text-[#34d399]">
                {loadedMs ? `GLB ${loadedMs}ms` : '加载中...'}
              </span>
            </div>
            <div className="text-[11px] text-white/65">
              左键 360° 自由旋转 · 右键平移 · 滚轮缩放 · WASD 漫游 · 点击地标俯冲开玩
            </div>
          </div>
        </div>
      </div>

      {/* ── Top-Right HUD: Channel Sharding Switcher + Live 3D Telemetry ── */}
      <div className="absolute top-4 right-4 z-20 flex flex-col items-end gap-2">
        <div className="flex items-center gap-2 rounded-2xl border border-white/15 bg-[#0b0510]/85 px-3 py-2 backdrop-blur-md">
          <IconUsers className="size-4 text-[#38bdf8]" />
          <div className="flex items-center gap-1">
            {CHANNELS.map((ch, idx) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => handleChannelChange(idx)}
                className={cn(
                  'cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors',
                  channelIdx === idx
                    ? 'bg-[#ff4288] text-white'
                    : 'bg-white/[0.06] text-white/70 hover:bg-white/15 hover:text-white'
                )}
              >
                {ch.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => engineRef.current?.resetCamera()}
            title="重置视角"
            className="ml-1 flex size-7 cursor-pointer items-center justify-center rounded-lg bg-white/[0.06] text-white/75 hover:bg-white/15 hover:text-white"
          >
            <IconRefresh className="size-3.5" />
          </button>
        </div>

        {/* Quality Tier (Ultra / Balanced / Lite) + Daylight / Golden Hour */}
        <div className="flex flex-wrap items-center justify-end gap-1.5 rounded-2xl border border-white/15 bg-[#0b0510]/85 px-2.5 py-1.5 backdrop-blur-md">
          {(
            [
              ['ultra', '高配 Ultra'],
              ['balanced', '均衡 Mobile'],
              ['lite', '流畅 Lite'],
            ] as const
          ).map(([tier, label]) => (
            <button
              key={tier}
              type="button"
              onClick={() => {
                setQuality(tier);
                engineRef.current?.setQuality(tier, 'manual');
              }}
              className={cn(
                'cursor-pointer rounded-lg px-2 py-1 text-[11px] font-bold transition-colors',
                quality === tier
                  ? 'bg-[#38bdf8] text-[#0b0510]'
                  : 'bg-white/[0.06] text-white/70 hover:bg-white/15 hover:text-white'
              )}
            >
              {label}
            </button>
          ))}

          <span className="mx-0.5 text-white/20">|</span>

          <button
            type="button"
            onClick={() => {
              const next: LightingPreset =
                lighting === 'daylight' ? 'golden' : 'daylight';
              setLighting(next);
              engineRef.current?.setLighting(next);
            }}
            className="flex cursor-pointer items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-white/15"
            title="切换光照氛围"
          >
            {lighting === 'daylight' ? (
              <>
                <IconSun className="size-3.5" />
                <span>日光</span>
              </>
            ) : (
              <>
                <IconSunset2 className="size-3.5" />
                <span>黄昏</span>
              </>
            )}
          </button>
        </div>

        <div className="flex items-center gap-3 rounded-full border border-white/12 bg-[#0b0510]/78 px-3.5 py-1 text-[11px] font-semibold text-white/75 backdrop-blur-md">
          <span>
            在线: <b className="text-white">{currentChannel.crowd + 1}/80</b>
          </span>
          <span className="text-white/25">|</span>
          <span>
            FPS: <b className="text-[#34d399]">{telemetry.fps}</b> · P95 {telemetry.p95Ms.toFixed(1)} ms
          </span>
          <span className="text-white/25">|</span>
          <span>
            Draw Calls: <b className="text-[#38bdf8]">{telemetry.drawCalls}</b>
          </span>
          <span className="hidden text-white/25 sm:inline">|</span>
          <span className="hidden sm:inline">
            面数:{' '}
            <b className="text-white/90">
              {Math.round(telemetry.triangles / 1000)}K
            </b>
          </span>
        </div>
      </div>

      {/* ── Proximity Portal Prompt (when walking into a landmark via WASD) ── */}
      {nearZone && !activeZoneId && (
        <div className="absolute bottom-20 left-1/2 z-20 -translate-x-1/2">
          <button
            type="button"
            onClick={() => void enterZone(nearZone)}
            className="arcade-play-cta flex cursor-pointer items-center gap-2 rounded-full px-6 py-2.5 text-sm font-extrabold text-white shadow-[0_8px_28px_rgba(255,66,136,0.45)]"
          >
            <span>
              进入 {WORLD_ZONES.find((z) => z.id === nearZone)?.labelZh} 游戏池
              (按 Enter)
            </span>
          </button>
        </div>
      )}

      {/* ── Bottom Quick-Jump District Dock ── */}
      {!activeZoneId && (
        <div className="absolute bottom-4 left-1/2 z-20 flex max-w-[95vw] -translate-x-1/2 items-center gap-1.5 overflow-x-auto rounded-2xl border border-white/15 bg-[#0b0510]/85 p-1.5 backdrop-blur-md scrollbar-hide">
          {WORLD_ZONES.map((zone) => (
            <button
              key={zone.id}
              type="button"
              onClick={() => void enterZone(zone.id)}
              className="flex shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold text-white/85 transition-colors hover:bg-white/10 hover:text-white"
            >
              <span
                className="size-2 rounded-full"
                style={{ backgroundColor: zone.accentColor }}
              />
              <span>{zone.labelZh}</span>
              <span className="text-[10px] text-white/45">
                {zoneGames[zone.id].length}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* ── Unified Lobby Game Stage (3D GPU Paused, Seamless D1 Game Play) ── */}
      {activeZone && activeGame && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#0b0510] text-white">
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 bg-[#120919] px-4">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={exitStage}
                className="flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-xs font-bold text-white hover:bg-white/20"
              >
                <IconArrowLeft className="size-4" />
                <span>返回城市大厅</span>
              </button>

              <span
                className="hidden shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white sm:inline-flex"
                style={{ backgroundColor: activeZone.accentColor }}
              >
                {activeZone.labelZh}
              </span>

              <div className="truncate text-sm font-extrabold">
                {activeGame.titleZh || activeGame.titleEn}
              </div>
              <span className="hidden text-xs text-white/50 md:inline">
                ({activeGameIndex + 1}/{activeList.length})
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setActiveGameIndex((i) => (i + 1) % activeList.length)
                }
                className="arcade-play-cta flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-bold text-white hover:brightness-110"
              >
                <IconPlayerSkipForward className="size-4" />
                <span>下一款同区游戏</span>
              </button>

              <a
                href={activeGame.playUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 text-xs font-bold text-white hover:bg-white/15"
              >
                <IconExternalLink className="size-3.5" />
                <span className="hidden sm:inline">新标签全屏</span>
              </a>
            </div>
          </div>

          <div className="relative flex-1 bg-black">
            {activeGame.embeddable ? (
              <iframe
                key={activeGame.slug}
                src={activeGame.playUrl}
                title={activeGame.titleEn}
                className="h-full w-full border-0"
                allow="autoplay; fullscreen; gamepad; pointer-lock"
                allowFullScreen
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
                <div className="text-xl font-extrabold">
                  {activeGame.titleZh || activeGame.titleEn}
                </div>
                <p className="max-w-md text-sm text-white/65">
                  该游戏开启了安全防嵌入策略，点击下方按钮在新标签页畅玩，或点击右上角切换下一款站内直玩游戏。
                </p>
                <a
                  href={activeGame.playUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="arcade-play-cta flex h-11 items-center gap-2 rounded-full px-6 text-sm font-bold text-white"
                >
                  <IconExternalLink className="size-4" />
                  <span>新标签页立即游玩</span>
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
