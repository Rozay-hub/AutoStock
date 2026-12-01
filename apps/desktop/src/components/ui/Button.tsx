import React from 'react'

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'outline' | 'signal'
type ButtonSize = 'xs' | 'sm' | 'md' | 'lg'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  fullWidth?: boolean
  /** Keyboard shortcut shown at the right edge, e.g. "F12" */
  shortcut?: string
  /** Turn off the press-down scale (e.g. for buttons inside dense rows that move). */
  noPress?: boolean
  children: React.ReactNode
}

const variantStyles: Record<ButtonVariant, string> = {
  primary: 'bg-ink-600 text-paper-50 hover:bg-black border border-ink-600',
  signal: 'bg-amber-500 text-ink-600 hover:bg-amber-400 border border-amber-600',
  secondary: 'bg-surface-panel text-ink-600 hover:bg-paper-50 border border-border-strong',
  outline: 'bg-transparent text-ink-600 hover:bg-paper-100 border border-ink-600',
  danger: 'bg-surface-panel text-red-600 hover:bg-red-50 border border-red-200',
  ghost: 'bg-transparent text-paper-700 hover:bg-paper-200/60 hover:text-ink-600 border border-transparent',
}

const sizeStyles: Record<ButtonSize, string> = {
  // xs/sm stay visually compact; the ::after strip extends the clickable area to 40px tall.
  xs: "relative h-7 px-2 text-xs gap-1.5 after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']",
  sm: "relative h-8 px-3 text-[13px] gap-1.5 after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']",
  md: 'h-9 px-3.5 text-sm gap-2',
  lg: 'h-12 px-5 text-[15px] gap-2',
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  fullWidth = false,
  shortcut,
  noPress = false,
  disabled,
  className = '',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      className={`
        inline-flex select-none items-center justify-center whitespace-nowrap rounded-md font-medium
        transition-[background-color,border-color,transform] duration-100 ease-out ${noPress ? '' : 'active:scale-[0.96]'}
        disabled:cursor-not-allowed disabled:opacity-45
        ${variantStyles[variant]}
        ${sizeStyles[size]}
        ${fullWidth ? 'w-full' : ''}
        ${className}
      `}
      disabled={disabled || loading}
      {...props}
    >
      {loading && (
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden />
      )}
      {children}
      {shortcut && (
        <span
          className={`ml-auto rounded-sm border px-1 font-mono text-[10px] leading-4 ${
            variant === 'primary' ? 'border-paper-50/30 text-paper-50/70' : 'border-current/30 opacity-60'
          }`}
        >
          {shortcut}
        </span>
      )}
    </button>
  )
}
