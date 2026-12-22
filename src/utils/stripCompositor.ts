export type FrameStyleId = 'strip-4' | 'landscape-4' | 'grid-6' | 'grid-8';

export type PaperToneId = 'ivory' | 'oat' | 'obsidian';

export interface PaperToneSpec {
  id: PaperToneId;
  label: string;
  swatch: string;
  bgTop: string;
  bgMid: string;
  bgBot: string;
  border: string;
  hairline: string;
  mat: string;
  gutter: string;
  inkPrimary: string;
  inkMuted: string;
  indexInk: string;
}

export const PAPER_TONES: Record<PaperToneId, PaperToneSpec> = {
  ivory: {
    id: 'ivory',
    label: 'Ivory',
    swatch: '#faf8f3',
    bgTop: '#fdfcf9',
    bgMid: '#f8f6f1',
    bgBot: '#f1eee7',
    border: 'rgba(29, 29, 27, 0.14)',
    hairline: 'rgba(29, 29, 27, 0.12)',
    mat: '#eae7e0',
    gutter: '#faf8f3',
    inkPrimary: '#1d1d1b',
    inkMuted: 'rgba(29, 29, 27, 0.54)',
    indexInk: 'rgba(29, 29, 27, 0.34)',
  },
  oat: {
    id: 'oat',
    label: 'Warm Oat',
    swatch: '#ece4d5',
    bgTop: '#f3ecdf',
    bgMid: '#ece3d3',
    bgBot: '#e3d8c5',
    border: 'rgba(62, 47, 34, 0.18)',
    hairline: 'rgba(62, 47, 34, 0.14)',
    mat: '#dfd5c3',
    gutter: '#efe7d9',
    inkPrimary: '#2b2119',
    inkMuted: 'rgba(43, 33, 25, 0.56)',
    indexInk: 'rgba(43, 33, 25, 0.36)',
  },
  obsidian: {
    id: 'obsidian',
    label: 'Obsidian',
    swatch: '#1c1b19',
    bgTop: '#21201e',
    bgMid: '#1a1917',
    bgBot: '#141311',
    border: 'rgba(247, 244, 236, 0.16)',
    hairline: 'rgba(247, 244, 236, 0.14)',
    mat: '#2a2926',
    gutter: '#1c1b19',
    inkPrimary: '#f5f2ea',
    inkMuted: 'rgba(245, 242, 234, 0.58)',
    indexInk: 'rgba(245, 242, 234, 0.38)',
  },
};

export const PAPER_TONE_LIST: PaperToneSpec[] = [
  PAPER_TONES.ivory,
  PAPER_TONES.oat,
  PAPER_TONES.obsidian,
];

export interface FrameCellRect {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  gutter: number;
  halfW: number;
}

export interface FrameStyleMeta {
  id: FrameStyleId;
  label: string;
  shortLabel: string;
  cutCount: 4 | 6 | 8;
  width: number;
  height: number;
  cols: 1 | 2;
  rows: 2 | 3 | 4;
  orientation: 'vertical' | 'landscape';
  padX: number;
  headerH: number;
  footerH: number;
  gapX: number;
  gapY: number;
  gutter: number;
  stampLabel: string;
  description: string;
  /** Exact single-lens aspect ratio (halfW / cellH) for WYSIWYG viewfinder cropping */
  lensAspect: number;
  /** Precomputed exact cell rects shared 1:1 between live miniature preview and final canvas */
  cells: FrameCellRect[];
}

function buildFrameStyle(spec: {
  id: FrameStyleId;
  label: string;
  shortLabel: string;
  cutCount: 4 | 6 | 8;
  width: number;
  height: number;
  cols: 1 | 2;
  rows: 2 | 3 | 4;
  orientation: 'vertical' | 'landscape';
  padX: number;
  headerH: number;
  footerH: number;
  gapX: number;
  gapY: number;
  gutter: number;
  stampLabel: string;
  description: string;
}): FrameStyleMeta {
  const usableW = spec.width - spec.padX * 2 - spec.gapX * (spec.cols - 1);
  const usableH =
    spec.height - spec.headerH - spec.footerH - spec.gapY * (spec.rows - 1);
  const cellW = Math.floor(usableW / spec.cols);
  const cellH = Math.floor(usableH / spec.rows);
  const halfW = (cellW - spec.gutter) / 2;

  const cells: FrameCellRect[] = [];
  for (let i = 0; i < spec.cutCount; i++) {
    const col = i % spec.cols;
    const row = Math.floor(i / spec.cols);
    cells.push({
      index: i,
      x: spec.padX + col * (cellW + spec.gapX),
      y: spec.headerH + row * (cellH + spec.gapY),
      w: cellW,
      h: cellH,
      gutter: spec.gutter,
      halfW,
    });
  }

  return {
    ...spec,
    lensAspect: halfW / cellH,
    cells,
  };
}

