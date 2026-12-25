/** Sleeper's robot, flat: marks which account is the Sleeper one. */
export function SleeperIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <rect width="24" height="24" rx="5.5" fill="#15263a" />
      <circle cx="12.2" cy="3.7" r="1.5" fill="#e6eaf5" />
      <path d="M11.7 4.6h1v2.6h-1z" fill="#e6eaf5" />
      <path d="M12 6.4c5 0 8.1 3.6 8.1 8 0 4.5-3 7.1-8.1 7.1s-8.1-2.6-8.1-7.1c0-4.4 3.1-8 8.1-8z" fill="#e6eaf5" />
      <path d="M9.2 12.4h5.6c2.3 0 3.9 1.1 3.9 3.2 0 2.7-2.7 4.4-6.7 4.4s-6.7-1.7-6.7-4.4c0-2.1 1.6-3.2 3.9-3.2z" fill="#15263a" />
      <path d="M6.9 14.7l3.7 2.5c-2 .5-3.5-.4-3.7-2.5zM17.1 14.7l-3.7 2.5c2 .5 3.5-.4 3.7-2.5z" fill="#12d6d6" />
    </svg>
  )
}
