import type { ReactNode } from 'react'

/**
 * Line icons in the Atelier icon style: 2.2-unit stroke on a 64-unit grid,
 * round caps and joins, drawn in the current text color.
 */
function Icon({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <svg
      className={`icon ${className}`}
      width="18"
      height="18"
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="4.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export const SunIcon = () => (
  <Icon>
    <circle cx="32" cy="32" r="11" />
    <path d="M32 6v7M32 51v7M6 32h7M51 32h7M13.6 13.6l5 5M45.4 45.4l5 5M13.6 50.4l5-5M45.4 18.6l5-5" />
  </Icon>
)

export const MoonIcon = () => (
  <Icon>
    <path d="M52 38.5A22 22 0 0 1 25.5 12 22 22 0 1 0 52 38.5Z" />
  </Icon>
)

export const LinkIcon = () => (
  <Icon>
    <path d="M27 37a11 11 0 0 0 15.6 0l9-9A11 11 0 0 0 36 12.400l-4 4" />
    <path d="M37 27a11 11 0 0 0-15.600 0l-9 9A11 11 0 0 0 28 51.600l4-4" />
  </Icon>
)

/** Draws itself once when it appears (vg-motion-icon), then rests. */
export const CheckIcon = () => (
  <Icon className="icon-draw">
    <path d="M12 34l13 13 27-29" pathLength="1" />
  </Icon>
)

export const DownloadIcon = () => (
  <Icon>
    <path d="M32 8v32M19 28l13 13 13-13M10 54h44" />
  </Icon>
)