export const FRAME_STYLES: Record<FrameStyleId, FrameStyleMeta> = {
  'strip-4': buildFrameStyle({
    id: 'strip-4',
    label: '4-Cut Strip',
    shortLabel: '4 Strip',
    cutCount: 4,
    width: 720,
    height: 2060,
    cols: 1,
    rows: 4,
    orientation: 'vertical',
    padX: 48,
    headerH: 96,
    footerH: 208,
    gapX: 0,
    gapY: 24,
    gutter: 6,
    stampLabel: '4-CUT STRIP',
    description: '1×4 vertical',
  }),
  'landscape-4': buildFrameStyle({
    id: 'landscape-4',
    label: '4-Cut Postcard',
    shortLabel: '4 Postcard',
    cutCount: 4,
    width: 1880,
    height: 1320,
    cols: 2,
    rows: 2,
    orientation: 'landscape',
    padX: 60,
    headerH: 96,
    footerH: 158,
    gapX: 28,
    gapY: 26,
    gutter: 8,
    stampLabel: '4-CUT POSTCARD',
    description: '2×2 landscape',
  }),
  'grid-6': buildFrameStyle({
    id: 'grid-6',
    label: '6-Cut Portrait',
    shortLabel: '6 Portrait',
    cutCount: 6,
    width: 1320,
    height: 1760,
    cols: 2,
    rows: 3,
    orientation: 'vertical',
    padX: 52,
    headerH: 96,
    footerH: 184,
    gapX: 24,
    gapY: 24,
    gutter: 6,
    stampLabel: '6-CUT GRID',
    description: '2×3 portrait',
  }),
  'grid-8': buildFrameStyle({
    id: 'grid-8',
    label: '8-Cut Contact',
    shortLabel: '8 Contact',
    cutCount: 8,
    width: 1440,
    height: 2080,
    cols: 2,
    rows: 4,
    orientation: 'vertical',
    padX: 54,
    headerH: 96,
    footerH: 192,
    gapX: 24,
    gapY: 22,
    gutter: 6,
    stampLabel: '8-CUT CONTACT',
    description: '2×4 sheet',
  }),
};

export const FRAME_STYLE_LIST: FrameStyleMeta[] = [
  FRAME_STYLES['strip-4'],
  FRAME_STYLES['landscape-4'],
  FRAME_STYLES['grid-6'],
  FRAME_STYLES['grid-8'],
];

export interface CapturedCut {
  index: number;
  leftDataUrl: string;
  rightDataUrl: string;
  timestamp: number;
}

export interface StripComposeOptions {
  cuts: CapturedCut[];
  frameStyle?: FrameStyleId;
  paperTone?: PaperToneId;
  title?: string;
  subtitle?: string;
  dateStamp?: string;
  roomStamp?: string;
}

export interface ComposedStripResult {
  dataUrl: string;
  width: number;
  height: number;
  fileName: string;
  frameStyle: FrameStyleId;
  paperTone: PaperToneId;
}

