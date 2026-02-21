import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Button, Card } from '@/components/ui'
import { InvoiceDocument } from '@/components/invoice/InvoiceDocument'
import { formatNaira } from '@/lib/currency'
import { exportInvoicePdfFromElement, printInvoiceFromElement } from '@/lib/printing'
import { getOne, query, transaction } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { Invoice, PaymentDetails, Sale, SaleItem } from '@/types'
import { parseAppDate } from '@/lib/datetime'
import { v4 as uuid } from 'uuid'
import { emitCorrectionRecorded, emitSaleReturned, emitSaleVoided } from '@/lib/sync-events'

export function SaleDetailsPage() {
  const { saleId } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { business, user } = useAuthStore()
  const [sale, setSale] = useState<Sale | null>(null)
  const [items, setItems] = useState<SaleItem[]>([])
  const [invoice, setInvoice] = useState<Invoice | null>(null)
  const [paymentDetails, setPaymentDetails] = useState<PaymentDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [printing, setPrinting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [actionLoading, setActionLoading] = useState<'return' | 'void' | 'correction' | null>(null)
  const [saleReturns, setSaleReturns] = useState<Array<{ id: string; return_type: string; note: string | null; created_at: string }>>([])

  useEffect(() => {
    loadSale()
  }, [saleId, business])

  useEffect(() => {
    const shouldPrint = searchParams.get('print') === '1'
    if (shouldPrint && !loading && sale && invoice) {
      handlePrint().finally(() => {
        const nextParams = new URLSearchParams(searchParams)
        nextParams.delete('print')
        setSearchParams(nextParams, { replace: true })
      })
    }
  }, [searchParams, setSearchParams, loading, sale, invoice])

  const loadSale = async () => {
    if (!saleId || !business) return
    try {
      const saleData = await getOne<Sale>(
        'SELECT * FROM sales WHERE id = ? AND business_id = ?',
        [saleId, business.id]
      )
      if (!saleData) {
        setSale(null)
        return
      }

      const [itemsData, invoiceData, paymentData, saleReturnsData] = await Promise.all([
        query<SaleItem>(
          'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY created_at ASC',
          [saleId]
        ),
        getOne<Invoice>('SELECT * FROM invoices WHERE sale_id = ?', [saleId]),
        getOne<PaymentDetails>('SELECT * FROM payment_details WHERE business_id = ?', [business.id]),
        query<{ id: string; return_type: string; note: string | null; created_at: string }>(
          'SELECT id, return_type, note, created_at FROM sale_returns WHERE sale_id = ? ORDER BY created_at DESC',
          [saleId]
        ),
      ])

      setSale(saleData)
      setItems(itemsData)
      setInvoice(invoiceData)
      setPaymentDetails(paymentData)
      setSaleReturns(saleReturnsData)
    } catch (error) {
      console.error('Failed to load sale details:', error)
    } finally {
      setLoading(false)
    }
  }

  const handlePrint = async () => {
    setPrinting(true)
    try {
      const element = document.querySelector('.print-container') as HTMLElement | null
      if (element) {
        await printInvoiceFromElement(element, `Invoice #${invoice?.invoice_number || ''}`)
      } else {
        throw new Error('Invoice not ready')
      }
    } catch (error) {
      console.error('Failed to print invoice:', error)
      alert('Failed to print invoice.')
    } finally {
      setPrinting(false)
    }
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      const element = document.querySelector('.print-container') as HTMLElement | null
      if (!element) {
        throw new Error('Invoice not ready')
      }
      const filePath = await exportInvoicePdfFromElement(
        element,
        `invoice-${sale?.id?.slice(0, 8) || 'sale'}.pdf`
      )
      if (filePath) {
        alert('Invoice PDF saved successfully.')
      }
    } catch (error) {
      console.error('Failed to export invoice:', error)
      alert('Failed to export invoice.')
    } finally {
      setExporting(false)
    }
  }

  const handleReverseSale = async (mode: 'refund' | 'void') => {
    if (!sale || !business || !user) return
    if (saleReturns.length > 0) {
      alert('This sale has already been reversed and cannot be reversed again.')
      return
    }
    const confirmed = window.confirm(
      mode === 'void'
        ? 'Void this sale? This will restore stock and reverse customer debt balance changes.'
        : 'Return this sale? This will restore stock and reduce customer debt balance when applicable.'
    )
    if (!confirmed) return

    const note = window.prompt(
      mode === 'void' ? 'Reason for void (required):' : 'Return note (optional):',
      ''
    )
    if (mode === 'void' && !String(note || '').trim()) {
      alert('Void reason is required.')
      return
    }

    setActionLoading(mode === 'void' ? 'void' : 'return')
    try {
      const now = new Date().toISOString()
      const reversalId = uuid()
      const totalRefund = items.reduce((sum, item) => sum + Number(item.subtotal || 0), 0)
      const queries: Array<{ sql: string; params?: any[] }> = []
      const createdByName = user.full_name || 'Unknown user'

      queries.push({
        sql: `INSERT INTO sale_returns
              (id, business_id, sale_id, customer_id, return_type, total_refund, note, created_by, created_by_name, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          reversalId,
          business.id,
          sale.id,
          sale.customer_id || null,
          mode,
          totalRefund,
          String(note || '').trim() || null,
          user.id,
          createdByName,
          now,
        ],
      })

      for (const item of items) {
        const qty = Number(item.quantity || 0)
        if (qty <= 0) continue
        queries.push({
          sql: `INSERT INTO sale_return_items
                (id, return_id, sale_item_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, item_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            uuid(),
            reversalId,
            item.id,
            item.product_id || null,
            item.set_id || null,
            item.variant_id || null,
            qty,
            Number(item.unit_price || 0),
            Number(item.subtotal || 0),
            Number(item.cost_total || 0),
            item.item_name || 'Returned Item',
            now,
          ],
        })

        if (!item.product_id) continue

        if (item.variant_id) {
          queries.push({
            sql: 'UPDATE product_variants SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
            params: [qty, item.variant_id],
          })
          queries.push({
            sql: `UPDATE products
                  SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
                      updated_at = CURRENT_TIMESTAMP
                  WHERE id = ?`,
            params: [item.product_id, item.product_id],
          })
        } else {
          queries.push({
            sql: 'UPDATE products SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            params: [qty, item.product_id],
          })
        }

        queries.push({
          sql: `INSERT INTO inventory_logs
                (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
                VALUES (
                  ?, ?, 'added', ?, COALESCE((SELECT quantity FROM products WHERE id = ?) - ?, 0),
                  COALESCE((SELECT quantity FROM products WHERE id = ?), 0), ?, ?, ?, ?, ?
                )`,
          params: [
            uuid(),
            item.product_id,
            qty,
            item.product_id,
            qty,
            item.product_id,
            user.id,
            createdByName,
            `${mode === 'void' ? 'Sale void' : 'Sale return'} #${sale.id.slice(0, 8)}`,
            item.variant_id || null,
            now,
          ],
        })

        const unitCost = qty > 0 ? Number(item.cost_total || 0) / qty : 0
        queries.push({
          sql: `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          params: [uuid(), business.id, item.product_id, qty, qty, Number.isFinite(unitCost) ? unitCost : 0, now],
        })
      }

      if (sale.customer_id) {
        const customer = await getOne<{ credit_balance: number }>(
          'SELECT COALESCE(credit_balance, 0) as credit_balance FROM customers WHERE id = ? AND business_id = ?',
          [sale.customer_id, business.id]
        )
        const currentBalance = Number(customer?.credit_balance || 0)
        const nextBalance = Math.max(0, currentBalance - totalRefund)
        const delta = nextBalance - currentBalance
        queries.push({
          sql: 'UPDATE customers SET credit_balance = ?, updated_at = ? WHERE id = ? AND business_id = ?',
          params: [nextBalance, now, sale.customer_id, business.id],
        })
        queries.push({
          sql: `INSERT INTO customer_ledger
                (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
                VALUES (?, ?, ?, 'return', ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            uuid(),
            business.id,
            sale.customer_id,
            totalRefund,
            delta,
            nextBalance,
            mode,
            reversalId,
            String(note || '').trim() || (mode === 'void' ? 'Sale void' : 'Sale return'),
            user.id,
            now,
          ],
        })
      }

      queries.push({
        sql: `INSERT INTO audit_logs
              (id, business_id, event_type, entity_type, entity_id, payload_json, created_by, created_by_name, created_at)
              VALUES (?, ?, ?, 'sale', ?, ?, ?, ?, ?)`,
        params: [
          reversalId,
          business.id,
          mode === 'void' ? 'SALE_VOIDED' : 'SALE_RETURNED',
          sale.id,
          JSON.stringify({
            sale_id: sale.id,
            return_type: mode,
            total_refund: totalRefund,
            note: String(note || '').trim() || null,
            item_count: items.length,
          }),
          user.id,
          createdByName,
          now,
        ],
      })

      await transaction(queries)

      const eventItems = items.map((item) => ({
        saleItemId: item.id,
        productId: item.product_id || null,
        setId: item.set_id || null,
        variantId: item.variant_id || null,
        name: item.item_name,
        qty: Number(item.quantity || 0),
        unitPrice: Number(item.unit_price || 0),
        lineTotal: Number(item.subtotal || 0),
        costTotal: Number(item.cost_total || 0),
      }))
      if (mode === 'void') {
        await emitSaleVoided({
          voidId: reversalId,
          businessId: business.id,
          saleId: sale.id,
          customerId: sale.customer_id,
          customerName: sale.customer_name,
          reason: String(note || '').trim() || null,
          createdByUserId: user.id,
          createdByName,
          createdAt: now,
          items: eventItems,
        })
      } else {
        await emitSaleReturned({
          returnId: reversalId,
          businessId: business.id,
          saleId: sale.id,
          customerId: sale.customer_id,
          customerName: sale.customer_name,
          returnType: 'refund',
          note: String(note || '').trim() || null,
          createdByUserId: user.id,
          createdByName,
          createdAt: now,
          totalRefund,
          items: eventItems,
        })
      }

      await loadSale()
      alert(mode === 'void' ? 'Sale voided successfully.' : 'Sale returned successfully.')
    } catch (error: any) {
      console.error(`Failed to ${mode} sale:`, error)
      alert(`Failed to ${mode} sale. ${error?.message || ''}`)
    } finally {
      setActionLoading(null)
    }
  }

  const handleRecordCorrection = async () => {
    if (!sale || !business || !user) return
    const note = window.prompt('Describe the correction note (required):', '')
    if (!String(note || '').trim()) return
    setActionLoading('correction')
    try {
      const correctionId = uuid()
      const now = new Date().toISOString()
      const payload = {
        correction_type: 'sale_note',
        note: String(note || '').trim(),
        sale_total: Number(sale.total || 0),
      }
      await transaction([
        {
          sql: `INSERT INTO audit_logs
                (id, business_id, event_type, entity_type, entity_id, payload_json, created_by, created_by_name, created_at)
                VALUES (?, ?, 'CORRECTION_RECORDED', 'sale', ?, ?, ?, ?, ?)`,
          params: [
            correctionId,
            business.id,
            sale.id,
            JSON.stringify(payload),
            user.id,
            user.full_name || 'Unknown user',
            now,
          ],
        },
      ])
      await emitCorrectionRecorded({
        correctionId,
        businessId: business.id,
        entityType: 'sale',
        entityId: sale.id,
        correctionType: 'sale_note',
        note: String(note || '').trim(),
        dataJson: payload,
        createdByUserId: user.id,
        createdByName: user.full_name || 'Unknown user',
        createdAt: now,
      })
      alert('Correction note recorded.')
    } catch (error: any) {
      console.error('Failed to record correction:', error)
      alert(`Failed to record correction. ${error?.message || ''}`)
    } finally {
      setActionLoading(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
      </div>
    )
  }

  if (!sale || !business || !invoice) {
    return (
      <div className="space-y-4">
        <Card>
          <p className="text-gray-500 text-center py-8">Sale details not found.</p>
        </Card>
        <Button variant="secondary" onClick={() => navigate('/sales/history')}>Back to Sales</Button>
      </div>
    )
  }

  return (
    <div className="space-y-6 print-page">
      <div className="no-print flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Sale Details</h1>
          <p className="text-gray-500">
            Total {formatNaira(sale.total)} • {parseAppDate(sale.created_at).toLocaleString('en-NG')}
          </p>
          {user?.role === 'owner' && (
            <p className="text-gray-500">Sold by: {sale.created_by_name || 'Unknown user'}</p>
          )}
          {saleReturns.length > 0 && (
            <p className="text-amber-700 text-sm mt-1">
              Reversed: {saleReturns[0].return_type.toUpperCase()} on {new Date(saleReturns[0].created_at).toLocaleString('en-NG')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => navigate('/sales/history')}>Back</Button>
          <Button onClick={handlePrint} loading={printing}>Print Invoice</Button>
          <Button variant="secondary" onClick={handleExport} loading={exporting}>Export PDF</Button>
          {user?.role === 'owner' && (
            <>
              <Button
                variant="secondary"
                onClick={() => void handleReverseSale('refund')}
                loading={actionLoading === 'return'}
                disabled={saleReturns.length > 0 || actionLoading !== null}
              >
                Return Sale
              </Button>
              <Button
                variant="danger"
                onClick={() => void handleReverseSale('void')}
                loading={actionLoading === 'void'}
                disabled={saleReturns.length > 0 || actionLoading !== null}
              >
                Void Sale
              </Button>
              <Button
                variant="secondary"
                onClick={() => void handleRecordCorrection()}
                loading={actionLoading === 'correction'}
                disabled={actionLoading !== null}
              >
                Add Correction Note
              </Button>
            </>
          )}
        </div>
      </div>

      <InvoiceDocument
        business={business}
        sale={sale}
        invoice={invoice}
        items={items}
        paymentDetails={paymentDetails}
      />
    </div>
  )
}

