import type { SupabaseClient } from '@supabase/supabase-js';
import { JOURNAL_SHEET_COUNT } from '../data/journalBook';
import type {
  JournalAttachment,
  JournalAttachmentKind,
  JournalCustomSticker,
  JournalDesignState,
} from '../types/journal';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
const EDIT_PASSCODE = (import.meta.env.VITE_JOURNAL_EDIT_PASSCODE ?? '').trim() || 'year4';

const EDIT_UNLOCK_STORAGE_KEY = 'year4:journal-edit-unlocked';
const JOURNAL_MEDIA_BUCKET = 'journal-media';

const IDB_NAME = 'year4-journal-db';
const IDB_VERSION = 1;
const STORE_STATE = 'journal_state';
const STORE_MEDIA = 'media_blobs';
const STATE_RECORD_KEY = 'current';
const LS_STATE_KEY = 'year4:journal-design-state';
const LS_MEDIA_PREFIX = 'year4:journal-media:';

interface AttachmentRow {
  id: string;
  face_page_number: number;
  kind: JournalAttachmentKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  z_index: number;
  protrude_edge: 'top' | 'right' | 'bottom' | 'left' | null;
  media_url: string | null;
  caption: string | null;
  date_stamp: string | null;
  note_color: string | null;
  clip_finish: 'silver' | 'brass' | 'matte-black' | null;
  has_sticker_border: boolean;
  developed_at?: number | null;
  created_at: string;
  updated_at?: string;
}

interface StickerRow {
  id: string;
  label: string;
  image_url: string;
  has_border: boolean;
  created_at: string;
}

interface SettingsRow {
  id: string;
  sheet_count: number;
  updated_at?: string;
}

interface StoredMediaRecord {
  key: string;
  folder: 'photos' | 'stickers' | 'receipts';
  filename: string;
  dataUrl: string;
  blob?: Blob;
  createdAt: string;
}

let supabaseClientPromise: Promise<SupabaseClient | null> | null = null;

export function isSupabaseConfigured(): boolean {
  return SUPABASE_URL.length > 0 && SUPABASE_ANON_KEY.length > 0;
}

export function getStorageMode(): 'supabase' | 'indexeddb' {
  return isSupabaseConfigured() ? 'supabase' : 'indexeddb';
}

export function isEditUnlocked(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(EDIT_UNLOCK_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function verifyEditPasscode(code: string): boolean {
  const matched = code.trim() === EDIT_PASSCODE;
  if (matched && typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(EDIT_UNLOCK_STORAGE_KEY, 'true');
    } catch {
      // Ignore restricted sessionStorage environments
    }
  }
  return matched;
}

export function lockEditMode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(EDIT_UNLOCK_STORAGE_KEY);
  } catch {
    // Ignore restricted sessionStorage environments
  }
}

async function getSupabaseClient(): Promise<SupabaseClient | null> {
  if (!isSupabaseConfigured()) return null;
  if (!supabaseClientPromise) {
    supabaseClientPromise = import('@supabase/supabase-js')
      .then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_ANON_KEY))
      .catch(() => {
        supabaseClientPromise = null;
        return null;
      });
  }
  return supabaseClientPromise;
}

const MIN_SHEET_COUNT = 2;
const MAX_SHEET_COUNT = 24;

function clampSheetCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return JOURNAL_SHEET_COUNT;
  }
  return Math.max(MIN_SHEET_COUNT, Math.min(MAX_SHEET_COUNT, Math.round(value)));
}

function emptyJournalState(): JournalDesignState {
  return {
    attachments: [],
    customStickers: [],
    sheetCount: JOURNAL_SHEET_COUNT,
    updatedAt: new Date(0).toISOString(),
  };
}

function normalizeState(raw: unknown): JournalDesignState {
  if (!raw || typeof raw !== 'object') return emptyJournalState();
  const obj = raw as Partial<JournalDesignState>;
  return {
    attachments: Array.isArray(obj.attachments) ? obj.attachments : [],
    customStickers: Array.isArray(obj.customStickers) ? obj.customStickers : [],
    sheetCount: clampSheetCount(obj.sheetCount),
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt
        ? obj.updatedAt
        : new Date().toISOString(),
  };
}

function openJournalDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    const request = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_STATE)) {
        db.createObjectStore(STORE_STATE);
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        db.createObjectStore(STORE_MEDIA);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

async function readLocalState(): Promise<JournalDesignState> {
  try {
    const db = await openJournalDb();
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(STORE_STATE, 'readonly');
        const req = tx.objectStore(STORE_STATE).get(STATE_RECORD_KEY);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
      });
      if (result) {
        return normalizeState(result);
      }
    } finally {
      db.close();
    }
  } catch {
    // Fall back cleanly to localStorage below
  }

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(LS_STATE_KEY);
      if (raw) {
        return normalizeState(JSON.parse(raw));
      }
    } catch {
      // Ignore malformed or restricted localStorage
    }
  }

  return emptyJournalState();
}

