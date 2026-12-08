import React from 'react';

interface CampusPulseLogoProps {
  variant?: 'horizontal' | 'icon' | 'symbol';
  size?: 'sm' | 'md' | 'lg';
  tone?: 'auto' | 'light' | 'dark';
  animated?: boolean;
  className?: string;
}

const ICON_SIZES = {
  sm: 28,
  md: 34,
  lg: 48,
};

export function CampusPulseLogo({
  variant = 'horizontal',
  size = 'md',
  tone = 'auto',
  animated = false,
  className = '',
}: CampusPulseLogoProps) {
  const px = ICON_SIZES[size];

  const mark = (
    <svg
      width={px}
      height={px}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        width="36"
        height="36"
        rx="9"
        className={
          tone === 'light'
            ? 'fill-[#087B50]'
            : tone === 'dark'
            ? 'fill-white/15'
            : 'fill-[#087B50] dark:fill-[#0B8F5E]'
        }
      />
      {/* Architectural campus roof & columns */}
      <path
        d="M8.5 25.5V14.8L18 9.2L27.5 14.8V25.5"
        stroke="#FFFFFF"
        strokeOpacity="0.92"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Connected apex node */}
      <circle cx="18" cy="9.2" r="2.2" fill="#FFFFFF" />
      {/* Precision pulse waveform */}
      <path
        d="M7 21.6H12.3L15.1 15.6L18.7 24.4L21.5 18.6H29"
        stroke="#A7F3D0"
        strokeWidth="2.15"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={animated ? 'cp-pulse-animate' : undefined}
      />
      {/* End connectivity node */}
      <circle cx="28.6" cy="18.6" r="1.6" fill="#A7F3D0" />
    </svg>
  );

  if (variant === 'icon' || variant === 'symbol') {
    return (
      <span className={`inline-flex items-center justify-center shrink-0 ${className}`} aria-label="CampusPulse">
        {mark}
      </span>
    );
  }

  const textSize =
    size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  const textColor =
    tone === 'dark'
      ? 'text-white'
      : tone === 'light'
      ? 'text-[#17231D]'
      : 'text-[#17231D] dark:text-[#F0F5F2]';

  const accentColor =
    tone === 'dark'
      ? 'text-emerald-300'
      : 'text-[#087B50] dark:text-emerald-400';

  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
      {mark}
      <span className={`font-bold tracking-tight font-display ${textSize} ${textColor}`}>
        Campus<span className={accentColor}>Pulse</span>
      </span>
    </span>
  );
}
