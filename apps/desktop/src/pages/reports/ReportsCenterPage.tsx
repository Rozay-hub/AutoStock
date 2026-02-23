import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card, Button } from '@/components/ui'
import { ensureReportCacheTables, getLatestSnapshotsByType, type CachedSnapshot } from '@/lib/reportCache'
import { REPORT_CARDS } from './reportCatalog'

export function ReportsCenterPage() {
  const navigate = useNavigate()
  const [snapshots, setSnapshots] = useState<Record<string, CachedSnapshot>>({})
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    void loadSnapshots()
  }, [])

  const loadSnapshots = async () => {
    setLoading(true)
    try {
      await ensureReportCacheTables()
      const latest = await getLatestSnapshotsByType()
      setSnapshots(latest)
    } catch (error) {
      console.error('Failed to load report snapshots:', error)
      setSnapshots({})
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-section text-text-primary">Reports Center</h1>
          <p className="text-body text-slate-600">
            Advanced report suite with offline snapshots and filter-aware caching.
          </p>
        </div>
        <Button variant="secondary" onClick={() => void loadSnapshots()} disabled={loading}>
          Refresh Cache Status
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {REPORT_CARDS.map((card) => {
          const snapshot = snapshots[card.type]
          const lastUpdated = snapshot?.generatedAt
          const quickKpi = extractQuickKpi(snapshot, card.quickKpiLabel)

          return (
            <Card key={card.type}>
              <div className="space-y-3">
                <div>
                  <h2 className="text-lg font-semibold text-text-primary">{card.name}</h2>
                  <p className="text-sm text-slate-600">{card.description}</p>
                </div>

                <div className="rounded-lg border border-border bg-slate-50 p-3">
                  <p className="text-xs uppercase tracking-[0.08em] text-slate-500">{card.quickKpiLabel}</p>
                  <p className="mt-1 text-xl font-semibold text-text-primary">{quickKpi}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Last updated: {lastUpdated ? new Date(lastUpdated).toLocaleString() : 'No cached snapshot'}
                  </p>
                </div>

                <Button onClick={() => navigate(`/reports/${card.type}`)}>Open Report</Button>
              </div>
            </Card>
          )
        })}
      </div>
    </div>
  )
}

function extractQuickKpi(snapshot: CachedSnapshot | undefined, quickKpiLabel: string): string {
  if (!snapshot?.payload?.kpis) return '--'
  const entries = Object.entries(snapshot.payload.kpis)
  if (entries.length === 0) return '--'
  const firstNumeric = entries.find(([, value]) => typeof value === 'number')
  if (!firstNumeric) {
    const first = entries[0]?.[1]
    return first === null || first === undefined ? '--' : String(first)
  }
  const value = Number(firstNumeric[1])
  if (!Number.isFinite(value)) return '--'
  const likelyCurrency = /(revenue|profit|value|spend|amount|cost|price)/i.test(quickKpiLabel)
  if (likelyCurrency) {
    const currency = snapshot.payload.meta?.currency || 'NGN'
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value)
  }
  return value.toLocaleString()
}
