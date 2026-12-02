/**
 * Game venue catalog (pure data, no three.js).
 *
 * Every venue is a self-contained, pluggable module: one entry here (label,
 * placement, terrain footprint, game-matching rules) plus one scene builder in
 * `venues/builders/<id>.ts`. A venue that is not enabled leaves no trace: its
 * terrain pad, terrain feature (islet / pit / snowfield), portal, radar blip
 * and scene are all skipped, and the generated city fills the space instead.
 *
 * To add a venue: add an entry here, add a builder, register it in
 * `venues/registry.ts`. To retire one: remove (or disable) the entry.
 */

export const VENUE_IDS = [
  'plaza',
  'beach',
  'racing',
  'forest',
  'airport',
  'ski',
  'stadium',
  'funfair',
  'volcano',
  'derby',
  'factory',
  'courier',
  'boardwalk',
  'fashion',
  'zoo',
  'dojo',
  'monsterFarm',
  'techpark',
  'artDistrict',
  'quarry',
  'carromClub',
] as const;

export type VenueId = (typeof VENUE_IDS)[number];

export interface VenuePadSpec {
  /** Flattened pad centre + half extents */
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  /** Blend distance beyond the pad edge */
  blend: number;
  /** Fixed height, or null to use the natural height at the centre */
  y: number | null;
}

export type VenueTerrain =
  | { kind: 'snowfield'; x: number; z: number; radius: number; baseY: number }
  | {
      kind: 'volcano';
      x: number;
      z: number;
      radius: number;
      peak: number;
      crater: number;
      /** Walkable sand spit linking the islet: x0, z0, x1, z1, width */
      spit: [number, number, number, number, number];
    }
  | {
      kind: 'pit';
      x: number;
      z: number;
      hx: number;
      hz: number;
      depth: number;
      steps: number;
    };

export interface VenueMatchRule {
  /** Higher priority rules are tested first across all venues */
  priority: number;
  /** Tested against title + tagline + description + genres */
  keywords?: RegExp;
  /** Tested against the genre list only */
  genres?: RegExp;
}

export interface VenueMeta {
  id: VenueId;
  labelEn: string;
  labelZh: string;
  subtitleZh: string;
  accentColor: string;
  labelHeight: number;
  triggerRadius: number;
  portal: { x: number; z: number };
  pad: VenuePadSpec | null;
  terrain?: VenueTerrain;
  rules: VenueMatchRule[];
  /** Featured hub that shows the top trending games regardless of genre */
  featured?: boolean;
  /** Venue that receives games no other rule claims */
  fallback?: boolean;
}

