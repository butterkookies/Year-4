import * as THREE from 'three';
import {
  CHAPTER_LABELS,
  type ChapterIndex,
  type MemoryItem,
} from '../types/journal';

const ROMAN_NUMERALS: Record<ChapterIndex, string> = {
  0: 'I',
  1: 'II',
  2: 'III',
  3: 'IV',
};

const padCount = (n: number) => String(n).padStart(2, '0');

export interface RenderPageTextureParams {
  item: MemoryItem;
  spreadIndex: number;
  total: number;
  side: 'left' | 'right' | 'full';
  widthPx: number;
  heightPx: number;
  isBackface: boolean;
  mediaElement?: HTMLImageElement | HTMLVideoElement | null;
  maxAnisotropy?: number;
}

export interface CottonPaperMaps {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface VideoApertureState {
  item: MemoryItem;
  spreadIndex: number;
  safeW: number;
  safeH: number;
  scale: number;
  isBackface: boolean;
  apX: number;
  apY: number;
  apW: number;
  apH: number;
}

const textureCache = new Map<string, THREE.CanvasTexture>();
const videoApertureMap = new WeakMap<THREE.CanvasTexture, VideoApertureState>();
let cottonPaperMapsCache: CottonPaperMaps | null = null;

let fontsReady =
  typeof document !== 'undefined' &&
  typeof document.fonts !== 'undefined' &&
  document.fonts.status === 'loaded';

if (typeof document !== 'undefined' && document.fonts?.ready) {
  void document.fonts.ready.then(() => {
    if (!fontsReady) {
      fontsReady = true;
      disposePageTextureCache();
    }
  });
}

export function disposePageTextureCache(): void {
  for (const tex of textureCache.values()) {
    tex.dispose();
  }
  textureCache.clear();
  if (cottonPaperMapsCache) {
    cottonPaperMapsCache.bumpMap.dispose();
    cottonPaperMapsCache.roughnessMap.dispose();
    cottonPaperMapsCache = null;
  }
}

function createSeededPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates and caches tileable 256x256 procedural cotton-fiber bump and
 * roughness maps (`RepeatWrapping`, `THREE.NoColorSpace`, 2x2 repeat).
 */
export function getCottonPaperMaps(maxAnisotropy?: number): CottonPaperMaps {
  const anisotropy = Math.min(8, maxAnisotropy ?? 4);
  if (cottonPaperMapsCache) {
    if (maxAnisotropy !== undefined) {
      cottonPaperMapsCache.bumpMap.anisotropy = anisotropy;
      cottonPaperMapsCache.roughnessMap.anisotropy = anisotropy;
    }
    return cottonPaperMapsCache;
  }

  const size = 256;
  const rand = createSeededPrng(0x41a8c321);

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

    // Periodic cotton tooth + deterministic micro-grain (seamless modulo 256)
    const twoPiOverSize = (Math.PI * 2) / size;
    for (let y = 0; y < size; y++) {
      const ay = y * twoPiOverSize;
      for (let x = 0; x < size; x++) {
        const ax = x * twoPiOverSize;
        const harmonic =
          Math.sin(ax * 4) * Math.cos(ay * 4) * 5 +
          Math.sin((ax + ay) * 7) * 3.5 +
          Math.cos((ax - ay) * 11) * 2.5;
        const grain = (rand() - 0.5) * 22;

        const bVal = Math.max(88, Math.min(168, Math.round(128 + harmonic + grain)));
        // Roughness kept high (222..255 => ~0.87..1.0) so cotton paper stays matte
        const rVal = Math.max(222, Math.min(255, Math.round(242 + harmonic * 0.5 + grain * 0.45)));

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

    // Toroidal cotton fibers wrapped across all edges for seamless tiling
    const fiberCount = 260;
    for (let i = 0; i < fiberCount; i++) {
      const x0 = rand() * size;
      const y0 = rand() * size;
      const theta = rand() * Math.PI * 2;
      const len = 8 + rand() * 14;
      const bend = (rand() - 0.5) * 6;
      const dx = Math.cos(theta) * len;
      const dy = Math.sin(theta) * len;
      const cx = x0 + dx * 0.5 - Math.sin(theta) * bend;
      const cy = y0 + dy * 0.5 + Math.cos(theta) * bend;
      const lw = 0.6 + rand() * 0.55;
      const isRaised = i % 2 === 0;
      const bAlpha = 0.08 + rand() * 0.08;
      const rAlpha = 0.14 + rand() * 0.1;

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
        : `rgba(56, 56, 56, ${bAlpha.toFixed(3)})`;

      roughCtx.lineCap = 'round';
      roughCtx.lineWidth = lw;
      roughCtx.strokeStyle = isRaised
        ? `rgba(216, 216, 216, ${rAlpha.toFixed(3)})`
        : `rgba(254, 254, 254, ${rAlpha.toFixed(3)})`;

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

  cottonPaperMapsCache = {
    bumpMap: configureMap(bumpCanvas),
    roughnessMap: configureMap(roughCanvas),
  };
  return cottonPaperMapsCache;
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    disposePageTextureCache();
  });
}

function setLetterSpacing(ctx: CanvasRenderingContext2D, spacing: string): void {
  const c = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if ('letterSpacing' in c) {
    c.letterSpacing = spacing;
  }
}

function applyComputedFont(
  ctx: CanvasRenderingContext2D,
  style: CSSStyleDeclaration
): void {
  const weight = style.fontWeight || '400';
  const size = style.fontSize || '14px';
  const family = style.fontFamily || 'sans-serif';
  ctx.font = `${weight} ${size} ${family}`;
  const ls = style.letterSpacing;
  setLetterSpacing(ctx, ls && ls !== 'normal' ? ls : '0px');
}

function resolveRenderedText(el: HTMLElement, override?: string): string {
  const raw = override ?? el.textContent ?? '';
  if (typeof window === 'undefined') return raw;
  const tt = window.getComputedStyle(el).textTransform;
  return tt === 'uppercase' ? raw.toUpperCase() : raw;
}

interface MeasuredBox {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  style: CSSStyleDeclaration;
}

function relBox(el: HTMLElement, rootRect: DOMRect): MeasuredBox {
  const r = el.getBoundingClientRect();
  return {
    x: r.left - rootRect.left,
    y: r.top - rootRect.top,
    w: r.width,
    h: r.height,
    cx: r.left + r.width / 2 - rootRect.left,
    cy: r.top + r.height / 2 - rootRect.top,
    style: window.getComputedStyle(el),
  };
}

interface WrappedLine {
  text: string;
  x: number;
  cy: number;
}

function extractWrappedLines(
  el: HTMLElement,
  rootRect: DOMRect
): WrappedLine[] {
  const textNode = el.firstChild;
  if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
    const raw = (el.textContent ?? '').trim();
    if (!raw) return [];
    const r = el.getBoundingClientRect();
    return [{ text: raw, x: r.left - rootRect.left, cy: r.top + r.height / 2 - rootRect.top }];
  }

  const content = textNode.textContent ?? '';
  const range = document.createRange();
  const lines: { words: string[]; x: number; topSum: number; botSum: number; count: number; refTop: number }[] = [];

  const wordRegex = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = wordRegex.exec(content)) !== null) {
    range.setStart(textNode, match.index);
    range.setEnd(textNode, match.index + match[0].length);
    const rects = range.getClientRects();
    const wr = rects[0] ?? range.getBoundingClientRect();
    if (wr.width === 0 && wr.height === 0) continue;

    const current = lines[lines.length - 1];
    if (current && Math.abs(wr.top - current.refTop) <= 4) {
      current.words.push(match[0]);
      current.topSum += wr.top;
      current.botSum += wr.bottom;
      current.count += 1;
    } else {
      lines.push({
        words: [match[0]],
        x: wr.left - rootRect.left,
        topSum: wr.top,
        botSum: wr.bottom,
        count: 1,
        refTop: wr.top,
      });
    }
  }

  return lines.map((line) => ({
    text: line.words.join(' '),
    x: line.x,
    cy: (line.topSum / line.count + line.botSum / line.count) / 2 - rootRect.top,
  }));
}

