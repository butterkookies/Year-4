import * as THREE from 'three';
import { AVAILABLE_JOURNAL_PNGS } from 'virtual:journal-pages';
import type { JournalFaceSpec, JournalSheetSpec } from '../data/journalBook';
import type { JournalAttachment } from '../types/journal';

export interface ComposedCottonFace {
  map: THREE.Texture; // Standard UV [0..1] left-to-right (used by front recto turning face u=x/PAGE_W, AND resting right leaf, AND resting left leaf u=(x+PAGE_W)/PAGE_W)
  backMap: THREE.Texture; // Horizontally flipped wrapper (wrapS=RepeatWrapping, repeat.x=-1, offset.x=1) for turning sheet BackSide rotated -PI onto left side
  hasCustomPng: boolean;
}

export interface CottonPageComposer {
  bumpMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  getFaceTextures: (face: JournalFaceSpec, onReady?: () => void) => ComposedCottonFace;
  preloadWindow: (sheetIndex: number, sheets: JournalSheetSpec[]) => void;
  setAttachments: (attachments: JournalAttachment[], selectedId?: string | null) => void;
  setSelectedAttachmentId: (selectedId: string | null) => void;
  getFaceAttachments: (pageNumber: number) => JournalAttachment[];
  refreshDevelopingFaces: (pageNumbers: number[], nowMs?: number) => boolean;
  hasDevelopingAttachments: (pageNumbers: number[], nowMs?: number) => boolean;
  dispose: () => void;
}

const PAGE_TEX_W = 1024;
const PAGE_TEX_H = 1280; // 4:5 portrait orientation
const FIBER_TILE_SIZE = 256;

function createSeededPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

/**
 * Generates shared tileable 256x256 cotton-fiber bumpMap and matte roughnessMap (0.88..0.98).
 */
function createSharedCottonPbrMaps(anisotropy: number): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = FIBER_TILE_SIZE;
  const rand = createSeededPrng(0x52c8a319);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');

  if (bumpCtx && roughCtx) {
    const bumpImg = bumpCtx.createImageData(size, size);
    const roughImg = roughCtx.createImageData(size, size);
    const bData = bumpImg.data;
    const rData = roughImg.data;
    const twoPiOverSize = (Math.PI * 2) / size;

    for (let y = 0; y < size; y++) {
      const ay = y * twoPiOverSize;
      for (let x = 0; x < size; x++) {
        const ax = x * twoPiOverSize;
        const tooth =
          Math.sin(ax * 5) * Math.cos(ay * 5) * 4.5 +
          Math.sin((ax + ay) * 8) * 3.2 +
          Math.cos((ax - ay) * 13) * 2.2;
        const grain = (rand() - 0.5) * 20;

        const bVal = clampByte(Math.max(88, Math.min(168, 128 + tooth + grain)));
        // Calibrated matte cotton roughness in [0.88 .. 0.98] -> bytes [224 .. 250]
        const rVal = clampByte(Math.max(224, Math.min(250, 238 + tooth * 0.45 + grain * 0.35)));

        const idx = (y * size + x) * 4;
        bData[idx] = bVal;
        bData[idx + 1] = bVal;
        bData[idx + 2] = bVal;
        bData[idx + 3] = 255;

        rData[idx] = rVal;
        rData[idx + 1] = rVal;
        rData[idx + 2] = rVal;
        rData[idx + 3] = 255;
      }
    }

    bumpCtx.putImageData(bumpImg, 0, 0);
    roughCtx.putImageData(roughImg, 0, 0);

    // Seamless toroidal cotton fibers across tile boundaries
    const fiberCount = 280;
    for (let i = 0; i < fiberCount; i++) {
      const x0 = rand() * size;
      const y0 = rand() * size;
      const theta = rand() * Math.PI * 2;
      const len = 8 + rand() * 15;
      const bend = (rand() - 0.5) * 6;
      const dx = Math.cos(theta) * len;
      const dy = Math.sin(theta) * len;
      const cx = x0 + dx * 0.5 - Math.sin(theta) * bend;
      const cy = y0 + dy * 0.5 + Math.cos(theta) * bend;
      const lw = 0.55 + rand() * 0.55;
      const isRaised = i % 2 === 0;
      const bAlpha = 0.08 + rand() * 0.08;
      const rAlpha = 0.12 + rand() * 0.08;

      const minX = Math.min(x0, cx, x0 + dx);
      const maxX = Math.max(x0, cx, x0 + dx);
      const minY = Math.min(y0, cy, y0 + dy);
      const maxY = Math.max(y0, cy, y0 + dy);

      const oxList = minX < 2 ? [0, size] : maxX > size - 2 ? [-size, 0] : [0];
      const oyList = minY < 2 ? [0, size] : maxY > size - 2 ? [-size, 0] : [0];

      bumpCtx.lineCap = 'round';
      bumpCtx.lineWidth = lw;
      bumpCtx.strokeStyle = isRaised
        ? `rgba(216, 216, 216, ${bAlpha.toFixed(3)})`
        : `rgba(58, 58, 58, ${bAlpha.toFixed(3)})`;

      roughCtx.lineCap = 'round';
      roughCtx.lineWidth = lw;
      roughCtx.strokeStyle = isRaised
        ? `rgba(226, 226, 226, ${rAlpha.toFixed(3)})`
        : `rgba(250, 250, 250, ${rAlpha.toFixed(3)})`;

      for (const ox of oxList) {
        for (const oy of oyList) {
          bumpCtx.beginPath();
          bumpCtx.moveTo(x0 + ox, y0 + oy);
          bumpCtx.quadraticCurveTo(cx + ox, cy + oy, x0 + dx + ox, y0 + dy + oy);
          bumpCtx.stroke();

          roughCtx.beginPath();
          roughCtx.moveTo(x0 + ox, y0 + oy);
          roughCtx.quadraticCurveTo(cx + ox, cy + oy, x0 + dx + ox, y0 + dy + oy);
          roughCtx.stroke();
        }
      }
    }
  }

  const configureMap = (canvas: HTMLCanvasElement): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    bumpMap: configureMap(bumpCanvas),
    roughnessMap: configureMap(roughCanvas),
  };
}

