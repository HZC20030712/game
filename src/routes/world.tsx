import { useEffect, useMemo, useRef, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import {
  IconArrowLeft,
  IconExternalLink,
  IconPlayerSkipForward,
  IconRefresh,
  IconUsers,
  IconWorld,
} from '@tabler/icons-react';
import { getCatalogGames, type CatalogGame } from '@/api/games';
import {
  WORLD_ZONES,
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

  // Prioritize instant-play embeddable games inside the 3D lobby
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
  const [projections, setProjections] = useState<ZoneScreenProjection[]>([]);
  const [telemetry, setTelemetry] = useState({ fps: 60, drawCalls: 0 });
  const [hoveredZone, setHoveredZone] = useState<ZoneId | null>(null);
  const [nearZone, setNearZone] = useState<ZoneId | null>(null);

  // Active Unified Lobby Game Stage state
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

    const unsubProj = engine.on('projections', ({ zones, fps, drawCalls }) => {
      setProjections(zones);
      setTelemetry({ fps, drawCalls });
    });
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
      crowdCount: CHANNELS[0].crowd,
    });

    return () => {
      unsubProj();
      unsubHover();
      unsubNear();
      unsubEnter();
      engine.unmount();
      engineRef.current = null;
    };
  }, []);

  // Press Enter when standing in a zone portal to launch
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
    <div className="relative h-screen w-full overflow-hidden bg-[#0c0716] text-white select-none">
      {/* ── Native Three.js 3D Canvas (zero React Reconciler coupling) ── */}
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
                  ? 'scale-105 border-white/50 bg-[#1a0e29]/95 shadow-[0_0_24px_rgba(255,66,136,0.45)]'
                  : 'border-white/15 bg-[#0b0510]/75 hover:border-white/35'
              )}
            >
              <span
                className="size-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: zone.accentColor }}
              />
              <div>
                <div className="text-xs font-extrabold leading-none text-white">
                  {zone.labelZh}
                </div>
                <div className="mt-0.5 text-[10px] font-medium leading-none text-white/65">
                  {zone.subtitleZh} · {count} 款
                </div>
              </div>
            </button>
          );
        })}

      {/* ── Top-Left HUD: Lobby Title & Controls Hint ── */}
      <div className="pointer-events-none absolute top-4 left-4 z-20 flex flex-col gap-2">
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-white/12 bg-[#0b0510]/80 px-4 py-2.5 backdrop-blur-md">
          <IconWorld className="size-5 text-[#ff4288]" />
          <div>
            <div className="text-sm font-extrabold tracking-tight">
              元宇宙游戏大厅 · M1 Demo
            </div>
            <div className="text-[11px] text-white/60">
              拖拽旋转 · 滚轮缩放 · WASD 漫游 · 点击地标 0.4s 俯冲开玩
            </div>
          </div>
        </div>
      </div>

      {/* ── Top-Right HUD: Channel Sharding Switcher + Live 3D Telemetry ── */}
      <div className="absolute top-4 right-4 z-20 flex flex-col items-end gap-2">
        <div className="flex items-center gap-2 rounded-2xl border border-white/12 bg-[#0b0510]/85 px-3 py-2 backdrop-blur-md">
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

        <div className="flex items-center gap-3 rounded-full border border-white/10 bg-[#0b0510]/75 px-3.5 py-1 text-[11px] font-semibold text-white/70 backdrop-blur-md">
          <span>
            本线在线:{' '}
            <b className="text-white">{currentChannel.crowd + 1}/80</b>
          </span>
          <span className="text-white/25">|</span>
          <span>
            FPS: <b className="text-[#10b981]">{telemetry.fps}</b>
          </span>
          <span className="text-white/25">|</span>
          <span>
            Draw Calls: <b className="text-[#38bdf8]">{telemetry.drawCalls}</b>
          </span>
        </div>
      </div>

      {/* ── Proximity Portal Prompt (when walking into a zone via WASD) ── */}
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

      {/* ── Bottom Quick-Jump Zone Dock ── */}
      {!activeZoneId && (
        <div className="absolute bottom-4 left-1/2 z-20 flex max-w-[95vw] -translate-x-1/2 items-center gap-1.5 overflow-x-auto rounded-2xl border border-white/12 bg-[#0b0510]/85 p-1.5 backdrop-blur-md scrollbar-hide">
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
          {/* Unified Top Control Bar */}
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 bg-[#120919] px-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={exitStage}
                className="flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-xs font-bold text-white hover:bg-white/20"
              >
                <IconArrowLeft className="size-4" />
                <span>返回元宇宙大厅</span>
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

          {/* Stage Body: iframe for tier1_embeddable, or launch card for external */}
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
