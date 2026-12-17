import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, Check, RefreshCw, RotateCcw, Upload, X } from 'lucide-react';
import { audioEngine } from '../../audio/audioEngine';
import { uploadMediaAsset } from '../../services/journalStore';
import type { JournalAttachment } from '../../types/journal';

export interface CameraCaptureModalProps {
  isOpen: boolean;
  leftPageNumber: number | null;
  rightPageNumber: number | null;
  nextZIndex: number;
  onClose: () => void;
  onPlaceAttachment: (attachment: JournalAttachment) => void;
  onAnnounce?: (message: string) => void;
}

type PhotoStyle = 'polaroid' | 'photo';
type SourceTab = 'camera' | 'upload';

function formatDateStamp(): string {
  return new Date()
    .toLocaleDateString('en-US', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
    })
    .toUpperCase();
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function cropSourceToPortraitBlob(
  source: HTMLVideoElement | HTMLImageElement,
  srcWidth: number,
  srcHeight: number,
  mirror: boolean
): Promise<{ blob: Blob; previewUrl: string }> {
  const targetW = 750;
  const targetH = 1000; // 3:4 portrait aspect ratio
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    throw new Error('Unable to create offscreen canvas');
  }

  const targetAspect = targetW / targetH;
  const srcAspect = srcWidth / Math.max(1, srcHeight);
  let sx = 0;
  let sy = 0;
  let sw = srcWidth;
  let sh = srcHeight;

  if (srcAspect > targetAspect) {
    sw = srcHeight * targetAspect;
    sx = (srcWidth - sw) / 2;
  } else {
    sh = srcWidth / targetAspect;
    sy = (srcHeight - sh) / 2;
  }

  ctx.save();
  if (mirror) {
    ctx.translate(targetW, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, targetW, targetH);
  ctx.restore();

  const previewUrl = canvas.toDataURL('image/jpeg', 0.9);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode photo'))),
      'image/jpeg',
      0.9
    );
  });

  return { blob, previewUrl };
}

