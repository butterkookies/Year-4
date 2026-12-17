/**
 * Lightweight spring-damper physics engine for realistic archival paper turns.
 * Simulates an invisible hand lifting a sheet by its outer corner, arching it
 * over the center spine, and cushioning it gently onto the facing page.
 */

export type TurnDirection = 1 | -1;

export interface PaperFrame {
  /** Normalized progress in [0, 1] */
  progress: number;
  /** Y-axis hinge rotation in degrees */
  angleDeg: number;
  /** Subtle asymmetric X-axis corner lift in degrees */
  cornerTwistDeg: number;
  /** Subtle Z-axis diagonal skew during lift in degrees */
  tiltZDeg: number;
  /** Elevation along Z-axis off the spine in px */
  liftZPx: number;
  /** Cylindrical highlight position across the sheet (0..100%) */
  sheenPosPct: number;
  /** Dynamic cast shadow opacity across the underlying pages */
  castShadowOpacity: number;
  /** Dynamic cast shadow center along the book width (0..100%) */
  castShadowCenterPct: number;
  /** Spine/paper curvature shading opacity on the turning leaf */
  creaseShadowOpacity: number;
  /** Leaf opacity (used on single-page <= 768px leaf sweeps) */
  leafOpacity: number;
}

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Computes per-frame 3D geometric & lighting parameters from normalized
 * turn progress [0..1] and turn direction.
 */
export function computePaperFrame(
  rawProgress: number,
  direction: TurnDirection,
  isSingleLeaf: boolean
): PaperFrame {
  const p = clamp01(rawProgress);
  const arch = Math.sin(Math.PI * p);
  // Early-peaking envelope simulates fingertips lifting the outer edge first
  const liftEnvelope = Math.sin(Math.PI * Math.pow(p, 0.72));

  if (isSingleLeaf) {
    // Single-page leaf (<= 768px): hinged on the left spine, lifts 0deg -> -128deg
    const swingRatio = direction === 1 ? p : 1 - p;
    const angleDeg = -128 * swingRatio;
    const cornerTwistDeg = -6.5 * liftEnvelope;
    const tiltZDeg = -2.2 * liftEnvelope;
    const liftZPx = 18 * arch;
    const sheenPosPct = 88 - swingRatio * 74;
    const castShadowOpacity = 0.24 * arch;
    const castShadowCenterPct = 90 - swingRatio * 82;
    const creaseShadowOpacity = 0.22 * arch;

    let leafOpacity = 1;
    if (direction === 1 && p > 0.7) {
      leafOpacity = Math.max(0, 1 - (p - 0.7) / 0.3);
    } else if (direction === -1 && p < 0.28) {
      leafOpacity = Math.min(1, p / 0.28);
    }

    return {
      progress: p,
      angleDeg,
      cornerTwistDeg,
      tiltZDeg,
      liftZPx,
      sheenPosPct,
      castShadowOpacity,
      castShadowCenterPct,
      creaseShadowOpacity,
      leafOpacity,
    };
  }

  // Two-page open spread (> 768px): hinges 0deg -> -180deg (forward) or +180deg (back)
  const angleDeg = direction === 1 ? -180 * p : 180 * p;
  const cornerTwistDeg = (direction === 1 ? -1 : 1) * 7.2 * liftEnvelope;
  const tiltZDeg = direction * 2.1 * liftEnvelope;
  const liftZPx = 22 * arch;
  const sheenPosPct = direction === 1 ? 100 - p * 100 : p * 100;
  const castShadowOpacity = 0.26 * arch;
  const castShadowCenterPct = direction === 1 ? 92 - p * 84 : 8 + p * 84;
  const creaseShadowOpacity = 0.2 * arch;

  return {
    progress: p,
    angleDeg,
    cornerTwistDeg,
    tiltZDeg,
    liftZPx,
    sheenPosPct,
    castShadowOpacity,
    castShadowCenterPct,
    creaseShadowOpacity,
    leafOpacity: 1,
  };
}

export interface PaperSpringOptions {
  direction: TurnDirection;
  isSingleLeaf: boolean;
  onFrame: (frame: PaperFrame) => void;
  onSettle: (committed: boolean) => void;
}

/**
 * Spring-damper rAF driver with aerodynamic cushion near landing.
 */
export class PaperTurnController {
  private progress = 0;
  private velocity = 0;
  private target = 1;
  private rafId: number | null = null;
  private lastTime = 0;
  private elapsed = 0;
  private settled = false;
  private readonly options: PaperSpringOptions;

