import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { BookOpen, Layers, Lock, Unlock, X } from 'lucide-react';
import { audioEngine } from '../audio/audioEngine';
import { CameraCaptureModal } from '../components/journal/CameraCaptureModal';
import { DesignTray } from '../components/journal/DesignTray';
import { StickerCutoutModal } from '../components/journal/StickerCutoutModal';
import { LeatherJournal3D } from '../components/three/LeatherJournal3D';
import { JOURNAL_SHEET_COUNT } from '../data/journalBook';
import {
  deleteCustomSticker,
  getStorageMode,
  isEditUnlocked,
  loadJournalState,
  lockEditMode,
  saveAttachments,
  saveSheetCount,
  verifyEditPasscode,
} from '../services/journalStore';
import type {
  JournalAttachment,
  JournalCustomSticker,
  JournalViewMode,
  MemoriesPageProps,
} from '../types/journal';
import './MemoriesPage.css';

export function MemoriesPage({ onAnnounce }: MemoriesPageProps) {
  const [mode, setMode] = useState<JournalViewMode>('turn');
  const [bookStep, setBookStep] = useState<number>(0);
  const [totalSteps, setTotalSteps] = useState<number>(JOURNAL_SHEET_COUNT + 2);
  const [closeRequestNonce, setCloseRequestNonce] = useState<number>(0);

  // Active spread face numbers reported by LeatherJournal3D
  const [leftPageNumber, setLeftPageNumber] = useState<number | null>(null);
  const [rightPageNumber, setRightPageNumber] = useState<number | null>(null);

  // Phase 2 Design Studio state
  const [sheetCount, setSheetCount] = useState<number>(JOURNAL_SHEET_COUNT);
  const [attachments, setAttachments] = useState<JournalAttachment[]>([]);
  const [customStickers, setCustomStickers] = useState<JournalCustomSticker[]>([]);
  const [selectedAttachmentId, setSelectedAttachmentId] = useState<string | null>(null);
  const [designMode, setDesignMode] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const [isCameraModalOpen, setIsCameraModalOpen] = useState<boolean>(false);
  const [isStickerModalOpen, setIsStickerModalOpen] = useState<boolean>(false);

  const [isDesignPopoverOpen, setIsDesignPopoverOpen] = useState<boolean>(false);
  const [isUnlocked, setIsUnlocked] = useState<boolean>(() => isEditUnlocked());
  const [passcodeInput, setPasscodeInput] = useState<string>('');
  const [passcodeError, setPasscodeError] = useState<string | null>(null);

  const hudRef = useRef<HTMLDivElement | null>(null);
  const passcodeInputRef = useRef<HTMLInputElement | null>(null);
  const hydratedRef = useRef<boolean>(false);
  const saveTimerRef = useRef<number | null>(null);
  const prevSpreadRef = useRef<{ left: number | null; right: number | null }>({
    left: null,
    right: null,
  });
  const storageMode = getStorageMode();

  // Hydrate persisted attachments, custom stickers, and sheetCount on mount
  useEffect(() => {
    let active = true;
    void loadJournalState()
      .then((state) => {
        if (!active) return;
        setAttachments(state.attachments);
        setCustomStickers(state.customStickers);
        if (typeof state.sheetCount === 'number' && Number.isFinite(state.sheetCount)) {
          setSheetCount(Math.max(2, Math.min(24, Math.round(state.sheetCount))));
        }
        hydratedRef.current = true;
        setSaveStatus('saved');
      })
      .catch(() => {
        if (!active) return;
        hydratedRef.current = true;
        setSaveStatus('error');
      });

    return () => {
      active = false;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  // Debounced attachment auto-save (~350ms)
  const scheduleAttachmentSave = useCallback((nextAttachments: JournalAttachment[]) => {
    if (!hydratedRef.current) return;
    setSaveStatus('saving');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void saveAttachments(nextAttachments)
        .then(() => setSaveStatus('saved'))
        .catch(() => setSaveStatus('error'));
    }, 350);
  }, []);

  const handleModeChange = useCallback(
    (nextMode: JournalViewMode) => {
      setMode((prev) => {
        if (prev === nextMode) return prev;
        if (nextMode === 'fan') {
          setSelectedAttachmentId(null);
        }
        onAnnounce?.(
          nextMode === 'fan'
            ? 'Fan-out view. Drag to orbit, click any page to open.'
            : 'Page-turn view.'
        );
        return nextMode;
      });
    },
    [onAnnounce]
  );

  const handleBookStepChange = useCallback((step: number, total: number) => {
    setBookStep(step);
    setTotalSteps(total);
  }, []);

  const handleActiveSpreadChange = useCallback(
    (left: number | null, right: number | null) => {
      const prev = prevSpreadRef.current;
      if (prev.left !== left || prev.right !== right) {
        prevSpreadRef.current = { left, right };
        setLeftPageNumber(left);
        setRightPageNumber(right);
        setSelectedAttachmentId(null);
      }
    },
    []
  );

  const handleSelectMode = (nextMode: JournalViewMode) => {
    if (mode === nextMode) return;
    audioEngine.playMechanicalClick(nextMode === 'fan' ? 1.04 : 0.94);
    if (nextMode === 'fan' && designMode) {
      setDesignMode(false);
    }
    handleModeChange(nextMode);
  };

  const handleCloseJournal = () => {
    if (mode === 'turn' && bookStep === 0) return;
    audioEngine.playMechanicalClick(0.88);
    setSelectedAttachmentId(null);
    setCloseRequestNonce((n) => n + 1);
    onAnnounce?.('Closing journal.');
  };

  const enterDesignMode = useCallback(() => {
    if (mode === 'fan') {
      setMode('turn');
    }
    setDesignMode(true);
    setIsDesignPopoverOpen(false);
  }, [mode]);

  const handleToggleDesignButton = () => {
    audioEngine.playMechanicalClick(0.98);
    if (!isUnlocked) {
      setIsDesignPopoverOpen((open) => !open);
      setPasscodeError(null);
      return;
    }

    if (designMode) {
      setDesignMode(false);
      setSelectedAttachmentId(null);
      onAnnounce?.('Exited Design Studio.');
    } else {
      enterDesignMode();
      onAnnounce?.('Entered Design Studio.');
    }
  };

  const handleVerifyPasscode = (e: FormEvent) => {
    e.preventDefault();
    const ok = verifyEditPasscode(passcodeInput);
    if (ok) {
      audioEngine.playMechanicalClick(1.1);
      setIsUnlocked(true);
      setPasscodeInput('');
      setPasscodeError(null);
      enterDesignMode();
      onAnnounce?.('Design Mode unlocked.');
    } else {
      audioEngine.playMechanicalClick(0.75);
      setPasscodeError('Incorrect passcode');
      onAnnounce?.('Incorrect passcode.');
    }
  };

  const handleLockDesign = () => {
    audioEngine.playMechanicalClick(0.9);
    lockEditMode();
    setIsUnlocked(false);
    setDesignMode(false);
    setSelectedAttachmentId(null);
    setIsDesignPopoverOpen(false);
    setPasscodeError(null);
    onAnnounce?.('Design Mode locked.');
  };

  // Attachment mutations
  const handlePlaceAttachment = useCallback(
    (attachment: JournalAttachment) => {
      setAttachments((prev) => {
        const next = [...prev, attachment];
        scheduleAttachmentSave(next);
        return next;
      });
      setSelectedAttachmentId(attachment.id);
    },
    [scheduleAttachmentSave]
  );

  const handleUpdateAttachment = useCallback(
    (id: string, patch: Partial<JournalAttachment>) => {
      setAttachments((prev) => {
        const next = prev.map((item) => (item.id === id ? { ...item, ...patch } : item));
        scheduleAttachmentSave(next);
        return next;
      });
    },
    [scheduleAttachmentSave]
  );

  const handleRemoveAttachment = useCallback(
    (id: string) => {
      audioEngine.playMechanicalClick(0.86);
      setAttachments((prev) => {
        const next = prev.filter((item) => item.id !== id);
        scheduleAttachmentSave(next);
        return next;
      });
      setSelectedAttachmentId((cur) => (cur === id ? null : cur));
      onAnnounce?.('Removed item from journal.');
    },
    [onAnnounce, scheduleAttachmentSave]
  );

  const handleStickerCreated = useCallback((sticker: JournalCustomSticker) => {
    setCustomStickers((prev) => [sticker, ...prev]);
  }, []);

  const handleDeleteCustomSticker = useCallback((id: string) => {
    audioEngine.playMechanicalClick(0.86);
    setCustomStickers((prev) => prev.filter((s) => s.id !== id));
    void deleteCustomSticker(id).catch(() => undefined);
  }, []);

  const handleChangeSheetCount = useCallback(
    (nextCount: number, pruneLastSheet = false) => {
      const clamped = Math.max(2, Math.min(24, Math.round(nextCount)));
      const maxPage = clamped * 2;

      setSheetCount(clamped);
      setSaveStatus('saving');
      void saveSheetCount(clamped)
        .then(() => setSaveStatus('saved'))
        .catch(() => setSaveStatus('error'));

      if (pruneLastSheet) {
        setAttachments((prev) => {
          const next = prev.filter((att) => att.facePageNumber <= maxPage);
          scheduleAttachmentSave(next);
          return next;
        });
        setSelectedAttachmentId(null);
      }
      onAnnounce?.(`Journal updated to ${clamped} sheets.`);
    },
    [onAnnounce, scheduleAttachmentSave]
  );

  // Focus passcode input when popover opens while locked; close on click-outside / Escape
  useEffect(() => {
    if (!isDesignPopoverOpen) return;

    if (!isUnlocked) {
      window.requestAnimationFrame(() => {
        passcodeInputRef.current?.focus();
      });
    }

    const handlePointerDownOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && !hudRef.current?.contains(target)) {
        setIsDesignPopoverOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsDesignPopoverOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDownOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isDesignPopoverOpen, isUnlocked]);

  const selectedAttachment = useMemo(
    () => attachments.find((a) => a.id === selectedAttachmentId) ?? null,
    [attachments, selectedAttachmentId]
  );

  const nextZIndex = useMemo(
    () => attachments.reduce((max, item) => Math.max(max, item.zIndex), 0) + 1,
    [attachments]
  );

  const isClosed = mode === 'turn' && bookStep === 0;
  const microHint = designMode
    ? 'Click item to select & drag · Use studio tray below'
    : mode === 'fan'
      ? 'Drag to orbit · Click any page to open'
      : 'Drag pages or press arrows';

  return (
    <section className="memories-page" aria-label="Memory Journal">
      <LeatherJournal3D
        onAnnounce={onAnnounce}
        mode={mode}
        onModeChange={handleModeChange}
        onBookStepChange={handleBookStepChange}
        closeRequestNonce={closeRequestNonce}
        sheetCount={sheetCount}
        attachments={attachments}
        designMode={designMode}
        selectedAttachmentId={selectedAttachmentId}
        onSelectAttachment={setSelectedAttachmentId}
        onUpdateAttachment={handleUpdateAttachment}
        onActiveSpreadChange={handleActiveSpreadChange}
      />

      <div
        ref={hudRef}
        className="journal-hud"
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
      >
        {isDesignPopoverOpen && !isUnlocked && (
          <div
            id="journal-design-popover"
            className="journal-design-popover"
            role="dialog"
            aria-label="Design Mode unlock"
          >
            <div className="journal-design-popover__head">
              <span className="journal-design-popover__storage">
                {storageMode === 'supabase' ? 'Cloud · Supabase' : 'Local · IndexedDB'}
              </span>
              <button
                type="button"
                className="journal-design-popover__close"
                onClick={() => setIsDesignPopoverOpen(false)}
                aria-label="Close Design unlock panel"
              >
                <X size={13} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>

            <p className="journal-design-popover__status">
              Enter passcode to unlock Design Studio.
            </p>

            <form className="journal-design-popover__form" onSubmit={handleVerifyPasscode}>
              <label htmlFor="journal-design-passcode" className="sr-only">
                Design passcode
              </label>
              <input
                ref={passcodeInputRef}
                id="journal-design-passcode"
                type="password"
                className="journal-design-popover__input"
                value={passcodeInput}
                onChange={(e) => {
                  setPasscodeInput(e.target.value);
                  if (passcodeError) setPasscodeError(null);
                }}
                placeholder="Passcode"
                autoComplete="off"
              />
              <button type="submit" className="journal-design-popover__submit">
                Unlock
              </button>
            </form>

            {passcodeError && (
              <p className="journal-design-popover__error" role="alert">
                {passcodeError}
              </p>
            )}
          </div>
        )}

        {designMode && isUnlocked && (
          <DesignTray
            leftPageNumber={leftPageNumber}
            rightPageNumber={rightPageNumber}
            sheetCount={sheetCount}
            attachments={attachments}
            customStickers={customStickers}
            selectedAttachment={selectedAttachment}
            nextZIndex={nextZIndex}
            saveStatus={saveStatus}
            storageMode={storageMode}
            onOpenCameraModal={() => setIsCameraModalOpen(true)}
            onOpenStickerModal={() => setIsStickerModalOpen(true)}
            onPlaceAttachment={handlePlaceAttachment}
            onUpdateAttachment={handleUpdateAttachment}
            onRemoveAttachment={handleRemoveAttachment}
            onClearSelection={() => setSelectedAttachmentId(null)}
            onDeleteCustomSticker={handleDeleteCustomSticker}
            onChangeSheetCount={handleChangeSheetCount}
            onExitDesignMode={() => {
              setDesignMode(false);
              setSelectedAttachmentId(null);
            }}
            onAnnounce={onAnnounce}
          />
        )}

        <p className="journal-toolbar-hint" aria-live="polite">
          {microHint}
          {mode === 'turn' && totalSteps > 0 && bookStep > 0 ? ` · ${bookStep}/${totalSteps}` : ''}
        </p>

        <div className="journal-toolbar" role="toolbar" aria-label="Journal view and controls">
          <button
            type="button"
            className={`journal-toolbar__btn ${mode === 'turn' ? 'is-active' : ''}`}
            aria-pressed={mode === 'turn'}
            onClick={() => handleSelectMode('turn')}
          >
            <BookOpen size={14} strokeWidth={1.65} aria-hidden="true" />
            <span>Turn</span>
          </button>

          <button
            type="button"
            className={`journal-toolbar__btn ${mode === 'fan' ? 'is-active' : ''}`}
            aria-pressed={mode === 'fan'}
            onClick={() => handleSelectMode('fan')}
          >
            <Layers size={14} strokeWidth={1.65} aria-hidden="true" />
            <span>Fan</span>
          </button>

          <span className="journal-toolbar__divider" aria-hidden="true" />

          <button
            type="button"
            className="journal-toolbar__btn"
            onClick={handleCloseJournal}
            disabled={isClosed}
            aria-label="Close journal covers"
          >
            <X size={14} strokeWidth={1.65} aria-hidden="true" />
            <span>Close</span>
          </button>

          <span className="journal-toolbar__divider" aria-hidden="true" />

          <button
            type="button"
            className={`journal-toolbar__btn ${designMode || isDesignPopoverOpen ? 'is-active' : ''} ${
              isUnlocked && !designMode ? 'is-unlocked' : ''
            }`}
            aria-expanded={isUnlocked ? designMode : isDesignPopoverOpen}
            aria-controls={isUnlocked ? undefined : 'journal-design-popover'}
            onClick={handleToggleDesignButton}
          >
            {isUnlocked ? (
              <Unlock size={13} strokeWidth={1.7} aria-hidden="true" />
            ) : (
              <Lock size={13} strokeWidth={1.7} aria-hidden="true" />
            )}
            <span>Design</span>
          </button>

          {isUnlocked && (
            <button
              type="button"
              className="journal-toolbar__btn journal-toolbar__btn--lock"
              onClick={handleLockDesign}
              aria-label="Lock Design Mode"
              title="Lock Design Mode"
            >
              <Lock size={12} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <CameraCaptureModal
        isOpen={isCameraModalOpen}
        leftPageNumber={leftPageNumber}
        rightPageNumber={rightPageNumber}
        nextZIndex={nextZIndex}
        onClose={() => setIsCameraModalOpen(false)}
        onPlaceAttachment={handlePlaceAttachment}
        onAnnounce={onAnnounce}
      />

      <StickerCutoutModal
        isOpen={isStickerModalOpen}
        leftPageNumber={leftPageNumber}
        rightPageNumber={rightPageNumber}
        nextZIndex={nextZIndex}
        onClose={() => setIsStickerModalOpen(false)}
        onStickerCreated={handleStickerCreated}
        onPlaceAttachment={handlePlaceAttachment}
        onAnnounce={onAnnounce}
      />
    </section>
  );
}
