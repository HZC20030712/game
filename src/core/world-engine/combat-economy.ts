import * as THREE from 'three';

export interface WorldShopLike {
  id: string;
  name: string;
  kind: 'respray' | 'upgrade' | 'arcade';
  x: number;
  z: number;
  radius: number;
  cost: number;
}

export interface CombatHitInfo {
  damage: number;
  knockbackX: number;
  knockbackZ: number;
  comboStep: 1 | 2 | 3;
  defeated: boolean;
}

export interface CombatTargetPed {
  id: string;
  x: number;
  z: number;
  hp?: number;
  isDown?: boolean;
  onHit?: (info: CombatHitInfo) => void;
}

export interface PlayerUpgrades {
  sprintLevel: number;
  meleeLevel: number;
  armorLevel: number;
}

export interface CombatEconomySnapshot {
  cash: number;
  health: number;
  maxHealth: number;
  upgrades: PlayerUpgrades;
  comboCount: number;
  activePunchStep: 0 | 1 | 2 | 3;
  activePunchProgress: number;
  nearbyShop: WorldShopLike | null;
  lastToast: string;
  totalEarned: number;
  activePickups: number;
}

export interface PunchCallbacks {
  onCrime?: (kind: 'assault', pos: { x: number; z: number }) => void;
  onPunchSfx?: (hit: boolean, comboStep: 1 | 2 | 3) => void;
}

export interface ShopInteractCallbacks {
  onRespray?: (shop: WorldShopLike) => boolean | void;
  onUpgrade?: (shop: WorldShopLike, upgrades: PlayerUpgrades) => void;
  onLaunchArcade?: (shop: WorldShopLike) => void;
  onCashSfx?: () => void;
  onRespraySfx?: () => void;
}

export interface CombatUpdateCallbacks {
  onCashCollected?: (amount: number, pos: { x: number; z: number }) => void;
}

interface CashPickupItem {
  id: number;
  x: number;
  z: number;
  amount: number;
  age: number;
  phase: number;
  group: THREE.Group;
  billMesh: THREE.Mesh;
  haloMesh: THREE.Mesh;
}

const DEFAULT_MAX_HEALTH = 100;
const PUNCH_DURATION = 0.28;
const PUNCH_COOLDOWN = 0.24;
const COMBO_RESET_WINDOW = 1.05;
const MELEE_RANGE = 2.25;
const FOOT_PICKUP_RADIUS = 1.6;
const VEHICLE_PICKUP_RADIUS = 2.85;
const MAX_ACTIVE_PICKUPS = 40;

/**
 * Creates a crisp procedural `$` bill texture for glowing street cash bundles.
 */
function createCashBillTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Classic crisp US greenback bill
  ctx.fillStyle = '#1f7a44';
  ctx.fillRect(0, 0, 128, 64);

  // Inner pale mint border
  ctx.strokeStyle = '#a7f3d0';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, 116, 52);

  // Gold currency strap in the center
  ctx.fillStyle = '#facc15';
  ctx.fillRect(50, 2, 28, 60);

  // Bold "$" emblem
  ctx.fillStyle = '#064e3b';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('$', 64, 34);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Manages melee 3-hit combo combat, pedestrian knockback/cash drops,
 * spinning glowing `$` street pickups, player wallet/health/upgrades,
 * and Pay'n'Spray / Upgrade / Arcade shop spending.
 */
export class CombatEconomySystem {
  private readonly root = new THREE.Group();
  private readonly billGeo: THREE.BoxGeometry;
  private readonly billMat: THREE.MeshStandardMaterial;
  private readonly billTex: THREE.CanvasTexture | null;
  private readonly haloGeo: THREE.RingGeometry;
  private readonly haloMat: THREE.MeshBasicMaterial;

  private readonly pickups: CashPickupItem[] = [];
  private shops: WorldShopLike[] = [];
  private nextPickupId = 1;