function formatEditorialDate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}.${month}.${day}`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  srcW: number,
  srcH: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  mirror = false
): void {
  if (srcW <= 0 || srcH <= 0 || dw <= 0 || dh <= 0) return;

  const srcAspect = srcW / srcH;
  const dstAspect = dw / dh;

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;

  if (srcAspect > dstAspect) {
    sw = srcH * dstAspect;
    sx = (srcW - sw) / 2;
  } else {
    sh = srcW / dstAspect;
    sy = (srcH - sh) / 2;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();

  if (mirror) {
    ctx.translate(dx + dw, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
  } else {
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  }

  ctx.restore();
}

/**
 * Captures a crisp, aspect-ratio-safe frame directly from a live <video> element
 * using center-crop cover scaling so frames are never stretched.
 */
export function captureFrameFromVideo(
  video: HTMLVideoElement,
  options?: {
    mirror?: boolean;
    targetWidth?: number;
    targetHeight?: number;
    quality?: number;
  }
): string | null {
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return null;
  }

  const targetWidth = options?.targetWidth ?? 640;
  const targetHeight = options?.targetHeight ?? 800;
  const mirror = options?.mirror ?? false;
  const quality = options?.quality ?? 0.84;

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  drawImageCover(
    ctx,
    video,
    video.videoWidth,
    video.videoHeight,
    0,
    0,
    targetWidth,
    targetHeight,
    mirror
  );

  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Generates a clean tonal archival placeholder frame when a camera
 * isn't available or during Solo Studio Preview mode.
 */
export function renderStudioPortraitPlaceholder(options: {
  slot: 'left' | 'right';
  cutIndex: number;
  width?: number;
  height?: number;
  label?: string;
}): string {
  const width = options.width ?? 640;
  const height = options.height ?? 800;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const isRight = options.slot === 'right';
  const shift = (options.cutIndex % 4) * 14;

  const bg = ctx.createLinearGradient(0, 0, width, height);
  if (isRight) {
    bg.addColorStop(0, '#f4efe7');
    bg.addColorStop(0.55, '#e8dfd3');
    bg.addColorStop(1, '#d8cdc0');
  } else {
    bg.addColorStop(0, '#f3f1ed');
    bg.addColorStop(0.55, '#e6e2da');
    bg.addColorStop(1, '#d5d0c6');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Soft studio light pool
  const glow = ctx.createRadialGradient(
    width * (isRight ? 0.62 : 0.38),
    height * 0.34,
    20,
    width * 0.5,
    height * 0.45,
    width * 0.72
  );
  glow.addColorStop(0, 'rgba(255, 255, 255, 0.62)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural studio silhouette
  ctx.save();
  ctx.fillStyle = isRight ? 'rgba(84, 68, 56, 0.13)' : 'rgba(54, 52, 48, 0.13)';
  ctx.beginPath();
  ctx.arc(width * 0.5 + (isRight ? -shift * 0.3 : shift * 0.3), height * 0.39, width * 0.145, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(
    width * 0.5 + (isRight ? -shift * 0.2 : shift * 0.2),
    height * 0.84,
    width * 0.33,
    height * 0.25,
    0,
    Math.PI,
    Math.PI * 2
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = 'rgba(29, 29, 27, 0.12)';
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, width - 36, height - 36);

  ctx.fillStyle = 'rgba(29, 29, 27, 0.46)';
  ctx.font = '500 17px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(
    options.label ?? (isRight ? 'CAM 02 · STUDIO' : 'CAM 01 · STUDIO'),
    32,
    height - 32
  );

  ctx.textAlign = 'right';
  ctx.fillText(String(options.cutIndex + 1).padStart(2, '0'), width - 32, height - 32);

  return canvas.toDataURL('image/jpeg', 0.86);
}

function applySubtleFilmGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  intensity = 8
): void {
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  let seed = 482910;
  for (let i = 0; i < data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const n = (((seed >> 24) & 0xff) / 255 - 0.5) * intensity;
    data[i] = Math.min(255, Math.max(0, data[i] + n));
    data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + n));
    data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + n));
  }
  ctx.putImageData(imageData, 0, 0);
}

/**
 * Renders a crisp, unstretched split-diptych archival photo sheet for any of the 4 frame styles.
 */
export async function composePhotoSheet(
  options: StripComposeOptions
): Promise<ComposedStripResult> {
  const frameStyle: FrameStyleId = options.frameStyle ?? 'strip-4';
  const paperTone: PaperToneId = options.paperTone ?? 'ivory';
  const meta = FRAME_STYLES[frameStyle];
  const tone = PAPER_TONES[paperTone];

  const { width: sheetW, height: sheetH, padX, headerH, footerH, cells, cutCount } = meta;

  const canvas = document.createElement('canvas');
  canvas.width = sheetW;
  canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for photo sheet composition.');
  }

  // Tactile archival paper gradient
  const paperGrad = ctx.createLinearGradient(0, 0, sheetW, sheetH);
  paperGrad.addColorStop(0, tone.bgTop);
  paperGrad.addColorStop(0.5, tone.bgMid);
  paperGrad.addColorStop(1, tone.bgBot);
  ctx.fillStyle = paperGrad;
  ctx.fillRect(0, 0, sheetW, sheetH);

  // Subtle archival outer frame hairline
  ctx.strokeStyle = tone.border;
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, sheetW - 28, sheetH - 28);

  // Top Header
  const headerFontPx = sheetW >= 1200 ? 20 : 17;
  ctx.fillStyle = tone.inkMuted;
  ctx.font = `500 ${headerFontPx}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.textAlign = 'left';
  ctx.fillText(`NO. 04 · ${meta.stampLabel}`, padX, 58);

  ctx.textAlign = 'right';
  ctx.fillText(options.subtitle ?? 'SYNCED DUAL-LENS BOOTH', sheetW - padX, 58);

  ctx.strokeStyle = tone.hairline;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, headerH - 20);
  ctx.lineTo(sheetW - padX, headerH - 20);
  ctx.stroke();

  // Render every split-diptych cell using exact cover-crop (never stretched)
  for (let i = 0; i < cutCount; i++) {
    const cell = cells[i];
    const cut = options.cuts[i];

    ctx.fillStyle = tone.mat;
    ctx.fillRect(cell.x, cell.y, cell.w, cell.h);

    const placeholderW = 640;
    const placeholderH = Math.round(placeholderW / meta.lensAspect);
    const leftSrc =
      cut?.leftDataUrl ||
      renderStudioPortraitPlaceholder({
        slot: 'left',
        cutIndex: i,
        width: placeholderW,
        height: placeholderH,
      });
    const rightSrc =
      cut?.rightDataUrl ||
      renderStudioPortraitPlaceholder({
        slot: 'right',
        cutIndex: i,
        width: placeholderW,
        height: placeholderH,
      });

    const [leftImg, rightImg] = await Promise.all([
      loadImage(leftSrc).catch(() => null),
      loadImage(rightSrc).catch(() => null),
    ]);

    if (leftImg) {
      drawImageCover(
        ctx,
        leftImg,
        leftImg.naturalWidth || leftImg.width,
        leftImg.naturalHeight || leftImg.height,
        cell.x,
        cell.y,
        cell.halfW,
        cell.h
      );
    }

    if (rightImg) {
      drawImageCover(
        ctx,
        rightImg,
        rightImg.naturalWidth || rightImg.width,
        rightImg.naturalHeight || rightImg.height,
        cell.x + cell.halfW + cell.gutter,
        cell.y,
        cell.halfW,
        cell.h
      );
    }

    // Crisp center paper gutter between split halves
    ctx.fillStyle = tone.gutter;
    ctx.fillRect(cell.x + cell.halfW, cell.y, cell.gutter, cell.h);

    // Crisp hairline border around cell
    ctx.strokeStyle = tone.border;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cell.x, cell.y, cell.w, cell.h);

    // Delicate cut index badge
    ctx.save();
    const indexText = String(i + 1).padStart(2, '0');
    ctx.fillStyle = tone.indexInk;
    ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace';
    if (meta.cols === 1) {
      ctx.textAlign = 'center';
      ctx.fillText(indexText, padX / 2 + 2, cell.y + cell.h / 2 + 4);
    } else {
      ctx.fillStyle = 'rgba(18, 18, 16, 0.56)';
      ctx.fillRect(cell.x + 10, cell.y + 10, 32, 22);
      ctx.fillStyle = 'rgba(248, 246, 242, 0.94)';
      ctx.textAlign = 'center';
      ctx.fillText(indexText, cell.x + 26, cell.y + 25);
    }
    ctx.restore();
  }

  // Footer Stamp
  const footerBase = sheetH - footerH;
  ctx.strokeStyle = tone.hairline;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footerBase + 22);
  ctx.lineTo(sheetW - padX, footerBase + 22);
  ctx.stroke();

  const titleText = (options.title ?? '').trim() || 'YEAR 4 · STUDIO KEEPSAKE';
  const titleFontPx = meta.orientation === 'landscape' ? 42 : sheetW >= 1200 ? 44 : 34;
  ctx.fillStyle = tone.inkPrimary;
  ctx.font = `500 ${titleFontPx}px "Cormorant Garamond", Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.fillText(titleText, sheetW / 2, footerBase + (meta.orientation === 'landscape' ? 76 : 86));

  const dateText = options.dateStamp ?? formatEditorialDate();
  const stampLine = options.roomStamp
    ? `${dateText} · ${options.roomStamp} · ${meta.stampLabel}`
    : `${dateText} · ${meta.stampLabel}`;

  const stampFontPx = sheetW >= 1200 ? 19 : 16;
  ctx.fillStyle = tone.inkMuted;
  ctx.font = `500 ${stampFontPx}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.fillText(stampLine, sheetW / 2, footerBase + (meta.orientation === 'landscape' ? 116 : 128));

  applySubtleFilmGrain(ctx, sheetW, sheetH, paperTone === 'obsidian' ? 6 : 8);

  const dataUrl = canvas.toDataURL('image/png');
  const safeDate = dateText.replace(/[^0-9]/g, '');
  return {
    dataUrl,
    width: sheetW,
    height: sheetH,
    fileName: `year-4-photobooth-${frameStyle}-${safeDate}.png`,
    frameStyle,
    paperTone,
  };
}

export function downloadStripPng(dataUrl: string, fileName = 'year-4-photobooth.png'): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
