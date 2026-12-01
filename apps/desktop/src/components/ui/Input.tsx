import React, { forwardRef, useLayoutEffect, useRef, useState } from 'react'

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
  hint?: string
  leftIcon?: React.ReactNode
  rightIcon?: React.ReactNode
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, hint, leftIcon, rightIcon, className = '', id, type, ...props }, ref) => {
    const inputId = id || label?.toLowerCase().replace(/\s+/g, '-')
    // Every password field gets a Show/Hide toggle so people can check what they typed.
    const isPassword = type === 'password'
    const [revealed, setRevealed] = useState(false)
    const innerRef = useRef<HTMLInputElement | null>(null)
    const pendingCaret = useRef<[number, number] | null>(null)
    const setRefs = (el: HTMLInputElement | null) => {
      innerRef.current = el
      if (typeof ref === 'function') ref(el)
      else if (ref) (ref as React.MutableRefObject<HTMLInputElement | null>).current = el
    }
    // Changing an input's type resets the cursor to the start, so remember where it was and put it back.
    const toggleReveal = () => {
      const el = innerRef.current
      if (el) {
        const end = el.value.length
        pendingCaret.current =
          document.activeElement === el ? [el.selectionStart ?? end, el.selectionEnd ?? end] : [end, end]
      }
      setRevealed((v) => !v)
    }
    useLayoutEffect(() => {
      const el = innerRef.current
      const caret = pendingCaret.current
      if (!el || !caret) return
      pendingCaret.current = null
      el.focus()
      try {
        el.setSelectionRange(caret[0], caret[1])
      } catch {
        /* some input types don't support selection */
      }
    }, [revealed])
    const revealToggle = isPassword ? (
      <button
        type="button"
        onClick={toggleReveal}
        onMouseDown={(e) => e.preventDefault()}
        aria-label={revealed ? 'Hide password' : 'Show password'}
        aria-pressed={revealed}
        className="pointer-events-auto rounded px-1.5 py-0.5 text-[12px] font-medium text-paper-500 hover:bg-paper-100 hover:text-ink-600"
      >
        {revealed ? 'Hide' : 'Show'}
      </button>
    ) : null
    const trailing = rightIcon ?? revealToggle
    const inputType = isPassword && revealed ? 'text' : type

    return (
      <div className="w-full">
        {label && (
          <label htmlFor={inputId} className="mb-1 block text-[13px] font-medium text-paper-700">
            {label}
          </label>
        )}

        <div className="relative">
          {leftIcon && (
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 text-paper-400">
              {leftIcon}
            </div>
          )}

          <input
            ref={setRefs}
            id={inputId}
            type={inputType}
            className={`
              block h-9 w-full rounded-md border text-sm text-ink-600
              transition-colors duration-100
              disabled:cursor-not-allowed disabled:bg-paper-100 disabled:text-paper-500
              ${error ? 'border-red-400 bg-red-50' : 'border-border-strong bg-surface-panel hover:border-paper-400'}
              ${leftIcon ? 'pl-9' : 'pl-3'}
              ${isPassword && !rightIcon ? 'pr-16' : trailing ? 'pr-9' : 'pr-3'}
              ${className}
            `}
            aria-invalid={!!error}
            {...props}
          />

          {trailing && (
            <div className="absolute inset-y-0 right-0 flex items-center pr-1.5 text-paper-400">{trailing}</div>
          )}
        </div>

        {error && <p className="mt-1 text-[13px] text-red-600">{error}</p>}
        {hint && !error && <p className="mt-1 text-meta">{hint}</p>}
      </div>
    )
  }
)

Input.displayName = 'Input'