  // Player combat & economy state
  private cash: number;
  private totalEarned = 0;
  private health = DEFAULT_MAX_HEALTH;
  private maxHealth = DEFAULT_MAX_HEALTH;
  private upgrades: PlayerUpgrades = {
    sprintLevel: 0,
    meleeLevel: 0,
    armorLevel: 0,
  };

  // 3-hit combo timers
  private comboCount = 0;
  private comboResetTimer = 0;
  private punchCooldown = 0;
  private activePunchStep: 0 | 1 | 2 | 3 = 0;
  private activePunchTimer = 0;

  // Per-target drop throttle so a single ped doesn't spam 10 bundles in 1 second
  private readonly pedDropCooldown = new Map<string, number>();

  // Nearby shop & toast feedback
  private nearbyShop: WorldShopLike | null = null;
  private lastToast = '';
  private toastTimer = 0;
  private disposed = false;

  constructor(scene: THREE.Scene, opts?: { startingCash?: number }) {
    this.cash = opts?.startingCash ?? 100;
    this.root.name = 'combat-economy-pickups';

    this.billTex = createCashBillTexture();
    this.billGeo = new THREE.BoxGeometry(0.21, 0.065, 0.11);
    this.billMat = new THREE.MeshStandardMaterial({
      color: '#4ade80',
      map: this.billTex ?? undefined,
      emissive: '#16a34a',
      emissiveIntensity: 0.55,
      roughness: 0.35,
      metalness: 0.12,
    });

    this.haloGeo = new THREE.RingGeometry(0.14, 0.21, 20);
    this.haloGeo.rotateX(-Math.PI / 2);
    this.haloMat = new THREE.MeshBasicMaterial({
      color: '#4ade80',
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });

    scene.add(this.root);
  }

  /**
   * Register interactive WorldShop markers from miami-map.ts.
   */
  setShops(shops: readonly WorldShopLike[]) {
    this.shops = [...shops];
  }

  /**
   * Scatter ambient street cash stashes (e.g., alleys, pier, beach boardwalk).
   */
  seedStreetStashes(points: ReadonlyArray<{ x: number; z: number; amount?: number }>) {
    for (const pt of points) {
      this.spawnCashPickup(pt.x, pt.z, pt.amount ?? this.randomCashAmount(75, 200));
    }
  }

  private randomCashAmount(min = 50, max = 250): number {
    // Round to crisp $5 increments
    const raw = min + Math.random() * (max - min);
    return Math.max(50, Math.min(250, Math.round(raw / 5) * 5));
  }

  /**
   * Spawn a spinning glowing `$` bill bundle on the ground.
   */
  spawnCashPickup(x: number, z: number, amount?: number): number {
    if (this.disposed) return -1;

    // Evict oldest pickup if over cap
    if (this.pickups.length >= MAX_ACTIVE_PICKUPS) {
      const oldest = this.pickups.shift();
      if (oldest) this.root.remove(oldest.group);
    }

    const value = amount !== undefined ? Math.max(10, Math.round(amount)) : this.randomCashAmount();
    const group = new THREE.Group();
    group.position.set(x, 0, z);

    const billMesh = new THREE.Mesh(this.billGeo, this.billMat);
    billMesh.position.y = 0.22;
    billMesh.castShadow = true;

    const haloMesh = new THREE.Mesh(this.haloGeo, this.haloMat);
    haloMesh.position.y = 0.03;

    group.add(billMesh, haloMesh);
    this.root.add(group);

    const id = this.nextPickupId++;
    this.pickups.push({
      id,
      x,
      z,
      amount: value,
      age: 0,
      phase: Math.random() * Math.PI * 2,
      group,
      billMesh,
      haloMesh,
    });

    return id;
  }

