import {
  FRAME_STYLES,
  PAPER_TONES,
  type FrameStyleId,
  type PaperToneId,
} from '../../utils/stripCompositor';

export interface FrameStripPreviewProps {
  frameStyle: FrameStyleId;
  paperTone?: PaperToneId;
  /** Optional captured slot count (fills completed cells to show live progress) */
  filledCount?: number;
  className?: string;
}

/**
 * Exact, scale-accurate SVG miniature replica of each archival photo print.
 * Uses the identical pixel geometry (`width`, `height`, `cells`, `gutter`) from
 * `FRAME_STYLES` with `preserveAspectRatio="xMidYMid meet"` so it never stretches.
 */
export function FrameStripPreview({
  frameStyle,
  paperTone = 'ivory',
  filledCount = 0,
  className = '',
}: FrameStripPreviewProps) {
  const meta = FRAME_STYLES[frameStyle];
  const tone = PAPER_TONES[paperTone];
  const { width, height, padX, headerH, footerH, cells } = meta;
  const footerLineY = height - footerH + 22;

  const isDark = paperTone === 'obsidian';
  const leftFill = isDark ? '#32302c' : '#dcd8cf';
  const rightFill = isDark ? '#3c3934' : '#d2ccc1';
  const filledLeft = isDark ? '#5a4e42' : '#c9b7a3';
  const filledRight = isDark ? '#6b5b4b' : '#b9a690';
  const strokeMain = isDark ? 'rgba(245, 242, 234, 0.22)' : 'rgba(29, 29, 27, 0.2)';
  const ruleStroke = isDark ? 'rgba(245, 242, 234, 0.16)' : 'rgba(29, 29, 27, 0.15)';
  const textFill = isDark ? 'rgba(245, 242, 234, 0.65)' : 'rgba(29, 29, 27, 0.5)';

  return (
    <svg
      className={className}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      style={{
        aspectRatio: `${width} / ${height}`,
      }}
    >
      {/* Archival paper sheet */}
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        rx={18}
        fill={tone.bgMid}
      />

      {/* Outer print hairline */}
      <rect
        x={14}
        y={14}
        width={width - 28}
        height={height - 28}
        rx={8}
        fill="none"
        stroke={strokeMain}
        strokeWidth={Math.max(4, width * 0.004)}
      />

      {/* Top header rule & minimal micro-bars */}
      <rect
        x={padX}
        y={38}
        width={Math.min(220, width * 0.3)}
        height={14}
        rx={4}
        fill={textFill}
      />
      <rect
        x={width - padX - Math.min(200, width * 0.26)}
        y={38}
        width={Math.min(200, width * 0.26)}
        height={14}
        rx={4}
        fill={ruleStroke}
      />
      <line
        x1={padX}
        y1={headerH - 20}
        x2={width - padX}
        y2={headerH - 20}
        stroke={ruleStroke}
        strokeWidth={Math.max(3, width * 0.0025)}
      />

      {/* Exact split-diptych cells */}
      {cells.map((cell) => {
        const isFilled = cell.index < filledCount;
        return (
          <g key={cell.index}>
            {/* Left lens half */}
            <rect
              x={cell.x}
              y={cell.y}
              width={cell.halfW}
              height={cell.h}
              fill={isFilled ? filledLeft : leftFill}
            />
            {/* Right lens half */}
            <rect
              x={cell.x + cell.halfW + cell.gutter}
              y={cell.y}
              width={cell.halfW}
              height={cell.h}
              fill={isFilled ? filledRight : rightFill}
            />
            {/* Subtle portrait silhouettes inside each half */}
            <circle
              cx={cell.x + cell.halfW * 0.5}
              cy={cell.y + cell.h * 0.42}
              r={Math.min(cell.halfW, cell.h) * 0.14}
              fill={isDark ? 'rgba(245,242,234,0.14)' : 'rgba(29,29,27,0.1)'}
            />
            <circle
              cx={cell.x + cell.halfW + cell.gutter + cell.halfW * 0.5}
              cy={cell.y + cell.h * 0.42}
              r={Math.min(cell.halfW, cell.h) * 0.14}
              fill={isDark ? 'rgba(245,242,234,0.14)' : 'rgba(29,29,27,0.1)'}
            />
            {/* Center gutter */}
            <rect
              x={cell.x + cell.halfW}
              y={cell.y}
              width={cell.gutter}
              height={cell.h}
              fill={tone.gutter}
            />
            {/* Cell border */}
            <rect
              x={cell.x}
              y={cell.y}
              width={cell.w}
              height={cell.h}
              fill="none"
              stroke={strokeMain}
              strokeWidth={Math.max(3, width * 0.0028)}
            />
          </g>
        );
      })}

      {/* Footer rule + title/date stamp bars */}
      <line
        x1={padX}
        y1={footerLineY}
        x2={width - padX}
        y2={footerLineY}
        stroke={ruleStroke}
        strokeWidth={Math.max(3, width * 0.0025)}
      />
      <rect
        x={width * 0.5 - Math.min(260, width * 0.34) * 0.5}
        y={footerLineY + (meta.orientation === 'landscape' ? 34 : 44)}
        width={Math.min(260, width * 0.34)}
        height={24}
        rx={5}
        fill={textFill}
      />
      <rect
        x={width * 0.5 - Math.min(200, width * 0.26) * 0.5}
        y={footerLineY + (meta.orientation === 'landscape' ? 74 : 84)}
        width={Math.min(200, width * 0.26)}
        height={14}
        rx={4}
        fill={ruleStroke}
      />
    </svg>
  );
}
