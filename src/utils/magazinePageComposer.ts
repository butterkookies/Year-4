import * as THREE from 'three';
import {
  MAGAZINE_COVER_SRC,
  type MagazineFaceSpec,
  type MagazineSheetSpec,
} from '../data/magazineBook';

export interface ComposedMagazineFace {
  map: THREE.Texture; // Standard UV [0..1] left-to-right (front recto turning, resting right, resting left)
  backMap: THREE.Texture; // Horizontally flipped wrapper for turning sheet BackSide rotated -PI onto left side
}

export interface MagazinePageComposer {
  bumpMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  endpaperMaterial: THREE.MeshStandardMaterial;
  pageBlockEdgeMaterial: THREE.MeshStandardMaterial;
  getCoverTexture: (onReady?: () => void) => THREE.Texture;
  getFaceTextures: (face: MagazineFaceSpec, onReady?: () => void) => ComposedMagazineFace;
  getFanFaceTextures: (face: MagazineFaceSpec, onReady?: () => void) => ComposedMagazineFace;
  pinActiveFaces: (pageNumbers: number[]) => void;
  preloadWindow: (sheetIndex: number, sheets: MagazineSheetSpec[]) => void;
  dispose: () => void;
}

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
 * Shared tileable 256x256 neutral paper micro-bump & matte roughness maps (0.90..0.96).
 * repeat.set(2.4, 1.7) keeps grain isotropic across the A4 landscape sheet.
 */
function createSharedPaperPbrMaps(anisotropy: number): {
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
          Math.sin(ax * 5) * Math.cos(ay * 5) * 3.0 +
          Math.sin((ax + ay) * 8) * 2.0 +
          Math.cos((ax - ay) * 13) * 1.4;
        const grain = (rand() - 0.5) * 14;

        const bVal = clampByte(Math.max(102, Math.min(154, 128 + tooth + grain)));
        // Crisp matte gallery stock roughness [0.90 .. 0.96] -> bytes [230 .. 245]
        const rVal = clampByte(Math.max(230, Math.min(245, 238 + tooth * 0.35 + grain * 0.25)));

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
  }

  const configureMap = (canvas: HTMLCanvasElement): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2.4, 1.7);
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
 * Crisp pure-white archival endpaper material (#fafafa with ultra-fine neutral linen weave).
 */
function createWhiteEndpaperMaterial(anisotropy: number): {
  material: THREE.MeshStandardMaterial;
  dispose: () => void;
} {
  const size = 256;
  const rand = createSeededPrng(0xe1f0a217);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#fafafa';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < size; i += 3) {
      ctx.fillStyle = i % 6 === 0 ? 'rgba(0, 0, 0, 0.016)' : 'rgba(255, 255, 255, 0.45)';
      ctx.fillRect(0, i, size, 1);
      ctx.fillRect(i, 0, 1, size);
    }

    for (let i = 0; i < 900; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(20, 22, 28, 0.012)' : 'rgba(255, 255, 255, 0.35)';
      ctx.fillRect(x, y, 1, 1);
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 2);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    roughness: 0.92,
    metalness: 0.0,
  });

  return {
    material,
    dispose: () => {
      material.dispose();
      map.dispose();
    },
  };
}

/**
 * Pure-white layered paper-block edge material (#f7f7f7 with fine neutral gray strata).
 */
function createWhitePageBlockEdgeMaterial(anisotropy: number): {
  material: THREE.MeshStandardMaterial;
  dispose: () => void;
} {
  const w = 128;
  const h = 256;
  const rand = createSeededPrng(0x3a91c405);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#f8f8f8';
    ctx.fillRect(0, 0, w, h);

    for (let y = 0; y < h; y++) {
      const stripe = Math.sin(y * 1.45) * 0.5 + 0.5;
      const noise = (rand() - 0.5) * 8;
      const shade = clampByte(Math.max(222, Math.min(254, 244 - stripe * 14 + noise)));
      ctx.fillStyle = `rgb(${shade}, ${shade}, ${shade})`;
      ctx.fillRect(0, y, w, 1);
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    roughness: 0.93,
    metalness: 0.0,
  });

  return {
    material,
    dispose: () => {
      material.dispose();
      map.dispose();
    },
  };
}

