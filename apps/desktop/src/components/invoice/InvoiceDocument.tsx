import type { Business, Invoice, PaymentDetails, Sale, SaleItem } from '@/types'
import { formatNaira } from '@/lib/currency'
import { parseAppDate } from '@/lib/datetime'

function joinAddress(parts: Array<string | null | undefined>): string {
  return parts.filter((part) => !!part && part.trim()).join(', ')
}

export function InvoiceDocument({
  business,
  sale,
  invoice,
  items,
  totals,
  paymentDetails,
  returnedItems,
}: {
  business: Business
  sale: Sale
  invoice: Invoice
  items: SaleItem[]
  totals?: {
    subtotal?: number
    total?: number
  }
  paymentDetails: PaymentDetails | null
  returnedItems?: Array<{ item_name: string; quantity: number; subtotal: number }>
}) {
  const subtotal = Number(totals?.subtotal ?? items.reduce((sum, item) => sum + item.subtotal, 0))
  const total = Number(totals?.total ?? sale.total ?? subtotal)
  const returnAmount = returnedItems?.reduce((sum, item) => sum + item.subtotal, 0) ?? 0
  const discountAmount = (subtotal > total && returnAmount === 0) ? (subtotal - total) : 0

  const address = joinAddress([business.address_street, business.address_city, business.address_state])
  const hasContact = !!(business.phone || business.email)
  const hasPaymentDetails = !!(
    paymentDetails?.bank_name ||
    paymentDetails?.account_name ||
    paymentDetails?.account_number ||
    paymentDetails?.notes
  )

  return (
    <div
      className="print-container bg-white border border-gray-200 rounded-2xl shadow-sm p-6 md:p-8 print:shadow-none print:border-slate-200 print:bg-white"
      style={{ backgroundColor: '#ffffff', color: '#0f172a' }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '20px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: '260px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{ height: 40, width: 40, borderRadius: 12, background: '#0ea5e9', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600 }}>
                {business.name.charAt(0).toUpperCase()}
              </div>
              <div>
                <h2 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>{business.name}</h2>
                {address && <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>{address}</p>}
              </div>
            </div>
            {hasContact && (
              <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>
                {business.phone && <span>{business.phone}</span>}
                {business.phone && business.email && <span style={{ margin: '0 8px' }}>•</span>}
                {business.email && <span>{business.email}</span>}
              </p>
            )}
          </div>

          <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 16px', minWidth: '170px' }}>
            <p style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.12em', color: '#94a3b8', margin: 0 }}>Invoice</p>
            <p style={{ fontSize: 20, fontWeight: 600, margin: '6px 0 0' }}>#{invoice.invoice_number}</p>
            <p style={{ fontSize: 11, color: '#94a3b8', margin: '8px 0 0' }}>Date</p>
            <p style={{ fontSize: 13, margin: '4px 0 0' }}>{parseAppDate(sale.created_at).toLocaleString('en-NG')}</p>
          </div>
        </div>

        <div>
          <p style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.12em', color: '#94a3b8', margin: 0 }}>Bill To</p>
          <p style={{ fontSize: 15, fontWeight: 600, margin: '6px 0 0' }}>{sale.customer_name || 'Walk-in Customer'}</p>
        </div>

        <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead style={{ background: '#f8fafc' }}>
              <tr style={{ textAlign: 'left', color: '#64748b' }}>
                <th style={{ padding: '10px 12px', fontWeight: 600 }}>Item</th>
                <th style={{ padding: '10px 12px', fontWeight: 600, textAlign: 'right' }}>Qty</th>
                <th style={{ padding: '10px 12px', fontWeight: 600, textAlign: 'right' }}>Unit Price</th>
                <th style={{ padding: '10px 12px', fontWeight: 600, textAlign: 'right' }}>Line Total</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '10px 12px' }}>{item.item_name}</td>
                  <td style={{ padding: '10px 12px', textAlign: 'right' }}>{item.quantity}</td>
                  <td style={{ padding: '10px 12px', textAlign: 'right' }}>{formatNaira(item.unit_price)}</td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>{formatNaira(item.subtotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
          <div style={{ minWidth: '180px' }}>
            <p style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.12em', color: '#94a3b8', margin: 0 }}>Payment Method</p>
            <p style={{ fontSize: 14, fontWeight: 600, margin: '6px 0 0' }}>{sale.payment_method || 'Not specified'}</p>
          </div>

          <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 16px', minWidth: 220, background: '#f8fafc' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#64748b' }}>
              <span>Subtotal</span>
              <span>{formatNaira(subtotal)}</span>
            </div>
            {returnAmount > 0 && returnedItems && returnedItems.length > 0 && (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.12em', color: '#94a3b8', marginBottom: 6 }}>
                  Returned Items
                </div>
                {returnedItems.map((item, idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#64748b', marginTop: 4 }}>
                    <span>{item.item_name} (x{item.quantity})</span>
                    <span>-{formatNaira(item.subtotal)}</span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#dc2626', marginTop: 6, fontWeight: 600 }}>
                  <span>Total Returns</span>
                  <span>-{formatNaira(returnAmount)}</span>
                </div>
              </div>
            )}
            {discountAmount > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#64748b', marginTop: 6 }}>
                <span>Discounts</span>
                <span>-{formatNaira(discountAmount)}</span>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, fontWeight: 600, borderTop: '1px solid #e2e8f0', paddingTop: 8, marginTop: 8 }}>
              <span>Total</span>
              <span>{formatNaira(total)}</span>
            </div>
          </div>
        </div>

        {hasPaymentDetails && (
          <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 16 }}>
            <p style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.12em', color: '#94a3b8', margin: '0 0 8px' }}>Payment Details</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, fontSize: 13, color: '#64748b' }}>
              {paymentDetails?.bank_name && (
                <p style={{ margin: 0 }}>
                  <span style={{ fontWeight: 600, color: '#0f172a' }}>Bank:</span> {paymentDetails.bank_name}
                </p>
              )}
              {paymentDetails?.account_name && (
                <p style={{ margin: 0 }}>
                  <span style={{ fontWeight: 600, color: '#0f172a' }}>Account Name:</span> {paymentDetails.account_name}
                </p>
              )}
              {paymentDetails?.account_number && (
                <p style={{ margin: 0 }}>
                  <span style={{ fontWeight: 600, color: '#0f172a' }}>Account Number:</span> {paymentDetails.account_number}
                </p>
              )}
              {paymentDetails?.notes && (
                <p style={{ margin: 0, gridColumn: '1 / -1' }}>
                  <span style={{ fontWeight: 600, color: '#0f172a' }}>Notes:</span> {paymentDetails.notes}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