async function writeLocalState(state: JournalDesignState): Promise<void> {
  const normalized: JournalDesignState = {
    attachments: state.attachments,
    customStickers: state.customStickers,
    sheetCount: clampSheetCount(state.sheetCount),
    updatedAt: state.updatedAt || new Date().toISOString(),
  };

  let wroteIdb = false;
  try {
    const db = await openJournalDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_STATE, 'readwrite');
        tx.objectStore(STORE_STATE).put(normalized, STATE_RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      });
      wroteIdb = true;
    } finally {
      db.close();
    }
  } catch {
    // Fall back to localStorage below
  }

  if (!wroteIdb && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LS_STATE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota errors
    }
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode media blob as data URL'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    return new Blob([dataUrl], { type: 'text/plain' });
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+)/i);
  const mimeType = mimeMatch?.[1] || 'application/octet-stream';

  if (header.includes(';base64')) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }

  return new Blob([decodeURIComponent(body)], { type: mimeType });
}

function sanitizeFilename(filename: string): string {
  const cleaned = filename.trim().replace(/[^a-zA-Z0-9._-]+/g, '-');
  return cleaned || `asset-${Date.now()}.png`;
}

function rowToAttachment(row: AttachmentRow): JournalAttachment {
  return {
    id: row.id,
    facePageNumber: row.face_page_number,
    kind: row.kind,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    rotation: row.rotation,
    zIndex: row.z_index,
    protrudeEdge: row.protrude_edge ?? null,
    mediaUrl: row.media_url ?? undefined,
    caption: row.caption ?? undefined,
    dateStamp: row.date_stamp ?? undefined,
    noteColor: row.note_color ?? undefined,
    clipFinish: row.clip_finish ?? undefined,
    hasStickerBorder: row.has_sticker_border,
    developedAt:
      typeof row.developed_at === 'number' && Number.isFinite(row.developed_at)
        ? row.developed_at
        : undefined,
    createdAt: row.created_at,
  };
}

function attachmentToRow(att: JournalAttachment, updatedAt: string): AttachmentRow {
  return {
    id: att.id,
    face_page_number: att.facePageNumber,
    kind: att.kind,
    x: att.x,
    y: att.y,
    width: att.width,
    height: att.height,
    rotation: att.rotation,
    z_index: att.zIndex,
    protrude_edge: att.protrudeEdge ?? null,
    media_url: att.mediaUrl ?? null,
    caption: att.caption ?? null,
    date_stamp: att.dateStamp ?? null,
    note_color: att.noteColor ?? null,
    clip_finish: att.clipFinish ?? null,
    has_sticker_border: Boolean(att.hasStickerBorder),
    developed_at:
      typeof att.developedAt === 'number' && Number.isFinite(att.developedAt)
        ? Math.round(att.developedAt)
        : null,
    created_at: att.createdAt || updatedAt,
    updated_at: updatedAt,
  };
}

function rowToSticker(row: StickerRow): JournalCustomSticker {
  return {
    id: row.id,
    label: row.label,
    imageUrl: row.image_url,
    hasBorder: row.has_border,
    createdAt: row.created_at,
  };
}

export async function loadJournalState(): Promise<JournalDesignState> {
  const client = await getSupabaseClient();
  if (client) {
    try {
      const [attRes, stickerRes, settingsRes] = await Promise.all([
        client
          .from('journal_attachments')
          .select('*')
          .order('face_page_number', { ascending: true })
          .order('z_index', { ascending: true }),
        client
          .from('journal_stickers')
          .select('*')
          .order('created_at', { ascending: true }),
        client
          .from('journal_settings')
          .select('*')
          .eq('id', 'default')
          .maybeSingle(),
      ]);

      if (!attRes.error && !stickerRes.error) {
        const attachments = ((attRes.data ?? []) as AttachmentRow[]).map(rowToAttachment);
        const customStickers = ((stickerRes.data ?? []) as StickerRow[]).map(rowToSticker);
        const settingsRow = !settingsRes.error
          ? (settingsRes.data as SettingsRow | null)
          : null;
        return {
          attachments,
          customStickers,
          sheetCount: clampSheetCount(settingsRow?.sheet_count),
          updatedAt: new Date().toISOString(),
        };
      }
    } catch {
      // Fall back to local cache if remote fetch fails
    }
  }

  return readLocalState();
}

export async function saveSheetCount(sheetCount: number): Promise<void> {
  const clamped = clampSheetCount(sheetCount);
  const nowIso = new Date().toISOString();
  const client = await getSupabaseClient();

  if (client) {
    const res = await client
      .from('journal_settings')
      .upsert(
        {
          id: 'default',
          sheet_count: clamped,
          updated_at: nowIso,
        },
        { onConflict: 'id' }
      );
    if (res.error) {
      throw new Error(res.error.message);
    }
    return;
  }

  const current = await readLocalState();
  await writeLocalState({
    ...current,
    sheetCount: clamped,
    updatedAt: nowIso,
  });
}