export const VENUE_CATALOG: VenueMeta[] = [
  {
    id: 'plaza',
    labelEn: 'Solana Crystal Plaza',
    labelZh: '索拉纳水晶广场',
    subtitleZh: '全站精选 · 热榜直达',
    accentColor: '#a78bfa',
    labelHeight: 7.5,
    triggerRadius: 4.5,
    portal: { x: -285, z: -372 },
    pad: { cx: -285, cz: -395, hx: 36, hz: 36, blend: 30, y: null },
    rules: [],
    featured: true,
  },
  {
    id: 'beach',
    labelEn: 'Old Harbour Pier',
    labelZh: '老港海滨码头',
    subtitleZh: '休闲 · 解谜 · 治愈',
    accentColor: '#f59e0b',
    labelHeight: 2.2,
    triggerRadius: 4.2,
    portal: { x: 2.2, z: 8.2 },
    pad: null,
    rules: [{ priority: 30, genres: /casual|puzzle|idle|relax/ }],
    fallback: true,
  },
  {
    id: 'racing',
    labelEn: 'Neon Speedway',
    labelZh: '霓虹赛车场',
    subtitleZh: '竞速 · 赛道 · 体育',
    accentColor: '#ec4899',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -250, z: -112 },
    pad: { cx: -250, cz: -150, hx: 84, hz: 46, blend: 34, y: null },
    rules: [
      {
        priority: 91,
        keywords: /circuit|\bkart|grand prix|speedway|formula|赛道/,
      },
      { priority: 40, genres: /racing|sport/ },
    ],
  },
  {
    id: 'forest',
    labelEn: 'Pinewood Camp',
    labelZh: '松林营地',
    subtitleZh: '冒险 · RPG · 模拟',
    accentColor: '#10b981',
    labelHeight: 3.4,
    triggerRadius: 4.5,
    portal: { x: -262, z: -652 },
    pad: { cx: -262, cz: -682, hx: 46, hz: 40, blend: 40, y: null },
    rules: [
      {
        priority: 66,
        keywords: /camp|forest|survival craft|wilderness|露营|森林/,
      },
      { priority: 20, genres: /adventure|rpg|simulation|sandbox/ },
    ],
  },
  {
    id: 'airport',
    labelEn: 'Starport Airfield',
    labelZh: '星港机场',
    subtitleZh: '动作 · 飞行 · 策略',
    accentColor: '#38bdf8',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -700, z: -150 },
    pad: { cx: -770, cz: -180, hx: 112, hz: 44, blend: 40, y: null },
    rules: [
      {
        priority: 67,
        keywords: /\bflight|\bpilot|plane|aircraft|\bjet\b|airport|飞行|飞机/,
      },
      { priority: 15, genres: /action|strategy|shooter|roguelite|roguelike/ },
    ],
  },
  {
    id: 'ski',
    labelEn: 'Sierra Blanca Ski Resort',
    labelZh: '白岭滑雪场',
    subtitleZh: '滑雪 · 冰雪 · 极限运动',
    accentColor: '#7dd3fc',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -420, z: -748 },
    pad: { cx: -420, cz: -770, hx: 44, hz: 30, blend: 46, y: null },
    terrain: { kind: 'snowfield', x: -420, z: -850, radius: 150, baseY: 92 },
    rules: [
      {
        priority: 100,
        keywords: /\bski|snow|winter|slalom|snowboard|滑雪|冰雪/,
      },
    ],
  },
  {
    id: 'stadium',
    labelEn: 'Solana Stadium',
    labelZh: '索拉纳体育场',
    subtitleZh: '足球 · 球类 · 竞技',
    accentColor: '#22c55e',
    labelHeight: 5,
    triggerRadius: 4.5,
    portal: { x: -125, z: -194 },
    pad: { cx: -125, cz: -228, hx: 32, hz: 28, blend: 26, y: null },
    rules: [
      {
        priority: 92,
        keywords:
          /soccer|football|world cup|\bcup\b|\bgoal|\bkick|penalty|stadium|basketball|baseball|足球|篮球|球场/,
      },
    ],
  },
  {
    id: 'funfair',
    labelEn: 'Twilight Funfair',
    labelZh: '暮色废弃游乐园',
    subtitleZh: '恐怖 · 逃脱 · 惊悚',
    accentColor: '#dc2626',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: 288, z: -280 },
    pad: { cx: 312, cz: -282, hx: 30, hz: 28, blend: 22, y: null },
    rules: [
      {
        priority: 95,
        keywords: /horror|haunt|ghost|zombie|scary|creepy|nightmare|恐怖|鬼/,
        genres: /horror|thriller/,
      },
    ],
  },
  {
    id: 'volcano',
    labelEn: 'Ember Isle Volcano',
    labelZh: '余烬火山岛',
    subtitleZh: '熔岩 · 攀登 · 生存',
    accentColor: '#f97316',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: 298, z: -168 },
    pad: null,
    terrain: {
      kind: 'volcano',
      x: 302,
      z: -112,
      radius: 48,
      peak: 64,
      crater: 11,
      spit: [286, -206, 300, -150, 10],
    },
    rules: [{ priority: 98, keywords: /lava|volcan|magma|eruption|火山|熔岩/ }],
  },
  {
    id: 'derby',
    labelEn: 'Rustbelt Derby Yard',
    labelZh: '锈带撞车漂移场',
    subtitleZh: '漂移 · 撞车 · 竞技场',
    accentColor: '#eab308',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -560, z: -86 },
    pad: { cx: -560, cz: -112, hx: 36, hz: 26, blend: 22, y: null },
    rules: [
      {
        priority: 90,
        keywords:
          /drift|derby|demolition|crash arena|smash.?up|monster truck|撞车|漂移/,
      },
    ],
  },
  {
    id: 'factory',
    labelEn: 'Titan Works',
    labelZh: '泰坦机甲工厂',
    subtitleZh: '机甲 · 工程 · 重型机械',
    accentColor: '#64748b',
    labelHeight: 5,
    triggerRadius: 4.5,
    portal: { x: -800, z: -44 },
    pad: { cx: -800, cz: -76, hx: 32, hz: 28, blend: 22, y: null },
    rules: [
      {
        priority: 86,
        keywords:
          /mecha|robot|crane|construction|excavat|forklift|\btruck|factory|machine|机甲|吊车|工地|机器人/,
      },
    ],
  },
  {
    id: 'courier',
    labelEn: 'Skyline Express Tower',
    labelZh: '天际快递大厦',
    subtitleZh: '跑酷 · 送货 · 天台',
    accentColor: '#f43f5e',
    labelHeight: 6,
    triggerRadius: 4.5,
    portal: { x: -205, z: -452 },
    pad: { cx: -205, cz: -478, hx: 22, hz: 22, blend: 18, y: null },
    rules: [
      {
        priority: 88,
        keywords: /deliver|courier|parkour|rooftop|快递|跑酷|送货/,
      },
    ],
  },
  {
    id: 'boardwalk',
    labelEn: 'Sunshine Boardwalk',
    labelZh: '阳光游乐码头',
    subtitleZh: '甜品 · 手作 · 模拟经营',
    accentColor: '#fb7185',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -58, z: -245 },
    pad: { cx: -32, cz: -245, hx: 24, hz: 28, blend: 18, y: null },
    rules: [
      {
        priority: 84,
        keywords:
          /ice.?cream|ice rolls|sweet|dessert|candy|cake|bak(e|ery)|cook|chef|restaurant|craft|decorat|phone case|甜品|冰淇淋|手工|烹饪/,
      },
    ],
  },
  {
    id: 'fashion',
    labelEn: 'Vogue Pavilion',
    labelZh: '风尚时装中心',
    subtitleZh: '时装 · 换装 · 秀场',
    accentColor: '#d946ef',
    labelHeight: 5,
    triggerRadius: 4.5,
    portal: { x: -350, z: -279 },
    pad: { cx: -350, cz: -302, hx: 24, hz: 20, blend: 18, y: null },
    rules: [
      {
        priority: 82,
        keywords:
          /fashion|\bstyle|runway|dress|outfit|makeup|beauty|empress|princess|时装|换装|美妆/,
      },
    ],
  },
  {
    id: 'zoo',
    labelEn: 'Solana Zoo',
    labelZh: '索拉纳动物园',
    subtitleZh: '动物 · 养成 · 自然',
    accentColor: '#84cc16',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -470, z: -311 },
    pad: { cx: -470, cz: -345, hx: 38, hz: 32, blend: 28, y: null },
    rules: [
      {
        priority: 80,
        keywords: /\bzoo\b|animal|\bpets?\b|safari|aquarium|动物|宠物/,
      },
    ],
  },
  {
    id: 'dojo',
    labelEn: 'Crimson Lotus Dojo',
    labelZh: '赤莲武道馆',
    subtitleZh: '格斗 · 刀剑 · 武术',
    accentColor: '#ef4444',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -335, z: -40 },
    pad: { cx: -335, cz: -62, hx: 22, hz: 20, blend: 18, y: null },
    rules: [
      {
        priority: 78,
        keywords:
          /sword|slash|blade|martial|ninja|samurai|kung.?fu|karate|\bfight|brawl|hunter|武|剑|格斗/,
      },
    ],
  },
  {
    id: 'monsterFarm',
    labelEn: 'Monster Egg Ranch',
    labelZh: '怪兽蛋农场',
    subtitleZh: '怪兽 · 追逐 · 收集',
    accentColor: '#a3e635',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -690, z: -356 },
    pad: { cx: -690, cz: -390, hx: 34, hz: 30, blend: 28, y: null },
    rules: [
      {
        priority: 76,
        keywords: /monster|\begg|dino|creature|kaiju|怪兽|恐龙|蛋/,
      },
    ],
  },
  {
    id: 'techpark',
    labelEn: 'Byte Valley Tech Park',
    labelZh: '比特谷科技园',
    subtitleZh: '编程 · 打字 · 黑客',
    accentColor: '#06b6d4',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -620, z: -205 },
    pad: { cx: -620, cz: -230, hx: 26, hz: 22, blend: 20, y: null },
    rules: [
      {
        priority: 74,
        keywords:
          /\bcode|coding|program|typing|syntax|\bhack|terminal|编程|代码|打字/,
      },
    ],
  },
  {
    id: 'artDistrict',
    labelEn: 'Prism Art District',
    labelZh: '棱镜艺术街区',
    subtitleZh: '绘画 · 色彩 · 创作',
    accentColor: '#f472b6',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -440, z: -97 },
    pad: { cx: -440, cz: -120, hx: 24, hz: 20, blend: 18, y: null },
    rules: [
      {
        priority: 72,
        keywords:
          /\bart\b|paint|palette|colou?r|\bdraw|sketch|prism|graffiti|绘画|画画|涂鸦/,
      },
    ],
  },
  {
    id: 'quarry',
    labelEn: 'Blackrock Quarry',
    labelZh: '黑岩爆破采石场',
    subtitleZh: '爆破 · 方块 · 连锁',
    accentColor: '#f59e0b',
    labelHeight: 4,
    triggerRadius: 4.5,
    portal: { x: -600, z: -655 },
    pad: null,
    terrain: {
      kind: 'pit',
      x: -600,
      z: -700,
      hx: 40,
      hz: 32,
      depth: 14,
      steps: 4,
    },
    rules: [
      {
        priority: 70,
        keywords:
          /\btnt|dynamite|\bbomb|blast|explo(de|des|sion|sive)|mining|\bmine\b|爆破|炸|挖矿/,
      },
    ],
  },
  {
    id: 'carromClub',
    labelEn: 'Palm Court Game Club',
    labelZh: '棕榈棋牌俱乐部',
    subtitleZh: '棋牌 · 桌游 · 台球',
    accentColor: '#14b8a6',
    labelHeight: 4,
    triggerRadius: 4.2,
    portal: { x: -38, z: -110 },
    pad: { cx: -38, cz: -128, hx: 16, hz: 14, blend: 14, y: null },
    rules: [
      {
        priority: 68,
        keywords:
          /carrom|board ?game|chess|checkers|billiard|\bpool\b|poker|card game|mahjong|domino|ludo|棋|牌|台球/,
      },
    ],
  },
];

export function venueMeta(id: VenueId): VenueMeta {
  const v = VENUE_CATALOG.find((m) => m.id === id);
  if (!v) throw new Error(`unknown venue ${id}`);
  return v;
}

export function isVenueId(id: string): id is VenueId {
  return (VENUE_IDS as readonly string[]).includes(id);
}

/**
 * Venues that operators have retired by hand even if games still match them.
 * Removing an id from VENUE_CATALOG works too; this list is the soft switch.
 */
export const DISABLED_VENUES: readonly VenueId[] = [];
