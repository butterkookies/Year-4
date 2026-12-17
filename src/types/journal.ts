export type PageId = 1 | 2 | 3;

export interface PageMeta {
  id: PageId;
  number: string;
  title: string;
  kicker: string;
}

export const PAGE_META: Record<PageId, PageMeta> = {
  1: { id: 1, number: '01', title: 'Journal', kicker: 'Four Years Together' },
  2: { id: 2, number: '02', title: 'Tapes', kicker: 'Original Songs · Side A' },
  3: { id: 3, number: '03', title: 'Photobooth', kicker: 'Two Devices · One Frame' },
};

export const PAGE_IDS: PageId[] = [1, 2, 3];

export type ChapterIndex = 0 | 1 | 2 | 3;

export const CHAPTER_LABELS: Record<ChapterIndex, string> = {
  0: 'I · Year 1',
  1: 'II · Year 2',
  2: 'III · Year 3',
  3: 'IV · Year 4',
};

export interface JournalPageSpec {
  pageNumber: number;
  filename: string;
  src: string;
  side: 'left' | 'right';
  chapter: ChapterIndex;
  chapterLabel: string;
  title: string;
  date: string;
  note: string;
  alt: string;
  paletteTone?: string;
}

export interface JournalSpread {
  id: string;
  spreadIndex: number;
  chapter: ChapterIndex;
  chapterLabel: string;
  left: JournalPageSpec;
  right: JournalPageSpec;
}

export interface MemoryItem {
  id: string;
  chapter: ChapterIndex;
  chapterLabel: string;
  date: string;
  title: string;
  note: string;
  type: 'photo' | 'video';
  src?: string;
  aspect?: string;
  paletteTone?: string;
}

export interface TapeTrack {
  id: string;
  number: string;
  title: string;
  subtitle: string;
  duration: string;
  audioUrl?: string;
  chordPreset: number;
}

export type BoothMode = 'realtime' | 'async';

export interface MemoriesPageProps {
  onAnnounce?: (message: string) => void;
}

export interface MixtapePageProps {
  onAnnounce?: (message: string) => void;
}

export interface PhotoboothPageProps {
  initialRoomCode?: string;
  onAnnounce?: (message: string) => void;
}

export type JournalViewMode = 'turn' | 'fan';

export type JournalAttachmentKind =
  | 'polaroid'
  | 'photo'
  | 'sticker'
  | 'sticky_note'
  | 'receipt'
  | 'paperclip'
  | 'binder_clip'
  | 'caption';

export interface JournalAttachment {
  id: string;
  facePageNumber: number;
  kind: JournalAttachmentKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  protrudeEdge?: 'top' | 'right' | 'bottom' | 'left' | null;
  mediaUrl?: string;
  caption?: string;
  dateStamp?: string;
  noteColor?: string;
  clipFinish?: 'silver' | 'brass' | 'matte-black';
  hasStickerBorder?: boolean;
  developedAt?: number;
  createdAt: string;
}

export interface JournalCustomSticker {
  id: string;
  label: string;
  imageUrl: string;
  hasBorder: boolean;
  createdAt: string;
}

export interface JournalDesignState {
  attachments: JournalAttachment[];
  customStickers: JournalCustomSticker[];
  sheetCount?: number;
  updatedAt: string;
}