function drawSpineCreaseShadow(
  ctx: CanvasRenderingContext2D,
  side: 'front' | 'back',
  width: number,
  height: number,
  creaseW: number
): void {
  if (side === 'front') {
    const sg = ctx.createLinearGradient(0, 0, creaseW, 0);
    sg.addColorStop(0, 'rgba(20, 22, 28, 0.13)');
    sg.addColorStop(0.22, 'rgba(20, 22, 28, 0.065)');
    sg.addColorStop(0.55, 'rgba(20, 22, 28, 0.02)');
    sg.addColorStop(1, 'rgba(20, 22, 28, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, creaseW, height);
  } else {
    const sg = ctx.createLinearGradient(width - creaseW, 0, width, 0);
    sg.addColorStop(0, 'rgba(20, 22, 28, 0)');
    sg.addColorStop(0.45, 'rgba(20, 22, 28, 0.02)');
    sg.addColorStop(0.78, 'rgba(20, 22, 28, 0.065)');
    sg.addColorStop(1, 'rgba(20, 22, 28, 0.13)');
    ctx.fillStyle = sg;
    ctx.fillRect(width - creaseW, 0, creaseW, height);
  }
}

function createPureWhiteCanvas(
  side: 'front' | 'back',
  width: number,
  height: number,
  creaseW: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    if (creaseW > 0) {
      drawSpineCreaseShadow(ctx, side, width, height, creaseW);
    }
  }
  return canvas;
}

function drawAspectFitImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number
): void {
  const iw = img.naturalWidth || targetW;
  const ih = img.naturalHeight || targetH;
  const imgAspect = iw / ih;
  const targetAspect = targetW / targetH;

  let dw = targetW;
  let dh = targetH;
  let dx = 0;
  let dy = 0;
  if (imgAspect > targetAspect) {
    dw = targetH * imgAspect;
    dx = -(dw - targetW) / 2;
  } else if (imgAspect < targetAspect) {
    dh = targetW / imgAspect;
    dy = -(dh - targetH) / 2;
  }
  ctx.drawImage(img, dx, dy, dw, dh);
}

function paintImageOntoWhitePaper(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  side: 'front' | 'back',
  width: number,
  height: number,
  creaseW: number
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // source-over keeps #ffffff backgrounds pure white and preserves true photo colors
  drawAspectFitImage(ctx, img, width, height);

  if (creaseW > 0) {
    drawSpineCreaseShadow(ctx, side, width, height, creaseW);
  }
  ctx.restore();
}

function createTexturePair(
  canvas: HTMLCanvasElement,
  anisotropy: number,
  minFilter: THREE.MinificationTextureFilter = THREE.LinearMipmapNearestFilter
): ComposedMagazineFace {
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.generateMipmaps = true;
  map.minFilter = minFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;

  const backMap = map.clone();
  backMap.wrapS = THREE.RepeatWrapping;
  backMap.wrapT = THREE.ClampToEdgeWrapping;
  backMap.repeat.set(-1, 1);
  backMap.offset.set(1, 0);
  backMap.needsUpdate = true;

  return { map, backMap };
}

interface FaceEntry {
  face: MagazineFaceSpec;
  composed: ComposedMagazineFace;
  canvas: HTMLCanvasElement;
  baseImg: HTMLImageElement | null;
  callbacks: Array<() => void>;
  lastUsed: number;
}

function loadAndDecodeImage(
  src: string,
  onReady: (img: HTMLImageElement) => void,
  onFail: () => void,
  isStillValid: () => boolean
): HTMLImageElement {
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    if (!isStillValid()) return;
    if (typeof img.decode === 'function') {
      void img
        .decode()
        .catch(() => undefined)
        .then(() => {
          if (isStillValid()) onReady(img);
        });
    } else {
      onReady(img);
    }
  };
  img.onerror = () => {
    if (isStillValid()) onFail();
  };
  img.src = src;
  return img;
}