/**
 * Generates a tileable 256x256 warm cotton tooth & organic fiber overlay canvas.
 */
function createCottonToothTile(): HTMLCanvasElement {
  const size = FIBER_TILE_SIZE;
  const rand = createSeededPrng(0xf8f4eb42);
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const ctx = tile.getContext('2d');
  if (!ctx) return tile;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  const twoPiOverSize = (Math.PI * 2) / size;

  for (let y = 0; y < size; y++) {
    const ay = y * twoPiOverSize;
    for (let x = 0; x < size; x++) {
      const ax = x * twoPiOverSize;
      const tooth =
        Math.sin(ax * 6) * Math.cos(ay * 6) * 2.2 +
        Math.sin((ax + ay) * 11) * 1.4;
      const grain = (rand() - 0.5) * 6.5;
      const delta = tooth + grain;

      const idx = (y * size + x) * 4;
      data[idx] = clampByte(248 + delta);
      data[idx + 1] = clampByte(244 + delta);
      data[idx + 2] = clampByte(235 + delta * 1.05);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Delicate warm cotton fibers
  for (let i = 0; i < 160; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const theta = rand() * Math.PI * 2;
    const len = 7 + rand() * 14;
    const bend = (rand() - 0.5) * 5;
    const dx = Math.cos(theta) * len;
    const dy = Math.sin(theta) * len;
    const cx = x0 + dx * 0.5 - Math.sin(theta) * bend;
    const cy = y0 + dy * 0.5 + Math.cos(theta) * bend;
    const isLight = i % 2 === 0;
    const alpha = 0.06 + rand() * 0.08;

    ctx.lineCap = 'round';
    ctx.lineWidth = 0.6 + rand() * 0.5;
    ctx.strokeStyle = isLight
      ? `rgba(255, 253, 249, ${alpha.toFixed(3)})`
      : `rgba(214, 202, 181, ${alpha.toFixed(3)})`;

    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x0 + dx, y0 + dy);
    ctx.stroke();
  }

  return tile;
}

/**
 * Generates the cached pristine blank cotton base canvas (1024x1280, #f8f4eb).
 */
function createBlankCottonBaseCanvas(toothTile: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_TEX_W;
  canvas.height = PAGE_TEX_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const pattern = ctx.createPattern(toothTile, 'repeat');
  if (pattern) {
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, PAGE_TEX_W, PAGE_TEX_H);
  } else {
    ctx.fillStyle = '#f8f4eb';
    ctx.fillRect(0, 0, PAGE_TEX_W, PAGE_TEX_H);
  }

  // Soft archival ambient warmth vignette
  const grad = ctx.createRadialGradient(
    PAGE_TEX_W * 0.5,
    PAGE_TEX_H * 0.45,
    PAGE_TEX_W * 0.15,
    PAGE_TEX_W * 0.5,
    PAGE_TEX_H * 0.5,
    PAGE_TEX_H * 0.78
  );
  grad.addColorStop(0, 'rgba(255, 253, 249, 0.16)');
  grad.addColorStop(1, 'rgba(232, 222, 204, 0.22)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, PAGE_TEX_W, PAGE_TEX_H);

  return canvas;
}

/**
 * Paints the spine-gutter AO crease shadow along the bound edge of the texture:
 * - front (recto, right side of spine): left edge (u = 0)
 * - back (verso, left side of spine): right edge (u = 1)
 */
function drawSpineCreaseShadow(ctx: CanvasRenderingContext2D, side: 'front' | 'back'): void {
  const creaseW = 54;
  if (side === 'front') {
    const sg = ctx.createLinearGradient(0, 0, creaseW, 0);
    sg.addColorStop(0, 'rgba(54, 40, 26, 0.24)');
    sg.addColorStop(0.14, 'rgba(54, 40, 26, 0.12)');
    sg.addColorStop(0.42, 'rgba(54, 40, 26, 0.045)');
    sg.addColorStop(1, 'rgba(54, 40, 26, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, creaseW, PAGE_TEX_H);
  } else {
    const sg = ctx.createLinearGradient(PAGE_TEX_W - creaseW, 0, PAGE_TEX_W, 0);
    sg.addColorStop(0, 'rgba(54, 40, 26, 0)');
    sg.addColorStop(0.58, 'rgba(54, 40, 26, 0.045)');
    sg.addColorStop(0.86, 'rgba(54, 40, 26, 0.12)');
    sg.addColorStop(1, 'rgba(54, 40, 26, 0.24)');
    ctx.fillStyle = sg;
    ctx.fillRect(PAGE_TEX_W - creaseW, 0, creaseW, PAGE_TEX_H);
  }
}

function createCottonTexturePair(
  canvas: HTMLCanvasElement,
  anisotropy: number,
  hasCustomPng: boolean
): ComposedCottonFace {
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;

  // Horizontally flipped wrapper sharing the underlying canvas/source
  const backMap = map.clone();
  backMap.wrapS = THREE.RepeatWrapping;
  backMap.wrapT = THREE.ClampToEdgeWrapping;
  backMap.repeat.set(-1, 1);
  backMap.offset.set(1, 0);
  backMap.needsUpdate = true;

  return { map, backMap, hasCustomPng };
}

function paintBlankFaceCanvas(
  baseCanvas: HTMLCanvasElement,
  side: 'front' | 'back',
  targetCanvas?: HTMLCanvasElement
): HTMLCanvasElement {
  const canvas = targetCanvas ?? document.createElement('canvas');
  canvas.width = PAGE_TEX_W;
  canvas.height = PAGE_TEX_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.drawImage(baseCanvas, 0, 0);
  drawSpineCreaseShadow(ctx, side);
  return canvas;
}

function compositePngOntoCotton(
  canvas: HTMLCanvasElement,
  baseCanvas: HTMLCanvasElement,
  toothTile: HTMLCanvasElement,
  img: HTMLImageElement,
  side: 'front' | 'back'
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.drawImage(baseCanvas, 0, 0);

  // Aspect-preserving cover-fit so 4:5 (1600x2000) maps 1:1 and other ratios never warp
  const iw = img.naturalWidth || PAGE_TEX_W;
  const ih = img.naturalHeight || PAGE_TEX_H;
  const imgAspect = iw / ih;
  const targetAspect = PAGE_TEX_W / PAGE_TEX_H;

  let dw = PAGE_TEX_W;
  let dh = PAGE_TEX_H;
  let dx = 0;
  let dy = 0;
  if (imgAspect > targetAspect) {
    dw = PAGE_TEX_H * imgAspect;
    dx = -(dw - PAGE_TEX_W) / 2;
  } else if (imgAspect < targetAspect) {
    dh = PAGE_TEX_W / imgAspect;
    dy = -(dh - PAGE_TEX_H) / 2;
  }

  // Multiply printing onto warm cotton paper (#ffffff -> natural warm cotton fibers)
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(img, dx, dy, dw, dh);

  // Whisper cotton tooth glaze so dark inks/photos retain subtle paper grain
  ctx.globalCompositeOperation = 'source-over';
  const pattern = ctx.createPattern(toothTile, 'repeat');
  if (pattern) {
    ctx.globalAlpha = 0.065;
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, PAGE_TEX_W, PAGE_TEX_H);
    ctx.globalAlpha = 1;
  }

  drawSpineCreaseShadow(ctx, side);
  ctx.restore();
}

const DEVELOP_DURATION_MS = 2600;

function drawCoverFitImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  const iw = img.naturalWidth || dw;
  const ih = img.naturalHeight || dh;
  const imgAspect = iw / ih;
  const boxAspect = dw / dh;

  let sx = 0;
  let sy = 0;
  let sw = iw;
  let sh = ih;
  if (imgAspect > boxAspect) {
    sw = ih * boxAspect;
    sx = (iw - sw) * 0.5;
  } else if (imgAspect < boxAspect) {
    sh = iw / boxAspect;
    sy = (ih - sh) * 0.5;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number
): void {
  const paragraphs = text.split('\n');
  let curY = y;
  let linesDrawn = 0;

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      curY += lineHeight;
      linesDrawn++;
      if (linesDrawn >= maxLines) return;
      continue;
    }

    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${line} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        ctx.fillText(line, x, curY);
        curY += lineHeight;
        linesDrawn++;
        if (linesDrawn >= maxLines) return;
        line = words[i];
      }
    }
    ctx.fillText(line, x, curY);
    curY += lineHeight;
    linesDrawn++;
    if (linesDrawn >= maxLines) return;
  }
}

