import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  FlipHorizontal2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Users,
} from 'lucide-react';
import { audioEngine } from '../audio/audioEngine';
import { FrameStripPreview } from '../components/booth/FrameStripPreview';
import { BoothTotem3D } from '../components/three/BoothTotem3D';
import type { BoothMode, PhotoboothPageProps } from '../types/journal';
import {
  BoothSignalingController,
  buildRoomInviteUrl,
  generateRoomCode,
  loadAsyncDeck,
  normalizeRoomCode,
  saveAsyncDeck,
  type BoothSessionKind,
  type BoothSignalMessage,
  type BoothSignalingSnapshot,
  type CountdownSeconds,
} from '../utils/boothSignaling';
import {
  FRAME_STYLE_LIST,
  FRAME_STYLES,
  PAPER_TONE_LIST,
  PAPER_TONES,
  captureFrameFromVideo,
  composePhotoSheet,
  downloadStripPng,
  renderStudioPortraitPlaceholder,
  type CapturedCut,
  type ComposedStripResult,
  type FrameStyleId,
  type PaperToneId,
} from '../utils/stripCompositor';
import './PhotoboothPage.css';

type BoothStep = 'connect' | 'viewfinder' | 'strip';

interface StoredBoothSession {
  roomCode: string;
  role: 'host' | 'guest';
  mode: BoothMode;
}

const TIMER_OPTIONS: readonly CountdownSeconds[] = [3, 5, 10];
const ACTIVE_ROOM_STORAGE_KEY = 'year4:booth-active-room';

function isValidFrameStyle(value: unknown): value is FrameStyleId {
  return value === 'strip-4' || value === 'landscape-4' || value === 'grid-6' || value === 'grid-8';
}

function isValidTimerSeconds(value: unknown): value is CountdownSeconds {
  return value === 3 || value === 5 || value === 10;
}

function isValidPaperTone(value: unknown): value is PaperToneId {
  return value === 'ivory' || value === 'oat' || value === 'obsidian';
}

function saveActiveRoomSession(session: StoredBoothSession): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(ACTIVE_ROOM_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors cleanly
  }
}

function loadActiveRoomSession(): StoredBoothSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_ROOM_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredBoothSession>;
    const code = normalizeRoomCode(parsed.roomCode);
    if (
      code.length >= 4 &&
      (parsed.role === 'host' || parsed.role === 'guest') &&
      (parsed.mode === 'realtime' || parsed.mode === 'async')
    ) {
      return { roomCode: code, role: parsed.role, mode: parsed.mode };
    }
    return null;
  } catch {
    return null;
  }
}

function clearActiveRoomSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(ACTIVE_ROOM_STORAGE_KEY);
  } catch {
    // Ignore storage errors cleanly
  }
}

function isLikelyInAppWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Instagram|FBAN|FBAV|FB_IAB|Line|TikTok|MicroMessenger|Snapchat|wv\)/i.test(ua);
}

function getCameraErrorHint(err: unknown): string {
  const inApp = isLikelyInAppWebView();
  if (inApp) {
    return 'Camera blocked inside an in-app browser. Open this link in Safari or Chrome for live video — Studio placeholders remain active.';
  }
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission declined. Allow camera access in browser settings for live video, or continue with Studio placeholders.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera detected on this device — Studio placeholders are active so you can still test the full photobooth.';
  }
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'Live camera requires HTTPS (or localhost). Studio placeholders are active for previewing.';
  }
  return 'Camera is currently unavailable. Try Safari or Chrome, or continue with Studio placeholders.';
}

function computeCaptureSize(lensAspect: number, maxWidth = 640): { w: number; h: number } {
  const safeAspect = Math.max(0.55, Math.min(1.85, lensAspect));
  const w = maxWidth;
  const h = Math.round(w / safeAspect);
  return { w, h };
}

const PRINT_DURATION_MS = 3000;

function computePrinterTranslateY(elapsedMs: number, durationMs: number): number {
  const leadMs = 180;
  const releaseMs = 140;
  if (elapsedMs <= leadMs) return -104;
  if (elapsedMs >= durationMs) return 0;

  const feedEnd = durationMs - releaseMs;
  if (elapsedMs < feedEnd) {
    const feedMs = Math.max(1, feedEnd - leadMs);
    const raw = Math.min(1, Math.max(0, (elapsedMs - leadMs) / feedMs));
    // Tactile 8-step stepper-motor cadence feeding matte stock through rubber rollers
    const stepped = Math.min(
      1,
      Math.max(0, raw - Math.sin(raw * Math.PI * 16) * 0.014 * (1 - raw * 0.35))
    );
    return -104 + stepped * 102.5;
  }

  const releaseProgress = Math.min(1, (elapsedMs - feedEnd) / releaseMs);
  return -1.5 * (1 - releaseProgress);
}

const INITIAL_SIGNALING: BoothSignalingSnapshot = {
  status: 'idle',
  roomCode: '',
  role: null,
  mode: 'realtime',
  partnerConnected: false,
  statusMessage: 'Ready to connect',
  errorMessage: null,
};

