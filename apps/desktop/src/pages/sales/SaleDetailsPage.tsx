import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Button, Card, Modal } from '@/components/ui'
import { InvoiceDocument } from '@/components/invoice/InvoiceDocument'
import { formatNaira } from '@/lib/currency'
import { exportInvoicePdfFromElement, printInvoiceFromElement } from '@/lib/printing'
import { getOne, query, transaction } from '@/lib/db'
import { getCustomerBalance } from '@/lib/read-model'
import { useAuthStore } from '@/store/authStore'
import type { Invoice, PaymentDetails, Sale, SaleItem } from '@/types'
import { parseAppDate } from '@/lib/datetime'
import { v4 as uuid } from 'uuid'
import { emitCorrectionRecorded, emitSaleReturned, emitSaleVoided } from '@/lib/sync-events'

function getVariantLabelFromItemName(itemName: string | null | undefined): string | null {
  const match = String(itemName || '').match(/\(([^()]+)\)\s*$/)
  const label = match?.[1]?.trim()
  return label ? label : null
}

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
  const [saleReturns, setSaleReturns] = useState<Array<{ id: string; return_type: string; note: string | null; created_at: string; total_refund: number }>>([])
  const [returnedQtyBySaleItemId, setReturnedQtyBySaleItemId] = useState<Record<string, number>>({})
  const [returnedSubtotalBySaleItemId, setReturnedSubtotalBySaleItemId] = useState<Record<string, number>>({})
  const [showReturnModal, setShowReturnModal] = useState(false)
  const [returnQtyDraft, setReturnQtyDraft] = useState<Record<string, string>>({})
  const [returnNote, setReturnNote] = useState('')
  const [showVoidModal, setShowVoidModal] = useState(false)
  const [voidReason, setVoidReason] = useState('')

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

      const [itemsData, invoiceData, paymentData, saleReturnsData, returnedQtyRows] = await Promise.all([
        query<SaleItem>(
          'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY created_at ASC',
          [saleId]
        ),
        getOne<Invoice>('SELECT * FROM invoices WHERE sale_id = ?', [saleId]),
        getOne<PaymentDetails>('SELECT * FROM payment_details WHERE business_id = ?', [business.id]),
        query<{ id: string; return_type: string; note: string | null; created_at: string; total_refund: number }>(
          'SELECT id, return_type, note, created_at, COALESCE(total_refund, 0) as total_refund FROM sale_returns WHERE sale_id = ? ORDER BY created_at DESC',
          [saleId]
        ),
        query<{ sale_item_id: string; returned_qty: number; returned_subtotal: number }>(
          `SELECT sri.sale_item_id, COALESCE(SUM(sri.quantity), 0) as returned_qty, COALESCE(SUM(sri.subtotal), 0) as returned_subtotal
           FROM sale_return_items sri
           JOIN sale_returns sr ON sr.id = sri.return_id
           WHERE sr.sale_id = ?
           GROUP BY sri.sale_item_id`,
          [saleId]
        ),
      ])

      setSale(saleData)
      setItems(itemsData)
      setInvoice(invoiceData)
      setPaymentDetails(paymentData)
      setSaleReturns(saleReturnsData)

      const qtyMap = returnedQtyRows.reduce<Record<string, number>>((acc, row) => {
        if (row.sale_item_id) {
          acc[row.sale_item_id] = Number(row.returned_qty || 0)
        }
        return acc
      }, {})
      setReturnedQtyBySaleItemId(qtyMap)

      const subtotalMap = returnedQtyRows.reduce<Record<string, number>>((acc, row) => {
        if (row.sale_item_id) {
          acc[row.sale_item_id] = Number(row.returned_subtotal || 0)
        }
        return acc
      }, {})
      setReturnedSubtotalBySaleItemId(subtotalMap)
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

  const isSaleVoided = (sale?.status || '').toUpperCase() === 'VOID' || saleReturns.some((row) => row.return_type === 'void')

  const getReturnedQtyForItem = (saleItemId: string) => Number(returnedQtyBySaleItemId[saleItemId] || 0)
  const getReturnedSubtotalForItem = (saleItemId: string) => Number(returnedSubtotalBySaleItemId[saleItemId] || 0)

  const getRemainingQtyForItem = (item: SaleItem) => {
    const soldQty = Math.max(0, Number(item.quantity || 0))
    return Math.max(0, soldQty - getReturnedQtyForItem(item.id))
  }

  const invoiceItems: SaleItem[] = items
    .map((item) => {
      const remainingQty = getRemainingQtyForItem(item)
      const remainingSubtotal = Math.max(0, Number(item.subtotal || 0) - getReturnedSubtotalForItem(item.id))
      if (remainingQty <= 0 || remainingSubtotal <= 0) return null
      return {
        ...item,
        quantity: remainingQty,
        subtotal: remainingSubtotal,
      }
    })
    .filter((item): item is SaleItem => item !== null)

  const returnedItems = items
    .map((item) => {
      const returnedQty = getReturnedQtyForItem(item.id)
      const returnedSubtotal = getReturnedSubtotalForItem(item.id)
      if (returnedQty <= 0 || returnedSubtotal <= 0) return null
      return {
        item_name: item.item_name || 'Unknown',
        quantity: returnedQty,
        subtotal: returnedSubtotal,
      }
    })
    .filter((item): item is { item_name: string; quantity: number; subtotal: number } => item !== null)

  const totalRefundAmount = saleReturns.reduce((sum, row) => sum + Number(row.total_refund || 0), 0)
  const netInvoiceSubtotal = invoiceItems.reduce((sum, item) => sum + Number(item.subtotal || 0), 0)
  const netInvoiceTotal = Math.max(0, Number(sale?.total || 0) - totalRefundAmount)

  console.log('[RETURN DEBUG] returnedItems count:', returnedItems.length, 'items:', returnedItems)
  console.log('[RETURN DEBUG] totalRefundAmount:', totalRefundAmount)

  const executeSaleReversal = async (
    mode: 'refund' | 'void',
    requestedLines: Array<{ item: SaleItem; qty: number }>,
    noteInput: string | null
  ) => {
    if (!sale || !business || !user) return
    if (isSaleVoided) {
      alert('This sale is already voided.')
      return
    }

    const normalizedLines = requestedLines
      .map(({ item, qty }) => {
        const soldQty = Math.max(0, Number(item.quantity || 0))
        const remainingQty = getRemainingQtyForItem(item)
        const normalizedQty = Math.min(Math.max(0, Math.round(Number(qty || 0))), remainingQty)
        if (normalizedQty <= 0) {
          return null
        }

        const ratio = soldQty > 0 ? (normalizedQty / soldQty) : 0
        const lineTotal = soldQty > 0
          ? Number(item.subtotal || 0) * ratio
          : Number(item.unit_price || 0) * normalizedQty
        const lineCostTotal = soldQty > 0
          ? Number(item.cost_total || 0) * ratio
          : 0

        return {
          item,
          qty: normalizedQty,
          lineTotal,
          lineCostTotal,
          variantLabel: getVariantLabelFromItemName(item.item_name),
        }
      })
      .filter((line): line is {
        item: SaleItem
        qty: number
        lineTotal: number
        lineCostTotal: number
        variantLabel: string | null
      } => line !== null)

    if (mode === 'refund' && normalizedLines.length === 0) {
      alert('Select at least one item quantity to return.')
      return
    }

    setActionLoading(mode === 'void' ? 'void' : 'return')
    try {
      const now = new Date().toISOString()
      const reversalId = uuid()
      const createdByName = user.full_name || 'Unknown user'
      const reversalNote = String(noteInput || '').trim() || null
      const totalRefund = normalizedLines.reduce((sum, line) => sum + Number(line.lineTotal || 0), 0)
      const reversalLabel = `${mode === 'void' ? 'Sale void' : 'Sale return'} #${sale.id.slice(0, 8)}`
      const queries: Array<{ sql: string; params?: any[] }> = []
      const existingTables = await query<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('customers', 'customer_ledger')`
      )
      const tableSet = new Set(existingTables.map((row) => String(row.name || '')))
      const hasCustomersTable = tableSet.has('customers')
      const hasCustomerLedgerTable = tableSet.has('customer_ledger')
      const salesColumns = await query<{ name: string }>('PRAGMA table_info(sales)')
      const hasSalesStatusColumn = salesColumns.some((column) => String(column.name || '') === 'status')
      const customerColumns = hasCustomersTable ? await query<{ name: string }>('PRAGMA table_info(customers)') : []
      const customerColumnSet = new Set(customerColumns.map((column) => String(column.name || '')))
      const hasCustomerCreditBalanceColumn = customerColumnSet.has('credit_balance')
      const hasCustomerUpdatedAtColumn = customerColumnSet.has('updated_at')
      const customerLedgerColumns = hasCustomerLedgerTable ? await query<{ name: string }>('PRAGMA table_info(customer_ledger)') : []
      const customerLedgerColumnSet = new Set(customerLedgerColumns.map((column) => String(column.name || '')))
      const hasCustomerLedgerRequiredColumns = [
        'id',
        'business_id',
        'customer_id',
        'entry_type',
        'amount',
        'balance_delta',
        'balance_after',
        'reference_type',
        'reference_id',
        'note',
        'created_by',
        'created_at',
      ].every((name) => customerLedgerColumnSet.has(name))

      const resolveVariantIdForProduct = async (
        productId: string,
        preferredVariantId: string | null,
        preferredVariantLabel: string | null
      ) => {
        if (preferredVariantId) {
          const byId = await query<{ variant_id: string }>(
            'SELECT variant_id FROM product_variants WHERE variant_id = ? AND product_id = ? LIMIT 1',
            [preferredVariantId, productId]
          )
          if (byId[0]?.variant_id) return byId[0].variant_id
        }
        if (preferredVariantLabel) {
          const byLabel = await query<{ variant_id: string }>(
            'SELECT variant_id FROM product_variants WHERE product_id = ? AND business_id = ? AND label = ? LIMIT 1',
            [productId, business.id, preferredVariantLabel]
          )
          if (byLabel[0]?.variant_id) return byLabel[0].variant_id
        }
        const std = await query<{ variant_id: string }>(
          'SELECT variant_id FROM product_variants WHERE product_id = ? AND business_id = ? AND label = ? LIMIT 1',
          [productId, business.id, 'STD']
        )
        return std[0]?.variant_id || null
      }

      const appendInventoryRestoreQueries = async (
        productId: string,
        qty: number,
        preferredVariantId: string | null,
        preferredVariantLabel: string | null,
        perUnitCost: number | null
      ) => {
        if (qty <= 0) return

        const resolvedVariantId = await resolveVariantIdForProduct(productId, preferredVariantId, preferredVariantLabel)
        if (resolvedVariantId) {
          queries.push({
            sql: 'UPDATE product_variants SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
            params: [qty, resolvedVariantId],
          })
          queries.push({
            sql: `UPDATE products
                  SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
                      updated_at = CURRENT_TIMESTAMP
                  WHERE id = ?`,
            params: [productId, productId],
          })
        } else {
          queries.push({
            sql: 'UPDATE products SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            params: [qty, productId],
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
            productId,
            qty,
            productId,
            qty,
            productId,
            user.id,
            createdByName,
            reversalLabel,
            resolvedVariantId,
            now,
          ],
        })

        let resolvedUnitCost = Number(perUnitCost)
        if (!Number.isFinite(resolvedUnitCost) || resolvedUnitCost < 0) {
          const costRow = await query<{ cost_price: number }>(
            'SELECT COALESCE(cost_price, 0) as cost_price FROM products WHERE id = ? LIMIT 1',
            [productId]
          )
          resolvedUnitCost = Number(costRow[0]?.cost_price || 0)
        }

        queries.push({
          sql: `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          params: [uuid(), business.id, productId, qty, qty, resolvedUnitCost, now],
        })
      }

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
          reversalNote,
          user.id,
          createdByName,
          now,
        ],
      })

      for (const line of normalizedLines) {
        const unitPrice = Number(line.item.unit_price || 0)
        const perUnitCost = line.qty > 0 ? Number(line.lineCostTotal || 0) / line.qty : 0
        queries.push({
          sql: `INSERT INTO sale_return_items
                (id, return_id, sale_item_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, item_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            uuid(),
            reversalId,
            line.item.id,
            line.item.product_id || null,
            line.item.set_id || null,
            line.item.variant_id || null,
            line.qty,
            unitPrice,
            line.lineTotal,
            line.lineCostTotal,
            line.item.item_name || 'Returned Item',
            now,
          ],
        })

        if (line.item.product_id) {
          await appendInventoryRestoreQueries(
            line.item.product_id,
            line.qty,
            line.item.variant_id || null,
            line.variantLabel,
            perUnitCost
          )
          continue
        }

        if (line.item.set_id) {
          const components = await query<{ product_id: string; qty_required: number }>(
            'SELECT product_id, qty_required FROM set_items WHERE set_id = ?',
            [line.item.set_id]
          )
          for (const component of components) {
            const componentQty = line.qty * Math.max(1, Number(component.qty_required || 1))
            await appendInventoryRestoreQueries(
              component.product_id,
              componentQty,
              null,
              line.variantLabel,
              null
            )
          }
        }
      }

      if (mode === 'void' && hasSalesStatusColumn) {
        queries.push({
          sql: 'UPDATE sales SET status = ? WHERE id = ? AND business_id = ?',
          params: ['VOID', sale.id, business.id],
        })
      }

      if (hasCustomersTable && hasCustomerCreditBalanceColumn && sale.customer_id && totalRefund > 0) {
        const currentBalance = await getCustomerBalance(String(sale.customer_id || ''))
        const nextBalance = Math.max(0, currentBalance - totalRefund)
        const delta = nextBalance - currentBalance
        if (hasCustomerUpdatedAtColumn) {
          queries.push({
            sql: 'UPDATE customers SET credit_balance = ?, updated_at = ? WHERE id = ? AND business_id = ?',
            params: [nextBalance, now, sale.customer_id, business.id],
          })
        } else {
          queries.push({
            sql: 'UPDATE customers SET credit_balance = ? WHERE id = ? AND business_id = ?',
            params: [nextBalance, sale.customer_id, business.id],
          })
        }
        // Always try to insert customer ledger entry if table exists
        if (hasCustomerLedgerTable) {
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
              reversalNote || (mode === 'void' ? 'Sale void' : 'Sale return'),
              user.id,
              now,
            ],
          })
        }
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
            note: reversalNote,
            item_count: normalizedLines.length,
          }),
          user.id,
          createdByName,
          now,
        ],
      })

      await transaction(queries)

      const eventItems = normalizedLines.map((line) => ({
        saleItemId: line.item.id,
        productId: line.item.product_id || null,
        setId: line.item.set_id || null,
        variantId: line.item.variant_id || null,
        variantLabel: line.variantLabel,
        name: line.item.item_name,
        qty: line.qty,
        unitPrice: Number(line.item.unit_price || 0),
        lineTotal: Number(line.lineTotal || 0),
        costTotal: Number(line.lineCostTotal || 0),
      }))

      if (mode === 'void') {
        await emitSaleVoided({
          voidId: reversalId,
          businessId: business.id,
          saleId: sale.id,
          customerId: sale.customer_id,
          customerName: sale.customer_name,
          reason: reversalNote,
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
          note: reversalNote,
          createdByUserId: user.id,
          createdByName,
          createdAt: now,
          totalRefund,
          items: eventItems,
        })
      }

      setShowReturnModal(false)
      setReturnNote('')
      if (mode === 'void') {
        setShowVoidModal(false)
        setVoidReason('')
      }
      await loadSale()
      alert(mode === 'void' ? 'Sale voided successfully.' : 'Sale return recorded successfully.')
    } catch (error: any) {
      console.error(`Failed to ${mode} sale:`, error)
      alert(`Failed to ${mode} sale. ${error?.message || ''}`)
    } finally {
      setActionLoading(null)
    }
  }

  const handleOpenReturnModal = () => {
    if (isSaleVoided) {
      alert('This sale is already voided and cannot accept returns.')
      return
    }
    const draft: Record<string, string> = {}
    let hasReturnable = false
    for (const item of items) {
      const remainingQty = getRemainingQtyForItem(item)
      if (remainingQty > 0) {
        draft[item.id] = '0'
        hasReturnable = true
      }
    }
    if (!hasReturnable) {
      alert('All items from this sale are already fully returned.')
      return
    }
    setReturnQtyDraft(draft)
    setReturnNote('')
    setShowReturnModal(true)
  }

  const handleConfirmReturn = async () => {
    const selectedLines = items
      .map((item) => ({
        item,
        qty: Math.max(0, Math.round(Number(returnQtyDraft[item.id] || 0))),
      }))
      .filter((line) => line.qty > 0)

    await executeSaleReversal('refund', selectedLines, String(returnNote || '').trim() || null)
  }

  const handleOpenVoidModal = () => {
    if (!sale) return
    if (isSaleVoided) {
      alert('This sale is already voided.')
      return
    }
    const selectedLines = items
      .map((item) => ({
        item,
        qty: getRemainingQtyForItem(item),
      }))
      .filter((line) => line.qty > 0)
    if (selectedLines.length === 0) {
      alert('Nothing left to void for this sale.')
      return
    }
    setVoidReason('')
    setShowVoidModal(true)
  }

  const handleConfirmVoidSale = async () => {
    if (!sale) return
    const reason = String(voidReason || '').trim()
    if (!reason) {
      alert('Void reason is required.')
      return
    }
    const selectedLines = items
      .map((item) => ({
        item,
        qty: getRemainingQtyForItem(item),
      }))
      .filter((line) => line.qty > 0)
    if (selectedLines.length === 0) {
      alert('Nothing left to void for this sale.')
      return
    }
    await executeSaleReversal('void', selectedLines, reason)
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
          {isSaleVoided ? (
            <p className="text-danger-700 text-sm mt-1">
              Status: VOID
            </p>
          ) : saleReturns.length > 0 ? (
            <p className="text-amber-700 text-sm mt-1">
              Returns recorded: {saleReturns.filter((row) => row.return_type === 'refund').length}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => navigate('/sales/history')}>Back</Button>
          <Button onClick={handlePrint} loading={printing}>Print Invoice</Button>
          <Button variant="secondary" onClick={handleExport} loading={exporting}>Export PDF</Button>
          {user?.role === 'owner' && (
            <>
              <Button
                variant="secondary"
                onClick={handleOpenReturnModal}
                loading={actionLoading === 'return'}
                disabled={isSaleVoided || actionLoading !== null}
              >
                Return Items
              </Button>
              <Button
                variant="danger"
                onClick={handleOpenVoidModal}
                loading={actionLoading === 'void'}
                disabled={isSaleVoided || actionLoading !== null}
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
        items={invoiceItems}
        totals={{
          subtotal: netInvoiceSubtotal,
          total: netInvoiceTotal,
        }}
        paymentDetails={paymentDetails}
        returnedItems={returnedItems}
      />

      <Modal
        isOpen={showReturnModal}
        onClose={() => setShowReturnModal(false)}
        title="Return Items"
        size="lg"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            Select the quantity to return for each item. Quantity cannot exceed what was sold and not yet returned.
          </p>
          <div className="max-h-80 overflow-y-auto border border-gray-200 rounded-lg">
            <table className="w-full">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  <th className="text-left text-xs font-medium text-gray-500 px-3 py-2">Item</th>
                  <th className="text-right text-xs font-medium text-gray-500 px-3 py-2">Sold</th>
                  <th className="text-right text-xs font-medium text-gray-500 px-3 py-2">Returned</th>
                  <th className="text-right text-xs font-medium text-gray-500 px-3 py-2">Remaining</th>
                  <th className="text-right text-xs font-medium text-gray-500 px-3 py-2">Return Qty</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const sold = Math.max(0, Number(item.quantity || 0))
                  const returned = getReturnedQtyForItem(item.id)
                  const remaining = getRemainingQtyForItem(item)
                  if (remaining <= 0) return null

                  return (
                    <tr key={item.id} className="border-t border-gray-100">
                      <td className="px-3 py-2 text-sm text-gray-800">{item.item_name}</td>
                      <td className="px-3 py-2 text-sm text-right text-gray-700">{sold}</td>
                      <td className="px-3 py-2 text-sm text-right text-gray-700">{returned}</td>
                      <td className="px-3 py-2 text-sm text-right font-medium text-gray-900">{remaining}</td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min="0"
                          max={remaining}
                          step="1"
                          value={returnQtyDraft[item.id] ?? '0'}
                          onChange={(e) => {
                            const raw = e.target.value
                            const parsed = Math.max(0, Math.round(Number(raw || 0)))
                            const capped = Math.min(remaining, Number.isFinite(parsed) ? parsed : 0)
                            setReturnQtyDraft((prev) => ({ ...prev, [item.id]: String(capped) }))
                          }}
                          className="w-20 rounded-lg border border-gray-200 px-2 py-1 text-sm text-right focus:outline-none focus:ring-2 focus:ring-primary-500"
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div>
            <label className="text-sm font-medium text-gray-700">Return Note (optional)</label>
            <input
              type="text"
              value={returnNote}
              onChange={(e) => setReturnNote(e.target.value)}
              placeholder="Optional return note"
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setShowReturnModal(false)} disabled={actionLoading !== null}>
              Cancel
            </Button>
            <Button onClick={() => void handleConfirmReturn()} loading={actionLoading === 'return'} disabled={actionLoading !== null}>
              Confirm Return
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={showVoidModal}
        onClose={() => setShowVoidModal(false)}
        title="Void Sale"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowVoidModal(false)} disabled={actionLoading !== null}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void handleConfirmVoidSale()} loading={actionLoading === 'void'} disabled={actionLoading !== null}>
              Confirm Void
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-gray-600">
            This will reverse all remaining quantities and mark this sale as VOID.
          </p>
          <div>
            <label className="text-sm font-medium text-gray-700">Reason (required)</label>
            <input
              type="text"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Enter void reason"
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-danger-500"
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}

