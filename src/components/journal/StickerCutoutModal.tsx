import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Check, RotateCcw, Scissors, Sparkles, Upload, X } from 'lucide-react';
import { audioEngine } from '../../audio/audioEngine';
import { saveCustomSticker, uploadMediaAsset } from '../../services/journalStore';
import type { JournalAttachment, JournalCustomSticker } from '../../types/journal';

export interface StickerCutoutModalProps {
  isOpen: boolean;
  leftPageNumber: number | null;
  rightPageNumber: number | null;
  nextZIndex: number;
  onClose: () => void;
  onStickerCreated: (sticker: JournalCustomSticker) => void;
  onPlaceAttachment: (attachment: JournalAttachment) => void;
  onAnnounce?: (message: string) => void;
}

const HOLD_DURATION_MS = 420;

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function downscaleToBlob(file: File, maxDim = 960): Promise<{ blob: Blob; url: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid image'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDim / Math.max(1, srcW, srcH));
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');

    ctx.drawImage(img, 0, 0, w, h);
    const url = canvas.toDataURL('image/png');
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encode failed'))), 'image/png');
    });
    return { blob, url };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function trimCutoutBlob(rawBlob: Blob): Promise<{
  canvas: HTMLCanvasElement;
  aspectRatio: number;
}> {
  const objectUrl = URL.createObjectURL(rawBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Cutout load failed'));
      el.src = objectUrl;
    });

    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = w;
    probeCanvas.height = h;
    const pCtx = probeCanvas.getContext('2d');
    if (!pCtx) throw new Error('Canvas unavailable');
    pCtx.drawImage(img, 0, 0);

    const { data } = pCtx.getImageData(0, 0, w, h);
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 14) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX <= minX || maxY <= minY) {
      return { canvas: probeCanvas, aspectRatio: w / Math.max(1, h) };
    }

    const pad = Math.max(8, Math.round(Math.max(maxX - minX, maxY - minY) * 0.04));
    const sx = Math.max(0, minX - pad);
    const sy = Math.max(0, minY - pad);
    const sw = Math.min(w - sx, maxX - minX + 1 + pad * 2);
    const sh = Math.min(h - sy, maxY - minY + 1 + pad * 2);

    const out = document.createElement('canvas');
    out.width = sw;
    out.height = sh;
    const oCtx = out.getContext('2d');
    if (!oCtx) throw new Error('Canvas unavailable');
    oCtx.drawImage(probeCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

    return { canvas: out, aspectRatio: sw / Math.max(1, sh) };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function renderStickerCanvas(
  sourceCanvas: HTMLCanvasElement,
  withBorder: boolean
): HTMLCanvasElement {
  if (!withBorder) {
    return sourceCanvas;
  }

  const borderPx = Math.max(10, Math.round(Math.max(sourceCanvas.width, sourceCanvas.height) * 0.032));
  const outW = sourceCanvas.width + borderPx * 2;
  const outH = sourceCanvas.height + borderPx * 2;

  // Build solid die-cut white silhouette by sweeping around radial angles
  const silhouette = document.createElement('canvas');
  silhouette.width = outW;
  silhouette.height = outH;
  const sCtx = silhouette.getContext('2d');

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');

  if (!sCtx || !ctx) return sourceCanvas;

  const steps = 24;
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const dx = Math.cos(angle) * borderPx;
    const dy = Math.sin(angle) * borderPx;
    sCtx.drawImage(sourceCanvas, borderPx + dx, borderPx + dy);
  }
  sCtx.globalCompositeOperation = 'source-in';
  sCtx.fillStyle = '#faf9f5';
  sCtx.fillRect(0, 0, outW, outH);

  ctx.drawImage(silhouette, 0, 0);
  ctx.drawImage(sourceCanvas, borderPx, borderPx);
  return out;
}

async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<{ blob: Blob; url: string }> {
  const url = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Failed to encode sticker'))), 'image/png');
  });
  return { blob, url };
}

