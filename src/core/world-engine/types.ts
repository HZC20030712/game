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

export type ZoneId = 'plaza' | 'beach' | 'racing' | 'forest' | 'airport';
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

export const WORLD_ZONES: ZoneConfig[] = [
  {
    id: 'plaza',
    labelEn: 'Biscayne Downtown',
    labelZh: '比斯坎中央都会',
    subtitleZh: '全站精选 · 热榜直达',
    position: [-50, 0, -50],
    labelHeight: 6.2,
    accentColor: '#ff4288',
    triggerRadius: 4.0,
  },
  {
    id: 'airport',
    labelEn: 'Midtown Starport',
    labelZh: '中城星港双塔',
    subtitleZh: '动作 · 射击 · 策略',
    position: [-76, 0, -50],
    labelHeight: 6.8,
    accentColor: '#38bdf8',
    triggerRadius: 4.0,
  },
  {
    id: 'forest',
    labelEn: 'Palm Grove Park',
    labelZh: '棕榈生态广场',
    subtitleZh: '冒险 · RPG · 模拟',
    position: [-76, 0, -76],
    labelHeight: 3.4,
    accentColor: '#10b981',
    triggerRadius: 4.0,
  },
  {
    id: 'racing',
    labelEn: 'Ocean Drive Arcade',
    labelZh: '海洋大道霓虹街机',
    subtitleZh: '竞速 · 漂移 · 体育',
    position: [-18.5, 0, -7.5],
    labelHeight: 2.8,
    accentColor: '#c42fed',
    triggerRadius: 4.0,
  },
  {
    id: 'beach',
    labelEn: 'Sunny Beach Pier',
    labelZh: '白沙海滨码头',
    subtitleZh: '休闲 · 解谜 · 治愈',
    position: [2.2, 0, 8.2],
    labelHeight: 2.2,
    accentColor: '#f59e0b',
    triggerRadius: 4.2,
  },
];
