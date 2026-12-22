import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

function hasVisibleVideoFrame(
  videoEl: HTMLVideoElement,
  sampleCanvas: HTMLCanvasElement
): boolean {
  if (videoEl.readyState < 2 || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
    return false;
  }
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  try {
    ctx.drawImage(videoEl, 0, 0, sampleCanvas.width, sampleCanvas.height);
    const { data } = ctx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height);
    let minLuma = 255;
    let maxLuma = 0;
    for (let i = 0; i < data.length; i += 4) {
      const luma = (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10;
      if (luma < minLuma) minLuma = luma;
      if (luma > maxLuma) maxLuma = luma;
    }
    return maxLuma >= 32 || maxLuma - minLuma >= 14;
  } catch {
    return false;
  }
}

const INITIAL_SIGNALING: BoothSignalingSnapshot = {
  status: 'idle',
  roomCode: '',
  role: null,
  mode: 'realtime',
  partnerConnected: false,
  partnerHasStream: false,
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
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteVideoLive, setRemoteVideoLive] = useState<boolean>(false);
  const [partnerNeedsRelay, setPartnerNeedsRelay] = useState<boolean>(false);
  const [remotePreviewUrl, setRemotePreviewUrl] = useState<string | null>(null);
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

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const stripPresentationRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<BoothSignalingController | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const captureTimersRef = useRef<number[]>([]);
  const remoteCutsRef = useRef<Map<string, string>>(new Map());
  const pendingWaitersRef = useRef<Map<string, (dataUrl: string) => void>>(new Map());

  // Always-fresh refs for WebRTC callbacks and async loops (never stale closures)
  const isCapturingRef = useRef(false);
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
  const remotePreviewUrlRef = useRef(remotePreviewUrl);
  remotePreviewUrlRef.current = remotePreviewUrl;
  const remoteVideoLiveRef = useRef(remoteVideoLive);
  remoteVideoLiveRef.current = remoteVideoLive;
  const printCaptionRef = useRef(printCaption);
  printCaptionRef.current = printCaption;

  const activeMeta = FRAME_STYLES[frameStyle];
  const clampedLensAspect = Math.max(0.65, Math.min(1.4, activeMeta.lensAspect));

  const studioLeftPreview = useMemo(
    () =>
      step === 'viewfinder'
        ? renderStudioPortraitPlaceholder({
            slot: 'left',
            cutIndex: currentCutIndex,
            label: 'CAM 01 · STUDIO',
          })
        : '',
    [currentCutIndex, step]
  );
  const studioRightPreview = useMemo(
    () =>
      step === 'viewfinder'
        ? renderStudioPortraitPlaceholder({
            slot: 'right',
            cutIndex: currentCutIndex,
            label: 'CAM 02 · STUDIO',
          })
        : '',
    [currentCutIndex, step]
  );

  const clearCaptureTimers = useCallback(() => {
    captureTimersRef.current.forEach((id) => window.clearTimeout(id));
    captureTimersRef.current = [];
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
      controllerRef.current?.updateLocalStream(stream);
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

  // Reset relay negotiation state on partner connect/disconnect
  useEffect(() => {
    if (signaling.partnerConnected) {
      setPartnerNeedsRelay(true);
    } else {
      setPartnerNeedsRelay(false);
      setRemotePreviewUrl(null);
      setRemoteVideoLive(false);
    }
  }, [signaling.partnerConnected]);

  // Attach remote stream, handle iOS unmute/play, and verify genuine decoded non-black frames
  useEffect(() => {
    const videoEl = remoteVideoRef.current;
    if (!remoteStream || step !== 'viewfinder' || !signaling.partnerConnected || sessionKind !== 'realtime') {
      if (videoEl && !remoteStream) {
        videoEl.srcObject = null;
      }
      setRemoteVideoLive(false);
      return;
    }

    if (videoEl) {
      videoEl.srcObject = remoteStream;
      void videoEl.play().catch(() => undefined);
    }

    let cancelled = false;
    let lastDecodedFrames = -1;
    let stalledTicks = 0;
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 16;
    sampleCanvas.height = 16;

    const evaluateHealth = async () => {
      if (cancelled) return;
      const el = remoteVideoRef.current;
      if (!el) {
        setRemoteVideoLive(false);
        return;
      }

      const tracks = remoteStream.getVideoTracks();
      const hasLiveUnmutedTrack = tracks.some((t) => t.readyState === 'live' && !t.muted);
      const hasDimensions = el.videoWidth > 0 && el.videoHeight > 0 && el.readyState >= 2;
      if (!hasLiveUnmutedTrack || !hasDimensions) {
        stalledTicks = 0;
        setRemoteVideoLive(false);
        return;
      }

      const stats = await controllerRef.current?.getInboundVideoStats();
      if (cancelled) return;

      if (
        !stats ||
        stats.iceState === 'failed' ||
        stats.iceState === 'disconnected' ||
        stats.iceState === 'closed' ||
        stats.framesDecoded <= 0
      ) {
        stalledTicks = 0;
        setRemoteVideoLive(false);
        return;
      }

      if (remoteVideoLiveRef.current && stats.framesDecoded <= lastDecodedFrames) {
        stalledTicks += 1;
        if (stalledTicks >= 2) {
          setRemoteVideoLive(false);
          return;
        }
      } else {
        stalledTicks = 0;
      }
      lastDecodedFrames = stats.framesDecoded;

      const visible = hasVisibleVideoFrame(el, sampleCanvas);
      setRemoteVideoLive(visible);
    };

    const handleResumeAndCheck = () => {
      const el = remoteVideoRef.current;
      if (el) {
        void el.play().catch(() => undefined);
      }
      void evaluateHealth();
    };

    const handleTrackEndedOrMuted = () => {
      void evaluateHealth();
    };

    if (videoEl) {
      videoEl.addEventListener('loadeddata', handleResumeAndCheck);
      videoEl.addEventListener('playing', handleResumeAndCheck);
      videoEl.addEventListener('resize', handleResumeAndCheck);
    }

    const boundTracks = new Set<MediaStreamTrack>();
    const bindTrack = (track: MediaStreamTrack) => {
      if (boundTracks.has(track)) return;
      boundTracks.add(track);
      track.addEventListener('unmute', handleResumeAndCheck);
      track.addEventListener('mute', handleTrackEndedOrMuted);
      track.addEventListener('ended', handleTrackEndedOrMuted);
    };
    remoteStream.getVideoTracks().forEach(bindTrack);

    const handleAddTrack = (event: MediaStreamTrackEvent) => {
      if (event.track.kind === 'video') {
        bindTrack(event.track);
        handleResumeAndCheck();
      }
    };
    remoteStream.addEventListener('addtrack', handleAddTrack);

    void evaluateHealth();
    const intervalId = window.setInterval(() => {
      void evaluateHealth();
    }, 1200);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      remoteStream.removeEventListener('addtrack', handleAddTrack);
      boundTracks.forEach((track) => {
        track.removeEventListener('unmute', handleResumeAndCheck);
        track.removeEventListener('mute', handleTrackEndedOrMuted);
        track.removeEventListener('ended', handleTrackEndedOrMuted);
      });
      if (videoEl) {
        videoEl.removeEventListener('loadeddata', handleResumeAndCheck);
        videoEl.removeEventListener('playing', handleResumeAndCheck);
        videoEl.removeEventListener('resize', handleResumeAndCheck);
      }
    };
  }, [remoteStream, step, signaling.partnerConnected, sessionKind, frameStyle]);

  // Receiver-driven relay negotiation: pause partner's JPEG relay only while WebRTC video is healthy
  useEffect(() => {
    if (sessionKind !== 'realtime' || !signaling.partnerConnected || step !== 'viewfinder') {
      return;
    }
    controllerRef.current?.send({
      type: 'media-health',
      needsRelay: !remoteVideoLive,
    });
    if (remoteVideoLive) return;

    // Heartbeat while waiting for healthy WebRTC video so a raced/dropped signal can't leave sender paused
    const heartbeatId = window.setInterval(() => {
      controllerRef.current?.send({
        type: 'media-health',
        needsRelay: true,
      });
    }, 2500);
    return () => window.clearInterval(heartbeatId);
  }, [remoteVideoLive, signaling.partnerConnected, sessionKind, step]);

  // DataChannel live preview relay (~6.7 fps JPEG <= 15.2 KB) while partner requests relay
  useEffect(() => {
    const shouldRelay =
      step === 'viewfinder' &&
      sessionKind === 'realtime' &&
      signaling.partnerConnected &&
      partnerNeedsRelay &&
      Boolean(localStream);
    if (!shouldRelay) return;

    const relayCanvas = document.createElement('canvas');
    const relayCtx = relayCanvas.getContext('2d');
    if (!relayCtx) return;

    const sendPreview = () => {
      if (isCapturingRef.current) return;
      if ((controllerRef.current?.getDataChannelBufferedAmount() ?? 0) > 48000) return;

      const videoEl = localVideoRef.current;
      if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
        return;
      }

      const aspect = Math.max(0.65, Math.min(1.4, FRAME_STYLES[frameStyleRef.current].lensAspect));
      const targetW = 240;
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

      const qualities = [0.55, 0.42, 0.30, 0.22];
      let dataUrl = '';
      for (const q of qualities) {
        dataUrl = relayCanvas.toDataURL('image/jpeg', q);
        if (dataUrl.length <= 12000) break;
      }
      controllerRef.current?.send({ type: 'preview-frame', dataUrl });
    };

    sendPreview();
    const intervalId = window.setInterval(sendPreview, 150);
    return () => window.clearInterval(intervalId);
  }, [localStream, partnerNeedsRelay, sessionKind, signaling.partnerConnected, step]);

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
            controllerRef.current?.sendCutFrame(sessionId, cutIdx, capturedLocal);
          }

          await delay(160);
          setShutterFlash(false);

          if (cutIdx < cutCount - 1) {
            await delay(420);
          }
        }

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
            if (!partnerFrame && remoteVideoLiveRef.current && remoteVideoRef.current) {
              partnerFrame = captureFrameFromVideo(remoteVideoRef.current, {
                mirror: false,
                targetWidth: captureSize.w,
                targetHeight: captureSize.h,
                quality: 0.82,
              });
            }
            if (!partnerFrame && remotePreviewUrlRef.current) {
              partnerFrame = remotePreviewUrlRef.current;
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
        setStep('strip');
        onAnnounce?.(`Your ${cutCount}-cut ${meta.label.toLowerCase()} is ready.`);
      } finally {
        isCapturingRef.current = false;
        setIsCapturing(false);
        setIsComposing(false);
        setCountdownNum(null);
        setShutterFlash(false);
      }
    },
    [clearCaptureTimers, onAnnounce, waitForRemoteCut]
  );

  const runCaptureRef = useRef(runCaptureSequence);
  runCaptureRef.current = runCaptureSequence;

  const createSignalingController = useCallback(() => {
    return new BoothSignalingController({
      onStateChange: (snapshot) => {
        setSignaling(snapshot);
      },
      onRemoteStream: (stream) => {
        setRemoteStream(stream);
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
        } else if (msg.type === 'media-health') {
          setPartnerNeedsRelay(msg.needsRelay);
        } else if (msg.type === 'preview-frame') {
          setRemotePreviewUrl(msg.dataUrl);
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
          setPartnerNeedsRelay(true);
          controllerRef.current?.send({
            type: 'media-health',
            needsRelay: !remoteVideoLiveRef.current,
          });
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
      stopLocalCamera();
      controller.destroy();
      controllerRef.current = null;
    };
  }, [clearCaptureTimers, createSignalingController, stopLocalCamera]);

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

    const stream = await requestCamera();
    await controllerRef.current?.createRoom(code, activeMode, stream);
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

    const stream = await requestCamera();
    await controllerRef.current?.joinRoom(cleaned, activeMode, stream);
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
    setPartnerNeedsRelay(false);
    setRemoteVideoLive(false);
    setRemotePreviewUrl(null);
    remoteCutsRef.current.clear();
    pendingWaitersRef.current.clear();
    stopLocalCamera();
    controllerRef.current?.destroy();

    const fresh = createSignalingController();
    controllerRef.current = fresh;
    setSignaling(fresh.getSnapshot());
    setRemoteStream(null);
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
  const remoteLabel =
    remoteVideoLive || Boolean(remotePreviewUrl)
      ? isGuestRealtime
        ? 'Cam 01 · Live'
        : 'Cam 02 · Live'
      : sessionKind === 'realtime' && signaling.partnerConnected
        ? isGuestRealtime
          ? 'Cam 01 · Connecting'
          : 'Cam 02 · Connecting'
        : activeGhostFrame
          ? 'Partner · Turn'
          : sessionKind === 'solo'
            ? 'Cam 02 · Studio'
            : 'Partner · Waiting';

  const renderLocalFrame = () => (
    <div
      className="booth-cam-frame"
      style={{ aspectRatio: `${clampedLensAspect.toFixed(3)}` }}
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
      style={{ aspectRatio: `${clampedLensAspect.toFixed(3)}` }}
    >
      {remoteStream && (
        <video
          ref={remoteVideoRef}
          className={`booth-video${remoteVideoLive ? '' : ' booth-video--standby'}`}
          autoPlay
          playsInline
          muted
          disablePictureInPicture
          controlsList="nodownload nofullscreen noremoteplayback"
          onLoadedMetadata={(e) => {
            void e.currentTarget.play().catch(() => undefined);
          }}
        />
      )}
      {!remoteVideoLive &&
        (remotePreviewUrl ? (
          <img
            src={remotePreviewUrl}
            alt="Partner live relay"
            className="booth-studio-img"
          />
        ) : activeGhostFrame ? (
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
              {sessionKind === 'async' ? 'Turn-Based · Part A' : 'Awaiting Partner'}
            </p>
            <p className="booth-waiting-sub">
              {sessionKind === 'async'
                ? 'Shoot Part A first, or share the invite link for Part B.'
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
            <div className="booth-stage-wrap">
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
              <div
                ref={stripPresentationRef}
                className={`booth-strip-presentation booth-strip-presentation--${composedStrip.frameStyle}`}
                onPointerMove={handleStripPointerMove}
                onPointerLeave={handleStripPointerLeave}
              >
                <img
                  src={composedStrip.dataUrl}
                  alt={`${FRAME_STYLES[composedStrip.frameStyle].label} keepsake print`}
                  className="booth-strip-image"
                />
              </div>

              <div className="booth-review-panel paper-surface">
                <div className="booth-review-head">
                  <span className="editorial-kicker">
                    {FRAME_STYLES[composedStrip.frameStyle].label}
                  </span>
                  <h3 className="editorial-title booth-review-title">Print Ready</h3>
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
                  <button type="button" className="journal-btn" onClick={handleDownloadStrip}>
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
