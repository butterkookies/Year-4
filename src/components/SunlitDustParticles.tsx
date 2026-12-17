import { useEffect, useRef } from 'react';

interface DustMote {
  x: number;
  y: number;
  radius: number;
  vx: number;
  vy: number;
  speed: number;
  angle: number;
  turnRate: number;
  waveAmp: number;
  waveFreq: number;
  twinkleFreq: number;
  phase: number;
  shadowAlpha: number;
  peakAlpha: number;
  spriteIndex: 0 | 1 | 2;
}

const MOTE_COUNT = 28;
const SPRITE_SIZE = 24;
const FRAME_INTERVAL_MS = 41; // ~24fps smooth drift without burning 60fps fillrate

function createMoteSprites(): HTMLCanvasElement[] {
  const palettes: ReadonlyArray<[string, string]> = [
    ['rgba(168, 134, 88, 1)', 'rgba(212, 182, 134, 0.45)'],
    ['rgba(186, 150, 98, 1)', 'rgba(226, 196, 146, 0.44)'],
    ['rgba(156, 124, 82, 1)', 'rgba(206, 176, 130, 0.42)'],
  ];
  const half = SPRITE_SIZE / 2;

  return palettes.map(([core, mid]) => {
    const canvas = document.createElement('canvas');
    canvas.width = SPRITE_SIZE;
    canvas.height = SPRITE_SIZE;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0, core);
      grad.addColorStop(0.42, mid);
      grad.addColorStop(1, 'rgba(212, 182, 134, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
    }
    return canvas;
  });
}

function createMotes(width: number, height: number): DustMote[] {
  const motes: DustMote[] = [];
  for (let i = 0; i < MOTE_COUNT; i++) {
    // Power curve favors fine realistic dust specks (0.9–1.9px) with a few softer bokeh motes (up to 3.1px)
    const sizeT = Math.pow(Math.random(), 1.8);
    const radius = 0.9 + sizeT * 2.2;
    const angle = Math.random() * Math.PI * 2;
    const speed = 7 + Math.random() * 13;
    motes.push({
      x: Math.random() * width,
      y: Math.random() * height,
      radius,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      speed,
      angle,
      turnRate: (Math.random() - 0.5) * 0.9,
      waveAmp: 4 + Math.random() * 10,
      waveFreq: 0.35 + Math.random() * 0.5,
      twinkleFreq: 0.6 + Math.random() * 1.1,
      phase: Math.random() * Math.PI * 2,
      shadowAlpha: 0.08 + Math.random() * 0.08,
      peakAlpha: 0.26 + Math.random() * 0.22,
      spriteIndex: (i % 3) as 0 | 1 | 2,
    });
  }
  return motes;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Computes proximity [0..1] to the upper-left -> lower-right diagonal
 * golden-hour sunbeam corridor so motes shimmer softly as they cross sunrays.
 */
function computeSunbeamFactor(x: number, y: number, width: number, height: number): number {
  const nx = x / Math.max(width, 1);
  const ny = y / Math.max(height, 1);

  const dx = 0.62;
  const dy = 1.0;
  const invLen = 1 / Math.hypot(dx, dy);

  const signedDist = ((nx - 0.14) * -dy + (ny - 0.0) * dx) * invLen;
  const absDist = Math.abs(signedDist);

  const corridor = Math.exp(-(absDist * absDist) / (2 * 0.24 * 0.24));
  const shaftRipple = 0.78 + 0.22 * Math.cos(signedDist * 28.0);

  const progressAlongBeam = nx * 0.42 + ny * 0.58;
  const beamThrowFade = 1 - clamp01((progressAlongBeam - 0.66) / 0.46);

  return clamp01(corridor * shaftRipple * (0.28 + 0.72 * beamThrowFade));
}

/**
 * Renders 28 ultra-soft floating dust motes that gently drift along slow
 * convection curves and illuminate when passing through diagonal sunbeams.
 */
export function SunlitDustParticles() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const sprites = createMoteSprites();
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resizeCanvas = () => {
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
      // Cap DPR to 1 for soft dust particles
      canvas.width = width;
      canvas.height = height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    resizeCanvas();

    const motes = createMotes(width, height);
    let elapsed = 0;
    let lastDrawTime = performance.now();
    let rafId: number | null = null;

    const drawFrame = (dt: number, animate: boolean) => {
      if (animate) {
        elapsed += dt;
      }

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < motes.length; i++) {
        const mote = motes[i];

        if (animate) {
          mote.turnRate += (Math.random() - 0.5) * 1.4 * dt;
          mote.turnRate = Math.max(-1.1, Math.min(1.1, mote.turnRate));
          mote.angle += mote.turnRate * dt;
          mote.vx = Math.cos(mote.angle) * mote.speed;
          mote.vy = Math.sin(mote.angle) * mote.speed;
          mote.x += mote.vx * dt;
          mote.y += mote.vy * dt;

          const pad = mote.radius * 3 + mote.waveAmp;
          if (mote.x > width + pad) mote.x = -pad;
          if (mote.x < -pad) mote.x = width + pad;
          if (mote.y > height + pad) mote.y = -pad;
          if (mote.y < -pad) mote.y = height + pad;
        }

        const waveOffsetX =
          Math.sin(elapsed * mote.waveFreq + mote.phase) * mote.waveAmp;
        const waveOffsetY =
          Math.cos(elapsed * mote.waveFreq * 0.72 + mote.phase) * (mote.waveAmp * 0.45);

        const drawX = mote.x + waveOffsetX;
        const drawY = mote.y + waveOffsetY;

        const sunFactor = computeSunbeamFactor(drawX, drawY, width, height);
        const twinkle = 0.88 + 0.12 * Math.sin(elapsed * mote.twinkleFreq + mote.phase);
        const alpha =
          (mote.shadowAlpha + (mote.peakAlpha - mote.shadowAlpha) * sunFactor) *
          twinkle;

        const r = mote.radius;
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprites[mote.spriteIndex], drawX - r, drawY - r, r * 2, r * 2);
      }

      ctx.globalAlpha = 1;
    };

    const tick = (now: number) => {
      if (document.hidden) {
        rafId = null;
        return;
      }

      const deltaMs = now - lastDrawTime;
      if (deltaMs >= FRAME_INTERVAL_MS) {
        const dt = Math.min(deltaMs / 1000, 0.1);
        lastDrawTime = now;
        drawFrame(dt, true);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (rafId !== null || document.hidden) return;
      lastDrawTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    drawFrame(0, false);
    if (!document.hidden) {
      startLoop();
    }

    const handleResize = () => {
      const prevW = Math.max(width, 1);
      const prevH = Math.max(height, 1);
      resizeCanvas();
      const scaleX = width / prevW;
      const scaleY = height / prevH;
      for (let i = 0; i < motes.length; i++) {
        motes[i].x *= scaleX;
        motes[i].y *= scaleY;
      }
      drawFrame(0, false);
    };

    const handleVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        drawFrame(0, false);
        startLoop();
      }
    };

    window.addEventListener('resize', handleResize);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      stopLoop();
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 999,
      }}
    />
  );
}
