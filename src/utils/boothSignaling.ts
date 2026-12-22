import type Peer from 'peerjs';
import type { DataConnection, MediaConnection } from 'peerjs';
import type { BoothMode } from '../types/journal';
import type { FrameStyleId, PaperToneId } from './stripCompositor';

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

export type CountdownSeconds = 3 | 5 | 10;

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
      type: 'state-sync';
      frameStyle: FrameStyleId;
      countdownSeconds: CountdownSeconds;
      paperTone: PaperToneId;
      mode?: BoothMode;
    }
  | {
      type: 'shutter-start';
      sessionId: string;
      frameStyle: FrameStyleId;
      countdownSeconds: CountdownSeconds;
      cutCount: 4 | 6 | 8;
      paperTone: PaperToneId;
      leadInMs: number;
    }
  | {
      type: 'cut-chunk';
      sessionId: string;
      cutIndex: number;
      chunkIndex: number;
      totalChunks: number;
      data: string;
    }
  | {
      type: 'cut-frame';
      sessionId: string;
      cutIndex: number;
      dataUrl: string;
      timestamp: number;
    }
  | {
      type: 'media-health';
      needsRelay: boolean;
    }
  | {
      type: 'preview-frame';
      dataUrl: string;
    }
  | {
      type: 'return-viewfinder';
    }
  | {
      type: 'async-deck';
      frames: string[];
      frameStyle?: FrameStyleId;
      paperTone?: PaperToneId;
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
const CUT_CHUNK_SIZE = 12000;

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

interface IncomingChunkBuffer {
  total: number;
  parts: string[];
  received: number;
}

export class BoothSignalingController {
  private peer: Peer | null = null;
  private dataConn: DataConnection | null = null;
  private outgoingMediaConn: MediaConnection | null = null;
  private incomingMediaConn: MediaConnection | null = null;
  private remotePeerId: string | null = null;
  private localStream: MediaStream | null = null;
  private connectTimeoutId: number | null = null;
  private retryTimeoutId: number | null = null;
  private mediaRequestTimerId: number | null = null;
  private incomingChunks: Map<string, IncomingChunkBuffer> = new Map();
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
    if (this.retryTimeoutId !== null) {
      window.clearTimeout(this.retryTimeoutId);
      this.retryTimeoutId = null;
    }
    if (this.mediaRequestTimerId !== null) {
      window.clearTimeout(this.mediaRequestTimerId);
      this.mediaRequestTimerId = null;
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
      statusMessage: 'Solo Studio ready — capture anytime',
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
        const friendly = 'Signaling unreachable right now. Solo Studio remains available.';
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
            { urls: 'stun:stun2.l.google.com:19302' },
            { urls: 'stun:stun.cloudflare.com:3478' },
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
                ? `Room ${code} ready — snap Part A or share invite link`
                : `Room ${code} ready — waiting for partner to join`,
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
              ? `Room ${code} open — snap Part A or share invite link`
              : `Room ${code} open — share code or invite link`,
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

      peer.on('disconnected', () => {
        if (this.destroyed || peer.destroyed) return;
        try {
          peer.reconnect();
        } catch {
          // Ignore transient reconnect error
        }
      });

      peer.on('error', (err) => {
        if (this.destroyed) return;
        this.clearTimeoutTimer();
        const type = (err as { type?: string }).type;
        let friendly = 'Signaling offline — Solo Studio and Turn-Based remain available.';
        if (type === 'unavailable-id') {
          friendly = `Room ${code} is already active. Join ${code} or create a fresh code.`;
        } else if (type === 'network' || type === 'server-error') {
          friendly = 'Signaling unreachable right now. Solo Studio remains available.';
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
            statusMessage: `Loaded ${asyncDeck.length} Turn-Based frames for room ${code}`,
            errorMessage: null,
          });
          this.callbacks.onMessage({ type: 'async-deck', frames: asyncDeck });
          return true;
        }
        const friendly = 'Signaling unreachable right now. Solo Studio remains available.';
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
            { urls: 'stun:stun2.l.google.com:19302' },
            { urls: 'stun:stun.cloudflare.com:3478' },
          ],
        },
      });
      this.peer = peer;

      let settled = false;
      let peerUnavailableRetries = 0;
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
              statusMessage: `Loaded ${asyncDeck.length} Turn-Based frames for room ${code}`,
              errorMessage: null,
            });
            this.callbacks.onMessage({ type: 'async-deck', frames: asyncDeck });
            finish(true);
            return;
          }

          this.emit({
            status: 'error',
            errorMessage: `Room ${code} was not found online yet. Ask Host to press Create Room first.`,
            statusMessage: `Waiting on room ${code} timed out`,
          });
          finish(false);
        }
      }, 11500);

      peer.on('open', () => {
        if (this.destroyed) return;
        const conn = peer.connect(hostPeerId, { reliable: true });
        this.attachDataConnection(conn, 'guest', mode, () => finish(true));
      });

      peer.on('call', (call) => {
        if (this.destroyed) {
          call.close();
          return;
        }
        this.attachIncomingCall(call);
      });

      peer.on('disconnected', () => {
        if (this.destroyed || peer.destroyed) return;
        try {
          peer.reconnect();
        } catch {
          // Ignore transient reconnect error
        }
      });

      peer.on('error', (err) => {
        if (this.destroyed) return;
        const type = (err as { type?: string }).type;

        if (type === 'peer-unavailable' && peerUnavailableRetries < 3 && !settled && !peer.destroyed) {
          peerUnavailableRetries += 1;
          this.emit({
            status: 'connecting',
            statusMessage: `Room ${code} opening — retrying (${peerUnavailableRetries}/3)…`,
            errorMessage: null,
          });
          if (this.retryTimeoutId !== null) {
            window.clearTimeout(this.retryTimeoutId);
          }
          this.retryTimeoutId = window.setTimeout(() => {
            this.retryTimeoutId = null;
            if (this.destroyed || settled || peer.destroyed) return;
            const retryConn = peer.connect(hostPeerId, { reliable: true });
            this.attachDataConnection(retryConn, 'guest', mode, () => finish(true));
          }, 1200);
          return;
        }

        const asyncDeck = loadAsyncDeck(code);
        if (mode === 'async' && asyncDeck && asyncDeck.length > 0) {
          this.emit({
            status: 'connected',
            partnerConnected: true,
            statusMessage: `Loaded ${asyncDeck.length} Turn-Based frames for room ${code}`,
            errorMessage: null,
          });
          this.callbacks.onMessage({ type: 'async-deck', frames: asyncDeck });
          finish(true);
          return;
        }

        let friendly = `Could not reach room ${code}.`;
        if (type === 'peer-unavailable') {
          friendly = `Room ${code} is not open yet. Ask Host to press Create Room first.`;
        } else if (type === 'network' || type === 'server-error') {
          friendly = 'Signaling unreachable right now. Solo Studio remains available.';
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
    const prevConn = this.dataConn;
    this.dataConn = conn;
    this.remotePeerId = conn.peer;
    if (prevConn && prevConn !== conn) {
      try {
        prevConn.close();
      } catch {
        // Ignore
      }
    }

    conn.on('open', () => {
      if (this.destroyed || this.dataConn !== conn) return;
      this.clearTimeoutTimer();
      this.emit({
        status: 'connected',
        partnerConnected: true,
        statusMessage:
          mode === 'async'
            ? `Partner connected · Turn-Based (${this.snapshot.roomCode})`
            : `Partner connected · Synced (${this.snapshot.roomCode})`,
        errorMessage: null,
      });

      this.send({
        type: 'hello',
        role,
        mode,
        hasLocalStream: Boolean(this.localStream),
      });

      // Dual unidirectional media calls: each peer always calls out as the Offerer
      // to avoid PeerJS 1.5.5's answer(stream) Unified-Plan bug on iOS Safari.
      if (this.localStream) {
        this.initiateOutgoingMediaCall(conn.peer, this.localStream);
      }

      onOpenCallback?.();
    });

    conn.on('data', (raw) => {
      if (this.destroyed || this.dataConn !== conn || !isBoothSignalMessage(raw)) return;

      // Reassemble chunked high-res cut frames across WebRTC DataChannel
      if (raw.type === 'cut-chunk') {
        const key = `${raw.sessionId}:${raw.cutIndex}`;
        let buf = this.incomingChunks.get(key);
        if (!buf || buf.total !== raw.totalChunks) {
          buf = {
            total: raw.totalChunks,
            parts: new Array<string>(raw.totalChunks).fill(''),
            received: 0,
          };
          this.incomingChunks.set(key, buf);
        }
        if (raw.chunkIndex >= 0 && raw.chunkIndex < buf.total && buf.parts[raw.chunkIndex] === '') {
          buf.parts[raw.chunkIndex] = raw.data;
          buf.received += 1;
        }
        if (buf.received === buf.total) {
          const dataUrl = buf.parts.join('');
          this.incomingChunks.delete(key);
          this.callbacks.onMessage({
            type: 'cut-frame',
            sessionId: raw.sessionId,
            cutIndex: raw.cutIndex,
            dataUrl,
            timestamp: Date.now(),
          });
        }
        return;
      }

      if (raw.type === 'hello') {
        const nextMode: BoothSessionKind =
          role === 'guest' ? raw.mode : this.snapshot.mode;
        this.emit({
          partnerHasStream: raw.hasLocalStream,
          mode: nextMode,
          statusMessage:
            nextMode === 'async'
              ? `Partner connected · Turn-Based (${this.snapshot.roomCode})`
              : `Partner connected · Synced (${this.snapshot.roomCode})`,
        });
        if (raw.hasLocalStream && !this.incomingMediaConn) {
          if (this.mediaRequestTimerId !== null) {
            window.clearTimeout(this.mediaRequestTimerId);
          }
          this.mediaRequestTimerId = window.setTimeout(() => {
            this.mediaRequestTimerId = null;
            if (!this.destroyed && this.dataConn === conn && !this.incomingMediaConn) {
              this.send({ type: 'request-media-call' });
            }
          }, 2000);
        }
      } else if (
        raw.type === 'request-media-call' &&
        this.localStream &&
        this.remotePeerId
      ) {
        this.initiateOutgoingMediaCall(this.remotePeerId, this.localStream);
      }
      this.callbacks.onMessage(raw);
    });

    conn.on('close', () => {
      if (this.destroyed || this.dataConn !== conn) return;
      this.dataConn = null;
      this.incomingChunks.clear();
      if (this.mediaRequestTimerId !== null) {
        window.clearTimeout(this.mediaRequestTimerId);
        this.mediaRequestTimerId = null;
      }
      if (this.outgoingMediaConn) {
        const activeOut = this.outgoingMediaConn;
        this.outgoingMediaConn = null;
        try {
          activeOut.close();
        } catch {
          // Ignore
        }
      }
      if (this.incomingMediaConn) {
        const activeIn = this.incomingMediaConn;
        this.incomingMediaConn = null;
        try {
          activeIn.close();
        } catch {
          // Ignore
        }
      }
      this.callbacks.onRemoteStream(null);
      this.emit({
        status: this.snapshot.role === 'host' ? 'waiting' : 'idle',
        partnerConnected: false,
        partnerHasStream: false,
        statusMessage: 'Partner disconnected — waiting for reconnection',
      });
    });

    conn.on('error', () => {
      if (this.destroyed || this.dataConn !== conn) return;
      this.emit({
        errorMessage: 'Data connection interrupted — retry or switch to Solo Studio.',
      });
    });
  }

  private attachIncomingCall(call: MediaConnection): void {
    const prevCall = this.incomingMediaConn;
    this.incomingMediaConn = call;
    if (prevCall && prevCall !== call) {
      try {
        prevCall.close();
      } catch {
        // Ignore
      }
    }
    if (this.mediaRequestTimerId !== null) {
      window.clearTimeout(this.mediaRequestTimerId);
      this.mediaRequestTimerId = null;
    }

    // Answer receive-only (no local stream) so PeerJS never adds tracks before setRemoteDescription
    call.answer();

    const clearIncoming = () => {
      if (this.destroyed || this.incomingMediaConn !== call) return;
      this.incomingMediaConn = null;
      this.emit({ partnerHasStream: false });
      this.callbacks.onRemoteStream(null);
    };

    call.on('stream', (remoteStream) => {
      if (this.destroyed || this.incomingMediaConn !== call) return;
      if (remoteStream.getVideoTracks().length === 0) return;
      this.emit({ partnerHasStream: true });
      this.callbacks.onRemoteStream(remoteStream);
    });

    call.on('close', clearIncoming);
    call.on('error', clearIncoming);

    const pc = (call as unknown as { peerConnection?: RTCPeerConnection }).peerConnection;
    if (pc) {
      const handleIceChange = () => {
        if (this.destroyed || this.incomingMediaConn !== call) {
          pc.removeEventListener('iceconnectionstatechange', handleIceChange);
          return;
        }
        if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
          pc.removeEventListener('iceconnectionstatechange', handleIceChange);
          clearIncoming();
        }
      };
      pc.addEventListener('iceconnectionstatechange', handleIceChange);
    }
  }

  private initiateOutgoingMediaCall(targetPeerId: string, stream: MediaStream): void {
    if (!this.peer || this.peer.destroyed || this.destroyed) return;
    try {
      const prevCall = this.outgoingMediaConn;
      if (prevCall) {
        this.outgoingMediaConn = null;
        try {
          prevCall.close();
        } catch {
          // Ignore
        }
      }
      const call = this.peer.call(targetPeerId, stream);
      if (!call) return;
      this.outgoingMediaConn = call;

      const clearOutgoing = () => {
        if (this.outgoingMediaConn === call) {
          this.outgoingMediaConn = null;
        }
      };
      call.on('close', clearOutgoing);
      call.on('error', clearOutgoing);
    } catch {
      // Ignore transient call negotiation error
    }
  }

  public getDataChannelBufferedAmount(): number {
    const dc = (this.dataConn as unknown as { dataChannel?: RTCDataChannel } | null)?.dataChannel;
    return dc ? dc.bufferedAmount : 0;
  }

  public async getInboundVideoStats(): Promise<{ framesDecoded: number; iceState: string } | null> {
    const pc = (this.incomingMediaConn as unknown as { peerConnection?: RTCPeerConnection } | null)
      ?.peerConnection;
    if (!pc) return null;
    try {
      const stats = await pc.getStats();
      let framesDecoded = 0;
      stats.forEach((report) => {
        if (report.type !== 'inbound-rtp') return;
        const rtp = report as { kind?: string; mediaType?: string; framesDecoded?: number };
        if (rtp.kind === 'video' || rtp.mediaType === 'video') {
          framesDecoded += rtp.framesDecoded ?? 0;
        }
      });
      return { framesDecoded, iceState: pc.iceConnectionState };
    } catch {
      return null;
    }
  }

  public updateLocalStream(stream: MediaStream | null): void {
    this.localStream = stream;
    if (!stream || !this.snapshot.partnerConnected || !this.remotePeerId) {
      return;
    }
    this.initiateOutgoingMediaCall(this.remotePeerId, stream);
  }

  /**
   * Sends a captured JPEG frame safely across Safari/Chrome WebRTC DataChannels
   * by splitting it into 12 KB chunks (under PeerJS's 16.3 KB MTU) and reassembling on receipt.
   */
  public sendCutFrame(sessionId: string, cutIndex: number, dataUrl: string): boolean {
    if (!this.dataConn || !this.dataConn.open) {
      return false;
    }
    const totalChunks = Math.max(1, Math.ceil(dataUrl.length / CUT_CHUNK_SIZE));
    try {
      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        const start = chunkIndex * CUT_CHUNK_SIZE;
        const data = dataUrl.slice(start, start + CUT_CHUNK_SIZE);
        this.dataConn.send({
          type: 'cut-chunk',
          sessionId,
          cutIndex,
          chunkIndex,
          totalChunks,
          data,
        } satisfies BoothSignalMessage);
      }
      return true;
    } catch {
      return false;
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
    this.incomingChunks.clear();

    if (this.outgoingMediaConn) {
      try {
        this.outgoingMediaConn.close();
      } catch {
        // Ignore
      }
      this.outgoingMediaConn = null;
    }

    if (this.incomingMediaConn) {
      try {
        this.incomingMediaConn.close();
      } catch {
        // Ignore
      }
      this.incomingMediaConn = null;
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
