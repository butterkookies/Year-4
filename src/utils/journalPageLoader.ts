import * as THREE from 'three';
import type { JournalPageSpec, JournalSpread } from '../types/journal';

export const JOURNAL_PAGE_WIDTH = 800;
export const JOURNAL_PAGE_HEIGHT = 1000;

export interface LoadedJournalPage {
  spec: JournalPageSpec;
  displayUrl: string;
  frontTexture: THREE.Texture;
  backTexture: THREE.Texture;
  isFallback: boolean;
}

type PageListener = (page: LoadedJournalPage) => void;

const pageCache = new Map<string, LoadedJournalPage>();
const inflightLoads = new Map<string, Promise<LoadedJournalPage>>();
const listeners = new Set<PageListener>();

function normalizeAnisotropy(maxAnisotropy?: number): number {
  return Math.max(1, Math.min(8, maxAnisotropy ?? 4));
}

function configureFrontTexture(tex: THREE.Texture, anisotropy: number): void {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
}

/**
 * Lightweight backface-mirrored texture sharing the same underlying raster source
 * so page artwork reads left-to-right when viewed from THREE.BackSide.
 */
function createBackfaceWrapper(frontTexture: THREE.Texture, anisotropy: number): THREE.Texture {
  const backTex = frontTexture.clone();
  backTex.colorSpace = THREE.SRGBColorSpace;
  backTex.generateMipmaps = true;
  backTex.minFilter = THREE.LinearMipmapLinearFilter;
  backTex.magFilter = THREE.LinearFilter;
  backTex.anisotropy = anisotropy;
  backTex.wrapS = THREE.RepeatWrapping;
  backTex.wrapT = THREE.ClampToEdgeWrapping;
  backTex.repeat.set(-1, 1);
  backTex.offset.set(1, 0);
  backTex.needsUpdate = true;
  return backTex;
}

