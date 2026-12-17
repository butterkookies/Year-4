import { useEffect, useRef } from 'react';
import './AfternoonWindowLight.css';
import { SunlitDustParticles } from './SunlitDustParticles';

const BAKE_W = 720;
const BAKE_H = 450;
const BAKE_SCALE = 0.5; // Half of 1440x900 SVG coordinate space

const CASEMENT_OUTER_PATH =
  'M -420 -360 H 1960 V 1360 H -420 Z ' +
  'M 80 40 H 636 V 426 H 80 Z ' +
  'M 676 40 H 1240 V 426 H 676 Z ' +
  'M 80 462 H 636 V 856 H 80 Z ' +
  'M 676 462 H 1240 V 856 H 676 Z';

const CASEMENT_SASH_PATH = 'M 80 40 H 1240 V 58 H 80 Z M 80 40 H 98 V 856 H 80 Z';

const FAR_BRANCH_PATHS: readonly string[] = [
  'M -60 -30 C 120 40, 290 120, 470 215 C 482 222, 476 234, 462 228 C 280 140, 108 65, -70 2 Z',
  'M 190 92 C 260 40, 355 15, 440 -10 C 446 -12, 450 -3, 443 1 C 358 30, 272 56, 204 106 Z',
  'M 320 145 C 395 165, 480 198, 565 245 C 570 248, 566 258, 558 255 C 474 212, 390 180, 314 160 Z',
  'M 110 20 C 165 -20, 235 -10, 245 38 C 195 62, 130 56, 110 20 Z',
  'M 215 62 C 275 28, 342 46, 344 96 C 292 115, 232 102, 215 62 Z',
  'M 335 45 C 398 16, 462 36, 460 88 C 406 105, 348 86, 335 45 Z',
  'M 410 135 C 472 108, 535 135, 526 184 C 468 198, 418 174, 410 135 Z',
  'M 498 198 C 556 176, 616 208, 602 252 C 548 262, 504 234, 498 198 Z',
  'M 128 118 C 185 110, 234 152, 212 198 C 160 194, 122 158, 128 118 Z',
  'M 248 165 C 304 156, 354 198, 332 246 C 278 242, 242 204, 248 165 Z',
  'M 25 182 C 88 168, 146 212, 122 264 C 66 262, 18 224, 25 182 Z',
  'M 96 286 C 154 270, 208 310, 188 358 C 134 358, 88 324, 96 286 Z',
  'M 1090 -20 C 1148 -14, 1196 30, 1172 78 C 1118 76, 1078 28, 1090 -20 Z',
  'M 1220 26 C 1285 20, 1345 64, 1322 116 C 1264 114, 1212 72, 1220 26 Z',
  'M 1318 118 C 1378 112, 1432 158, 1408 212 C 1352 210, 1308 166, 1318 118 Z',
];

const NEAR_BRANCH_PATHS: readonly string[] = [
  'M -40 24 C 82 64, 206 116, 338 196 C 420 246, 488 304, 548 366 C 553 372, 545 379, 538 374 C 474 316, 408 260, 326 212 C 194 134, 70 84, -46 46 Z',
  'M 145 104 C 228 66, 320 44, 412 36 C 419 36, 421 44, 414 46 C 324 56, 234 78, 154 114 Z',
  'M 68 78 C 86 164, 120 250, 174 334 C 178 340, 170 347, 164 341 C 108 256, 72 168, 54 80 Z',
  'M 184 82 C 218 30, 278 18, 294 56 C 266 94, 212 104, 184 82 Z',
  'M 278 52 C 322 8, 384 6, 396 46 C 362 82, 306 86, 278 52 Z',
  'M 366 36 C 414 0, 474 8, 478 48 C 440 78, 388 72, 366 36 Z',
  'M 232 146 C 282 114, 344 128, 352 174 C 306 198, 252 184, 232 146 Z',
  'M 318 198 C 374 168, 434 190, 434 238 C 384 258, 332 238, 318 198 Z',
  'M 398 258 C 454 232, 510 262, 502 310 C 452 324, 408 296, 398 258 Z',
  'M 476 322 C 526 306, 574 338, 558 380 C 514 386, 480 356, 476 322 Z',
  'M 74 152 C 118 142, 162 176, 144 218 C 102 214, 68 184, 74 152 Z',
  'M 106 232 C 154 222, 198 260, 178 304 C 134 298, 98 266, 106 232 Z',
  'M 148 310 C 194 304, 232 342, 208 382 C 166 374, 138 342, 148 310 Z',
  'M 1296 774 C 1352 742, 1426 756, 1456 806 C 1398 836, 1326 822, 1296 774 Z',
  'M 1212 838 C 1268 802, 1342 818, 1368 868 C 1310 896, 1240 882, 1212 838 Z',
];

