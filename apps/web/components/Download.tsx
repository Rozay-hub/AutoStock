export default function Download() {
  return (
    <section id="download" className="py-24 relative">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[700px] h-[400px] bg-primary-600/10 rounded-full blur-[120px]" />
      </div>

      <div className="max-w-4xl mx-auto px-6 relative text-center">
        <div className="inline-flex items-center gap-2 glass px-4 py-1.5 rounded-full text-sm text-slate-400 mb-6">
          Free to download
        </div>
        <h2 className="text-4xl md:text-6xl font-bold text-white mb-4 leading-tight">
          Get your shop running today
        </h2>
        <p className="text-slate-400 text-lg max-w-xl mx-auto mb-10">
          Free to download. Works on Windows and Android. No monthly fees, no account required to get started.
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-4 mb-14">
          <a
            href="#"
            className="flex items-center gap-3 bg-primary-600 hover:bg-primary-700 text-white font-semibold px-8 py-4 rounded-xl transition-all glow-blue w-full sm:w-auto justify-center"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
              <path d="M0 3.449L9.75 2.1v9.451H0m10.949-9.602L24 0v11.4H10.949M0 12.6h9.75v9.451L0 20.699M10.949 12.6H24V24l-12.9-1.801" />
            </svg>
            Windows
            <span className="text-primary-200 text-xs font-normal">(.exe)</span>
          </a>

          <a
            href="#"
            className="flex items-center gap-3 glass hover:bg-white/8 text-white font-semibold px-8 py-4 rounded-xl transition-all w-full sm:w-auto justify-center"
          >
            <svg className="w-5 h-5 text-emerald-400" viewBox="0 0 24 24" fill="currentColor">
              <path d="M6 18c0 .55.45 1 1 1h1v3.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5V19h2v3.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5V19h1c.55 0 1-.45 1-1V8H6v10zM3.5 8C2.67 8 2 8.67 2 9.5v7c0 .83.67 1.5 1.5 1.5S5 17.33 5 16.5v-7C5 8.67 4.33 8 3.5 8zm17 0c-.83 0-1.5.67-1.5 1.5v7c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5v-7c0-.83-.67-1.5-1.5-1.5zm-4.97-5.84l1.3-1.3c.2-.2.2-.51 0-.71-.2-.2-.51-.2-.71 0l-1.48 1.48C13.85 1.23 12.95 1 12 1c-.96 0-1.86.23-2.66.63L7.85.15c-.2-.2-.51-.2-.71 0-.2.2-.2.51 0 .71l1.31 1.31C7.08 3.04 6 4.43 6 6h12c0-1.58-1.08-2.96-2.47-3.84zM10 4H9V3h1v1zm5 0h-1V3h1v1z" />
            </svg>
            Android
            <span className="text-slate-500 text-xs font-normal">(.apk)</span>
          </a>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-6 text-sm text-slate-500 mb-12">
          {[
            { label: 'Windows 10 / 11', icon: '🖥️' },
            { label: 'Android 8+', icon: '📱' },
            { label: 'Works offline from day one', icon: '✓' },
            { label: 'Free, no subscription', icon: '✓' },
          ].map((b) => (
            <div key={b.label} className="flex items-center gap-1.5">
              <span>{b.icon}</span>
              <span>{b.label}</span>
            </div>
          ))}
        </div>

        {/* Domain/password reset note */}
        <div className="glass rounded-xl p-4 border border-amber-500/15 max-w-lg mx-auto">
          <p className="text-amber-400 text-xs font-semibold mb-1">Note on password reset</p>
          <p className="text-slate-400 text-xs leading-relaxed">
            Password reset emails are coming soon as we set up our custom domain. If you forget your password, contact your team owner to reset it from their Settings panel.
          </p>
        </div>
      </div>
    </section>
  )
}
