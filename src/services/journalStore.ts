import { JOURNAL_SHEET_COUNT } from '../data/journalBook';
import type {
  JournalAttachment,
  JournalCustomSticker,
  JournalDesignState,
} from '../types/journal';

const EDIT_PASSCODE = (import.meta.env.VITE_JOURNAL_EDIT_PASSCODE ?? '').trim() || 'year4';
const EDIT_UNLOCK_STORAGE_KEY = 'year4:journal-edit-unlocked';

const IDB_NAME = 'year4-journal-db';
const IDB_VERSION = 1;
const STORE_STATE = 'journal_state';
const STORE_MEDIA = 'media_blobs';
const STATE_RECORD_KEY = 'current';
const LS_STATE_KEY = 'year4:journal-design-state';
const LS_MEDIA_PREFIX = 'year4:journal-media:';

interface StoredMediaRecord {
  key: string;
  folder: 'photos' | 'stickers' | 'receipts';
  filename: string;
  dataUrl: string;
  blob?: Blob;
  createdAt: string;
}

export function getStorageMode(): 'indexeddb' {
  return 'indexeddb';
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

function sanitizeFilename(filename: string): string {
  const cleaned = filename.trim().replace(/[^a-zA-Z0-9._-]+/g, '-');
  return cleaned || `asset-${Date.now()}.png`;
}

export async function loadJournalState(): Promise<JournalDesignState> {
  return readLocalState();
}

export async function saveSheetCount(sheetCount: number): Promise<void> {
  const clamped = clampSheetCount(sheetCount);
  const current = await readLocalState();
  await writeLocalState({
    ...current,
    sheetCount: clamped,
    updatedAt: new Date().toISOString(),
  });
}

export async function saveAttachments(attachments: JournalAttachment[]): Promise<void> {
  const current = await readLocalState();
  await writeLocalState({
    ...current,
    attachments,
    updatedAt: new Date().toISOString(),
  });
}

export async function uploadMediaAsset(
  input: Blob | string,
  folder: 'photos' | 'stickers' | 'receipts',
  filename: string
): Promise<string> {
  if (typeof input === 'string' && !input.startsWith('data:')) {
    return input;
  }

  const safeName = sanitizeFilename(filename);
  const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const assetKey = `${folder}/${uniqueSuffix}-${safeName}`;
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
  const current = await readLocalState();
  const existingIdx = current.customStickers.findIndex((item) => item.id === sticker.id);
  const nextStickers =
    existingIdx >= 0
      ? current.customStickers.map((item, idx) => (idx === existingIdx ? sticker : item))
      : [...current.customStickers, sticker];

  await writeLocalState({
    ...current,
    customStickers: nextStickers,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteCustomSticker(id: string): Promise<void> {
  const current = await readLocalState();
  await writeLocalState({
    ...current,
    customStickers: current.customStickers.filter((item) => item.id !== id),
    updatedAt: new Date().toISOString(),
  });
}