function applyCenterReadabilityMask(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.translate(BAKE_W * 0.5, BAKE_H * 0.48);
  ctx.scale(BAKE_W * 0.68, BAKE_H * 0.64);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.56)');
  grad.addColorStop(0.44, 'rgba(0, 0, 0, 0.32)');
  grad.addColorStop(0.74, 'rgba(0, 0, 0, 0.10)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(-2, -2, 4, 4);
  ctx.restore();
}

function finalizeLayer(
  targetCanvas: HTMLCanvasElement | null,
  scratchCanvas: HTMLCanvasElement,
  blurPx: number
): void {
  if (!targetCanvas) return;
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, BAKE_W, BAKE_H);
  ctx.save();
  if ('filter' in ctx) {
    ctx.filter = `blur(${blurPx}px)`;
  }
  ctx.drawImage(scratchCanvas, 0, 0);
  ctx.restore();

  applyCenterReadabilityMask(ctx);
}

/**
 * Renders a non-interactive atmospheric layer simulating late-afternoon
 * sunlight passing through a casement window, volumetric sunbeams, swaying
 * tree foliage, and sunlit dust motes. Shadow layers are baked once at mount.
 */
export function AfternoonWindowLight() {
  const casementRef = useRef<HTMLCanvasElement | null>(null);
  const farRef = useRef<HTMLCanvasElement | null>(null);
  const nearRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const scratch = document.createElement('canvas');
    scratch.width = BAKE_W;
    scratch.height = BAKE_H;
    const sCtx = scratch.getContext('2d');
    if (!sCtx) return;

    // 1. Bake skewed casement wall shadow & inner sash step (blur 9.5 * 0.5 = 4.75px)
    sCtx.clearRect(0, 0, BAKE_W, BAKE_H);
    sCtx.save();
    sCtx.scale(BAKE_SCALE, BAKE_SCALE);
    sCtx.translate(70, -50);
    sCtx.rotate((-7 * Math.PI) / 180);
    sCtx.transform(1, 0, Math.tan((19 * Math.PI) / 180), 1, 0, 0);
    sCtx.fillStyle = 'rgba(52, 35, 22, 0.315)';
    sCtx.fill(new Path2D(CASEMENT_OUTER_PATH), 'evenodd');
    sCtx.fillStyle = 'rgba(52, 35, 22, 0.15)';
    sCtx.fill(new Path2D(CASEMENT_SASH_PATH));
    sCtx.restore();
    finalizeLayer(casementRef.current, scratch, 4.75);

    // 2. Bake far canopy foliage (blur 11 * 0.5 = 5.5px)
    sCtx.clearRect(0, 0, BAKE_W, BAKE_H);
    sCtx.save();
    sCtx.scale(BAKE_SCALE, BAKE_SCALE);
    sCtx.fillStyle = 'rgba(54, 36, 22, 0.195)';
    for (let i = 0; i < FAR_BRANCH_PATHS.length; i++) {
      sCtx.fill(new Path2D(FAR_BRANCH_PATHS[i]));
    }
    sCtx.restore();
    finalizeLayer(farRef.current, scratch, 5.5);

    // 3. Bake near overhanging branch (blur 5.2 * 0.5 = 2.6px)
    sCtx.clearRect(0, 0, BAKE_W, BAKE_H);
    sCtx.save();
    sCtx.scale(BAKE_SCALE, BAKE_SCALE);
    sCtx.fillStyle = 'rgba(50, 33, 20, 0.255)';
    for (let i = 0; i < NEAR_BRANCH_PATHS.length; i++) {
      sCtx.fill(new Path2D(NEAR_BRANCH_PATHS[i]));
    }
    sCtx.restore();
    finalizeLayer(nearRef.current, scratch, 2.6);
  }, []);

  return (
    <>
      <div className="afternoon-window-light" aria-hidden="true">
        <div className="afternoon-window-light__wash" />

        <div className="afternoon-window-light__sunrays">
          <div className="afternoon-window-light__ray afternoon-window-light__ray--1" />
          <div className="afternoon-window-light__ray afternoon-window-light__ray--2" />
          <div className="afternoon-window-light__ray afternoon-window-light__ray--3" />
          <div className="afternoon-window-light__ray afternoon-window-light__ray--4" />
        </div>

        <div className="afternoon-window-light__shadows">
          <div className="afternoon-window-light__plane afternoon-window-light__casement">
            <canvas
              ref={casementRef}
              width={BAKE_W}
              height={BAKE_H}
              className="afternoon-window-light__canvas"
            />
          </div>

          <div className="afternoon-window-light__plane afternoon-window-light__branch--far">
            <canvas
              ref={farRef}
              width={BAKE_W}
              height={BAKE_H}
              className="afternoon-window-light__canvas"
            />
          </div>

          <div className="afternoon-window-light__plane afternoon-window-light__branch--near">
            <canvas
              ref={nearRef}
              width={BAKE_W}
              height={BAKE_H}
              className="afternoon-window-light__canvas"
            />
          </div>
        </div>
      </div>

      <SunlitDustParticles />
    </>
  );
}
