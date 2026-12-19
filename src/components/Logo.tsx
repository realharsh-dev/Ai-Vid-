import { useId } from 'react';
import { cn } from '../lib/utils';

interface LogoProps {
  size?: number;
  className?: string;
  showWord?: boolean;
  onClick?: () => void;
  asButton?: boolean;
}

export function LogoMark({ size = 32 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="logo-mark"
    >
      <defs>
        <linearGradient id={`lg-${id}`} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFB15C" />
          <stop offset="0.48" stopColor="#FF5D6C" />
          <stop offset="1" stopColor="#9B6BFF" />
        </linearGradient>
        <linearGradient id={`sh-${id}`} x1="8" y1="8" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ffffff" stopOpacity="0.36" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9.5" fill={`url(#lg-${id})`} />
      <rect x="0.75" y="0.75" width="30.5" height="30.5" rx="8.75" stroke="white" strokeOpacity="0.18" strokeWidth="1.5" />
      <rect width="32" height="18" rx="9.5" fill={`url(#sh-${id})`} />
      <path d="M12.4 9.6L22.7 16L12.4 22.4V9.6Z" fill="#0A0912" />
      <circle cx="23.2" cy="8.4" r="2" fill="#fff" fillOpacity="0.92" />
    </svg>
  );
}

export function Logo({ size = 32, className, showWord = true, onClick, asButton }: LogoProps) {
  const content = (
    <>
      <LogoMark size={size} />
      {showWord && (
        <span className="logo-word">
          Free<span>Reel</span>
        </span>
      )}
    </>
  );
  if (asButton || onClick) {
    return (
      <button type="button" className={cn('logo', className)} onClick={onClick} aria-label="FreeReel home">
        {content}
      </button>
    );
  }
  return <div className={cn('logo', className)}>{content}</div>;
}