  /**
   * Trigger a player melee punch (chains 1 -> 2 -> 3 combo).
   * Checks a forward cone hitbox in front of the player, applies knockback & damage
   * to nearby pedestrians, drops collectible `$` cash, and triggers an `assault` crime.
   */
  triggerPunch(
    playerX: number,
    playerZ: number,
    playerYaw: number,
    targets: readonly CombatTargetPed[],
    callbacks?: PunchCallbacks
  ): { performed: boolean; hitCount: number; comboStep: 1 | 2 | 3 } {
    if (this.punchCooldown > 0) {
      return {
        performed: false,
        hitCount: 0,
        comboStep: (this.activePunchStep || 1) as 1 | 2 | 3,
      };
    }

    // Advance 3-hit combo
    const nextStep = (this.comboResetTimer > 0 ? (this.comboCount % 3) + 1 : 1) as 1 | 2 | 3;
    this.comboCount = nextStep;
    this.comboResetTimer = COMBO_RESET_WINDOW;
    this.activePunchStep = nextStep;
    this.activePunchTimer = PUNCH_DURATION;
    this.punchCooldown = nextStep === 3 ? PUNCH_COOLDOWN * 1.35 : PUNCH_COOLDOWN;

    const fwdX = Math.sin(playerYaw);
    const fwdZ = Math.cos(playerYaw);
    const damage = this.getMeleeDamage(nextStep);
    const knockbackForce = nextStep === 3 ? 6.2 : nextStep === 2 ? 4.4 : 3.4;

    let hitCount = 0;
    let firstHitPos: { x: number; z: number } | null = null;

    for (const ped of targets) {
      if (ped.isDown) continue;
      const dx = ped.x - playerX;
      const dz = ped.z - playerZ;
      const dist = Math.hypot(dx, dz);
      if (dist > MELEE_RANGE) continue;

      // Forward cone check (generous at very close range so punches feel responsive)
      const dirX = dist > 0.001 ? dx / dist : fwdX;
      const dirZ = dist > 0.001 ? dz / dist : fwdZ;
      const dot = dirX * fwdX + dirZ * fwdZ;
      if (dist > 0.95 && dot < 0.2) continue;

      hitCount++;
      if (!firstHitPos) firstHitPos = { x: ped.x, z: ped.z };

      const currentHp = ped.hp ?? 60;
      const defeated = currentHp - damage <= 0;

      ped.onHit?.({
        damage,
        knockbackX: dirX * knockbackForce,
        knockbackZ: dirZ * knockbackForce,
        comboStep: nextStep,
        defeated,
      });

      // Drop collectible `$` bundle with per-ped throttle (always drops on first hit or finisher)
      const cd = this.pedDropCooldown.get(ped.id) ?? 0;
      if (cd <= 0 || defeated || nextStep === 3) {
        const dropOffset = 0.65;
        const dropX = ped.x + dirX * dropOffset + (Math.random() - 0.5) * 0.35;
        const dropZ = ped.z + dirZ * dropOffset + (Math.random() - 0.5) * 0.35;
        const dropAmt =
          nextStep === 3 || defeated
            ? this.randomCashAmount(110, 250)
            : this.randomCashAmount(50, 145);
        this.spawnCashPickup(dropX, dropZ, dropAmt);
        this.pedDropCooldown.set(ped.id, 3.0);
      }
    }

    callbacks?.onPunchSfx?.(hitCount > 0, nextStep);

    if (hitCount > 0 && firstHitPos) {
      callbacks?.onCrime?.('assault', firstHitPos);
      const comboLabel =
        nextStep === 3 ? 'HEAVY KO COMBO!' : nextStep === 2 ? '2-HIT COMBO!' : 'MELEE HIT!';
      this.showToast(`${comboLabel} Grab the dropped $`);
    }

    return { performed: true, hitCount, comboStep: nextStep };
  }

