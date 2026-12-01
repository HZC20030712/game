import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AnchorRegistry, CrateTracker } from './anchors';
import { batchRigid } from './batch-rigid';
import { ClerkAvatar } from './clerk-avatar';
import type { CoastalWater } from './coastal-water';
import { createSingleMeshHumanoid, URBAN_PED_PALETTES } from './humanoid-mesh';
import {
  DistanceTieredGameSign,
  type GameSignDescriptor,
  type StreetTextureLibrary,
  type TextureMemoryEntry,
} from './street-textures';

export type BoathouseDetailMode = 'A' | 'B';
export type BoatPhase = 'idle' | 'approaching' | 'docked' | 'departing';
export type ClerkTask =
  | 'idle_stall'
  | 'to_berth'
  | 'to_stall_carry'
  | 'to_inside'
  | 'inside_closed';

export interface BoathouseStateSnapshot {
  buildingId: string;
  isOpen: boolean;
  detailMode: BoathouseDetailMode;
  boatPhase: BoatPhase;
  clerkTask: ClerkTask;
  shelfCount: number;
  activeVisitors: number;
  signNearLoaded: boolean;
  bellNotice: string | null;
}

export interface PickableTarget {
  kind: 'bell' | 'game-sign' | 'boathouse';
  buildingId: string;
  zoneId?: 'beach';
  mesh: THREE.Object3D;
}

interface QueueVisitor {
  id: string;
  anchorId: string;
  mesh: THREE.Mesh;
  state: 'wandering' | 'approaching' | 'dwelling' | 'dispersing';
  dwellRemaining: number;
  homePos: THREE.Vector3;
}

const BOATHOUSE_ID = 'boathouse-01';
const CLERK_ID = 'clerk-01';

/**
 * Step 2 Vertical Slice: "一段街、一间店、一名店员、一艘船"
 * - Waterfront street segment (x = -4.6..+2.0, z = 0.0..5.2) with 2002 GTA / Taipei Rush
 *   scale shophouses, shared 512px facade atlas, sidewalks, red/yellow curbs, crosswalk,
 *   striped awnings, projecting vertical/horizontal signs, and soft contact shadows.
 * - Pier Boathouse (`boathouse-01`) with live A/B thickness toggle (A = facade only,
 *   B = facade + recessed doorway + articulated door leaf + awning + 3D window frames +
 *   window light + double-sided distance-tiered D1 game signboard + cargo shelf).
 * - Adult-proportion clerk (`ClerkAvatar`) + Calling Boat + Pier Bell + Queue Visitors,
 *   all referencing `AnchorRegistry` and driven strictly by `simTime` / `dt`.
 */
export class WaterfrontDistrict {
  readonly root = new THREE.Group();
  readonly anchors = new AnchorRegistry();
  readonly crates = new CrateTracker();
  readonly pickables: PickableTarget[] = [];

  private readonly boathouseRoot = new THREE.Group();
  private readonly boathouseDetailBGroup = new THREE.Group();
  private readonly doorPivot = new THREE.Group();
  private readonly windowGlowMat: THREE.MeshStandardMaterial;
  private readonly shelfCratesGroup = new THREE.Group();
  private readonly shelfCrateMeshes: THREE.Mesh[] = [];

  private readonly bellPivot = new THREE.Group();
  private readonly bellPulseRing: THREE.Mesh;
  private readonly bellPulseMat: THREE.MeshBasicMaterial;
  private bellSwingTime = 0;
  private bellPulseTime = 0;
  private bellNotice: string | null = null;
  private bellNoticeTimer = 0;

  private readonly boatGroup = new THREE.Group();
  private readonly boatCrateMesh: THREE.Mesh;
  private readonly boatOffshorePos = new THREE.Vector3(-4.0, 0, 17.6);
  private readonly boatBerthPos = new THREE.Vector3(-1.6, 0, 14.55);
  private boatPhase: BoatPhase = 'idle';
  private boatProgress = 0;
  private activeCrateId: string | null = null;

  private readonly clerk = new ClerkAvatar();
  private clerkTask: ClerkTask = 'idle_stall';
  private clerkCarriedCrateId: string | null = null;

  private visitors: QueueVisitor[] = [];
  private readonly gameSign: DistanceTieredGameSign;
  private readonly gameSignWorldPos = new THREE.Vector3();

  private isOpen = true;
  private detailMode: BoathouseDetailMode = 'B';
  private doorAngle = 1.25; // radians open
  private boathouseFocused = false;
  private lastStateHash = '';
  private onStateChange?: (snapshot: BoathouseStateSnapshot) => void;

  private readonly tempVec = new THREE.Vector3();

