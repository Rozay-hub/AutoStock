import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { query, getOne } from './db';
import { formatNaira } from './currency';

interface SaleRow {
  id: string;
  business_id: string;
  customer_name: string | null;
  subtotal: number;
  total: number;
  payment_method: string | null;
  created_by_name: string;
  created_at: string;
  notes: string | null;
}

interface SaleItemRow {
  item_name: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

interface InvoiceRow {
  invoice_number: number;
}

interface BusinessRow {
  name: string;
  address_street: string | null;
  address_city: string | null;
  address_state: string | null;
  phone: string | null;
  email: string | null;
}

export function generateReceiptHtml(saleId: string): string {
  const sale = getOne<SaleRow>(
    'SELECT * FROM sales WHERE id = ?',
    [saleId],
  );
  if (!sale) throw new Error(`Sale not found: ${saleId}`);

  const items = query<SaleItemRow>(
    'SELECT item_name, quantity, unit_price, subtotal FROM sale_items WHERE sale_id = ?',
    [saleId],
  );

  const invoice = getOne<InvoiceRow>(
    'SELECT invoice_number FROM invoices WHERE sale_id = ?',
    [saleId],
  );

  const business = getOne<BusinessRow>(
    'SELECT name, address_street, address_city, address_state, phone, email FROM businesses WHERE id = ?',
    [sale.business_id],
  );

  const businessName = business?.name ?? 'AutoStock';
  const addressParts = [
    business?.address_street,
    business?.address_city,
    business?.address_state,
  ].filter(Boolean);
  const address = addressParts.length > 0 ? addressParts.join(', ') : '';
  const phone = business?.phone ?? '';
  const invoiceNo = invoice ? `#${String(invoice.invoice_number).padStart(6, '0')}` : '';
  const customerName = sale.customer_name || 'Walk-in Customer';
  const saleDate = new Date(sale.created_at);
  const dateStr = saleDate.toLocaleDateString('en-NG', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const timeStr = saleDate.toLocaleTimeString('en-NG', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const itemRows = items
    .map(
      (item) => `
      <tr>
        <td style="padding:6px 4px;border-bottom:1px solid #eee;">${item.item_name}</td>
        <td style="padding:6px 4px;border-bottom:1px solid #eee;text-align:center;">${item.quantity}</td>
        <td style="padding:6px 4px;border-bottom:1px solid #eee;text-align:right;">${formatNaira(item.unit_price)}</td>
        <td style="padding:6px 4px;border-bottom:1px solid #eee;text-align:right;">${formatNaira(item.subtotal)}</td>
      </tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>
    * { margin:0; padding:0; box-sizing:border-box; }
    body { font-family: 'Helvetica Neue', Arial, sans-serif; color:#222; padding:24px; max-width:400px; margin:0 auto; }
    .header { text-align:center; margin-bottom:20px; border-bottom:2px solid #333; padding-bottom:16px; }
    .header h1 { font-size:20px; margin-bottom:4px; }
    .header p { font-size:12px; color:#555; line-height:1.5; }
    .meta { margin-bottom:16px; font-size:13px; line-height:1.6; }
    .meta .label { color:#777; }
    table { width:100%; border-collapse:collapse; margin-bottom:16px; font-size:13px; }
    thead th { padding:8px 4px; border-bottom:2px solid #333; text-align:left; font-size:12px; text-transform:uppercase; color:#555; }
    thead th:nth-child(2) { text-align:center; }
    thead th:nth-child(3), thead th:nth-child(4) { text-align:right; }
    .totals { border-top:2px solid #333; padding-top:12px; margin-bottom:16px; font-size:14px; }
    .totals .row { display:flex; justify-content:space-between; padding:4px 0; }
    .totals .grand { font-weight:bold; font-size:16px; border-top:1px solid #ccc; padding-top:8px; margin-top:4px; }
    .info { font-size:12px; color:#555; margin-bottom:20px; line-height:1.6; }
    .footer { text-align:center; font-size:13px; color:#333; border-top:1px dashed #aaa; padding-top:16px; font-style:italic; }
  </style>
</head>
<body>
  <div class="header">
    <h1>${businessName}</h1>
    ${address ? `<p>${address}</p>` : ''}
    ${phone ? `<p>Tel: ${phone}</p>` : ''}
  </div>

  <div class="meta">
    ${invoiceNo ? `<div><span class="label">Invoice:</span> ${invoiceNo}</div>` : ''}
    <div><span class="label">Date:</span> ${dateStr} at ${timeStr}</div>
    <div><span class="label">Customer:</span> ${customerName}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th>Qty</th>
        <th>Price</th>
        <th>Subtotal</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows}
    </tbody>
  </table>

  <div class="totals">
    <div class="row">
      <span>Subtotal</span>
      <span>${formatNaira(sale.subtotal)}</span>
    </div>
    <div class="row grand">
      <span>Total</span>
      <span>${formatNaira(sale.total)}</span>
    </div>
  </div>

  <div class="info">
    ${sale.payment_method ? `<div><span class="label">Payment:</span> ${sale.payment_method}</div>` : ''}
    <div><span class="label">Sold by:</span> ${sale.created_by_name}</div>
    ${sale.notes ? `<div><span class="label">Notes:</span> ${sale.notes}</div>` : ''}
  </div>

  <div class="footer">
    Thank you for your patronage!
  </div>
</body>
</html>`;
}

export async function shareReceipt(saleId: string): Promise<void> {
  const html = generateReceiptHtml(saleId);
  const { uri } = await Print.printToFileAsync({ html });
  await Sharing.shareAsync(uri);
}

export async function printReceipt(saleId: string): Promise<void> {
  const html = generateReceiptHtml(saleId);
  await Print.printAsync({ html });
}
