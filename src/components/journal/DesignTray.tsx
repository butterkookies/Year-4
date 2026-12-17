import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  Maximize2,
  Minimize2,
  Minus,
  Paperclip,
  Plus,
  Receipt,
  RotateCcw,
  RotateCw,
  Scissors,
  StickyNote,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { audioEngine } from '../../audio/audioEngine';
import { uploadMediaAsset } from '../../services/journalStore';
import type {
  JournalAttachment,
  JournalCustomSticker,
} from '../../types/journal';

export interface DesignTrayProps {
  leftPageNumber: number | null;
  rightPageNumber: number | null;
  sheetCount: number;
  attachments: JournalAttachment[];
  customStickers: JournalCustomSticker[];
  selectedAttachment: JournalAttachment | null;
  nextZIndex: number;
  saveStatus: 'idle' | 'saving' | 'saved' | 'error';
  storageMode: 'supabase' | 'indexeddb';
  onOpenCameraModal: () => void;
  onOpenStickerModal: () => void;
  onPlaceAttachment: (attachment: JournalAttachment) => void;
  onUpdateAttachment: (id: string, patch: Partial<JournalAttachment>) => void;
  onRemoveAttachment: (id: string) => void;
  onClearSelection: () => void;
  onDeleteCustomSticker: (id: string) => void;
  onChangeSheetCount: (nextCount: number, pruneLastSheet?: boolean) => void;
  onExitDesignMode: () => void;
  onAnnounce?: (message: string) => void;
}

type ActiveCreator = null | 'stickers' | 'sticky_note' | 'receipt' | 'clips' | 'caption';

const PASTEL_NOTES = [
  { label: 'Butter', hex: '#f5eac4' },
  { label: 'Blush', hex: '#f3d8cf' },
  { label: 'Sage', hex: '#dce7da' },
  { label: 'Mist', hex: '#d9e3ed' },
] as const;

const CLIP_FINISHES: Array<{ value: 'silver' | 'brass' | 'matte-black'; label: string }> = [
  { value: 'silver', label: 'Silver' },
  { value: 'brass', label: 'Brass' },
  { value: 'matte-black', label: 'Matte Black' },
];

const EDGE_CYCLE: Array<'top' | 'right' | 'bottom' | 'left' | null> = [
  null,
  'top',
  'right',
  'bottom',
  'left',
];

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatKindLabel(kind: JournalAttachment['kind']): string {
  switch (kind) {
    case 'polaroid':
      return 'Polaroid';
    case 'photo':
      return 'Photo';
    case 'sticker':
      return 'Sticker';
    case 'sticky_note':
      return 'Sticky Note';
    case 'receipt':
      return 'Receipt';
    case 'paperclip':
      return 'Paperclip';
    case 'binder_clip':
      return 'Binder Clip';
    case 'caption':
      return 'Caption';
  }
}

