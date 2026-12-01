import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageHeader } from '@/components/ui'
import { formatNaira } from '@/lib/currency'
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
    <div className="mx-auto max-w-[980px]">
      <PageHeader
        title="Reports"
        meta="Each report keeps its last result on this computer, so it opens offline."
        actions={
          <button
            onClick={() => void loadSnapshots()}
            disabled={loading}
            className="h-8 rounded-md px-3 text-[13px] text-paper-600 hover:bg-paper-200/60 hover:text-ink-600 disabled:opacity-40"
          >
            Refresh
          </button>
        }
      />

      <ul className="divide-y divide-border rounded-lg border border-border bg-surface-panel">
        {REPORT_CARDS.map((card) => {
          const snapshot = snapshots[card.type]
          const lastUpdated = snapshot?.generatedAt
          const quickKpi = extractQuickKpi(snapshot, card.quickKpiLabel)
          return (
            <li key={card.type}>
              <button
                onClick={() => navigate(`/reports/${card.type}`)}
                className="group grid w-full grid-cols-[1fr_auto_16px] items-center gap-6 px-5 py-4 text-left hover:bg-paper-50"
              >
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold text-ink-600">{card.name}</span>
                  <span className="mt-0.5 block text-[13px] text-paper-500">{card.description}</span>
                </span>
                <span className="text-right">
                  {snapshot ? (
                    <>
                      <span className="num block text-[15px] font-semibold text-ink-600">{quickKpi}</span>
                      <span className="block text-[11.5px] text-paper-400">
                        {lastUpdated ? `as of ${new Date(lastUpdated).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}` : ''}
                      </span>
                    </>
                  ) : (
                    <span className="text-[12.5px] text-paper-400">Not opened yet</span>
                  )}
                </span>
                <span className="text-paper-300 group-hover:text-ink-600">→</span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function extractQuickKpi(snapshot: CachedSnapshot | undefined, quickKpiLabel: string): string {
  if (!snapshot?.payload?.kpis) return '—'
  const entries = Object.entries(snapshot.payload.kpis)
  if (entries.length === 0) return '—'
  const firstNumeric = entries.find(([, value]) => typeof value === 'number')
  if (!firstNumeric) {
    const first = entries[0]?.[1]
    return first === null || first === undefined ? '--' : String(first)
  }
  const value = Number(firstNumeric[1])
  if (!Number.isFinite(value)) return '—'
  const likelyCurrency = /(revenue|profit|value|spend|amount|cost|price)/i.test(quickKpiLabel)
  if (likelyCurrency) {
    return formatNaira(value)
  }
  return value.toLocaleString('en-NG')
}