function drawRoundedRectVaried(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: [number, number, number, number]
): void {
  const [tl, tr, br, bl] = radii;
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr > 0) ctx.arcTo(x + w, y, x + w, y + tr, tr);
  else ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - br);
  if (br > 0) ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  else ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + bl, y + h);
  if (bl > 0) ctx.arcTo(x, y + h, x, y + h - bl, bl);
  else ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + tl);
  if (tl > 0) ctx.arcTo(x, y, x + tl, y, tl);
  else ctx.lineTo(x, y);
  ctx.closePath();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  drawRoundedRectVaried(ctx, x, y, w, h, [radius, radius, radius, radius]);
}

function drawLucideMaximize2(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string
): void {
  const s = size / 24;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(15, 3);
  ctx.lineTo(21, 3);
  ctx.lineTo(21, 9);
  ctx.moveTo(21, 3);
  ctx.lineTo(14, 10);
  ctx.moveTo(9, 21);
  ctx.lineTo(3, 21);
  ctx.lineTo(3, 15);
  ctx.moveTo(3, 21);
  ctx.lineTo(10, 14);
  ctx.stroke();
  ctx.restore();
}

function drawLucideArrowRight(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string
): void {
  const s = size / 24;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(5, 12);
  ctx.lineTo(19, 12);
  ctx.moveTo(12, 5);
  ctx.lineTo(19, 12);
  ctx.lineTo(12, 19);
  ctx.stroke();
  ctx.restore();
}

function drawLucideFilm(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string
): void {
  const s = size / 24;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  drawRoundedRect(ctx, 2, 2, 20, 20, 2.18);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(7, 2);
  ctx.lineTo(7, 22);
  ctx.moveTo(17, 2);
  ctx.lineTo(17, 22);
  ctx.moveTo(2, 12);
  ctx.lineTo(22, 12);
  ctx.moveTo(2, 7);
  ctx.lineTo(7, 7);
  ctx.moveTo(2, 17);
  ctx.lineTo(7, 17);
  ctx.moveTo(17, 17);
  ctx.lineTo(22, 17);
  ctx.moveTo(17, 7);
  ctx.lineTo(22, 7);
  ctx.stroke();
  ctx.restore();
}

