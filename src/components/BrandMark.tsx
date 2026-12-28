import React from 'react';

interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * OpenStudio Signature "OS" Architectural Monogram
 * Precision geometric O + S cinema viewfinder emblem, zero generic letter boxes.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({ size = 28, className = '' }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`os-brand-mark ${className}`.trim()}
      aria-hidden="true"
    >
      <rect
        x="1"
        y="1"
        width="38"
        height="38"
        rx="10"
        className="os-mark-bg"
      />
      <rect
        x="1.5"
        y="1.5"
        width="37"
        height="37"
        rx="9.5"
        className="os-mark-border"
      />
      {/* Architectural "O" — precision cinema ring */}
      <rect
        x="7.5"
        y="12.25"
        width="11.2"
        height="15.5"
        rx="5.6"
        className="os-mark-stroke"
        strokeWidth="2.55"
      />
      {/* Architectural "S" — balanced geometric twin-arc */}
      <path
        d="M31.6 15.7C31.2 13.7 29.4 12.35 26.85 12.35C24.2 12.35 22.35 13.75 22.35 15.8C22.35 17.7 23.75 18.8 26.5 19.45L28.1 19.85C30.85 20.5 32.25 21.75 32.25 23.95C32.25 26.3 30.15 27.8 27.1 27.8C24.25 27.8 22.3 26.35 21.9 24.15"
        className="os-mark-stroke"
        strokeWidth="2.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