export function DesignTray({
  leftPageNumber,
  rightPageNumber,
  sheetCount,
  attachments,
  customStickers,
  selectedAttachment,
  nextZIndex,
  saveStatus,
  storageMode,
  onOpenCameraModal,
  onOpenStickerModal,
  onPlaceAttachment,
  onUpdateAttachment,
  onRemoveAttachment,
  onClearSelection,
  onDeleteCustomSticker,
  onChangeSheetCount,
  onExitDesignMode,
  onAnnounce,
}: DesignTrayProps) {
  const [activeCreator, setActiveCreator] = useState<ActiveCreator>(null);
  const [targetPage, setTargetPage] = useState<number | null>(
    rightPageNumber ?? leftPageNumber ?? null
  );

  // Sticky note creator state
  const [noteColor, setNoteColor] = useState<string>(PASTEL_NOTES[0].hex);
  const [noteText, setNoteText] = useState<string>('');

  // Receipt creator state
  const [receiptText, setReceiptText] = useState<string>('');
  const [isUploadingReceipt, setIsUploadingReceipt] = useState<boolean>(false);
  const receiptFileRef = useRef<HTMLInputElement | null>(null);

  // Clip creator state
  const [clipKind, setClipKind] = useState<'paperclip' | 'binder_clip'>('paperclip');
  const [clipFinish, setClipFinish] = useState<'silver' | 'brass' | 'matte-black'>('brass');
  const [clipEdge, setClipEdge] = useState<'top' | 'right' | 'bottom' | 'left' | null>('top');

  // Caption creator state
  const [captionText, setCaptionText] = useState<string>('');

  // Sheet removal confirmation when last sheet has items
  const [confirmRemoveCount, setConfirmRemoveCount] = useState<number | null>(null);

  // Inline caption/note edit inside Inspector
  const [editTextDraft, setEditTextDraft] = useState<string>('');

  useEffect(() => {
    setTargetPage((prev) => {
      if (prev !== null && (prev === leftPageNumber || prev === rightPageNumber)) {
        return prev;
      }
      return rightPageNumber ?? leftPageNumber ?? null;
    });
  }, [leftPageNumber, rightPageNumber]);

  useEffect(() => {
    if (selectedAttachment) {
      setEditTextDraft(selectedAttachment.caption ?? '');
      setActiveCreator(null);
    }
  }, [selectedAttachment?.id, selectedAttachment?.caption]);

  const hasOpenPages = leftPageNumber !== null || rightPageNumber !== null;

  const toggleCreator = (next: ActiveCreator) => {
    audioEngine.playMechanicalClick(0.96);
    setConfirmRemoveCount(null);
    setActiveCreator((cur) => (cur === next ? null : next));
  };

  const handlePlaceStickyNote = (e: FormEvent) => {
    e.preventDefault();
    if (targetPage === null) return;
    const text = noteText.trim() || 'A quiet note for year four.';
    onPlaceAttachment({
      id: createId('note'),
      facePageNumber: targetPage,
      kind: 'sticky_note',
      x: 0.5,
      y: 0.5,
      width: 0.34,
      height: 0.27,
      rotation: Math.round((Math.random() * 6 - 3) * 10) / 10,
      zIndex: nextZIndex,
      noteColor,
      caption: text,
      protrudeEdge: null,
      createdAt: new Date().toISOString(),
    });
    audioEngine.playPaperTurn(0.85);
    setNoteText('');
    setActiveCreator(null);
    onAnnounce?.(`Placed sticky note on Page ${targetPage}.`);
  };

  const handlePlaceReceiptText = (e: FormEvent) => {
    e.preventDefault();
    if (targetPage === null) return;
    const slip =
      receiptText.trim() ||
      'CAFE NO. 04 · 14:20\n2x MATCHA LATTE\n1x ALMOND CROISSANT\nTHANK YOU · YEAR 4';
    onPlaceAttachment({
      id: createId('receipt'),
      facePageNumber: targetPage,
      kind: 'receipt',
      x: 0.5,
      y: 0.5,
      width: 0.32,
      height: 0.52,
      rotation: Math.round((Math.random() * 5 - 2.5) * 10) / 10,
      zIndex: nextZIndex,
      caption: slip,
      createdAt: new Date().toISOString(),
    });
    audioEngine.playPaperTurn(0.88);
    setReceiptText('');
    setActiveCreator(null);
    onAnnounce?.(`Placed receipt slip on Page ${targetPage}.`);
  };

  const handleReceiptImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || targetPage === null) return;

    setIsUploadingReceipt(true);
    try {
      const id = createId('receipt');
      const mediaUrl = await uploadMediaAsset(file, 'receipts', `${id}-${file.name}`);
      onPlaceAttachment({
        id,
        facePageNumber: targetPage,
        kind: 'receipt',
        x: 0.5,
        y: 0.5,
        width: 0.33,
        height: 0.52,
        rotation: Math.round((Math.random() * 4 - 2) * 10) / 10,
        zIndex: nextZIndex,
        mediaUrl,
        createdAt: new Date().toISOString(),
      });
      audioEngine.playPaperTurn(0.88);
      setActiveCreator(null);
      onAnnounce?.(`Placed uploaded receipt on Page ${targetPage}.`);
    } finally {
      setIsUploadingReceipt(false);
    }
  };

  const handlePlaceClip = () => {
    if (targetPage === null) return;
    const isLeft = targetPage === leftPageNumber;
    const defaultX =
      clipEdge === 'left'
        ? 0.05
        : clipEdge === 'right'
          ? 0.95
          : isLeft
            ? 0.28
            : 0.72;
    const defaultY =
      clipEdge === 'top' ? 0.05 : clipEdge === 'bottom' ? 0.95 : 0.24;

    onPlaceAttachment({
      id: createId(clipKind),
      facePageNumber: targetPage,
      kind: clipKind,
      x: defaultX,
      y: defaultY,
      width: clipKind === 'paperclip' ? 0.11 : 0.14,
      height: clipKind === 'paperclip' ? 0.18 : 0.14,
      rotation: 0,
      zIndex: nextZIndex,
      clipFinish,
      protrudeEdge: clipEdge,
      createdAt: new Date().toISOString(),
    });
    audioEngine.playMechanicalClick(1.12);
    setActiveCreator(null);
    onAnnounce?.(`Attached ${formatKindLabel(clipKind)} to Page ${targetPage}.`);
  };

  const handlePlaceCaption = (e: FormEvent) => {
    e.preventDefault();
    if (targetPage === null) return;
    const text = captionText.trim();
    if (!text) return;

    onPlaceAttachment({
      id: createId('caption'),
      facePageNumber: targetPage,
      kind: 'caption',
      x: 0.5,
      y: 0.78,
      width: 0.64,
      height: 0.12,
      rotation: 0,
      zIndex: nextZIndex,
      caption: text,
      createdAt: new Date().toISOString(),
    });
    audioEngine.playPaperTurn(0.75);
    setCaptionText('');
    setActiveCreator(null);
    onAnnounce?.(`Added caption to Page ${targetPage}.`);
  };

  const handlePlaceSavedSticker = (sticker: JournalCustomSticker) => {
    if (targetPage === null) return;
    onPlaceAttachment({
      id: createId('sticker'),
      facePageNumber: targetPage,
      kind: 'sticker',
      x: 0.5,
      y: 0.5,
      width: 0.28,
      height: 0.28,
      rotation: Math.round((Math.random() * 8 - 4) * 10) / 10,
      zIndex: nextZIndex,
      mediaUrl: sticker.imageUrl,
      hasStickerBorder: sticker.hasBorder,
      createdAt: new Date().toISOString(),
    });
    audioEngine.playPaperTurn(0.9);
    setActiveCreator(null);
    onAnnounce?.(`Placed sticker "${sticker.label}" on Page ${targetPage}.`);
  };

  const handleDecrementSheet = () => {
    if (sheetCount <= 2) return;
    const lastFront = sheetCount * 2 - 1;
    const lastBack = sheetCount * 2;
    const affected = attachments.filter(
      (a) => a.facePageNumber === lastFront || a.facePageNumber === lastBack
    );
    if (affected.length > 0) {
      setConfirmRemoveCount(affected.length);
      return;
    }
    audioEngine.playMechanicalClick(0.9);
    onChangeSheetCount(sheetCount - 1, false);
  };

  const handleIncrementSheet = () => {
    if (sheetCount >= 24) return;
    setConfirmRemoveCount(null);
    audioEngine.playMechanicalClick(1.06);
    onChangeSheetCount(sheetCount + 1, false);
  };

  const handleScaleSelected = (factor: number) => {
    if (!selectedAttachment) return;
    const nextW = Math.max(0.07, Math.min(0.86, selectedAttachment.width * factor));
    const ratio = nextW / Math.max(0.01, selectedAttachment.width);
    const nextH = Math.max(0.06, Math.min(0.88, selectedAttachment.height * ratio));
    onUpdateAttachment(selectedAttachment.id, {
      width: Math.round(nextW * 1000) / 1000,
      height: Math.round(nextH * 1000) / 1000,
    });
  };

  const handleCycleProtrudeEdge = () => {
    if (!selectedAttachment) return;
    const current = selectedAttachment.protrudeEdge ?? null;
    const idx = EDGE_CYCLE.indexOf(current);
    const next = EDGE_CYCLE[(idx + 1) % EDGE_CYCLE.length];
    const patch: Partial<JournalAttachment> = { protrudeEdge: next };
    if (next === 'top') patch.y = 0.05;
    if (next === 'bottom') patch.y = 0.95;
    if (next === 'left') patch.x = 0.05;
    if (next === 'right') patch.x = 0.95;
    onUpdateAttachment(selectedAttachment.id, patch);
    audioEngine.playMechanicalClick(1.02);
  };

  const handleSaveInlineText = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedAttachment) return;
    onUpdateAttachment(selectedAttachment.id, {
      caption: editTextDraft.trim() || undefined,
    });
    audioEngine.playMechanicalClick(1.0);
  };

  const supportsTextEdit =
    selectedAttachment &&
    (selectedAttachment.kind === 'polaroid' ||
      selectedAttachment.kind === 'photo' ||
      selectedAttachment.kind === 'sticky_note' ||
      selectedAttachment.kind === 'receipt' ||
      selectedAttachment.kind === 'caption');

  const supportsEdgeClip =
    selectedAttachment &&
    (selectedAttachment.kind === 'paperclip' ||
      selectedAttachment.kind === 'binder_clip' ||
      selectedAttachment.kind === 'sticky_note');

  const saveLabel =
    saveStatus === 'saving'
      ? 'Saving…'
      : saveStatus === 'error'
        ? 'Save error'
        : storageMode === 'supabase'
          ? 'Saved · Cloud'
          : 'Saved · Local';

  return (
    <div className="journal-design-tray" role="region" aria-label="Journal Design Studio">
      {/* Top Row: Status + Sheet Controls + Exit */}
      <div className="journal-design-tray__meta">
        <span className={`journal-save-badge is-${saveStatus}`}>{saveLabel}</span>

        <div className="journal-sheet-stepper" aria-label="Journal sheet count">
          <button
            type="button"
            className="journal-sheet-stepper__btn"
            onClick={handleDecrementSheet}
            disabled={sheetCount <= 2}
            aria-label="Remove last sheet"
            title="Remove last sheet"
          >
            <Minus size={12} aria-hidden="true" />
          </button>
          <span className="journal-sheet-stepper__label">
            {sheetCount} sheets · {sheetCount * 2}p
          </span>
          <button
            type="button"
            className="journal-sheet-stepper__btn"
            onClick={handleIncrementSheet}
            disabled={sheetCount >= 24}
            aria-label="Add sheet"
            title="Add sheet"
          >
            <Plus size={12} aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          className="journal-design-tray__exit"
          onClick={onExitDesignMode}
          aria-label="Exit Design Studio"
        >
          Done
        </button>
      </div>

      {confirmRemoveCount !== null && (
        <div className="journal-confirm-banner" role="alert">
          <span>
            Last sheet has {confirmRemoveCount} item{confirmRemoveCount > 1 ? 's' : ''}. Remove
            sheet &amp; items?
          </span>
          <div className="journal-confirm-banner__actions">
            <button
              type="button"
              className="journal-mini-btn"
              onClick={() => setConfirmRemoveCount(null)}
            >
              Keep
            </button>
            <button
              type="button"
              className="journal-mini-btn journal-mini-btn--danger"
              onClick={() => {
                setConfirmRemoveCount(null);
                audioEngine.playMechanicalClick(0.85);
                onChangeSheetCount(sheetCount - 1, true);
              }}
            >
              Remove
            </button>
          </div>
        </div>
      )}

      {/* Selected Attachment Inspector */}
      {selectedAttachment && (
        <div className="journal-inspector" aria-label="Selected item inspector">
          <div className="journal-inspector__head">
            <span className="journal-inspector__title">
              {formatKindLabel(selectedAttachment.kind)} · Page {selectedAttachment.facePageNumber}
            </span>
            <button
              type="button"
              className="journal-mini-btn"
              onClick={onClearSelection}
              aria-label="Clear selection"
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>

          <div className="journal-inspector__actions">
            <button
              type="button"
              className="journal-mini-btn"
              onClick={() =>
                onUpdateAttachment(selectedAttachment.id, {
                  rotation: selectedAttachment.rotation - 15,
                })
              }
              aria-label="Rotate left 15 degrees"
            >
              <RotateCcw size={12} aria-hidden="true" />
              -15°
            </button>
            <button
              type="button"
              className="journal-mini-btn"
              onClick={() =>
                onUpdateAttachment(selectedAttachment.id, {
                  rotation: selectedAttachment.rotation + 15,
                })
              }
              aria-label="Rotate right 15 degrees"
            >
              <RotateCw size={12} aria-hidden="true" />
              +15°
            </button>
            <button
              type="button"
              className="journal-mini-btn"
              onClick={() => handleScaleSelected(0.88)}
              aria-label="Make smaller"
            >
              <Minimize2 size={12} aria-hidden="true" />
              Smaller
            </button>
            <button
              type="button"
              className="journal-mini-btn"
              onClick={() => handleScaleSelected(1.14)}
              aria-label="Make larger"
            >
              <Maximize2 size={12} aria-hidden="true" />
              Larger
            </button>
            <button
              type="button"
              className="journal-mini-btn"
              onClick={() =>
                onUpdateAttachment(selectedAttachment.id, {
                  zIndex: selectedAttachment.zIndex + 1,
                })
              }
              aria-label="Bring forward"
            >
              <ArrowUp size={12} aria-hidden="true" />
              Fwd
            </button>
            <button
              type="button"
              className="journal-mini-btn"
              onClick={() =>
                onUpdateAttachment(selectedAttachment.id, {
                  zIndex: Math.max(1, selectedAttachment.zIndex - 1),
                })
              }
              aria-label="Send backward"
            >
              <ArrowDown size={12} aria-hidden="true" />
              Back
            </button>
            {supportsEdgeClip && (
              <button
                type="button"
                className="journal-mini-btn"
                onClick={handleCycleProtrudeEdge}
                aria-label="Cycle edge clip position"
              >
                Edge: {selectedAttachment.protrudeEdge ?? 'none'}
              </button>
            )}
            <button
              type="button"
              className="journal-mini-btn journal-mini-btn--danger"
              onClick={() => onRemoveAttachment(selectedAttachment.id)}
              aria-label="Remove item"
            >
              <Trash2 size={12} aria-hidden="true" />
              Remove
            </button>
          </div>

          {supportsTextEdit && (
            <form className="journal-inspector__text-form" onSubmit={handleSaveInlineText}>
              <input
                type="text"
                className="journal-field__input"
                value={editTextDraft}
                onChange={(e) => setEditTextDraft(e.target.value)}
                placeholder="Edit caption or note…"
                aria-label="Edit caption or note"
              />
              <button type="submit" className="journal-mini-btn">
                <Check size={12} aria-hidden="true" />
                Apply
              </button>
            </form>
          )}
        </div>
      )}

      {/* Sub-Creator Drawer */}
      {activeCreator && (
        <div className="journal-subdrawer">
          <div className="journal-subdrawer__page-row">
            <span className="journal-field__label">Page:</span>
            {hasOpenPages ? (
              <div className="journal-segmented journal-segmented--compact">
                <button
                  type="button"
                  disabled={leftPageNumber === null}
                  aria-pressed={targetPage !== null && targetPage === leftPageNumber}
                  onClick={() => setTargetPage(leftPageNumber)}
                >
                  {leftPageNumber !== null ? `L · ${leftPageNumber}` : 'L —'}
                </button>
                <button
                  type="button"
                  disabled={rightPageNumber === null}
                  aria-pressed={targetPage !== null && targetPage === rightPageNumber}
                  onClick={() => setTargetPage(rightPageNumber)}
                >
                  {rightPageNumber !== null ? `R · ${rightPageNumber}` : 'R —'}
                </button>
              </div>
            ) : (
              <span className="journal-field__hint">Open any spread first</span>
            )}
            <button
              type="button"
              className="journal-mini-btn"
              onClick={() => setActiveCreator(null)}
              aria-label="Close drawer"
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>

          {activeCreator === 'stickers' && (
            <div className="journal-subdrawer__body">
              <div className="journal-subdrawer__row">
                <button
                  type="button"
                  className="journal-btn journal-btn--ghost"
                  onClick={() => {
                    setActiveCreator(null);
                    onOpenStickerModal();
                  }}
                >
                  <Scissors size={14} aria-hidden="true" />
                  New Cutout Sticker
                </button>
              </div>
              {customStickers.length > 0 ? (
                <div className="journal-sticker-library" role="list" aria-label="Saved stickers">
                  {customStickers.map((sticker) => (
                    <div key={sticker.id} className="journal-sticker-chip" role="listitem">
                      <button
                        type="button"
                        className="journal-sticker-chip__place"
                        disabled={targetPage === null}
                        onClick={() => handlePlaceSavedSticker(sticker)}
                        title={`Place "${sticker.label}"`}
                      >
                        <img src={sticker.imageUrl} alt={sticker.label} />
                        <span>{sticker.label}</span>
                      </button>
                      <button
                        type="button"
                        className="journal-sticker-chip__del"
                        onClick={() => onDeleteCustomSticker(sticker.id)}
                        aria-label={`Delete sticker ${sticker.label}`}
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="journal-field__hint">
                  No saved cutouts yet — lift a sticker from any photo!
                </p>
              )}
            </div>
          )}

          {activeCreator === 'sticky_note' && (
            <form className="journal-subdrawer__body" onSubmit={handlePlaceStickyNote}>
              <div className="journal-swatch-row">
                {PASTEL_NOTES.map((swatch) => (
                  <button
                    key={swatch.hex}
                    type="button"
                    className={`journal-swatch ${noteColor === swatch.hex ? 'is-selected' : ''}`}
                    style={{ backgroundColor: swatch.hex }}
                    aria-label={swatch.label}
                    aria-pressed={noteColor === swatch.hex}
                    onClick={() => setNoteColor(swatch.hex)}
                  />
                ))}
              </div>
              <div className="journal-subdrawer__row">
                <input
                  type="text"
                  maxLength={90}
                  className="journal-field__input"
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Write sticky note…"
                />
                <button type="submit" className="journal-mini-btn" disabled={targetPage === null}>
                  Add Note
                </button>
              </div>
            </form>
          )}

          {activeCreator === 'receipt' && (
            <div className="journal-subdrawer__body">
              <input
                ref={receiptFileRef}
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => void handleReceiptImageUpload(e)}
              />
              <form className="journal-subdrawer__row" onSubmit={handlePlaceReceiptText}>
                <input
                  type="text"
                  maxLength={140}
                  className="journal-field__input"
                  value={receiptText}
                  onChange={(e) => setReceiptText(e.target.value)}
                  placeholder="Slip text (or upload receipt photo)…"
                />
                <button type="submit" className="journal-mini-btn" disabled={targetPage === null}>
                  Add Slip
                </button>
                <button
                  type="button"
                  className="journal-mini-btn"
                  disabled={targetPage === null || isUploadingReceipt}
                  onClick={() => receiptFileRef.current?.click()}
                >
                  <Upload size={12} aria-hidden="true" />
                  {isUploadingReceipt ? '…' : 'Photo'}
                </button>
              </form>
            </div>
          )}

          {activeCreator === 'clips' && (
            <div className="journal-subdrawer__body">
              <div className="journal-subdrawer__row">
                <div className="journal-segmented journal-segmented--compact">
                  <button
                    type="button"
                    aria-pressed={clipKind === 'paperclip'}
                    onClick={() => setClipKind('paperclip')}
                  >
                    Paperclip
                  </button>
                  <button
                    type="button"
                    aria-pressed={clipKind === 'binder_clip'}
                    onClick={() => setClipKind('binder_clip')}
                  >
                    Binder Clip
                  </button>
                </div>

                <div className="journal-segmented journal-segmented--compact">
                  {CLIP_FINISHES.map((fin) => (
                    <button
                      key={fin.value}
                      type="button"
                      aria-pressed={clipFinish === fin.value}
                      onClick={() => setClipFinish(fin.value)}
                    >
                      {fin.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="journal-subdrawer__row">
                <div className="journal-segmented journal-segmented--compact">
                  {(['top', 'right', 'left', null] as const).map((edge) => (
                    <button
                      key={String(edge)}
                      type="button"
                      aria-pressed={clipEdge === edge}
                      onClick={() => setClipEdge(edge)}
                    >
                      {edge ? `Edge: ${edge}` : 'On Page'}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="journal-mini-btn"
                  disabled={targetPage === null}
                  onClick={handlePlaceClip}
                >
                  Attach Clip
                </button>
              </div>
            </div>
          )}

          {activeCreator === 'caption' && (
            <form className="journal-subdrawer__body" onSubmit={handlePlaceCaption}>
              <div className="journal-subdrawer__row">
                <input
                  type="text"
                  maxLength={72}
                  className="journal-field__input"
                  value={captionText}
                  onChange={(e) => setCaptionText(e.target.value)}
                  placeholder="Type a caption directly on the page…"
                />
                <button
                  type="submit"
                  className="journal-mini-btn"
                  disabled={targetPage === null || !captionText.trim()}
                >
                  Place Text
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Primary Creator Pills */}
      <div className="journal-creator-strip" role="group" aria-label="Add items to journal">
        <button
          type="button"
          className="journal-creator-btn"
          disabled={!hasOpenPages}
          onClick={() => {
            setActiveCreator(null);
            onOpenCameraModal();
          }}
        >
          <Camera size={14} aria-hidden="true" />
          <span>Photo</span>
        </button>

        <button
          type="button"
          className={`journal-creator-btn ${activeCreator === 'stickers' ? 'is-active' : ''}`}
          aria-expanded={activeCreator === 'stickers'}
          onClick={() => toggleCreator('stickers')}
        >
          <Scissors size={14} aria-hidden="true" />
          <span>Sticker</span>
        </button>

        <button
          type="button"
          className={`journal-creator-btn ${activeCreator === 'sticky_note' ? 'is-active' : ''}`}
          aria-expanded={activeCreator === 'sticky_note'}
          onClick={() => toggleCreator('sticky_note')}
        >
          <StickyNote size={14} aria-hidden="true" />
          <span>Note</span>
        </button>

        <button
          type="button"
          className={`journal-creator-btn ${activeCreator === 'receipt' ? 'is-active' : ''}`}
          aria-expanded={activeCreator === 'receipt'}
          onClick={() => toggleCreator('receipt')}
        >
          <Receipt size={14} aria-hidden="true" />
          <span>Receipt</span>
        </button>

        <button
          type="button"
          className={`journal-creator-btn ${activeCreator === 'clips' ? 'is-active' : ''}`}
          aria-expanded={activeCreator === 'clips'}
          onClick={() => toggleCreator('clips')}
        >
          <Paperclip size={14} aria-hidden="true" />
          <span>Clip</span>
        </button>

        <button
          type="button"
          className={`journal-creator-btn ${activeCreator === 'caption' ? 'is-active' : ''}`}
          aria-expanded={activeCreator === 'caption'}
          onClick={() => toggleCreator('caption')}
        >
          <Type size={14} aria-hidden="true" />
          <span>Caption</span>
        </button>
      </div>
    </div>
  );
}
