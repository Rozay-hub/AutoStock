const features = [
  {
    icon: (
      <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M18.364 5.636a9 9 0 010 12.728M15.536 8.464a5 5 0 010 7.072M6.343 17.657a9 9 0 010-12.728M9.172 14.828a5 5 0 010-7.072M12 12h.01" />
      </svg>
    ),
    color: 'from-blue-500/20 to-blue-600/5 border-blue-500/20',
    iconColor: 'text-blue-400',
    title: 'Works Without Internet',
    description: 'Network cut? No light? AutoStock keeps going. Every sale and stock update is saved locally and syncs when you reconnect.',
  },
  {
    icon: (
      <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" />
      </svg>
    ),
    color: 'from-violet-500/20 to-violet-600/5 border-violet-500/20',
    iconColor: 'text-violet-400',
    title: 'Phone or Computer',
    description: 'Install on any device — phone, laptop, or both. Your whole team shares the same data and stays in sync automatically.',
  },
  {
    icon: (
      <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
      </svg>
    ),
    color: 'from-emerald-500/20 to-emerald-600/5 border-emerald-500/20',
    iconColor: 'text-emerald-400',
    title: 'Organized by Engine Type',
    description: 'Group your parts by engine — 3S-FE, D16, KA24, whatever you stock. Find what you need fast, know exactly what\'s running low.',
  },
  {
    icon: (
      <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z" />
      </svg>
    ),
    color: 'from-amber-500/20 to-amber-600/5 border-amber-500/20',
    iconColor: 'text-amber-400',
    title: 'Sales & Invoicing',
    description: 'Record a sale in seconds. Cash, POS, Transfer — your call. Print invoices on the spot and track who owes you money.',
  },
  {
    icon: (
      <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
      </svg>
    ),
    color: 'from-rose-500/20 to-rose-600/5 border-rose-500/20',
    iconColor: 'text-rose-400',
    title: 'Reports & Valuation',
    description: 'See what your stock is worth, what\'s selling, and where the money is going — broken down by engine type, period, or payment method.',
  },
  {
    icon: (
      <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
    color: 'from-cyan-500/20 to-cyan-600/5 border-cyan-500/20',
    iconColor: 'text-cyan-400',
    title: 'Owner & Employee Roles',
    description: 'You stay in control. Staff get access to what they need — sales and inventory. Add them with a simple invite code, no IT required.',
  },
]

export default function Features() {
  return (
    <section id="features" className="py-24 relative">
      <div className="max-w-7xl mx-auto px-6">
        <div className="text-center mb-16">
          <div className="inline-flex items-center gap-2 glass px-4 py-1.5 rounded-full text-sm text-slate-400 mb-4">
            Everything you need
          </div>
          <h2 className="text-4xl md:text-5xl font-bold text-white mb-4">
            Everything your shop needs
          </h2>
          <p className="text-slate-400 text-lg max-w-xl mx-auto">
            No complicated setup. No monthly fees. Just download it, and your shop is running.
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {features.map((f) => (
            <div
              key={f.title}
              className={`relative rounded-2xl border bg-gradient-to-br p-6 ${f.color} transition-transform hover:-translate-y-1`}
            >
              <div className={`w-11 h-11 rounded-xl glass flex items-center justify-center mb-4 ${f.iconColor}`}>
                {f.icon}
              </div>
              <h3 className="text-white font-semibold text-lg mb-2">{f.title}</h3>
              <p className="text-slate-400 text-sm leading-relaxed">{f.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
