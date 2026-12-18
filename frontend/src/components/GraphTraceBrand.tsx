import type { CSSProperties } from 'react';

interface GraphTraceBrandProps {
  size?: number;
  showText?: boolean;
  compact?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function GraphTraceBrand({
  size = 28,
  showText = true,
  compact = false,
  className = '',
  style,
}: GraphTraceBrandProps) {
  return (
    <span
      className={`gt-brand-mark ${compact ? 'compact' : ''} ${className}`.trim()}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 10,
        fontWeight: 600,
        letterSpacing: '-0.02em',
        color: 'var(--text-primary)',
        whiteSpace: 'nowrap',
        ...style,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        style={{ flexShrink: 0 }}
      >
        <rect
          x="1.5"
          y="1.5"
          width="29"
          height="29"
          rx="8"
          fill="rgba(20, 38, 56, 0.9)"
          stroke="rgba(185, 208, 227, 0.24)"
          strokeWidth="1.2"
        />
        <path
          d="M22.5 10.5A8.5 8.5 0 1 0 24 17.5H16.5"
          stroke="#EDF5FA"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M16.5 17.5L22.5 10.5"
          stroke="rgba(185, 208, 227, 0.55)"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <circle cx="22.5" cy="10.5" r="2.3" fill="#FF9857" />
        <circle cx="16.5" cy="17.5" r="2.1" fill="#B9D0E3" />
        <circle cx="9.2" cy="16" r="1.7" fill="#EDF5FA" />
      </svg>
      {showText && !compact && (
        <span style={{ fontSize: 15, fontFamily: 'var(--alpine-display)', fontWeight: 600 }}>
          GraphTrace <em style={{ color: 'var(--primary)', fontStyle: 'normal', fontWeight: 500 }}>Studio</em>
        </span>
      )}
    </span>
  );
}
