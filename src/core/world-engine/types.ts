export type ZoneId = 'plaza' | 'beach' | 'racing' | 'forest' | 'airport';

export interface ZoneConfig {
  id: ZoneId;
  labelEn: string;
  labelZh: string;
  subtitleZh: string;
  position: [number, number, number];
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
  ready: { loadTimeMs: number; zoneCount: number; simulatedPlayers: number };
  hoverZone: { zoneId: ZoneId | null };
  enterZone: { zoneId: ZoneId; trigger: 'click' | 'walk' };
  nearZone: { zoneId: ZoneId | null };
  projections: { zones: ZoneScreenProjection[]; fps: number; drawCalls: number };
}

export interface WorldEngineAPI {
  /** 1. Mount onto any native canvas (zero React coupling) */
  mount(
    canvas: HTMLCanvasElement,
    opts?: { quality?: 'auto' | 'high' | 'mobile'; crowdCount?: number }
  ): Promise<void>;
  unmount(): void;

  /** 2. Switch channel / crowd density dynamically */
  setCrowdCount(count: number, seed?: number): void;

  /** 3. GPU freeze switch when entering an embedded game iframe */
  pause(): void;
  resume(): void;

  /** 4. Camera & movement controls */
  flyToZone(zoneId: ZoneId, opts?: { diveIntoFeed?: boolean }): Promise<void>;
  resetCamera(): void;
  setMoveInput(vector: { x: number; y: number }): void;

  /** 5. One-way event subscription */
  on<K extends keyof WorldEngineEventMap>(
    event: K,
    listener: (payload: WorldEngineEventMap[K]) => void
  ): () => void;
}

export const WORLD_ZONES: ZoneConfig[] = [
  {
    id: 'plaza',
    labelEn: 'Starlight Plaza',
    labelZh: '星系中央广场',
    subtitleZh: '全站精选 · 热榜直达',
    position: [0, 0, 0],
    accentColor: '#ff4288',
    triggerRadius: 5.5,
  },
  {
    id: 'beach',
    labelEn: 'Sunny Beach',
    labelZh: '金色沙滩湾',
    subtitleZh: '休闲 · 解谜 · 治愈',
    position: [-23, 0, 17],
    accentColor: '#f59e0b',
    triggerRadius: 6.5,
  },
  {
    id: 'racing',
    labelEn: 'Neon Speedway',
    labelZh: '霓虹赛车环道',
    subtitleZh: '竞速 · 漂移 · 体育',
    position: [23, 0, 17],
    accentColor: '#c42fed',
    triggerRadius: 7.0,
  },
  {
    id: 'forest',
    labelEn: 'Whispering Forest',
    labelZh: '秘境松林营地',
    subtitleZh: '冒险 · RPG · 模拟生存',
    position: [-23, 0, -17],
    accentColor: '#10b981',
    triggerRadius: 6.5,
  },
  {
    id: 'airport',
    labelEn: 'Starport Runway',
    labelZh: '星港机场跑道',
    subtitleZh: '动作 · 射击 · 策略',
    position: [23, 0, -17],
    accentColor: '#38bdf8',
    triggerRadius: 7.0,
  },
];
