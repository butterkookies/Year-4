import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { formatTime, useAudioEngine } from '../audio/audioEngine';
import { CassetteDeck3D } from '../components/three/CassetteDeck3D';
import type { MixtapePageProps } from '../types/journal';
import './MixtapePage.css';

function EjectIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path d="M8 3.2L13 9.5H3L8 3.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <line x1="3" y1="12.5" x2="13" y2="12.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function MixtapePage({ onAnnounce }: MixtapePageProps) {
  const {
    tapes,
    currentTapeIndex,
    currentTape,
    isPlaying,
    isEjecting,
    isSwapping,
    isUnlocked,
    elapsed,
    elapsedSeconds,
    durationSeconds,
    progress,
    toggle,
    selectTape,
    nextTape,
    prevTape,
    eject,
    completeSwap,
    seek,
    playMechanicalClick,
    playTapeInsertSfx,
    playDoorCloseSfx,
  } = useAudioEngine();

  const isBusy = isSwapping || isEjecting;
  const hasMultipleTapes = tapes.length > 1;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxRef = useRef<HTMLUListElement | null>(null);
  const pendingSwapAnnouncementRef = useRef<string | null>(null);

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(currentTapeIndex);

  const closeMenu = useCallback((restoreFocus = false) => {
    setIsMenuOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  const openMenu = useCallback(
    (initialIndex: number) => {
      if (isBusy) return;
      const safeIdx = ((initialIndex % tapes.length) + tapes.length) % tapes.length;
      setHighlightedIndex(safeIdx);
      setIsMenuOpen(true);
    },
    [isBusy, tapes.length]
  );

  // Close menu if a cassette swap starts
  useEffect(() => {
    if (isBusy && isMenuOpen) {
      setIsMenuOpen(false);
    }
  }, [isBusy, isMenuOpen]);

  // Focus listbox when opened & handle click-outside close
  useEffect(() => {
    if (!isMenuOpen) return;

    const rafId = window.requestAnimationFrame(() => {
      listboxRef.current?.focus();
    });

    const handlePointerDownOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && !dropdownRef.current?.contains(target)) {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDownOutside);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('pointerdown', handlePointerDownOutside);
    };
  }, [isMenuOpen]);

  const handleTogglePlay = useCallback(() => {
    if (isBusy) return;
    const nextPlaying = !isPlaying;
    toggle();
    onAnnounce?.(
      nextPlaying
        ? `Playing Tape ${currentTape.number}: ${currentTape.title}`
        : `Paused Tape ${currentTape.number}`
    );
  }, [currentTape.number, currentTape.title, isBusy, isPlaying, onAnnounce, toggle]);

  const handleSelectTape = useCallback(
    (index: number) => {
      if (isBusy) return;
      const target = tapes[index];
      if (!target) return;

      closeMenu(false);

      if (index === currentTapeIndex) {
        handleTogglePlay();
        return;
      }

      pendingSwapAnnouncementRef.current = `Playing Tape ${target.number}: ${target.title}`;
      selectTape(index, true);
      onAnnounce?.(`Swapping to Tape ${target.number}: ${target.title}`);
    },
    [closeMenu, currentTapeIndex, handleTogglePlay, isBusy, onAnnounce, selectTape, tapes]
  );

  const handlePrevTape = useCallback(() => {
    if (isBusy || !hasMultipleTapes) return;
    const targetIndex = (currentTapeIndex - 1 + tapes.length) % tapes.length;
    const target = tapes[targetIndex];
    pendingSwapAnnouncementRef.current = isPlaying
      ? `Playing Tape ${target.number}: ${target.title}`
      : `Loaded Tape ${target.number}: ${target.title}`;
    prevTape();
    onAnnounce?.(`Swapping to Tape ${target.number}: ${target.title}`);
  }, [currentTapeIndex, hasMultipleTapes, isBusy, isPlaying, onAnnounce, prevTape, tapes]);

  const handleNextTape = useCallback(() => {
    if (isBusy || !hasMultipleTapes) return;
    const targetIndex = (currentTapeIndex + 1) % tapes.length;
    const target = tapes[targetIndex];
    pendingSwapAnnouncementRef.current = isPlaying
      ? `Playing Tape ${target.number}: ${target.title}`
      : `Loaded Tape ${target.number}: ${target.title}`;
    nextTape();
    onAnnounce?.(`Swapping to Tape ${target.number}: ${target.title}`);
  }, [currentTapeIndex, hasMultipleTapes, isBusy, isPlaying, nextTape, onAnnounce, tapes]);

  const handleEject = useCallback(() => {
    if (isBusy) return;
    const nextIndex = (currentTapeIndex + 1) % tapes.length;
    const nextTarget = tapes[nextIndex];
    pendingSwapAnnouncementRef.current = isPlaying
      ? `Playing Tape ${nextTarget.number}: ${nextTarget.title}`
      : `Loaded Tape ${nextTarget.number}: ${nextTarget.title}`;
    eject();
    onAnnounce?.(
      hasMultipleTapes
        ? `Ejecting Tape ${currentTape.number}, loading Tape ${nextTarget.number}`
        : `Reloading Tape ${currentTape.number}`
    );
  }, [currentTape.number, currentTapeIndex, eject, hasMultipleTapes, isBusy, isPlaying, onAnnounce, tapes]);

  const handleSwapComplete = useCallback(() => {
    completeSwap();
    const pendingMessage = pendingSwapAnnouncementRef.current;
    if (pendingMessage) {
      pendingSwapAnnouncementRef.current = null;
      onAnnounce?.(pendingMessage);
    }
  }, [completeSwap, onAnnounce]);

  // Fallback completion timer when WebGL is unavailable (CSS fallback mode)
  useEffect(() => {
    if (!isSwapping) return;
    const hasWebglCanvas = Boolean(stageRef.current?.querySelector('canvas'));
    if (hasWebglCanvas) return;

    const timerId = window.setTimeout(() => {
      handleSwapComplete();
    }, 680);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [handleSwapComplete, isSwapping]);

  const handleTriggerClick = () => {
    if (isBusy) return;
    if (isMenuOpen) {
      closeMenu(false);
    } else {
      openMenu(currentTapeIndex);
    }
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (isBusy) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      openMenu(isMenuOpen ? (highlightedIndex + 1) % tapes.length : currentTapeIndex);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      openMenu(isMenuOpen ? (highlightedIndex - 1 + tapes.length) % tapes.length : currentTapeIndex);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (isMenuOpen) {
        closeMenu(true);
      } else {
        openMenu(currentTapeIndex);
      }
    } else if (e.key === 'Escape' && isMenuOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    }
  };

  const handleListboxKeyDown = (e: React.KeyboardEvent<HTMLUListElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      setHighlightedIndex((prev) => (prev + 1) % tapes.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      setHighlightedIndex((prev) => (prev - 1 + tapes.length) % tapes.length);
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      setHighlightedIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      setHighlightedIndex(tapes.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      const targetIndex = highlightedIndex;
      closeMenu(true);
      handleSelectTape(targetIndex);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    } else if (e.key === 'Tab') {
      setIsMenuOpen(false);
    }
  };

  const computeRatioFromClientX = (clientX: number): number => {
    const el = scrubberRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isBusy) return;
    e.stopPropagation();
    setIsScrubbing(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const ratio = computeRatioFromClientX(e.clientX);
    seek(ratio);
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing || isBusy) return;
    const ratio = computeRatioFromClientX(e.clientX);
    seek(ratio);
  };

  const handleScrubPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    setIsScrubbing(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (isBusy) return;
    const ratio = computeRatioFromClientX(e.clientX);
    seek(ratio);
    if (isUnlocked || isPlaying) {
      playMechanicalClick(0.75);
    }
    onAnnounce?.(`Seeked to ${formatTime(ratio * durationSeconds)}`);
  };

  const handleScrubKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isBusy) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const nextRatio = Math.max(0, (elapsedSeconds - 5) / Math.max(durationSeconds, 1));
      seek(nextRatio);
      onAnnounce?.(`Seeked to ${formatTime(nextRatio * durationSeconds)}`);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const nextRatio = Math.min(1, (elapsedSeconds + 5) / Math.max(durationSeconds, 1));
      seek(nextRatio);
      onAnnounce?.(`Seeked to ${formatTime(nextRatio * durationSeconds)}`);
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      seek(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      seek(1);
    }
  };

  const clampedPercent = Math.max(0, Math.min(100, progress * 100));
  const formattedDuration = formatTime(durationSeconds);
  const activeOptionId = isMenuOpen
    ? `mixtape-track-option-${tapes[highlightedIndex]?.id ?? currentTape.id}`
    : undefined;

  return (
    <section
      className="mixtape-page"
      aria-label="Page 2: 3D Music Mixtape"
    >
      {/* Top-Center Minimal Plain-Text Playlist Dropdown */}
      <header className="mixtape-header">
        <div
          ref={dropdownRef}
          className={`mixtape-playlist ${isMenuOpen ? 'is-open' : ''} ${isBusy ? 'is-swapping' : ''}`}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <button
            ref={triggerRef}
            id="mixtape-playlist-trigger"
            type="button"
            className="mixtape-playlist__trigger"
            aria-haspopup="listbox"
            aria-expanded={isMenuOpen}
            aria-controls="mixtape-playlist-listbox"
            aria-disabled={isBusy}
            aria-label={`Select cassette track. Loaded: Tape ${currentTape.number}, ${currentTape.title}`}
            onClick={handleTriggerClick}
            onKeyDown={handleTriggerKeyDown}
          >
            <span className="mixtape-playlist__title">{currentTape.title}</span>
            <ChevronDown
              size={15}
              strokeWidth={1.5}
              className="mixtape-playlist__chevron"
              aria-hidden="true"
            />
          </button>

          {isMenuOpen && (
            <div className="mixtape-playlist__menu">
              <ul
                ref={listboxRef}
                id="mixtape-playlist-listbox"
                className="mixtape-playlist__list"
                role="listbox"
                tabIndex={-1}
                aria-labelledby="mixtape-playlist-trigger"
                aria-activedescendant={activeOptionId}
                onKeyDown={handleListboxKeyDown}
              >
                {tapes.map((tape, idx) => {
                  const isSelected = idx === currentTapeIndex;
                  const isHighlighted = idx === highlightedIndex;
                  return (
                    <li
                      key={tape.id}
                      id={`mixtape-track-option-${tape.id}`}
                      role="option"
                      aria-selected={isSelected}
                      className={`mixtape-playlist__option ${isSelected ? 'is-selected' : ''} ${
                        isHighlighted ? 'is-highlighted' : ''
                      } ${isSelected && isPlaying ? 'is-playing' : ''}`}
                      onPointerEnter={() => setHighlightedIndex(idx)}
                      onClick={() => handleSelectTape(idx)}
                    >
                      <span className="mixtape-playlist__option-num">{tape.number}</span>

                      <span className="mixtape-playlist__option-body">
                        <span className="mixtape-playlist__option-title">{tape.title}</span>
                        <span className="mixtape-playlist__option-subtitle">{tape.subtitle}</span>
                      </span>

                      <span className="mixtape-playlist__option-meta">
                        <span className="mixtape-playlist__option-duration">{tape.duration}</span>
                        <span className="mixtape-playlist__option-indicator" aria-hidden="true">
                          {isSelected && <Check size={13} strokeWidth={2} />}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <p className="mixtape-playlist__note">More tracks will be added soon.</p>
            </div>
          )}
        </div>
      </header>

      {/* Hero 3D PBR Walkman Stage */}
      <div ref={stageRef} className="mixtape-stage">
        <CassetteDeck3D
          tape={currentTape}
          isPlaying={isPlaying}
          isEjecting={isEjecting}
          progress={progress}
          onTogglePlay={handleTogglePlay}
          onPrevTape={handlePrevTape}
          onNextTape={handleNextTape}
          onEject={handleEject}
          onTapeInserted={playTapeInsertSfx}
          onDoorClosed={playDoorCloseSfx}
          onSwapComplete={handleSwapComplete}
          className="mixtape-deck"
        />
      </div>

      {/* Track Title + Interactive Seekable Hairline + Icon Transport Controls */}
      <div className="mixtape-controls">
        <div className="mixtape-track-info">
          <h2 className="editorial-title mixtape-track-info__title">
            <span className="mixtape-track-info__num">{currentTape.number}</span>
            <span>{currentTape.title}</span>
          </h2>
          <p className="editorial-note mixtape-track-info__subtitle">
            {isBusy ? 'Swapping cassette…' : currentTape.subtitle}
          </p>
        </div>

        {/* Hairline Progress Scrubber */}
        <div className="mixtape-scrubber-row">
          <span className="mixtape-time" aria-hidden="true">
            {elapsed}
          </span>

          <div
            ref={scrubberRef}
            className={`mixtape-scrubber ${isScrubbing ? 'is-scrubbing' : ''} ${
              isBusy ? 'is-disabled' : ''
            }`}
            role="slider"
            tabIndex={0}
            aria-label="Tape playback position"
            aria-disabled={isBusy}
            aria-valuemin={0}
            aria-valuemax={Math.round(durationSeconds)}
            aria-valuenow={Math.round(elapsedSeconds)}
            aria-valuetext={`${elapsed} of ${formattedDuration}`}
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={handleScrubPointerDown}
            onPointerMove={handleScrubPointerMove}
            onPointerUp={handleScrubPointerUp}
            onPointerCancel={handleScrubPointerUp}
            onKeyDown={handleScrubKeyDown}
          >
            <div className="mixtape-scrubber__track">
              <div
                className="mixtape-scrubber__fill"
                style={{ width: `${clampedPercent.toFixed(2)}%` }}
              />
              <div
                className="mixtape-scrubber__thumb"
                style={{ left: `${clampedPercent.toFixed(2)}%` }}
              />
            </div>
          </div>

          <span className="mixtape-time" aria-hidden="true">
            {formattedDuration}
          </span>
        </div>

        {/* Whisper-thin Icon Transport Controls */}
        <div className="mixtape-transport" role="group" aria-label="Cassette transport controls">
          <button
            type="button"
            className="mixtape-transport__icon-btn"
            onClick={handlePrevTape}
            disabled={isBusy || !hasMultipleTapes}
            aria-label="Previous tape"
          >
            <SkipBack size={16} strokeWidth={1.6} aria-hidden="true" />
          </button>

          <button
            type="button"
            className={`mixtape-transport__icon-btn mixtape-transport__icon-btn--primary ${
              isPlaying ? 'is-playing' : ''
            }`}
            onClick={handleTogglePlay}
            disabled={isBusy}
            aria-label={isPlaying ? `Pause Tape ${currentTape.number}` : `Play Tape ${currentTape.number}`}
          >
            {isPlaying ? (
              <Pause size={17} strokeWidth={1.7} aria-hidden="true" />
            ) : (
              <Play size={17} strokeWidth={1.7} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="mixtape-transport__icon-btn"
            onClick={handleEject}
            disabled={isBusy}
            aria-label="Eject and swap to next cassette"
          >
            <EjectIcon />
          </button>

          <button
            type="button"
            className="mixtape-transport__icon-btn"
            onClick={handleNextTape}
            disabled={isBusy || !hasMultipleTapes}
            aria-label="Next tape"
          >
            <SkipForward size={16} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </div>

        <p className="mixtape-coming-soon">More tracks will be added soon.</p>
      </div>
    </section>
  );
}
