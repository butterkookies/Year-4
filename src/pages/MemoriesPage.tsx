import { useCallback, useRef, useState } from 'react';
import { BookOpen, Layers, Maximize2, X } from 'lucide-react';
import { audioEngine } from '../audio/audioEngine';
import { MagazineFocusModal } from '../components/journal/MagazineFocusModal';
import {
  LandscapeJournal3D,
  type LandscapeJournalJumpRequest,
} from '../components/three/LandscapeJournal3D';
import { MAGAZINE_SHEET_COUNT, MAGAZINE_TOTAL_PAGES } from '../data/magazineBook';
import type { JournalViewMode, MemoriesPageProps } from '../types/journal';
import './MemoriesPage.css';

/*
 * Deactivated (preserved untouched on disk, not destroyed):
 * - Portrait brown journal: src/components/three/LeatherJournal3D.tsx,
 *   src/data/journalBook.ts, src/utils/cottonPageComposer.ts
 * - Design Studio: src/components/journal/DesignTray.tsx,
 *   src/components/journal/CameraCaptureModal.tsx,
 *   src/components/journal/StickerCutoutModal.tsx,
 *   src/services/journalStore.ts
 */

function pageToBookStep(page: number): number {
  if (page <= 1) return 0;
  return Math.floor((page + 1) / 2);
}

export function MemoriesPage({ onAnnounce }: MemoriesPageProps) {
  const [mode, setMode] = useState<JournalViewMode>('turn');
  const [bookStep, setBookStep] = useState<number>(0);
  const [totalSteps, setTotalSteps] = useState<number>(MAGAZINE_SHEET_COUNT + 3);
  const [closeRequestNonce, setCloseRequestNonce] = useState<number>(0);
  const [jumpRequest, setJumpRequest] = useState<LandscapeJournalJumpRequest | null>(null);

  const [leftPageNumber, setLeftPageNumber] = useState<number | null>(null);
  const [rightPageNumber, setRightPageNumber] = useState<number | null>(null);
  const [focusedPage, setFocusedPage] = useState<number | null>(null);

  const modeRef = useRef<JournalViewMode>(mode);
  modeRef.current = mode;
  const prevSpreadRef = useRef<{ left: number | null; right: number | null }>({
    left: null,
    right: null,
  });

  // Update mode and announce as siblings (avoids calling parent setState inside state updater)
  const handleModeChange = useCallback(
    (nextMode: JournalViewMode) => {
      if (modeRef.current === nextMode) return;
      modeRef.current = nextMode;
      setMode(nextMode);
      onAnnounce?.(
        nextMode === 'fan'
          ? 'Fan-out view. Drag to orbit, click any page to open.'
          : 'Page-turn view.'
      );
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
      }
    },
    []
  );

  const handleSelectMode = (nextMode: JournalViewMode) => {
    if (mode === nextMode) return;
    audioEngine.playMechanicalClick(nextMode === 'fan' ? 1.04 : 0.94);
    handleModeChange(nextMode);
  };

  const handleCloseJournal = () => {
    if (mode === 'turn' && bookStep === 0) return;
    audioEngine.playMechanicalClick(0.88);
    setCloseRequestNonce((n) => n + 1);
    onAnnounce?.('Closing journal.');
  };

  const isBackCover = mode === 'turn' && bookStep >= totalSteps - 1;
  const canFocus = mode === 'turn' && !isBackCover;

  const handleOpenFocus = () => {
    if (!canFocus) return;
    audioEngine.playMechanicalClick(1.02);
    const targetPage =
      bookStep === 0
        ? 1
        : leftPageNumber !== null
          ? leftPageNumber
          : rightPageNumber !== null
            ? rightPageNumber
            : 1;
    setFocusedPage(targetPage);
    onAnnounce?.(`Focused on page ${targetPage} of ${MAGAZINE_TOTAL_PAGES}.`);
  };

  const handleChangeFocusedPage = useCallback(
    (nextPage: number) => {
      const clamped = Math.max(1, Math.min(MAGAZINE_TOTAL_PAGES, nextPage));
      audioEngine.playMechanicalClick(clamped > (focusedPage ?? 1) ? 1.0 : 0.94);
      setFocusedPage(clamped);
      onAnnounce?.(`Page ${clamped} of ${MAGAZINE_TOTAL_PAGES}.`);
    },
    [focusedPage, onAnnounce]
  );

  const handleExitFocus = useCallback(() => {
    if (focusedPage === null) return;
    const targetStep = pageToBookStep(focusedPage);
    audioEngine.playMechanicalClick(0.9);
    setFocusedPage(null);
    if (targetStep !== bookStep) {
      setJumpRequest((prev) => ({ step: targetStep, nonce: (prev?.nonce ?? 0) + 1 }));
    }
    onAnnounce?.('Exited page focus.');
  }, [bookStep, focusedPage, onAnnounce]);

  const isClosed = mode === 'turn' && bookStep === 0;
  const pageReadout =
    mode === 'turn'
      ? bookStep === 0
        ? `Cover · Page 1 / ${MAGAZINE_TOTAL_PAGES}`
        : isBackCover
          ? 'Back Cover'
          : leftPageNumber !== null && rightPageNumber !== null
            ? `Pages ${leftPageNumber}–${rightPageNumber} / ${MAGAZINE_TOTAL_PAGES}`
            : rightPageNumber !== null
              ? `Page ${rightPageNumber} / ${MAGAZINE_TOTAL_PAGES}`
              : leftPageNumber !== null
                ? `Page ${leftPageNumber} / ${MAGAZINE_TOTAL_PAGES}`
                : ''
      : '';
  const microHint =
    mode === 'fan' ? 'Drag to orbit · Click any page to open' : 'Drag pages or press arrows';

  return (
    <section className="memories-page" aria-label="Memory Journal">
      <LandscapeJournal3D
        onAnnounce={onAnnounce}
        mode={mode}
        onModeChange={handleModeChange}
        onBookStepChange={handleBookStepChange}
        closeRequestNonce={closeRequestNonce}
        jumpRequest={jumpRequest}
        isPaused={focusedPage !== null}
        onActiveSpreadChange={handleActiveSpreadChange}
      />

      <div
        className="journal-hud"
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
      >
        <p className="journal-toolbar-hint" aria-live="polite">
          {microHint}
          {pageReadout ? ` · ${pageReadout}` : ''}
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
            onClick={handleOpenFocus}
            disabled={!canFocus}
            aria-label="Focus on current page"
          >
            <Maximize2 size={14} strokeWidth={1.65} aria-hidden="true" />
            <span>Focus</span>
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
        </div>
      </div>

      <MagazineFocusModal
        pageNumber={focusedPage}
        totalPages={MAGAZINE_TOTAL_PAGES}
        onChangePage={handleChangeFocusedPage}
        onClose={handleExitFocus}
      />
    </section>
  );
}
