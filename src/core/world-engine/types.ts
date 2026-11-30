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

export interface WorldEngineEventMap {
  ready: {
    loadTimeMs: number;
    zoneCount: number;
    simulatedPlayers: number;
    quality: QualityTier;
  };
  qualityChanged: { quality: QualityTier; reason: 'manual' | 'auto' };
  hoverZone: { zoneId: ZoneId | null };
  enterZone: { zoneId: ZoneId; trigger: 'click' | 'walk' };
  nearZone: { zoneId: ZoneId | null };
  projections: {
    zones: ZoneScreenProjection[];
    fps: number;
    p95Ms: number;
    drawCalls: number;
    triangles: number;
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
  setMoveInput(vector: { x: number; y: number }): void;
  on<K extends keyof WorldEngineEventMap>(
    event: K,
    listener: (payload: WorldEngineEventMap[K]) => void
  ): () => void;
}

export const WORLD_ZONES: ZoneConfig[] = [
  {
    id: 'plaza',
    labelEn: 'Central CBD',
    labelZh: '中央摩天 CBD',
    subtitleZh: '全站精选 · 热榜直达',
    position: [-1.6, 0, -4.8],
    labelHeight: 6.2,
    accentColor: '#ff4288',
    triggerRadius: 3.4,
  },
  {
    id: 'airport',
    labelEn: 'Starport Towers',
    labelZh: '星港双子塔',
    subtitleZh: '动作 · 射击 · 策略',
    position: [4.8, 0, -4.8],
    labelHeight: 6.8,
    accentColor: '#38bdf8',
    triggerRadius: 3.4,
  },
  {
    id: 'forest',
    labelEn: 'Northwest Park',
    labelZh: '西北生态公园',
    subtitleZh: '冒险 · RPG · 模拟',
    position: [-6.4, 0, -6.4],
    labelHeight: 3.2,
    accentColor: '#10b981',
    triggerRadius: 3.4,
  },
  {
    id: 'racing',
    labelEn: 'Coastal Blvd',
    labelZh: '滨海竞速大道',
    subtitleZh: '竞速 · 漂移 · 体育',
    position: [-1.6, 0, -1.6],
    labelHeight: 2.4,
    accentColor: '#c42fed',
    triggerRadius: 3.2,
  },
  {
    id: 'beach',
    labelEn: 'Sunny Beach Pier',
    labelZh: '白沙海滨栈道',
    subtitleZh: '休闲 · 解谜 · 治愈',
    position: [2.2, 0, 8.2],
    labelHeight: 2.2,
    accentColor: '#f59e0b',
    triggerRadius: 4.0,
  },
];
