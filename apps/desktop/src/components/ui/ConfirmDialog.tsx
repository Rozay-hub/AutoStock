import { useCallback, useRef, useState } from 'react'
import { Modal } from './Modal'
import { Button } from './Button'

export interface ConfirmOptions {
  title: string
  body?: React.ReactNode
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  /** Shows an optional text field (e.g. a reason) and returns what was typed. */
  inputLabel?: string
  inputPlaceholder?: string
}

type Pending = ConfirmOptions & { resolve: (r: { ok: boolean; value: string }) => void }

/**
 * In-app replacement for window.confirm / window.prompt.
 * const [confirmDialog, confirm] = useConfirm()
 * const { ok, value } = await confirm({ title, confirmLabel })
 * Render {confirmDialog} once in the component.
 */
export function useConfirm(): [React.ReactNode, (opts: ConfirmOptions) => Promise<{ ok: boolean; value: string }>] {
  const [pending, setPending] = useState<Pending | null>(null)
  const [value, setValue] = useState('')
  const pendingRef = useRef<Pending | null>(null)

  const ask = useCallback((opts: ConfirmOptions) => {
    return new Promise<{ ok: boolean; value: string }>((resolve) => {
      const next = { ...opts, resolve }
      pendingRef.current = next
      setValue('')
      setPending(next)
    })
  }, [])

  const finish = (ok: boolean) => {
    const current = pendingRef.current
    pendingRef.current = null
    setPending(null)
    current?.resolve({ ok, value: value.trim() })
  }

  const dialog = pending ? (
    <Modal
      isOpen
      onClose={() => finish(false)}
      title={pending.title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => finish(false)}>{pending.cancelLabel || 'Cancel'}</Button>
          <Button variant={pending.danger ? 'danger' : 'primary'} onClick={() => finish(true)} autoFocus>
            {pending.confirmLabel}
          </Button>
        </>
      }
    >
      {pending.body && <div className="text-[14px] leading-relaxed text-paper-700">{pending.body}</div>}
      {pending.inputLabel && (
        <label className="mt-4 block">
          <span className="label">{pending.inputLabel}</span>
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') finish(true) }}
            placeholder={pending.inputPlaceholder}
            className="mt-1.5 h-9 w-full rounded-md border border-border-strong bg-surface-panel px-3 text-[14px] text-ink-600"
          />
        </label>
      )}
    </Modal>
  ) : null

  return [dialog, ask]
}
