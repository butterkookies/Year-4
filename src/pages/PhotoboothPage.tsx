import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  FlipHorizontal2,
  Layers,
  RefreshCw,
  RotateCcw,
  Sparkles,
  SplitSquareHorizontal,
  Users,
} from 'lucide-react';
import { audioEngine } from '../audio/audioEngine';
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
} from '../utils/boothSignaling';
import {
  FRAME_STYLE_LIST,
  FRAME_STYLES,
  captureFrameFromVideo,
  composePhotoSheet,
  downloadStripPng,
  renderStudioPortraitPlaceholder,
  type CapturedCut,
  type ComposedStripResult,
  type FrameStyleId,
  type FramingLayout,
} from '../utils/stripCompositor';
import './PhotoboothPage.css';

type BoothStep = 'connect' | 'viewfinder' | 'strip';
type CountdownSeconds = 3 | 5 | 10;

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
    return 'Camera blocked inside an in-app browser. Open this link in Safari or Chrome for live video — Studio Portrait capture works right now.';
  }
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission was declined. Allow access in browser settings to use live video, or continue seamlessly with Studio Portrait capture.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera detected on this device — Studio Portrait capture is active so you can still complete your 4-cut strip.';
  }
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'Live camera requires HTTPS (or localhost). Studio Portrait capture is active for previewing.';
  }
  return 'Camera is currently unavailable. If you are inside a WebView, try Safari or Chrome — or shoot with Studio Portraits below.';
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
  const [framingLayout, setFramingLayout] = useState<FramingLayout>('split');
  const [frameStyle, setFrameStyle] = useState<FrameStyleId>('strip-4');
  const [timerSeconds, setTimerSeconds] = useState<CountdownSeconds>(3);
  const [isMirrored, setIsMirrored] = useState<boolean>(true);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [confirmingLeave, setConfirmingLeave] = useState<boolean>(false);

  const [signaling, setSignaling] = useState<BoothSignalingSnapshot>(INITIAL_SIGNALING);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remotePreviewUrl, setRemotePreviewUrl] = useState<string | null>(null);
  const [cameraHint, setCameraHint] = useState<string | null>(null);
  const [isRequestingCamera, setIsRequestingCamera] = useState<boolean>(false);

  // Async Turn-Based ghost frames from Partner A
  const [asyncPartnerFrames, setAsyncPartnerFrames] = useState<string[]>([]);
  const [asyncSavedForPartner, setAsyncSavedForPartner] = useState<boolean>(false);

  // Countdown & Shutter state
  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [countdownNum, setCountdownNum] = useState<number | null>(null);
  const [currentCutIndex, setCurrentCutIndex] = useState<number>(0);
  const [shutterFlash, setShutterFlash] = useState<boolean>(false);
  const [isComposing, setIsComposing] = useState<boolean>(false);

  // Final Composed Archival Photo Sheet
  const [composedStrip, setComposedStrip] = useState<ComposedStripResult | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const stripPresentationRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<BoothSignalingController | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const captureTimersRef = useRef<number[]>([]);
  const sessionSeqRef = useRef<number>(1);
  const remoteCutsRef = useRef<Map<string, string>>(new Map());
  const pendingWaitersRef = useRef<Map<string, (dataUrl: string) => void>>(new Map());

  // Refs synced with latest state for async capture callbacks
  const framingLayoutRef = useRef(framingLayout);
  framingLayoutRef.current = framingLayout;
  const frameStyleRef = useRef(frameStyle);
  frameStyleRef.current = frameStyle;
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

  const studioSelfPreview = useMemo(
    () =>
      step === 'viewfinder'
        ? renderStudioPortraitPlaceholder({ role: 'you', cutIndex: currentCutIndex })
        : '',
    [currentCutIndex, step]
  );
  const studioPartnerPreview = useMemo(
    () =>
      step === 'viewfinder'
        ? renderStudioPortraitPlaceholder({ role: 'partner', cutIndex: currentCutIndex })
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
          width: { ideal: 1280 },
          height: { ideal: 960 },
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
  }, [localStream, step, framingLayout]);

  useEffect(() => {
    const videoEl = remoteVideoRef.current;
    if (!videoEl) return;
    if (remoteStream) {
      videoEl.srcObject = remoteStream;
      void videoEl.play().catch(() => undefined);
    } else {
      videoEl.srcObject = null;
    }
  }, [remoteStream, step, framingLayout]);

  // Clear DataChannel preview fallback once WebRTC stream arrives or partner disconnects
  useEffect(() => {
    if (remoteStream || !signaling.partnerConnected) {
      setRemotePreviewUrl(null);
    }
  }, [remoteStream, signaling.partnerConnected]);

  // DataChannel live preview fallback (~5 fps 320x240 JPEG) when partner WebRTC stream is absent
  useEffect(() => {
    const shouldRelay =
      step === 'viewfinder' &&
      sessionKind === 'realtime' &&
      signaling.partnerConnected &&
      !remoteStream &&
      Boolean(localStream);
    if (!shouldRelay) return;

    const sendPreview = () => {
      const videoEl = localVideoRef.current;
      if (!videoEl) return;
      const dataUrl = captureFrameFromVideo(videoEl, {
        mirror: isMirroredRef.current,
        targetWidth: 320,
        targetHeight: 240,
        quality: 0.55,
      });
      if (dataUrl) {
        controllerRef.current?.send({ type: 'preview-frame', dataUrl });
      }
    };

    sendPreview();
    const intervalId = window.setInterval(sendPreview, 200);
    return () => window.clearInterval(intervalId);
  }, [localStream, remoteStream, sessionKind, signaling.partnerConnected, step]);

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

  const waitForRemoteCut = useCallback(
    (seq: number, cutIndex: number, timeoutMs: number): Promise<string | null> => {
      const key = `${seq}:${cutIndex}`;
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
      seq: number;
      isRemoteInitiated: boolean;
      layoutOverride?: FramingLayout;
      frameStyleOverride?: FrameStyleId;
      countdownOverride?: CountdownSeconds;
    }) => {
      if (isCapturing) return;
      clearCaptureTimers();
      setConfirmingLeave(false);

      const activeLayout = opts.layoutOverride ?? framingLayoutRef.current;
      const activeFrameStyle = opts.frameStyleOverride ?? frameStyleRef.current;
      const activeCountdown = opts.countdownOverride ?? timerSecondsRef.current;
      const frameMeta = FRAME_STYLES[activeFrameStyle];
      const cutCount = frameMeta.cutCount;
      const activeKind = sessionKindRef.current;
      const currentSignaling = signalingRef.current;
      const seq = opts.seq;

      if (!opts.isRemoteInitiated && activeKind === 'realtime' && currentSignaling.partnerConnected) {
        controllerRef.current?.send({
          type: 'shutter-start',
          sessionSeq: seq,
          countdownSeconds: activeCountdown,
          layout: activeLayout,
          cutCount,
          frameStyle: activeFrameStyle,
        });
      }

      setIsCapturing(true);
      setAsyncSavedForPartner(false);
      onAnnounce?.(
        `Starting ${cutCount}-cut photobooth countdown (${activeCountdown} second timer).`
      );

      const localFrames: string[] = [];

      const delay = (ms: number) =>
        new Promise<void>((resolve) => {
          const id = window.setTimeout(resolve, ms);
          captureTimersRef.current.push(id);
        });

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
        const capturedLocal =
          (localVideo
            ? captureFrameFromVideo(localVideo, { mirror: isMirroredRef.current })
            : null) ?? renderStudioPortraitPlaceholder({ role: 'you', cutIndex: cutIdx });

        localFrames.push(capturedLocal);

        if (activeKind === 'realtime' && currentSignaling.partnerConnected) {
          controllerRef.current?.send({
            type: 'cut-frame',
            sessionSeq: seq,
            cutIndex: cutIdx,
            dataUrl: capturedLocal,
            layout: activeLayout,
            timestamp: Date.now(),
          });
        }

        await delay(160);
        setShutterFlash(false);

        if (cutIdx < cutCount - 1) {
          await delay(420);
        }
      }

      setIsComposing(true);

      try {
        const cuts: CapturedCut[] = [];
        const existingAsyncFrames = asyncPartnerFramesRef.current;

        // If Async Partner A just finished (and no Partner B deck yet), persist & share
        const isAsyncPartA =
          activeKind === 'async' &&
          existingAsyncFrames.length === 0 &&
          currentSignaling.role !== 'guest';

        if (isAsyncPartA && currentSignaling.roomCode) {
          saveAsyncDeck(currentSignaling.roomCode, localFrames);
          controllerRef.current?.send({
            type: 'async-deck',
            frames: localFrames,
          });
          setAsyncSavedForPartner(true);
        }

        for (let i = 0; i < cutCount; i++) {
          let partnerFrame: string | null = null;

          if (activeKind === 'realtime' && currentSignaling.partnerConnected) {
            partnerFrame = await waitForRemoteCut(seq, i, 1800);
            if (!partnerFrame && remoteVideoRef.current) {
              partnerFrame = captureFrameFromVideo(remoteVideoRef.current, { mirror: false });
            }
            if (!partnerFrame && remotePreviewUrlRef.current) {
              partnerFrame = remotePreviewUrlRef.current;
            }
          } else if (activeKind === 'async' && existingAsyncFrames.length > 0) {
            partnerFrame = existingAsyncFrames[i % existingAsyncFrames.length] ?? null;
          }

          if (!partnerFrame) {
            partnerFrame = renderStudioPortraitPlaceholder({
              role: 'partner',
              cutIndex: i,
              label: isAsyncPartA ? 'AWAITING ALIAH · PART B' : 'ALIAH · STUDIO',
            });
          }

          cuts.push({
            index: i,
            youDataUrl: localFrames[i],
            partnerDataUrl: partnerFrame,
            layout: activeLayout,
            timestamp: Date.now(),
          });
        }

        const subtitle =
          activeKind === 'solo'
            ? 'SOLO STUDIO PREVIEW'
            : activeKind === 'async'
              ? isAsyncPartA
                ? 'ASYNC PART A · READY FOR ALIAH'
                : 'ASYNC TURN-BASED KEEPSAKE'
              : 'TWO DEVICES · ONE FRAME';

        const roomStamp =
          currentSignaling.roomCode && currentSignaling.roomCode !== 'STUDIO'
            ? `ROOM ${currentSignaling.roomCode}`
            : 'STUDIO EDITION';

        const result = await composePhotoSheet({
          cuts,
          frameStyle: activeFrameStyle,
          subtitle,
          roomStamp,
        });

        setComposedStrip(result);
        setStep('strip');
        onAnnounce?.(`Your ${cutCount}-cut ${frameMeta.label.toLowerCase()} is ready.`);
      } finally {
        setIsCapturing(false);
        setIsComposing(false);
        setCountdownNum(null);
        setShutterFlash(false);
      }
    },
    [clearCaptureTimers, isCapturing, onAnnounce, waitForRemoteCut]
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
          setFramingLayout(msg.layout);
          if (isValidFrameStyle(msg.frameStyle)) {
            setFrameStyle(msg.frameStyle);
          }
          if (isValidTimerSeconds(msg.countdownSeconds)) {
            setTimerSeconds(msg.countdownSeconds);
          }
          void runCaptureRef.current({
            seq: msg.sessionSeq,
            isRemoteInitiated: true,
            layoutOverride: msg.layout,
            frameStyleOverride: isValidFrameStyle(msg.frameStyle) ? msg.frameStyle : undefined,
            countdownOverride: isValidTimerSeconds(msg.countdownSeconds)
              ? msg.countdownSeconds
              : undefined,
          });
        } else if (msg.type === 'cut-frame') {
          const key = `${msg.sessionSeq}:${msg.cutIndex}`;
          remoteCutsRef.current.set(key, msg.dataUrl);
          const waiter = pendingWaitersRef.current.get(key);
          if (waiter) {
            waiter(msg.dataUrl);
          }
        } else if (msg.type === 'layout-sync') {
          setFramingLayout(msg.layout);
          if (isValidFrameStyle(msg.frameStyle)) {
            setFrameStyle(msg.frameStyle);
          }
          if (isValidTimerSeconds(msg.countdownSeconds)) {
            setTimerSeconds(msg.countdownSeconds);
          }
        } else if (msg.type === 'preview-frame') {
          setRemotePreviewUrl(msg.dataUrl);
        } else if (msg.type === 'async-deck') {
          setAsyncPartnerFrames(msg.frames);
          onAnnounce?.('Received Aliah’s async frames as ghost overlay.');
        } else if (msg.type === 'hello') {
          const currentRoom = signalingRef.current.roomCode;
          if (sessionKindRef.current === 'async' && currentRoom) {
            const saved = loadAsyncDeck(currentRoom);
            if (saved && saved.length > 0) {
              controllerRef.current?.send({ type: 'async-deck', frames: saved });
            }
          }
          if (signalingRef.current.role === 'host') {
            controllerRef.current?.send({
              type: 'layout-sync',
              layout: framingLayoutRef.current,
              frameStyle: frameStyleRef.current,
              countdownSeconds: timerSecondsRef.current,
            });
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

  const handleModeChange = (nextMode: BoothMode) => {
    audioEngine.playMechanicalClick(0.95);
    setBoothMode(nextMode);
    setSessionKind(nextMode);
    onAnnounce?.(
      nextMode === 'realtime' ? 'Real-Time Synced mode selected' : 'Async Turn-Based mode selected'
    );
  };

  const handleCreateRoom = async () => {
    audioEngine.playMechanicalClick(1.0);
    const code = generateRoomCode();
    setSessionKind(boothMode);
    setAsyncPartnerFrames([]);
    setAsyncSavedForPartner(false);
    setConfirmingLeave(false);
    setRestorableSession(null);
    saveActiveRoomSession({ roomCode: code, role: 'host', mode: boothMode });
    setStep('viewfinder');
    onAnnounce?.(`Creating room ${code}. Opening viewfinder.`);

    const stream = await requestCamera();
    await controllerRef.current?.createRoom(code, boothMode, stream);
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeRoomCode(roomInput);
    if (cleaned.length < 4) {
      onAnnounce?.('Please enter a 6-digit room code.');
      return;
    }

    audioEngine.playMechanicalClick(1.0);
    setSessionKind(boothMode);
    setAsyncSavedForPartner(false);
    setConfirmingLeave(false);
    setRestorableSession(null);
    saveActiveRoomSession({ roomCode: cleaned, role: 'guest', mode: boothMode });

    if (boothMode === 'async') {
      const localDeck = loadAsyncDeck(cleaned);
      if (localDeck && localDeck.length > 0) {
        setAsyncPartnerFrames(localDeck);
      }
    }

    setStep('viewfinder');
    onAnnounce?.(`Joining room ${cleaned}. Opening viewfinder.`);

    const stream = await requestCamera();
    await controllerRef.current?.joinRoom(cleaned, boothMode, stream);
  };

  const handleRestoreRoom = async () => {
    if (!restorableSession) return;
    audioEngine.playMechanicalClick(1.0);
    const { roomCode, role, mode } = restorableSession;
    setBoothMode(mode);
    setSessionKind(mode);
    setRoomInput(roomCode);
    setAsyncSavedForPartner(false);
    setConfirmingLeave(false);
    setRestorableSession(null);
    saveActiveRoomSession({ roomCode, role, mode });

    if (mode === 'async') {
      const localDeck = loadAsyncDeck(roomCode);
      if (localDeck && localDeck.length > 0) {
        setAsyncPartnerFrames(localDeck);
      }
    } else {
      setAsyncPartnerFrames([]);
    }

    setStep('viewfinder');
    onAnnounce?.(`Restoring room ${roomCode}. Opening viewfinder.`);

    const stream = await requestCamera();
    if (role === 'host') {
      await controllerRef.current?.createRoom(roomCode, mode, stream);
    } else {
      await controllerRef.current?.joinRoom(roomCode, mode, stream);
    }
  };

  const handleStartSoloStudio = async () => {
    audioEngine.playMechanicalClick(1.0);
    setSessionKind('solo');
    setAsyncPartnerFrames([]);
    setAsyncSavedForPartner(false);
    setConfirmingLeave(false);
    controllerRef.current?.startSoloPreview();
    setStep('viewfinder');
    onAnnounce?.('Solo Studio Preview open.');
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

  const handleToggleLayout = (next: FramingLayout) => {
    if (isCapturing) return;
    audioEngine.playMechanicalClick(0.95);
    setFramingLayout(next);
    if (sessionKind === 'realtime' && signaling.partnerConnected) {
      controllerRef.current?.send({
        type: 'layout-sync',
        layout: next,
        frameStyle,
        countdownSeconds: timerSeconds,
      });
    }
  };

  const handleSelectFrameStyle = (nextStyle: FrameStyleId) => {
    if (isCapturing) return;
    audioEngine.playMechanicalClick(0.95);
    setFrameStyle(nextStyle);
    if (sessionKind === 'realtime' && signaling.partnerConnected) {
      controllerRef.current?.send({
        type: 'layout-sync',
        layout: framingLayout,
        frameStyle: nextStyle,
        countdownSeconds: timerSeconds,
      });
    }
  };

  const handleSelectTimer = (nextTimer: CountdownSeconds) => {
    if (isCapturing) return;
    audioEngine.playMechanicalClick(0.95);
    setTimerSeconds(nextTimer);
    if (sessionKind === 'realtime' && signaling.partnerConnected) {
      controllerRef.current?.send({
        type: 'layout-sync',
        layout: framingLayout,
        frameStyle,
        countdownSeconds: nextTimer,
      });
    }
  };

  const handleTriggerCapture = () => {
    if (isCapturing) return;
    const nextSeq = ++sessionSeqRef.current;
    void runCaptureSequence({ seq: nextSeq, isRemoteInitiated: false });
  };

  const handleTakeAnother = () => {
    audioEngine.playMechanicalClick(0.95);
    setConfirmingLeave(false);
    setStep('viewfinder');
    setCurrentCutIndex(0);
    onAnnounce?.(`Ready for another ${FRAME_STYLES[frameStyle].cutCount}-cut capture.`);
  };

  const handleBackToConnect = () => {
    clearCaptureTimers();
    clearActiveRoomSession();
    setConfirmingLeave(false);
    setRestorableSession(null);
    setIsCapturing(false);
    setCountdownNum(null);
    setShutterFlash(false);
    setComposedStrip(null);
    setAsyncSavedForPartner(false);
    stopLocalCamera();
    controllerRef.current?.destroy();

    // Recreate clean controller
    const fresh = createSignalingController();
    controllerRef.current = fresh;
    setSignaling(fresh.getSnapshot());
    setRemoteStream(null);
    setRemotePreviewUrl(null);
    setCameraHint(null);
    setStep('connect');
    onAnnounce?.('Returned to photobooth connection screen.');
  };

  const handleRequestLeave = () => {
    if (isCapturing) return;
    if (sessionKind !== 'solo' && (signaling.partnerConnected || signaling.status === 'waiting')) {
      audioEngine.playMechanicalClick(0.9);
      setConfirmingLeave(true);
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
    el.style.transform = `perspective(900px) rotateX(${(-ny * 4.5).toFixed(2)}deg) rotateY(${(nx * 5.5).toFixed(2)}deg)`;
  };

  const handleStripPointerLeave = () => {
    const el = stripPresentationRef.current;
    if (!el) return;
    el.style.transform = 'perspective(900px) rotateX(0deg) rotateY(0deg)';
  };

  const activeGhostFrame =
    sessionKind === 'async' && asyncPartnerFrames.length > 0
      ? asyncPartnerFrames[currentCutIndex % asyncPartnerFrames.length] ?? asyncPartnerFrames[0]
      : null;

  const activeFrameMeta = FRAME_STYLES[frameStyle];
  const hasRelayPreview = Boolean(
    !remoteStream &&
      remotePreviewUrl &&
      sessionKind === 'realtime' &&
      signaling.partnerConnected
  );
  const partnerBadgeLabel = remoteStream
    ? 'Aliah · Live Video'
    : hasRelayPreview
      ? 'Aliah · Live Relay'
      : activeGhostFrame
        ? 'Aliah · Ghost'
        : sessionKind === 'solo'
          ? 'Aliah · Studio'
          : 'Aliah · Waiting';

  return (
    <section className="journal-page-frame booth-page" aria-label="Page 4: LDR Couple Photobooth">
      <div className="booth-layout">
        <header className="booth-header">
          <h2 className="editorial-title booth-title">LDR Couple Photobooth</h2>
        </header>

        {step === 'connect' && (
          <div key="booth-step-connect" className="booth-step booth-step--connect">
              <div className="booth-totem-stage paper-surface">
                <BoothTotem3D
                  modeLabel={boothMode === 'realtime' ? 'SYNCED · IV' : 'ASYNC · IV'}
                  isConnected={signaling.partnerConnected}
                />
              </div>

              <div className="editorial-tabs" role="group" aria-label="Capture sync mode">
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
                  Invite room <strong>{prefilledCode}</strong> detected &mdash; tap Join to enter Aliah&apos;s booth.
                </p>
              )}

              {!prefilledCode && restorableSession && (
                <div className="booth-restore-banner paper-surface" role="status">
                  <div className="booth-restore-banner__copy">
                    <span className="booth-restore-banner__kicker">Active session paused</span>
                    <span className="booth-restore-banner__detail">
                      Room <strong>{restorableSession.roomCode}</strong> &middot;{' '}
                      {restorableSession.role === 'host' ? 'Host' : 'Guest'} &middot;{' '}
                      {restorableSession.mode === 'async' ? 'Turn-Based' : 'Synced'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="journal-btn"
                    onClick={() => void handleRestoreRoom()}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    Restore Room {restorableSession.roomCode}
                  </button>
                </div>
              )}

              <div className="booth-connect-actions">
                <button type="button" className="journal-btn" onClick={handleCreateRoom}>
                  <Users size={15} aria-hidden="true" />
                  Create Room
                </button>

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
              </div>

              <div className="booth-solo-row">
                <button
                  type="button"
                  className="journal-btn journal-btn--text"
                  onClick={handleStartSoloStudio}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  Solo Preview
                </button>
              </div>
          </div>
        )}

        {step === 'viewfinder' && (
          <div key="booth-step-viewfinder" className="booth-step booth-step--viewfinder">
              <div className="booth-status-bar paper-surface">
                <div className="booth-status-bar__left">
                  <span
                    className={`booth-status-dot ${
                      signaling.partnerConnected ? 'is-live' : 'is-waiting'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="booth-status-text">{signaling.statusMessage}</span>
                </div>

                {signaling.roomCode && signaling.roomCode !== 'STUDIO' && (
                  <div className="booth-status-bar__right">
                    <span className="booth-room-badge">ROOM {signaling.roomCode}</span>
                    <button
                      type="button"
                      className="editorial-minimal-btn booth-copy-btn"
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
                          Invite Link
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              <div
                className={`booth-viewfinder-stage ${
                  framingLayout === 'overlay' ? 'is-overlay' : 'is-split'
                }`}
              >
                {/* Frame 1: Local User */}
                <div className="booth-cam-frame paper-surface">
                  {localStream ? (
                    <video
                      ref={localVideoRef}
                      className={`booth-video ${isMirrored ? 'is-mirrored' : ''}`}
                      autoPlay
                      playsInline
                      muted
                    />
                  ) : (
                    <img
                      src={studioSelfPreview}
                      alt="You — studio portrait preview"
                      className={`booth-studio-img ${isMirrored ? 'is-mirrored' : ''}`}
                    />
                  )}

                  {/* In Overlay mode, layer partner live stream, DataChannel relay, or ghost frame */}
                  {framingLayout === 'overlay' && (
                    <div className="booth-overlay-layer" aria-hidden="true">
                      {remoteStream ? (
                        <video
                          ref={remoteVideoRef}
                          className="booth-video booth-video--ghost"
                          autoPlay
                          playsInline
                          muted
                          onLoadedMetadata={(e) => {
                            void e.currentTarget.play().catch(() => undefined);
                          }}
                        />
                      ) : hasRelayPreview && remotePreviewUrl ? (
                        <img
                          src={remotePreviewUrl}
                          alt=""
                          className="booth-studio-img booth-video--ghost"
                        />
                      ) : activeGhostFrame ? (
                        <img
                          src={activeGhostFrame}
                          alt=""
                          className="booth-studio-img booth-video--ghost"
                        />
                      ) : sessionKind === 'solo' ? (
                        <img
                          src={studioPartnerPreview}
                          alt=""
                          className="booth-studio-img booth-video--ghost"
                        />
                      ) : null}
                    </div>
                  )}

                  <span className="booth-frame-tag">
                    {localStream ? 'You · Live' : 'You · Studio'}
                  </span>
                </div>

                {/* Frame 2: Partner (Split Mode) */}
                {framingLayout === 'split' && (
                  <div className="booth-cam-frame paper-surface">
                    {remoteStream ? (
                      <video
                        ref={remoteVideoRef}
                        className="booth-video"
                        autoPlay
                        playsInline
                        muted
                        onLoadedMetadata={(e) => {
                          void e.currentTarget.play().catch(() => undefined);
                        }}
                      />
                    ) : hasRelayPreview && remotePreviewUrl ? (
                      <img
                        src={remotePreviewUrl}
                        alt="Aliah — live preview relay"
                        className="booth-studio-img"
                      />
                    ) : activeGhostFrame ? (
                      <img
                        src={activeGhostFrame}
                        alt="Aliah — async ghost frame"
                        className="booth-studio-img"
                      />
                    ) : sessionKind === 'solo' ? (
                      <img
                        src={studioPartnerPreview}
                        alt="Aliah — solo studio portrait"
                        className="booth-studio-img"
                      />
                    ) : (
                      <div className="booth-waiting-frame">
                        <Camera size={22} strokeWidth={1.5} aria-hidden="true" />
                        <p className="booth-waiting-title">
                          {sessionKind === 'async'
                            ? 'Async Turn · Part A'
                            : 'Waiting for Aliah’s lens'}
                        </p>
                        <p className="booth-waiting-sub">
                          {sessionKind === 'async'
                            ? `Snap ${activeFrameMeta.cutCount} frames first, or share your invite link for Part B.`
                            : 'Share your invite link or capture a solo preview anytime.'}
                        </p>
                      </div>
                    )}

                    <span className="booth-frame-tag">{partnerBadgeLabel}</span>
                  </div>
                )}

                {/* Shutter Flash Veil */}
                {shutterFlash && <div className="booth-shutter-flash" aria-hidden="true" />}

                {/* Synced Real-Time Countdown Veil */}
                {(countdownNum !== null || isComposing) && (
                  <div className="booth-countdown-veil" aria-live="assertive">
                    <span className="editorial-kicker">
                      {isComposing
                        ? 'Developing archival print…'
                        : `Cut ${String(currentCutIndex + 1).padStart(2, '0')} of ${String(
                            activeFrameMeta.cutCount
                          ).padStart(2, '0')} · ${
                            sessionKind === 'realtime' && signaling.partnerConnected
                              ? 'Synced Shutter'
                              : sessionKind === 'async'
                                ? 'Async Turn'
                                : 'Studio Shutter'
                          }`}
                    </span>
                    {countdownNum !== null && (
                      <span className="booth-countdown-num">{countdownNum}</span>
                    )}
                  </div>
                )}
              </div>

              {cameraHint && (
                <div className="booth-camera-hint" role="note">
                  <span>{cameraHint}</span>
                  <button
                    type="button"
                    className="journal-btn journal-btn--text booth-retry-cam"
                    onClick={() => void requestCamera()}
                    disabled={isRequestingCamera}
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    {isRequestingCamera ? 'Checking…' : 'Retry Camera'}
                  </button>
                </div>
              )}

              <div className="booth-controls-stack">
                {/* Frame Style Selector */}
                <div className="booth-frame-styles" role="group" aria-label="Archival frame style">
                  {FRAME_STYLE_LIST.map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      className={`booth-style-chip ${frameStyle === style.id ? 'is-active' : ''}`}
                      aria-pressed={frameStyle === style.id}
                      disabled={isCapturing}
                      onClick={() => handleSelectFrameStyle(style.id)}
                      title={style.description}
                    >
                      <span className="booth-style-chip__name">{style.label}</span>
                      <span className="booth-style-chip__meta">{style.description}</span>
                    </button>
                  ))}
                </div>

                <div className="booth-toolbar">
                  <div className="editorial-tabs" role="group" aria-label="Framing layout">
                    <button
                      type="button"
                      className="editorial-tab"
                      aria-pressed={framingLayout === 'split'}
                      disabled={isCapturing}
                      onClick={() => handleToggleLayout('split')}
                    >
                      <SplitSquareHorizontal size={14} aria-hidden="true" />
                      Split
                    </button>
                    <button
                      type="button"
                      className="editorial-tab"
                      aria-pressed={framingLayout === 'overlay'}
                      disabled={isCapturing}
                      onClick={() => handleToggleLayout('overlay')}
                    >
                      <Layers size={14} aria-hidden="true" />
                      Overlay
                    </button>
                  </div>

                  <div className="editorial-tabs booth-timer-tabs" role="group" aria-label="Countdown timer">
                    <span className="booth-timer-icon" aria-hidden="true">
                      <Clock size={13} />
                    </span>
                    {TIMER_OPTIONS.map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        className="editorial-tab"
                        aria-pressed={timerSeconds === sec}
                        disabled={isCapturing}
                        onClick={() => handleSelectTimer(sec)}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    className="journal-btn journal-btn--ghost"
                    aria-pressed={isMirrored}
                    disabled={isCapturing}
                    onClick={() => {
                      audioEngine.playMechanicalClick(0.9);
                      setIsMirrored((m) => !m);
                    }}
                  >
                    <FlipHorizontal2 size={15} aria-hidden="true" />
                    Mirror: {isMirrored ? 'On' : 'Off'}
                  </button>

                  <button
                    type="button"
                    className="journal-btn"
                    disabled={isCapturing}
                    onClick={handleTriggerCapture}
                  >
                    <Camera size={15} aria-hidden="true" />
                    {isCapturing ? 'Capturing…' : `Capture ${activeFrameMeta.cutCount}-Cut`}
                  </button>

                  {confirmingLeave ? (
                    <div className="booth-leave-confirm" role="group" aria-label="Confirm leave room">
                      <span className="booth-leave-confirm__label">Confirm Leave Room?</span>
                      <button
                        type="button"
                        className="journal-btn journal-btn--ghost"
                        disabled={isCapturing}
                        onClick={() => setConfirmingLeave(false)}
                      >
                        Stay
                      </button>
                      <button
                        type="button"
                        className="journal-btn journal-btn--text booth-leave-confirm__leave"
                        disabled={isCapturing}
                        onClick={handleBackToConnect}
                      >
                        Leave
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="journal-btn journal-btn--text"
                      disabled={isCapturing}
                      onClick={handleRequestLeave}
                    >
                      Back
                    </button>
                  )}
                </div>
              </div>
          </div>
        )}

        {step === 'strip' && composedStrip && (
          <div key="booth-step-strip" className="booth-step booth-step--strip">
              {asyncSavedForPartner && signaling.roomCode && (
                <div className="booth-async-banner paper-surface" role="status">
                  <span>
                    Part A saved under room <strong>{signaling.roomCode}</strong>. Send the invite link so Aliah can shoot Part B with your ghost overlay.
                  </span>
                  <button
                    type="button"
                    className="editorial-minimal-btn"
                    onClick={handleCopyInviteLink}
                  >
                    {copiedLink ? 'Copied!' : 'Copy Invite Link'}
                  </button>
                </div>
              )}

              <div
                ref={stripPresentationRef}
                className="booth-strip-presentation"
                onPointerMove={handleStripPointerMove}
                onPointerLeave={handleStripPointerLeave}
              >
                <img
                  src={composedStrip.dataUrl}
                  alt={`Year 4, Aliah and You — ${FRAME_STYLES[composedStrip.frameStyle].label}`}
                  className={`booth-strip-image booth-strip-image--${composedStrip.frameStyle}`}
                />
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
                  Take Another
                </button>
                {confirmingLeave ? (
                  <div className="booth-leave-confirm" role="group" aria-label="Confirm leave room">
                    <span className="booth-leave-confirm__label">Confirm Leave Room?</span>
                    <button
                      type="button"
                      className="journal-btn journal-btn--ghost"
                      onClick={() => setConfirmingLeave(false)}
                    >
                      Stay
                    </button>
                    <button
                      type="button"
                      className="journal-btn journal-btn--text booth-leave-confirm__leave"
                      onClick={handleBackToConnect}
                    >
                      Leave
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="journal-btn journal-btn--text"
                    onClick={handleRequestLeave}
                  >
                    Back to Room
                  </button>
                )}
              </div>
          </div>
        )}
      </div>
    </section>
  );
}