export function StickerCutoutModal({
  isOpen,
  leftPageNumber,
  rightPageNumber,
  nextZIndex,
  onClose,
  onStickerCreated,
  onPlaceAttachment,
  onAnnounce,
}: StickerCutoutModalProps) {
  const [sourceBlob, setSourceBlob] = useState<Blob | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);

  const [isHolding, setIsHolding] = useState<boolean>(false);
  const [holdProgress, setHoldProgress] = useState<number>(0);
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  const [trimmedCanvas, setTrimmedCanvas] = useState<HTMLCanvasElement | null>(null);
  const [cutoutAspect, setCutoutAspect] = useState<number>(1);
  const [cutoutPreviewUrl, setCutoutPreviewUrl] = useState<string | null>(null);
  const [hasBorder, setHasBorder] = useState<boolean>(true);
  const [stickerLabel, setStickerLabel] = useState<string>('Keepsake Sticker');
  const [targetPage, setTargetPage] = useState<number | null>(
    leftPageNumber ?? rightPageNumber ?? null
  );
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const holdRafRef = useRef<number | null>(null);
  const holdStartRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (holdRafRef.current !== null) {
        window.cancelAnimationFrame(holdRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setTargetPage((prev) => {
      if (prev !== null && (prev === leftPageNumber || prev === rightPageNumber)) {
        return prev;
      }
      return leftPageNumber ?? rightPageNumber ?? null;
    });
  }, [isOpen, leftPageNumber, rightPageNumber]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isExtracting && !isSaving) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isExtracting, isOpen, isSaving, onClose]);

  // Update preview URL whenever border toggle or trimmed canvas changes
  useEffect(() => {
    if (!trimmedCanvas) {
      setCutoutPreviewUrl(null);
      return;
    }
    const rendered = renderStickerCanvas(trimmedCanvas, hasBorder);
    setCutoutPreviewUrl(rendered.toDataURL('image/png'));
  }, [hasBorder, trimmedCanvas]);

  const cancelHold = useCallback(() => {
    if (holdRafRef.current !== null) {
      window.cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = null;
    }
    setIsHolding(false);
    setHoldProgress(0);
  }, []);

  const runCutoutExtraction = useCallback(async () => {
    if (!sourceBlob || isExtracting) return;
    cancelHold();
    setIsExtracting(true);
    setExtractError(null);
    audioEngine.playMechanicalClick(1.12);
    onAnnounce?.('Extracting sticker cutout.');

    try {
      const { removeBackground } = await import('@imgly/background-removal');
      const rawCutout = await removeBackground(sourceBlob);
      const { canvas, aspectRatio } = await trimCutoutBlob(rawCutout);
      if (!mountedRef.current) return;

      setTrimmedCanvas(canvas);
      setCutoutAspect(aspectRatio);
      audioEngine.playPaperTurn(0.85);
      onAnnounce?.('Sticker cutout ready.');
    } catch {
      if (!mountedRef.current) return;
      setExtractError(
        'Could not lift subject automatically. Try a clearer foreground photo or retry.'
      );
    } finally {
      if (mountedRef.current) {
        setIsExtracting(false);
      }
    }
  }, [cancelHold, isExtracting, onAnnounce, sourceBlob]);

  const handlePressHoldStart = () => {
    if (!sourceBlob || isExtracting || cutoutPreviewUrl) return;
    cancelHold();
    setIsHolding(true);
    holdStartRef.current = performance.now();

    const step = (now: number) => {
      const ratio = Math.min(1, (now - holdStartRef.current) / HOLD_DURATION_MS);
      setHoldProgress(ratio);
      if (ratio >= 1) {
        holdRafRef.current = null;
        setIsHolding(false);
        void runCutoutExtraction();
        return;
      }
      holdRafRef.current = window.requestAnimationFrame(step);
    };

    holdRafRef.current = window.requestAnimationFrame(step);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const { blob, url } = await downscaleToBlob(file);
      setSourceBlob(blob);
      setSourceUrl(url);
      setTrimmedCanvas(null);
      setCutoutPreviewUrl(null);
      setExtractError(null);
      const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 28);
      if (baseName) setStickerLabel(baseName);
      audioEngine.playMechanicalClick(1.0);
    } catch {
      setExtractError('Could not read that image file.');
    }
  };

  const handleReset = () => {
    cancelHold();
    setSourceBlob(null);
    setSourceUrl(null);
    setTrimmedCanvas(null);
    setCutoutPreviewUrl(null);
    setExtractError(null);
  };

  const handleSaveAndPlace = async () => {
    if (!trimmedCanvas || targetPage === null || isSaving) return;

    setIsSaving(true);
    setExtractError(null);

    try {
      const id = createId('sticker');
      const { blob } = await canvasToPngBlob(trimmedCanvas);
      const imageUrl = await uploadMediaAsset(blob, 'stickers', `${id}.png`);
      const nowIso = new Date().toISOString();

      const sticker: JournalCustomSticker = {
        id,
        label: stickerLabel.trim() || 'Sticker',
        imageUrl,
        hasBorder,
        createdAt: nowIso,
      };

      await saveCustomSticker(sticker);
      onStickerCreated(sticker);

      // Compute normalized attachment dimensions on a 4:5 (0.8) page
      const baseW = 0.28;
      const pageAspect = 0.8;
      const rawH = (baseW * pageAspect) / Math.max(0.25, Math.min(3.5, cutoutAspect));
      const clampedH = Math.max(0.14, Math.min(0.48, rawH));

      const attachment: JournalAttachment = {
        id: createId('att'),
        facePageNumber: targetPage,
        kind: 'sticker',
        x: 0.5,
        y: 0.5,
        width: baseW,
        height: clampedH,
        rotation: Math.round((Math.random() * 8 - 4) * 10) / 10,
        zIndex: nextZIndex,
        mediaUrl: imageUrl,
        hasStickerBorder: hasBorder,
        createdAt: nowIso,
      };

      audioEngine.playPaperTurn(0.95);
      onPlaceAttachment(attachment);
      onAnnounce?.(`Saved and placed sticker on Page ${targetPage}.`);
      handleReset();
      onClose();
    } catch {
      setExtractError('Failed to save sticker. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const hasOpenPages = leftPageNumber !== null || rightPageNumber !== null;
  const ringCircumference = 2 * Math.PI * 22;
  const ringOffset = ringCircumference * (1 - holdProgress);

  return (
    <div
      className="journal-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isExtracting && !isSaving) {
          onClose();
        }
      }}
    >
      <div
        className="journal-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="journal-sticker-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="journal-modal__head">
          <div>
            <p className="journal-modal__kicker">DIE-CUT STUDIO</p>
            <h3 id="journal-sticker-modal-title" className="editorial-title journal-modal__title">
              Lift Sticker Cutout
            </h3>
          </div>
          <button
            type="button"
            className="journal-modal__close"
            onClick={onClose}
            disabled={isExtracting || isSaving}
            aria-label="Close sticker studio"
          >
            <X size={16} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={(e) => void handleFileChange(e)}
        />

        {!sourceUrl ? (
          <div className="journal-upload-dropzone">
            <Scissors size={22} strokeWidth={1.5} aria-hidden="true" />
            <p className="journal-upload-dropzone__text">
              Upload a photo, then press and hold (420ms) on the subject to lift it into a sticker.
            </p>
            <button
              type="button"
              className="journal-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={15} aria-hidden="true" />
              Choose Photo
            </button>
          </div>
        ) : !cutoutPreviewUrl ? (
          <div className="journal-sticker-extract">
            <div
              className={`journal-sticker-hold-surface ${isHolding ? 'is-holding' : ''} ${
                isExtracting ? 'is-extracting' : ''
              }`}
              onPointerDown={handlePressHoldStart}
              onPointerUp={cancelHold}
              onPointerLeave={cancelHold}
              onPointerCancel={cancelHold}
              role="button"
              tabIndex={0}
              aria-label="Press and hold for 420 milliseconds to lift subject as a sticker cutout"
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  void runCutoutExtraction();
                }
              }}
            >
              <img src={sourceUrl} alt="Sticker source photo" draggable={false} />
              <div className="journal-sticker-shimmer" aria-hidden="true" />

              {isHolding && (
                <div className="journal-sticker-hold-ring" aria-hidden="true">
                  <svg width="56" height="56" viewBox="0 0 56 56">
                    <circle
                      cx="28"
                      cy="28"
                      r="22"
                      fill="rgba(255,255,255,0.22)"
                      stroke="rgba(255,255,255,0.35)"
                      strokeWidth="3"
                    />
                    <circle
                      cx="28"
                      cy="28"
                      r="22"
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                      transform="rotate(-90 28 28)"
                    />
                  </svg>
                </div>
              )}

              {isExtracting && (
                <div className="journal-sticker-loading">
                  <Sparkles size={18} aria-hidden="true" />
                  <span>Lifting subject from background…</span>
                </div>
              )}
            </div>

            <p className="journal-field__hint">
              Press &amp; hold anywhere on the photo (420ms) — or click below.
            </p>

            {extractError && (
              <p className="journal-modal__error" role="alert">
                {extractError}
              </p>
            )}

            <div className="journal-modal__footer">
              <button
                type="button"
                className="journal-btn journal-btn--text"
                onClick={handleReset}
                disabled={isExtracting}
              >
                <RotateCcw size={13} aria-hidden="true" />
                Change Photo
              </button>
              <button
                type="button"
                className="journal-btn"
                onClick={() => void runCutoutExtraction()}
                disabled={isExtracting}
              >
                <Scissors size={14} aria-hidden="true" />
                {isExtracting ? 'Cutting Out…' : 'Create Sticker Cutout'}
              </button>
            </div>
          </div>
        ) : (
          <div className="journal-photo-review">
            <div className="journal-photo-preview-col">
              <div className="journal-sticker-checkerboard">
                <img
                  src={cutoutPreviewUrl}
                  alt="Extracted sticker cutout preview"
                  className="journal-sticker-cutout-img"
                />
              </div>
              <button
                type="button"
                className="journal-btn journal-btn--text"
                onClick={handleReset}
                disabled={isSaving}
              >
                <RotateCcw size={13} aria-hidden="true" />
                Start Over
              </button>
            </div>

            <div className="journal-photo-options">
              <div className="journal-field">
                <label htmlFor="journal-sticker-label" className="journal-field__label">
                  Sticker Name
                </label>
                <input
                  id="journal-sticker-label"
                  type="text"
                  maxLength={32}
                  className="journal-field__input"
                  value={stickerLabel}
                  onChange={(e) => setStickerLabel(e.target.value)}
                />
              </div>

              <label className="journal-checkbox-row">
                <input
                  type="checkbox"
                  checked={hasBorder}
                  onChange={(e) => setHasBorder(e.target.checked)}
                />
                <span>White die-cut sticker border</span>
              </label>

              <div className="journal-field">
                <span className="journal-field__label">Target Page</span>
                {hasOpenPages ? (
                  <div className="journal-segmented">
                    <button
                      type="button"
                      disabled={leftPageNumber === null}
                      aria-pressed={targetPage !== null && targetPage === leftPageNumber}
                      onClick={() => setTargetPage(leftPageNumber)}
                    >
                      {leftPageNumber !== null ? `Left · Page ${leftPageNumber}` : 'Left (Closed)'}
                    </button>
                    <button
                      type="button"
                      disabled={rightPageNumber === null}
                      aria-pressed={targetPage !== null && targetPage === rightPageNumber}
                      onClick={() => setTargetPage(rightPageNumber)}
                    >
                      {rightPageNumber !== null
                        ? `Right · Page ${rightPageNumber}`
                        : 'Right (Closed)'}
                    </button>
                  </div>
                ) : (
                  <p className="journal-field__hint">
                    Open the journal to any spread before placing this sticker.
                  </p>
                )}
              </div>

              {extractError && (
                <p className="journal-modal__error" role="alert">
                  {extractError}
                </p>
              )}

              <div className="journal-modal__footer">
                <button
                  type="button"
                  className="journal-btn journal-btn--ghost"
                  onClick={onClose}
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="journal-btn"
                  onClick={() => void handleSaveAndPlace()}
                  disabled={isSaving || targetPage === null}
                >
                  <Check size={15} aria-hidden="true" />
                  {isSaving ? 'Saving…' : 'Save & Place Sticker'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