  constructor(
    private readonly textures: StreetTextureLibrary,
    onStateChange?: (snapshot: BoathouseStateSnapshot) => void
  ) {
    this.root.name = 'waterfront-district';
    this.onStateChange = onStateChange;

    this.windowGlowMat = new THREE.MeshStandardMaterial({
      color: '#ffe6a3',
      emissive: '#ffb84d',
      emissiveIntensity: 1.15,
      roughness: 0.3,
    });

    this.bellPulseMat = new THREE.MeshBasicMaterial({
      color: '#fbbf24',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
    });
    this.bellPulseRing = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.34, 24),
      this.bellPulseMat
    );
    this.bellPulseRing.rotation.x = -Math.PI / 2;

    this.boatCrateMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.24, 0.28),
      new THREE.MeshStandardMaterial({ color: '#c08a4c', roughness: 0.82 })
    );

    this.buildStreetSegment();
    this.gameSign = this.buildBoathouseAndAnchors();
    this.buildPierBell();
    this.buildCallingBoat();
    this.buildVisitors();

    // Place clerk initially at stall anchor
    const stall = this.anchors.resolve('bh-stall', this.tempVec);
    if (stall) {
      this.clerk.root.position.copy(stall.worldPosition);
      this.clerk.root.rotation.y = stall.worldYaw;
    }
    this.root.add(this.clerk.root);
  }

  /**
   * 1. "一段街" — 2002 GTA / Taipei Rush waterfront street segment approaching the pier.
   * Replaces toy-like blocks at (1,4) and (3,4) with world-tiled 512px facade shophouses,
   * sidewalks, red/yellow painted curbs, crosswalk, awnings, vertical/horizontal signs,
   * and Papercraft contact shadows. Merged via batchRigid for minimal Draw Calls.
   */
  private buildStreetSegment() {
    const streetStatic = new THREE.Group();
    streetStatic.name = 'waterfront-street-static';

    // Shared tiled facade material (world-scale UVs)
    const facadeMatWarm = new THREE.MeshStandardMaterial({
      map: this.textures.facadeAtlas,
      color: '#efe7dc',
      roughness: 0.82,
      metalness: 0.04,
    });
    const facadeMatCool = new THREE.MeshStandardMaterial({
      map: this.textures.facadeAtlas,
      color: '#dce4ea',
      roughness: 0.82,
      metalness: 0.04,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodPlankTex,
      color: '#d9c5ad',
      roughness: 0.86,
      metalness: 0.02,
    });
    const seawallMat = new THREE.MeshStandardMaterial({
      map: this.textures.seawallTex,
      color: '#cfd4d6',
      roughness: 0.88,
      metalness: 0.03,
    });

    // Unified material roughness so batchRigid collapses all untextured parts into 1 draw call
    const solid = (hex: string) =>
      new THREE.MeshStandardMaterial({ color: hex, roughness: 0.78, metalness: 0.04 });

    // Helper: create a box with world-scaled UVs for crisp facade tiling
    const addTiledFacadeBox = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      mat: THREE.MeshStandardMaterial
    ) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      const uv = geo.attributes.uv;
      const norm = geo.attributes.normal;
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const nx = Math.abs(norm.getX(i));
        const ny = Math.abs(norm.getY(i));
        if (ny > 0.5) {
          uv.setXY(i, 0.05, 0.05); // roof uses plain concrete corner
        } else if (nx > 0.5) {
          uv.setXY(i, (pos.getZ(i) + d / 2) / 2.2, (pos.getY(i) + h / 2) / 2.1);
        } else {
          uv.setXY(i, (pos.getX(i) + w / 2) / 2.2, (pos.getY(i) + h / 2) / 2.1);
        }
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      streetStatic.add(mesh);
    };

    // ── Sidewalks + Red/Yellow Taipei-style Curbs along the coastal avenue (x = -1.6) ──
    for (const sideX of [-3.35, 0.15]) {
      const sidewalk = new THREE.Mesh(
        new THREE.BoxGeometry(1.15, 0.09, 5.1),
        solid('#b8b4ac')
      );
      sidewalk.position.set(sideX, 0.045, 2.55);
      streetStatic.add(sidewalk);
    }

    // Alternating red & yellow curbs flanking the road edge (x = -2.76 and x = -0.44)
    for (let seg = 0; seg < 10; seg++) {
      const cz = 0.25 + seg * 0.5;
      const curbColor = seg % 2 === 0 ? '#c84b3e' : '#dfae32';
      for (const cx of [-2.76, -0.44]) {
        const curb = new THREE.Mesh(
          new THREE.BoxGeometry(0.11, 0.11, 0.48),
          solid(curbColor)
        );
        curb.position.set(cx, 0.055, cz);
        streetStatic.add(curb);
      }
    }

    // Waterfront Zebra Crosswalk right before the seawall & pier entrance (z = 4.45)
    for (let i = 0; i < 5; i++) {
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.025, 0.62),
        solid('#e8e4dc')
      );
      stripe.position.set(-2.4 + i * 0.4, 0.032, 4.45);
      streetStatic.add(stripe);
    }

    // Textured Seawall Cap + Pier Boardwalk overlay for rich close-up grain
    const seawallCap = new THREE.Mesh(
      new THREE.BoxGeometry(11.0, 0.30, 0.52),
      seawallMat
    );
    seawallCap.position.set(-1.5, 0.15, 5.1);
    streetStatic.add(seawallCap);

    const pierPlankOverlay = new THREE.Mesh(
      new THREE.BoxGeometry(1.82, 0.04, 8.45),
      woodMat
    );
    pierPlankOverlay.position.set(-1.6, 0.255, 10.0);
    streetStatic.add(pierPlankOverlay);

    // Low wooden pier bollards along both sides
    for (const bz of [6.4, 8.4, 10.4, 12.4, 13.9]) {
      for (const bx of [-2.42, -0.78]) {
        const bollard = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.065, 0.34, 6),
          solid('#5c4632')
        );
        bollard.position.set(bx, 0.42, bz);
        streetStatic.add(bollard);
      }
    }

    // ── West Corner Shophouse (replaces toy GLB at gx=1, gz=4 -> x=-4.8, z=4.0) ──
    addTiledFacadeBox(-4.65, 1.95, 3.65, 2.35, 3.85, 2.85, facadeMatWarm);
    // Roof parapet + rooftop water tank / AC
    const westParapet = new THREE.Mesh(
      new THREE.BoxGeometry(2.45, 0.22, 2.95),
      solid('#8f857a')
    );
    westParapet.position.set(-4.65, 3.92, 3.65);
    streetStatic.add(westParapet);

    // West ground-floor arcade fascia + striped awning facing avenue (+X)
    const westFascia = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.42, 2.7),
      solid('#2d4a5e')
    );
    westFascia.position.set(-3.44, 1.48, 3.65);
    streetStatic.add(westFascia);

    for (let s = 0; s < 6; s++) {
      const awningStrip = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.06, 0.42),
        solid(s % 2 === 0 ? '#c94a38' : '#ede7dc')
      );
      awningStrip.position.set(-3.22, 1.24, 2.58 + s * 0.43);
      awningStrip.rotation.z = -0.26;
      streetStatic.add(awningStrip);
    }

    // Projecting vertical Taipei-style street sign on West Shophouse
    const westVertSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 1.35, 0.12),
      solid('#1f7a8c')
    );
    westVertSign.position.set(-3.22, 2.48, 4.78);
    streetStatic.add(westVertSign);
    const westVertSignTrim = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 1.12, 0.14),
      solid('#f4d35e')
    );
    westVertSignTrim.position.set(-3.22, 2.48, 4.78);
    streetStatic.add(westVertSignTrim);

    // ── East Corner Shophouse (replaces toy GLB at gx=3, gz=4 -> x=+1.55, z=3.75) ──
    addTiledFacadeBox(1.55, 1.65, 3.65, 2.25, 3.25, 2.65, facadeMatCool);
    const eastParapet = new THREE.Mesh(
      new THREE.BoxGeometry(2.35, 0.2, 2.75),
      solid('#7e8991')
    );
    eastParapet.position.set(1.55, 3.32, 3.65);
    streetStatic.add(eastParapet);

    // East ground-floor awning facing avenue (-X)
    for (let s = 0; s < 5; s++) {
      const awningStrip = new THREE.Mesh(
        new THREE.BoxGeometry(0.52, 0.06, 0.46),
        solid(s % 2 === 0 ? '#2b6cb0' : '#f1ece2')
      );
      awningStrip.position.set(0.18, 1.22, 2.72 + s * 0.46);
      awningStrip.rotation.z = 0.26;
      streetStatic.add(awningStrip);
    }

    // Horizontal & vertical shopfront signs on East Shophouse
    const eastHorizSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.36, 2.1),
      solid('#d97706')
    );
    eastHorizSign.position.set(0.38, 1.48, 3.65);
    streetStatic.add(eastHorizSign);

    const eastVertSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 1.15, 0.12),
      solid('#be3455')
    );
    eastVertSign.position.set(0.18, 2.35, 4.72);
    streetStatic.add(eastVertSign);

    batchRigid(streetStatic, true);
    this.root.add(streetStatic);

    // Soft contact shadow decals merged into 1 single draw call (Papercraft grounding)
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.textures.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const shadowSpecs: Array<[number, number, number, number]> = [
      [-4.65, 3.65, 3.1, 3.5],
      [1.55, 3.65, 2.95, 3.3],
      [0.65, 6.75, 2.7, 2.95],
    ];
    const shadowGeos = shadowSpecs.map(([x, z, sx, sz]) => {
      const g = new THREE.PlaneGeometry(sx, sz);
      g.rotateX(-Math.PI / 2);
      g.translate(x, 0.036, z);
      return g;
    });
    const mergedShadow = mergeGeometries(shadowGeos, false);
    shadowGeos.forEach((g) => g.dispose());
    if (mergedShadow) {
      this.root.add(new THREE.Mesh(mergedShadow, shadowMat));
    }
  }

  /**
   * 2. "一间店" — Pier Boathouse (`boathouse-01`) with live A/B thickness comparison
   * and distance-tiered D1 game signboard.
   */
  private buildBoathouseAndAnchors(): DistanceTieredGameSign {
    this.boathouseRoot.name = BOATHOUSE_ID;
    this.boathouseRoot.position.set(0.65, 0.14, 6.75);
    this.root.add(this.boathouseRoot);
    this.anchors.registerBuilding(BOATHOUSE_ID, this.boathouseRoot);

    const solid = (hex: string) =>
      new THREE.MeshStandardMaterial({ color: hex, roughness: 0.78, metalness: 0.04 });

    // ── Mode A base shell (facade texture only) ──
    const baseShell = new THREE.Group();
    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(2.15, 0.14, 2.45),
      new THREE.MeshStandardMaterial({
        map: this.textures.woodPlankTex,
        color: '#ccb69d',
        roughness: 0.85,
      })
    );
    plinth.position.y = 0.07;
    baseShell.add(plinth);

    const wallMat = new THREE.MeshStandardMaterial({
      map: this.textures.facadeAtlas,
      color: '#f2e8da',
      roughness: 0.8,
      metalness: 0.03,
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.65, 2.15), wallMat);
    body.position.y = 0.96;
    baseShell.add(body);

    // Pitched coastal tin roof
    const roofL = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 0.09, 2.42),
      solid('#356173')
    );
    roofL.position.set(-0.52, 1.98, 0);
    roofL.rotation.z = 0.34;
    const roofR = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 0.09, 2.42),
      solid('#356173')
    );
    roofR.position.set(0.52, 1.98, 0);
    roofR.rotation.z = -0.34;
    baseShell.add(roofL, roofR);

    batchRigid(baseShell, true);
    this.boathouseRoot.add(baseShell);

    // ── Mode B architectural thickness layer (doorway, awning, window frames, shelf, sign) ──
    const detailBStatic = new THREE.Group();

    // Recessed door surround facing pier (-X side, x = -0.95)
    const doorVoid = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 1.18, 0.68),
      solid('#181f26')
    );
    doorVoid.position.set(-0.94, 0.72, 0.15);
    detailBStatic.add(doorVoid);

    // Door jambs + lintel
    const jambL = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 1.24, 0.08),
      solid('#5c4028')
    );
    jambL.position.set(-0.96, 0.75, -0.22);
    const jambR = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 1.24, 0.08),
      solid('#5c4028')
    );
    jambR.position.set(-0.96, 0.75, 0.52);
    const lintel = new THREE.Mesh(
      new THREE.BoxGeometry(0.13, 0.1, 0.86),
      solid('#5c4028')
    );
    lintel.position.set(-0.96, 1.38, 0.15);
    detailBStatic.add(jambL, jambR, lintel);

    // Striped canopy awning over doorway & counter window (-X face)
    for (let s = 0; s < 5; s++) {
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.68, 0.05, 0.36),
        solid(s % 2 === 0 ? '#d9534f' : '#f7f3eb')
      );
      strip.position.set(-1.26, 1.48, -0.74 + s * 0.37);
      strip.rotation.z = 0.28;
      detailBStatic.add(strip);
    }

    // Service window frame (-X face, north of door) + front sea window (+Z face)
    const winFrameSide = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.58, 0.68),
      solid('#465866')
    );
    winFrameSide.position.set(-0.96, 1.0, -0.62);
    const winSillSide = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.06, 0.78),
      solid('#785638')
    );
    winSillSide.position.set(-1.03, 0.7, -0.62);

    const winFrameSea = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.58, 0.1),
      solid('#465866')
    );
    winFrameSea.position.set(0, 1.02, 1.08);
    detailBStatic.add(winFrameSide, winSillSide, winFrameSea);

    // Outdoor cargo shelf (stall) on south-west deck beside door
    const shelfFrame = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.42, 0.86),
      solid('#7a593b')
    );
    shelfFrame.position.set(-1.18, 0.34, 0.92);
    detailBStatic.add(shelfFrame);

    // Projecting signboard bracket arm + frame (merged into detailBStatic = 0 extra draw calls!)
    const signArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.06, 0.06),
      solid('#334155')
    );
    signArm.position.set(-1.32, 1.82, -0.82);
    const signFrame = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.68, 0.08),
      solid('#1e293b')
    );
    signFrame.position.set(-1.42, 1.45, -0.82);
    detailBStatic.add(signArm, signFrame);

    batchRigid(detailBStatic, true);
    this.boathouseDetailBGroup.add(detailBStatic);

    // ── Articulated hinged door leaf (batched to 1 draw call, independent pivot) ──
    this.doorPivot.position.set(-0.97, 0.14, -0.18);
    const doorLeaf = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 1.16, 0.64),
      solid('#8f5932')
    );
    doorLeaf.position.set(0, 0.58, 0.32);
    const doorHandle = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.04, 0.09),
      solid('#facc15')
    );
    doorHandle.position.set(-0.02, 0.56, 0.55);
    this.doorPivot.add(doorLeaf, doorHandle);
    batchRigid(this.doorPivot, true);
    this.doorPivot.rotation.y = this.doorAngle;
    this.boathouseDetailBGroup.add(this.doorPivot);

    // ── Toggleable warm interior window panes (merged to 1 draw call) ──
    const paneSideGeo = new THREE.PlaneGeometry(0.56, 0.46);
    paneSideGeo.rotateY(-Math.PI / 2);
    paneSideGeo.translate(-1.02, 1.0, -0.62);
    const paneSeaGeo = new THREE.PlaneGeometry(0.72, 0.46);
    paneSeaGeo.translate(0, 1.02, 1.14);
    const mergedPanes = mergeGeometries([paneSideGeo, paneSeaGeo], false)!;
    paneSideGeo.dispose();
    paneSeaGeo.dispose();
    this.boathouseDetailBGroup.add(
      new THREE.Mesh(mergedPanes, this.windowGlowMat)
    );

    // ── Double-sided Distance-Tiered Game Signboard (merged to 1 draw call) ──
    const signNorthGeo = new THREE.PlaneGeometry(0.62, 0.62);
    signNorthGeo.rotateY(Math.PI);
    signNorthGeo.translate(-1.42, 1.45, -0.865);
    const signSouthGeo = new THREE.PlaneGeometry(0.62, 0.62);
    signSouthGeo.translate(-1.42, 1.45, -0.775);
    const mergedSignFacesGeo = mergeGeometries(
      [signNorthGeo, signSouthGeo],
      false
    )!;
    signNorthGeo.dispose();
    signSouthGeo.dispose();
    const signFacesMesh = new THREE.Mesh(mergedSignFacesGeo);

    this.boathouseDetailBGroup.add(signFacesMesh);
    this.boathouseRoot.add(this.boathouseDetailBGroup);

    // Stacked cargo crates on outdoor shelf (visible up to 6)
    this.boathouseRoot.add(this.shelfCratesGroup);
    const crateGeo = new THREE.BoxGeometry(0.24, 0.2, 0.24);
    const crateMat = new THREE.MeshStandardMaterial({
      color: '#c68b49',
      roughness: 0.82,
    });
    for (let i = 0; i < 6; i++) {
      const c = new THREE.Mesh(crateGeo, crateMat);
      const col = i % 3;
      const row = Math.floor(i / 3);
      c.position.set(-1.18, 0.65 + row * 0.21, 0.68 + col * 0.26);
      c.castShadow = true;
      c.visible = false;
      this.shelfCrateMeshes.push(c);
      this.shelfCratesGroup.add(c);
    }

    // Invisible click hitboxes for clear 3-way routing:
    // (1) Game Signboard -> direct enter D1 game
    const signHit = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.95, 0.45),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    signHit.position.set(-1.42, 1.45, -0.82);
    this.boathouseRoot.add(signHit);
    this.pickables.push({
      kind: 'game-sign',
      buildingId: BOATHOUSE_ID,
      zoneId: 'beach',
      mesh: signHit,
    });

    // (2) Boathouse Building -> focus & toggle Open/Close
    const houseHit = new THREE.Mesh(
      new THREE.BoxGeometry(2.25, 2.25, 2.5),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    houseHit.position.set(0, 1.12, 0);
    this.boathouseRoot.add(houseHit);
    this.pickables.push({
      kind: 'boathouse',
      buildingId: BOATHOUSE_ID,
      mesh: houseHit,
    });

    // ── Register Unified BuildingAnchors (all relative to boathouse-01) ──
    this.anchors.registerAnchor({
      id: 'bh-door',
      buildingId: BOATHOUSE_ID,
      purpose: 'door',
      localPosition: [-1.25, 0.08, 0.15],
      localYaw: -Math.PI / 2,
      capacity: 2,
    });
    this.anchors.registerAnchor({
      id: 'bh-stall',
      buildingId: BOATHOUSE_ID,
      purpose: 'stall',
      localPosition: [-1.58, 0.08, 0.85],
      localYaw: -Math.PI / 2,
      capacity: 1,
    });
    this.anchors.registerAnchor({
      id: 'bh-queue-1',
      buildingId: BOATHOUSE_ID,
      purpose: 'queue',
      localPosition: [-1.62, 0.08, -0.58],
      localYaw: Math.PI / 2,
      capacity: 1,
    });
    this.anchors.registerAnchor({
      id: 'bh-queue-2',
      buildingId: BOATHOUSE_ID,
      purpose: 'queue',
      localPosition: [-1.92, 0.08, -0.92],
      localYaw: Math.PI / 2,
      capacity: 1,
    });
    this.anchors.registerAnchor({
      id: 'bh-bell',
      buildingId: BOATHOUSE_ID,
      purpose: 'bell',
      localPosition: [-1.52, 0.12, 1.75],
      localYaw: 0,
      capacity: 1,
    });
    this.anchors.registerAnchor({
      id: 'bh-berth',
      buildingId: BOATHOUSE_ID,
      purpose: 'berth',
      localPosition: [-2.25, 0.14, 6.85],
      localYaw: 0,
      capacity: 1,
    });
    this.anchors.registerAnchor({
      id: 'bh-window-light',
      buildingId: BOATHOUSE_ID,
      purpose: 'windowLight',
      localPosition: [-1.02, 1.0, -0.62],
      localYaw: -Math.PI / 2,
      capacity: 1,
    });

    return new DistanceTieredGameSign([signFacesMesh], '#f59e0b');
  }

  /**
   * Pier Bell mounted at the `bh-bell` anchor (Interaction 1 trigger).
   */
  private buildPierBell() {
    const bellAnchor = this.anchors.resolve('bh-bell', this.tempVec);
    const bx = bellAnchor ? bellAnchor.worldPosition.x : -0.87;
    const bz = bellAnchor ? bellAnchor.worldPosition.z : 8.5;

    const standGroup = new THREE.Group();
    standGroup.position.set(bx, 0.26, bz);

    const postMat = new THREE.MeshStandardMaterial({
      color: '#4a3728',
      roughness: 0.85,
    });
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.065, 1.05, 8),
      postMat
    );
    post.position.y = 0.52;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.06, 0.06), postMat);
    arm.position.set(-0.14, 1.0, 0);
    standGroup.add(post, arm);
    batchRigid(standGroup, true);

    // Swinging brass bell (independent pivot)
    this.bellPivot.position.set(-0.28, 0.97, 0);
    const brassMat = new THREE.MeshStandardMaterial({
      color: '#f59e0b',
      emissive: '#b45309',
      emissiveIntensity: 0.25,
      roughness: 0.28,
      metalness: 0.72,
    });
    const bellBody = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 0.22, 10),
      brassMat
    );
    bellBody.position.y = -0.11;
    const clapper = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 8, 8),
      brassMat
    );
    clapper.position.y = -0.22;
    this.bellPivot.add(bellBody, clapper);
    batchRigid(this.bellPivot, true);
    standGroup.add(this.bellPivot);

    // Feedback pulse ring at bell base (hidden when idle to save 1 Draw Call)
    this.bellPulseRing.position.set(0, 0.03, 0);
    this.bellPulseRing.visible = false;
    standGroup.add(this.bellPulseRing);

    // Generous click hitbox for mobile tap ergonomics
    const bellHit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 1.35, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    bellHit.position.set(-0.1, 0.65, 0);
    standGroup.add(bellHit);
    this.pickables.push({
      kind: 'bell',
      buildingId: BOATHOUSE_ID,
      mesh: bellHit,
    });

    this.root.add(standGroup);
  }

  /**
   * Calling Cargo Boat that sails from offshore to `bh-berth` when the pier bell is rung.
   */
  private buildCallingBoat() {
    this.boatGroup.name = 'pier-cargo-boat';
    const hullGroup = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({
      color: '#e6dfd3',
      roughness: 0.78,
      metalness: 0.04,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: '#c84b3e',
      roughness: 0.78,
      metalness: 0.04,
    });
    const cabinMat = new THREE.MeshStandardMaterial({
      color: '#2d5d73',
      roughness: 0.78,
      metalness: 0.04,
    });

    const hull = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.32, 2.0), hullMat);
    hull.position.y = 0.08;
    const bow = new THREE.Mesh(
      new THREE.ConeGeometry(0.54, 0.72, 4),
      hullMat
    );
    bow.rotation.x = -Math.PI / 2;
    bow.rotation.y = Math.PI / 4;
    bow.position.set(0, 0.09, -1.32);
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.99, 0.08, 1.98),
      trimMat
    );
    stripe.position.y = 0.2;
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.45, 0.75),
      cabinMat
    );
    cabin.position.set(0, 0.44, 0.35);
    hullGroup.add(hull, bow, stripe, cabin);
    batchRigid(hullGroup, true);
    this.boatGroup.add(hullGroup);

    this.boatCrateMesh.position.set(0, 0.34, -0.45);
    this.boatCrateMesh.castShadow = true;
    this.boatCrateMesh.visible = false;
    this.boatGroup.add(this.boatCrateMesh);

    this.boatGroup.position.copy(this.boatOffshorePos);
    this.boatGroup.rotation.y = 0.5;
    this.root.add(this.boatGroup);
  }

  /**
   * 2 realistic adult-proportion waterfront visitors that pause at `bh-queue-*`
   * when cargo arrives and disperse cleanly when the shop closes.
   */
  private buildVisitors() {
    const queueAnchors = ['bh-queue-1', 'bh-queue-2'];
    const homes = [
      new THREE.Vector3(-3.3, 0.08, 4.9),
      new THREE.Vector3(2.3, 0.08, 7.6),
    ];

    for (let i = 0; i < 2; i++) {
      const palette = URBAN_PED_PALETTES[i % URBAN_PED_PALETTES.length];
      const mesh = createSingleMeshHumanoid(palette, `visitor-${i + 1}`);
      mesh.position.copy(homes[i]);
      this.root.add(mesh);

      this.visitors.push({
        id: `visitor-${i + 1}`,
        anchorId: queueAnchors[i],
        mesh,
        state: 'wandering',
        dwellRemaining: 0,
        homePos: homes[i],
      });
    }
  }

  setGameSignDescriptor(desc: GameSignDescriptor | null) {
    this.gameSign.setGame(desc);
  }

  setDetailMode(mode: BoathouseDetailMode) {
    if (this.detailMode === mode) return;
    this.detailMode = mode;
    this.boathouseDetailBGroup.visible = mode === 'B';
    this.emitStateIfChanged();
  }

  setBoathouseFocused(focused: boolean) {
    this.boathouseFocused = focused;
  }

  /**
   * Interaction 1: Ring Pier Bell -> Call Boat (idempotent while boat active).
   */
  ringBell(): { accepted: boolean; message: string } {
    // Always trigger visual feedback
    this.bellSwingTime = 1.1;
    this.bellPulseTime = 0.85;

    if (!this.isOpen) {
      this.setBellNotice('船屋已打烊，先切换营业再召船');
      this.emitStateIfChanged();
      return { accepted: false, message: '船屋已打烊' };
    }

    if (this.boatPhase !== 'idle') {
      this.setBellNotice('货船正在靠泊作业中（防重复召船）');
      this.emitStateIfChanged();
      return { accepted: false, message: '货船正在靠泊作业中' };
    }

    this.boatPhase = 'approaching';
    this.boatProgress = 0;
    this.activeCrateId = this.crates.createCrate();
    this.boatCrateMesh.visible = true;
    this.setBellNotice('铃声已响，货船正在靠岸...');
    this.emitStateIfChanged();
    return { accepted: true, message: '货船正在靠岸' };
  }

  /**
   * Interaction 2: Toggle Boathouse Open / Closed (whole-building linked behavior).
   */
  setOpen(open: boolean) {
    if (this.isOpen === open) return;
    this.isOpen = open;

    if (!open) {
      // Disperse all queued visitors and release their queue anchors immediately
      for (const v of this.visitors) {
        this.anchors.release(v.anchorId, v.id);
        v.state = 'dispersing';
        v.dwellRemaining = 0;
      }

      // If clerk was walking empty to berth, cancel & release berth anchor;
      // If clerk is already carrying a crate, let them finish delivering it first!
      if (this.clerkTask === 'to_berth') {
        this.anchors.release('bh-berth', CLERK_ID);
        if (this.activeCrateId) {
          this.crates.cancelCrate(this.activeCrateId);
          this.activeCrateId = null;
          this.boatCrateMesh.visible = false;
        }
        if (this.boatPhase === 'docked') {
          this.boatPhase = 'departing';
          this.boatProgress = 0;
        }
        this.clerkTask = 'to_inside';
      } else if (this.clerkTask === 'idle_stall') {
        this.anchors.release('bh-stall', CLERK_ID);
        this.clerkTask = 'to_inside';
      }
      this.setBellNotice('正在打烊：交完手头货物后关门熄灯');
    } else {
      // Reopen: open door, light window, clerk returns to stall
      this.clerk.root.visible = true;
      this.clerkTask = 'idle_stall';
      const door = this.anchors.resolve('bh-door', this.tempVec);
      if (door) this.clerk.root.position.copy(door.worldPosition);
      this.setBellNotice('船屋已恢复营业');
    }

    this.emitStateIfChanged();
  }

  private setBellNotice(msg: string) {
    this.bellNotice = msg;
    this.bellNoticeTimer = 3.2;
  }

  /**
   * Advance all waterfront simulations strictly from `dt` and `simTime`
   * (zero wall-clock timers, so pause/resume across D1 iframe never jumps).
   */
  update(
    dt: number,
    simTime: number,
    cameraPos: THREE.Vector3,
    ocean: CoastalWater | null
  ) {
    // 1. Update distance-tiered game signboard
    this.boathouseRoot.updateMatrixWorld(true);
    this.gameSignWorldPos.set(-1.42, 1.45, -0.82).applyMatrix4(this.boathouseRoot.matrixWorld);
    const distToSign = cameraPos.distanceTo(this.gameSignWorldPos);
    this.gameSign.updateDistance(distToSign, this.boathouseFocused, 13.5);

    // 2. Bell visual swing & pulse feedback
    if (this.bellSwingTime > 0) {
      this.bellSwingTime = Math.max(0, this.bellSwingTime - dt);
      this.bellPivot.rotation.z =
        Math.sin(this.bellSwingTime * 24) * 0.45 * (this.bellSwingTime / 1.1);
    } else {
      this.bellPivot.rotation.z = 0;
    }

    if (this.bellPulseTime > 0) {
      this.bellPulseRing.visible = true;
      this.bellPulseTime = Math.max(0, this.bellPulseTime - dt);
      const t = 1 - this.bellPulseTime / 0.85;
      const s = 1 + t * 2.6;
      this.bellPulseRing.scale.set(s, s, 1);
      this.bellPulseMat.opacity = (1 - t) * 0.85;
    } else {
      this.bellPulseRing.visible = false;
      this.bellPulseMat.opacity = 0;
    }

    if (this.bellNoticeTimer > 0) {
      this.bellNoticeTimer = Math.max(0, this.bellNoticeTimer - dt);
      if (this.bellNoticeTimer === 0) {
        this.bellNotice = null;
      }
    }

    // 3. Calling Boat trajectory
    this.updateBoat(dt, simTime, ocean);

    // 4. Clerk state machine (purely anchor-driven)
    this.updateClerk(dt, simTime);

    // 5. Visitors at service window
    this.updateVisitors(dt, simTime);

    // 6. Articulated door & interior window light (linked to open state + clerk inside)
    const shouldDoorOpen = this.isOpen || this.clerkTask !== 'inside_closed';
    const targetDoorAngle = shouldDoorOpen ? 1.25 : 0;
    this.doorAngle += (targetDoorAngle - this.doorAngle) * Math.min(1, dt * 6);
    this.doorPivot.rotation.y = this.doorAngle;

    const shouldLightOn = this.isOpen || this.clerkTask !== 'inside_closed';
    const targetEmissive = shouldLightOn ? 1.15 : 0.0;
    this.windowGlowMat.emissiveIntensity +=
      (targetEmissive - this.windowGlowMat.emissiveIntensity) *
      Math.min(1, dt * 5);
    this.windowGlowMat.color.set(shouldLightOn ? '#ffe6a3' : '#24303a');

    this.emitStateIfChanged();
  }

  private updateBoat(dt: number, simTime: number, ocean: CoastalWater | null) {
    if (this.boatPhase === 'approaching') {
      this.boatProgress = Math.min(1, this.boatProgress + dt * 0.34);
      const ease = 1 - Math.pow(1 - this.boatProgress, 3);
      this.boatGroup.position.lerpVectors(
        this.boatOffshorePos,
        this.boatBerthPos,
        ease
      );
      this.boatGroup.rotation.y = THREE.MathUtils.lerp(0.55, 0.0, ease);

      if (this.boatProgress >= 1) {
        this.boatPhase = 'docked';
        if (this.isOpen && this.clerkTask === 'idle_stall') {
          if (this.anchors.acquire('bh-berth', CLERK_ID)) {
            this.clerkTask = 'to_berth';
          }
        } else if (!this.isOpen) {
          this.boatPhase = 'departing';
          this.boatProgress = 0;
        }
      }
    } else if (this.boatPhase === 'departing') {
      this.boatProgress = Math.min(1, this.boatProgress + dt * 0.28);
      const ease = this.boatProgress * this.boatProgress;
      this.boatGroup.position.lerpVectors(
        this.boatBerthPos,
        this.boatOffshorePos,
        ease
      );
      this.boatGroup.rotation.y = THREE.MathUtils.lerp(0.0, 0.55, ease);

      if (this.boatProgress >= 1) {
        this.boatPhase = 'idle';
        this.boatProgress = 0;
      }
    }

    ocean?.floatBoat(this.boatGroup, simTime);
  }

  private updateClerk(dt: number, simTime: number) {
    const moveToward = (target: THREE.Vector3, speed: number): boolean => {
      const dx = target.x - this.clerk.root.position.x;
      const dz = target.z - this.clerk.root.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 0.12) {
        this.clerk.root.position.x = target.x;
        this.clerk.root.position.z = target.z;
        return true;
      }
      const step = Math.min(dist, speed * dt);
      this.clerk.root.position.x += (dx / dist) * step;
      this.clerk.root.position.z += (dz / dist) * step;
      this.clerk.root.rotation.y = Math.atan2(dx, dz);
      return false;
    };

    let isWalking = false;

    if (this.clerkTask === 'idle_stall') {
      const stall = this.anchors.resolve('bh-stall', this.tempVec);
      if (stall) {
        const arrived = moveToward(stall.worldPosition, 2.2);
        isWalking = !arrived;
        if (arrived) {
          this.clerk.root.rotation.y = stall.worldYaw;
        }
      }
    } else if (this.clerkTask === 'to_berth') {
      const berth = this.anchors.resolve('bh-berth', this.tempVec);
      if (!berth) {
        this.anchors.releaseAllForAgent(CLERK_ID);
        this.clerkTask = 'idle_stall';
      } else {
        // Walk onto pier axis (x = -1.6) cleanly before heading south
        const waypoint =
          this.clerk.root.position.z < 8.0 &&
          Math.abs(this.clerk.root.position.x - berth.worldPosition.x) > 0.25
            ? new THREE.Vector3(berth.worldPosition.x, 0.28, 7.8)
            : berth.worldPosition;
        const arrived = moveToward(waypoint, 2.6);
        isWalking = true;
        if (arrived && waypoint === berth.worldPosition) {
          // Pick up crate from docked boat
          this.clerkCarriedCrateId = this.activeCrateId;
          this.activeCrateId = null;
          this.boatCrateMesh.visible = false;
          this.clerk.setCarrying(true);
          this.anchors.release('bh-berth', CLERK_ID);
          this.clerkTask = 'to_stall_carry';
          // Boat can now depart
          if (this.boatPhase === 'docked') {
            this.boatPhase = 'departing';
            this.boatProgress = 0;
          }
        }
      }
    } else if (this.clerkTask === 'to_stall_carry') {
      const stall = this.anchors.resolve('bh-stall', this.tempVec);
      if (stall) {
        const arrived = moveToward(stall.worldPosition, 2.15);
        isWalking = !arrived;
        if (arrived) {
          // Settle crate onto shelf (guaranteed at most once per crate ID!)
          if (
            this.clerkCarriedCrateId &&
            this.crates.settleCrate(this.clerkCarriedCrateId)
          ) {
            this.refreshShelfVisuals();
            this.summonVisitorsToWindow();
            this.setBellNotice(`木箱已上架（货架库存 ${this.crates.settledCount}）`);
          }
          this.clerkCarriedCrateId = null;
          this.clerk.setCarrying(false);

          if (this.isOpen) {
            this.clerkTask = 'idle_stall';
          } else {
            this.clerkTask = 'to_inside';
          }
        }
      }
    } else if (this.clerkTask === 'to_inside') {
      const door = this.anchors.resolve('bh-door', this.tempVec);
      if (door) {
        const arrived = moveToward(door.worldPosition, 2.2);
        isWalking = !arrived;
        if (arrived) {
          this.clerk.root.visible = false;
          this.clerkTask = 'inside_closed';
          this.anchors.releaseAllForAgent(CLERK_ID);
        }
      }
    }

    this.clerk.updateAnimation(dt, isWalking, simTime);
  }

  private summonVisitorsToWindow() {
    if (!this.isOpen) return;
    for (const v of this.visitors) {
      if (v.state === 'wandering' || v.state === 'dispersing') {
        if (this.anchors.acquire(v.anchorId, v.id)) {
          v.state = 'approaching';
          v.dwellRemaining = 3.5;
        }
      }
    }
  }

  private updateVisitors(dt: number, simTime: number) {
    for (const v of this.visitors) {
      let walking = false;
      if (v.state === 'approaching') {
        const target = this.anchors.resolve(v.anchorId, this.tempVec);
        if (!target || !this.isOpen) {
          this.anchors.release(v.anchorId, v.id);
          v.state = 'dispersing';
          continue;
        }
        const dx = target.worldPosition.x - v.mesh.position.x;
        const dz = target.worldPosition.z - v.mesh.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 0.14) {
          v.mesh.rotation.y = target.worldYaw;
          v.state = 'dwelling';
        } else {
          walking = true;
          const step = Math.min(dist, 1.85 * dt);
          v.mesh.position.x += (dx / dist) * step;
          v.mesh.position.z += (dz / dist) * step;
          v.mesh.rotation.y = Math.atan2(dx, dz);
        }
      } else if (v.state === 'dwelling') {
        v.dwellRemaining -= dt;
        if (v.dwellRemaining <= 0 || !this.isOpen) {
          this.anchors.release(v.anchorId, v.id);
          v.state = 'dispersing';
        }
      } else if (v.state === 'dispersing') {
        const dx = v.homePos.x - v.mesh.position.x;
        const dz = v.homePos.z - v.mesh.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 0.14) {
          v.state = 'wandering';
        } else {
          walking = true;
          const step = Math.min(dist, 1.9 * dt);
          v.mesh.position.x += (dx / dist) * step;
          v.mesh.position.z += (dz / dist) * step;
          v.mesh.rotation.y = Math.atan2(dx, dz);
        }
      }
      v.mesh.position.y = walking
        ? 0.08 + Math.abs(Math.sin(simTime * 8.5)) * 0.022
        : 0.08;
    }
  }

  private refreshShelfVisuals() {
    const count = this.crates.settledCount;
    for (let i = 0; i < this.shelfCrateMeshes.length; i++) {
      this.shelfCrateMeshes[i].visible = i < count;
    }
  }

  getStateSnapshot(): BoathouseStateSnapshot {
    const activeVisitors = this.visitors.filter(
      (v) => v.state === 'approaching' || v.state === 'dwelling'
    ).length;
    return {
      buildingId: BOATHOUSE_ID,
      isOpen: this.isOpen,
      detailMode: this.detailMode,
      boatPhase: this.boatPhase,
      clerkTask: this.clerkTask,
      shelfCount: this.crates.settledCount,
      activeVisitors,
      signNearLoaded: this.gameSign.isNearDetailLoaded(),
      bellNotice: this.bellNotice,
    };
  }

  getSignMemoryEntry(): TextureMemoryEntry | null {
    return this.gameSign.getMemoryEntry();
  }

  private emitStateIfChanged() {
    if (!this.onStateChange) return;
    const snap = this.getStateSnapshot();
    const hash = JSON.stringify(snap);
    if (hash !== this.lastStateHash) {
      this.lastStateHash = hash;
      this.onStateChange(snap);
    }
  }

  dispose() {
    // Invariant 1: release all anchor reservations on scene unmount
    this.anchors.clear();
    this.crates.clear();
    this.gameSign.dispose();
    this.clerk.dispose();
    this.windowGlowMat.dispose();
    this.bellPulseMat.dispose();
    this.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.geometry.dispose();
        if (Array.isArray(m.material)) {
          m.material.forEach((mat) => mat.dispose());
        } else {
          m.material.dispose();
        }
      }
    });
  }
}
