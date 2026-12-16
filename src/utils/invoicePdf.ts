import { jsPDF } from 'jspdf';
import { formatBps, paiseToRupeeString } from '../../shared/money.ts';
import type { Invoice } from '../../shared/types.ts';

function formatPdfCurrency(paise: number): string {
  const safe = Math.round(paise);
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const rem = (abs % 100).toString().padStart(2, '0');
  return `${sign}Rs. ${whole.toLocaleString('en-IN')}.${rem}`;
}

function formatOrderChannel(invoice: Invoice): string {
  if (invoice.tableLabel) return `Dine-In (${invoice.tableLabel})`;
  if (invoice.orderType === 'delivery') return 'Delivery';
  if (invoice.orderType === 'takeaway') return 'Takeaway';
  return 'Direct Billing';
}

export function downloadInvoicePdf(invoice: Invoice, format: 'thermal' | 'a4'): void {
  const snap = invoice.restaurantSnapshot;
  const orderChannel = formatOrderChannel(invoice);
  const dateStr = new Date(invoice.createdAt).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

    if (format === 'thermal') {
    const estimatedHeight = Math.max(150, 99 + invoice.items.length * 8 + 45);
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [80, estimatedHeight],
    });

    let y = 8;
    const centerX = 40;
    const leftX = 5;
    const rightX = 75;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(snap.restaurantName, centerX, y, { align: 'center' });
    y += 4.5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    const addrLines = doc.splitTextToSize(snap.address, 68) as string[];
    for (const line of addrLines) {
      doc.text(line, centerX, y, { align: 'center' });
      y += 3.3;
    }
    if (snap.mobile) {
      doc.text(`Tel: ${snap.mobile}`, centerX, y, { align: 'center' });
      y += 3.3;
    }
    if (snap.gstin) {
      doc.text(`GSTIN: ${snap.gstin}`, centerX, y, { align: 'center' });
      y += 3.8;
    }

    doc.setDrawColor(140);
    doc.line(leftX, y, rightX, y);
    y += 4;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(`Bill: ${invoice.invoiceNumber}`, leftX, y);
    doc.setFont('helvetica', 'normal');
    doc.text(dateStr, rightX, y, { align: 'right' });
    y += 4;

    doc.setFont('helvetica', 'bold');
    doc.text(`Order: ${orderChannel}`, leftX, y);
    doc.setFont('helvetica', 'normal');
    y += 4;

    if (invoice.customerName || invoice.customerMobile) {
      const cust = [invoice.customerName, invoice.customerMobile].filter(Boolean).join(' · ');
      doc.text(`Customer: ${cust}`, leftX, y);
      y += 4;
    }
    if (invoice.deliveryAddress) {
      const delivLines = doc.splitTextToSize(`Address: ${invoice.deliveryAddress}`, 68) as string[];
      for (const dl of delivLines) {
        doc.text(dl, leftX, y);
        y += 3.5;
      }
    }

    doc.line(leftX, y, rightX, y);
    y += 4;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text('Item', leftX, y);
    doc.text('Qty', 45, y, { align: 'right' });
    doc.text('Rate', 59, y, { align: 'right' });
    doc.text('Total', rightX, y, { align: 'right' });
    y += 2;
    doc.line(leftX, y, rightX, y);
    y += 4;

    doc.setFont('helvetica', 'normal');
    for (const item of invoice.items) {
      const nameLines = doc.splitTextToSize(item.itemNameSnapshot, 34) as string[];
      doc.text(nameLines[0] ?? '', leftX, y);
      doc.text(String(item.quantity), 45, y, { align: 'right' });
      doc.text(paiseToRupeeString(item.unitPricePaise), 59, y, { align: 'right' });
      doc.text(paiseToRupeeString(item.lineTotalPaise), rightX, y, { align: 'right' });
      y += 3.6;
      for (let i = 1; i < nameLines.length; i++) {
        doc.text(nameLines[i], leftX, y);
        y += 3.3;
      }
    }

    y += 1;
    doc.line(leftX, y, rightX, y);
    y += 4;

    const addSummaryRow = (label: string, value: string, bold = false) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(bold ? 9 : 7.5);
      doc.text(label, leftX, y);
      doc.text(value, rightX, y, { align: 'right' });
      y += bold ? 4.8 : 3.8;
    };

    const isInclusiveGst = invoice.gstRateBps > 0 && invoice.gstPricingMode === 'inclusive';
    addSummaryRow(isInclusiveGst ? 'Subtotal (Incl. GST)' : 'Subtotal', formatPdfCurrency(invoice.subtotalPaise));
    if (invoice.discountPaise > 0) {
      addSummaryRow('Discount', `- ${formatPdfCurrency(invoice.discountPaise)}`);
    }
    if (invoice.additionalChargesPaise > 0) {
      addSummaryRow('Additional Charges', formatPdfCurrency(invoice.additionalChargesPaise));
    }
    addSummaryRow('Taxable Amount', formatPdfCurrency(invoice.taxableAmountPaise));
    if (invoice.gstRateBps > 0) {
      addSummaryRow(
        `CGST (${formatBps(invoice.cgstBps)}${isInclusiveGst ? ' Incl.' : ''})`,
        formatPdfCurrency(invoice.cgstPaise)
      );
      addSummaryRow(
        `SGST (${formatBps(invoice.sgstBps)}${isInclusiveGst ? ' Incl.' : ''})`,
        formatPdfCurrency(invoice.sgstPaise)
      );
    }

    doc.line(leftX, y - 1, rightX, y - 1);
    y += 2;
    addSummaryRow('GRAND TOTAL', formatPdfCurrency(invoice.grandTotalPaise), true);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(
      `Payment: ${invoice.payment.paymentMethod.toUpperCase()} (${invoice.payment.paymentStatus.toUpperCase()})`,
      centerX,
      y + 1,
      { align: 'center' }
    );
    y += 5;
    if (snap.invoiceFooterMessage) {
      const footerLines = doc.splitTextToSize(snap.invoiceFooterMessage, 68) as string[];
      for (const fl of footerLines) {
        doc.text(fl, centerX, y, { align: 'center' });
        y += 3.3;
      }
    }

    doc.save(`${invoice.invoiceNumber}-thermal.pdf`);
    return;
  }

  // A4 Tax Invoice
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  let y = 18;
  const leftX = 16;
  const rightX = 194;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(snap.restaurantName, leftX, y);

  doc.setFontSize(11);
  doc.text('TAX INVOICE', rightX, y, { align: 'right' });
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  const addrLines = doc.splitTextToSize(snap.address, 105) as string[];
  for (const line of addrLines) {
    doc.text(line, leftX, y);
    y += 4.5;
  }
  doc.text(
    [snap.mobile ? `Phone: ${snap.mobile}` : '', snap.email ? `Email: ${snap.email}` : '']
      .filter(Boolean)
      .join('  |  '),
    leftX,
    y
  );
  y += 4.5;
  if (snap.gstin) {
    doc.setFont('helvetica', 'bold');
    doc.text(`GSTIN: ${snap.gstin}`, leftX, y);
    y += 5;
  }

  // Right metadata block
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Invoice #: ${invoice.invoiceNumber}`, rightX, 25, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Date: ${dateStr}`, rightX, 30, { align: 'right' });
  doc.setFont('helvetica', 'bold');
  doc.text(`Order: ${orderChannel}`, rightX, 35, {
    align: 'right',
  });
  doc.setFont('helvetica', 'normal');
  doc.text(`Billed by: ${invoice.createdByName}`, rightX, 40, { align: 'right' });

  y = Math.max(y + 4, 48);
  doc.setDrawColor(203, 213, 225);
  doc.line(leftX, y, rightX, y);
  y += 7;

  // Customer & Payment Info
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('BILL TO', leftX, y);
  doc.text('PAYMENT DETAILS', 120, y);
  y += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.text(invoice.customerName || 'Walk-in Guest', leftX, y);
  doc.text(
    `Method: ${invoice.payment.paymentMethod.toUpperCase()}  |  Status: ${invoice.payment.paymentStatus.toUpperCase()}`,
    120,
    y
  );
  if (invoice.customerMobile) {
    y += 4.5;
    doc.text(`Mobile: ${invoice.customerMobile}`, leftX, y);
  }
  if (invoice.deliveryAddress) {
    y += 4.5;
    const addrPdfLines = doc.splitTextToSize(`Delivery: ${invoice.deliveryAddress}`, 95) as string[];
    for (const line of addrPdfLines) {
      doc.text(line, leftX, y);
      y += 4.2;
    }
  }
  y += 8;

  // Table header
  doc.setFillColor(241, 245, 249);
  doc.rect(leftX, y - 4, rightX - leftX, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('#', leftX + 2, y + 1);
  doc.text('Item Description', leftX + 12, y + 1);
  doc.text('Qty', 130, y + 1, { align: 'right' });
  doc.text('Unit Price', 160, y + 1, { align: 'right' });
  doc.text('Total', rightX - 2, y + 1, { align: 'right' });
  y += 8;

  doc.setFont('helvetica', 'normal');
  invoice.items.forEach((item, idx) => {
    doc.text(String(idx + 1), leftX + 2, y);
    doc.text(item.itemNameSnapshot, leftX + 12, y);
    doc.text(String(item.quantity), 130, y, { align: 'right' });
    doc.text(formatPdfCurrency(item.unitPricePaise), 160, y, { align: 'right' });
    doc.text(formatPdfCurrency(item.lineTotalPaise), rightX - 2, y, { align: 'right' });
    y += 6.5;
    doc.setDrawColor(241, 245, 249);
    doc.line(leftX, y - 3, rightX, y - 3);
  });

  y += 4;
  const sumLabelX = 128;
  const addA4TotalRow = (label: string, val: string, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(bold ? 11 : 9.5);
    doc.text(label, sumLabelX, y);
    doc.text(val, rightX - 2, y, { align: 'right' });
    y += bold ? 7 : 5.5;
  };

  const isInclusiveGst = invoice.gstRateBps > 0 && invoice.gstPricingMode === 'inclusive';
  addA4TotalRow(isInclusiveGst ? 'Subtotal (Incl. GST)' : 'Subtotal', formatPdfCurrency(invoice.subtotalPaise));
  if (invoice.discountPaise > 0) {
    addA4TotalRow('Discount', `- ${formatPdfCurrency(invoice.discountPaise)}`);
  }
  if (invoice.additionalChargesPaise > 0) {
    addA4TotalRow('Additional Charges', formatPdfCurrency(invoice.additionalChargesPaise));
  }
  addA4TotalRow('Taxable Amount', formatPdfCurrency(invoice.taxableAmountPaise));
  if (invoice.gstRateBps > 0) {
    addA4TotalRow(
      `CGST (${formatBps(invoice.cgstBps)}${isInclusiveGst ? ' Incl.' : ''})`,
      formatPdfCurrency(invoice.cgstPaise)
    );
    addA4TotalRow(
      `SGST (${formatBps(invoice.sgstBps)}${isInclusiveGst ? ' Incl.' : ''})`,
      formatPdfCurrency(invoice.sgstPaise)
    );
  }
  doc.setDrawColor(148, 163, 184);
  doc.line(sumLabelX, y - 2, rightX, y - 2);
  y += 3;
  addA4TotalRow('Grand Total', formatPdfCurrency(invoice.grandTotalPaise), true);

  if (snap.invoiceFooterMessage) {
    y += 10;
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(snap.invoiceFooterMessage, 105, y, { align: 'center' });
  }

  doc.save(`${invoice.invoiceNumber}-A4.pdf`);
}
