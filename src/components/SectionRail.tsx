import { useId, type ReactNode } from 'react';
import type { PageId } from '../types/journal';
import './SectionRail.css';

export interface SectionRailProps {
  currentPage: PageId;
  onNavigate: (page: PageId) => void;
  onPrefetch?: (page: PageId) => void;
}

interface RailItem {
  pageId: PageId;
  label: string;
  renderIcon: () => ReactNode;
}

function SunsetSvg({ children }: { children: ReactNode }) {
  const rawId = useId();
  const gradId = `rail-sunset-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <svg
      className="section-rail__svg"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#e6a96b" />
          <stop offset="52%" stopColor="#c97b5d" />
          <stop offset="100%" stopColor="#4a3b34" />
        </linearGradient>
      </defs>
      <g className="section-rail__svg-base" stroke="currentColor">
        {children}
      </g>
      <g className="section-rail__svg-grad" stroke={`url(#${gradId})`}>
        {children}
      </g>
    </svg>
  );
}

function JournalIcon() {
  return (
    <SunsetSvg>
      <path d="M12 6.5C9.8 5.2 6.5 5 4 5.8v12.4c2.5-.8 5.8-.6 8 .8" />
      <path d="M12 6.5c2.2-1.3 5.5-1.5 8-.7v12.4c-2.5-.8-5.8-.6-8 .8" />
      <path d="M12 6.5V19" />
      <path d="M6.5 9.6h3" />
      <path d="M6.5 12.4h2.5" />
      <path d="M14.5 9.6h3" />
      <path d="M14.5 12.4h2.2" />
    </SunsetSvg>
  );
}

function TapesIcon() {
  return (
    <SunsetSvg>
      <rect x="3" y="5.5" width="18" height="13" rx="2.2" />
      <circle cx="8.2" cy="11.2" r="2" />
      <circle cx="15.8" cy="11.2" r="2" />
      <path d="M10.2 11.2h3.6" />
      <path d="M8.2 13.2h7.6" />
      <path d="M7 18.5l1.2-2.6h7.6l1.2 2.6" />
    </SunsetSvg>
  );
}

function PhotoboothIcon() {
  return (
    <SunsetSvg>
      <rect x="3.2" y="6.2" width="17.6" height="12.3" rx="2.4" />
      <path d="M8.2 6.2L9.5 4.2h5l1.3 2" />
      <circle cx="12" cy="12.4" r="3.3" />
      <circle cx="12" cy="12.4" r="1.15" />
      <path d="M6 9.2h1.3" />
    </SunsetSvg>
  );
}

const RAIL_ITEMS: RailItem[] = [
  {
    pageId: 1,
    label: 'Journal',
    renderIcon: () => <JournalIcon />,
  },
  {
    pageId: 2,
    label: 'Tapes',
    renderIcon: () => <TapesIcon />,
  },
  {
    pageId: 3,
    label: 'Photobooth',
    renderIcon: () => <PhotoboothIcon />,
  },
];

export function SectionRail({ currentPage, onNavigate, onPrefetch }: SectionRailProps) {
  return (
    <nav className="section-rail" aria-label="Section navigation">
      {RAIL_ITEMS.map(({ pageId, label, renderIcon }) => {
        const isActive = currentPage === pageId;
        return (
          <button
            key={pageId}
            type="button"
            className={`section-rail__item section-rail__primary${isActive ? ' is-active' : ''}`}
            onClick={() => onNavigate(pageId)}
            onPointerEnter={() => onPrefetch?.(pageId)}
            onFocus={() => onPrefetch?.(pageId)}
            aria-label={label}
            aria-current={isActive ? 'page' : undefined}
          >
            <span className="section-rail__glow" aria-hidden="true" />
            <span className="section-rail__icon">{renderIcon()}</span>
            <span className="section-rail__indicator" aria-hidden="true" />
            <span className="section-rail__tooltip" aria-hidden="true">
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
