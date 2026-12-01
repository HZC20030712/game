/**
 * Zero-DOM-dependency pure pointer gesture recognizer for cross-device 3D orbit/pan/pinch/tap.
 *
 * Provenance & License Notice:
 * State-machine design inspired by Little City (`src/ui/gestures.ts`, MIT License,
 * https://github.com/little-city/little-city — multi-touch pinch/pan arbitration).
 * Implemented independently in pure TypeScript with strict "all participating fingers
 * must be lifted before accepting the next tap" invariant + optional cooldown tuning.
 */

export interface PointerSample {
  pointerId: number;
  x: number;
  y: number;
  button: number;
  shiftKey: boolean;
  timestampMs: number;
}

export interface GestureCallbacks {
  onOrbit: (dx: number, dy: number) => void;
  onPan: (dx: number, dy: number) => void;
  onPinchZoom: (deltaDist: number) => void;
  onTap: (x: number, y: number) => void;
  onHover?: (x: number, y: number) => void;
}

interface ActivePointer {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  button: number;
  shiftKey: boolean;
}

export class PointerGestureRecognizer {
  private pointers = new Map<number, ActivePointer>();
  private dragMode: 'none' | 'orbit' | 'pan' | 'pinch' = 'none';
  private movedTooFarForTap = false;
  private multiTouchOccurred = false;
  private lastMultiTouchEndMs = -Infinity;
  private lastPinchDist = 0;
  private lastPinchMid = { x: 0, y: 0 };

  private readonly tapMoveThresholdPx: number;
  private readonly multiTouchCooldownMs: number;

  constructor(
    private readonly callbacks: GestureCallbacks,
    opts?: { tapMoveThresholdPx?: number; multiTouchCooldownMs?: number }
  ) {
    this.tapMoveThresholdPx = opts?.tapMoveThresholdPx ?? 7;
    this.multiTouchCooldownMs = opts?.multiTouchCooldownMs ?? 180;
  }

  handleDown(sample: PointerSample) {
    this.pointers.set(sample.pointerId, {
      id: sample.pointerId,
      x: sample.x,
      y: sample.y,
      startX: sample.x,
      startY: sample.y,
      button: sample.button,
      shiftKey: sample.shiftKey,
    });

    if (this.pointers.size >= 2) {
      this.dragMode = 'pinch';
      this.multiTouchOccurred = true;
      this.movedTooFarForTap = true;
      const [a, b] = this.getFirstTwo();
      this.lastPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
      this.lastPinchMid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    } else if (this.pointers.size === 1) {
      this.dragMode =
        sample.button === 2 || sample.shiftKey ? 'pan' : 'orbit';
      this.movedTooFarForTap = false;
      this.multiTouchOccurred = false;
    }
  }

  handleMove(sample: PointerSample) {
    const tracked = this.pointers.get(sample.pointerId);
    if (!tracked) {
      if (this.pointers.size === 0) {
        this.callbacks.onHover?.(sample.x, sample.y);
      }
      return;
    }

    const dx = sample.x - tracked.x;
    const dy = sample.y - tracked.y;
    tracked.x = sample.x;
    tracked.y = sample.y;

    if (this.pointers.size >= 2) {
      const [a, b] = this.getFirstTwo();
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const midX = (a.x + b.x) * 0.5;
      const midY = (a.y + b.y) * 0.5;

      const deltaDist = dist - this.lastPinchDist;
      const midDx = midX - this.lastPinchMid.x;
      const midDy = midY - this.lastPinchMid.y;

      this.lastPinchDist = dist;
      this.lastPinchMid = { x: midX, y: midY };

      if (Math.abs(deltaDist) > 0.25) {
        this.callbacks.onPinchZoom(deltaDist);
      }
      if (Math.hypot(midDx, midDy) > 0.25) {
        this.callbacks.onPan(midDx, midDy);
      }
      return;
    }

    const totalMoved = Math.hypot(
      tracked.x - tracked.startX,
      tracked.y - tracked.startY
    );
    if (totalMoved >= this.tapMoveThresholdPx) {
      this.movedTooFarForTap = true;
    }

    if (this.dragMode === 'orbit') {
      this.callbacks.onOrbit(dx, dy);
    } else if (this.dragMode === 'pan') {
      this.callbacks.onPan(dx, dy);
    }
  }

  handleUp(sample: PointerSample) {
    const tracked = this.pointers.get(sample.pointerId);
    if (!tracked) return;

    const wasOrbit = this.dragMode === 'orbit';
    const totalMoved = Math.hypot(
      sample.x - tracked.startX,
      sample.y - tracked.startY
    );
    this.pointers.delete(sample.pointerId);

    // Core anti-misclick invariant:
    // If multi-touch happened, NEVER emit a tap while any finger remains down,
    // and only clear the multi-touch lock once ALL participating fingers are lifted.
    if (this.multiTouchOccurred) {
      if (this.pointers.size === 0) {
        this.multiTouchOccurred = false;
        this.dragMode = 'none';
        this.lastMultiTouchEndMs = sample.timestampMs;
      }
      return;
    }

    if (this.pointers.size === 0) {
      this.dragMode = 'none';
      const pastCooldown =
        sample.timestampMs - this.lastMultiTouchEndMs >=
        this.multiTouchCooldownMs;
      if (
        wasOrbit &&
        !this.movedTooFarForTap &&
        totalMoved < this.tapMoveThresholdPx &&
        pastCooldown
      ) {
        this.callbacks.onTap(sample.x, sample.y);
      }
    }
  }

  handleCancel(pointerId: number, timestampMs: number) {
    this.pointers.delete(pointerId);
    if (this.pointers.size === 0) {
      if (this.multiTouchOccurred) {
        this.lastMultiTouchEndMs = timestampMs;
      }
      this.multiTouchOccurred = false;
      this.movedTooFarForTap = false;
      this.dragMode = 'none';
    }
  }

  reset() {
    this.pointers.clear();
    this.dragMode = 'none';
    this.movedTooFarForTap = false;
    this.multiTouchOccurred = false;
  }

  get activePointerCount(): number {
    return this.pointers.size;
  }

  private getFirstTwo(): [ActivePointer, ActivePointer] {
    const iter = this.pointers.values();
    return [iter.next().value!, iter.next().value!];
  }
}
