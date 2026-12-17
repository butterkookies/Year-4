import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { JournalPageSpec } from '../types/journal';
import {
  getCachedJournalPage,
  loadJournalPage,
} from '../utils/journalPageLoader';
import './MemoryLightbox.css';

export interface MemoryLightboxProps {
  items: JournalPageSpec[];
  activeIndex: number | null;
  displayUrls?: Record<string, string>;
  triggerElement?: HTMLElement | null;
  onClose: () => void;
  onSelectIndex: (index: number) => void;
}

export function MemoryLightbox({
  items,
  activeIndex,
  displayUrls,
  triggerElement,
  onClose,
  onSelectIndex,
}: MemoryLightboxProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const [localUrls, setLocalUrls] = useState<Record<string, string>>({});

  const isOpen =
    activeIndex !== null && items.length > 0 && Boolean(items[activeIndex]);
  const total = items.length;
  const safeIndex = isOpen && activeIndex !== null ? activeIndex : 0;
  const currentItem = items[safeIndex];

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  const handlePrev = useCallback(() => {
    if (total <= 1) return;
    onSelectIndex((safeIndex - 1 + total) % total);
  }, [onSelectIndex, safeIndex, total]);

  const handleNext = useCallback(() => {
    if (total <= 1) return;
    onSelectIndex((safeIndex + 1) % total);
  }, [onSelectIndex, safeIndex, total]);

  // Capture trigger focus on open; restore focus on close
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      previousFocusRef.current =
        triggerElement ?? (document.activeElement as HTMLElement | null);

      const raf = window.requestAnimationFrame(() => {
        closeButtonRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(raf);
    }

    if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = previousFocusRef.current;
      previousFocusRef.current = null;
      if (target && target.isConnected) {
        window.requestAnimationFrame(() => {
          target.focus({ preventScroll: true });
        });
      }
    }
  }, [isOpen, triggerElement]);

  // Ensure the active page (and immediate neighbors) are resolved via journalPageLoader
  useEffect(() => {
    if (!isOpen || !currentItem) return;
    let cancelled = false;

    const indices = [
      (safeIndex - 1 + total) % total,
      safeIndex,
      (safeIndex + 1) % total,
    ];

    for (const idx of indices) {
      const spec = items[idx];
      if (!spec) continue;
      if (displayUrls?.[spec.filename] || localUrls[spec.filename]) continue;

      const cached = getCachedJournalPage(spec.filename);
      if (cached) {
        setLocalUrls((prev) => ({ ...prev, [spec.filename]: cached.displayUrl }));
        continue;
      }

      void loadJournalPage(spec).then((loaded) => {
        if (cancelled) return;
        setLocalUrls((prev) =>
          prev[spec.filename] === loaded.displayUrl
            ? prev
            : { ...prev, [spec.filename]: loaded.displayUrl }
        );
      });
    }

    return () => {
      cancelled = true;
    };
  }, [currentItem, displayUrls, isOpen, items, localUrls, safeIndex, total]);

  // Capture-phase keyboard handling: Escape closes, Left/Right steps pages, Tab traps focus
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        handlePrev();
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        handleNext();
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);

        if (focusable.length === 0) return;

        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, handleClose, handlePrev, handleNext]);

  if (!isOpen || !currentItem || typeof document === 'undefined') {
    return null;
  }

  const resolvedUrl =
    displayUrls?.[currentItem.filename] ??
    localUrls[currentItem.filename] ??
    getCachedJournalPage(currentItem.filename)?.displayUrl;

  const counterText = `${String(safeIndex + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
  const sideLabel = currentItem.side === 'left' ? 'Left Leaf' : 'Right Leaf';

  return createPortal(
    <div
      className="memory-lightbox"
      role="dialog"
      aria-modal="true"
      aria-labelledby="memory-lightbox-title"
      ref={dialogRef}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div className="memory-lightbox__surface">
        <header className="memory-lightbox__header">
          <div className="memory-lightbox__meta">
            <span className="memory-lightbox__counter">{counterText}</span>
            <span className="memory-lightbox__divider" aria-hidden="true">
              &middot;
            </span>
            <span>{currentItem.chapterLabel}</span>
            <span className="memory-lightbox__divider" aria-hidden="true">
              &middot;
            </span>
            <span className="memory-lightbox__date">{currentItem.date}</span>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            className="journal-btn journal-btn--ghost memory-lightbox__close"
            onClick={handleClose}
            aria-label="Close page viewer"
          >
            <X size={15} aria-hidden="true" />
            <span>Close</span>
          </button>
        </header>

        <div className="memory-lightbox__stage">
          <button
            type="button"
            className="memory-lightbox__nav memory-lightbox__nav--prev hit-target"
            onClick={handlePrev}
            disabled={total <= 1}
            aria-label="Previous journal page"
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </button>

          <figure className="memory-lightbox__figure paper-surface">
            <div className="memory-lightbox__media-wrap">
              {resolvedUrl ? (
                <img
                  key={currentItem.filename}
                  src={resolvedUrl}
                  alt={currentItem.alt}
                  className="memory-lightbox__media"
                  draggable={false}
                />
              ) : (
                <div className="memory-lightbox__placeholder" aria-hidden="true" />
              )}
            </div>

            <figcaption className="memory-lightbox__caption">
              <div className="memory-lightbox__caption-main">
                <h2 id="memory-lightbox-title" className="editorial-title memory-lightbox__title">
                  {currentItem.title}
                </h2>
                <p className="editorial-note memory-lightbox__note">{currentItem.note}</p>
                <p className="memory-lightbox__alt-meta">
                  {sideLabel} &middot; {currentItem.alt}
                </p>
              </div>
              <div className="memory-lightbox__mobile-controls">
                <button
                  type="button"
                  className="journal-btn journal-btn--ghost"
                  onClick={handlePrev}
                  disabled={total <= 1}
                  aria-label="Previous journal page"
                >
                  <ChevronLeft size={15} aria-hidden="true" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  className="journal-btn journal-btn--ghost"
                  onClick={handleNext}
                  disabled={total <= 1}
                  aria-label="Next journal page"
                >
                  <span>Next</span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              </div>
            </figcaption>
          </figure>

          <button
            type="button"
            className="memory-lightbox__nav memory-lightbox__nav--next hit-target"
            onClick={handleNext}
            disabled={total <= 1}
            aria-label="Next journal page"
          >
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
