import * as THREE from 'three';

export interface TextureMemoryEntry {
  id: string;
  width: number;
  height: number;
  downloadBytes: number;
  gpuBytes: number; // RGBA8 with mipmaps (~4/3 multiplier)
}

export interface TextureMemoryReport {
  totalDownloadBytes: number;
  totalGpuBytes: number;
  entries: TextureMemoryEntry[];
}

export interface GameSignDescriptor {
  slug: string;
  title: string;
  category: string;
  accentColor: string;
  coverUrl?: string;
}

const MIPMAP_FACTOR = 4 / 3;

function estimateGpuBytes(width: number, height: number, mipmaps = true): number {
  const base = width * height * 4;
  return Math.round(mipmaps ? base * MIPMAP_FACTOR : base);
}

/**
 * Shared procedural 256-512px texture library for the 2002 GTA / Taipei Rush
 * waterfront street slice. Zero network download bytes (procedural canvas),
 * while GPU resident VRAM is explicitly tracked per texture.
 */
export class StreetTextureLibrary {
  readonly facadeAtlas: THREE.CanvasTexture;
  readonly woodPlankTex: THREE.CanvasTexture;
  readonly seawallTex: THREE.CanvasTexture;
  readonly contactShadowTex: THREE.CanvasTexture;

  private entries: TextureMemoryEntry[] = [];
  private disposed = false;

  constructor() {
    this.facadeAtlas = this.createFacadeAtlas(512, 512);
    this.woodPlankTex = this.createWoodPlankTexture(256, 256);
    this.seawallTex = this.createSeawallTexture(256, 256);
    this.contactShadowTex = this.createContactShadowTexture(128, 128);
  }

  private register(
    id: string,
    tex: THREE.CanvasTexture,
    width: number,
    height: number,
    mipmaps = true
  ): THREE.CanvasTexture {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = mipmaps;
    tex.minFilter = mipmaps
      ? THREE.LinearMipmapLinearFilter
      : THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    this.entries.push({
      id,
      width,
      height,
      downloadBytes: 0,
      gpuBytes: estimateGpuBytes(width, height, mipmaps),
    });
    return tex;
  }

