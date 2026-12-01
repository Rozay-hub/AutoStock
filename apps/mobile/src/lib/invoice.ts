import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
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
  id: string;
  item_name: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

interface SaleReturnRow {
  id: string;
  return_type: string;
  total_refund: number;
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

interface PaymentDetailsRow {
  bank_name: string | null;
  account_name: string | null;
  account_number: string | null;
  notes: string | null;
}

let receiptTaskQueue: Promise<void> = Promise.resolve();

function enqueueReceiptTask(task: () => Promise<void>): Promise<void> {
  const nextTask = receiptTaskQueue.then(task, task);
  receiptTaskQueue = nextTask.then(
    () => undefined,
    () => undefined,
  );
  return nextTask;
}

export function generateReceiptHtml(saleId: string): string {
  console.log('[INVOICE] generateReceiptHtml called for saleId:', saleId);
  const sale = getOne<SaleRow>(
    'SELECT * FROM sales WHERE id = ?',
    [saleId],
  );
  console.log('[INVOICE] sale query returned:', sale ? 'found' : 'NOT FOUND');
  if (!sale) throw new Error(`Sale not found: ${saleId}`);

  const items = query<SaleItemRow>(
    'SELECT id, item_name, quantity, unit_price, subtotal FROM sale_items WHERE sale_id = ?',
    [saleId],
  );

  const saleReturns = query<SaleReturnRow>(
    `SELECT id, return_type, COALESCE(total_refund, 0) as total_refund
     FROM sale_returns
     WHERE sale_id = ?`,
    [saleId]
  );
  const returnedRows = query<{ sale_item_id: string; returned_qty: number; returned_subtotal: number }>(
    `SELECT sri.sale_item_id,
            COALESCE(SUM(sri.quantity), 0) as returned_qty,
            COALESCE(SUM(sri.subtotal), 0) as returned_subtotal
     FROM sale_return_items sri
     JOIN sale_returns sr ON sr.id = sri.return_id
     WHERE sr.sale_id = ?
       AND sri.sale_item_id IS NOT NULL
     GROUP BY sri.sale_item_id`,
    [saleId]
  );
  const returnedQtyBySaleItemId: Record<string, number> = {};
  const returnedSubtotalBySaleItemId: Record<string, number> = {};
  for (const row of returnedRows) {
    if (!row.sale_item_id) continue;
    returnedQtyBySaleItemId[row.sale_item_id] = Number(row.returned_qty || 0);
    returnedSubtotalBySaleItemId[row.sale_item_id] = Number(row.returned_subtotal || 0);
  }

  const netItems = items
    .map((item) => {
      const remainingQty = Math.max(0, Number(item.quantity || 0) - Number(returnedQtyBySaleItemId[item.id] || 0));
      const remainingSubtotal = Math.max(0, Number(item.subtotal || 0) - Number(returnedSubtotalBySaleItemId[item.id] || 0));
      if (remainingQty <= 0 || remainingSubtotal <= 0) return null;
      return {
        ...item,
        quantity: remainingQty,
        subtotal: remainingSubtotal,
      };
    })
    .filter((item): item is SaleItemRow => item !== null);

  const totalRefund = saleReturns.reduce((sum, row) => sum + Number(row.total_refund || 0), 0);
  const netSubtotal = netItems.reduce((sum, item) => sum + Number(item.subtotal || 0), 0);
  const netTotal = Math.max(0, Number(sale.total || 0) - totalRefund);
  const isVoided = saleReturns.some((row) => String(row.return_type).toLowerCase() === 'void') || String((sale as any).status || '').toUpperCase() === 'VOID';

  const invoice = getOne<InvoiceRow>(
    'SELECT invoice_number FROM invoices WHERE sale_id = ?',
    [saleId],
  );

  const business = getOne<BusinessRow>(
    'SELECT name, address_street, address_city, address_state, phone, email FROM businesses WHERE id = ?',
    [sale.business_id],
  );
  let paymentDetails: PaymentDetailsRow | null = null;
  try {
    paymentDetails = getOne<PaymentDetailsRow>(
      'SELECT bank_name, account_name, account_number, notes FROM payment_details WHERE business_id = ?',
      [sale.business_id],
    );
  } catch {
    // Legacy mobile schema may not have notes yet.
    const legacy = getOne<{ bank_name: string | null; account_name: string | null; account_number: string | null }>(
      'SELECT bank_name, account_name, account_number FROM payment_details WHERE business_id = ?',
      [sale.business_id],
    );
    paymentDetails = legacy
      ? { ...legacy, notes: null }
      : null;
  }

  const businessName = business?.name ?? 'AutoStock';
  const addressParts = [
    business?.address_street,
    business?.address_city,
    business?.address_state,
  ].filter(Boolean);
  const address = addressParts.length > 0 ? addressParts.join(', ') : '';
  const hasContact = !!(business?.phone || business?.email);
  const invoiceNo = invoice ? `#${invoice.invoice_number}` : '';
  const customerName = sale.customer_name || 'Walk-in Customer';
  const dateTime = new Date(sale.created_at).toLocaleString('en-NG');
  const hasPaymentDetails = !!(
    paymentDetails?.bank_name ||
    paymentDetails?.account_name ||
    paymentDetails?.account_number ||
    paymentDetails?.notes
  );

  const itemRows = netItems
    .map(
      (item) => `
      <tr style="border-top:1px solid #F2F1EE;">
        <td style="padding:10px 12px;">${item.item_name}</td>
        <td style="padding:10px 12px;text-align:right;">${item.quantity}</td>
        <td style="padding:10px 12px;text-align:right;">${formatNaira(item.unit_price)}</td>
        <td style="padding:10px 12px;text-align:right;font-weight:600;">${formatNaira(item.subtotal)}</td>
      </tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: Arial, sans-serif;
      background: #F2F1EE;
      color: #151513;
      margin: 0;
      padding: 24px;
    }
    .sheet {
      background: #fff;
      border: 1px solid #E1DFDA;
      border-radius: 16px;
      padding: 28px;
      max-width: 860px;
      margin: 0 auto;
    }
    .header {
      display: flex;
      justify-content: space-between;
      gap: 20px;
      flex-wrap: wrap;
      margin-bottom: 20px;
    }
    .biz {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 260px;
    }
    .logo {
      width: 40px;
      height: 40px;
      border-radius: 12px;
      background: #151513;
      color: #fff;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-size: 18px;
    }
    h1 { margin: 0; font-size: 22px; }
    .muted { margin: 0; color: #75726C; font-size: 13px; line-height: 1.4; }
    .invoice-box {
      border: 1px solid #E1DFDA;
      border-radius: 12px;
      padding: 12px 16px;
      min-width: 170px;
    }
    .tiny {
      margin: 0;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.12em;
      color: #A3A09A;
    }
    .bill { margin-bottom: 14px; }
    .bill strong { font-size: 15px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; border: 1px solid #E1DFDA; border-radius: 12px; overflow: hidden; }
    thead { background: #F2F1EE; }
    th { padding: 10px 12px; text-align: left; color: #75726C; font-weight: 600; }
    th.r, td.r { text-align: right; }
    .summary-wrap {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      margin-top: 16px;
    }
    .pay-method { min-width: 180px; }
    .totals {
      min-width: 220px;
      border: 1px solid #E1DFDA;
      border-radius: 12px;
      background: #F2F1EE;
      padding: 12px 16px;
    }
    .row { display: flex; justify-content: space-between; font-size: 13px; color: #75726C; }
    .row + .row { margin-top: 6px; }
    .grand { border-top: 1px solid #E1DFDA; padding-top: 8px; margin-top: 8px; font-size: 15px; font-weight: 700; color: #151513; }
    .payment-details { border-top: 1px solid #E1DFDA; padding-top: 16px; margin-top: 16px; font-size: 13px; color: #75726C; }
    .payment-details p { margin: 0 0 6px 0; }
    .footer { margin-top: 18px; color: #75726C; font-size: 12px; text-align: center; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div style="display:flex; flex-direction:column; gap:8px; min-width:260px;">
        <div class="biz">
          <div class="logo">${businessName.charAt(0).toUpperCase()}</div>
          <div>
            <h1>${businessName}</h1>
            ${address ? `<p class="muted">${address}</p>` : ''}
          </div>
        </div>
        ${hasContact ? `<p class="muted">${business?.phone || ''}${business?.phone && business?.email ? ' • ' : ''}${business?.email || ''}</p>` : ''}
      </div>
      <div class="invoice-box">
        <p class="tiny">Invoice</p>
        <p style="font-size:20px;font-weight:700;margin:6px 0 0;">${invoiceNo || '-'}</p>
        <p class="tiny" style="margin-top:8px;">Date</p>
        <p style="font-size:13px;margin:4px 0 0;">${dateTime}</p>
      </div>
    </div>

    <div class="bill">
      <p class="tiny">Bill To</p>
      <p style="margin:6px 0 0;"><strong>${customerName}</strong></p>
    </div>

    <table>
      <thead>
        <tr>
          <th>Item</th>
          <th class="r">Qty</th>
          <th class="r">Unit Price</th>
          <th class="r">Line Total</th>
        </tr>
      </thead>
      <tbody>
        ${itemRows}
      </tbody>
    </table>

    <div class="summary-wrap">
      <div class="pay-method">
        <p class="tiny">Payment Method</p>
        <p style="margin:6px 0 0;font-size:14px;font-weight:700;">${sale.payment_method || 'Not specified'}</p>
      </div>
      <div class="totals">
        <div class="row"><span>Subtotal</span><span>${formatNaira(netSubtotal)}</span></div>
        ${totalRefund > 0 ? `<div class="row"><span>Returned</span><span>- ${formatNaira(totalRefund)}</span></div>` : ''}
        <div class="row grand"><span>Total</span><span>${formatNaira(netTotal)}</span></div>
      </div>
    </div>

    ${isVoided ? `<p class="muted" style="margin-top:8px;color:#97301D;font-weight:700;">Status: VOID</p>` : ''}

    ${hasPaymentDetails ? `
      <div class="payment-details">
        <p class="tiny" style="margin:0 0 8px;">Payment Details</p>
        ${paymentDetails?.bank_name ? `<p><strong style="color:#151513;">Bank:</strong> ${paymentDetails.bank_name}</p>` : ''}
        ${paymentDetails?.account_name ? `<p><strong style="color:#151513;">Account Name:</strong> ${paymentDetails.account_name}</p>` : ''}
        ${paymentDetails?.account_number ? `<p><strong style="color:#151513;">Account Number:</strong> ${paymentDetails.account_number}</p>` : ''}
        ${paymentDetails?.notes ? `<p><strong style="color:#151513;">Notes:</strong> ${paymentDetails.notes}</p>` : ''}
      </div>
    ` : ''}

    <div class="footer">
      Sold by: ${sale.created_by_name}
    </div>
  </div>
</body>
</html>`;
}

// expo-print names its output with a random UUID (e.g. "3F2504E0-....pdf") — sharing that
// as-is means the recipient sees a meaningless filename in WhatsApp/email. Copy it to a
// clean, invoice-number-based name before handing it to the share sheet.
function getReceiptFileName(saleId: string): string {
  const invoice = getOne<InvoiceRow>(
    'SELECT invoice_number FROM invoices WHERE sale_id = ?',
    [saleId],
  );
  const label = invoice ? String(invoice.invoice_number).padStart(6, '0') : saleId.slice(0, 8);
  return `Invoice-${label}.pdf`;
}

async function toShareableFile(uri: string, fileName: string): Promise<string> {
  if (!FileSystem.cacheDirectory) return uri;
  const destination = `${FileSystem.cacheDirectory}${fileName}`;
  try {
    await FileSystem.copyAsync({ from: uri, to: destination });
    return destination;
  } catch {
    // If the rename fails for any reason, still share the original file rather than
    // failing the whole action.
    return uri;
  }
}

export async function shareReceipt(saleId: string): Promise<void> {
  console.log('[INVOICE] shareReceipt called for saleId:', saleId);
  return enqueueReceiptTask(async () => {
    console.log('[INVOICE] enqueued task starting for share');
    const html = generateReceiptHtml(saleId);
    console.log('[INVOICE] HTML generated, length:', html.length);
    const { uri } = await Print.printToFileAsync({ html });
    console.log('[INVOICE] PDF generated at uri:', uri);
    const shareUri = await toShareableFile(uri, getReceiptFileName(saleId));
    const sharingAvailable = await Sharing.isAvailableAsync();
    console.log('[INVOICE] Sharing available:', sharingAvailable);
    if (!sharingAvailable) {
      throw new Error('Sharing is not available on this device.');
    }
    await Sharing.shareAsync(shareUri);
    console.log('[INVOICE] Share dialog completed');
  });
}

export async function printReceipt(saleId: string): Promise<void> {
  console.log('[INVOICE] printReceipt called for saleId:', saleId);
  return enqueueReceiptTask(async () => {
    console.log('[INVOICE] enqueued task starting for print');
    const html = generateReceiptHtml(saleId);
    console.log('[INVOICE] HTML generated for print, length:', html.length);
    try {
      await Print.printAsync({ html });
      console.log('[INVOICE] Print completed successfully');
      return;
    } catch (error: any) {
      console.error('[INVOICE] Print.printAsync failed:', error?.message, error);
      const message = typeof error?.message === 'string' ? error.message : '';
      if (message.toLowerCase().includes('already in progress')) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        await Print.printAsync({ html });
        return;
      }

      // Some Android emulators/devices don't have a print service configured.
      // Fallback to generated file sharing so receipt action still works.
      const { uri } = await Print.printToFileAsync({ html });
      const shareUri = await toShareableFile(uri, getReceiptFileName(saleId));
      const sharingAvailable = await Sharing.isAvailableAsync();
      if (!sharingAvailable) {
        throw error;
      }
      await Sharing.shareAsync(shareUri);
    }
  });
}
