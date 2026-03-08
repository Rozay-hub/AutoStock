export default function Footer() {
  return (
    <footer className="border-t border-white/5 py-12">
      <div className="max-w-7xl mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-primary-600 flex items-center justify-center font-bold text-white text-xs">AS</div>
          <span className="font-bold text-white tracking-tight">AutoStock</span>
        </div>

        <p className="text-slate-600 text-sm text-center">
          Built for Nigerian auto parts businesses. Works offline. Always.
        </p>

        <div className="flex items-center gap-6 text-slate-500 text-sm">
          <a href="#features" className="hover:text-white transition-colors">Features</a>
          <a href="#demo" className="hover:text-white transition-colors">Demo</a>
          <a href="#download" className="hover:text-white transition-colors">Download</a>
        </div>
      </div>
    </footer>
  )
}