  /**
   * 512x512 world-tiled urban facade sheet:
   * - Top half: warm Taipei/coastal ceramic wall tiles + dark recessed windows + AC brackets
   * - Bottom band: ground-floor storefront transom + lintel trim
   */
  private createFacadeAtlas(w: number, h: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // Base warm desaturated concrete/tile (Papercraft discipline: low-sat ground/wall)
    ctx.fillStyle = '#d4cabd';
    ctx.fillRect(0, 0, w, h);

    // Subtle tile grid (vertical & horizontal grout lines)
    ctx.strokeStyle = 'rgba(72, 62, 52, 0.16)';
    ctx.lineWidth = 1;
    for (let y = 0; y < h; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    for (let x = 0; x < w; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Fine weathering grain
    for (let i = 0; i < 3600; i++) {
      const gx = (i * 1741) % w;
      const gy = (i * 2963) % h;
      ctx.fillStyle =
        i % 3 === 0 ? 'rgba(65, 55, 46, 0.08)' : 'rgba(255, 250, 242, 0.06)';
      ctx.fillRect(gx, gy, 2, 2);
    }

    // Two-story repeatable window bays (4 columns x 2 floors per 512px tile)
    const floors = [
      { y: 26, h: 162, sillY: 188, bandY: 0 },
      { y: 282, h: 162, sillY: 444, bandY: 256 },
    ];

    for (const fl of floors) {
      // Concrete floor slab ledge with warm-brown under-shadow
      ctx.fillStyle = '#aba093';
      ctx.fillRect(0, fl.bandY, w, 14);
      ctx.fillStyle = 'rgba(54, 42, 34, 0.28)';
      ctx.fillRect(0, fl.bandY + 14, w, 6);

      for (let col = 0; col < 4; col++) {
        const bx = col * 128 + 16;
        const bw = 96;

        // Recessed shadow surround
        ctx.fillStyle = '#534942';
        ctx.fillRect(bx - 3, fl.y - 3, bw + 6, fl.h + 6);

        // Dark coastal glass interior (deep sea-slate, not flat black)
        const grad = ctx.createLinearGradient(bx, fl.y, bx, fl.y + fl.h);
        grad.addColorStop(0, '#1c2b36');
        grad.addColorStop(0.55, '#273c4a');
        grad.addColorStop(1, '#19252e');
        ctx.fillStyle = grad;
        ctx.fillRect(bx, fl.y, bw, fl.h);

        // Subtle sky reflection diagonal streak
        ctx.fillStyle = 'rgba(182, 224, 240, 0.14)';
        ctx.beginPath();
        ctx.moveTo(bx + 8, fl.y + 4);
        ctx.lineTo(bx + 42, fl.y + 4);
        ctx.lineTo(bx + 18, fl.y + fl.h - 4);
        ctx.lineTo(bx + 4, fl.y + fl.h - 4);
        ctx.closePath();
        ctx.fill();

        // Aluminum mullions (2x2 casement)
        ctx.fillStyle = '#736d66';
        ctx.fillRect(bx + bw / 2 - 2, fl.y, 4, fl.h);
        ctx.fillRect(bx, fl.y + fl.h * 0.36, bw, 4);

        // Window sill + drip shadow
        ctx.fillStyle = '#bfb4a7';
        ctx.fillRect(bx - 5, fl.sillY, bw + 10, 8);
        ctx.fillStyle = 'rgba(48, 39, 32, 0.32)';
        ctx.fillRect(bx - 5, fl.sillY + 8, bw + 10, 5);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return this.register('facade-atlas-512', tex, w, h, true);
  }

  /**
   * 256x256 weathered boardwalk timber planks for the pier & boathouse deck.
   */
  private createWoodPlankTexture(w: number, h: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#a48361';
    ctx.fillRect(0, 0, w, h);

    const plankCount = 8;
    const plankH = h / plankCount;
    for (let i = 0; i < plankCount; i++) {
      const y = i * plankH;
      const shade = ((i * 37) % 18) - 9;
      ctx.fillStyle = `rgb(${164 + shade}, ${131 + shade}, ${97 + shade})`;
      ctx.fillRect(0, y + 1, w, plankH - 2);

      // Plank gap
      ctx.fillStyle = 'rgba(46, 33, 22, 0.48)';
      ctx.fillRect(0, y, w, 2);

      // Wood grain streaks
      ctx.strokeStyle = 'rgba(72, 50, 32, 0.14)';
      ctx.lineWidth = 1;
      for (let g = 0; g < 4; g++) {
        ctx.beginPath();
        ctx.moveTo(0, y + 5 + g * 6);
        ctx.lineTo(w, y + 4 + g * 6 + ((i + g) % 3));
        ctx.stroke();
      }

      // Nail heads
      const jointX = ((i * 73 + 40) % (w - 40)) + 20;
      ctx.fillStyle = 'rgba(46, 33, 22, 0.5)';
      ctx.fillRect(jointX, y, 2, plankH);
      ctx.fillRect(jointX - 6, y + 6, 3, 3);
      ctx.fillRect(jointX + 5, y + plankH - 9, 3, 3);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return this.register('wood-plank-256', tex, w, h, true);
  }

  /**
   * 256x256 concrete seawall / masonry block texture with damp lower edge.
   */
  private createSeawallTexture(w: number, h: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#9aa0a4';
    ctx.fillRect(0, 0, w, h);

    // Concrete form seams
    ctx.strokeStyle = 'rgba(45, 54, 58, 0.25)';
    ctx.lineWidth = 2;
    for (let x = 0; x < w; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Sea-teal dampness along waterline bottom
    const grad = ctx.createLinearGradient(0, h * 0.55, 0, h);
    grad.addColorStop(0, 'rgba(34, 68, 74, 0)');
    grad.addColorStop(1, 'rgba(34, 68, 74, 0.36)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, h * 0.55, w, h * 0.45);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return this.register('seawall-256', tex, w, h, true);
  }

  /**
   * 128x128 soft warm-brown/sea-slate contact shadow decal for building bases.
   */
  private createContactShadowTexture(w: number, h: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createRadialGradient(
      w / 2,
      h / 2,
      w * 0.12,
      w / 2,
      h / 2,
      w * 0.5
    );
    grad.addColorStop(0, 'rgba(32, 36, 40, 0.42)');
    grad.addColorStop(0.65, 'rgba(38, 44, 48, 0.18)');
    grad.addColorStop(1, 'rgba(38, 44, 48, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const tex = new THREE.CanvasTexture(canvas);
    return this.register('contact-shadow-128', tex, w, h, false);
  }

  getMemoryReport(): TextureMemoryReport {
    let totalDownloadBytes = 0;
    let totalGpuBytes = 0;
    for (const e of this.entries) {
      totalDownloadBytes += e.downloadBytes;
      totalGpuBytes += e.gpuBytes;
    }
    return {
      totalDownloadBytes,
      totalGpuBytes,
      entries: [...this.entries],
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.facadeAtlas.dispose();
    this.woodPlankTex.dispose();
    this.seawallTex.dispose();
    this.contactShadowTex.dispose();
  }
}

/**
 * Distance-tiered Game Signboard texture controller:
 * - Far (> nearThreshold): displays crisp category color + geometric badge (0 cover download, 0 extra VRAM).
 * - Near (<= nearThreshold) or Selected: lazily renders the D1 game title & cover art onto a single reusable 256x256 texture.
 */
export class DistanceTieredGameSign {
  private readonly farMaterial: THREE.MeshStandardMaterial;
  private nearMaterial: THREE.MeshStandardMaterial | null = null;
  private nearTexture: THREE.CanvasTexture | null = null;
  private descriptor: GameSignDescriptor | null = null;
  private isNearLoaded = false;
  private isLoadingCover = false;
  private isNearActive = false;
  private coverDownloadBytes = 0;
  private disposed = false;

  constructor(
    private readonly targetMeshes: THREE.Mesh[],
    accentColor = '#f59e0b'
  ) {
    this.farMaterial = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.14,
      roughness: 0.45,
      metalness: 0.08,
    });
    for (const m of this.targetMeshes) {
      m.material = this.farMaterial;
    }
  }

  setGame(descriptor: GameSignDescriptor | null) {
    this.descriptor = descriptor;
    if (descriptor) {
      this.farMaterial.color.set(descriptor.accentColor);
      this.farMaterial.emissive.set(descriptor.accentColor);
    }
    if (this.isNearLoaded && descriptor) {
      this.renderNearCard(descriptor);
    }
  }

  /**
   * Call every frame with camera distance and selection state.
   */
  updateDistance(cameraDist: number, isSelected: boolean, nearThreshold = 13.5) {
    if (this.disposed) return;
    const shouldBeNear = Boolean(
      this.descriptor && (isSelected || cameraDist <= nearThreshold)
    );
    if (shouldBeNear === this.isNearActive) return;
    this.isNearActive = shouldBeNear;

    if (shouldBeNear && this.descriptor) {
      if (!this.isNearLoaded) {
        this.isNearLoaded = true;
        this.renderNearCard(this.descriptor);
      }
      if (this.nearMaterial) {
        for (const m of this.targetMeshes) {
          m.material = this.nearMaterial;
        }
      }
    } else {
      for (const m of this.targetMeshes) {
        m.material = this.farMaterial;
      }
    }
  }

  private renderNearCard(desc: GameSignDescriptor) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    const drawBase = (img?: HTMLImageElement) => {
      if (this.disposed) return;
      ctx.fillStyle = '#18222e';
      ctx.fillRect(0, 0, size, size);

      if (img) {
        // Cover image in top 68%
        const aspect = img.width / Math.max(1, img.height);
        const targetH = Math.round(size * 0.68);
        const drawW = Math.max(size, targetH * aspect);
        const drawX = (size - drawW) / 2;
        ctx.drawImage(img, drawX, 0, drawW, targetH);
      } else {
        const grad = ctx.createLinearGradient(0, 0, size, size * 0.68);
        grad.addColorStop(0, desc.accentColor);
        grad.addColorStop(1, '#1e293b');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size * 0.68);

        // Play icon emblem
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.beginPath();
        ctx.moveTo(size * 0.42, size * 0.22);
        ctx.lineTo(size * 0.42, size * 0.48);
        ctx.lineTo(size * 0.64, size * 0.35);
        ctx.closePath();
        ctx.fill();
      }

      // Bottom title plate
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, size * 0.66, size, size * 0.34);
      ctx.fillStyle = desc.accentColor;
      ctx.fillRect(0, size * 0.66, size, 5);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const title =
        desc.title.length > 10 ? `${desc.title.slice(0, 9)}…` : desc.title;
      ctx.fillText(title, size / 2, size * 0.79);

      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(`▶ ${desc.category} · 点击开玩`, size / 2, size * 0.91);

      if (!this.nearTexture) {
        this.nearTexture = new THREE.CanvasTexture(canvas);
        this.nearTexture.colorSpace = THREE.SRGBColorSpace;
        this.nearTexture.anisotropy = 4;
        this.nearMaterial = new THREE.MeshStandardMaterial({
          map: this.nearTexture,
          roughness: 0.42,
          metalness: 0.05,
        });
      } else {
        this.nearTexture.image = canvas;
        this.nearTexture.needsUpdate = true;
      }

      if (this.isNearActive && this.nearMaterial) {
        for (const m of this.targetMeshes) {
          m.material = this.nearMaterial;
        }
      }
    };

    drawBase();

    if (desc.coverUrl && !this.isLoadingCover) {
      this.isLoadingCover = true;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        this.isLoadingCover = false;
        this.coverDownloadBytes = 24 * 1024; // typical remote thumbnail estimate
        drawBase(img);
      };
      img.onerror = () => {
        this.isLoadingCover = false;
      };
      img.src = desc.coverUrl;
    }
  }

  getMemoryEntry(): TextureMemoryEntry | null {
    if (!this.nearTexture) return null;
    return {
      id: 'game-sign-near-256',
      width: 256,
      height: 256,
      downloadBytes: this.coverDownloadBytes,
      gpuBytes: estimateGpuBytes(256, 256, true),
    };
  }

  isNearDetailLoaded(): boolean {
    return this.isNearLoaded;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.farMaterial.dispose();
    this.nearMaterial?.dispose();
    this.nearTexture?.dispose();
    this.nearMaterial = null;
    this.nearTexture = null;
  }
}