function drawSerratedReceiptPath(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  w: number,
  h: number
): void {
  const teeth = Math.max(8, Math.round(w / 14));
  const toothW = w / teeth;
  const toothH = 6;

  ctx.beginPath();
  ctx.moveTo(left, top + toothH);
  for (let i = 0; i < teeth; i++) {
    ctx.lineTo(left + (i + 0.5) * toothW, top);
    ctx.lineTo(left + (i + 1) * toothW, top + toothH);
  }
  ctx.lineTo(left + w, top + h - toothH);
  for (let i = teeth - 1; i >= 0; i--) {
    ctx.lineTo(left + (i + 0.5) * toothW, top + h);
    ctx.lineTo(left + i * toothW, top + h - toothH);
  }
  ctx.closePath();
}

interface AttachmentImageEntry {
  img: HTMLImageElement;
  loaded: boolean;
  failed: boolean;
  callbacks: Array<() => void>;
}

interface FaceEntry {
  face: JournalFaceSpec;
  composed: ComposedCottonFace;
  canvas: HTMLCanvasElement;
  baseImg: HTMLImageElement | null;
  baseLoaded: boolean;
  baseFailed: boolean;
  callbacks: Array<() => void>;
  lastSig: string;
}

function computeAttachmentsSignature(
  atts: JournalAttachment[],
  selectedId: string | null
): string {
  if (atts.length === 0) return '';
  let sig = '';
  for (let i = 0; i < atts.length; i++) {
    const a = atts[i];
    sig += `${a.id}:${a.kind}:${a.x.toFixed(4)}:${a.y.toFixed(4)}:${a.width.toFixed(4)}:${a.height.toFixed(4)}:${a.rotation.toFixed(2)}:${a.zIndex}:${a.protrudeEdge ?? ''}:${a.mediaUrl ?? ''}:${a.caption ?? ''}:${a.dateStamp ?? ''}:${a.noteColor ?? ''}:${a.clipFinish ?? ''}:${a.hasStickerBorder ? 1 : 0}:${a.developedAt ?? 0}:${selectedId === a.id ? 1 : 0}|`;
  }
  return sig;
}