function updateTextureAnisotropy(entry: LoadedJournalPage, maxAnisotropy?: number): void {
  if (maxAnisotropy === undefined) return;
  const target = normalizeAnisotropy(maxAnisotropy);
  if (entry.frontTexture.anisotropy !== target) {
    entry.frontTexture.anisotropy = target;
  }
  if (entry.backTexture.anisotropy !== target) {
    entry.backTexture.anisotropy = target;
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
 * Renders a completely blank, pristine 800x1000 (4:5) warm cotton-paper page
 * with organic vertical sheen, whisper-soft seeded cotton grain, and gentle
 * inner-spine crease shading — zero text, borders, or overlays.
 */
function renderFallbackCanvas(spec: JournalPageSpec): HTMLCanvasElement {
  const w = JOURNAL_PAGE_WIDTH;
  const h = JOURNAL_PAGE_HEIGHT;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const isLeft = spec.side === 'left';

  // 1. Warm ivory cotton paper base
  ctx.fillStyle = '#fcfaf5';
  ctx.fillRect(0, 0, w, h);

  // 2. Subtle organic vertical paper sheen
  const verticalSheen = ctx.createLinearGradient(0, 0, 0, h);
  verticalSheen.addColorStop(0, 'rgba(246, 241, 231, 0.34)');
  verticalSheen.addColorStop(0.38, 'rgba(255, 254, 250, 0.28)');
  verticalSheen.addColorStop(0.74, 'rgba(251, 248, 240, 0.16)');
  verticalSheen.addColorStop(1, 'rgba(242, 236, 224, 0.38)');
  ctx.fillStyle = verticalSheen;
  ctx.fillRect(0, 0, w, h);

  // Subtle horizontal paper-crown lift away from spine
  const crownGlow = ctx.createLinearGradient(isLeft ? w : 0, 0, isLeft ? 0 : w, 0);
  crownGlow.addColorStop(0, 'rgba(232, 225, 212, 0.14)');
  crownGlow.addColorStop(0.22, 'rgba(255, 253, 248, 0.22)');
  crownGlow.addColorStop(0.75, 'rgba(255, 255, 255, 0)');
  crownGlow.addColorStop(1, 'rgba(239, 233, 221, 0.16)');
  ctx.fillStyle = crownGlow;
  ctx.fillRect(0, 0, w, h);

  // 3. Whisper-soft seeded cotton paper-fiber grain
  const rand = createSeededPrng(0x7c4a9100 + spec.pageNumber * 131);
  const speckCount = 2800;
  for (let i = 0; i < speckCount; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const warmDark = rand() > 0.42;
    const alpha = 0.012 + rand() * 0.018;
    ctx.fillStyle = warmDark
      ? `rgba(110, 98, 82, ${alpha.toFixed(3)})`
      : `rgba(255, 255, 255, ${(alpha * 1.4).toFixed(3)})`;
    ctx.fillRect(x, y, 1.2, 1.2);
  }

  ctx.lineCap = 'round';
  const fiberCount = 260;
  for (let i = 0; i < fiberCount; i++) {
    const x0 = rand() * w;
    const y0 = rand() * h;
    const theta = rand() * Math.PI * 2;
    const len = 7 + rand() * 14;
    const bend = (rand() - 0.5) * 4;
    const dx = Math.cos(theta) * len;
    const dy = Math.sin(theta) * len;
    const cx = x0 + dx * 0.5 - Math.sin(theta) * bend;
    const cy = y0 + dy * 0.5 + Math.cos(theta) * bend;
    const alpha = 0.014 + rand() * 0.018;

    ctx.lineWidth = 0.55 + rand() * 0.45;
    ctx.strokeStyle =
      i % 2 === 0
        ? `rgba(125, 112, 92, ${alpha.toFixed(3)})`
        : `rgba(255, 255, 255, ${(alpha * 1.6).toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x0 + dx, y0 + dy);
    ctx.stroke();
  }

  // 4. Gentle inner-spine crease shadow gradient on binding edge
  const gutterW = 54;
  if (isLeft) {
    const sg = ctx.createLinearGradient(w - gutterW, 0, w, 0);
    sg.addColorStop(0, 'rgba(34, 30, 24, 0)');
    sg.addColorStop(0.52, 'rgba(34, 30, 24, 0.02)');
    sg.addColorStop(0.84, 'rgba(34, 30, 24, 0.055)');
    sg.addColorStop(1, 'rgba(34, 30, 24, 0.11)');
    ctx.fillStyle = sg;
    ctx.fillRect(w - gutterW, 0, gutterW, h);
  } else {
    const sg = ctx.createLinearGradient(0, 0, gutterW, 0);
    sg.addColorStop(0, 'rgba(34, 30, 24, 0.11)');
    sg.addColorStop(0.16, 'rgba(34, 30, 24, 0.055)');
    sg.addColorStop(0.48, 'rgba(34, 30, 24, 0.02)');
    sg.addColorStop(1, 'rgba(34, 30, 24, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, gutterW, h);
  }

  return canvas;
}

function notifyListeners(page: LoadedJournalPage): void {
  for (const listener of listeners) {
    listener(page);
  }
}

export function subscribeJournalPageUpdates(listener: PageListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCachedJournalPage(
  filename: string,
  maxAnisotropy?: number
): LoadedJournalPage | null {
  const cached = pageCache.get(filename);
  if (cached) {
    updateTextureAnisotropy(cached, maxAnisotropy);
  }
  return cached ?? null;
}

export function isJournalPageFallback(filename: string): boolean {
  const cached = pageCache.get(filename);
  return cached ? cached.isFallback : true;
}

function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    let settled = false;

    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };

    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        if (typeof img.decode === 'function') {
          void img.decode().then(
            () => finish(img),
            () => finish(img)
          );
        } else {
          finish(img);
        }
      } else {
        finish(null);
      }
    };

    img.onerror = () => finish(null);
    img.src = src;
  });
}

export async function loadJournalPage(
  spec: JournalPageSpec,
  maxAnisotropy?: number
): Promise<LoadedJournalPage> {
  const existing = pageCache.get(spec.filename);
  if (existing) {
    updateTextureAnisotropy(existing, maxAnisotropy);
    return existing;
  }

  const inflight = inflightLoads.get(spec.filename);
  if (inflight) {
    const res = await inflight;
    updateTextureAnisotropy(res, maxAnisotropy);
    return res;
  }

  const anisotropy = normalizeAnisotropy(maxAnisotropy);
  const task = (async (): Promise<LoadedJournalPage> => {
    const img = await loadImageElement(spec.src);
    if (img) {
      const frontTexture = new THREE.Texture(img);
      configureFrontTexture(frontTexture, anisotropy);
      const backTexture = createBackfaceWrapper(frontTexture, anisotropy);
      const loaded: LoadedJournalPage = {
        spec,
        displayUrl: spec.src,
        frontTexture,
        backTexture,
        isFallback: false,
      };
      pageCache.set(spec.filename, loaded);
      notifyListeners(loaded);
      return loaded;
    }

    const canvas = renderFallbackCanvas(spec);
    const displayUrl = canvas.toDataURL('image/png');
    const frontTexture = new THREE.CanvasTexture(canvas);
    configureFrontTexture(frontTexture, anisotropy);
    const backTexture = createBackfaceWrapper(frontTexture, anisotropy);

    const fallback: LoadedJournalPage = {
      spec,
      displayUrl,
      frontTexture,
      backTexture,
      isFallback: true,
    };
    pageCache.set(spec.filename, fallback);
    notifyListeners(fallback);
    return fallback;
  })();

  inflightLoads.set(spec.filename, task);
  try {
    return await task;
  } finally {
    inflightLoads.delete(spec.filename);
  }
}

/**
 * Eagerly preloads spreadIndex - 1, spreadIndex, and spreadIndex + 1 so
 * resting leaves and 3D turns render the exact same raster with zero flicker.
 */
export function preloadSpreadWindow(
  spreadIndex: number,
  spreads: JournalSpread[],
  maxAnisotropy?: number
): Promise<LoadedJournalPage[]> {
  const indices = [spreadIndex - 1, spreadIndex, spreadIndex + 1].filter(
    (idx) => idx >= 0 && idx < spreads.length
  );
  const tasks: Promise<LoadedJournalPage>[] = [];
  for (const idx of indices) {
    const spread = spreads[idx];
    if (!spread) continue;
    tasks.push(loadJournalPage(spread.left, maxAnisotropy));
    tasks.push(loadJournalPage(spread.right, maxAnisotropy));
  }
  return Promise.all(tasks);
}

export function disposeJournalPageCache(): void {
  for (const entry of pageCache.values()) {
    entry.frontTexture.dispose();
    entry.backTexture.dispose();
  }
  pageCache.clear();
  inflightLoads.clear();
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    disposeJournalPageCache();
  });
}
