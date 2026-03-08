'use client'
import { useState } from 'react'

export default function Navbar() {
  const [open, setOpen] = useState(false)

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 glass border-b border-white/5">
      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
        <a href="#" className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-primary-600 flex items-center justify-center font-bold text-white text-sm">AS</div>
          <span className="font-bold text-white text-lg tracking-tight">AutoStock</span>
        </a>

        <div className="hidden md:flex items-center gap-8 text-sm text-slate-400">
          <a href="#features" className="hover:text-white transition-colors">Features</a>
          <a href="#demo" className="hover:text-white transition-colors">Demo</a>
          <a href="#how-it-works" className="hover:text-white transition-colors">How it works</a>
          <a href="#download" className="hover:text-white transition-colors">Download</a>
        </div>

        <a
          href="#download"
          className="hidden md:inline-flex items-center gap-2 bg-primary-600 hover:bg-primary-700 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
        >
          Get AutoStock
        </a>

        <button className="md:hidden text-slate-400 hover:text-white" onClick={() => setOpen(!open)}>
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            {open
              ? <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />}
          </svg>
        </button>
      </div>

      {open && (
        <div className="md:hidden border-t border-white/5 px-6 py-4 flex flex-col gap-4 text-sm text-slate-400 bg-surface-nav">
          <a href="#features" onClick={() => setOpen(false)} className="hover:text-white transition-colors">Features</a>
          <a href="#demo" onClick={() => setOpen(false)} className="hover:text-white transition-colors">Demo</a>
          <a href="#how-it-works" onClick={() => setOpen(false)} className="hover:text-white transition-colors">How it works</a>
          <a href="#download" onClick={() => setOpen(false)} className="hover:text-white transition-colors">Download</a>
          <a href="#download" className="inline-flex items-center gap-2 bg-primary-600 text-white font-semibold px-4 py-2 rounded-lg w-fit">
            Get AutoStock
          </a>
        </div>
      )}
    </nav>
  )
}