export function createCottonPageComposer(maxAnisotropy: number): CottonPageComposer {
  const anisotropy = Math.max(1, Math.min(8, maxAnisotropy || 4));
  const availableSet = new Set<string>(AVAILABLE_JOURNAL_PNGS);
  const { bumpMap, roughnessMap } = createSharedCottonPbrMaps(anisotropy);
  const toothTile = createCottonToothTile();
  const blankBaseCanvas = createBlankCottonBaseCanvas(toothTile);

  const blankFront = createCottonTexturePair(
    paintBlankFaceCanvas(blankBaseCanvas, 'front'),
    anisotropy,
    false
  );
  const blankBack = createCottonTexturePair(
    paintBlankFaceCanvas(blankBaseCanvas, 'back'),
    anisotropy,
    false
  );

  const faceCache = new Map<string, FaceEntry>();
  const imageCache = new Map<string, AttachmentImageEntry>();
  const attachmentsByPage = new Map<number, JournalAttachment[]>();
  let selectedAttachmentId: string | null = null;
  let disposed = false;

  // Reusable small offscreen canvas for crisp white die-cut sticker outlines
  const stickerMaskCanvas = document.createElement('canvas');
  stickerMaskCanvas.width = 256;
  stickerMaskCanvas.height = 256;
  const stickerMaskCtx = stickerMaskCanvas.getContext('2d');

  const getAttachmentImage = (
    url: string | undefined,
    onLoad: () => void
  ): HTMLImageElement | null => {
    if (!url) return null;
    const existing = imageCache.get(url);
    if (existing) {
      if (existing.loaded) return existing.img;
      if (existing.failed) return null;
      if (!existing.callbacks.includes(onLoad)) {
        existing.callbacks.push(onLoad);
      }
      return null;
    }

    const img = new Image();
    if (!url.startsWith('data:') && !url.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';

    const entry: AttachmentImageEntry = {
      img,
      loaded: false,
      failed: false,
      callbacks: [onLoad],
    };
    imageCache.set(url, entry);

    img.onload = () => {
      if (disposed) return;
      entry.loaded = true;
      const cbs = entry.callbacks.splice(0, entry.callbacks.length);
      for (const cb of cbs) {
        cb();
      }
    };
    img.onerror = () => {
      entry.failed = true;
      entry.callbacks.length = 0;
    };
    img.src = url;
    return null;
  };

  const renderAttachmentsOntoCtx = (
    ctx: CanvasRenderingContext2D,
    entry: FaceEntry,
    atts: JournalAttachment[],
    nowMs: number
  ): void => {
    const onAsyncImgLoad = () => {
      if (disposed) return;
      composeEntry(entry, Date.now());
      const cbs = entry.callbacks.slice();
      for (const cb of cbs) {
        cb();
      }
    };

    for (let i = 0; i < atts.length; i++) {
      const att = atts[i];
      const cx = att.x * PAGE_TEX_W;
      const cy = att.y * PAGE_TEX_H;
      const w = Math.max(24, att.width * PAGE_TEX_W);
      const h = Math.max(24, att.height * PAGE_TEX_H);
      const hw = w * 0.5;
      const hh = h * 0.5;

      ctx.save();
      ctx.translate(cx, cy);
      if (att.rotation !== 0) {
        ctx.rotate((att.rotation * Math.PI) / 180);
      }

      if (att.kind === 'polaroid') {
        // Off-white vertical 3:4 instant-film frame with deeper bottom chin
        ctx.save();
        ctx.shadowColor = 'rgba(30, 20, 12, 0.24)';
        ctx.shadowBlur = 20;
        ctx.shadowOffsetX = 3;
        ctx.shadowOffsetY = 9;
        ctx.fillStyle = '#faf7f0';
        ctx.fillRect(-hw, -hh, w, h);
        ctx.restore();

        ctx.strokeStyle = 'rgba(72, 56, 42, 0.14)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-hw, -hh, w, h);

        const padX = w * 0.075;
        const padTop = w * 0.075;
        const chinH = h * 0.22;
        const imgW = Math.max(12, w - padX * 2);
        const imgH = Math.max(12, h - padTop - chinH);
        const imgLeft = -hw + padX;
        const imgTop = -hh + padTop;

        ctx.fillStyle = '#1b1815';
        ctx.fillRect(imgLeft, imgTop, imgW, imgH);

        const img = getAttachmentImage(att.mediaUrl, onAsyncImgLoad);
        if (img) {
          const devElapsed = att.developedAt ? Math.max(0, nowMs - att.developedAt) : DEVELOP_DURATION_MS;
          const devT = att.developedAt ? Math.min(1, devElapsed / DEVELOP_DURATION_MS) : 1;

          ctx.save();
          ctx.beginPath();
          ctx.rect(imgLeft, imgTop, imgW, imgH);
          ctx.clip();

          ctx.globalAlpha = devT < 1 ? Math.pow(devT, 1.35) : 1;
          drawCoverFitImage(ctx, img, imgLeft, imgTop, imgW, imgH);

          if (devT < 1) {
            ctx.globalAlpha = (1 - devT) * 0.72;
            ctx.fillStyle = '#d4dcd5';
            ctx.fillRect(imgLeft, imgTop, imgW, imgH);
          }
          ctx.restore();
        }

        // Subtle inner recess shadow around photo window
        ctx.strokeStyle = 'rgba(20, 14, 10, 0.22)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(imgLeft, imgTop, imgW, imgH);

        // Handwritten caption & date stamp in bottom chin
        const chinTop = imgTop + imgH;
        if (att.caption) {
          ctx.fillStyle = '#362d26';
          ctx.font = `italic 500 ${Math.max(15, Math.round(w * 0.078))}px "Cormorant Garamond", "Playfair Display", Georgia, serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(att.caption.slice(0, 34), 0, chinTop + chinH * 0.42, w - padX * 1.6);
        }
        if (att.dateStamp) {
          ctx.fillStyle = '#7b6c5f';
          ctx.font = `500 ${Math.max(11, Math.round(w * 0.048))}px "JetBrains Mono", "IBM Plex Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(att.dateStamp.slice(0, 20), 0, chinTop + chinH * 0.78, w - padX * 1.6);
        }
      } else if (att.kind === 'photo') {
        const border = Math.max(4, Math.round(w * 0.025));
        ctx.save();
        ctx.shadowColor = 'rgba(30, 20, 12, 0.22)';
        ctx.shadowBlur = 16;
        ctx.shadowOffsetX = 2;
        ctx.shadowOffsetY = 7;
        ctx.fillStyle = '#fdfaf4';
        ctx.fillRect(-hw, -hh, w, h);
        ctx.restore();

        const imgLeft = -hw + border;
        const imgTop = -hh + border;
        const imgW = Math.max(12, w - border * 2);
        const imgH = Math.max(12, h - border * 2);
        ctx.fillStyle = '#26211d';
        ctx.fillRect(imgLeft, imgTop, imgW, imgH);

        const img = getAttachmentImage(att.mediaUrl, onAsyncImgLoad);
        if (img) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(imgLeft, imgTop, imgW, imgH);
          ctx.clip();
          drawCoverFitImage(ctx, img, imgLeft, imgTop, imgW, imgH);
          ctx.restore();
        }
      } else if (att.kind === 'sticker') {
        const img = getAttachmentImage(att.mediaUrl, onAsyncImgLoad);
        if (img) {
          if (att.hasStickerBorder && stickerMaskCtx) {
            stickerMaskCtx.clearRect(0, 0, 256, 256);
            stickerMaskCtx.globalCompositeOperation = 'source-over';
            stickerMaskCtx.drawImage(img, 0, 0, 256, 256);
            stickerMaskCtx.globalCompositeOperation = 'source-in';
            stickerMaskCtx.fillStyle = '#fffdf8';
            stickerMaskCtx.fillRect(0, 0, 256, 256);

            ctx.save();
            ctx.shadowColor = 'rgba(28, 20, 14, 0.22)';
            ctx.shadowBlur = 12;
            ctx.shadowOffsetX = 2;
            ctx.shadowOffsetY = 5;
            const ring = Math.max(4, Math.round(w * 0.032));
            const offsets = [
              [-ring, 0],
              [ring, 0],
              [0, -ring],
              [0, ring],
              [-ring * 0.7, -ring * 0.7],
              [ring * 0.7, -ring * 0.7],
              [-ring * 0.7, ring * 0.7],
              [ring * 0.7, ring * 0.7],
            ];
            for (const [ox, oy] of offsets) {
              ctx.drawImage(stickerMaskCanvas, -hw + ox, -hh + oy, w, h);
            }
            ctx.restore();
          } else {
            ctx.save();
            ctx.shadowColor = 'rgba(28, 20, 14, 0.22)';
            ctx.shadowBlur = 12;
            ctx.shadowOffsetX = 2;
            ctx.shadowOffsetY = 5;
            ctx.drawImage(img, -hw, -hh, w, h);
            ctx.restore();
            ctx.drawImage(img, -hw, -hh, w, h);
          }

          if (att.hasStickerBorder) {
            ctx.drawImage(img, -hw, -hh, w, h);
          }
        }
      } else if (att.kind === 'sticky_note') {
        const bg = att.noteColor || '#f7eab2';
        ctx.save();
        ctx.shadowColor = 'rgba(34, 24, 14, 0.19)';
        ctx.shadowBlur = 14;
        ctx.shadowOffsetX = 2;
        ctx.shadowOffsetY = 7;
        ctx.fillStyle = bg;
        ctx.fillRect(-hw, -hh, w, h);
        ctx.restore();

        // Top adhesive band shading
        ctx.fillStyle = 'rgba(40, 28, 12, 0.045)';
        ctx.fillRect(-hw, -hh, w, h * 0.16);

        // Subtle curled bottom-right corner highlight
        const curlGrad = ctx.createLinearGradient(hw - w * 0.25, hh - h * 0.25, hw, hh);
        curlGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        curlGrad.addColorStop(1, 'rgba(60, 44, 20, 0.09)');
        ctx.fillStyle = curlGrad;
        ctx.fillRect(-hw, -hh, w, h);

        if (att.caption) {
          const fontSize = Math.max(16, Math.round(w * 0.092));
          ctx.fillStyle = '#2d2621';
          ctx.font = `italic 500 ${fontSize}px "Cormorant Garamond", "Playfair Display", Georgia, serif`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          drawWrappedText(
            ctx,
            att.caption,
            -hw + w * 0.1,
            -hh + h * 0.2,
            w * 0.8,
            fontSize * 1.24,
            6
          );
        }
      } else if (att.kind === 'receipt') {
        ctx.save();
        ctx.shadowColor = 'rgba(30, 22, 14, 0.18)';
        ctx.shadowBlur = 14;
        ctx.shadowOffsetX = 2;
        ctx.shadowOffsetY = 6;
        drawSerratedReceiptPath(ctx, -hw, -hh, w, h);
        ctx.fillStyle = '#f7f6f1';
        ctx.fill();
        ctx.restore();

        ctx.save();
        drawSerratedReceiptPath(ctx, -hw, -hh, w, h);
        ctx.clip();

        // Subtle thermal paper horizontal fold shade
        const foldGrad = ctx.createLinearGradient(0, -14, 0, 14);
        foldGrad.addColorStop(0, 'rgba(40, 34, 28, 0)');
        foldGrad.addColorStop(0.5, 'rgba(40, 34, 28, 0.06)');
        foldGrad.addColorStop(1, 'rgba(40, 34, 28, 0)');
        ctx.fillStyle = foldGrad;
        ctx.fillRect(-hw, -14, w, 28);

        const img = getAttachmentImage(att.mediaUrl, onAsyncImgLoad);
        if (img) {
          ctx.globalCompositeOperation = 'multiply';
          drawCoverFitImage(ctx, img, -hw + 8, -hh + 10, w - 16, h - 20);
          ctx.globalCompositeOperation = 'source-over';
        } else {
          ctx.fillStyle = '#36332f';
          const monoSize = Math.max(12, Math.round(w * 0.068));
          ctx.font = `500 ${monoSize}px "JetBrains Mono", "IBM Plex Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText('MEMORY RECEIPT', 0, -hh + 22, w - 24);
          ctx.fillStyle = 'rgba(54, 51, 47, 0.35)';
          ctx.fillRect(-hw + 18, -hh + 28 + monoSize, w - 36, 1.5);

          ctx.fillStyle = '#2d2a26';
          ctx.textAlign = 'left';
          if (att.caption) {
            drawWrappedText(
              ctx,
              att.caption,
              -hw + 18,
              -hh + 38 + monoSize,
              w - 36,
              monoSize * 1.32,
              10
            );
          }
          if (att.dateStamp) {
            ctx.fillStyle = '#746e66';
            ctx.textAlign = 'center';
            ctx.fillText(att.dateStamp, 0, hh - 28, w - 24);
          }
        }
        ctx.restore();
      } else if (att.kind === 'caption') {
        const fontSize = Math.max(18, Math.round(h * 0.34));
        ctx.fillStyle = '#2c221b';
        ctx.font = `italic 500 ${fontSize}px "Cormorant Garamond", "Playfair Display", Georgia, serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (att.caption) {
          drawWrappedText(
            ctx,
            att.caption,
            0,
            -hh + fontSize * 0.7,
            w * 0.94,
            fontSize * 1.18,
            4
          );
        }
      }
      // Note: 'paperclip' and 'binder_clip' are rendered as true 3D raised meshes in LeatherJournal3D.tsx

      if (selectedAttachmentId === att.id) {
        ctx.save();
        ctx.strokeStyle = 'rgba(138, 90, 54, 0.92)';
        ctx.lineWidth = 3;
        ctx.setLineDash([12, 8]);
        ctx.strokeRect(-hw - 6, -hh - 6, w + 12, h + 12);

        ctx.setLineDash([]);
        ctx.fillStyle = '#fffcf7';
        ctx.strokeStyle = 'rgba(138, 90, 54, 0.95)';
        ctx.lineWidth = 2;
        const corners = [
          [-hw - 6, -hh - 6],
          [hw + 6, -hh - 6],
          [-hw - 6, hh + 6],
          [hw + 6, hh + 6],
        ];
        for (const [kx, ky] of corners) {
          ctx.fillRect(kx - 5, ky - 5, 10, 10);
          ctx.strokeRect(kx - 5, ky - 5, 10, 10);
        }
        ctx.restore();
      }

      ctx.restore();
    }
  };

  const composeEntry = (entry: FaceEntry, nowMs = Date.now()): void => {
    const ctx = entry.canvas.getContext('2d');
    if (!ctx) return;

    if (entry.baseImg && entry.baseLoaded) {
      compositePngOntoCotton(
        entry.canvas,
        blankBaseCanvas,
        toothTile,
        entry.baseImg,
        entry.face.side
      );
    } else {
      paintBlankFaceCanvas(blankBaseCanvas, entry.face.side, entry.canvas);
    }

    const atts = attachmentsByPage.get(entry.face.pageNumber);
    if (atts && atts.length > 0) {
      renderAttachmentsOntoCtx(ctx, entry, atts, nowMs);
      drawSpineCreaseShadow(ctx, entry.face.side);
    }

    entry.composed.map.needsUpdate = true;
    entry.composed.backMap.needsUpdate = true;
  };

  const getFaceTextures = (face: JournalFaceSpec, onReady?: () => void): ComposedCottonFace => {
    const hasStaticPng = availableSet.has(face.filename);
    const pageAtts = attachmentsByPage.get(face.pageNumber);
    const hasAttachments = Boolean(pageAtts && pageAtts.length > 0);
    const cacheKey = `${face.pageNumber}:${face.side}`;

    const existing = faceCache.get(cacheKey);
    if (!existing && !hasStaticPng && !hasAttachments) {
      return face.side === 'front' ? blankFront : blankBack;
    }

    if (existing) {
      if (onReady && !existing.callbacks.includes(onReady)) {
        existing.callbacks.push(onReady);
      }
      const nextSig = computeAttachmentsSignature(pageAtts ?? [], selectedAttachmentId);
      if (existing.lastSig !== nextSig) {
        existing.lastSig = nextSig;
        composeEntry(existing, Date.now());
      }
      return existing.composed;
    }

    const canvas = paintBlankFaceCanvas(blankBaseCanvas, face.side);
    const composed = createCottonTexturePair(canvas, anisotropy, hasStaticPng || hasAttachments);
    const nextSig = computeAttachmentsSignature(pageAtts ?? [], selectedAttachmentId);
    const entry: FaceEntry = {
      face,
      composed,
      canvas,
      baseImg: null,
      baseLoaded: false,
      baseFailed: false,
      callbacks: onReady ? [onReady] : [],
      lastSig: nextSig,
    };
    faceCache.set(cacheKey, entry);

    if (hasStaticPng) {
      const img = new Image();
      img.decoding = 'async';
      entry.baseImg = img;
      img.onload = () => {
        if (disposed) return;
        entry.baseLoaded = true;
        composeEntry(entry, Date.now());

        const cbs = entry.callbacks.slice();
        for (const cb of cbs) {
          cb();
        }
      };
      img.onerror = () => {
        entry.baseFailed = true;
      };
      img.src = face.src;
    } else if (hasAttachments) {
      composeEntry(entry, Date.now());
    }

    return entry.composed;
  };

  const recomposeDirtyEntries = (): void => {
    const nowMs = Date.now();
    for (const entry of faceCache.values()) {
      const pageAtts = attachmentsByPage.get(entry.face.pageNumber) ?? [];
      const nextSig = computeAttachmentsSignature(pageAtts, selectedAttachmentId);
      if (entry.lastSig !== nextSig) {
        entry.lastSig = nextSig;
        composeEntry(entry, nowMs);
      }
    }
  };

  const setAttachments = (
    attachments: JournalAttachment[],
    nextSelectedId?: string | null
  ): void => {
    if (nextSelectedId !== undefined) {
      selectedAttachmentId = nextSelectedId;
    }
    attachmentsByPage.clear();
    for (let i = 0; i < attachments.length; i++) {
      const att = attachments[i];
      let list = attachmentsByPage.get(att.facePageNumber);
      if (!list) {
        list = [];
        attachmentsByPage.set(att.facePageNumber, list);
      }
      list.push(att);
    }
    for (const list of attachmentsByPage.values()) {
      list.sort((a, b) => a.zIndex - b.zIndex || a.createdAt.localeCompare(b.createdAt));
    }
    recomposeDirtyEntries();
  };

  const setSelectedAttachmentId = (selectedId: string | null): void => {
    if (selectedAttachmentId === selectedId) return;
    selectedAttachmentId = selectedId;
    recomposeDirtyEntries();
  };

  const getFaceAttachments = (pageNumber: number): JournalAttachment[] => {
    return attachmentsByPage.get(pageNumber) ?? [];
  };

  const hasDevelopingAttachments = (pageNumbers: number[], nowMs = Date.now()): boolean => {
    for (const pageNum of pageNumbers) {
      const list = attachmentsByPage.get(pageNum);
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const att = list[i];
        if (
          att.kind === 'polaroid' &&
          att.developedAt &&
          nowMs - att.developedAt < DEVELOP_DURATION_MS
        ) {
          return true;
        }
      }
    }
    return false;
  };

  const refreshDevelopingFaces = (pageNumbers: number[], nowMs = Date.now()): boolean => {
    let anyActive = false;
    for (const pageNum of pageNumbers) {
      const list = attachmentsByPage.get(pageNum);
      if (!list) continue;
      let hasDev = false;
      for (let i = 0; i < list.length; i++) {
        const att = list[i];
        if (
          att.kind === 'polaroid' &&
          att.developedAt &&
          nowMs - att.developedAt < DEVELOP_DURATION_MS + 100
        ) {
          hasDev = true;
          if (nowMs - att.developedAt < DEVELOP_DURATION_MS) {
            anyActive = true;
          }
        }
      }
      if (!hasDev) continue;

      for (const entry of faceCache.values()) {
        if (entry.face.pageNumber === pageNum) {
          composeEntry(entry, nowMs);
        }
      }
    }
    return anyActive;
  };

  const preloadWindow = (sheetIndex: number, sheets: JournalSheetSpec[]): void => {
    if (disposed || sheets.length === 0) return;
    const start = Math.max(0, sheetIndex - 1);
    const end = Math.min(sheets.length - 1, sheetIndex + 1);
    for (let i = start; i <= end; i++) {
      const sheet = sheets[i];
      if (!sheet) continue;
      if (
        availableSet.has(sheet.front.filename) ||
        (attachmentsByPage.get(sheet.front.pageNumber)?.length ?? 0) > 0
      ) {
        getFaceTextures(sheet.front);
      }
      if (
        availableSet.has(sheet.back.filename) ||
        (attachmentsByPage.get(sheet.back.pageNumber)?.length ?? 0) > 0
      ) {
        getFaceTextures(sheet.back);
      }
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    bumpMap.dispose();
    roughnessMap.dispose();
    blankFront.map.dispose();
    blankFront.backMap.dispose();
    blankBack.map.dispose();
    blankBack.backMap.dispose();

    for (const entry of faceCache.values()) {
      entry.composed.map.dispose();
      entry.composed.backMap.dispose();
      entry.callbacks.length = 0;
    }
    faceCache.clear();

    for (const imgEntry of imageCache.values()) {
      imgEntry.callbacks.length = 0;
    }
    imageCache.clear();
    attachmentsByPage.clear();
  };

  return {
    bumpMap,
    roughnessMap,
    getFaceTextures,
    preloadWindow,
    setAttachments,
    setSelectedAttachmentId,
    getFaceAttachments,
    refreshDevelopingFaces,
    hasDevelopingAttachments,
    dispose,
  };
}
