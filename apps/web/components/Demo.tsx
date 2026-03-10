'use client'
import { useState } from 'react'

type Screen = 'dashboard' | 'inventory' | 'new-sale' | 'reports'

const NAV_ITEMS: { id: Screen; label: string; icon: React.ReactNode; ownerOnly?: boolean }[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    ownerOnly: true,
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    ),
  },
  {
    id: 'inventory',
    label: 'Inventory',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
      </svg>
    ),
  },
  {
    id: 'new-sale',
    label: 'New Sale',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
      </svg>
    ),
  },
  {
    id: 'reports',
    label: 'Reports',
    ownerOnly: true,
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
      </svg>
    ),
  },
]

function DashboardScreen() {
  return (
    <div className="space-y-4">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3">
        {[
          { label: "Today's Revenue", value: '₦84,500', change: '+12%', color: 'text-emerald-400' },
          { label: 'Sales Today', value: '17', change: '+3', color: 'text-blue-400' },
          { label: 'Avg Sale Value', value: '₦4,971', change: '', color: 'text-violet-400' },
          { label: 'Low Stock Items', value: '4', change: 'needs restocking', color: 'text-amber-400' },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white/5 border border-white/8 rounded-xl p-3">
            <p className="text-slate-500 text-xs mb-1">{kpi.label}</p>
            <p className={`text-lg font-bold ${kpi.color}`}>{kpi.value}</p>
            {kpi.change && <p className="text-slate-500 text-xs mt-0.5">{kpi.change}</p>}
          </div>
        ))}
      </div>

      {/* Top Products */}
      <div className="bg-white/5 border border-white/8 rounded-xl p-4">
        <p className="text-white font-semibold text-sm mb-3">Top Products This Week</p>
        <div className="space-y-2">
          {[
            { name: 'Toyota 3S Main Bearing STD', qty: 24, rev: '₦72,000' },
            { name: 'Honda D16 Conrod Bearing 0.25', qty: 18, rev: '₦54,000' },
            { name: 'Nissan KA24 Main Bearing 0.50', qty: 11, rev: '₦44,000' },
          ].map((p, i) => (
            <div key={p.name} className="flex items-center gap-3">
              <div className="w-6 h-6 rounded-md bg-primary-600/30 text-primary-400 text-xs font-bold flex items-center justify-center shrink-0">
                {i + 1}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-white text-xs font-medium truncate">{p.name}</p>
                <p className="text-slate-500 text-xs">{p.qty} units sold</p>
              </div>
              <p className="text-emerald-400 text-xs font-semibold shrink-0">{p.rev}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Employee Breakdown */}
      <div className="bg-white/5 border border-white/8 rounded-xl p-4">
        <p className="text-white font-semibold text-sm mb-3">Employee Sales Today</p>
        <div className="space-y-2">
          {[
            { name: 'Chidi Okafor', sales: 9, rev: '₦41,500' },
            { name: 'Amaka Eze', sales: 8, rev: '₦43,000' },
          ].map((e) => (
            <div key={e.name} className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-slate-700 flex items-center justify-center text-xs font-semibold text-white">
                  {e.name[0]}
                </div>
                <div>
                  <p className="text-white text-xs font-medium">{e.name}</p>
                  <p className="text-slate-500 text-xs">{e.sales} sales</p>
                </div>
              </div>
              <p className="text-slate-300 text-xs font-semibold">{e.rev}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function InventoryScreen() {
  const [search, setSearch] = useState('')
  const products = [
    { name: 'Toyota 3S Main Bearing STD', engine: '3S-FE', qty: 32, price: '₦3,000' },
    { name: 'Toyota 3S Main Bearing 0.25', engine: '3S-FE', qty: 14, price: '₦3,000' },
    { name: 'Honda D16 Conrod Bearing 0.25', engine: 'D16', qty: 8, price: '₦3,000' },
    { name: 'Nissan KA24 Main Bearing STD', engine: 'KA24', qty: 0, price: '₦4,000' },
    { name: 'Nissan KA24 Main Bearing 0.50', engine: 'KA24', qty: 21, price: '₦4,000' },
  ]
  const filtered = products.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-primary-600/60"
          placeholder="Search products..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button className="bg-primary-600 text-white text-sm font-medium px-3 py-2 rounded-lg whitespace-nowrap">
          + Add Product
        </button>
      </div>

      <div className="bg-white/5 border border-white/8 rounded-xl overflow-hidden">
        <div className="grid grid-cols-[1fr_auto_auto_auto] text-xs text-slate-500 px-4 py-2 border-b border-white/5">
          <span>Product</span>
          <span className="text-right pr-4">Engine</span>
          <span className="text-right pr-4">Qty</span>
          <span className="text-right">Price</span>
        </div>
        {filtered.map((p) => (
          <div key={p.name} className="grid grid-cols-[1fr_auto_auto_auto] items-center px-4 py-2.5 border-b border-white/5 last:border-0 hover:bg-white/3 transition-colors">
            <span className="text-white text-xs font-medium truncate pr-2">{p.name}</span>
            <span className="text-slate-400 text-xs pr-4">{p.engine}</span>
            <span className={`text-xs font-semibold pr-4 ${p.qty === 0 ? 'text-rose-400' : p.qty < 10 ? 'text-amber-400' : 'text-emerald-400'}`}>
              {p.qty}
            </span>
            <span className="text-slate-300 text-xs">{p.price}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function NewSaleScreen() {
  const [cart, setCart] = useState([
    { name: 'Toyota 3S Main Bearing STD', qty: 2, price: 3000 },
    { name: 'Honda D16 Conrod Bearing 0.25', qty: 1, price: 3000 },
  ])
  const [payment, setPayment] = useState('Cash')
  const [done, setDone] = useState(false)
  const total = cart.reduce((s, i) => s + i.qty * i.price, 0)

  if (done) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center space-y-4">
        <div className="w-16 h-16 rounded-full bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center">
          <svg className="w-8 h-8 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <div>
          <p className="text-white font-semibold text-lg">Sale Complete!</p>
          <p className="text-slate-400 text-sm">₦{total.toLocaleString()} received via {payment}</p>
        </div>
        <button
          onClick={() => { setDone(false); setCart([{ name: 'Toyota 3S Main Bearing STD', qty: 2, price: 3000 }, { name: 'Honda D16 Conrod Bearing 0.25', qty: 1, price: 3000 }]) }}
          className="text-primary-400 text-sm hover:text-primary-300 transition-colors"
        >
          ← New sale
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <input
        className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-primary-600/60"
        placeholder="Customer name (optional)"
      />

      <div className="bg-white/5 border border-white/8 rounded-xl overflow-hidden">
        <div className="px-4 py-2 border-b border-white/5 text-xs text-slate-500">Cart</div>
        {cart.map((item, i) => (
          <div key={item.name} className="flex items-center gap-3 px-4 py-2.5 border-b border-white/5 last:border-0">
            <div className="flex-1 min-w-0">
              <p className="text-white text-xs font-medium truncate">{item.name}</p>
              <p className="text-slate-500 text-xs">₦{item.price.toLocaleString()} each</p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setCart(cart.map((c, j) => j === i ? { ...c, qty: Math.max(1, c.qty - 1) } : c))}
                className="w-6 h-6 rounded bg-white/10 text-white text-xs flex items-center justify-center hover:bg-white/15"
              >−</button>
              <span className="text-white text-xs w-4 text-center">{item.qty}</span>
              <button
                onClick={() => setCart(cart.map((c, j) => j === i ? { ...c, qty: c.qty + 1 } : c))}
                className="w-6 h-6 rounded bg-white/10 text-white text-xs flex items-center justify-center hover:bg-white/15"
              >+</button>
            </div>
            <span className="text-emerald-400 text-xs font-semibold w-16 text-right">₦{(item.qty * item.price).toLocaleString()}</span>
          </div>
        ))}
      </div>

      <div className="flex gap-2">
        {['Cash', 'Transfer', 'POS'].map((m) => (
          <button
            key={m}
            onClick={() => setPayment(m)}
            className={`flex-1 py-2 rounded-lg text-xs font-semibold border transition-all ${payment === m ? 'bg-primary-600 border-primary-600 text-white' : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'}`}
          >
            {m}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between py-2">
        <span className="text-slate-400 text-sm">Total</span>
        <span className="text-white font-bold text-lg">₦{total.toLocaleString()}</span>
      </div>

      <button
        onClick={() => setDone(true)}
        className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-3 rounded-xl text-sm transition-colors"
      >
        Complete Sale
      </button>
    </div>
  )
}

function ReportsScreen() {
  const bars = [
    { label: '3S-FE', asset: 85, negative: 5 },
    { label: 'D16', asset: 60, negative: 15 },
    { label: 'KA24', asset: 45, negative: 0 },
    { label: 'RB25', asset: 70, negative: 8 },
    { label: 'VQ35', asset: 30, negative: 20 },
  ]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white/5 border border-white/8 rounded-xl p-3">
          <p className="text-slate-500 text-xs uppercase tracking-widest mb-1">Net Asset Value</p>
          <p className="text-white font-bold text-xl">₦2,840,000</p>
          <p className="text-emerald-400 text-xs mt-1">+8.4% vs previous period</p>
        </div>
        <div className="bg-white/5 border border-rose-500/20 rounded-xl p-3">
          <p className="text-slate-500 text-xs uppercase tracking-widest mb-1">Negative Stock</p>
          <p className="text-rose-400 font-bold text-xl">₦48,000</p>
          <p className="text-slate-500 text-xs mt-1">3 oversold variants</p>
        </div>
      </div>

      <div className="bg-white/5 border border-white/8 rounded-xl p-4">
        <p className="text-white font-semibold text-sm mb-4">Stock Asset Distribution by Engine</p>
        <div className="flex items-end gap-3 h-28">
          {bars.map((b) => (
            <div key={b.label} className="flex-1 flex flex-col items-center gap-1">
              <div className="w-full flex flex-col gap-0.5 justify-end" style={{ height: '90px' }}>
                <div
                  className="w-full bg-primary-600 rounded-sm transition-all"
                  style={{ height: `${b.asset}%` }}
                />
                {b.negative > 0 && (
                  <div
                    className="w-full bg-rose-500 rounded-sm"
                    style={{ height: `${b.negative}%` }}
                  />
                )}
              </div>
              <span className="text-slate-500 text-xs">{b.label}</span>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-4 mt-2 text-xs text-slate-500">
          <span className="flex items-center gap-1"><span className="w-2 h-2 bg-primary-600 rounded-full" />Asset Value</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 bg-rose-500 rounded-full" />Negative Impact</span>
        </div>
      </div>
    </div>
  )
}

const SCREENS: Record<Screen, React.ReactNode> = {
  dashboard: <DashboardScreen />,
  inventory: <InventoryScreen />,
  'new-sale': <NewSaleScreen />,
  reports: <ReportsScreen />,
}

export default function Demo() {
  const [active, setActive] = useState<Screen>('dashboard')

  return (
    <section id="demo" className="py-24 relative">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[400px] bg-primary-600/8 rounded-full blur-[100px]" />
      </div>

      <div className="max-w-5xl mx-auto px-6 relative">
        <div className="text-center mb-12">
          <div className="inline-flex items-center gap-2 glass px-4 py-1.5 rounded-full text-sm text-slate-400 mb-4">
            Interactive Preview
          </div>
          <h2 className="text-4xl md:text-5xl font-bold text-white mb-4">
            See it in action
          </h2>
          <p className="text-slate-400 text-lg max-w-xl mx-auto">
            Click through the screens below to explore AutoStock before you download it.
          </p>
        </div>

        {/* App Window Frame */}
        <div className="rounded-2xl border border-white/10 overflow-hidden shadow-2xl glow-blue">
          {/* Title bar */}
          <div className="flex items-center gap-2 px-4 py-3 bg-white/5 border-b border-white/8">
            <div className="w-3 h-3 rounded-full bg-rose-500/80" />
            <div className="w-3 h-3 rounded-full bg-amber-500/80" />
            <div className="w-3 h-3 rounded-full bg-emerald-500/80" />
            <div className="flex-1 flex justify-center">
              <div className="glass px-4 py-1 rounded-md text-xs text-slate-500 font-mono">
                <span className="hidden md:inline">AutoStock Desktop</span>
                <span className="md:hidden">AutoStock Mobile</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col md:flex-row" style={{ minHeight: '480px' }}>
            {/* Sidebar — desktop only */}
            <div className="hidden md:flex w-48 shrink-0 bg-surface-nav border-r border-white/5 flex-col">
              <div className="px-4 py-4 border-b border-white/5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-primary-600 flex items-center justify-center text-xs font-bold text-white">AS</div>
                  <div>
                    <p className="text-white text-xs font-semibold leading-tight">Kolade Auto Parts</p>
                    <p className="text-slate-500 text-xs">Owner</p>
                  </div>
                </div>
              </div>

              <nav className="flex-1 px-2 py-3 space-y-0.5">
                {NAV_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => setActive(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-all ${
                      active === item.id
                        ? 'bg-primary-600 text-white'
                        : 'text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    {item.icon}
                    {item.label}
                    {item.ownerOnly && (
                      <span className="ml-auto text-[9px] text-slate-600 bg-white/5 px-1 rounded">Owner</span>
                    )}
                  </button>
                ))}
              </nav>

              <div className="px-3 py-3 border-t border-white/5">
                <div className="flex items-center gap-2 px-2 py-1.5">
                  <div className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span className="text-emerald-400 text-xs">Synced</span>
                </div>
              </div>
            </div>

            {/* Main content */}
            <div className="flex-1 bg-[#0c1a2e] p-4 md:p-5 overflow-y-auto">
              {SCREENS[active]}
            </div>
          </div>

          {/* Mobile bottom tab bar */}
          <div className="flex md:hidden bg-surface-nav border-t border-white/5">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                onClick={() => setActive(item.id)}
                className={`flex-1 flex flex-col items-center gap-1 py-2.5 text-[10px] font-medium transition-all ${
                  active === item.id ? 'text-primary-400' : 'text-slate-500'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <p className="text-center text-slate-600 text-sm mt-4">
          This is a live interactive preview — click the nav items to explore different screens
        </p>
      </div>
    </section>
  )
}
