import type {
  GameSignDescriptor,
  TextureMemoryReport,
} from './street-textures';
import type {
  BoathouseDetailMode,
  BoathouseStateSnapshot,
} from './waterfront-district';
import type { TimePhase } from './day-night';
import type { WorldShop } from './miami-map';
import type { VehicleGear } from './vehicle-physics';
import { VENUES } from './world-layout';
import type { PlayerUpgrades } from './combat-economy';

export type {
  BoathouseDetailMode,
  BoathouseStateSnapshot,
  GameSignDescriptor,
  PlayerUpgrades,
  TextureMemoryReport,
  TimePhase,
  VehicleGear,
  WorldShop,
};

export type ZoneId =
  | 'plaza'
  | 'beach'
  | 'racing'
  | 'forest'
  | 'airport'
  | 'ski';
export type QualityTier = 'ultra' | 'balanced' | 'lite';
export type LightingPreset = 'daylight' | 'golden';

export interface ZoneConfig {
  id: ZoneId;
  labelEn: string;
  labelZh: string;
  subtitleZh: string;
  position: [number, number, number];
  labelHeight: number;
  accentColor: string;
  triggerRadius: number;
}

export interface ZoneScreenProjection {
  id: ZoneId;
  x: number;
  y: number;
  visible: boolean;
}

export interface PedBubbleProjection {
  id: string;
  text: string;
  x: number;
  y: number;
  visible: boolean;
}

export interface MinimapBlip {
  id: string;
  x: number;
  z: number;
  kind: 'car' | 'police' | 'respray' | 'upgrade' | 'arcade' | 'zone';
  label?: string;
}

export interface GtaHudSnapshot {
  playerX: number;
  playerZ: number;
  playerYaw: number;
  cash: number;
  health: number;
  maxHealth: number;
  upgrades: PlayerUpgrades;
  wantedStars: number;
  wantedHeat: number;
  isEvading: boolean;
  evasionProgress: number;
  isSirenActive: boolean;
  activePursuers: number;
  inVehicle: boolean;
  vehicleLabel: string;
  speedKmh: number;
  gear: VehicleGear;
  rpm: number;
  isDrifting: boolean;
  driftIntensity: number;
  vehicleHealth: number;
  timeOfDay: number;
  formattedTime: string;
  timePhase: TimePhase;
  muted: boolean;
  musicEnabled: boolean;
  nearbyCarId: string | null;
  nearbyCarLabel: string | null;
  nearbyShop: WorldShop | null;
  nearbyZoneId: ZoneId | null;
  contextPrompt: string | null;
  toast: string;
  blips: MinimapBlip[];
  fps: number;
  p95Ms: number;
  drawCalls: number;
  triangles: number;
  simTime: number;
}

export interface WorldEngineEventMap {
  hud: GtaHudSnapshot;
  ready: {
    loadTimeMs: number;
    zoneCount: number;
    simulatedPlayers: number;
    quality: QualityTier;
  };
  qualityChanged: { quality: QualityTier; reason: 'manual' | 'auto' };
  hoverZone: { zoneId: ZoneId | null };
  enterZone: { zoneId: ZoneId; trigger: 'click' | 'walk' | 'sign' | 'arcade' };
  nearZone: { zoneId: ZoneId | null };
  focusBuilding: { buildingId: string | null };
  boathouseState: BoathouseStateSnapshot;
  projections: {
    zones: ZoneScreenProjection[];
    pedBubbles: PedBubbleProjection[];
    fps: number;
    p95Ms: number;
    drawCalls: number;
    triangles: number;
    simTime: number;
  };
}

export interface WorldEngineAPI {
  mount(
    canvas: HTMLCanvasElement,
    opts?: {
      quality?: 'auto' | QualityTier;
      lighting?: LightingPreset;
      crowdCount?: number;
    }
  ): Promise<void>;
  unmount(): void;
  setQuality(quality: QualityTier, reason?: 'manual' | 'auto'): void;
  setLighting(preset: LightingPreset): void;
  setCrowdCount(count: number, seed?: number): void;
  pause(): void;
  resume(): void;
  flyToZone(zoneId: ZoneId, opts?: { diveIntoFeed?: boolean }): Promise<void>;
  resetCamera(): void;
  focusStreetCorner(): void;
  focusBoathouse(): void;
  setBoathouseGame(desc: GameSignDescriptor | null): void;
  setBoathouseDetailMode(mode: BoathouseDetailMode): void;
  setBoathouseOpen(open: boolean): void;
  ringPierBell(): { accepted: boolean; message: string };
  getTextureMemoryReport(): TextureMemoryReport;
  getSimTime(): number;
  setMoveInput(vector: { x: number; y: number }): void;
  triggerCarjack(): boolean;
  triggerPunch(): boolean;
  triggerInteract(): boolean;
  cycleTimeOfDay(): void;
  setTimeOfDay(hour: number): void;
  toggleMute(): boolean;
  toggleMusic(): boolean;
  addCash(amount: number): void;
  getHudState(): GtaHudSnapshot;
  on<K extends keyof WorldEngineEventMap>(
    event: K,
    listener: (payload: WorldEngineEventMap[K]) => void
  ): () => void;
}

/** Portal position of a zone = its venue on the open-world map. */
function venuePos(id: ZoneId): [number, number, number] {
  const v = VENUES.find((p) => p.id === id);
  return v ? [v.x, 0, v.z] : [0, 0, 0];
}

export const WORLD_ZONES: ZoneConfig[] = [
  {
    id: 'plaza',
    labelEn: 'Solana Crystal Plaza',
    labelZh: '索拉纳水晶广场',
    subtitleZh: '全站精选 · 热榜直达',
    position: venuePos('plaza'),
    labelHeight: 7.5,
    accentColor: '#a78bfa',
    triggerRadius: 4.5,
  },
  {
    id: 'beach',
    labelEn: 'Old Harbour Pier',
    labelZh: '老港海滨码头',
    subtitleZh: '休闲 · 解谜 · 治愈',
    position: venuePos('beach'),
    labelHeight: 2.2,
    accentColor: '#f59e0b',
    triggerRadius: 4.2,
  },
  {
    id: 'racing',
    labelEn: 'Neon Speedway',
    labelZh: '霓虹赛车场',
    subtitleZh: '竞速 · 漂移 · 体育',
    position: venuePos('racing'),
    labelHeight: 4,
    accentColor: '#ec4899',
    triggerRadius: 4.5,
  },
  {
    id: 'forest',
    labelEn: 'Pinewood Camp',
    labelZh: '松林营地',
    subtitleZh: '冒险 · RPG · 模拟',
    position: venuePos('forest'),
    labelHeight: 3.4,
    accentColor: '#10b981',
    triggerRadius: 4.5,
  },
  {
    id: 'airport',
    labelEn: 'Starport Airfield',
    labelZh: '星港机场',
    subtitleZh: '动作 · 射击 · 策略',
    position: venuePos('airport'),
    labelHeight: 4,
    accentColor: '#38bdf8',
    triggerRadius: 4.5,
  },
  {
    id: 'ski',
    labelEn: 'Sierra Blanca Ski Resort',
    labelZh: '白岭滑雪场',
    subtitleZh: '滑雪 · 冰雪 · 极限运动',
    position: venuePos('ski'),
    labelHeight: 4,
    accentColor: '#7dd3fc',
    triggerRadius: 4.5,
  },
];
