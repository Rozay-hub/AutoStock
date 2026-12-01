export async function printCurrentView(): Promise<void> {
  if (!window.electronAPI?.print) {
    window.print()
    return
  }

  const result = await window.electronAPI.print({ silent: false })
  if (!result.success) {
    throw new Error(result.error || 'Failed to print')
  }
}

export async function exportCurrentViewPdf(defaultPath?: string): Promise<string | null> {
  if (!window.electronAPI?.exportPdf) {
    throw new Error('PDF export is not available')
  }

  const result = await window.electronAPI.exportPdf({ defaultPath })
  if (!result.success) {
    if (result.canceled) return null
    throw new Error(result.error || 'Failed to export PDF')
  }

  return result.filePath || null
}

function buildInvoiceHtml(content: string, title: string) {
  const styles = `
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: #ffffff; color: #151513; font-family: 'IBM Plex Sans', 'Segoe UI', Arial, sans-serif; font-variant-numeric: tabular-nums; }
    .print-container { background: #ffffff !important; border: 1px solid #e1dfda; border-radius: 4px; padding: 24px; }
    table { width: 100%; border-collapse: collapse; }
    thead { background: #f7f6f3; }
    th, td { padding: 10px 12px; text-align: left; }
    th { font-size: 12px; color: #57544f; text-transform: uppercase; letter-spacing: 0.08em; }
    td { font-size: 14px; color: #151513; }
  `
  return `<!DOCTYPE html>
    <html>
      <head>
        <meta charset="UTF-8" />
        <title>${title}</title>
        <style>${styles}</style>
      </head>
      <body>
        ${content}
      </body>
    </html>`
}

/** Prints through the system dialog. 'no-printer' means nothing is installed, so offer a PDF instead. */
export async function printInvoiceFromElement(element: HTMLElement, title: string): Promise<'printed' | 'canceled' | 'no-printer'> {
  if (!window.electronAPI?.printInvoice) {
    window.print()
    return 'printed'
  }
  const html = buildInvoiceHtml(element.outerHTML, title)
  const result = await window.electronAPI.printInvoice(html)
  if (result.success) return 'printed'
  if (result.canceled) return 'canceled'
  if (result.code === 'NO_PRINTER') return 'no-printer'
  throw new Error(result.error || 'Failed to print invoice')
}

export async function exportInvoicePdfFromElement(element: HTMLElement, defaultPath?: string) {
  if (!window.electronAPI?.exportInvoicePdf) {
    throw new Error('PDF export is not available')
  }
  const html = buildInvoiceHtml(element.outerHTML, 'Invoice')
  const result = await window.electronAPI.exportInvoicePdf(html, { defaultPath })
  if (!result.success) {
    if (result.canceled) return null
    throw new Error(result.error || 'Failed to export PDF')
  }
  return result.filePath || null
}
