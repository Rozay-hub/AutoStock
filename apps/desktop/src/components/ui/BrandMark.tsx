/**
 * The AutoStock mark: the A drawn as an engine-bearing half-shell, with its
 * locating tab on the right and the amber size line across it.
 * Master files live in /brand at the repo root.
 */
interface BrandMarkProps {
  size?: number
  /** 'ink' on light backgrounds, 'paper' on dark ones */
  tone?: 'ink' | 'paper'
  className?: string
  title?: string
}

const SHELL_WITH_TAB = 'M14 86V52a36 36 0 0 1 72 0v22h7v12H72V52a22 22 0 0 0-44 0v34Z'
const SHELL_NO_TAB = 'M14 86V52a36 36 0 0 1 72 0v34H72V52a22 22 0 0 0-44 0v34Z'

export function BrandMark({ size = 24, tone = 'ink', className, title }: BrandMarkProps) {
  const shell = tone === 'paper' ? '#FAFAF8' : '#151513'
  const bar = tone === 'paper' ? '#E39A25' : '#D97F06'
  // Below 20px the tab blurs into the leg, so the small version drops it.
  const small = size < 20
  return (
    <svg
      width={(size * (small ? 72 : 79)) / 70}
      height={size}
      viewBox={small ? '14 16 72 70' : '14 16 79 70'}
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <rect x="27" y="62" width="46" height="10" fill={bar} />
      <path d={small ? SHELL_NO_TAB : SHELL_WITH_TAB} fill={shell} />
    </svg>
  )
}

/** Mark plus the AUTOSTOCK wordmark, as used in the sidebar and sign-in screens. */
export function BrandLockup({ size = 22, tone = 'ink', className }: { size?: number; tone?: 'ink' | 'paper'; className?: string }) {
  return (
    <span className={`inline-flex items-center ${className || ''}`} style={{ gap: Math.round(size * 0.36) }}>
      <BrandMark size={size} tone={tone} />
      <span
        className={`display font-bold uppercase leading-none tracking-[0.02em] ${tone === 'paper' ? 'text-paper-50' : 'text-ink-600'}`}
        style={{ fontSize: Math.round(size * 0.78) }}
      >
        AutoStock
      </span>
    </span>
  )
}
