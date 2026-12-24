/**
 * The Lineup Lab mark: a goalpost that holds its liquid like a beaker. Drawn inline so it can never show as a
 * broken image (the same artwork as public/icon.svg, which the manifest and favicon use).
 */
export function LogoMark({ size = 28, radius = 15 }: { size?: number; radius?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className="shrink-0">
      <rect width="64" height="64" rx={radius} fill="#24714f" />
      <path d="M17 23.5c5-3.2 10-3.2 15 0s10 3.2 15 0V35a5 5 0 0 1-5 5H22a5 5 0 0 1-5-5z" fill="#d6f25c" />
      <path d="M17 11.5V35a5 5 0 0 0 5 5h20a5 5 0 0 0 5-5V11.5M32 40v13" fill="none" stroke="#f4f6ec" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
