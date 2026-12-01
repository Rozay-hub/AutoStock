import React from 'react'

interface CardProps {
  children: React.ReactNode
  className?: string
  padding?: 'none' | 'sm' | 'md' | 'lg'
}

const paddingStyles = {
  none: '',
  sm: 'p-3',
  md: 'p-5',
  lg: 'p-7',
}

/** A ruled panel. No shadow: the border does the work. */
export function Card({ children, className = '', padding = 'md' }: CardProps) {
  return (
    <div className={`rounded-lg border border-border bg-surface-panel ${paddingStyles[padding]} ${className}`}>
      {children}
    </div>
  )
}

interface CardHeaderProps {
  title: string
  subtitle?: string
  action?: React.ReactNode
}

export function CardHeader({ title, subtitle, action }: CardHeaderProps) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-4">
      <div className="min-w-0">
        <h3 className="text-section text-ink-600">{title}</h3>
        {subtitle && <p className="mt-0.5 text-meta">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

interface StatCardProps {
  title: string
  value: string | number
  subtitle?: string
  icon?: React.ReactNode
  trend?: {
    value: number
    label: string
    positive?: boolean
  }
}

export function StatCard({ title, value, subtitle, trend }: StatCardProps) {
  return (
    <div className="min-w-0">
      <p className="label">{title}</p>
      <p className="num mt-1 text-xl font-semibold text-ink-600">{value}</p>
      {subtitle && <p className="mt-0.5 text-meta">{subtitle}</p>}
      {trend && (
        <p className={`num mt-1 text-xs ${trend.positive ? 'text-green-600' : 'text-red-500'}`}>
          {trend.positive ? '▲' : '▼'} {trend.value}% {trend.label}
        </p>
      )}
    </div>
  )
}

/** Section heading with a hairline rule, used inside pages instead of boxing everything in cards. */
export function SectionHeading({
  title,
  meta,
  action,
  className = '',
}: {
  title: string
  meta?: React.ReactNode
  action?: React.ReactNode
  className?: string
}) {
  return (
    <div className={`flex items-end justify-between gap-4 border-b border-border-strong pb-2 ${className}`}>
      <div className="flex min-w-0 items-baseline gap-3">
        <h2 className="text-section text-ink-600">{title}</h2>
        {meta && <span className="truncate text-meta">{meta}</span>}
      </div>
      {action && <div className="shrink-0 text-[13px]">{action}</div>}
    </div>
  )
}
