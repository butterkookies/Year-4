import type Peer from 'peerjs';
import type { DataConnection, MediaConnection } from 'peerjs';
import type { BoothMode } from '../types/journal';
import type { FramingLayout } from './stripCompositor';

type PeerConstructor = typeof import('peerjs').default;

let peerConstructorPromise: Promise<PeerConstructor> | null = null;

async function loadPeerConstructor(): Promise<PeerConstructor> {
  if (!peerConstructorPromise) {
    peerConstructorPromise = import('peerjs').then((mod) => mod.default);
  }
  return peerConstructorPromise;
}

export type BoothSessionKind = BoothMode | 'solo';

export type SignalingStatus =
  | 'idle'
  | 'connecting'
  | 'waiting'
  | 'connected'
  | 'error';

export type BoothSignalMessage =
  | {
      type: 'hello';
      role: 'host' | 'guest';
      mode: BoothMode;
      hasLocalStream: boolean;
    }
  | {
      type: 'request-media-call';
    }
  | {
      type: 'shutter-start';
      sessionSeq: number;
      countdownSeconds: number;
      layout: FramingLayout;
      cutCount: number;
    }
  | {
      type: 'cut-frame';
      sessionSeq: number;
      cutIndex: number;
      dataUrl: string;
      layout: FramingLayout;
      timestamp: number;
    }
  | {
      type: 'layout-sync';
      layout: FramingLayout;
    }
  | {
      type: 'async-deck';
      frames: string[];
    };

export interface BoothSignalingSnapshot {
  status: SignalingStatus;
  roomCode: string;
  role: 'host' | 'guest' | null;
  mode: BoothSessionKind;
  partnerConnected: boolean;
  partnerHasStream: boolean;
  statusMessage: string;
  errorMessage: string | null;
}

const ASYNC_STORAGE_PREFIX = 'year4:booth-async:';

export function normalizeRoomCode(raw?: string | null): string {
  if (!raw) return '';
  const cleaned = raw.replace(/^year4-/i, '').replace(/[^0-9A-Za-z]/g, '');
  return cleaned.slice(0, 6).toUpperCase();
}

export function generateRoomCode(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return String(num);
}

export function buildHostPeerId(roomCode: string): string {
  return `year4-${normalizeRoomCode(roomCode)}`;
}

export function buildGuestPeerId(roomCode: string): string {
  const suffix = Math.random().toString(36).slice(2, 6);
  return `year4-${normalizeRoomCode(roomCode)}-g-${suffix}`;
}

export function buildRoomInviteUrl(roomCode: string): string {
  const code = normalizeRoomCode(roomCode);
  if (typeof window === 'undefined') return `?room=${code}`;
  const url = new URL(window.location.href);
  url.searchParams.set('room', code);
  return url.toString();
}