function drawArchivalMotif(
  ctx: CanvasRenderingContext2D,
  motifIndex: number,
  cx: number,
  cy: number,
  scale: number
): void {
  const variant = motifIndex % 4;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.strokeStyle = 'rgba(29, 29, 27, 0.28)';
  ctx.fillStyle = 'rgba(29, 29, 27, 0.28)';
  ctx.lineWidth = 0.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (variant === 0) {
    ctx.beginPath();
    ctx.moveTo(-62, 38);
    ctx.quadraticCurveTo(0, 28, 62, 38);
    ctx.moveTo(0, 32);
    ctx.lineTo(0, -36);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.bezierCurveTo(-14, 6, -24, -4, -26, -16);
    ctx.bezierCurveTo(-13, -16, -2, -6, 0, 8);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.bezierCurveTo(14, -10, 24, -20, 26, -32);
    ctx.bezierCurveTo(13, -32, 2, -22, 0, -8);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, -42, 3, 0, Math.PI * 2);
    ctx.stroke();
  } else if (variant === 1) {
    ctx.beginPath();
    ctx.arc(-14, 0, 32, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(14, 0, 32, 0, Math.PI * 2);
    ctx.stroke();

    ctx.save();
    ctx.setLineDash([2, 4]);
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-64, 0);
    ctx.lineTo(64, 0);
    ctx.moveTo(0, -48);
    ctx.lineTo(0, 48);
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (variant === 2) {
    ctx.beginPath();
    ctx.arc(0, 14, 38, Math.PI, 0);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-68, 22);
    ctx.bezierCurveTo(-42, 6, -22, 12, 0, 18);
    ctx.bezierCurveTo(22, 24, 44, 8, 68, 18);
    ctx.stroke();

    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-58, 34);
    ctx.quadraticCurveTo(0, 32, 58, 30);
    ctx.stroke();
  } else {
    ctx.save();
    ctx.rotate(Math.PI / 4);
    ctx.strokeRect(-22, -22, 44, 44);
    ctx.lineWidth = 0.7;
    ctx.strokeRect(-14, -14, 28, 28);
    ctx.restore();

    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-50, 0);
    ctx.lineTo(50, 0);
    ctx.moveTo(0, -46);
    ctx.lineTo(0, 46);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawPaperBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  side: 'left' | 'right' | 'full'
): void {
  ctx.fillStyle = '#fcfcfa';
  ctx.fillRect(0, 0, w, h);

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(240, 239, 236, 0.25)');
  grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.15)');
  grad.addColorStop(1, 'rgba(240, 239, 236, 0.28)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle archival dot-grid grain matching .memories-spread radial-gradient(0.75px, 18px)
  ctx.fillStyle = 'rgba(29, 29, 27, 0.028)';
  const step = 18;
  for (let y = 9; y < h; y += step) {
    for (let x = 9; x < w; x += step) {
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // Spine crease shadow gutter (24px) matching .memories-book__spine / __spine-leaf
  const creaseW = 24;
  if (side === 'left') {
    const sg = ctx.createLinearGradient(w - creaseW, 0, w, 0);
    sg.addColorStop(0, 'rgba(29, 29, 27, 0)');
    sg.addColorStop(0.44, 'rgba(29, 29, 27, 0.03)');
    sg.addColorStop(0.84, 'rgba(29, 29, 27, 0.085)');
    sg.addColorStop(0.98, 'rgba(29, 29, 27, 0.17)');
    sg.addColorStop(1, 'rgba(255, 255, 255, 0.5)');
    ctx.fillStyle = sg;
    ctx.fillRect(w - creaseW, 0, creaseW, h);
  } else if (side === 'right') {
    const sg = ctx.createLinearGradient(0, 0, creaseW, 0);
    sg.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
    sg.addColorStop(0.02, 'rgba(29, 29, 27, 0.15)');
    sg.addColorStop(0.16, 'rgba(29, 29, 27, 0.075)');
    sg.addColorStop(0.56, 'rgba(29, 29, 27, 0.025)');
    sg.addColorStop(1, 'rgba(29, 29, 27, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, creaseW, h);
  } else {
    const sg = ctx.createLinearGradient(0, 0, creaseW, 0);
    sg.addColorStop(0, 'rgba(29, 29, 27, 0.14)');
    sg.addColorStop(0.38, 'rgba(29, 29, 27, 0.05)');
    sg.addColorStop(1, 'rgba(29, 29, 27, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, creaseW, h);
  }
}

function paintMediaAperture(
  ctx: CanvasRenderingContext2D,
  item: MemoryItem,
  spreadIndex: number,
  apX: number,
  apY: number,
  apW: number,
  apH: number,
  mediaElement?: HTMLImageElement | HTMLVideoElement | null,
  measuredPlate?: {
    frameBox: { x: number; y: number; w: number; h: number };
    topLeftSpan: MeasuredBox;
    topRightSpan: MeasuredBox;
    botLeftSpan: MeasuredBox;
    botRightSpan: MeasuredBox;
    artBox: { cx: number; cy: number; w: number };
    topLeftText: string;
    topRightText: string;
    botLeftText: string;
    botRightText: string;
  }
): void {
  ctx.save();
  drawRoundedRect(ctx, apX, apY, apW, apH, 2);
  ctx.clip();

  let drewLiveMedia = false;
  if (mediaElement) {
    try {
      const mw =
        mediaElement instanceof HTMLVideoElement
          ? mediaElement.videoWidth
          : mediaElement.naturalWidth;
      const mh =
        mediaElement instanceof HTMLVideoElement
          ? mediaElement.videoHeight
          : mediaElement.naturalHeight;
      if (mw > 0 && mh > 0) {
        const mediaAspect = mw / mh;
        const boxAspect = apW / apH;
        let dw = apW;
        let dh = apH;
        let dx = apX;
        let dy = apY;
        if (mediaAspect > boxAspect) {
          dw = apH * mediaAspect;
          dx = apX - (dw - apW) / 2;
        } else {
          dh = apW / mediaAspect;
          dy = apY - (dh - apH) / 2;
        }
        ctx.drawImage(mediaElement, dx, dy, dw, dh);
        drewLiveMedia = true;
      }
    } catch {
      drewLiveMedia = false;
    }
  }

  if (!drewLiveMedia) {
    ctx.fillStyle = item.paletteTone ?? '#f0efec';
    ctx.fillRect(apX, apY, apW, apH);

    const g1 = ctx.createRadialGradient(
      apX + apW * 0.22,
      apY + apH * 0.18,
      0,
      apX + apW * 0.22,
      apY + apH * 0.18,
      Math.max(apW, apH) * 0.56
    );
    g1.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
    g1.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g1;
    ctx.fillRect(apX, apY, apW, apH);

    const g2 = ctx.createRadialGradient(
      apX + apW * 0.8,
      apY + apH * 0.85,
      0,
      apX + apW * 0.8,
      apY + apH * 0.85,
      Math.max(apW, apH) * 0.55
    );
    g2.addColorStop(0, 'rgba(29, 29, 27, 0.05)');
    g2.addColorStop(1, 'rgba(29, 29, 27, 0)');
    ctx.fillStyle = g2;
    ctx.fillRect(apX, apY, apW, apH);

    const platePad = Math.min(22, Math.max(12, apW * 0.025));
    const fx = measuredPlate ? measuredPlate.frameBox.x : apX + platePad;
    const fy = measuredPlate ? measuredPlate.frameBox.y : apY + platePad;
    const fw = measuredPlate ? measuredPlate.frameBox.w : apW - platePad * 2;
    const fh = measuredPlate ? measuredPlate.frameBox.h : apH - platePad * 2;

    ctx.strokeStyle = 'rgba(29, 29, 27, 0.11)';
    ctx.lineWidth = 1;
    ctx.strokeRect(fx + 0.5, fy + 0.5, fw - 1, fh - 1);

    const cLen = 9;
    ctx.strokeStyle = 'rgba(29, 29, 27, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(fx, fy + cLen);
    ctx.lineTo(fx, fy);
    ctx.lineTo(fx + cLen, fy);
    ctx.moveTo(fx + fw - cLen, fy);
    ctx.lineTo(fx + fw, fy);
    ctx.lineTo(fx + fw, fy + cLen);
    ctx.moveTo(fx, fy + fh - cLen);
    ctx.lineTo(fx, fy + fh);
    ctx.lineTo(fx + cLen, fy + fh);
    ctx.moveTo(fx + fw - cLen, fy + fh);
    ctx.lineTo(fx + fw, fy + fh);
    ctx.lineTo(fx + fw, fy + fh - cLen);
    ctx.stroke();

    if (measuredPlate) {
      applyComputedFont(ctx, measuredPlate.topLeftSpan.style);
      ctx.fillStyle = measuredPlate.topLeftSpan.style.color || 'rgba(29, 29, 27, 0.48)';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(measuredPlate.topLeftText, measuredPlate.topLeftSpan.x, measuredPlate.topLeftSpan.cy);

      applyComputedFont(ctx, measuredPlate.topRightSpan.style);
      ctx.fillStyle = measuredPlate.topRightSpan.style.color || 'rgba(29, 29, 27, 0.48)';
      ctx.textAlign = 'right';
      ctx.fillText(
        measuredPlate.topRightText,
        measuredPlate.topRightSpan.x + measuredPlate.topRightSpan.w,
        measuredPlate.topRightSpan.cy
      );
      if (item.type === 'video') {
        drawLucideFilm(
          ctx,
          measuredPlate.topRightSpan.x,
          measuredPlate.topRightSpan.cy - 5.5,
          11,
          measuredPlate.topRightSpan.style.color || 'rgba(29, 29, 27, 0.48)'
        );
      }

      const motifScale = Math.min(0.62 * (fw - 20), 170) / 180;
      drawArchivalMotif(
        ctx,
        item.chapter + spreadIndex,
        measuredPlate.artBox.cx,
        measuredPlate.artBox.cy,
        measuredPlate.artBox.w > 0 ? measuredPlate.artBox.w / 180 : motifScale
      );

      applyComputedFont(ctx, measuredPlate.botLeftSpan.style);
      ctx.fillStyle = measuredPlate.botLeftSpan.style.color || 'rgba(29, 29, 27, 0.48)';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(measuredPlate.botLeftText, measuredPlate.botLeftSpan.x, measuredPlate.botLeftSpan.cy);

      applyComputedFont(ctx, measuredPlate.botRightSpan.style);
      ctx.fillStyle = measuredPlate.botRightSpan.style.color || 'rgba(29, 29, 27, 0.48)';
      ctx.textAlign = 'right';
      ctx.fillText(
        measuredPlate.botRightText,
        measuredPlate.botRightSpan.x + measuredPlate.botRightSpan.w,
        measuredPlate.botRightSpan.cy
      );
      setLetterSpacing(ctx, '0px');
    } else {
      const innerPad = Math.min(18, Math.max(10, fw * 0.022));
      ctx.font = '400 10px "JetBrains Mono", ui-monospace, monospace';
      setLetterSpacing(ctx, '0.14em');
      ctx.fillStyle = 'rgba(29, 29, 27, 0.48)';
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(`PLATE ${padCount(spreadIndex + 1)}`, fx + innerPad, fy + innerPad);
      const medLabel = item.type === 'video' ? '8MM ARCHIVE' : '35MM PRINT';
      ctx.textAlign = 'right';
      ctx.fillText(medLabel, fx + fw - innerPad, fy + innerPad);
      if (item.type === 'video') {
        const medW = ctx.measureText(medLabel).width;
        drawLucideFilm(ctx, fx + fw - innerPad - medW - 16, fy + innerPad - 0.5, 11, 'rgba(29, 29, 27, 0.48)');
      }
      drawArchivalMotif(
        ctx,
        item.chapter + spreadIndex,
        apX + apW / 2,
        apY + apH / 2,
        Math.min(0.62 * fw, 170) / 180
      );
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      ctx.fillText(item.date.toUpperCase(), fx + innerPad, fy + fh - innerPad);
      ctx.textAlign = 'right';
      ctx.fillText(item.chapterLabel.toUpperCase(), fx + fw - innerPad, fy + fh - innerPad);
      setLetterSpacing(ctx, '0px');
    }
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(29, 29, 27, 0.09)';
  ctx.lineWidth = 1;
  drawRoundedRect(ctx, apX + 0.5, apY + 0.5, apW - 1, apH - 1, 2);
  ctx.stroke();
}

function buildLeafProbeHtml(
  item: MemoryItem,
  spreadIndex: number,
  total: number,
  folioNum: string,
  leafKind: 'media' | 'note'
): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const plateCode = `PLATE ${padCount(spreadIndex + 1)}`;
  const plateMedium = item.type === 'video' ? '8MM ARCHIVE' : '35MM PRINT';
  const matStamp = `NO. ${padCount(spreadIndex + 1)}`;
  const matMedium = item.type === 'video' ? '8MM' : '35MM';
  const stampArchiveCode = `ARC · ${ROMAN_NUMERALS[item.chapter]}-${padCount(spreadIndex + 1)}`;
  const isLast = spreadIndex === total - 1;

  if (leafKind === 'media') {
    return `
      <div class="memories-leaf memories-leaf--media">
        <div class="memories-leaf__folio">
          <span>FOLIO ${folioNum}</span>
          <span>${item.type === 'video' ? '8MM REEL' : '35MM PRINT'}</span>
        </div>
        <div class="memories-leaf__media-slot">
          <div class="memory-card__tilt-wrap">
            <span class="memory-card__tape memory-card__tape--tl"></span>
            <span class="memory-card__tape memory-card__tape--tr"></span>
            <div class="memory-card__frame paper-surface">
              <div class="memory-card__aperture" style="aspect-ratio:${esc(item.aspect ?? '4 / 3')}">
                <div class="archival-plate archival-plate--card" style="background-color:${esc(item.paletteTone ?? 'var(--bg-stone)')}">
                  <div class="archival-plate__frame">
                    <div class="archival-plate__top">
                      <span>${plateCode}</span>
                      <span class="archival-plate__medium">${item.type === 'video' ? '<svg style="width:11px;height:11px;flex-shrink:0"></svg>' : ''}<span>${plateMedium}</span></span>
                    </div>
                    <div class="archival-plate__art"><svg class="archival-plate__svg" viewBox="0 0 180 140"></svg></div>
                    <div class="archival-plate__bottom">
                      <span>${esc(item.date)}</span>
                      <span>${esc(item.chapterLabel)}</span>
                    </div>
                  </div>
                </div>
              </div>
              <div class="memory-card__mat-footer">
                <span class="memory-card__stamp">${matStamp}</span>
                <span class="memory-card__mat-date">${esc(item.date)}</span>
                <span class="memory-card__medium">${matMedium}</span>
              </div>
            </div>
          </div>
        </div>
        <div class="memories-leaf__foot-note"><span>TAP PRINT TO INSPECT</span></div>
      </div>
    `;
  }

  return `
    <div class="memories-leaf memories-leaf--note">
      <div class="memories-leaf__folio">
        <span>FOLIO ${folioNum}</span>
        <span>${esc(item.chapterLabel)}</span>
      </div>
      <div class="memories-leaf__note-body">
        <div class="memories-ephemera">
          <span class="memories-ephemera__stamp">${stampArchiveCode}</span>
          <span class="memories-ephemera__rule"></span>
          <span class="memories-ephemera__folio">KEEPSAKE NO. ${padCount(spreadIndex + 1)}</span>
        </div>
        <div class="memories-spread__meta">
          <span class="editorial-kicker">02 &middot; ${esc(item.chapterLabel)}</span>
          <span class="memories-spread__date">${esc(item.date)}</span>
        </div>
        <h2 class="editorial-title memories-spread__title">${esc(item.title)}</h2>
        <p class="editorial-note memories-spread__body">${esc(item.note)}</p>
        <div class="memories-spread__actions">
          <button type="button" class="journal-btn journal-btn--ghost">
            <svg width="14" height="14"></svg>
            <span>Expand</span>
          </button>
          ${
            isLast
              ? `<button type="button" class="journal-btn memories-spread__cta"><span>Continue to 03 Mixtape</span><svg width="14" height="14"></svg></button>`
              : ''
          }
        </div>
      </div>
      <div class="memories-leaf__foot-note"><span>YEAR 4 · ALIAH</span></div>
    </div>
  `;
}

function paintMeasuredLeaf(
  ctx: CanvasRenderingContext2D,
  item: MemoryItem,
  spreadIndex: number,
  total: number,
  side: 'left' | 'right' | 'full',
  safeW: number,
  safeH: number,
  mediaElement?: HTMLImageElement | HTMLVideoElement | null,
  apertureOut?: { x: number; y: number; w: number; h: number }
): boolean {
  if (typeof document === 'undefined' || !document.body) return false;

  const isSingle = side === 'full';
  const probe = document.createElement('div');
  probe.className = isSingle
    ? `memories-spread${spreadIndex % 2 === 1 ? ' is-reversed' : ''}`
    : 'memories-spread memories-spread--split';
  probe.style.position = 'fixed';
  probe.style.left = '-10000px';
  probe.style.top = '0px';
  probe.style.width = `${isSingle ? safeW : safeW * 2}px`;
  probe.style.height = `${safeH}px`;
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.zIndex = '-1';

  if (isSingle) {
    probe.innerHTML =
      buildLeafProbeHtml(item, spreadIndex, total, padCount(spreadIndex * 2 + 1), 'media') +
      buildLeafProbeHtml(item, spreadIndex, total, padCount(spreadIndex * 2 + 2), 'note');
  } else {
    const isReversed = spreadIndex % 2 === 1;
    const leafKind: 'media' | 'note' =
      side === 'left' ? (isReversed ? 'note' : 'media') : isReversed ? 'media' : 'note';
    const folioNum = padCount(spreadIndex * 2 + (side === 'left' ? 1 : 2));
    probe.innerHTML = `<div class="memories-base-half memories-base-half--${side}">${buildLeafProbeHtml(
      item,
      spreadIndex,
      total,
      folioNum,
      leafKind
    )}</div>`;
  }

  document.body.appendChild(probe);

  try {
    const rootEl = isSingle
      ? probe
      : (probe.querySelector('.memories-leaf') as HTMLElement | null);
    if (!rootEl) return false;
    const rootRect = rootEl.getBoundingClientRect();

    const drawFolioFromEl = (leafEl: HTMLElement) => {
      const folioEl = leafEl.querySelector<HTMLElement>('.memories-leaf__folio');
      if (folioEl && window.getComputedStyle(folioEl).display !== 'none') {
        const fb = relBox(folioEl, rootRect);
        const spans = folioEl.querySelectorAll<HTMLElement>('span');
        if (spans[0]) {
          const s0 = relBox(spans[0], rootRect);
          applyComputedFont(ctx, s0.style);
          ctx.fillStyle = s0.style.color || '#8a8883';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillText(resolveRenderedText(spans[0]), s0.x, s0.cy);
        }
        if (spans[1]) {
          const s1 = relBox(spans[1], rootRect);
          applyComputedFont(ctx, s1.style);
          ctx.fillStyle = s1.style.color || '#8a8883';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'right';
          ctx.fillText(resolveRenderedText(spans[1]), s1.x + s1.w, s1.cy);
        }
        ctx.strokeStyle = 'rgba(29, 29, 27, 0.08)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(fb.x, fb.y + fb.h - 0.5);
        ctx.lineTo(fb.x + fb.w, fb.y + fb.h - 0.5);
        ctx.stroke();
        setLetterSpacing(ctx, '0px');
      }

      const footEl = leafEl.querySelector<HTMLElement>('.memories-leaf__foot-note');
      const footSpan = footEl?.querySelector<HTMLElement>('span');
      if (footEl && footSpan && window.getComputedStyle(footEl).display !== 'none') {
        const fs = relBox(footSpan, rootRect);
        applyComputedFont(ctx, fs.style);
        ctx.fillStyle = fs.style.color || 'rgba(29, 29, 27, 0.34)';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'right';
        ctx.fillText(resolveRenderedText(footSpan), fs.x + fs.w, fs.cy);
        setLetterSpacing(ctx, '0px');
      }
    };

    const drawMediaFromEl = (leafEl: HTMLElement) => {
      const frameEl = leafEl.querySelector<HTMLElement>('.memory-card__frame');
      const apEl = leafEl.querySelector<HTMLElement>('.memory-card__aperture');
      if (!frameEl || !apEl) return;

      const cardB = relBox(frameEl, rootRect);
      const apB = relBox(apEl, rootRect);
      if (apertureOut) {
        apertureOut.x = apB.x;
        apertureOut.y = apB.y;
        apertureOut.w = apB.w;
        apertureOut.h = apB.h;
      }

      // Ground oval contact shadow matching .memory-card__tilt-wrap::after
      ctx.save();
      const shGrad = ctx.createRadialGradient(
        cardB.cx,
        cardB.y + cardB.h + 2,
        cardB.w * 0.08,
        cardB.cx,
        cardB.y + cardB.h + 2,
        cardB.w * 0.44
      );
      shGrad.addColorStop(0, 'rgba(29, 29, 27, 0.14)');
      shGrad.addColorStop(0.55, 'rgba(29, 29, 27, 0.04)');
      shGrad.addColorStop(1, 'rgba(29, 29, 27, 0)');
      ctx.fillStyle = shGrad;
      ctx.fillRect(cardB.x, cardB.y + cardB.h - 7, cardB.w, 18);
      ctx.restore();

      // Card elevation shadow + surface
      ctx.save();
      ctx.shadowColor = 'rgba(29, 29, 27, 0.14)';
      ctx.shadowBlur = 22;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 9;
      ctx.fillStyle = '#ffffff';
      drawRoundedRect(ctx, cardB.x, cardB.y, cardB.w, cardB.h, 3);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = 'rgba(29, 29, 27, 0.1)';
      ctx.lineWidth = 1;
      drawRoundedRect(ctx, cardB.x + 0.5, cardB.y + 0.5, cardB.w - 1, cardB.h - 1, 3);
      ctx.stroke();

      // Tapes (using rotated DOM center + unrotated offsetWidth/offsetHeight)
      for (const [sel, angle] of [
        ['.memory-card__tape--tl', -16],
        ['.memory-card__tape--tr', 15],
      ] as const) {
        const tapeEl = leafEl.querySelector<HTMLElement>(sel);
        if (!tapeEl) continue;
        const tb = relBox(tapeEl, rootRect);
        const tw = tapeEl.offsetWidth;
        const th = tapeEl.offsetHeight;
        ctx.save();
        ctx.translate(tb.cx, tb.cy);
        ctx.rotate((angle * Math.PI) / 180);
        ctx.fillStyle = 'rgba(235, 232, 224, 0.78)';
        ctx.strokeStyle = 'rgba(29, 29, 27, 0.08)';
        ctx.lineWidth = 1;
        ctx.fillRect(-tw / 2, -th / 2, tw, th);
        ctx.strokeRect(-tw / 2 + 0.5, -th / 2 + 0.5, tw - 1, th - 1);
        ctx.restore();
      }

      const plateFrameEl = leafEl.querySelector<HTMLElement>('.archival-plate__frame');
      const topSpans = leafEl.querySelectorAll<HTMLElement>('.archival-plate__top > span');
      const botSpans = leafEl.querySelectorAll<HTMLElement>('.archival-plate__bottom > span');
      const svgEl = leafEl.querySelector<SVGElement>('.archival-plate__svg');

      let measuredPlate: Parameters<typeof paintMediaAperture>[8];
      if (plateFrameEl && topSpans.length >= 2 && botSpans.length >= 2) {
        const pfb = relBox(plateFrameEl, rootRect);
        const sb = svgEl ? svgEl.getBoundingClientRect() : null;
        measuredPlate = {
          frameBox: { x: pfb.x, y: pfb.y, w: pfb.w, h: pfb.h },
          topLeftSpan: relBox(topSpans[0], rootRect),
          topRightSpan: relBox(topSpans[1], rootRect),
          botLeftSpan: relBox(botSpans[0], rootRect),
          botRightSpan: relBox(botSpans[1], rootRect),
          artBox: sb
            ? {
                cx: sb.left + sb.width / 2 - rootRect.left,
                cy: sb.top + sb.height / 2 - rootRect.top,
                w: sb.width,
              }
            : { cx: pfb.cx, cy: pfb.cy, w: 0 },
          topLeftText: resolveRenderedText(topSpans[0]),
          topRightText: resolveRenderedText(topSpans[1]),
          botLeftText: resolveRenderedText(botSpans[0]),
          botRightText: resolveRenderedText(botSpans[1]),
        };
      }

      paintMediaAperture(
        ctx,
        item,
        spreadIndex,
        apB.x,
        apB.y,
        apB.w,
        apB.h,
        mediaElement,
        measuredPlate
      );

      // Mat footer
      const stampEl = leafEl.querySelector<HTMLElement>('.memory-card__stamp');
      const dateEl = leafEl.querySelector<HTMLElement>('.memory-card__mat-date');
      const medEl = leafEl.querySelector<HTMLElement>('.memory-card__medium');
      ctx.textBaseline = 'middle';
      if (stampEl) {
        const b = relBox(stampEl, rootRect);
        applyComputedFont(ctx, b.style);
        ctx.fillStyle = b.style.color || '#686763';
        ctx.textAlign = 'left';
        ctx.fillText(resolveRenderedText(stampEl), b.x, b.cy);
      }
      if (dateEl) {
        const b = relBox(dateEl, rootRect);
        applyComputedFont(ctx, b.style);
        ctx.fillStyle = b.style.color || '#8a8883';
        ctx.textAlign = 'center';
        ctx.fillText(resolveRenderedText(dateEl), b.cx, b.cy);
      }
      if (medEl) {
        const b = relBox(medEl, rootRect);
        applyComputedFont(ctx, b.style);
        ctx.fillStyle = b.style.color || '#686763';
        ctx.textAlign = 'right';
        ctx.fillText(resolveRenderedText(medEl), b.x + b.w, b.cy);
      }
      setLetterSpacing(ctx, '0px');
    };

    const drawNoteFromEl = (leafEl: HTMLElement) => {
      // Ephemera row
      const stampEl = leafEl.querySelector<HTMLElement>('.memories-ephemera__stamp');
      const ruleEl = leafEl.querySelector<HTMLElement>('.memories-ephemera__rule');
      const folioEEl = leafEl.querySelector<HTMLElement>('.memories-ephemera__folio');

      if (stampEl) {
        const sb = relBox(stampEl, rootRect);
        const uw = stampEl.offsetWidth;
        const uh = stampEl.offsetHeight;
        ctx.save();
        ctx.translate(sb.cx, sb.cy);
        ctx.rotate((-1.5 * Math.PI) / 180);
        ctx.strokeStyle = 'rgba(29, 29, 27, 0.28)';
        ctx.lineWidth = 1;
        drawRoundedRect(ctx, -uw / 2 + 0.5, -uh / 2 + 0.5, uw - 1, uh - 1, 2);
        ctx.stroke();
        applyComputedFont(ctx, sb.style);
        ctx.fillStyle = sb.style.color || 'rgba(29, 29, 27, 0.62)';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.fillText(resolveRenderedText(stampEl), 0, 0.5);
        ctx.restore();
      }
      if (ruleEl) {
        const rb = relBox(ruleEl, rootRect);
        ctx.fillStyle = 'rgba(29, 29, 27, 0.18)';
        ctx.fillRect(rb.x, rb.y, rb.w, rb.h);
      }
      if (folioEEl) {
        const fb = relBox(folioEEl, rootRect);
        applyComputedFont(ctx, fb.style);
        ctx.fillStyle = fb.style.color || '#8a8883';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText(resolveRenderedText(folioEEl), fb.x, fb.cy);
      }

      // Meta row
      const kickerEl = leafEl.querySelector<HTMLElement>('.memories-spread__meta .editorial-kicker');
      const dateEl = leafEl.querySelector<HTMLElement>('.memories-spread__meta .memories-spread__date');
      if (kickerEl) {
        const kb = relBox(kickerEl, rootRect);
        applyComputedFont(ctx, kb.style);
        ctx.fillStyle = kb.style.color || '#686763';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText(resolveRenderedText(kickerEl), kb.x, kb.cy);
      }
      if (dateEl) {
        const db = relBox(dateEl, rootRect);
        applyComputedFont(ctx, db.style);
        ctx.fillStyle = db.style.color || '#8a8883';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText(resolveRenderedText(dateEl), db.x, db.cy);
      }

      // Serif Title (exact browser-wrapped lines)
      const titleEl = leafEl.querySelector<HTMLElement>('.memories-spread__title');
      if (titleEl) {
        const titleStyle = window.getComputedStyle(titleEl);
        applyComputedFont(ctx, titleStyle);
        ctx.fillStyle = titleStyle.color || '#1d1d1b';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        for (const line of extractWrappedLines(titleEl, rootRect)) {
          ctx.fillText(line.text, line.x, line.cy);
        }
      }

      // Body Note (exact browser-wrapped lines)
      const bodyEl = leafEl.querySelector<HTMLElement>('.memories-spread__body');
      if (bodyEl) {
        const bodyStyle = window.getComputedStyle(bodyEl);
        applyComputedFont(ctx, bodyStyle);
        ctx.fillStyle = bodyStyle.color || '#686763';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        for (const line of extractWrappedLines(bodyEl, rootRect)) {
          ctx.fillText(line.text, line.x, line.cy);
        }
      }

      // Expand button (.journal-btn--ghost)
      const expandBtn = leafEl.querySelector<HTMLElement>('.memories-spread__actions .journal-btn--ghost');
      const expandSpan = expandBtn?.querySelector<HTMLElement>('span');
      if (expandBtn && expandSpan) {
        const bb = relBox(expandBtn, rootRect);
        const sb = relBox(expandSpan, rootRect);
        ctx.save();
        ctx.shadowColor = 'rgba(29, 29, 27, 0.06)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 3;
        ctx.fillStyle = '#ffffff';
        drawRoundedRect(ctx, bb.x, bb.y, bb.w, bb.h, 4);
        ctx.fill();
        ctx.restore();

        ctx.strokeStyle = 'rgba(29, 29, 27, 0.16)';
        ctx.lineWidth = 1;
        drawRoundedRect(ctx, bb.x + 0.5, bb.y + 0.5, bb.w - 1, bb.h - 1, 4);
        ctx.stroke();

        drawLucideMaximize2(ctx, bb.x + 23, bb.y + (bb.h - 14) / 2, 14, '#1d1d1b');
        applyComputedFont(ctx, bb.style);
        ctx.fillStyle = bb.style.color || '#1d1d1b';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText('Expand', sb.x, sb.cy);
      }

      // Continue to 03 Mixtape CTA button (on Spread 08)
      const ctaBtn = leafEl.querySelector<HTMLElement>('.memories-spread__actions .memories-spread__cta');
      const ctaSpan = ctaBtn?.querySelector<HTMLElement>('span');
      if (ctaBtn && ctaSpan) {
        const cb = relBox(ctaBtn, rootRect);
        const cs = relBox(ctaSpan, rootRect);
        ctx.save();
        ctx.shadowColor = 'rgba(29, 29, 27, 0.08)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 4;
        ctx.fillStyle = '#1d1d1b';
        drawRoundedRect(ctx, cb.x, cb.y, cb.w, cb.h, 4);
        ctx.fill();
        ctx.restore();

        ctx.strokeStyle = '#1d1d1b';
        ctx.lineWidth = 1;
        drawRoundedRect(ctx, cb.x + 0.5, cb.y + 0.5, cb.w - 1, cb.h - 1, 4);
        ctx.stroke();

        applyComputedFont(ctx, cb.style);
        ctx.fillStyle = '#f7f7f5';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText('Continue to 03 Mixtape', cs.x, cs.cy);
        drawLucideArrowRight(
          ctx,
          cs.x + cs.w + 8,
          cb.y + (cb.h - 14) / 2,
          14,
          '#f7f7f5'
        );
      }

      setLetterSpacing(ctx, '0px');
    };

    if (isSingle) {
      const mediaLeaf = probe.querySelector<HTMLElement>('.memories-leaf--media');
      const noteLeaf = probe.querySelector<HTMLElement>('.memories-leaf--note');
      if (mediaLeaf) {
        drawFolioFromEl(mediaLeaf);
        drawMediaFromEl(mediaLeaf);
      }
      if (noteLeaf) {
        drawFolioFromEl(noteLeaf);
        drawNoteFromEl(noteLeaf);
      }
    } else {
      const leafEl = probe.querySelector<HTMLElement>('.memories-leaf');
      if (!leafEl) return false;
      drawFolioFromEl(leafEl);
      if (leafEl.classList.contains('memories-leaf--media')) {
        drawMediaFromEl(leafEl);
      } else {
        drawNoteFromEl(leafEl);
      }
    }

    return true;
  } finally {
    probe.remove();
  }
}

export function refreshNotebookVideoAperture(
  tex: THREE.CanvasTexture,
  video: HTMLVideoElement
): boolean {
  const meta = videoApertureMap.get(tex);
  if (!meta) return false;
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return false;
  }
  const canvas = tex.image as HTMLCanvasElement | undefined;
  const ctx = canvas?.getContext('2d');
  if (!ctx) return false;

  ctx.save();
  ctx.scale(meta.scale, meta.scale);
  if (meta.isBackface) {
    ctx.translate(meta.safeW, 0);
    ctx.scale(-1, 1);
  }
  // Fill mat backdrop behind aperture so the 1px border stroke never accumulates alpha
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(meta.apX, meta.apY, meta.apW, meta.apH);
  paintMediaAperture(
    ctx,
    meta.item,
    meta.spreadIndex,
    meta.apX,
    meta.apY,
    meta.apW,
    meta.apH,
    video
  );
  ctx.restore();

  tex.needsUpdate = true;
  return true;
}

export function renderNotebookPageTexture({
  item,
  spreadIndex,
  total,
  side,
  widthPx,
  heightPx,
  isBackface,
  mediaElement,
  maxAnisotropy,
}: RenderPageTextureParams): THREE.CanvasTexture {
  const safeW = Math.max(240, Math.round(widthPx));
  const safeH = Math.max(260, Math.round(heightPx));
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
  const vwKey = Math.round(vw / 4) * 4;
  const vhKey = Math.round(vh / 4) * 4;
  const scale = Math.min(2, 1024 / Math.max(safeW, safeH));
  const anisotropy = Math.min(8, maxAnisotropy ?? 4);

  const cacheKey = `${item.id}|${spreadIndex}|${side}|${safeW}x${safeH}|${vwKey}x${vhKey}|${isBackface ? 'b' : 'f'}`;
  if (!mediaElement && fontsReady) {
    const cached = textureCache.get(cacheKey);
    if (cached) {
      if (maxAnisotropy !== undefined && cached.anisotropy !== anisotropy) {
        cached.anisotropy = anisotropy;
      }
      return cached;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(safeW * scale);
  canvas.height = Math.round(safeH * scale);

  const apertureRect = { x: 0, y: 0, w: 0, h: 0 };
  let renderedDom = false;

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.scale(scale, scale);
    if (isBackface) {
      ctx.translate(safeW, 0);
      ctx.scale(-1, 1);
    }

    // Clip to rounded outer book corners matching .memories-book__base interior
    const cornerRadii: [number, number, number, number] =
      side === 'left'
        ? [5, 0, 0, 5]
        : side === 'right'
        ? [0, 5, 5, 0]
        : [4, 4, 4, 4];
    drawRoundedRectVaried(ctx, 0, 0, safeW, safeH, cornerRadii);
    ctx.clip();

    drawPaperBackground(ctx, safeW, safeH, side);

    renderedDom = paintMeasuredLeaf(
      ctx,
      item,
      spreadIndex,
      total,
      side,
      safeW,
      safeH,
      mediaElement,
      apertureRect
    );

    if (!renderedDom) {
      // Non-DOM fallback
      const folioNum = padCount(spreadIndex * 2 + (side === 'right' ? 2 : 1));
      ctx.font = '400 28px Georgia, serif';
      ctx.fillStyle = '#1d1d1b';
      ctx.fillText(item.title, 46, 180);
      ctx.font = '400 10px monospace';
      ctx.fillStyle = '#8a8883';
      ctx.fillText(`FOLIO ${folioNum} · ${CHAPTER_LABELS[item.chapter]}`, 46, 28);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;

  if (renderedDom && apertureRect.w > 0 && apertureRect.h > 0 && mediaElement instanceof HTMLVideoElement) {
    videoApertureMap.set(tex, {
      item,
      spreadIndex,
      safeW,
      safeH,
      scale,
      isBackface,
      apX: apertureRect.x,
      apY: apertureRect.y,
      apW: apertureRect.w,
      apH: apertureRect.h,
    });
  }

  if (!mediaElement && fontsReady) {
    textureCache.set(cacheKey, tex);
  }

  return tex;
}