  constructor(options: PaperSpringOptions) {
    this.options = options;
  }

  public getProgress(): number {
    return this.progress;
  }

  public setDragProgress(nextProgress: number, instantVelocity = 0): void {
    this.stopLoop();
    this.progress = clamp01(nextProgress);
    this.velocity = instantVelocity;
    this.emitFrame();
  }

  public startAutoTurn(initialProgress = 0, initialVelocity = 1.25): void {
    this.progress = clamp01(initialProgress);
    this.velocity = initialVelocity;
    this.target = 1;
    this.elapsed = 0;
    this.settled = false;
    this.emitFrame();
    this.startLoop();
  }

  /**
   * Smoothly animates to any target progress in [0, 1] (used for subtle hover
   * corner curls or returning smoothly to rest on pointer leave).
   */
  public animateTo(targetProgress: number, initialVelocity = 0): void {
    this.target = clamp01(targetProgress);
    if (initialVelocity !== 0) {
      this.velocity = initialVelocity;
    }
    this.elapsed = 0;
    this.settled = false;
    this.emitFrame();
    this.startLoop();
  }

  public release(releaseVelocity = 0): void {
    // Combine release position & flick velocity to decide whether to finish or snap back
    const projected = this.progress + releaseVelocity * 0.16;
    const commit = projected >= 0.34;
    this.target = commit ? 1 : 0;
    this.velocity = commit
      ? Math.max(releaseVelocity, 1.15)
      : Math.min(releaseVelocity, -1.0);
    this.elapsed = 0;
    this.settled = false;
    this.startLoop();
  }

  public dispose(): void {
    this.settled = true;
    this.stopLoop();
  }

  private emitFrame(): void {
    const frame = computePaperFrame(
      this.progress,
      this.options.direction,
      this.options.isSingleLeaf
    );
    this.options.onFrame(frame);
  }

  private startLoop(): void {
    this.stopLoop();
    this.lastTime = performance.now();
    this.rafId = window.requestAnimationFrame(this.step);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private step = (now: number): void => {
    if (this.settled) return;

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    // Frame-rate-independent sub-stepping (max 80ms per frame in 16ms chunks)
    const frameDt = Math.min(0.08, Math.max(0.004, rawDt));
    const steps = Math.max(1, Math.ceil(frameDt / 0.016));
    const dt = frameDt / steps;
    this.elapsed += frameDt;

    for (let i = 0; i < steps; i++) {
      const displacement = this.target - this.progress;
      const nearLanding =
        (this.target === 1 && this.progress > 0.76) ||
        (this.target === 0 && this.progress < 0.24);

      // Critically-damped physical spring + soft aerodynamic cushion onto the resting stack
      const stiffness = nearLanding ? 34 : 28;
      const damping = nearLanding ? 11.4 : 7.4;

      const accel = displacement * stiffness - this.velocity * damping;
      this.velocity += accel * dt;
      this.progress += this.velocity * dt;

      if (this.progress >= 1) {
        this.progress = 1;
        this.velocity = this.target === 1 ? 0 : Math.min(0, this.velocity);
      } else if (this.progress <= 0) {
        this.progress = 0;
        this.velocity = this.target === 0 ? 0 : Math.max(0, this.velocity);
      }
    }

    // Settle only once sheet rests flush against target stack without abrupt cutoff
    if (
      this.target === 1 &&
      ((this.progress >= 0.9965 && Math.abs(this.velocity) < 0.09) || this.elapsed >= 1.55)
    ) {
      this.progress = 1;
      this.velocity = 0;
      this.emitFrame();
      this.settled = true;
      this.rafId = null;
      this.options.onSettle(true);
      return;
    }

    if (
      this.target === 0 &&
      ((this.progress <= 0.0035 && Math.abs(this.velocity) < 0.09) || this.elapsed >= 1.55)
    ) {
      this.progress = 0;
      this.velocity = 0;
      this.emitFrame();
      this.settled = true;
      this.rafId = null;
      this.options.onSettle(false);
      return;
    }

    if (
      this.target > 0 &&
      this.target < 1 &&
      Math.abs(this.target - this.progress) <= 0.0015 &&
      Math.abs(this.velocity) < 0.04
    ) {
      this.progress = this.target;
      this.velocity = 0;
      this.emitFrame();
      this.rafId = null;
      return;
    }

    this.emitFrame();
    this.rafId = window.requestAnimationFrame(this.step);
  };
}
