import React, { forwardRef } from 'react'

interface SelectOption {
  value: string
  label: string
}

interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  label?: string
  error?: string
  hint?: string
  options: SelectOption[]
  placeholder?: string
}

const CHEVRON =
  "url(\"data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3e%3cpath stroke='%237A7366' stroke-linecap='square' stroke-width='1.6' d='M6 8l4 4 4-4'/%3e%3c/svg%3e\")"

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, error, hint, options, placeholder, className = '', id, ...props }, ref) => {
    const selectId = id || label?.toLowerCase().replace(/\s+/g, '-')

    return (
      <div className="w-full">
        {label && (
          <label htmlFor={selectId} className="mb-1 block text-[13px] font-medium text-paper-700">
            {label}
          </label>
        )}

        <select
          ref={ref}
          id={selectId}
          className={`
            block h-9 w-full appearance-none rounded-md border bg-no-repeat pl-3 text-sm text-ink-600
            transition-colors duration-100
            disabled:cursor-not-allowed disabled:bg-paper-100
            ${error ? 'border-red-400 bg-red-50' : 'border-border-strong bg-surface-panel hover:border-paper-400'}
            ${className}
          `}
          style={{
            backgroundImage: CHEVRON,
            backgroundPosition: 'right 0.5rem center',
            backgroundSize: '1.25em 1.25em',
            paddingRight: '2rem',
          }}
          {...props}
        >
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        {error && <p className="mt-1 text-[13px] text-red-600">{error}</p>}
        {hint && !error && <p className="mt-1 text-meta">{hint}</p>}
      </div>
    )
  }
)

Select.displayName = 'Select'