export function createMagazinePageComposer(
  maxAnisotropy: number,
  isCompactDevice = false
): MagazinePageComposer {
  const anisotropy = Math.max(1, Math.min(16, maxAnisotropy || 8));
  const turnW = isCompactDevice ? 1536 : 2048;
  const turnH = isCompactDevice ? 1086 : 1448;
  const fanW = isCompactDevice ? 384 : 512;
  const fanH = isCompactDevice ? 272 : 362;
  const maxTurnFaces = isCompactDevice ? 8 : 10;
  const turnCreaseW = isCompactDevice ? 36 : 48;
  const fanCreaseW = isCompactDevice ? 10 : 12;

  const { bumpMap, roughnessMap } = createSharedPaperPbrMaps(anisotropy);
  const endpaperPack = createWhiteEndpaperMaterial(anisotropy);
  const pageBlockEdgePack = createWhitePageBlockEdgeMaterial(anisotropy);

  const blankFront = createTexturePair(
    createPureWhiteCanvas('front', 16, 16, 0),
    1
  );
  const blankBack = createTexturePair(
    createPureWhiteCanvas('back', 16, 16, 0),
    1
  );

  // Dedicated Front Cover (PDF Page 1) texture on pure white hardcover stock
  const coverCanvas = createPureWhiteCanvas('front', turnW, turnH, 0);
  const coverTexture = new THREE.CanvasTexture(coverCanvas);
  coverTexture.colorSpace = THREE.SRGBColorSpace;
  coverTexture.wrapS = THREE.ClampToEdgeWrapping;
  coverTexture.wrapT = THREE.ClampToEdgeWrapping;
  coverTexture.generateMipmaps = true;
  coverTexture.minFilter = THREE.LinearMipmapNearestFilter;
  coverTexture.magFilter = THREE.LinearFilter;
  coverTexture.anisotropy = anisotropy;
  coverTexture.needsUpdate = true;

  let coverLoadStarted = false;
  let coverImg: HTMLImageElement | null = null;
  const coverCallbacks: Array<() => void> = [];

  const faceCache = new Map<string, FaceEntry>();
  const fanCache = new Map<string, FaceEntry>();
  const pinnedPages = new Set<number>();
  let useTick = 0;
  let disposed = false;

  const paintCover = (img: HTMLImageElement): void => {
    const ctx = coverCanvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, turnW, turnH);
    drawAspectFitImage(ctx, img, turnW, turnH);

    // Subtle neutral left-edge spine hinge shading (22 px at desktop, scaled for compact)
    const hingeW = isCompactDevice ? 16 : 22;
    const sg = ctx.createLinearGradient(0, 0, hingeW, 0);
    sg.addColorStop(0, 'rgba(20, 22, 28, 0.15)');
    sg.addColorStop(0.32, 'rgba(20, 22, 28, 0.065)');
    sg.addColorStop(0.7, 'rgba(20, 22, 28, 0.02)');
    sg.addColorStop(1, 'rgba(20, 22, 28, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, hingeW, turnH);
    ctx.restore();

    coverTexture.needsUpdate = true;
  };

  const getCoverTexture = (onReady?: () => void): THREE.Texture => {
    if (onReady && !coverCallbacks.includes(onReady)) {
      coverCallbacks.push(onReady);
    }
    if (!coverLoadStarted) {
      coverLoadStarted = true;
      coverImg = loadAndDecodeImage(
        MAGAZINE_COVER_SRC,
        (img) => {
          paintCover(img);
          const cbs = coverCallbacks.splice(0, coverCallbacks.length);
          for (const cb of cbs) cb();
        },
        () => {
          coverCallbacks.length = 0;
        },
        () => !disposed
      );
    }
    return coverTexture;
  };

  const trimTurnCache = (): void => {
    if (faceCache.size <= maxTurnFaces) return;
    const candidates: Array<[string, FaceEntry]> = [];
    for (const kv of faceCache.entries()) {
      if (!pinnedPages.has(kv[1].face.pageNumber)) {
        candidates.push(kv);
      }
    }
    candidates.sort((a, b) => a[1].lastUsed - b[1].lastUsed);

    let excess = faceCache.size - maxTurnFaces;
    for (let i = 0; i < candidates.length && excess > 0; i++) {
      const [key, entry] = candidates[i];
      if (entry.baseImg) {
        entry.baseImg.onload = null;
        entry.baseImg.onerror = null;
      }
      entry.composed.map.dispose();
      entry.composed.backMap.dispose();
      entry.callbacks.length = 0;
      faceCache.delete(key);
      excess--;
    }
  };

  const pinActiveFaces = (pageNumbers: number[]): void => {
    pinnedPages.clear();
    for (let i = 0; i < pageNumbers.length; i++) {
      const p = pageNumbers[i];
      if (p > 0) pinnedPages.add(p);
    }
    trimTurnCache();
  };

  const getFaceTextures = (face: MagazineFaceSpec, onReady?: () => void): ComposedMagazineFace => {
    if (disposed) return face.side === 'front' ? blankFront : blankBack;
    const cacheKey = `${face.pageNumber}:${face.side}`;

    const existing = faceCache.get(cacheKey);
    if (existing) {
      existing.lastUsed = ++useTick;
      if (onReady && !existing.callbacks.includes(onReady)) {
        existing.callbacks.push(onReady);
      }
      return existing.composed;
    }

    const canvas = createPureWhiteCanvas(face.side, turnW, turnH, turnCreaseW);
    const composed = createTexturePair(canvas, anisotropy);
    const entry: FaceEntry = {
      face,
      composed,
      canvas,
      baseImg: null,
      callbacks: onReady ? [onReady] : [],
      lastUsed: ++useTick,
    };
    faceCache.set(cacheKey, entry);

    entry.baseImg = loadAndDecodeImage(
      face.src,
      (img) => {
        paintImageOntoWhitePaper(entry.canvas, img, face.side, turnW, turnH, turnCreaseW);
        entry.composed.map.needsUpdate = true;
        entry.composed.backMap.needsUpdate = true;
        const cbs = entry.callbacks.splice(0, entry.callbacks.length);
        for (const cb of cbs) cb();
      },
      () => {
        entry.callbacks.length = 0;
      },
      () => !disposed && faceCache.get(cacheKey) === entry
    );

    trimTurnCache();
    return entry.composed;
  };

  const getFanFaceTextures = (
    face: MagazineFaceSpec,
    onReady?: () => void
  ): ComposedMagazineFace => {
    if (disposed) return face.side === 'front' ? blankFront : blankBack;
    const cacheKey = `fan:${face.pageNumber}:${face.side}`;

    const existing = fanCache.get(cacheKey);
    if (existing) {
      if (onReady && !existing.callbacks.includes(onReady)) {
        existing.callbacks.push(onReady);
      }
      return existing.composed;
    }

    const canvas = createPureWhiteCanvas(face.side, fanW, fanH, fanCreaseW);
    const composed = createTexturePair(canvas, anisotropy, THREE.LinearMipmapLinearFilter);
    const entry: FaceEntry = {
      face,
      composed,
      canvas,
      baseImg: null,
      callbacks: onReady ? [onReady] : [],
      lastUsed: ++useTick,
    };
    fanCache.set(cacheKey, entry);

    entry.baseImg = loadAndDecodeImage(
      face.src,
      (img) => {
        paintImageOntoWhitePaper(entry.canvas, img, face.side, fanW, fanH, fanCreaseW);
        entry.composed.map.needsUpdate = true;
        entry.composed.backMap.needsUpdate = true;
        const cbs = entry.callbacks.splice(0, entry.callbacks.length);
        for (const cb of cbs) cb();
      },
      () => {
        entry.callbacks.length = 0;
      },
      () => !disposed && fanCache.get(cacheKey) === entry
    );

    return entry.composed;
  };

  const preloadWindow = (sheetIndex: number, sheets: MagazineSheetSpec[]): void => {
    if (disposed || sheets.length === 0) return;
    const start = Math.max(0, sheetIndex - 1);
    const lookAhead = isCompactDevice ? 1 : 2;
    const end = Math.min(sheets.length - 1, sheetIndex + lookAhead);
    for (let i = start; i <= end; i++) {
      const sheet = sheets[i];
      if (!sheet) continue;
      getFaceTextures(sheet.front);
      getFaceTextures(sheet.back);
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    if (coverImg) {
      coverImg.onload = null;
      coverImg.onerror = null;
      coverImg = null;
    }
    coverCallbacks.length = 0;
    coverTexture.dispose();

    bumpMap.dispose();
    roughnessMap.dispose();
    endpaperPack.dispose();
    pageBlockEdgePack.dispose();
    blankFront.map.dispose();
    blankFront.backMap.dispose();
    blankBack.map.dispose();
    blankBack.backMap.dispose();

    for (const entry of faceCache.values()) {
      if (entry.baseImg) {
        entry.baseImg.onload = null;
        entry.baseImg.onerror = null;
      }
      entry.composed.map.dispose();
      entry.composed.backMap.dispose();
      entry.callbacks.length = 0;
    }
    faceCache.clear();

    for (const entry of fanCache.values()) {
      if (entry.baseImg) {
        entry.baseImg.onload = null;
        entry.baseImg.onerror = null;
      }
      entry.composed.map.dispose();
      entry.composed.backMap.dispose();
      entry.callbacks.length = 0;
    }
    fanCache.clear();
    pinnedPages.clear();
  };

  return {
    bumpMap,
    roughnessMap,
    endpaperMaterial: endpaperPack.material,
    pageBlockEdgeMaterial: pageBlockEdgePack.material,
    getCoverTexture,
    getFaceTextures,
    getFanFaceTextures,
    pinActiveFaces,
    preloadWindow,
    dispose,
  };
}
