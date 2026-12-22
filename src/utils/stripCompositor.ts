export type FramingLayout = 'split' | 'overlay';

export type FrameStyleId = 'strip-4' | 'landscape-4' | 'grid-6' | 'grid-8';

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
  stampLabel: string;
  description: string;
}

export const FRAME_STYLES: Record<FrameStyleId, FrameStyleMeta> = {
  'strip-4': {
    id: 'strip-4',
    label: '4-Cut Strip',
    shortLabel: '4 Strip',
    cutCount: 4,
    width: 720,
    height: 2060,
    cols: 1,
    rows: 4,
    orientation: 'vertical',
    stampLabel: '4-CUT ARCHIVAL STRIP',
    description: '1×4 vertical keepsake',
  },
  'landscape-4': {
    id: 'landscape-4',
    label: '4-Cut Postcard',
    shortLabel: '4 Postcard',
    cutCount: 4,
    width: 1880,
    height: 1320,
    cols: 2,
    rows: 2,
    orientation: 'landscape',
    stampLabel: '4-CUT POSTCARD SHEET',
    description: '2×2 landscape print',
  },
  'grid-6': {
    id: 'grid-6',
    label: '6-Cut Portrait',
    shortLabel: '6 Portrait',
    cutCount: 6,
    width: 1320,
    height: 1760,
    cols: 2,
    rows: 3,
    orientation: 'vertical',
    stampLabel: '6-CUT PORTRAIT GRID',
    description: '2×3 vertical grid',
  },
  'grid-8': {
    id: 'grid-8',
    label: '8-Cut Contact',
    shortLabel: '8 Contact',
    cutCount: 8,
    width: 1440,
    height: 2080,
    cols: 2,
    rows: 4,
    orientation: 'vertical',
    stampLabel: '8-CUT CONTACT SHEET',
    description: '2×4 contact sheet',
  },
};

export const FRAME_STYLE_LIST: FrameStyleMeta[] = [
  FRAME_STYLES['strip-4'],
  FRAME_STYLES['landscape-4'],
  FRAME_STYLES['grid-6'],
  FRAME_STYLES['grid-8'],
];

export interface CapturedCut {
  index: number;
  youDataUrl: string;
  partnerDataUrl: string;
  layout: FramingLayout;
  timestamp: number;
}

export interface StripComposeOptions {
  cuts: CapturedCut[];
  frameStyle?: FrameStyleId;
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
 * Captures a crisp local frame directly from a live <video> element
 * so PeerJS exchanges high-resolution snapshots rather than compressed WebRTC frames.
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

