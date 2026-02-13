import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Button, Card } from '@/components/ui'
import { InvoiceDocument } from '@/components/invoice/InvoiceDocument'
import { formatNaira } from '@/lib/currency'
import { exportInvoicePdfFromElement, printInvoiceFromElement } from '@/lib/printing'
import { getOne, query } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { Invoice, PaymentDetails, Sale, SaleItem } from '@/types'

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

      const [itemsData, invoiceData, paymentData] = await Promise.all([
        query<SaleItem>(
          'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY created_at ASC',
          [saleId]
        ),
        getOne<Invoice>('SELECT * FROM invoices WHERE sale_id = ?', [saleId]),
        getOne<PaymentDetails>('SELECT * FROM payment_details WHERE business_id = ?', [business.id]),
      ])

      setSale(saleData)
      setItems(itemsData)
      setInvoice(invoiceData)
      setPaymentDetails(paymentData)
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
            Total {formatNaira(sale.total)} • {new Date(sale.created_at).toLocaleString('en-NG')}
          </p>
          {user?.role === 'owner' && (
            <p className="text-gray-500">Sold by: {sale.created_by_name || 'Unknown user'}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => navigate('/sales/history')}>Back</Button>
          <Button onClick={handlePrint} loading={printing}>Print Invoice</Button>
          <Button variant="secondary" onClick={handleExport} loading={exporting}>Export PDF</Button>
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

