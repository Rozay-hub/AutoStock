const steps = [
  {
    step: '01',
    title: 'Set up your business',
    description: 'Download the app, register your business, and add your products grouped by engine type. Takes less than 10 minutes.',
    color: 'text-blue-400',
    bg: 'bg-blue-500/10 border-blue-500/20',
  },
  {
    step: '02',
    title: 'Add your team',
    description: 'Generate an invite code and share it with your staff. They join your business from their own device — phone or computer.',
    color: 'text-violet-400',
    bg: 'bg-violet-500/10 border-violet-500/20',
  },
  {
    step: '03',
    title: 'Start selling',
    description: 'Record sales, adjust stock, print invoices. It all works whether you\'re online or not — nothing gets lost.',
    color: 'text-emerald-400',
    bg: 'bg-emerald-500/10 border-emerald-500/20',
  },
  {
    step: '04',
    title: 'Everything syncs',
    description: 'Come back online and every device catches up automatically. Your dashboard and reports always show the full picture.',
    color: 'text-amber-400',
    bg: 'bg-amber-500/10 border-amber-500/20',
  },
]

export default function HowItWorks() {
  return (
    <section id="how-it-works" className="py-24 relative">
      <div className="max-w-7xl mx-auto px-6">
        <div className="text-center mb-16">
          <div className="inline-flex items-center gap-2 glass px-4 py-1.5 rounded-full text-sm text-slate-400 mb-4">
            Simple setup
          </div>
          <h2 className="text-4xl md:text-5xl font-bold text-white mb-4">Up and running in minutes</h2>
          <p className="text-slate-400 text-lg max-w-xl mx-auto">
            No training needed. If you can use a phone, you can use AutoStock.
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-5 relative">
          {/* Connector line */}
          <div className="hidden lg:block absolute top-10 left-[12.5%] right-[12.5%] h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />

          {steps.map((step) => (
            <div key={step.step} className="relative text-center">
              <div className={`inline-flex items-center justify-center w-16 h-16 rounded-2xl border text-2xl font-bold mb-4 ${step.bg} ${step.color}`}>
                {step.step}
              </div>
              <h3 className="text-white font-semibold text-base mb-2">{step.title}</h3>
              <p className="text-slate-400 text-sm leading-relaxed">{step.description}</p>
            </div>
          ))}
        </div>

        {/* Offline callout */}
        <div className="mt-16 glass rounded-2xl p-8 text-center border border-primary-600/20 relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-r from-primary-600/5 via-violet-600/5 to-emerald-600/5" />
          <div className="relative">
            <div className="w-12 h-12 rounded-2xl bg-primary-600/20 border border-primary-600/30 flex items-center justify-center mx-auto mb-4">
              <svg className="w-6 h-6 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M18.364 5.636a9 9 0 010 12.728M15.536 8.464a5 5 0 010 7.072M6.343 17.657a9 9 0 010-12.728M9.172 14.828a5 5 0 010-7.072M12 12h.01" />
              </svg>
            </div>
            <h3 className="text-white font-bold text-xl mb-2">Built for how things actually work here</h3>
            <p className="text-slate-400 max-w-lg mx-auto text-sm leading-relaxed">
              Light goes, network goes — your business doesn't stop. AutoStock stores everything locally on each device and syncs quietly in the background when connection returns. No data lost, no duplicate entries.
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
