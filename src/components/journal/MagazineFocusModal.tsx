import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react';
import './MagazineFocusModal.css';

export interface MagazineFocusModalProps {
  pageNumber: number | null; // 1..47, null when closed
  totalPages: number;
  onChangePage: (nextPage: number) => void;
  onClose: () => void;
}

const padTwo = (n: number): string => String(n).padStart(2, '0');
const pageSrc = (page: number): string => `/magazine/page-${padTwo(page)}.jpg`;
const ZOOM_SCALE = 2;

export function MagazineFocusModal({
  pageNumber,
  totalPages,
  onChangePage,
  onClose,
}: MagazineFocusModalProps) {
  const isOpen = pageNumber !== null && pageNumber >= 1 && pageNumber <= totalPages;
  const activePage = isOpen ? pageNumber : 1;

  const [zoomed, setZoomed] = useState(false);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const lastTapRef = useRef<number>(0);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    isSwipe: boolean;
  } | null>(null);

  const clampPan = useCallback((nx: number, ny: number) => {
    const card = cardRef.current;
    const maxX = card ? card.clientWidth * 0.48 : 360;
    const maxY = card ? card.clientHeight * 0.48 : 260;
    return {
      x: Math.max(-maxX, Math.min(maxX, nx)),
      y: Math.max(-maxY, Math.min(maxY, ny)),
    };
  }, []);

  const resetZoom = useCallback(() => {
    setZoomed(false);
    setPan({ x: 0, y: 0 });
    setIsDragging(false);
  }, []);

  const toggleZoom = useCallback(() => {
    setZoomed((prev) => {
      if (prev) {
        setPan({ x: 0, y: 0 });
      }
      return !prev;
    });
  }, []);

  const goPrev = useCallback(() => {
    if (activePage <= 1) return;
    resetZoom();
    onChangePage(activePage - 1);
  }, [activePage, onChangePage, resetZoom]);

  const goNext = useCallback(() => {
    if (activePage >= totalPages) return;
    resetZoom();
    onChangePage(activePage + 1);
  }, [activePage, onChangePage, resetZoom, totalPages]);

  // Reset zoom whenever page changes
  useEffect(() => {
    resetZoom();
  }, [activePage, resetZoom]);

  // Body scroll lock & focus management
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      prevFocusRef.current = document.activeElement as HTMLElement | null;
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      const raf = window.requestAnimationFrame(() => {
        closeBtnRef.current?.focus();
      });
      return () => {
        window.cancelAnimationFrame(raf);
        document.body.style.overflow = prevOverflow;
      };
    }

    if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = prevFocusRef.current;
      prevFocusRef.current = null;
      if (target && target.isConnected) {
        window.requestAnimationFrame(() => {
          target.focus({ preventScroll: true });
        });
      }
    }
  }, [isOpen]);

  // Preload immediate neighbors for instant page stepping
  useEffect(() => {
    if (!isOpen) return;
    if (activePage > 1) {
      const prevImg = new Image();
      prevImg.src = pageSrc(activePage - 1);
    }
    if (activePage < totalPages) {
      const nextImg = new Image();
      nextImg.src = pageSrc(activePage + 1);
    }
  }, [activePage, isOpen, totalPages]);

  // Capture-phase keyboard controls: Escape exits, Left/Right steps, +/=/0 toggles zoom
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        goNext();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        goPrev();
      } else if (e.key === '+' || e.key === '=' || e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === '0') {
          resetZoom();
        } else {
          toggleZoom();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [goNext, goPrev, isOpen, onClose, resetZoom, toggleZoom]);

  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    // Double-tap / double-click detection on the page card
    const now = performance.now();
    if (
      cardRef.current?.contains(e.target as Node) &&
      now - lastTapRef.current < 280
    ) {
      lastTapRef.current = 0;
      toggleZoom();
      return;
    }
    if (cardRef.current?.contains(e.target as Node)) {
      lastTapRef.current = now;
    }

    if (zoomed) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsDragging(true);
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: pan.x,
        originY: pan.y,
        isSwipe: false,
      };
    } else if (e.pointerType === 'touch') {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: 0,
        originY: 0,
        isSwipe: true,
      };
    }
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (!drag.isSwipe && zoomed) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      setPan(clampPan(drag.originX + dx, drag.originY + dy));
    }
  };

  const handleStagePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDragging(false);

    if (drag.isSwipe) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        if (dx < 0) goNext();
        else goPrev();
      }
    }
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget || e.target === stageRef.current) {
      onClose();
    }
  };

  if (!isOpen || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      className="mag-focus"
      role="dialog"
      aria-modal="true"
      aria-label={`Page ${activePage} of ${totalPages} detail view`}
      onClick={handleBackdropClick}
    >
      <header className="mag-focus__top">
        <span className="mag-focus__counter" aria-live="polite">
          {activePage === 1
            ? `Cover · Page 1 / ${totalPages}`
            : `Page ${activePage} / ${totalPages}`}
        </span>

        <div className="mag-focus__top-actions">
          <button
            type="button"
            className="mag-focus__btn"
            onClick={toggleZoom}
            aria-pressed={zoomed}
            aria-label={zoomed ? 'Zoom out to fit page' : 'Zoom in for details'}
          >
            {zoomed ? (
              <ZoomOut size={16} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <ZoomIn size={16} strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{zoomed ? 'Fit' : 'Zoom'}</span>
          </button>

          <button
            ref={closeBtnRef}
            type="button"
            className="mag-focus__btn mag-focus__btn--exit"
            onClick={onClose}
            aria-label="Exit page focus"
          >
            <X size={16} strokeWidth={1.85} aria-hidden="true" />
            <span>Exit</span>
          </button>
        </div>
      </header>

      <div
        ref={stageRef}
        className={`mag-focus__stage ${zoomed ? 'is-zoomed' : ''} ${isDragging ? 'is-dragging' : ''}`}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerUp}
      >
        <button
          type="button"
          className="mag-focus__nav mag-focus__nav--prev"
          onClick={(e) => {
            e.stopPropagation();
            goPrev();
          }}
          disabled={activePage <= 1}
          aria-label="Previous page"
        >
          <ChevronLeft size={22} strokeWidth={1.75} aria-hidden="true" />
        </button>

        <div
          ref={cardRef}
          className="mag-focus__card"
          style={{
            transform: zoomed
              ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${ZOOM_SCALE})`
              : 'translate3d(0, 0, 0) scale(1)',
          }}
        >
          <img
            src={pageSrc(activePage)}
            alt={`Magazine page ${activePage} of ${totalPages}`}
            className="mag-focus__img"
            draggable={false}
          />
        </div>

        <button
          type="button"
          className="mag-focus__nav mag-focus__nav--next"
          onClick={(e) => {
            e.stopPropagation();
            goNext();
          }}
          disabled={activePage >= totalPages}
          aria-label="Next page"
        >
          <ChevronRight size={22} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      <footer className="mag-focus__bottom">
        <button
          type="button"
          className="mag-focus__btn"
          onClick={goPrev}
          disabled={activePage <= 1}
          aria-label="Previous page"
        >
          <ChevronLeft size={16} strokeWidth={1.8} aria-hidden="true" />
          <span>Prev</span>
        </button>

        <span className="mag-focus__hint">
          {zoomed ? 'Drag to pan · Double-tap to fit' : 'Swipe or press arrows · Double-tap to zoom'}
        </span>

        <button
          type="button"
          className="mag-focus__btn"
          onClick={goNext}
          disabled={activePage >= totalPages}
          aria-label="Next page"
        >
          <span>Next</span>
          <ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </footer>
    </div>,
    document.body
  );
}
