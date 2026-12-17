export type FramingLayout = 'split' | 'overlay';

export interface CapturedCut {
  index: number;
  youDataUrl: string;
  partnerDataUrl: string;
  layout: FramingLayout;
  timestamp: number;
}

export interface StripComposeOptions {
  cuts: CapturedCut[];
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
  ctx.fillText(`0${options.cutIndex + 1}`, width - 34, height - 32);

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

/**
 * Renders a crisp, tactile matte-paper 4-Cut Keepsake Photo Strip onto an
 * offscreen HTML5 Canvas and exports a ready-to-download PNG data URL.
 */
export async function composeFourCutStrip(
  options: StripComposeOptions
): Promise<ComposedStripResult> {
  const stripW = 720;
  const stripH = 2060;
  const padX = 48;
  const headerH = 98;
  const cutW = stripW - padX * 2;
  const cutH = 408;
  const cutGap = 24;

  const canvas = document.createElement('canvas');
  canvas.width = stripW;
  canvas.height = stripH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for 4-cut strip composition.');
  }

  // Tactile warm cotton archival paper base
  const paperGrad = ctx.createLinearGradient(0, 0, stripW, stripH);
  paperGrad.addColorStop(0, '#fcfbf8');
  paperGrad.addColorStop(0.5, '#f8f7f3');
  paperGrad.addColorStop(1, '#f3f1ec');
  ctx.fillStyle = paperGrad;
  ctx.fillRect(0, 0, stripW, stripH);

  // Subtle archival outer frame hairline
  ctx.strokeStyle = 'rgba(29, 29, 27, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, stripW - 28, stripH - 28);

  // Top Header
  ctx.fillStyle = 'rgba(29, 29, 27, 0.56)';
  ctx.font = '500 18px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('NO. 04 · KEEPSAKE', padX, 62);

  ctx.textAlign = 'right';
  ctx.fillText(options.subtitle ?? 'TWO DEVICES · ONE FRAME', stripW - padX, 62);

  ctx.strokeStyle = 'rgba(29, 29, 27, 0.12)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, 78);
  ctx.lineTo(stripW - padX, 78);
  ctx.stroke();

  // Render 4 cuts
  const cuts = options.cuts.slice(0, 4);
  for (let i = 0; i < 4; i++) {
    const cut = cuts[i];
    const y = headerH + i * (cutH + cutGap);

    // Subtle paper mat shadow behind cut
    ctx.fillStyle = '#eceae4';
    ctx.fillRect(padX, y, cutW, cutH);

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
          padX,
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
          padX,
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
          padX,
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
          padX + halfW + gutter,
          y,
          halfW,
          cutH
        );
      }

      // Crisp cotton divider between halves
      ctx.fillStyle = '#faf9f5';
      ctx.fillRect(padX + halfW, y, gutter, cutH);
    }

    // Crisp hairline border around each cut
    ctx.strokeStyle = 'rgba(29, 29, 27, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(padX, y, cutW, cutH);

    // Delicate side film index number
    ctx.save();
    ctx.fillStyle = 'rgba(29, 29, 27, 0.34)';
    ctx.font = '500 14px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`0${i + 1}`, padX / 2 + 4, y + cutH / 2 + 4);
    ctx.restore();
  }

  // Footer Stamp
  const footerTop = headerH + 4 * cutH + 3 * cutGap + 38;

  ctx.strokeStyle = 'rgba(29, 29, 27, 0.12)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footerTop - 16);
  ctx.lineTo(stripW - padX, footerTop - 16);
  ctx.stroke();

  ctx.fillStyle = '#1d1d1b';
  ctx.font = '500 36px "Cormorant Garamond", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(options.title ?? 'YEAR 4 · ALIAH & YOU', stripW / 2, footerTop + 34);

  const dateText = options.dateStamp ?? formatEditorialDate();
  const stampLine = options.roomStamp
    ? `${dateText} · ${options.roomStamp}`
    : `${dateText} · 4-CUT ARCHIVAL STRIP`;

  ctx.fillStyle = 'rgba(29, 29, 27, 0.58)';
  ctx.font = '500 17px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(stampLine, stripW / 2, footerTop + 76);

  // Subtle tactile film grain over the whole matte strip
  applySubtleFilmGrain(ctx, stripW, stripH, 8.5);

  const dataUrl = canvas.toDataURL('image/png');
  const safeDate = dateText.replace(/[^0-9]/g, '');
  return {
    dataUrl,
    width: stripW,
    height: stripH,
    fileName: `year-4-aliah-photostrip-${safeDate}.png`,
  };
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