export function CameraCaptureModal({
  isOpen,
  leftPageNumber,
  rightPageNumber,
  nextZIndex,
  onClose,
  onPlaceAttachment,
  onAnnounce,
}: CameraCaptureModalProps) {
  const canUseCamera =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  const [sourceTab, setSourceTab] = useState<SourceTab>(canUseCamera ? 'camera' : 'upload');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isStartingCamera, setIsStartingCamera] = useState<boolean>(false);

  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [styleKind, setStyleKind] = useState<PhotoStyle>('polaroid');
  const [caption, setCaption] = useState<string>('');
  const [includeDateStamp, setIncludeDateStamp] = useState<boolean>(true);
  const [targetPage, setTargetPage] = useState<number | null>(
    leftPageNumber ?? rightPageNumber ?? null
  );
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (facing: 'user' | 'environment') => {
      if (!canUseCamera) {
        setCameraError('Camera unavailable on this browser. Upload a photo from your device.');
        return;
      }
      stopCamera();
      setIsStartingCamera(true);
      setCameraError(null);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch {
        setCameraError('Camera access unavailable or denied. Use Upload Photo below instead.');
      } finally {
        setIsStartingCamera(false);
      }
    },
    [canUseCamera, stopCamera]
  );

  // Sync default target page when modal opens or active spread changes
  useEffect(() => {
    if (!isOpen) return;
    setTargetPage((prev) => {
      if (prev !== null && (prev === leftPageNumber || prev === rightPageNumber)) {
        return prev;
      }
      return leftPageNumber ?? rightPageNumber ?? null;
    });
  }, [isOpen, leftPageNumber, rightPageNumber]);

  // Manage live camera lifecycle
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return;
    }
    if (sourceTab === 'camera' && !previewUrl) {
      void startCamera(facingMode);
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [facingMode, isOpen, previewUrl, sourceTab, startCamera, stopCamera]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isUploading) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isOpen, isUploading, onClose]);

  const handleClose = () => {
    if (isUploading) return;
    stopCamera();
    setPreviewUrl(null);
    setCapturedBlob(null);
    setUploadError(null);
    onClose();
  };

  const handleSnapLivePhoto = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth < 2 || video.videoHeight < 2) return;

    audioEngine.playMechanicalClick(1.15);
    try {
      const { blob, previewUrl: url } = await cropSourceToPortraitBlob(
        video,
        video.videoWidth,
        video.videoHeight,
        facingMode === 'user'
      );
      setCapturedBlob(blob);
      setPreviewUrl(url);
      setUploadError(null);
      stopCamera();
      onAnnounce?.('Captured portrait snapshot.');
    } catch {
      setUploadError('Could not capture snapshot from camera.');
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Invalid image file'));
        el.src = objectUrl;
      });
      const { blob, previewUrl: url } = await cropSourceToPortraitBlob(
        img,
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
        false
      );
      setCapturedBlob(blob);
      setPreviewUrl(url);
      setUploadError(null);
      audioEngine.playMechanicalClick(1.02);
    } catch {
      setUploadError('Could not read that image file. Try a JPEG, PNG, or WebP photo.');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const handleRetake = () => {
    audioEngine.playMechanicalClick(0.92);
    setCapturedBlob(null);
    setPreviewUrl(null);
    setUploadError(null);
  };

  const handlePlaceOnPage = async () => {
    if (!capturedBlob || targetPage === null || isUploading) return;

    setIsUploading(true);
    setUploadError(null);

    try {
      const id = createId(styleKind);
      const filename = `${id}.jpg`;
      const mediaUrl = await uploadMediaAsset(capturedBlob, 'photos', filename);
      const dateStamp = includeDateStamp ? formatDateStamp() : undefined;
      const jitterX = Math.round((Math.random() * 0.1 - 0.05) * 100) / 100;
      const jitterY = Math.round((Math.random() * 0.08 - 0.04) * 100) / 100;
      const jitterRot = Math.round((Math.random() * 6 - 3) * 10) / 10;

      const attachment: JournalAttachment = {
        id,
        facePageNumber: targetPage,
        kind: styleKind,
        x: Math.max(0.24, Math.min(0.76, 0.5 + jitterX)),
        y: Math.max(0.26, Math.min(0.72, 0.48 + jitterY)),
        width: styleKind === 'polaroid' ? 0.44 : 0.42,
        height: styleKind === 'polaroid' ? 0.52 : 0.45,
        rotation: jitterRot,
        zIndex: nextZIndex,
        mediaUrl,
        caption: caption.trim() || undefined,
        dateStamp,
        developedAt: styleKind === 'polaroid' ? Date.now() : undefined,
        createdAt: new Date().toISOString(),
      };

      audioEngine.playPaperTurn(0.95);
      onPlaceAttachment(attachment);
      onAnnounce?.(
        `Placed ${styleKind === 'polaroid' ? 'Polaroid' : 'photo'} on Page ${targetPage}.`
      );
      setCapturedBlob(null);
      setPreviewUrl(null);
      setCaption('');
      onClose();
    } catch {
      setUploadError('Failed to save photo. Please try again.');
    } finally {
      setIsUploading(false);
    }
  };

  if (!isOpen) return null;

  const hasOpenPages = leftPageNumber !== null || rightPageNumber !== null;

  return (
    <div
      className="journal-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        className="journal-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="journal-camera-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="journal-modal__head">
          <div>
            <p className="journal-modal__kicker">MEMORY STUDIO</p>
            <h3 id="journal-camera-modal-title" className="editorial-title journal-modal__title">
              Add Photo or Polaroid
            </h3>
          </div>
          <button
            type="button"
            className="journal-modal__close"
            onClick={handleClose}
            disabled={isUploading}
            aria-label="Close photo studio"
          >
            <X size={16} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>

        {!previewUrl ? (
          <>
            <div className="journal-modal__tabs" role="tablist" aria-label="Photo source">
              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'camera'}
                className={`journal-modal__tab ${sourceTab === 'camera' ? 'is-active' : ''}`}
                onClick={() => setSourceTab('camera')}
              >
                <Camera size={14} aria-hidden="true" />
                Live Camera
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'upload'}
                className={`journal-modal__tab ${sourceTab === 'upload' ? 'is-active' : ''}`}
                onClick={() => setSourceTab('upload')}
              >
                <Upload size={14} aria-hidden="true" />
                Camera Roll / File
              </button>
            </div>

            {sourceTab === 'camera' ? (
              <div className="journal-camera-box">
                <div className="journal-camera-viewfinder">
                  <video
                    ref={videoRef}
                    className={`journal-camera-video ${facingMode === 'user' ? 'is-mirrored' : ''}`}
                    autoPlay
                    playsInline
                    muted
                  />
                  {isStartingCamera && (
                    <div className="journal-camera-overlay">Starting camera…</div>
                  )}
                  {cameraError && (
                    <div className="journal-camera-overlay journal-camera-overlay--error">
                      <p>{cameraError}</p>
                      <button
                        type="button"
                        className="journal-btn journal-btn--ghost"
                        onClick={() => setSourceTab('upload')}
                      >
                        Upload Photo Instead
                      </button>
                    </div>
                  )}
                </div>

                <div className="journal-camera-actions">
                  <button
                    type="button"
                    className="journal-btn journal-btn--ghost"
                    onClick={() =>
                      setFacingMode((m) => (m === 'user' ? 'environment' : 'user'))
                    }
                    disabled={isStartingCamera}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    {facingMode === 'user' ? 'Front' : 'Rear'}
                  </button>

                  <button
                    type="button"
                    className="journal-btn"
                    onClick={() => void handleSnapLivePhoto()}
                    disabled={isStartingCamera || Boolean(cameraError)}
                  >
                    <Camera size={15} aria-hidden="true" />
                    Snap Photo
                  </button>
                </div>
              </div>
            ) : (
              <div className="journal-upload-dropzone">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => void handleFileChange(e)}
                />
                <Upload size={22} strokeWidth={1.5} aria-hidden="true" />
                <p className="journal-upload-dropzone__text">
                  Choose a portrait or snapshot from your phone or computer.
                </p>
                <button
                  type="button"
                  className="journal-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Select Image
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="journal-photo-review">
            <div className="journal-photo-preview-col">
              <div
                className={`journal-photo-card ${
                  styleKind === 'polaroid' ? 'is-polaroid' : 'is-print'
                }`}
              >
                <div className="journal-photo-card__img-wrap">
                  <img src={previewUrl} alt="Captured memory preview" />
                </div>
                {styleKind === 'polaroid' && (
                  <div className="journal-photo-card__chin">
                    <span className="journal-photo-card__caption">
                      {caption.trim() || 'Write a short note…'}
                    </span>
                    {includeDateStamp && (
                      <span className="journal-photo-card__date">{formatDateStamp()}</span>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="journal-btn journal-btn--text"
                onClick={handleRetake}
                disabled={isUploading}
              >
                <RotateCcw size={13} aria-hidden="true" />
                Retake / Choose Another
              </button>
            </div>

            <div className="journal-photo-options">
              <div className="journal-field">
                <span className="journal-field__label">Print Style</span>
                <div className="journal-segmented">
                  <button
                    type="button"
                    aria-pressed={styleKind === 'polaroid'}
                    onClick={() => setStyleKind('polaroid')}
                  >
                    Polaroid (3:4)
                  </button>
                  <button
                    type="button"
                    aria-pressed={styleKind === 'photo'}
                    onClick={() => setStyleKind('photo')}
                  >
                    Photo Paper (3:4)
                  </button>
                </div>
              </div>

              <div className="journal-field">
                <label htmlFor="journal-photo-caption" className="journal-field__label">
                  Caption
                </label>
                <input
                  id="journal-photo-caption"
                  type="text"
                  maxLength={48}
                  className="journal-field__input"
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Afternoon walk together…"
                />
              </div>

              {styleKind === 'polaroid' && (
                <label className="journal-checkbox-row">
                  <input
                    type="checkbox"
                    checked={includeDateStamp}
                    onChange={(e) => setIncludeDateStamp(e.target.checked)}
                  />
                  <span>Include date stamp ({formatDateStamp()})</span>
                </label>
              )}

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
                    Open the journal to any spread before placing this photo.
                  </p>
                )}
              </div>

              {uploadError && (
                <p className="journal-modal__error" role="alert">
                  {uploadError}
                </p>
              )}

              <div className="journal-modal__footer">
                <button
                  type="button"
                  className="journal-btn journal-btn--ghost"
                  onClick={handleClose}
                  disabled={isUploading}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="journal-btn"
                  onClick={() => void handlePlaceOnPage()}
                  disabled={isUploading || targetPage === null}
                >
                  <Check size={15} aria-hidden="true" />
                  {isUploading ? 'Developing…' : 'Place on Page'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