export function saveAsyncDeck(roomCode: string, frames: string[]): void {
  const code = normalizeRoomCode(roomCode);
  if (!code || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${ASYNC_STORAGE_PREFIX}${code}`,
      JSON.stringify({ frames, savedAt: Date.now() })
    );
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadAsyncDeck(roomCode: string): string[] | null {
  const code = normalizeRoomCode(roomCode);
  if (!code || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${ASYNC_STORAGE_PREFIX}${code}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { frames?: unknown };
    if (Array.isArray(parsed.frames) && parsed.frames.every((f) => typeof f === 'string')) {
      return parsed.frames as string[];
    }
    return null;
  } catch {
    return null;
  }
}

function isBoothSignalMessage(payload: unknown): payload is BoothSignalMessage {
  if (!payload || typeof payload !== 'object') return false;
  const record = payload as Record<string, unknown>;
  return typeof record.type === 'string';
}

export interface BoothSignalingCallbacks {
  onStateChange: (snapshot: BoothSignalingSnapshot) => void;
  onRemoteStream: (stream: MediaStream | null) => void;
  onMessage: (message: BoothSignalMessage) => void;
}

export class BoothSignalingController {
  private peer: Peer | null = null;
  private dataConn: DataConnection | null = null;
  private mediaConn: MediaConnection | null = null;
  private remotePeerId: string | null = null;
  private localStream: MediaStream | null = null;
  private connectTimeoutId: number | null = null;
  private destroyed = false;

  private callbacks: BoothSignalingCallbacks;
  private snapshot: BoothSignalingSnapshot = {
    status: 'idle',
    roomCode: '',
    role: null,
    mode: 'realtime',
    partnerConnected: false,
    partnerHasStream: false,
    statusMessage: 'Ready to connect',
    errorMessage: null,
  };

  constructor(callbacks: BoothSignalingCallbacks) {
    this.callbacks = callbacks;
  }

  public getSnapshot(): BoothSignalingSnapshot {
    return this.snapshot;
  }

  private emit(partial: Partial<BoothSignalingSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.callbacks.onStateChange(this.snapshot);
  }

  private clearTimeoutTimer(): void {
    if (this.connectTimeoutId !== null) {
      window.clearTimeout(this.connectTimeoutId);
      this.connectTimeoutId = null;
    }
  }

  public startSoloPreview(): void {
    this.teardownConnections();
    this.emit({
      status: 'connected',
      roomCode: 'STUDIO',
      role: 'host',
      mode: 'solo',
      partnerConnected: true,
      partnerHasStream: false,
      statusMessage: 'Solo Studio Preview ready — capture 4 cuts anytime',
      errorMessage: null,
    });
  }

  public async createRoom(
    rawCode: string,
    mode: BoothMode,
    localStream: MediaStream | null
  ): Promise<string> {
    this.teardownConnections();
    this.destroyed = false;
    this.localStream = localStream;

    const code = normalizeRoomCode(rawCode) || generateRoomCode();
    const peerId = buildHostPeerId(code);

    this.emit({
      status: 'connecting',
      roomCode: code,
      role: 'host',
      mode,
      partnerConnected: false,
      partnerHasStream: false,
      statusMessage: `Opening room ${code}…`,
      errorMessage: null,
    });

    let PeerClass: PeerConstructor;
    try {
      PeerClass = await loadPeerConstructor();
    } catch {
      if (!this.destroyed) {
        const friendly = 'PeerJS signaling unreachable right now. Solo Studio remains available.';
        this.emit({
          status: 'error',
          errorMessage: friendly,
          statusMessage: friendly,
        });
      }
      return code;
    }

    if (this.destroyed) {
      return code;
    }

    return new Promise<string>((resolve) => {
      const peer = new PeerClass(peerId, {
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        },
      });
      this.peer = peer;

      let settled = false;
      const settle = () => {
        if (!settled) {
          settled = true;
          resolve(code);
        }
      };

      this.connectTimeoutId = window.setTimeout(() => {
        if (this.snapshot.status === 'connecting') {
          this.emit({
            status: 'waiting',
            statusMessage:
              mode === 'async'
                ? `Room ${code} ready — snap Part A or share link with Aliah`
                : `Room ${code} ready — waiting for Aliah to join`,
          });
          settle();
        }
      }, 6500);

      peer.on('open', () => {
        if (this.destroyed) return;
        this.clearTimeoutTimer();
        this.emit({
          status: 'waiting',
          statusMessage:
            mode === 'async'
              ? `Room ${code} open — snap Part A or share link with Aliah`
              : `Room ${code} open — share link or code with Aliah`,
          errorMessage: null,
        });
        settle();
      });

      peer.on('connection', (conn) => {
        if (this.destroyed) {
          conn.close();
          return;
        }
        this.attachDataConnection(conn, 'host', mode);
      });

      peer.on('call', (call) => {
        if (this.destroyed) {
          call.close();
          return;
        }
        this.attachIncomingCall(call);
      });

      peer.on('error', (err) => {
        if (this.destroyed) return;
        this.clearTimeoutTimer();
        const type = (err as { type?: string }).type;
        let friendly = 'Signaling offline — you can still use Solo Studio or Async mode.';
        if (type === 'unavailable-id') {
          friendly = `Room ${code} is already active. Join ${code} or create a fresh code.`;
        } else if (type === 'network' || type === 'server-error') {
          friendly = 'PeerJS signaling unreachable right now. Solo Studio remains available.';
        }
        this.emit({
          status: 'error',
          errorMessage: friendly,
          statusMessage: friendly,
        });
        settle();
      });
    });
  }

  public async joinRoom(
    rawCode: string,
    mode: BoothMode,
    localStream: MediaStream | null
  ): Promise<boolean> {
    const code = normalizeRoomCode(rawCode);
    if (code.length < 4) {
      this.emit({
        status: 'error',
        errorMessage: 'Enter a valid 6-digit room code.',
        statusMessage: 'Enter a valid 6-digit room code.',
      });
      return false;
    }

    this.teardownConnections();
    this.destroyed = false;
    this.localStream = localStream;

    const hostPeerId = buildHostPeerId(code);
    const guestPeerId = buildGuestPeerId(code);
    this.remotePeerId = hostPeerId;

    this.emit({
      status: 'connecting',
      roomCode: code,
      role: 'guest',
      mode,
      partnerConnected: false,
      partnerHasStream: false,
      statusMessage: `Joining room ${code}…`,
      errorMessage: null,
    });

    let PeerClass: PeerConstructor;
    try {
      PeerClass = await loadPeerConstructor();
    } catch {
      if (!this.destroyed) {
        const asyncDeck = loadAsyncDeck(code);
        if (mode === 'async' && asyncDeck && asyncDeck.length > 0) {
          this.emit({
            status: 'connected',
            partnerConnected: true,
            statusMessage: `Loaded Aliah's ${asyncDeck.length} async frames for room ${code}`,
            errorMessage: null,
          });
          this.callbacks.onMessage({ type: 'async-deck', frames: asyncDeck });
          return true;
        }
        const friendly = 'PeerJS signaling unreachable right now. Try Solo Studio Preview.';
        this.emit({
          status: 'error',
          errorMessage: friendly,
          statusMessage: friendly,
        });
      }
      return false;
    }

    if (this.destroyed) {
      return false;
    }

    return new Promise<boolean>((resolve) => {
      const peer = new PeerClass(guestPeerId, {
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        },
      });
      this.peer = peer;

      let settled = false;
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true;
          this.clearTimeoutTimer();
          resolve(ok);
        }
      };

      this.connectTimeoutId = window.setTimeout(() => {
        if (!this.snapshot.partnerConnected && !this.destroyed) {
          const asyncDeck = loadAsyncDeck(code);
          if (mode === 'async' && asyncDeck && asyncDeck.length > 0) {
            this.emit({
              status: 'connected',
              partnerConnected: true,
              statusMessage: `Loaded Aliah's ${asyncDeck.length} async frames for room ${code}`,
              errorMessage: null,
            });
            this.callbacks.onMessage({ type: 'async-deck', frames: asyncDeck });
            finish(true);
            return;
          }

          this.emit({
            status: 'error',
            errorMessage: `Room ${code} wasn't found online yet. Ask Aliah to open Create Room first.`,
            statusMessage: `Waiting on room ${code} timed out`,
          });
          finish(false);
        }
      }, 9000);

      peer.on('open', () => {
        if (this.destroyed) return;
        const conn = peer.connect(hostPeerId, { reliable: true });
        this.attachDataConnection(conn, 'guest', mode, () => finish(true));

        if (this.localStream) {
          this.initiateMediaCall(hostPeerId, this.localStream);
        }
      });

      peer.on('call', (call) => {
        if (this.destroyed) {
          call.close();
          return;
        }
        this.attachIncomingCall(call);
      });

      peer.on('error', (err) => {
        if (this.destroyed) return;
        const type = (err as { type?: string }).type;
        const asyncDeck = loadAsyncDeck(code);
        if (mode === 'async' && asyncDeck && asyncDeck.length > 0) {
          this.emit({
            status: 'connected',
            partnerConnected: true,
            statusMessage: `Loaded Aliah's ${asyncDeck.length} async frames for room ${code}`,
            errorMessage: null,
          });
          this.callbacks.onMessage({ type: 'async-deck', frames: asyncDeck });
          finish(true);
          return;
        }

        let friendly = `Could not reach room ${code}.`;
        if (type === 'peer-unavailable') {
          friendly = `Room ${code} is not open yet. Ask Aliah to press Create Room first.`;
        } else if (type === 'network' || type === 'server-error') {
          friendly = 'PeerJS signaling unreachable right now. Try Solo Studio Preview.';
        }
        this.emit({
          status: 'error',
          errorMessage: friendly,
          statusMessage: friendly,
        });
        finish(false);
      });
    });
  }

  private attachDataConnection(
    conn: DataConnection,
    role: 'host' | 'guest',
    mode: BoothMode,
    onOpenCallback?: () => void
  ): void {
    if (this.dataConn && this.dataConn !== conn) {
      this.dataConn.close();
    }
    this.dataConn = conn;
    this.remotePeerId = conn.peer;

    conn.on('open', () => {
      if (this.destroyed) return;
      this.clearTimeoutTimer();
      this.emit({
        status: 'connected',
        partnerConnected: true,
        statusMessage:
          mode === 'async'
            ? `Connected to Aliah · Async Turn-Based (${this.snapshot.roomCode})`
            : `Connected to Aliah · Synced Room (${this.snapshot.roomCode})`,
        errorMessage: null,
      });

      this.send({
        type: 'hello',
        role,
        mode,
        hasLocalStream: Boolean(this.localStream),
      });

      if (!this.localStream) {
        this.send({ type: 'request-media-call' });
      } else if (role === 'host') {
        this.initiateMediaCall(conn.peer, this.localStream);
      }

      onOpenCallback?.();
    });

    conn.on('data', (raw) => {
      if (this.destroyed || !isBoothSignalMessage(raw)) return;
      if (raw.type === 'request-media-call' && this.localStream && this.remotePeerId) {
        this.initiateMediaCall(this.remotePeerId, this.localStream);
      }
      this.callbacks.onMessage(raw);
    });

    conn.on('close', () => {
      if (this.destroyed) return;
      this.callbacks.onRemoteStream(null);
      this.emit({
        status: this.snapshot.role === 'host' ? 'waiting' : 'idle',
        partnerConnected: false,
        partnerHasStream: false,
        statusMessage: 'Partner disconnected — waiting for reconnection',
      });
    });

    conn.on('error', () => {
      if (this.destroyed) return;
      this.emit({
        errorMessage: 'Data connection interrupted — you can retry or switch to Solo Studio.',
      });
    });
  }

  private attachIncomingCall(call: MediaConnection): void {
    if (this.mediaConn && this.mediaConn !== call) {
      this.mediaConn.close();
    }
    this.mediaConn = call;
    call.answer(this.localStream ?? undefined);

    call.on('stream', (remoteStream) => {
      if (this.destroyed) return;
      this.emit({ partnerHasStream: true });
      this.callbacks.onRemoteStream(remoteStream);
    });

    call.on('close', () => {
      if (this.destroyed) return;
      this.emit({ partnerHasStream: false });
      this.callbacks.onRemoteStream(null);
    });
  }

  private initiateMediaCall(targetPeerId: string, stream: MediaStream): void {
    if (!this.peer || this.peer.destroyed) return;
    try {
      const call = this.peer.call(targetPeerId, stream);
      if (!call) return;
      if (this.mediaConn && this.mediaConn !== call) {
        this.mediaConn.close();
      }
      this.mediaConn = call;
      call.on('stream', (remoteStream) => {
        if (this.destroyed) return;
        this.emit({ partnerHasStream: true });
        this.callbacks.onRemoteStream(remoteStream);
      });
      call.on('close', () => {
        if (this.destroyed) return;
        this.emit({ partnerHasStream: false });
        this.callbacks.onRemoteStream(null);
      });
    } catch {
      // Ignore transient call negotiation error
    }
  }

  public updateLocalStream(stream: MediaStream | null): void {
    this.localStream = stream;
    if (stream && this.remotePeerId && this.snapshot.partnerConnected) {
      this.initiateMediaCall(this.remotePeerId, stream);
    }
  }

  public send(message: BoothSignalMessage): boolean {
    if (!this.dataConn || !this.dataConn.open) {
      return false;
    }
    try {
      this.dataConn.send(message);
      return true;
    } catch {
      return false;
    }
  }

  private teardownConnections(): void {
    this.clearTimeoutTimer();
    this.remotePeerId = null;

    if (this.mediaConn) {
      try {
        this.mediaConn.close();
      } catch {
        // Ignore
      }
      this.mediaConn = null;
    }

    if (this.dataConn) {
      try {
        this.dataConn.close();
      } catch {
        // Ignore
      }
      this.dataConn = null;
    }

    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
      this.peer = null;
    }

    this.callbacks.onRemoteStream(null);
  }

  public destroy(): void {
    this.destroyed = true;
    this.teardownConnections();
  }
}
