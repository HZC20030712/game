import { useEffect, useMemo, useRef, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import {
  IconArrowLeft,
  IconClock,
  IconExternalLink,
  IconMusic,
  IconMusicOff,
  IconPlayerSkipForward,
  IconStarFilled,
  IconVolume,
  IconVolumeOff,
} from '@tabler/icons-react';
import { getCatalogGames, type CatalogGame } from '@/api/games';
import {
  WORLD_ZONES,
  type BoathouseDetailMode,
  type GtaHudSnapshot,
  type QualityTier,
  type ZoneId,
} from '@/core/world-engine/types';
import { WorldEngine } from '@/core/world-engine/WorldEngine';
import { cn } from '@/lib/utils';

export const Route = createFileRoute('/world')({
  loader: () => getCatalogGames(),
  component: WorldLobbyPage,
});

function mapGamesToZones(games: CatalogGame[]): Record<ZoneId, CatalogGame[]> {
  const buckets: Record<ZoneId, CatalogGame[]> = {
    plaza: [],
    beach: [],
    racing: [],
    forest: [],
    airport: [],
    ski: [],
  };

  const sorted = [...games].sort(
    (a, b) => Number(b.embeddable) - Number(a.embeddable)
  );

  buckets.plaza = sorted.slice(0, 18);

  for (const game of sorted) {
    const g = game.genres.join(' ').toLowerCase();
    const t = `${game.titleEn} ${game.titleZh ?? ''}`.toLowerCase();
    if (/\bski|snow|winter|滑雪|雪/.test(`${g} ${t}`)) {
      buckets.ski.push(game);
    } else if (g.includes('racing') || g.includes('sport')) {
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

const RADAR_SIZE = 152;
const RADAR_HALF = RADAR_SIZE / 2;
const RADAR_RANGE = 52; // world units radius shown on minimap

function GtaRadar({ hud }: { hud: GtaHudSnapshot }) {
  const px = hud.playerX;
  const pz = hud.playerZ;
  const headingDeg = (-hud.playerYaw * 180) / Math.PI + 180;

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-xl border-2 bg-[#071521]/85 shadow-[0_8px_28px_rgba(0,0,0,0.65)] backdrop-blur-md',
        hud.wantedStars > 0
          ? 'border-[#ff3b6b]/85 shadow-[0_0_20px_rgba(255,59,107,0.45)]'
          : 'border-white/25'
      )}
      style={{ width: RADAR_SIZE, height: RADAR_SIZE }}
    >
      {/* Police chase red/blue radar rim pulse */}
      {hud.wantedStars > 0 && (
        <div className="pointer-events-none absolute inset-0 animate-pulse bg-gradient-to-tr from-[#ef4444]/18 via-transparent to-[#3b82f6]/22" />
      )}

      <svg
        width={RADAR_SIZE}
        height={RADAR_SIZE}
        viewBox={`0 0 ${RADAR_SIZE} ${RADAR_SIZE}`}
        className="block"
      >
        {/* Subtle Miami coastal grid */}
        <defs>
          <radialGradient id="radarWater" cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="#0f293a" />
            <stop offset="100%" stopColor="#061420" />
          </radialGradient>
        </defs>
        <rect width={RADAR_SIZE} height={RADAR_SIZE} fill="url(#radarWater)" />

        {/* Crosshair rings */}
        <circle
          cx={RADAR_HALF}
          cy={RADAR_HALF}
          r={RADAR_HALF * 0.48}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="1"
        />
        <circle
          cx={RADAR_HALF}
          cy={RADAR_HALF}
          r={RADAR_HALF * 0.86}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="1"
        />
        <line
          x1={RADAR_HALF}
          y1={0}
          x2={RADAR_HALF}
          y2={RADAR_SIZE}
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="1"
        />
        <line
          x1={0}
          y1={RADAR_HALF}
          x2={RADAR_SIZE}
          y2={RADAR_HALF}
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="1"
        />

        {/* World Blips (North = -Z, East = +X) */}
        {hud.blips.map((b) => {
          const dx = b.x - px;
          const dz = b.z - pz;
          const sx = RADAR_HALF + (dx / RADAR_RANGE) * RADAR_HALF;
          const sy = RADAR_HALF + (dz / RADAR_RANGE) * RADAR_HALF;
          const clampedX = Math.max(6, Math.min(RADAR_SIZE - 6, sx));
          const clampedY = Math.max(6, Math.min(RADAR_SIZE - 6, sy));
          const isEdge = sx !== clampedX || sy !== clampedY;

          if (b.kind === 'car' && isEdge) return null;

          if (b.kind === 'police') {
            return (
              <g key={b.id}>
                <circle
                  cx={clampedX}
                  cy={clampedY}
                  r={4.2}
                  fill="#ef4444"
                  opacity={0.4}
                />
                <circle
                  cx={clampedX}
                  cy={clampedY}
                  r={2.8}
                  fill="#3b82f6"
                  stroke="#ffffff"
                  strokeWidth="0.9"
                />
              </g>
            );
          }
          if (b.kind === 'respray') {
            return (
              <rect
                key={b.id}
                x={clampedX - 3.5}
                y={clampedY - 3.5}
                width={7}
                height={7}
                rx={1.5}
                fill="#22d3ee"
                stroke="#061420"
                strokeWidth="1"
              />
            );
          }
          if (b.kind === 'upgrade') {
            return (
              <rect
                key={b.id}
                x={clampedX - 3.5}
                y={clampedY - 3.5}
                width={7}
                height={7}
                rx={1.5}
                fill="#f59e0b"
                stroke="#061420"
                strokeWidth="1"
              />
            );
          }
          if (b.kind === 'arcade' || b.kind === 'zone') {
            return (
              <circle
                key={b.id}
                cx={clampedX}
                cy={clampedY}
                r={3.2}
                fill="#ff4288"
                stroke="#ffffff"
                strokeWidth="0.8"
              />
            );
          }
          return (
            <circle
              key={b.id}
              cx={clampedX}
              cy={clampedY}
              r={2.0}
              fill="rgba(226,232,240,0.75)"
            />
          );
        })}

        {/* Player directional arrow */}
        <g
          transform={`translate(${RADAR_HALF}, ${RADAR_HALF}) rotate(${headingDeg})`}
        >
          <polygon
            points="0,-6.5 4.8,5.5 0,2.8 -4.8,5.5"
            fill="#ffffff"
            stroke="#061420"
            strokeWidth="1.2"
          />
        </g>
      </svg>

      {/* North compass badge */}
      <span className="pointer-events-none absolute top-1 left-1/2 -translate-x-1/2 rounded bg-black/70 px-1 text-[9px] font-black tracking-wider text-white/85">
        N
      </span>

      {/* Legend strip */}
      <div className="pointer-events-none absolute right-1 bottom-1 flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-[8px] font-bold text-white/80">
        <span className="size-1.5 rounded-sm bg-[#22d3ee]" />
        <span>Spray</span>
        <span className="size-1.5 rounded-full bg-[#ff4288]" />
        <span>Arcade</span>
      </div>
    </div>
  );
}

function WorldLobbyPage() {
  const catalogGames = Route.useLoaderData();
  const zoneGames = useMemo(
    () => mapGamesToZones(catalogGames),
    [catalogGames]
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<WorldEngine | null>(null);

  const [quality, setQuality] = useState<QualityTier>('ultra');
  const [hud, setHud] = useState<GtaHudSnapshot | null>(null);
  const [loadedMs, setLoadedMs] = useState<number | null>(null);

  // Active Unified Lobby D1 Game Stage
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
    engineRef.current?.resetCamera();
    engineRef.current?.resume();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new WorldEngine();
    engineRef.current = engine;

    const unsubHud = engine.on('hud', setHud);
    const unsubReady = engine.on('ready', ({ loadTimeMs, quality: q }) => {
      setLoadedMs(loadTimeMs);
      setQuality(q);
    });
    const unsubQuality = engine.on('qualityChanged', ({ quality: q }) => {
      setQuality(q);
    });
    const unsubEnter = engine.on('enterZone', ({ zoneId }) => {
      void enterZone(zoneId);
    });

    const featuredBeachGame =
      zoneGames.beach.find((g) => g.embeddable) ?? zoneGames.beach[0] ?? null;
    if (featuredBeachGame) {
      engine.setBoathouseGame({
        slug: featuredBeachGame.slug,
        title: featuredBeachGame.titleZh || featuredBeachGame.titleEn,
        category: featuredBeachGame.genres[0] || '休闲',
        accentColor: '#f59e0b',
        coverUrl:
          featuredBeachGame.coverWebpUrl ||
          featuredBeachGame.coverUrl ||
          undefined,
      });
    }

    // Clean debug/test helpers (zero Three.js objects)
    (window as unknown as Record<string, unknown>).__worldDebug = {
      getHudState: () => engine.getHudState(),
      getSimTime: () => engine.getSimTime(),
      triggerCarjack: () => engine.triggerCarjack(),
      triggerPunch: () => engine.triggerPunch(),
      triggerInteract: () => engine.triggerInteract(),
      setTimeOfDay: (h: number) => engine.setTimeOfDay(h),
      cycleTimeOfDay: () => engine.cycleTimeOfDay(),
      addCash: (n: number) => engine.addCash(n),
      toggleMute: () => engine.toggleMute(),
      toggleMusic: () => engine.toggleMusic(),
      getTextureMemoryReport: () => engine.getTextureMemoryReport(),
      ringPierBell: () => engine.ringPierBell(),
      setBoathouseOpen: (open: boolean) => engine.setBoathouseOpen(open),
      setBoathouseDetailMode: (mode: BoathouseDetailMode) =>
        engine.setBoathouseDetailMode(mode),
      focusStreetCorner: () => engine.focusStreetCorner(),
      focusBoathouse: () => engine.focusBoathouse(),
      resetCamera: () => engine.resetCamera(),
      setQuality: (q: QualityTier) => {
        setQuality(q);
        engine.setQuality(q, 'manual');
      },
      enterZone: (zoneId: ZoneId) => void enterZone(zoneId),
      exitStage: () => exitStage(),
    };

    void engine.mount(canvas, {
      quality: 'auto',
      lighting: 'daylight',
      crowdCount: 44,
    });

    return () => {
      unsubHud();
      unsubReady();
      unsubQuality();
      unsubEnter();
      delete (window as unknown as Record<string, unknown>).__worldDebug;
      engine.unmount();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeZoneId) {
        exitStage();
      } else if (e.key === 'Enter' && hud?.nearbyZoneId && !activeZoneId) {
        void enterZone(hud.nearbyZoneId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeZoneId, hud?.nearbyZoneId]);

  const activeZone = WORLD_ZONES.find((z) => z.id === activeZoneId) ?? null;
  const activeList = activeZoneId ? zoneGames[activeZoneId] : [];
  const activeGame = activeList[activeGameIndex] ?? null;

  const rpmPercent = hud
    ? Math.max(0, Math.min(100, ((hud.rpm - 800) / (7200 - 800)) * 100))
    : 0;
  const healthPercent = hud
    ? Math.max(
        0,
        Math.min(100, (hud.health / Math.max(1, hud.maxHealth)) * 100)
      )
    : 100;

  return (
    <div className="fixed inset-0 z-40 overflow-hidden bg-[#0b1f2e] text-white select-none">
      {/* ── Native Three.js 4x Miami Open-World Canvas ── */}
      <canvas ref={canvasRef} className="block h-full w-full touch-none" />

      {/* ── Crisp GTA-Style Minimal HUD Overlay ── */}
      {!activeZoneId && hud && (
        <>
          {/* Top-Left: Vice Miami Badge & Compact Controls */}
          <div className="pointer-events-none absolute top-3.5 left-3.5 z-20 flex flex-col gap-1.5">
            <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#090d16]/75 px-3 py-1.5 backdrop-blur-md">
              <span className="bg-gradient-to-r from-[#ff4fa3] via-[#ff9e64] to-[#22d3ee] bg-clip-text text-xs font-black tracking-wider text-transparent uppercase">
                VICE MIAMI 1986
              </span>
              <span className="text-[10px] font-semibold text-white/45">·</span>
              <span className="text-[10px] font-bold text-[#34d399]">
                {loadedMs ? `${loadedMs}ms` : 'LIVE'}
              </span>
            </div>
            <div className="hidden rounded-lg border border-white/10 bg-[#090d16]/65 px-2.5 py-1 text-[10px] font-medium text-white/75 backdrop-blur-sm sm:block">
              <span className="font-bold text-white">WASD</span> Move/Drive ·{' '}
              <span className="font-bold text-white">Shift</span> Sprint ·{' '}
              <span className="font-bold text-white">Space</span> Jump/Drift ·{' '}
              <span className="font-bold text-white">F</span> Car ·{' '}
              <span className="font-bold text-white">J</span>/Click Fight ·{' '}
              <span className="font-bold text-white">E</span> Shop/Arcade ·{' '}
              <span className="font-bold text-white">T</span> Time
            </div>
          </div>

          {/* Top-Right: Cash, Wanted Stars, 24h Clock, Controls & Telemetry */}
          <div className="absolute top-3.5 right-3.5 z-20 flex flex-col items-end gap-2">
            {/* Cash + Wanted Stars */}
            <div className="flex flex-col items-end">
              <div
                data-testid="hud-cash"
                className="font-mono text-2xl font-black tracking-tight text-[#4ade80] drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]"
              >
                ${hud.cash.toLocaleString()}
              </div>

              {/* 1-5 Wanted Stars */}
              <div
                data-testid="hud-wanted"
                className="mt-0.5 flex items-center gap-1"
              >
                {[1, 2, 3, 4, 5].map((star) => {
                  const active = star <= hud.wantedStars;
                  return (
                    <IconStarFilled
                      key={star}
                      className={cn(
                        'size-4 transition-all',
                        active
                          ? hud.isSirenActive
                            ? star % 2 === 0
                              ? 'animate-pulse text-[#3b82f6] drop-shadow-[0_0_8px_#3b82f6]'
                              : 'animate-pulse text-[#ef4444] drop-shadow-[0_0_8px_#ef4444]'
                            : 'text-[#facc15] drop-shadow-[0_0_6px_rgba(250,204,21,0.8)]'
                          : 'text-white/20'
                      )}
                    />
                  );
                })}
              </div>

              {hud.wantedStars > 0 && hud.isEvading && (
                <div className="mt-1 flex items-center gap-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                  <span>EVADING</span>
                  <div className="h-1.5 w-14 overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full bg-sky-400 transition-all"
                      style={{
                        width: `${Math.round(hud.evasionProgress * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 24h Clock + Time Cycle + Audio/Music + Quality */}
            <div className="flex flex-wrap items-center justify-end gap-1.5 rounded-xl border border-white/15 bg-[#090d16]/80 px-2 py-1.5 backdrop-blur-md">
              <button
                type="button"
                data-testid="hud-time-toggle"
                onClick={() => engineRef.current?.cycleTimeOfDay()}
                title="Cycle Time of Day (T)"
                className="flex cursor-pointer items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-[11px] font-bold text-amber-300 hover:bg-white/20"
              >
                <IconClock className="size-3.5" />
                <span className="font-mono">{hud.formattedTime}</span>
                <span className="text-[9px] uppercase text-white/60">
                  {hud.timePhase}
                </span>
              </button>

              <button
                type="button"
                data-testid="hud-mute-toggle"
                onClick={() => engineRef.current?.toggleMute()}
                title="Mute / Unmute Audio (M)"
                className="flex size-7 cursor-pointer items-center justify-center rounded-lg bg-white/10 text-white/85 hover:bg-white/20"
              >
                {hud.muted ? (
                  <IconVolumeOff className="size-3.5 text-rose-400" />
                ) : (
                  <IconVolume className="size-3.5 text-emerald-400" />
                )}
              </button>

              <button
                type="button"
                onClick={() => engineRef.current?.toggleMusic()}
                title="Toggle 80s Synthwave Radio"
                className="flex size-7 cursor-pointer items-center justify-center rounded-lg bg-white/10 text-white/85 hover:bg-white/20"
              >
                {hud.musicEnabled ? (
                  <IconMusic className="size-3.5 text-[#ff4fa3]" />
                ) : (
                  <IconMusicOff className="size-3.5 text-white/45" />
                )}
              </button>

              <span className="text-white/20">|</span>

              {(['ultra', 'balanced', 'lite'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => {
                    setQuality(tier);
                    engineRef.current?.setQuality(tier, 'manual');
                  }}
                  className={cn(
                    'cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase transition-colors',
                    quality === tier
                      ? 'bg-[#22d3ee] text-[#071521]'
                      : 'bg-white/[0.06] text-white/65 hover:bg-white/15 hover:text-white'
                  )}
                >
                  {tier === 'balanced' ? 'Med' : tier}
                </button>
              ))}
            </div>

            {/* Compact Telemetry */}
            <div
              data-testid="hud-telemetry"
              className="flex items-center gap-2 rounded-full border border-white/10 bg-[#090d16]/75 px-3 py-0.5 font-mono text-[10px] font-semibold text-white/75 backdrop-blur-md"
            >
              <span>
                FPS <b className="text-[#34d399]">{hud.fps}</b>
              </span>
              <span className="text-white/25">·</span>
              <span>
                P95 <b className="text-white/90">{hud.p95Ms.toFixed(1)}ms</b>
              </span>
              <span className="text-white/25">·</span>
              <span>
                DC <b className="text-[#38bdf8]">{hud.drawCalls}</b>
              </span>
            </div>
          </div>

          {/* Bottom-Left: GTA Radar Minimap + Health Bar */}
          <div className="pointer-events-none absolute bottom-4 left-4 z-20 flex flex-col gap-1.5">
            <GtaRadar hud={hud} />

            {/* Health Bar */}
            <div className="flex items-center gap-2 rounded-lg border border-white/15 bg-[#090d16]/85 px-2 py-1 backdrop-blur-md">
              <span className="text-[10px] font-black tracking-wider text-emerald-400">
                HP
              </span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/15">
                <div
                  className={cn(
                    'h-full transition-all',
                    healthPercent > 35 ? 'bg-emerald-400' : 'bg-rose-500'
                  )}
                  style={{ width: `${healthPercent}%` }}
                />
              </div>
              <span className="font-mono text-[10px] font-bold text-white/85">
                {Math.round(hud.health)}
              </span>
            </div>
          </div>

          {/* Bottom-Center: Toast Banner & Contextual Action Prompt */}
          <div className="pointer-events-none absolute bottom-5 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-2">
            {hud.toast && (
              <div className="rounded-full border border-[#ff4fa3]/45 bg-[#090d16]/88 px-4 py-1 text-xs font-extrabold text-[#fde047] shadow-lg backdrop-blur-md">
                {hud.toast}
              </div>
            )}

            {hud.contextPrompt && (
              <div
                data-testid="hud-context-prompt"
                className="rounded-xl border border-white/20 bg-[#090d16]/85 px-4 py-1.5 text-xs font-extrabold tracking-wide text-white shadow-[0_6px_24px_rgba(0,0,0,0.6)] backdrop-blur-md"
              >
                {hud.contextPrompt}
              </div>
            )}
          </div>

          {/* Bottom-Right: GTA Speedometer (Driving) OR Quick D1 Arcade Zones (On Foot) */}
          {hud.inVehicle ? (
            <div
              data-testid="hud-speedometer"
              className="pointer-events-none absolute right-4 bottom-4 z-20 w-52 rounded-2xl border border-white/20 bg-[#090d16]/85 p-3 shadow-[0_8px_28px_rgba(0,0,0,0.65)] backdrop-blur-md"
            >
              <div className="flex items-baseline justify-between">
                <span className="truncate text-[11px] font-extrabold text-[#ff4fa3]">
                  {hud.vehicleLabel}
                </span>
                {hud.isDrifting && (
                  <span className="animate-pulse rounded bg-[#facc15] px-1.5 py-0.5 text-[9px] font-black text-black">
                    DRIFT
                  </span>
                )}
              </div>

              <div className="mt-1 flex items-baseline justify-between">
                <div className="flex items-baseline gap-1">
                  <span className="font-mono text-4xl font-black leading-none tracking-tight text-white">
                    {hud.speedKmh}
                  </span>
                  <span className="text-[10px] font-bold text-white/55">
                    KM/H
                  </span>
                </div>

                <div className="flex flex-col items-end">
                  <span className="text-[9px] font-bold text-white/45">
                    GEAR
                  </span>
                  <span className="font-mono text-xl font-black leading-none text-[#22d3ee]">
                    {hud.gear}
                  </span>
                </div>
              </div>

              {/* RPM Bar */}
              <div className="mt-2">
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className={cn(
                      'h-full transition-all duration-75',
                      rpmPercent > 85
                        ? 'bg-rose-500'
                        : rpmPercent > 65
                          ? 'bg-amber-400'
                          : 'bg-[#22d3ee]'
                    )}
                    style={{ width: `${rpmPercent}%` }}
                  />
                </div>
                <div className="mt-1 flex items-center justify-between font-mono text-[9px] text-white/55">
                  <span>{hud.rpm} RPM</span>
                  <span>HP {hud.vehicleHealth}%</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="absolute right-4 bottom-4 z-20 flex max-w-[260px] flex-wrap justify-end gap-1.5">
              {WORLD_ZONES.map((zone) => (
                <button
                  key={zone.id}
                  type="button"
                  onClick={() => void enterZone(zone.id)}
                  className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-[#090d16]/80 px-2.5 py-1.5 text-[11px] font-bold text-white/85 backdrop-blur-md transition-colors hover:border-white/40 hover:bg-white/15 hover:text-white"
                >
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: zone.accentColor }}
                  />
                  <span>{zone.labelZh}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {/* ── Unified Lobby D1 Game Stage (3D GPU Paused, simTime Frozen) ── */}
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
                <span>返回迈阿密街道</span>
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
