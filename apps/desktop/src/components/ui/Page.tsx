import React from 'react'

/**
 * Page header. One line of title, optional real context (counts, dates), actions on the right.
 * No filler subtitles: if there's nothing useful to say, say nothing.
 */
export function PageHeader({
  title,
  meta,
  actions,
  back,
  className = '',
}: {
  title: React.ReactNode
  meta?: React.ReactNode
  actions?: React.ReactNode
  back?: React.ReactNode
  className?: string
}) {
  return (
    <header className={`mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 ${className}`}>
      <div className="min-w-0">
        {back && <div className="mb-1.5 text-[13px]">{back}</div>}
        <h1 className="display text-[28px] font-semibold leading-[1.1] text-ink-600">{title}</h1>
        {meta && <div className="mt-1 text-[13px] text-paper-500">{meta}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

/** Segmented control: a row of mutually exclusive options. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = 'md',
  className = '',
}: {
  value: T
  onChange: (value: T) => void
  options: Array<{ value: T; label: React.ReactNode; hint?: string }>
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const h = size === 'sm' ? 'h-7 text-xs' : size === 'lg' ? 'h-10 text-sm' : 'h-8 text-[13px]'
  return (
    <div className={`inline-flex rounded-md border border-border-strong bg-surface-panel p-0.5 ${className}`} role="radiogroup">
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={opt.hint}
            onClick={() => onChange(opt.value)}
            className={`${h} flex-1 whitespace-nowrap rounded-[3px] px-3 font-medium transition-colors ${
              active ? 'bg-ink-600 text-paper-50' : 'text-paper-600 hover:bg-paper-100 hover:text-ink-600'
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-paper-300 border-r-ink-600 ${className}`}
      aria-label="Loading"
    />
  )
}

/** Skeleton rows shaped like a ledger table, used instead of a lone spinner. */
export function PageLoading({ rows = 8 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="skeleton mb-6 h-7 w-48" />
      <div className="rounded-md border border-border bg-surface-panel">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-6 border-b border-border px-3 py-3 last:border-b-0">
            <div className="skeleton h-3.5" style={{ width: `${28 + ((i * 17) % 30)}%` }} />
            <div className="skeleton h-3.5 w-24" />
            <div className="skeleton ml-auto h-3.5 w-20" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />
}

/** Empty state: a plain sentence and, if useful, one action. */
export function Empty({ children, action, className = '' }: { children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={`px-4 py-10 text-center text-sm text-paper-500 ${className}`}>
      <p>{children}</p>
      {action && <div className="mt-3 inline-flex">{action}</div>}
    </div>
  )
}

/** Figure: label over a mono number. */
export function Figure({
  label,
  value,
  note,
  tone = 'default',
  size = 'md',
}: {
  label: React.ReactNode
  value: React.ReactNode
  note?: React.ReactNode
  tone?: 'default' | 'bad' | 'signal' | 'muted'
  size?: 'md' | 'lg' | 'xl'
}) {
  const toneClass =
    tone === 'bad' ? 'text-red-500' : tone === 'signal' ? 'text-amber-600' : tone === 'muted' ? 'text-paper-400' : 'text-ink-600'
  const sizeClass = size === 'xl' ? 'display text-[44px] leading-none' : size === 'lg' ? 'text-2xl' : 'text-lg'
  return (
    <div className="min-w-0">
      <p className="label">{label}</p>
      <p className={`num mt-1.5 font-semibold tracking-[-0.02em] ${sizeClass} ${toneClass}`}>{value}</p>
      {note && <p className="mt-1 text-[12px] text-paper-500">{note}</p>}
    </div>
  )
}

/** Inline notice bar. */
export function Notice({
  tone = 'default',
  children,
  action,
  className = '',
}: {
  tone?: 'default' | 'signal' | 'bad' | 'good'
  children: React.ReactNode
  action?: React.ReactNode
  className?: string
}) {
  const tones = {
    default: 'border-border-strong bg-paper-50 text-paper-700',
    signal: 'border-amber-300 bg-amber-50 text-amber-800',
    bad: 'border-red-200 bg-red-50 text-red-700',
    good: 'border-green-200 bg-green-50 text-green-700',
  }
  return (
    <div className={`flex items-start justify-between gap-4 rounded-md border px-3 py-2.5 text-[13px] ${tones[tone]} ${className}`}>
      <div className="min-w-0">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

/** Small dropdown for secondary actions, so rows and headers don't carry a button for every task. */
export function Menu({
  label = 'More',
  items,
  align = 'right',
  compact = false,
}: {
  compact?: boolean
  label?: React.ReactNode
  items: Array<{ label: React.ReactNode; onClick: () => void; tone?: 'default' | 'bad'; disabled?: boolean; hint?: string } | null | false>
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const list = items.filter(Boolean) as Array<{ label: React.ReactNode; onClick: () => void; tone?: 'default' | 'bad'; disabled?: boolean; hint?: string }>
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        className={
          compact
            ? 'inline-flex h-7 items-center rounded px-2 text-[13px] font-semibold tracking-widest text-paper-600 hover:bg-paper-100 hover:text-ink-600'
            : 'inline-flex h-9 items-center gap-1.5 rounded-md border border-border-strong bg-surface-panel px-3 text-sm font-medium text-ink-600 hover:bg-paper-50'
        }
        aria-label={compact ? 'More actions' : undefined}
      >
        {label}
        {!compact && <svg className="h-3.5 w-3.5 text-paper-500" fill="none" viewBox="0 0 20 20" stroke="currentColor"><path strokeLinecap="square" strokeWidth={1.8} d="M6 8l4 4 4-4" /></svg>}
      </button>
      {open && (
        <div
          role="menu"
          className={`absolute z-30 mt-1 min-w-[200px] overflow-hidden rounded-md border border-border-strong bg-surface-panel py-1 shadow-lg ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {list.map((item, i) => (
            <button
              key={i}
              role="menuitem"
              type="button"
              disabled={item.disabled}
              title={item.hint}
              onClick={(e) => {
                e.stopPropagation()
                setOpen(false)
                item.onClick()
              }}
              className={`block w-full px-3 py-2 text-left text-[13.5px] disabled:cursor-not-allowed disabled:opacity-40 ${
                item.tone === 'bad' ? 'text-red-600 hover:bg-red-50' : 'text-ink-600 hover:bg-paper-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
