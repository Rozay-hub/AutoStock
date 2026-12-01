import React from 'react'

/**
 * Sign-in / sign-up frame. Left: a dark counter-ledger panel that says what AutoStock does in plain words.
 * Right: the form, left-aligned, no floating card.
 */
export function AuthShell({ title, intro, children }: { title: string; intro?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen bg-surface-panel lg:grid-cols-[minmax(380px,5fr)_7fr]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-ink-600 px-12 py-12 text-paper-200 lg:flex">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-[3px] bg-amber-500 font-mono text-[13px] font-semibold text-ink-600">A</span>
          <span className="display text-[19px] font-bold uppercase tracking-[0.03em] text-paper-50">AutoStock</span>
        </div>

        <div>
          <p className="display max-w-[15ch] text-[44px] font-semibold leading-[1.02] tracking-[-0.02em] text-paper-50">
            Know what's on the shelf, and who owes you.
          </p>
          <dl className="mt-10 grid max-w-sm grid-cols-[auto_1fr] gap-x-4 gap-y-3 border-t border-paper-50/15 pt-6 text-[13.5px]">
            <dt className="mt-[7px] h-1.5 w-1.5 bg-amber-500" />
            <dd>Sell from the counter PC or a phone. No internet needed.</dd>
            <dt className="mt-[7px] h-1.5 w-1.5 bg-amber-500" />
            <dd>Every size of every part, counted as you sell.</dd>
            <dt className="mt-[7px] h-1.5 w-1.5 bg-amber-500" />
            <dd>Credit customers, balances and payments in one place.</dd>
          </dl>
        </div>

        <p className="text-[12px] text-paper-400">Made for auto-parts dealers.</p>
      </aside>

      <main className="flex items-center px-6 py-12 sm:px-12 lg:px-20">
        <div className="w-full max-w-[400px]">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <span className="flex h-6 w-6 items-center justify-center rounded-[3px] bg-ink-600 font-mono text-[12px] font-semibold text-amber-400">A</span>
            <span className="display text-[17px] font-bold uppercase tracking-[0.02em] text-ink-600">AutoStock</span>
          </div>
          <h1 className="display text-[32px] font-semibold leading-[1.05] text-ink-600">{title}</h1>
          {intro && <p className="mt-2 text-[14px] leading-relaxed text-paper-600">{intro}</p>}
          <div className="mt-8">{children}</div>
        </div>
      </main>
    </div>
  )
}
