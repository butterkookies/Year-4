import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AfternoonWindowLight } from './components/AfternoonWindowLight';
import { SectionRail } from './components/SectionRail';
import { PAGE_META, type PageId } from './types/journal';

const loadMemoriesPage = () => import('./pages/MemoriesPage');
const loadMixtapePage = () => import('./pages/MixtapePage');
const loadPhotoboothPage = () => import('./pages/PhotoboothPage');

const MemoriesPage = lazy(() =>
  loadMemoriesPage().then((m) => ({ default: m.MemoriesPage }))
);
const MixtapePage = lazy(() =>
  loadMixtapePage().then((m) => ({ default: m.MixtapePage }))
);
const PhotoboothPage = lazy(() =>
  loadPhotoboothPage().then((m) => ({ default: m.PhotoboothPage }))
);

const prefetchedPages = new Set<PageId>();

function prefetchPage(pageId: PageId): void {
  if (prefetchedPages.has(pageId)) return;
  prefetchedPages.add(pageId);
  if (pageId === 1) void loadMemoriesPage();
  else if (pageId === 2) void loadMixtapePage();
  else if (pageId === 3) void loadPhotoboothPage();
}

function getInitialRoomCode(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const raw = new URLSearchParams(window.location.search).get('room')?.trim();
  return raw ? raw.toUpperCase() : undefined;
}

export function App() {
  const [initialRoomCode] = useState<string | undefined>(() => getInitialRoomCode());
  const [initialPage] = useState<PageId>(() => (initialRoomCode ? 3 : 1));
  const [currentPage, setCurrentPage] = useState<PageId>(initialPage);
  const [visitedPages, setVisitedPages] = useState<Set<PageId>>(
    () => new Set<PageId>([initialPage])
  );
  const [announcement, setAnnouncement] = useState<string>('');

  const stageRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    prefetchedPages.add(initialPage);
    const preloadRemaining = () => {
      ([1, 2, 3] as const).forEach((pageId) => {
        if (pageId !== initialPage) {
          prefetchPage(pageId);
        }
      });
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(preloadRemaining, { timeout: 1200 });
      return () => {
        win.cancelIdleCallback?.(idleId);
      };
    }

    const timerId = window.setTimeout(preloadRemaining, 800);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [initialPage]);

  const announce = useCallback((message: string) => {
    setAnnouncement('');
    window.requestAnimationFrame(() => {
      setAnnouncement(message);
    });
  }, []);

  const goToPage = useCallback(
    (target: PageId) => {
      if (target < 1 || target > 3) return;
      prefetchPage(target);
      setVisitedPages((prev) => {
        if (prev.has(target)) return prev;
        const next = new Set(prev);
        next.add(target);
        return next;
      });
      setCurrentPage((prev) => {
        if (target === prev) return prev;
        const meta = PAGE_META[target];
        announce(`Page ${meta.number} of 03: ${meta.title}`);
        return target;
      });
    },
    [announce]
  );

  return (
    <>
      <a href="#journal-stage" className="skip-link">
        Skip to journal
      </a>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <AfternoonWindowLight />
      <SectionRail
        currentPage={currentPage}
        onNavigate={goToPage}
        onPrefetch={prefetchPage}
      />

      <div className="journal-shell">
        <main
          id="journal-stage"
          ref={stageRef}
          className={`journal-main${currentPage === 1 ? ' journal-main--book' : ''}`}
          tabIndex={-1}
          aria-label="Year 4 interactive anniversary journal"
        >
          {visitedPages.has(1) && (
            <div
              className={`journal-page-frame${
                currentPage === 1 ? ' journal-page-frame--enter' : ' is-hidden'
              }`}
              aria-hidden={currentPage !== 1}
            >
              <Suspense fallback={null}>
                <MemoriesPage onAnnounce={announce} />
              </Suspense>
            </div>
          )}

          {visitedPages.has(2) && (
            <div
              className={`journal-page-frame${
                currentPage === 2 ? ' journal-page-frame--enter' : ' is-hidden'
              }`}
              aria-hidden={currentPage !== 2}
            >
              <Suspense fallback={null}>
                <MixtapePage onAnnounce={announce} />
              </Suspense>
            </div>
          )}

          {visitedPages.has(3) && (
            <div
              className={`journal-page-frame${
                currentPage === 3 ? ' journal-page-frame--enter' : ' is-hidden'
              }`}
              aria-hidden={currentPage !== 3}
            >
              <Suspense fallback={null}>
                <PhotoboothPage initialRoomCode={initialRoomCode} onAnnounce={announce} />
              </Suspense>
            </div>
          )}
        </main>
      </div>
    </>
  );
}

export default App;