  const targetWidth = options?.targetWidth ?? 840;
  const targetHeight = options?.targetHeight ?? 630;
  const mirror = options?.mirror ?? false;
  const quality = options?.quality ?? 0.92;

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
 * Generates a calm, editorial studio-portrait placeholder frame when a camera
 * isn't available or during Solo Studio Preview mode.
 */
export function renderStudioPortraitPlaceholder(options: {
  role: 'you' | 'partner';
  cutIndex: number;
  width?: number;
  height?: number;
  label?: string;
}): string {
  const width = options.width ?? 760;
  const height = options.height ?? 570;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const isPartner = options.role === 'partner';
  const cutOffset = options.cutIndex % 4;

  // Soft warm alabaster / stone studio backdrop
  const bgGrad = ctx.createRadialGradient(
    width * (isPartner ? 0.56 : 0.44),
    height * 0.36,
    width * 0.06,
    width * 0.5,
    height * 0.5,
    width * 0.78
  );
  if (isPartner) {
    bgGrad.addColorStop(0, '#f8f6f1');
    bgGrad.addColorStop(0.58, '#eae7e0');
    bgGrad.addColorStop(1, '#dcd9d1');
  } else {
    bgGrad.addColorStop(0, '#fcfbf8');
    bgGrad.addColorStop(0.55, '#eeece6');
    bgGrad.addColorStop(1, '#e1dfd8');
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural light beam across studio wall
  ctx.save();
  ctx.translate(width * (0.28 + cutOffset * 0.08), 0);
  ctx.rotate(isPartner ? -0.18 : 0.16);
  const beam = ctx.createLinearGradient(0, 0, width * 0.45, 0);
  beam.addColorStop(0, 'rgba(255, 255, 255, 0)');
  beam.addColorStop(0.5, 'rgba(255, 255, 255, 0.38)');
  beam.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = beam;
  ctx.fillRect(0, -height * 0.2, width * 0.45, height * 1.4);
  ctx.restore();

  // Gentle minimalist portrait silhouette with subtle pose variation per cut
  const tilt = (cutOffset - 1.5) * (isPartner ? -0.05 : 0.055);
  const shiftX = (cutOffset % 2 === 0 ? -1 : 1) * (isPartner ? 14 : -12);
  const centerX = width * 0.5 + shiftX;
  const headY = height * 0.42;

  ctx.save();
  ctx.translate(centerX, headY);
  ctx.rotate(tilt);

  // Soft ambient shadow behind portrait
  const halo = ctx.createRadialGradient(0, 18, 12, 0, 18, width * 0.25);
  halo.addColorStop(0, 'rgba(29, 29, 27, 0.09)');
  halo.addColorStop(1, 'rgba(29, 29, 27, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 18, width * 0.25, 0, Math.PI * 2);
  ctx.fill();

  // Head
  ctx.fillStyle = isPartner ? 'rgba(54, 53, 50, 0.78)' : 'rgba(38, 38, 36, 0.82)';
  ctx.beginPath();
  ctx.ellipse(0, 0, width * 0.072, width * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();

  // Shoulders
  ctx.beginPath();
  ctx.moveTo(-width * 0.18, height * 0.58);
  ctx.bezierCurveTo(
    -width * 0.16,
    height * 0.19,
    -width * 0.06,
    height * 0.14,
    0,
    height * 0.14
  );
  ctx.bezierCurveTo(
    width * 0.06,
    height * 0.14,
    width * 0.16,
    height * 0.19,
    width * 0.18,
    height * 0.58
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Fine film frame hairlines & micro studio mark
  ctx.strokeStyle = 'rgba(29, 29, 27, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, width - 36, height - 36);

  ctx.fillStyle = 'rgba(29, 29, 27, 0.48)';
  ctx.font = '500 18px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(
    options.label ?? (isPartner ? 'ALIAH · STUDIO' : 'YOU · STUDIO'),
    34,
    height - 32
  );

  ctx.textAlign = 'right';
  ctx.fillText(String(options.cutIndex + 1).padStart(2, '0'), width - 34, height - 32);

  return canvas.toDataURL('image/jpeg', 0.9);
}

function applySubtleFilmGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  intensity = 10
): void {
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  // Deterministic lightweight LCG grain so it's fast and crisp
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

interface SheetLayoutMetrics {
  padX: number;
  headerH: number;
  gapX: number;
  gapY: number;
  cutW: number;
  cutH: number;
  footerGap: number;
  outerInset: number;
  headerFontPx: number;
  titleFontPx: number;
  stampFontPx: number;
}

function getSheetLayoutMetrics(meta: FrameStyleMeta): SheetLayoutMetrics {
  switch (meta.id) {
    case 'landscape-4': {
      const padX = 64;
      const gapX = 28;
      const gapY = 28;
      const headerH = 112;
      const cutW = Math.floor((meta.width - padX * 2 - gapX) / 2);
      const cutH = 522;
      return {
        padX,
        headerH,
        gapX,
        gapY,
        cutW,
        cutH,
        footerGap: 34,
        outerInset: 18,
        headerFontPx: 20,
        titleFontPx: 40,
        stampFontPx: 18,
      };
    }
    case 'grid-6': {
      const padX = 56;
      const gapX = 24;
      const gapY = 26;
      const headerH = 106;
      const cutW = Math.floor((meta.width - padX * 2 - gapX) / 2);
      const cutH = 486;
      return {
        padX,
        headerH,
        gapX,
        gapY,
        cutW,
        cutH,
        footerGap: 36,
        outerInset: 18,
        headerFontPx: 19,
        titleFontPx: 38,
        stampFontPx: 18,
      };
    }
    case 'grid-8': {
      const padX = 56;
      const gapX = 24;
      const gapY = 22;
      const headerH = 106;
      const cutW = Math.floor((meta.width - padX * 2 - gapX) / 2);
      const cutH = 440;
      return {
        padX,
        headerH,
        gapX,
        gapY,
        cutW,
        cutH,
        footerGap: 36,
        outerInset: 18,
        headerFontPx: 19,
        titleFontPx: 38,
        stampFontPx: 18,
      };
    }
    case 'strip-4':
    default: {
      const padX = 48;
      return {
        padX,
        headerH: 98,
        gapX: 0,
        gapY: 24,
        cutW: meta.width - padX * 2,
        cutH: 408,
        footerGap: 38,
        outerInset: 14,
        headerFontPx: 18,
        titleFontPx: 36,
        stampFontPx: 17,
      };
    }
  }
}

/**
 * Renders a crisp, tactile matte-paper archival photo sheet in any of the
 * 4 supported frame styles onto an offscreen HTML5 Canvas and exports a PNG data URL.
 */
export async function composePhotoSheet(
  options: StripComposeOptions
): Promise<ComposedStripResult> {
  const frameStyle: FrameStyleId = options.frameStyle ?? 'strip-4';
  const meta = FRAME_STYLES[frameStyle];
  const metrics = getSheetLayoutMetrics(meta);
  const { width: sheetW, height: sheetH, cols, rows, cutCount } = meta;
  const {
    padX,
    headerH,
    gapX,
    gapY,
    cutW,
    cutH,
    footerGap,
    outerInset,
    headerFontPx,
    titleFontPx,
    stampFontPx,
  } = metrics;

  const canvas = document.createElement('canvas');
  canvas.width = sheetW;
  canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for photo sheet composition.');
  }

  // Tactile warm cotton archival paper base
  const paperGrad = ctx.createLinearGradient(0, 0, sheetW, sheetH);
  paperGrad.addColorStop(0, '#fcfbf8');
  paperGrad.addColorStop(0.5, '#f8f7f3');
  paperGrad.addColorStop(1, '#f3f1ec');
  ctx.fillStyle = paperGrad;
  ctx.fillRect(0, 0, sheetW, sheetH);

  // Subtle archival outer frame hairline
  ctx.strokeStyle = 'rgba(29, 29, 27, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(outerInset, outerInset, sheetW - outerInset * 2, sheetH - outerInset * 2);

  // Top Header
  const headerBaselineY = Math.round(headerH * 0.63);
  const headerRuleY = headerH - 20;

  ctx.fillStyle = 'rgba(29, 29, 27, 0.56)';
  ctx.font = `500 ${headerFontPx}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.textAlign = 'left';
  ctx.fillText(`NO. ${String(cutCount).padStart(2, '0')} · KEEPSAKE`, padX, headerBaselineY);

  ctx.textAlign = 'right';
  ctx.fillText(options.subtitle ?? 'TWO DEVICES · ONE FRAME', sheetW - padX, headerBaselineY);

  ctx.strokeStyle = 'rgba(29, 29, 27, 0.12)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, headerRuleY);
  ctx.lineTo(sheetW - padX, headerRuleY);
  ctx.stroke();

  // Render all cuts in grid order
  const cuts = options.cuts.slice(0, cutCount);
  for (let i = 0; i < cutCount; i++) {
    const cut = cuts[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = padX + col * (cutW + gapX);
    const y = headerH + row * (cutH + gapY);

    // Subtle paper mat shadow behind cut
    ctx.fillStyle = '#eceae4';
    ctx.fillRect(x, y, cutW, cutH);

    const youSrc =
      cut?.youDataUrl ||
      renderStudioPortraitPlaceholder({ role: 'you', cutIndex: i });
    const partnerSrc =
      cut?.partnerDataUrl ||
      renderStudioPortraitPlaceholder({ role: 'partner', cutIndex: i });

    const [youImg, partnerImg] = await Promise.all([
      loadImage(youSrc).catch(() => null),
      loadImage(partnerSrc).catch(() => null),
    ]);

    if (cut?.layout === 'overlay') {
      // Dreamlike double-exposure composite of both partners in one frame
      if (partnerImg) {
        drawImageCover(
          ctx,
          partnerImg,
          partnerImg.naturalWidth || partnerImg.width,
          partnerImg.naturalHeight || partnerImg.height,
          x,
          y,
          cutW,
          cutH
        );
      }
      if (youImg) {
        ctx.save();
        ctx.globalAlpha = partnerImg ? 0.54 : 1;
        drawImageCover(
          ctx,
          youImg,
          youImg.naturalWidth || youImg.width,
          youImg.naturalHeight || youImg.height,
          x,
          y,
          cutW,
          cutH
        );
        ctx.restore();
      }
    } else {
      // Crisp 2-up diptych split inside the cut
      const gutter = 6;
      const halfW = (cutW - gutter) / 2;

      if (youImg) {
        drawImageCover(
          ctx,
          youImg,
          youImg.naturalWidth || youImg.width,
          youImg.naturalHeight || youImg.height,
          x,
          y,
          halfW,
          cutH
        );
      }
      if (partnerImg) {
        drawImageCover(
          ctx,
          partnerImg,
          partnerImg.naturalWidth || partnerImg.width,
          partnerImg.naturalHeight || partnerImg.height,
          x + halfW + gutter,
          y,
          halfW,
          cutH
        );
      }

      // Crisp cotton divider between halves
      ctx.fillStyle = '#faf9f5';
      ctx.fillRect(x + halfW, y, gutter, cutH);
    }

    // Crisp hairline border around each cut
    ctx.strokeStyle = 'rgba(29, 29, 27, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, cutW, cutH);

    // Delicate outer-margin film index stamp
    ctx.save();
    ctx.fillStyle = 'rgba(29, 29, 27, 0.36)';
    ctx.font = '500 14px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    const indexX =
      cols === 1 || col === 0
        ? (outerInset + padX) / 2
        : sheetW - (outerInset + padX) / 2;
    ctx.fillText(String(i + 1).padStart(2, '0'), indexX, y + cutH / 2 + 4);
    ctx.restore();
  }

  // Footer Stamp
  const gridBottom = headerH + rows * cutH + Math.max(0, rows - 1) * gapY;
  const footerTop = gridBottom + footerGap;

  ctx.strokeStyle = 'rgba(29, 29, 27, 0.12)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footerTop - 16);
  ctx.lineTo(sheetW - padX, footerTop - 16);
  ctx.stroke();

  ctx.fillStyle = '#1d1d1b';
  ctx.font = `500 ${titleFontPx}px "Cormorant Garamond", Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.fillText(options.title ?? 'YEAR 4 · ALIAH & YOU', sheetW / 2, footerTop + 34);

  const dateText = options.dateStamp ?? formatEditorialDate();
  const stampLine = options.roomStamp
    ? `${dateText} · ${options.roomStamp} · ${meta.stampLabel}`
    : `${dateText} · ${meta.stampLabel}`;

  ctx.fillStyle = 'rgba(29, 29, 27, 0.58)';
  ctx.font = `500 ${stampFontPx}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.fillText(stampLine, sheetW / 2, footerTop + 74);

  // Subtle tactile film grain over the whole matte sheet
  applySubtleFilmGrain(ctx, sheetW, sheetH, 8.5);

  const dataUrl = canvas.toDataURL('image/png');
  const safeDate = dateText.replace(/[^0-9]/g, '');
  const fileName =
    frameStyle === 'strip-4'
      ? `year-4-aliah-photostrip-${safeDate}.png`
      : `year-4-aliah-${frameStyle}-${safeDate}.png`;

  return {
    dataUrl,
    width: sheetW,
    height: sheetH,
    fileName,
    frameStyle,
  };
}

/**
 * Backward-compatible alias for composing the classic 4-cut keepsake strip
 * (or any selected frameStyle).
 */
export async function composeFourCutStrip(
  options: StripComposeOptions
): Promise<ComposedStripResult> {
  return composePhotoSheet({
    ...options,
    frameStyle: options.frameStyle ?? 'strip-4',
  });
}

export function downloadStripPng(dataUrl: string, fileName = 'year-4-aliah-photostrip.png'): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