  /**
   * Interact with the currently nearby WorldShop (`E` key).
   */
  interactWithNearbyShop(callbacks?: ShopInteractCallbacks): {
    success: boolean;
    kind: WorldShopLike['kind'] | null;
    message: string;
  } {
    const shop = this.nearbyShop;
    if (!shop) {
      return { success: false, kind: null, message: '' };
    }

    if (shop.kind === 'arcade') {
      if (shop.cost > 0 && this.cash < shop.cost) {
        const msg = `Need $${shop.cost} for ${shop.name} (have $${this.cash})`;
        this.showToast(msg);
        return { success: false, kind: 'arcade', message: msg };
      }
      if (shop.cost > 0) {
        this.cash -= shop.cost;
        callbacks?.onCashSfx?.();
      }
      const msg = `Entering ${shop.name}...`;
      this.showToast(msg);
      callbacks?.onLaunchArcade?.(shop);
      return { success: true, kind: 'arcade', message: msg };
    }

    if (shop.kind === 'respray') {
      const cost = shop.cost > 0 ? shop.cost : 150;
      if (this.cash < cost) {
        const msg = `Need $${cost} for ${shop.name} (have $${this.cash})`;
        this.showToast(msg);
        return { success: false, kind: 'respray', message: msg };
      }
      const resprayResult = callbacks?.onRespray?.(shop);
      if (resprayResult === false) {
        const msg = `Drive a vehicle into ${shop.name} to respray`;
        this.showToast(msg);
        return { success: false, kind: 'respray', message: msg };
      }
      this.cash -= cost;
      callbacks?.onRespraySfx?.();
      const msg = `Pay'n'Spray -$${cost} · Car repaired & Wanted cleared!`;
      this.showToast(msg);
      return { success: true, kind: 'respray', message: msg };
    }

    if (shop.kind === 'upgrade') {
      const cost = shop.cost > 0 ? shop.cost : 200;
      if (this.cash < cost) {
        const msg = `Need $${cost} for ${shop.name} (have $${this.cash})`;
        this.showToast(msg);
        return { success: false, kind: 'upgrade', message: msg };
      }
      this.cash -= cost;
      this.upgrades = {
        sprintLevel: this.upgrades.sprintLevel + 1,
        meleeLevel: this.upgrades.meleeLevel + 1,
        armorLevel: this.upgrades.armorLevel + 1,
      };
      this.maxHealth = DEFAULT_MAX_HEALTH + this.upgrades.armorLevel * 25;
      this.health = this.maxHealth;
      callbacks?.onCashSfx?.();
      callbacks?.onUpgrade?.(shop, { ...this.upgrades });
      const msg = `Upgraded Lv.${this.upgrades.armorLevel} (-$${cost}) · Sprint/Melee/Armor Boosted!`;
      this.showToast(msg);
      return { success: true, kind: 'upgrade', message: msg };
    }

    return { success: false, kind: null, message: '' };
  }

  /**
   * Per-frame update: advances punch/combo timers, spins/bobs cash pickups,
   * collects pickups walked/driven over, and updates `nearbyShop`.
   */
  update(
    dt: number,
    simTime: number,
    playerX: number,
    playerZ: number,
    inVehicle: boolean,
    callbacks?: CombatUpdateCallbacks
  ): CombatEconomySnapshot {
    const stepDt = Math.min(0.1, Math.max(0, dt));

    // Cooldowns & timers
    if (this.punchCooldown > 0) this.punchCooldown = Math.max(0, this.punchCooldown - stepDt);
    if (this.activePunchTimer > 0) {
      this.activePunchTimer = Math.max(0, this.activePunchTimer - stepDt);
      if (this.activePunchTimer === 0) this.activePunchStep = 0;
    }
    if (this.comboResetTimer > 0) {
      this.comboResetTimer = Math.max(0, this.comboResetTimer - stepDt);
      if (this.comboResetTimer === 0) this.comboCount = 0;
    }
    if (this.toastTimer > 0) {
      this.toastTimer = Math.max(0, this.toastTimer - stepDt);
      if (this.toastTimer === 0) this.lastToast = '';
    }

    // Decay per-pedestrian drop cooldowns
    for (const [id, remaining] of this.pedDropCooldown.entries()) {
      const next = remaining - stepDt;
      if (next <= 0) this.pedDropCooldown.delete(id);
      else this.pedDropCooldown.set(id, next);
    }

    // Animate & check cash pickups
    const collectRadius = inVehicle ? VEHICLE_PICKUP_RADIUS : FOOT_PICKUP_RADIUS;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const item = this.pickups[i];
      item.age += stepDt;

      // Spin + bob glowing bill bundle
      item.billMesh.rotation.y = simTime * 2.8 + item.phase;
      item.billMesh.position.y = 0.22 + Math.sin(simTime * 4.2 + item.phase) * 0.055;
      const pulse = 0.92 + Math.sin(simTime * 5.0 + item.phase) * 0.14;
      item.haloMesh.scale.set(pulse, pulse, 1);

      // Check pickup collection
      const dist = Math.hypot(item.x - playerX, item.z - playerZ);
      if (dist <= collectRadius) {
        this.cash += item.amount;
        this.totalEarned += item.amount;
        this.showToast(`+$${item.amount} Cash collected!`);
        callbacks?.onCashCollected?.(item.amount, { x: item.x, z: item.z });
        this.root.remove(item.group);
        this.pickups.splice(i, 1);
      }
    }