export async function saveAttachments(attachments: JournalAttachment[]): Promise<void> {
  const nowIso = new Date().toISOString();
  const client = await getSupabaseClient();

  if (client) {
    const existingRes = await client.from('journal_attachments').select('id');
    if (existingRes.error) {
      throw new Error(existingRes.error.message);
    }

    const nextIds = new Set(attachments.map((item) => item.id));
    const removedIds = ((existingRes.data ?? []) as Array<{ id: string }>)
      .map((row) => row.id)
      .filter((id) => !nextIds.has(id));

    if (removedIds.length > 0) {
      const delRes = await client
        .from('journal_attachments')
        .delete()
        .in('id', removedIds);
      if (delRes.error) {
        throw new Error(delRes.error.message);
      }
    }

    if (attachments.length > 0) {
      const rows = attachments.map((att) => attachmentToRow(att, nowIso));
      const upsertRes = await client
        .from('journal_attachments')
        .upsert(rows, { onConflict: 'id' });
      if (upsertRes.error) {
        throw new Error(upsertRes.error.message);
      }
    }
    return;
  }

  const current = await readLocalState();
  await writeLocalState({
    ...current,
    attachments,
    updatedAt: nowIso,
  });
}

export async function uploadMediaAsset(
  input: Blob | string,
  folder: 'photos' | 'stickers' | 'receipts',
  filename: string
): Promise<string> {
  const safeName = sanitizeFilename(filename);
  const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const assetKey = `${folder}/${uniqueSuffix}-${safeName}`;

  const client = await getSupabaseClient();
  if (client) {
    if (typeof input === 'string' && !input.startsWith('data:')) {
      return input;
    }

    const blob = typeof input === 'string' ? dataUrlToBlob(input) : input;
    const uploadRes = await client.storage
      .from(JOURNAL_MEDIA_BUCKET)
      .upload(assetKey, blob, {
        upsert: true,
        contentType: blob.type || undefined,
      });

    if (uploadRes.error) {
      throw new Error(uploadRes.error.message);
    }

    const { data } = client.storage.from(JOURNAL_MEDIA_BUCKET).getPublicUrl(assetKey);
    return data.publicUrl;
  }

  if (typeof input === 'string' && !input.startsWith('data:')) {
    return input;
  }

  const dataUrl = typeof input === 'string' ? input : await blobToDataUrl(input);
  const record: StoredMediaRecord = {
    key: assetKey,
    folder,
    filename: safeName,
    dataUrl,
    blob: typeof input === 'string' ? undefined : input,
    createdAt: new Date().toISOString(),
  };

  let storedInIdb = false;
  try {
    const db = await openJournalDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MEDIA, 'readwrite');
        tx.objectStore(STORE_MEDIA).put(record, assetKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB media write failed'));
      });
      storedInIdb = true;
    } finally {
      db.close();
    }
  } catch {
    // Fall back to localStorage below
  }

  if (!storedInIdb && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${LS_MEDIA_PREFIX}${assetKey}`, dataUrl);
    } catch {
      // Ignore storage quota errors; dataUrl still works in memory
    }
  }

  return dataUrl;
}

export async function saveCustomSticker(sticker: JournalCustomSticker): Promise<void> {
  const nowIso = new Date().toISOString();
  const client = await getSupabaseClient();

  if (client) {
    const row: StickerRow = {
      id: sticker.id,
      label: sticker.label,
      image_url: sticker.imageUrl,
      has_border: sticker.hasBorder,
      created_at: sticker.createdAt || nowIso,
    };
    const res = await client
      .from('journal_stickers')
      .upsert(row, { onConflict: 'id' });
    if (res.error) {
      throw new Error(res.error.message);
    }
    return;
  }

  const current = await readLocalState();
  const existingIdx = current.customStickers.findIndex((item) => item.id === sticker.id);
  const nextStickers =
    existingIdx >= 0
      ? current.customStickers.map((item, idx) => (idx === existingIdx ? sticker : item))
      : [...current.customStickers, sticker];

  await writeLocalState({
    ...current,
    customStickers: nextStickers,
    updatedAt: nowIso,
  });
}

export async function deleteCustomSticker(id: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const client = await getSupabaseClient();

  if (client) {
    const res = await client.from('journal_stickers').delete().eq('id', id);
    if (res.error) {
      throw new Error(res.error.message);
    }
    return;
  }

  const current = await readLocalState();
  await writeLocalState({
    ...current,
    customStickers: current.customStickers.filter((item) => item.id !== id),
    updatedAt: nowIso,
  });
}