export function PhotoboothPage({ initialRoomCode, onAnnounce }: PhotoboothPageProps) {
  const prefilledCode = useMemo(() => normalizeRoomCode(initialRoomCode), [initialRoomCode]);
  const [restorableSession, setRestorableSession] = useState<StoredBoothSession | null>(() =>
    prefilledCode ? null : loadActiveRoomSession()
  );

  const [step, setStep] = useState<BoothStep>('connect');
  const [boothMode, setBoothMode] = useState<BoothMode>(() =>
    !prefilledCode && restorableSession ? restorableSession.mode : 'realtime'
  );
  const [sessionKind, setSessionKind] = useState<BoothSessionKind>('realtime');
  const [roomInput, setRoomInput] = useState<string>(() =>
    prefilledCode || restorableSession?.roomCode || ''
  );
  const [frameStyle, setFrameStyle] = useState<FrameStyleId>('strip-4');
  const [paperTone, setPaperTone] = useState<PaperToneId>('ivory');
  const [timerSeconds, setTimerSeconds] = useState<CountdownSeconds>(3);
  const [printCaption, setPrintCaption] = useState<string>('');
  const [isMirrored, setIsMirrored] = useState<boolean>(true);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [confirmingLeave, setConfirmingLeave] = useState<boolean>(false);

  const [signaling, setSignaling] = useState<BoothSignalingSnapshot>(INITIAL_SIGNALING);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteHasFrame, setRemoteHasFrame] = useState<boolean>(false);
  const [cameraHint, setCameraHint] = useState<string | null>(null);
  const [isRequestingCamera, setIsRequestingCamera] = useState<boolean>(false);

  // Async Turn-Based stored frames from Part A
  const [asyncPartnerFrames, setAsyncPartnerFrames] = useState<string[]>([]);
  const [asyncSavedForPartner, setAsyncSavedForPartner] = useState<boolean>(false);

  // Live capture state
  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [countdownNum, setCountdownNum] = useState<number | null>(null);
  const [currentCutIndex, setCurrentCutIndex] = useState<number>(0);
  const [capturedCount, setCapturedCount] = useState<number>(0);
  const [liveLocalThumbs, setLiveLocalThumbs] = useState<string[]>([]);
  const [shutterFlash, setShutterFlash] = useState<boolean>(false);
  const [isComposing, setIsComposing] = useState<boolean>(false);

  // Final composed sheet + raw cuts for live paper-tone/caption re-rendering
  const [lastCapturedCuts, setLastCapturedCuts] = useState<CapturedCut[] | null>(null);
  const [lastComposeMeta, setLastComposeMeta] = useState<{
    frameStyle: FrameStyleId;
    subtitle: string;
    roomStamp: string;
  } | null>(null);
  const [composedStrip, setComposedStrip] = useState<ComposedStripResult | null>(null);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [printRunId, setPrintRunId] = useState<number>(0);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const decodeBusyRef = useRef<boolean>(false);
  const pendingBlobRef = useRef<Blob | null>(null);
  const stripPresentationRef = useRef<HTMLDivElement | null>(null);
  const printTimerRef = useRef<number | null>(null);
  const printRafRef = useRef<number | null>(null);
  const controllerRef = useRef<BoothSignalingController | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const captureTimersRef = useRef<number[]>([]);
  const remoteCutsRef = useRef<Map<string, string>>(new Map());
  const pendingWaitersRef = useRef<Map<string, (dataUrl: string) => void>>(new Map());

  // Always-fresh refs for WebRTC callbacks and async loops (never stale closures)
  const isCapturingRef = useRef(false);
  const isComposingRef = useRef(false);
  const cutBurstPauseUntilRef = useRef(0);
  const frameStyleRef = useRef(frameStyle);
  frameStyleRef.current = frameStyle;
  const paperToneRef = useRef(paperTone);
  paperToneRef.current = paperTone;
  const timerSecondsRef = useRef(timerSeconds);
  timerSecondsRef.current = timerSeconds;
  const isMirroredRef = useRef(isMirrored);
  isMirroredRef.current = isMirrored;
  const sessionKindRef = useRef(sessionKind);
  sessionKindRef.current = sessionKind;
  const signalingRef = useRef(signaling);
  signalingRef.current = signaling;
  const asyncPartnerFramesRef = useRef(asyncPartnerFrames);
  asyncPartnerFramesRef.current = asyncPartnerFrames;
  const remoteHasFrameRef = useRef(remoteHasFrame);
  remoteHasFrameRef.current = remoteHasFrame;
  const printCaptionRef = useRef(printCaption);
  printCaptionRef.current = printCaption;

  const activeMeta = FRAME_STYLES[frameStyle];
  const lensAspect = activeMeta.lensAspect;
  const studioPreviewSize = useMemo(() => computeCaptureSize(lensAspect, 640), [lensAspect]);

  const studioLeftPreview = useMemo(
    () =>
      step === 'viewfinder'
        ? renderStudioPortraitPlaceholder({
            slot: 'left',
            cutIndex: currentCutIndex,
            width: studioPreviewSize.w,
            height: studioPreviewSize.h,
            label: 'CAM 01 · STUDIO',
          })
        : '',
    [currentCutIndex, step, studioPreviewSize.h, studioPreviewSize.w]
  );
  const studioRightPreview = useMemo(
    () =>
      step === 'viewfinder'
        ? renderStudioPortraitPlaceholder({
            slot: 'right',
            cutIndex: currentCutIndex,
            width: studioPreviewSize.w,
            height: studioPreviewSize.h,
            label: 'CAM 02 · STUDIO',
          })
        : '',
    [currentCutIndex, step, studioPreviewSize.h, studioPreviewSize.w]
  );

  const clearCaptureTimers = useCallback(() => {
    captureTimersRef.current.forEach((id) => window.clearTimeout(id));
    captureTimersRef.current = [];
  }, []);

  const clearPrintTimer = useCallback(() => {
    if (printRafRef.current !== null) {
      window.cancelAnimationFrame(printRafRef.current);
      printRafRef.current = null;
    }
    if (printTimerRef.current !== null) {
      window.clearTimeout(printTimerRef.current);
      printTimerRef.current = null;
    }
    audioEngine.stopPhotoPrinterSfx();
  }, []);

  const stopLocalCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    setLocalStream(null);
  }, []);

  const requestCamera = useCallback(async (): Promise<MediaStream | null> => {
    if (localStreamRef.current) {
      return localStreamRef.current;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraHint(getCameraErrorHint(new Error('NoMediaDevices')));
      return null;
    }

    setIsRequestingCamera(true);
    setCameraHint(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 960 },
          height: { ideal: 720 },
          frameRate: { ideal: 24, max: 30 },
        },
        audio: false,
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsRequestingCamera(false);
      return stream;
    } catch (err) {
      setCameraHint(getCameraErrorHint(err));
      setIsRequestingCamera(false);
      return null;
    }
  }, []);

  // Attach local & remote MediaStreams whenever video elements mount or streams update
  useEffect(() => {
    const videoEl = localVideoRef.current;
    if (!videoEl) return;
    if (localStream) {
      videoEl.srcObject = localStream;
      void videoEl.play().catch(() => undefined);
    } else {
      videoEl.srcObject = null;
    }
  }, [localStream, step, frameStyle]);

  // Decode incoming binary JPEG frames directly onto <canvas> (latest-frame-wins, no React re-renders)
  const drawPartnerBlobToCanvas = useCallback(async (initialBlob: Blob) => {
    if (decodeBusyRef.current) {
      pendingBlobRef.current = initialBlob;
      return;
    }
    decodeBusyRef.current = true;
    let blob: Blob | null = initialBlob;

    try {
      while (blob) {
        const canvas = remoteCanvasRef.current;
        if (!canvas) break;
        const ctx = canvas.getContext('2d');
        if (!ctx) break;

        if (typeof createImageBitmap === 'function') {
          let bitmap: ImageBitmap | null = null;
          try {
            bitmap = await createImageBitmap(blob);
            if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
              canvas.width = bitmap.width;
              canvas.height = bitmap.height;
            }
            ctx.drawImage(bitmap, 0, 0);
            if (!remoteHasFrameRef.current) {
              remoteHasFrameRef.current = true;
              setRemoteHasFrame(true);
            }
          } catch {
            // Skip malformed frame cleanly
          } finally {
            bitmap?.close();
          }
        } else {
          const objectUrl = URL.createObjectURL(blob);
          try {
            const img = await new Promise<HTMLImageElement>((resolve, reject) => {
              const el = new Image();
              el.onload = () => resolve(el);
              el.onerror = reject;
              el.src = objectUrl;
            });
            if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
              canvas.width = img.naturalWidth;
              canvas.height = img.naturalHeight;
            }
            ctx.drawImage(img, 0, 0);
            if (!remoteHasFrameRef.current) {
              remoteHasFrameRef.current = true;
              setRemoteHasFrame(true);
            }
          } catch {
            // Skip malformed frame cleanly
          } finally {
            URL.revokeObjectURL(objectUrl);
          }
        }

        blob = pendingBlobRef.current;
        pendingBlobRef.current = null;
      }
    } finally {
      decodeBusyRef.current = false;
    }
  }, []);

  const drawPartnerBlobRef = useRef(drawPartnerBlobToCanvas);
  drawPartnerBlobRef.current = drawPartnerBlobToCanvas;

  // Reset partner canvas state whenever partner disconnects or viewfinder closes
  useEffect(() => {
    if (!signaling.partnerConnected || step !== 'viewfinder') {
      pendingBlobRef.current = null;
      remoteHasFrameRef.current = false;
      setRemoteHasFrame(false);
    }
  }, [signaling.partnerConnected, step]);

  // Flow-controlled binary JPEG live preview stream (~11 fps, <= 14.5 KB per SCTP packet)
  useEffect(() => {
    const shouldStream =
      step === 'viewfinder' &&
      sessionKind === 'realtime' &&
      signaling.partnerConnected &&
      Boolean(localStream);
    if (!shouldStream) return;

    const relayCanvas = document.createElement('canvas');
    const relayCtx = relayCanvas.getContext('2d');
    if (!relayCtx) return;

    let cancelled = false;
    let timerId: number | null = null;
    const TARGET_INTERVAL_MS = 90;
    const qualities = [0.60, 0.45, 0.32];

    const encodeBlob = (quality: number) =>
      new Promise<Blob | null>((resolve) => {
        relayCanvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
      });

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      timerId = window.setTimeout(() => {
        void tick();
      }, delayMs);
    };

    const tick = async () => {
      if (cancelled) return;
      if (
        isComposingRef.current ||
        performance.now() < cutBurstPauseUntilRef.current ||
        (controllerRef.current?.getDataChannelBufferedAmount() ?? 0) > 32768
      ) {
        scheduleNext(80);
        return;
      }

      const videoEl = localVideoRef.current;
      if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
        scheduleNext(140);
        return;
      }

      const startedAt = performance.now();
      const aspect = FRAME_STYLES[frameStyleRef.current].lensAspect;
      const targetW = 320;
      const targetH = Math.round(targetW / aspect);
      if (relayCanvas.width !== targetW || relayCanvas.height !== targetH) {
        relayCanvas.width = targetW;
        relayCanvas.height = targetH;
      }

      const srcW = videoEl.videoWidth;
      const srcH = videoEl.videoHeight;
      const srcAspect = srcW / srcH;
      const dstAspect = targetW / targetH;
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

      relayCtx.save();
      relayCtx.clearRect(0, 0, targetW, targetH);
      if (isMirroredRef.current) {
        relayCtx.translate(targetW, 0);
        relayCtx.scale(-1, 1);
      }
      relayCtx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, targetW, targetH);
      relayCtx.restore();

      let chosen: Blob | null = null;
      for (const q of qualities) {
        const blob = await encodeBlob(q);
        if (cancelled) return;
        if (blob) {
          chosen = blob;
          if (blob.size <= 14500) break;
        }
      }

      if (chosen && !cancelled && !isComposingRef.current && performance.now() >= cutBurstPauseUntilRef.current) {
        const bytes = await chosen.arrayBuffer();
        if (!cancelled && !isComposingRef.current && performance.now() >= cutBurstPauseUntilRef.current) {
          controllerRef.current?.sendPreviewFrame(bytes);
        }
      }

      const elapsed = performance.now() - startedAt;
      scheduleNext(Math.max(20, TARGET_INTERVAL_MS - elapsed));
    };

    void tick();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [localStream, sessionKind, signaling.partnerConnected, step]);

  // Drive stepped printer feed via RAF (zero flash before paint, immune to reduced-motion CSS)
  useLayoutEffect(() => {
    const el = stripPresentationRef.current;
    if (step !== 'strip' || !isPrinting) {
      if (el) {
        el.style.transform = '';
      }
      return;
    }
    if (!el) return;

    el.style.transform = 'translate3d(0, -104%, 0)';
    const startTime = performance.now();

    const stepFrame = (now: number) => {
      const targetEl = stripPresentationRef.current;
      if (!targetEl) {
        printRafRef.current = null;
        return;
      }
      const elapsed = now - startTime;
      if (elapsed >= PRINT_DURATION_MS) {
        targetEl.style.transform = '';
        printRafRef.current = null;
        if (printTimerRef.current !== null) {
          window.clearTimeout(printTimerRef.current);
          printTimerRef.current = null;
        }
        setIsPrinting(false);
        return;
      }
      const yPct = computePrinterTranslateY(elapsed, PRINT_DURATION_MS);
      targetEl.style.transform = `translate3d(0, ${yPct.toFixed(2)}%, 0)`;
      printRafRef.current = window.requestAnimationFrame(stepFrame);
    };

    printRafRef.current = window.requestAnimationFrame(stepFrame);

    return () => {
      if (printRafRef.current !== null) {
        window.cancelAnimationFrame(printRafRef.current);
        printRafRef.current = null;
      }
    };
  }, [isPrinting, printRunId, step]);

  // Warn before accidental browser close/refresh during an active room or capture
  useEffect(() => {
    const shouldWarn =
      step !== 'connect' &&
      (isCapturing ||
        (sessionKind !== 'solo' &&
          (signaling.partnerConnected || signaling.status === 'waiting')));
    if (!shouldWarn) return;

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isCapturing, sessionKind, signaling.partnerConnected, signaling.status, step]);

  // Re-compose final sheet live when user switches paper tone or edits print caption on Step 3
  useEffect(() => {
    if (step !== 'strip' || !lastCapturedCuts || !lastComposeMeta) return;
    let cancelled = false;

    const timerId = window.setTimeout(() => {
      void composePhotoSheet({
        cuts: lastCapturedCuts,
        frameStyle: lastComposeMeta.frameStyle,
        paperTone,
        title: printCaption.trim() || 'YEAR 4 · STUDIO KEEPSAKE',
        subtitle: lastComposeMeta.subtitle,
        roomStamp: lastComposeMeta.roomStamp,
      }).then((res) => {
        if (!cancelled) {
          setComposedStrip(res);
        }
      });
    }, 90);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [lastCapturedCuts, lastComposeMeta, paperTone, printCaption, step]);

  const waitForRemoteCut = useCallback(
    (sessionId: string, cutIndex: number, timeoutMs: number): Promise<string | null> => {
      const key = `${sessionId}:${cutIndex}`;
      const existing = remoteCutsRef.current.get(key);
      if (existing) {
        return Promise.resolve(existing);
      }
      return new Promise<string | null>((resolve) => {
        const timerId = window.setTimeout(() => {
          pendingWaitersRef.current.delete(key);
          resolve(null);
        }, timeoutMs);
        captureTimersRef.current.push(timerId);

        pendingWaitersRef.current.set(key, (url: string) => {
          window.clearTimeout(timerId);
          pendingWaitersRef.current.delete(key);
          resolve(url);
        });
      });
    },
    []
  );

  const runCaptureSequence = useCallback(
    async (opts: {
      sessionId: string;
      isRemoteInitiated: boolean;
      frameStyleOverride?: FrameStyleId;
      countdownOverride?: CountdownSeconds;
      paperToneOverride?: PaperToneId;
      leadInMs?: number;
    }) => {
      if (isCapturingRef.current) return;
      isCapturingRef.current = true;
      clearCaptureTimers();
      setConfirmingLeave(false);
      setStep('viewfinder');

      const activeFrameStyle = opts.frameStyleOverride ?? frameStyleRef.current;
      const activeCountdown = opts.countdownOverride ?? timerSecondsRef.current;
      const activePaperTone = opts.paperToneOverride ?? paperToneRef.current;
      const meta = FRAME_STYLES[activeFrameStyle];
      const cutCount = meta.cutCount;
      const activeKind = sessionKindRef.current;
      const currentSignaling = signalingRef.current;
      const sessionId = opts.sessionId;
      const leadInMs = opts.leadInMs ?? 0;

      if (
        !opts.isRemoteInitiated &&
        activeKind === 'realtime' &&
        currentSignaling.partnerConnected
      ) {
        controllerRef.current?.send({
          type: 'shutter-start',
          sessionId,
          frameStyle: activeFrameStyle,
          countdownSeconds: activeCountdown,
          cutCount,
          paperTone: activePaperTone,
          leadInMs,
        });
      }

      setIsCapturing(true);
      setCapturedCount(0);
      setLiveLocalThumbs([]);
      setAsyncSavedForPartner(false);
      onAnnounce?.(`Starting ${cutCount}-cut shoot (${activeCountdown}s timer).`);

      const localFrames: string[] = [];
      const captureSize = computeCaptureSize(meta.lensAspect, 640);

      const delay = (ms: number) =>
        new Promise<void>((resolve) => {
          const id = window.setTimeout(resolve, ms);
          captureTimersRef.current.push(id);
        });

      try {
        if (leadInMs > 0) {
          await delay(leadInMs);
        }

        for (let cutIdx = 0; cutIdx < cutCount; cutIdx++) {
          setCurrentCutIndex(cutIdx);
          const cutStart = performance.now();

          for (let stepIdx = 0; stepIdx < activeCountdown; stepIdx++) {
            const count = activeCountdown - stepIdx;
            setCountdownNum(count);
            const targetTime = cutStart + (stepIdx + 1) * 1000;
            const remainingMs = Math.max(0, targetTime - performance.now());
            await delay(remainingMs);
          }

          setCountdownNum(null);
          setShutterFlash(true);
          audioEngine.playMechanicalClick(1.15);

          const localVideo = localVideoRef.current;
          const isGuestRealtime =
            activeKind === 'realtime' && currentSignaling.role === 'guest';
          const capturedLocal =
            (localVideo
              ? captureFrameFromVideo(localVideo, {
                  mirror: isMirroredRef.current,
                  targetWidth: captureSize.w,
                  targetHeight: captureSize.h,
                  quality: 0.82,
                })
              : null) ??
            renderStudioPortraitPlaceholder({
              slot: isGuestRealtime ? 'right' : 'left',
              cutIndex: cutIdx,
              width: captureSize.w,
              height: captureSize.h,
              label: isGuestRealtime ? 'CAM 02 · STUDIO' : 'CAM 01 · STUDIO',
            });

          localFrames.push(capturedLocal);
          setCapturedCount(cutIdx + 1);
          setLiveLocalThumbs((prev) => [...prev, capturedLocal]);

          if (activeKind === 'realtime' && signalingRef.current.partnerConnected) {
            cutBurstPauseUntilRef.current = performance.now() + 260;
            controllerRef.current?.sendCutFrame(sessionId, cutIdx, capturedLocal);
          }

          await delay(160);
          setShutterFlash(false);

          if (cutIdx < cutCount - 1) {
            await delay(420);
          }
        }

        isComposingRef.current = true;
        setIsComposing(true);

        const cuts: CapturedCut[] = [];
        const existingAsyncFrames = asyncPartnerFramesRef.current;
        const latestSignaling = signalingRef.current;
        const isGuestRealtime =
          activeKind === 'realtime' && latestSignaling.role === 'guest';

        // If Async Part A just finished (no stored deck yet), persist & share
        const isAsyncPartA =
          activeKind === 'async' &&
          existingAsyncFrames.length === 0 &&
          latestSignaling.role !== 'guest';

        if (isAsyncPartA && latestSignaling.roomCode) {
          saveAsyncDeck(latestSignaling.roomCode, localFrames);
          controllerRef.current?.send({
            type: 'async-deck',
            frames: localFrames,
            frameStyle: activeFrameStyle,
            paperTone: activePaperTone,
          });
          setAsyncSavedForPartner(true);
        }

        for (let i = 0; i < cutCount; i++) {
          let partnerFrame: string | null = null;

          if (activeKind === 'realtime' && latestSignaling.partnerConnected) {
            partnerFrame = await waitForRemoteCut(sessionId, i, 4000);
            if (!partnerFrame && remoteHasFrameRef.current && remoteCanvasRef.current && remoteCanvasRef.current.width > 0) {
              try {
                partnerFrame = remoteCanvasRef.current.toDataURL('image/jpeg', 0.82);
              } catch {
                partnerFrame = null;
              }
            }
          } else if (activeKind === 'async' && existingAsyncFrames.length > 0) {
            partnerFrame = existingAsyncFrames[i % existingAsyncFrames.length] ?? null;
          }

          if (!partnerFrame) {
            partnerFrame = renderStudioPortraitPlaceholder({
              slot: isGuestRealtime ? 'left' : 'right',
              cutIndex: i,
              width: captureSize.w,
              height: captureSize.h,
              label: isAsyncPartA
                ? 'AWAITING PART B'
                : isGuestRealtime
                  ? 'CAM 01 · STUDIO'
                  : 'CAM 02 · STUDIO',
            });
          }

          // Deterministic left/right order so Host and Guest produce the EXACT same strip
          const leftDataUrl = isGuestRealtime ? partnerFrame : localFrames[i];
          const rightDataUrl = isGuestRealtime ? localFrames[i] : partnerFrame;

          cuts.push({
            index: i,
            leftDataUrl,
            rightDataUrl,
            timestamp: Date.now(),
          });
        }

        const subtitle =
          activeKind === 'solo'
            ? 'SOLO STUDIO EDITION'
            : activeKind === 'async'
              ? isAsyncPartA
                ? 'TURN-BASED · PART A'
                : 'TURN-BASED KEEPSAKE'
              : 'SYNCED DUAL-LENS BOOTH';

        const roomStamp =
          latestSignaling.roomCode && latestSignaling.roomCode !== 'STUDIO'
            ? `ROOM ${latestSignaling.roomCode}`
            : 'STUDIO EDITION';

        const result = await composePhotoSheet({
          cuts,
          frameStyle: activeFrameStyle,
          paperTone: activePaperTone,
          title: printCaptionRef.current.trim() || 'YEAR 4 · STUDIO KEEPSAKE',
          subtitle,
          roomStamp,
        });

        setLastCapturedCuts(cuts);
        setLastComposeMeta({ frameStyle: activeFrameStyle, subtitle, roomStamp });
        setComposedStrip(result);
        clearPrintTimer();
        setPrintRunId((n) => n + 1);
        setIsPrinting(true);
        setStep('strip');
        audioEngine.playPhotoPrinterSfx(PRINT_DURATION_MS / 1000);
        // Safety fallback in case a background tab throttles requestAnimationFrame
        printTimerRef.current = window.setTimeout(() => {
          printTimerRef.current = null;
          if (printRafRef.current !== null) {
            window.cancelAnimationFrame(printRafRef.current);
            printRafRef.current = null;
          }
          if (stripPresentationRef.current) {
            stripPresentationRef.current.style.transform = '';
          }
          setIsPrinting(false);
        }, PRINT_DURATION_MS + 150);
        onAnnounce?.(`Printing your ${cutCount}-cut ${meta.label.toLowerCase()}.`);
      } finally {
        isCapturingRef.current = false;
        isComposingRef.current = false;
        setIsCapturing(false);
        setIsComposing(false);
        setCountdownNum(null);
        setShutterFlash(false);
      }
    },
    [clearCaptureTimers, clearPrintTimer, onAnnounce, waitForRemoteCut]
  );

  const runCaptureRef = useRef(runCaptureSequence);
  runCaptureRef.current = runCaptureSequence;

  const createSignalingController = useCallback(() => {
    return new BoothSignalingController({
      onStateChange: (snapshot) => {
        setSignaling(snapshot);
      },
      onPreviewFrame: (bytes) => {
        const blob = new Blob([bytes], { type: 'image/jpeg' });
        void drawPartnerBlobRef.current(blob);
      },
      onMessage: (msg: BoothSignalMessage) => {
        if (msg.type === 'shutter-start') {
          if (isValidFrameStyle(msg.frameStyle)) {
            setFrameStyle(msg.frameStyle);
            frameStyleRef.current = msg.frameStyle;
          }
          if (isValidTimerSeconds(msg.countdownSeconds)) {
            setTimerSeconds(msg.countdownSeconds);
            timerSecondsRef.current = msg.countdownSeconds;
          }
          if (isValidPaperTone(msg.paperTone)) {
            setPaperTone(msg.paperTone);
            paperToneRef.current = msg.paperTone;
          }
          void runCaptureRef.current({
            sessionId: msg.sessionId,
            isRemoteInitiated: true,
            frameStyleOverride: isValidFrameStyle(msg.frameStyle) ? msg.frameStyle : undefined,
            countdownOverride: isValidTimerSeconds(msg.countdownSeconds)
              ? msg.countdownSeconds
              : undefined,
            paperToneOverride: isValidPaperTone(msg.paperTone) ? msg.paperTone : undefined,
            leadInMs: 0,
          });
        } else if (msg.type === 'cut-frame') {
          const key = `${msg.sessionId}:${msg.cutIndex}`;
          remoteCutsRef.current.set(key, msg.dataUrl);
          const waiter = pendingWaitersRef.current.get(key);
          if (waiter) {
            waiter(msg.dataUrl);
          }
        } else if (msg.type === 'state-sync') {
          if (isValidFrameStyle(msg.frameStyle)) {
            setFrameStyle(msg.frameStyle);
            frameStyleRef.current = msg.frameStyle;
          }
          if (isValidTimerSeconds(msg.countdownSeconds)) {
            setTimerSeconds(msg.countdownSeconds);
            timerSecondsRef.current = msg.countdownSeconds;
          }
          if (isValidPaperTone(msg.paperTone)) {
            setPaperTone(msg.paperTone);
            paperToneRef.current = msg.paperTone;
          }
          if (msg.mode && signalingRef.current.role === 'guest') {
            setBoothMode(msg.mode);
            setSessionKind(msg.mode);
          }
        } else if (msg.type === 'return-viewfinder') {
          if (!isCapturingRef.current) {
            setStep('viewfinder');
            setCurrentCutIndex(0);
            setCapturedCount(0);
            setLiveLocalThumbs([]);
          }
        } else if (msg.type === 'async-deck') {
          setAsyncPartnerFrames(msg.frames);
          if (isValidFrameStyle(msg.frameStyle)) {
            setFrameStyle(msg.frameStyle);
          }
          if (isValidPaperTone(msg.paperTone)) {
            setPaperTone(msg.paperTone);
          }
          onAnnounce?.('Loaded Turn-Based frames from Partner.');
        } else if (msg.type === 'hello') {
          const currentRole = signalingRef.current.role;
          const currentRoom = signalingRef.current.roomCode;
          if (currentRole === 'guest') {
            setBoothMode(msg.mode);
            setSessionKind(msg.mode);
          } else if (currentRole === 'host') {
            controllerRef.current?.send({
              type: 'state-sync',
              frameStyle: frameStyleRef.current,
              countdownSeconds: timerSecondsRef.current,
              paperTone: paperToneRef.current,
              mode: sessionKindRef.current === 'async' ? 'async' : 'realtime',
            });
          }
          if (msg.mode === 'async' && currentRoom) {
            const saved = loadAsyncDeck(currentRoom);
            if (saved && saved.length > 0) {
              controllerRef.current?.send({
                type: 'async-deck',
                frames: saved,
                frameStyle: frameStyleRef.current,
                paperTone: paperToneRef.current,
              });
            }
          }
        }
      },
    });
  }, [onAnnounce]);

  // Initialize signaling controller once
  useEffect(() => {
    const controller = createSignalingController();
    controllerRef.current = controller;

    return () => {
      clearCaptureTimers();
      clearPrintTimer();
      stopLocalCamera();
      controller.destroy();
      controllerRef.current = null;
    };
  }, [clearCaptureTimers, clearPrintTimer, createSignalingController, stopLocalCamera]);

  const broadcastStateSync = useCallback(
    (patch: {
      frameStyle?: FrameStyleId;
      countdownSeconds?: CountdownSeconds;
      paperTone?: PaperToneId;
    }) => {
      if (sessionKindRef.current === 'realtime' && signalingRef.current.partnerConnected) {
        controllerRef.current?.send({
          type: 'state-sync',
          frameStyle: patch.frameStyle ?? frameStyleRef.current,
          countdownSeconds: patch.countdownSeconds ?? timerSecondsRef.current,
          paperTone: patch.paperTone ?? paperToneRef.current,
          mode: 'realtime',
        });
      }
    },
    []
  );

  const handleModeChange = (nextMode: BoothMode) => {
    audioEngine.playMechanicalClick(0.95);
    setBoothMode(nextMode);
    setSessionKind(nextMode);
    onAnnounce?.(
      nextMode === 'realtime' ? 'Synced Dual-Lens mode selected' : 'Turn-Based mode selected'
    );
  };

  const handleCreateRoom = async (codeOverride?: string, modeOverride?: BoothMode) => {
    audioEngine.playMechanicalClick(1.0);
    const activeMode = modeOverride ?? boothMode;
    const code = normalizeRoomCode(codeOverride) || generateRoomCode();
    setBoothMode(activeMode);
    setSessionKind(activeMode);
    setAsyncPartnerFrames([]);
    setAsyncSavedForPartner(false);
    setConfirmingLeave(false);
    setRestorableSession(null);
    setCapturedCount(0);
    setLiveLocalThumbs([]);
    saveActiveRoomSession({ roomCode: code, role: 'host', mode: activeMode });
    setStep('viewfinder');
    onAnnounce?.(`Creating room ${code}. Opening viewfinder.`);

    await requestCamera();
    await controllerRef.current?.createRoom(code, activeMode);
  };

  const joinRoomByCode = async (rawCode: string, modeOverride?: BoothMode) => {
    const cleaned = normalizeRoomCode(rawCode);
    if (cleaned.length < 4) {
      onAnnounce?.('Please enter a 6-digit room code.');
      return;
    }

    audioEngine.playMechanicalClick(1.0);
    const activeMode = modeOverride ?? boothMode;
    setBoothMode(activeMode);
    setSessionKind(activeMode);
    setRoomInput(cleaned);
    setAsyncSavedForPartner(false);
    setConfirmingLeave(false);
    setRestorableSession(null);
    setCapturedCount(0);
    setLiveLocalThumbs([]);
    saveActiveRoomSession({ roomCode: cleaned, role: 'guest', mode: activeMode });

    if (activeMode === 'async') {
      const localDeck = loadAsyncDeck(cleaned);
      if (localDeck && localDeck.length > 0) {
        setAsyncPartnerFrames(localDeck);
      }
    }

    setStep('viewfinder');
    onAnnounce?.(`Joining room ${cleaned}. Opening viewfinder.`);

    await requestCamera();
    await controllerRef.current?.joinRoom(cleaned, activeMode);
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    await joinRoomByCode(roomInput);
  };

  const handleRestoreSession = async () => {
    if (!restorableSession) return;
    if (restorableSession.role === 'host') {
      await handleCreateRoom(restorableSession.roomCode, restorableSession.mode);
    } else {
      await joinRoomByCode(restorableSession.roomCode, restorableSession.mode);
    }
  };

  const handleDismissRestore = () => {
    clearActiveRoomSession();
    setRestorableSession(null);
  };

  const handleStartSoloStudio = async () => {
    audioEngine.playMechanicalClick(1.0);
    setSessionKind('solo');
    setAsyncPartnerFrames([]);
    setAsyncSavedForPartner(false);
    setConfirmingLeave(false);
    setCapturedCount(0);
    setLiveLocalThumbs([]);
    controllerRef.current?.startSoloPreview();
    setStep('viewfinder');
    onAnnounce?.('Solo Studio ready.');
    await requestCamera();
  };

  const handleCopyInviteLink = async () => {
    if (!signaling.roomCode || signaling.roomCode === 'STUDIO') return;
    const url = buildRoomInviteUrl(signaling.roomCode);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      audioEngine.playMechanicalClick(1.1);
      onAnnounce?.('Invite link copied to clipboard.');
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      onAnnounce?.(`Invite URL ready: ${url}`);
    }
  };

  const handleSelectFrameStyle = (next: FrameStyleId) => {
    if (isCapturing) return;
    audioEngine.playMechanicalClick(0.95);
    setFrameStyle(next);
    frameStyleRef.current = next;
    setCapturedCount(0);
    setLiveLocalThumbs([]);
    broadcastStateSync({ frameStyle: next });
    onAnnounce?.(`${FRAME_STYLES[next].label} selected.`);
  };

  const handleSelectTimer = (seconds: CountdownSeconds) => {
    if (isCapturing) return;
    audioEngine.playMechanicalClick(0.95);
    setTimerSeconds(seconds);
    timerSecondsRef.current = seconds;
    broadcastStateSync({ countdownSeconds: seconds });
    onAnnounce?.(`Countdown timer set to ${seconds} seconds.`);
  };

  const handleSelectPaperTone = (tone: PaperToneId) => {
    if (isCapturing) return;
    audioEngine.playMechanicalClick(0.92);
    setPaperTone(tone);
    paperToneRef.current = tone;
    broadcastStateSync({ paperTone: tone });
    onAnnounce?.(`${PAPER_TONES[tone].label} paper selected.`);
  };

  const handleTriggerCapture = () => {
    if (isCapturingRef.current) return;
    const sessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const hasPartner =
      sessionKindRef.current === 'realtime' && signalingRef.current.partnerConnected;
    void runCaptureSequence({
      sessionId,
      isRemoteInitiated: false,
      leadInMs: hasPartner ? 260 : 0,
    });
  };

  const handleTakeAnother = () => {
    if (isCapturingRef.current) return;
    audioEngine.playMechanicalClick(0.95);
    clearPrintTimer();
    setIsPrinting(false);
    setStep('viewfinder');
    setCurrentCutIndex(0);
    setCapturedCount(0);
    setLiveLocalThumbs([]);
    setConfirmingLeave(false);
    if (sessionKindRef.current === 'realtime' && signalingRef.current.partnerConnected) {
      controllerRef.current?.send({ type: 'return-viewfinder' });
    }
    onAnnounce?.('Ready for another capture.');
  };

  const requiresLeaveConfirmation =
    sessionKind !== 'solo' && (signaling.partnerConnected || signaling.status === 'waiting');

  const handleBackToConnect = () => {
    if (isCapturingRef.current) return;
    clearCaptureTimers();
    clearPrintTimer();
    setIsPrinting(false);
    clearActiveRoomSession();
    setRestorableSession(null);
    setConfirmingLeave(false);
    setIsCapturing(false);
    setCountdownNum(null);
    setCapturedCount(0);
    setLiveLocalThumbs([]);
    setShutterFlash(false);
    setComposedStrip(null);
    setLastCapturedCuts(null);
    setLastComposeMeta(null);
    setAsyncSavedForPartner(false);
    pendingBlobRef.current = null;
    remoteHasFrameRef.current = false;
    setRemoteHasFrame(false);
    remoteCutsRef.current.clear();
    pendingWaitersRef.current.clear();
    stopLocalCamera();
    controllerRef.current?.destroy();

    const fresh = createSignalingController();
    controllerRef.current = fresh;
    setSignaling(fresh.getSnapshot());
    setCameraHint(null);
    setStep('connect');
    onAnnounce?.('Left photobooth room.');
  };

  const handleRequestLeave = () => {
    if (isCapturingRef.current) return;
    if (requiresLeaveConfirmation && !confirmingLeave) {
      audioEngine.playMechanicalClick(0.9);
      setConfirmingLeave(true);
      onAnnounce?.('Confirm leaving the active room.');
      return;
    }
    handleBackToConnect();
  };

  const handleDownloadStrip = () => {
    if (!composedStrip) return;
    audioEngine.playMechanicalClick(1.05);
    downloadStripPng(composedStrip.dataUrl, composedStrip.fileName);
    onAnnounce?.(`${FRAME_STYLES[composedStrip.frameStyle].label} PNG downloaded.`);
  };

  const handleStripPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isPrinting) return;
    const el = stripPresentationRef.current;
    if (!el) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
    if (reduced) return;
    const rect = el.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    const ny = ((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1;
    el.style.transform = `perspective(900px) rotateX(${(-ny * 4).toFixed(2)}deg) rotateY(${(nx * 5).toFixed(2)}deg)`;
  };

  const handleStripPointerLeave = () => {
    const el = stripPresentationRef.current;
    if (!el) return;
    el.style.transform = 'perspective(900px) rotateX(0deg) rotateY(0deg)';
  };

  const activeGhostFrame =
    sessionKind === 'async' && asyncPartnerFrames.length > 0
      ? asyncPartnerFrames[currentCutIndex % asyncPartnerFrames.length] ?? null
      : null;

  const isGuestRealtime = sessionKind === 'realtime' && signaling.role === 'guest';
  const localLabel = localStream
    ? isGuestRealtime
      ? 'Cam 02 · Live'
      : 'Cam 01 · Live'
    : isGuestRealtime
      ? 'Cam 02 · Studio'
      : 'Cam 01 · Studio';
  const remoteLabel = remoteHasFrame
    ? isGuestRealtime
      ? 'Cam 01 · Live'
      : 'Cam 02 · Live'
    : sessionKind === 'realtime' && signaling.partnerConnected
      ? isGuestRealtime
        ? 'Cam 01 · Syncing'
        : 'Cam 02 · Syncing'
      : activeGhostFrame
        ? 'Partner · Turn'
        : sessionKind === 'solo'
          ? 'Cam 02 · Studio'
          : 'Partner · Waiting';

  const renderLocalFrame = () => (
    <div
      className="booth-cam-frame"
      style={{ aspectRatio: lensAspect.toFixed(6) }}
    >
      {localStream ? (
        <video
          ref={localVideoRef}
          className={`booth-video ${isMirrored ? 'is-mirrored' : ''}`}
          autoPlay
          playsInline
          muted
          disablePictureInPicture
          controlsList="nodownload nofullscreen noremoteplayback"
        />
      ) : (
        <img
          src={isGuestRealtime ? studioRightPreview : studioLeftPreview}
          alt="Local lens preview"
          className={`booth-studio-img ${isMirrored ? 'is-mirrored' : ''}`}
        />
      )}
      <span className="booth-frame-tag">{localLabel}</span>
    </div>
  );

  const renderRemoteFrame = () => (
    <div
      className="booth-cam-frame"
      style={{ aspectRatio: lensAspect.toFixed(6) }}
    >
      {sessionKind === 'realtime' && signaling.partnerConnected && (
        <canvas
          ref={remoteCanvasRef}
          className={remoteHasFrame ? 'booth-canvas' : 'booth-canvas booth-canvas--hidden'}
          aria-label="Partner live camera"
        />
      )}
      {!remoteHasFrame &&
        (activeGhostFrame ? (
          <img
            src={activeGhostFrame}
            alt="Partner turn-based frame"
            className="booth-studio-img"
          />
        ) : sessionKind === 'solo' ? (
          <img
            src={studioRightPreview}
            alt="Secondary studio placeholder"
            className="booth-studio-img"
          />
        ) : (
          <div className="booth-waiting-frame">
            <Camera size={22} strokeWidth={1.4} aria-hidden="true" />
            <p className="booth-waiting-title">
              {sessionKind === 'async'
                ? 'Turn-Based · Part A'
                : signaling.partnerConnected
                  ? 'Syncing Partner Camera…'
                  : 'Awaiting Partner'}
            </p>
            <p className="booth-waiting-sub">
              {sessionKind === 'async'
                ? 'Shoot Part A first, or share the invite link for Part B.'
                : signaling.partnerConnected
                  ? 'Waiting for the first live frame from partner.'
                  : 'Share the room code or link to connect the second lens.'}
            </p>
          </div>
        ))}
      <span className="booth-frame-tag">{remoteLabel}</span>
    </div>
  );

  return (
    <section className="journal-page-frame booth-page" aria-label="Dual-Lens Photobooth">
      <div className="booth-layout">
        {step === 'connect' && (
          <div key="booth-step-connect" className="booth-step booth-step--connect">
            <header className="booth-header">
              <span className="editorial-kicker">Studio IV · Split Diptych</span>
              <h2 className="editorial-title booth-title">Dual-Lens Photobooth</h2>
            </header>

            <div className="booth-connect-card paper-surface">
              <div className="booth-totem-col">
                <div className="booth-totem-stage">
                  <BoothTotem3D
                    modeLabel={boothMode === 'realtime' ? 'SYNCED · IV' : 'TURN · IV'}
                    isConnected={signaling.partnerConnected}
                  />
                </div>
                <div className="booth-mini-row" aria-hidden="true">
                  {FRAME_STYLE_LIST.map((s) => (
                    <FrameStripPreview
                      key={s.id}
                      frameStyle={s.id}
                      paperTone="ivory"
                      className="booth-lobby-strip-icon"
                    />
                  ))}
                </div>
              </div>

              <div className="booth-connect-col">
                {restorableSession && (
                  <div className="booth-restore-banner" role="status">
                    <span>
                      Previous room <strong>{restorableSession.roomCode}</strong> ({restorableSession.role})
                    </span>
                    <div className="booth-restore-actions">
                      <button
                        type="button"
                        className="editorial-minimal-btn"
                        onClick={() => void handleRestoreSession()}
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        className="editorial-minimal-btn"
                        onClick={handleDismissRestore}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                <div className="editorial-tabs booth-mode-tabs" role="group" aria-label="Session mode">
                  <button
                    type="button"
                    className="editorial-tab"
                    aria-pressed={boothMode === 'realtime'}
                    onClick={() => handleModeChange('realtime')}
                  >
                    Synced
                  </button>
                  <button
                    type="button"
                    className="editorial-tab"
                    aria-pressed={boothMode === 'async'}
                    onClick={() => handleModeChange('async')}
                  >
                    Turn-Based
                  </button>
                </div>

                {prefilledCode && (
                  <p className="booth-invite-note" role="status">
                    Invite room <strong>{prefilledCode}</strong> detected — tap Join to connect.
                  </p>
                )}

                <button
                  type="button"
                  className="journal-btn booth-create-btn"
                  onClick={() => void handleCreateRoom()}
                >
                  <Users size={15} aria-hidden="true" />
                  Create Room
                </button>

                <div className="booth-divider">
                  <span>or join with code</span>
                </div>

                <form className="booth-join-form" onSubmit={handleJoinRoom}>
                  <label htmlFor="booth-room-code" className="sr-only">
                    6-digit room code
                  </label>
                  <input
                    id="booth-room-code"
                    className="booth-code-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={roomInput}
                    onChange={(e) => setRoomInput(normalizeRoomCode(e.target.value))}
                    placeholder="482910"
                    aria-label="6-digit room code"
                  />
                  <button
                    type="submit"
                    className="journal-btn journal-btn--ghost"
                    disabled={roomInput.length < 4}
                  >
                    Join
                  </button>
                </form>

                <button
                  type="button"
                  className="journal-btn journal-btn--text booth-solo-btn"
                  onClick={handleStartSoloStudio}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  Solo Studio Preview
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 'viewfinder' && (
          <div key="booth-step-viewfinder" className="booth-step booth-step--viewfinder">
            {/* Top Studio Bar */}
            <div className="booth-topbar">
              <div className="booth-status-chip">
                <span
                  className={`booth-status-dot ${
                    signaling.partnerConnected ? 'is-live' : 'is-waiting'
                  }`}
                  aria-hidden="true"
                />
                <span className="booth-status-text">{signaling.statusMessage}</span>
              </div>

              <div className="booth-topbar__right">
                {signaling.roomCode && signaling.roomCode !== 'STUDIO' && (
                  <>
                    <span className="booth-room-badge">{signaling.roomCode}</span>
                    <button
                      type="button"
                      className="booth-top-btn"
                      onClick={handleCopyInviteLink}
                    >
                      {copiedLink ? (
                        <>
                          <Check size={13} aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy size={13} aria-hidden="true" />
                          Copy Link
                        </>
                      )}
                    </button>
                  </>
                )}

                {confirmingLeave ? (
                  <div className="booth-leave-confirm" role="group" aria-label="Confirm leave room">
                    <span className="booth-leave-confirm__label">Leave room?</span>
                    <button
                      type="button"
                      className="booth-top-btn booth-top-btn--danger"
                      onClick={handleBackToConnect}
                    >
                      Leave
                    </button>
                    <button
                      type="button"
                      className="booth-top-btn"
                      onClick={() => setConfirmingLeave(false)}
                    >
                      Stay
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="booth-top-btn"
                    disabled={isCapturing}
                    onClick={handleRequestLeave}
                  >
                    {requiresLeaveConfirmation ? 'Leave' : 'Back'}
                  </button>
                )}
              </div>
            </div>

            {/* Dual-Lens Split Viewfinder (matches Host/Guest strip side order) */}
            <div
              className="booth-stage-wrap"
              style={{ '--lens-aspect': lensAspect.toFixed(6) } as React.CSSProperties}
            >
              <div className="booth-viewfinder-stage">
                {isGuestRealtime ? (
                  <>
                    {renderRemoteFrame()}
                    {renderLocalFrame()}
                  </>
                ) : (
                  <>
                    {renderLocalFrame()}
                    {renderRemoteFrame()}
                  </>
                )}

                {shutterFlash && <div className="booth-shutter-flash" aria-hidden="true" />}

                {(countdownNum !== null || isComposing) && (
                  <div className="booth-countdown-veil" aria-live="assertive">
                    <span className="editorial-kicker">
                      {isComposing
                        ? `Developing ${activeMeta.label.toLowerCase()}…`
                        : `CUT ${String(currentCutIndex + 1).padStart(2, '0')} / ${String(activeMeta.cutCount).padStart(2, '0')}`}
                    </span>
                    {countdownNum !== null && (
                      <span className="booth-countdown-num">{countdownNum}</span>
                    )}
                  </div>
                )}
              </div>

              {/* Filmstrip Cut Progress Indicator */}
              <div className="booth-progress-rail" aria-hidden="true">
                {Array.from({ length: activeMeta.cutCount }).map((_, idx) => {
                  const done = idx < capturedCount;
                  const active = isCapturing && idx === currentCutIndex && !done;
                  return (
                    <span
                      key={idx}
                      className={`booth-progress-slot${done ? ' is-done' : ''}${active ? ' is-active' : ''}`}
                    >
                      {liveLocalThumbs[idx] ? (
                        <img src={liveLocalThumbs[idx]} alt="" />
                      ) : (
                        <span>{String(idx + 1).padStart(2, '0')}</span>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>

            {cameraHint && (
              <div className="booth-camera-hint" role="note">
                <span>{cameraHint}</span>
                <button
                  type="button"
                  className="editorial-minimal-btn booth-retry-cam"
                  onClick={() => void requestCamera()}
                  disabled={isRequestingCamera}
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  {isRequestingCamera ? 'Checking…' : 'Retry Camera'}
                </button>
              </div>
            )}

            {/* Studio Control Console: Exact Unstretched Strip Previews + Controls */}
            <div className="booth-console">
              <div className="booth-strip-picker" role="group" aria-label="Print frame layout">
                {FRAME_STYLE_LIST.map((style) => {
                  const selected = frameStyle === style.id;
                  return (
                    <button
                      key={style.id}
                      type="button"
                      className={`booth-strip-option${selected ? ' is-selected' : ''}`}
                      aria-pressed={selected}
                      disabled={isCapturing}
                      onClick={() => handleSelectFrameStyle(style.id)}
                    >
                      <span className="booth-strip-option__thumb">
                        <FrameStripPreview
                          frameStyle={style.id}
                          paperTone={paperTone}
                          filledCount={selected ? capturedCount : 0}
                          className="booth-strip-option__svg"
                        />
                      </span>
                      <span className="booth-strip-option__label">{style.shortLabel}</span>
                    </button>
                  );
                })}
              </div>

              <div className="booth-control-bar">
                <div className="booth-control-group" role="group" aria-label="Paper tone">
                  {PAPER_TONE_LIST.map((tone) => (
                    <button
                      key={tone.id}
                      type="button"
                      className={`booth-swatch${paperTone === tone.id ? ' is-active' : ''}`}
                      aria-label={`${tone.label} paper`}
                      title={tone.label}
                      aria-pressed={paperTone === tone.id}
                      disabled={isCapturing}
                      onClick={() => handleSelectPaperTone(tone.id)}
                      style={{ backgroundColor: tone.swatch }}
                    />
                  ))}
                </div>

                <span className="booth-bar-sep" aria-hidden="true" />

                <div className="booth-control-group" role="group" aria-label="Countdown timer">
                  <Clock size={13} className="booth-bar-icon" aria-hidden="true" />
                  {TIMER_OPTIONS.map((seconds) => (
                    <button
                      key={seconds}
                      type="button"
                      className={`booth-chip${timerSeconds === seconds ? ' is-active' : ''}`}
                      aria-pressed={timerSeconds === seconds}
                      disabled={isCapturing}
                      onClick={() => handleSelectTimer(seconds)}
                    >
                      {seconds}s
                    </button>
                  ))}
                </div>

                <span className="booth-bar-sep" aria-hidden="true" />

                <button
                  type="button"
                  className={`booth-chip booth-chip--icon${isMirrored ? ' is-active' : ''}`}
                  aria-pressed={isMirrored}
                  disabled={isCapturing}
                  onClick={() => {
                    audioEngine.playMechanicalClick(0.9);
                    setIsMirrored((m) => !m);
                  }}
                >
                  <FlipHorizontal2 size={13} aria-hidden="true" />
                  Mirror
                </button>

                <button
                  type="button"
                  className="booth-shutter-btn"
                  disabled={isCapturing}
                  onClick={handleTriggerCapture}
                >
                  <span className="booth-shutter-ring" aria-hidden="true" />
                  <span>{isCapturing ? 'Shooting…' : `Shoot ${activeMeta.cutCount}`}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 'strip' && composedStrip && (
          <div key="booth-step-strip" className="booth-step booth-step--strip">
            {asyncSavedForPartner && signaling.roomCode && (
              <div className="booth-async-banner paper-surface" role="status">
                <span>
                  Part A saved under room <strong>{signaling.roomCode}</strong>. Share the invite link for Part B.
                </span>
                <button
                  type="button"
                  className="editorial-minimal-btn"
                  onClick={handleCopyInviteLink}
                >
                  {copiedLink ? 'Copied!' : 'Copy Link'}
                </button>
              </div>
            )}

            <div className="booth-review-grid">
              <div className={`booth-printer-stage booth-printer-stage--${composedStrip.frameStyle}`}>
                <div
                  className={`booth-printer-slot${isPrinting ? ' is-printing' : ''}`}
                  aria-hidden="true"
                >
                  <span className="booth-printer-slit" />
                  <span className="booth-printer-led" />
                </div>
                <div className="booth-printer-chute">
                  <div
                    key={printRunId}
                    ref={stripPresentationRef}
                    className={`booth-strip-presentation booth-strip-presentation--${composedStrip.frameStyle}${isPrinting ? ' is-printing' : ''}`}
                    onPointerMove={handleStripPointerMove}
                    onPointerLeave={handleStripPointerLeave}
                  >
                    <img
                      src={composedStrip.dataUrl}
                      width={composedStrip.width}
                      height={composedStrip.height}
                      alt={`${FRAME_STYLES[composedStrip.frameStyle].label} keepsake print`}
                      className="booth-strip-image"
                    />
                  </div>
                </div>
              </div>

              <div className={`booth-review-panel paper-surface${isPrinting ? ' is-printing' : ''}`}>
                <div className="booth-review-head">
                  <span className="editorial-kicker">
                    {FRAME_STYLES[composedStrip.frameStyle].label}
                  </span>
                  <h3 className="editorial-title booth-review-title">
                    {isPrinting ? 'Printing…' : 'Print Ready'}
                  </h3>
                </div>

                <label className="booth-caption-field">
                  <span className="booth-field-label">Footer Caption</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={printCaption}
                    onChange={(e) => setPrintCaption(e.target.value)}
                    placeholder="YEAR 4 · STUDIO KEEPSAKE"
                    className="booth-caption-input"
                  />
                </label>

                <div className="booth-tone-field">
                  <span className="booth-field-label">Paper Stock</span>
                  <div className="booth-tone-row" role="group" aria-label="Paper tone">
                    {PAPER_TONE_LIST.map((tone) => (
                      <button
                        key={tone.id}
                        type="button"
                        className={`booth-tone-pill${paperTone === tone.id ? ' is-active' : ''}`}
                        aria-pressed={paperTone === tone.id}
                        onClick={() => handleSelectPaperTone(tone.id)}
                      >
                        <span
                          className="booth-tone-dot"
                          style={{ backgroundColor: tone.swatch }}
                          aria-hidden="true"
                        />
                        {tone.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="booth-strip-actions">
                  <button
                    type="button"
                    className="journal-btn"
                    disabled={isPrinting}
                    onClick={handleDownloadStrip}
                  >
                    <Download size={15} aria-hidden="true" />
                    Download PNG
                  </button>
                  <button
                    type="button"
                    className="journal-btn journal-btn--ghost"
                    onClick={handleTakeAnother}
                  >
                    <RotateCcw size={15} aria-hidden="true" />
                    Shoot Again
                  </button>
                  {confirmingLeave ? (
                    <div className="booth-leave-confirm" role="group" aria-label="Confirm leave room">
                      <span className="booth-leave-confirm__label">Leave room?</span>
                      <button
                        type="button"
                        className="booth-top-btn booth-top-btn--danger"
                        onClick={handleBackToConnect}
                      >
                        Leave
                      </button>
                      <button
                        type="button"
                        className="booth-top-btn"
                        onClick={() => setConfirmingLeave(false)}
                      >
                        Stay
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="journal-btn journal-btn--text"
                      onClick={handleRequestLeave}
                    >
                      {requiresLeaveConfirmation ? 'Leave Room' : 'Back to Lobby'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