    // Find nearest interactive shop within radius
    let closest: WorldShopLike | null = null;
    let closestDist = Infinity;
    for (const shop of this.shops) {
      const effectiveRadius =
        shop.kind === 'respray' && inVehicle ? shop.radius + 1.6 : shop.radius;
      const d = Math.hypot(shop.x - playerX, shop.z - playerZ);
      if (d <= effectiveRadius && d < closestDist) {
        closest = shop;
        closestDist = d;
      }
    }
    this.nearbyShop = closest;

    return this.getSnapshot();
  }

  addCash(amount: number, reason?: string) {
    const delta = Math.round(amount);
    this.cash = Math.max(0, this.cash + delta);
    if (delta > 0) this.totalEarned += delta;
    if (reason) {
      this.showToast(`${delta >= 0 ? '+' : '-'}$${Math.abs(delta)} · ${reason}`);
    } else if (delta > 0) {
      this.showToast(`+$${delta}`);
    }
  }

  spendCash(amount: number): boolean {
    const cost = Math.max(0, Math.round(amount));
    if (this.cash < cost) return false;
    this.cash -= cost;
    return true;
  }

  applyDamage(amount: number): { health: number; downed: boolean } {
    const dmg = Math.max(0, amount);
    this.health = Math.max(0, this.health - dmg);
    if (this.health <= 0) {
      // Auto-recover at Miami hospital with minor fee
      const fee = Math.min(this.cash, 50);
      this.cash -= fee;
      this.health = this.maxHealth;
      this.comboCount = 0;
      this.showToast(fee > 0 ? `Wasted! Hospital bill -$${fee}` : 'Wasted! Back on the streets');
      return { health: this.health, downed: true };
    }
    return { health: this.health, downed: false };
  }

  heal(amount: number) {
    this.health = Math.min(this.maxHealth, this.health + Math.max(0, amount));
  }

  getSprintMultiplier(): number {
    return 1 + this.upgrades.sprintLevel * 0.12;
  }

  getMeleeDamage(step: 1 | 2 | 3 = 1): number {
    const base = step === 3 ? 52 : step === 2 ? 34 : 26;
    return base + this.upgrades.meleeLevel * 12;
  }

  showToast(message: string, duration = 3.2) {
    this.lastToast = message;
    this.toastTimer = duration;
  }

  getSnapshot(): CombatEconomySnapshot {
    const progress =
      this.activePunchStep > 0
        ? Math.max(0, Math.min(1, 1 - this.activePunchTimer / PUNCH_DURATION))
        : 0;
    return {
      cash: this.cash,
      health: Math.round(this.health),
      maxHealth: this.maxHealth,
      upgrades: { ...this.upgrades },
      comboCount: this.comboCount,
      activePunchStep: this.activePunchStep,
      activePunchProgress: progress,
      nearbyShop: this.nearbyShop,
      lastToast: this.lastToast,
      totalEarned: this.totalEarned,
      activePickups: this.pickups.length,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const item of this.pickups) {
      this.root.remove(item.group);
    }
    this.pickups.length = 0;
    this.root.parent?.remove(this.root);
    this.billGeo.dispose();
    this.billMat.dispose();
    this.billTex?.dispose();
    this.haloGeo.dispose();
    this.haloMat.dispose();
    this.pedDropCooldown.clear();
  }
}
