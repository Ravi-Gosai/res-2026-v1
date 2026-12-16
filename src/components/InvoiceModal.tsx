import { Download, FileText, Plus, Printer, Receipt, X } from 'lucide-react';
import { useState } from 'react';
import { formatBps, formatINR } from '../../shared/money.ts';
import type { Invoice } from '../../shared/types.ts';
import { downloadInvoicePdf } from '../utils/invoicePdf.ts';
import { VegMarker } from './DishVisual.tsx';

interface InvoiceModalProps {
  invoice: Invoice | null;
  onClose: () => void;
  onCreateNewBill?: () => void;
}

function formatOrderTypeLabel(invoice: Invoice): string {
  if (invoice.tableLabel) {
    return `Dine-In · ${invoice.tableLabel}`;
  }
  if (invoice.orderType === 'delivery') return 'Delivery';
  if (invoice.orderType === 'takeaway') return 'Takeaway';
  return 'Direct Billing';
}

export function InvoiceModal({ invoice, onClose, onCreateNewBill }: InvoiceModalProps) {
  const [layoutMode, setLayoutMode] = useState<'thermal' | 'a4'>('thermal');

  if (!invoice) return null;

  const snap = invoice.restaurantSnapshot;
  const orderChannelLabel = formatOrderTypeLabel(invoice);
  const formattedDate = new Date(invoice.createdAt).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  function handlePrint() {
    window.print();
  }

  function handleDownloadPdf() {
    if (!invoice) return;
    downloadInvoicePdf(invoice, layoutMode);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Invoice ${invoice.invoiceNumber}`}
    >
      <div className="w-full max-w-4xl bg-white rounded-xl border border-slate-200 shadow-md overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Toolbar (Hidden during print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-base font-bold text-slate-900">
              Invoice {invoice.invoiceNumber}
            </h2>
            <span className="text-xs font-semibold text-slate-700">
              · {orderChannelLabel}
            </span>
            <span className="text-xs font-medium text-emerald-700">
              · {invoice.payment.paymentStatus.toUpperCase()} ({invoice.payment.paymentMethod.toUpperCase()})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented Format Switcher */}
            <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg mr-1">
              <button
                type="button"
                onClick={() => setLayoutMode('thermal')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  layoutMode === 'thermal'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Receipt className="w-3.5 h-3.5" />
                80mm Thermal
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('a4')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  layoutMode === 'a4'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                A4 Tax Invoice
              </button>
            </div>

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Invoice
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>

            {onCreateNewBill && (
              <button
                type="button"
                onClick={onCreateNewBill}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Create New Bill
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close invoice preview"
              className="p-2 text-slate-500 hover:text-slate-800 rounded-md hover:bg-slate-200/60"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Invoice Preview Viewport */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-6 flex justify-center">
          <div
            id="printable-invoice-root"
            data-print-format={layoutMode}
            className={
              layoutMode === 'thermal'
                ? 'w-[320px] bg-white border border-slate-300 p-5 text-slate-900 font-mono text-xs shadow-sm self-start'
                : 'w-full max-w-[740px] bg-white border border-slate-200 p-10 text-slate-900 shadow-sm self-start'
            }
          >
            {layoutMode === 'thermal' ? (
              /* 80mm Thermal Receipt Layout */
              <div>
                <div className="text-center pb-3 border-b border-dashed border-slate-400">
                  {snap.logoUrl && (
                    <img
                      src={snap.logoUrl}
                      alt={snap.restaurantName}
                      referrerPolicy="no-referrer"
                      className="h-10 mx-auto mb-2 object-contain"
                    />
                  )}
                  <div className="font-bold text-sm tracking-tight">{snap.restaurantName}</div>
                  <div className="text-[11px] text-slate-600 mt-1 leading-snug">{snap.address}</div>
                  {snap.mobile && <div className="text-[11px] text-slate-600">Tel: {snap.mobile}</div>}
                  {snap.gstin && (
                    <div className="text-[11px] font-semibold mt-0.5">GSTIN: {snap.gstin}</div>
                  )}
                </div>

                <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span className="font-semibold">Bill: {invoice.invoiceNumber}</span>
                    <span>{formattedDate}</span>
                  </div>
                  <div className="font-semibold text-slate-800">
                    Order: {orderChannelLabel}
                  </div>
                  {(invoice.customerName || invoice.customerMobile) && (
                    <div className="text-slate-700">
                      Customer:{' '}
                      {[invoice.customerName, invoice.customerMobile].filter(Boolean).join(' · ')}
                    </div>
                  )}
                  {invoice.deliveryAddress && (
                    <div className="text-slate-700 leading-snug">
                      Delivery: {invoice.deliveryAddress}
                    </div>
                  )}
                </div>

                <table className="w-full my-2.5 text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-dashed border-slate-400 text-left">
                      <th className="py-1 font-semibold">Item</th>
                      <th className="py-1 font-semibold text-right">Qty</th>
                      <th className="py-1 font-semibold text-right">Rate</th>
                      <th className="py-1 font-semibold text-right">Amt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.items.map((item) => (
                      <tr key={item.id} className="border-b border-dotted border-slate-200">
                        <td className="py-1.5 pr-1">{item.itemNameSnapshot}</td>
                        <td className="py-1.5 text-right tabular-nums">{item.quantity}</td>
                        <td className="py-1.5 text-right tabular-nums">
                          {formatINR(item.unitPricePaise, false)}
                        </td>
                        <td className="py-1.5 text-right tabular-nums font-medium">
                          {formatINR(item.lineTotalPaise, false)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="pt-2 border-t border-dashed border-slate-400 space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span>
                      {invoice.gstRateBps > 0 && invoice.gstPricingMode === 'inclusive'
                        ? 'Subtotal (Incl. GST)'
                        : 'Subtotal'}
                    </span>
                    <span className="tabular-nums">{formatINR(invoice.subtotalPaise)}</span>
                  </div>
                  {invoice.discountPaise > 0 && (
                    <div className="flex justify-between text-slate-700">
                      <span>Discount</span>
                      <span className="tabular-nums">- {formatINR(invoice.discountPaise)}</span>
                    </div>
                  )}
                  {invoice.additionalChargesPaise > 0 && (
                    <div className="flex justify-between">
                      <span>Additional Charges</span>
                      <span className="tabular-nums">{formatINR(invoice.additionalChargesPaise)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Taxable Amount</span>
                    <span className="tabular-nums">{formatINR(invoice.taxableAmountPaise)}</span>
                  </div>
                  {invoice.gstRateBps > 0 && (
                    <>
                      <div className="flex justify-between">
                        <span>
                          CGST ({formatBps(invoice.cgstBps)}
                          {invoice.gstPricingMode === 'inclusive' ? ' Incl.' : ''})
                        </span>
                        <span className="tabular-nums">{formatINR(invoice.cgstPaise)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>
                          SGST ({formatBps(invoice.sgstBps)}
                          {invoice.gstPricingMode === 'inclusive' ? ' Incl.' : ''})
                        </span>
                        <span className="tabular-nums">{formatINR(invoice.sgstPaise)}</span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between pt-2 mt-1 border-t border-dashed border-slate-400 text-sm font-bold">
                    <span>GRAND TOTAL</span>
                    <span className="tabular-nums">{formatINR(invoice.grandTotalPaise)}</span>
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-dashed border-slate-400 text-center text-[11px] space-y-1">
                  <div className="font-semibold">
                    Payment: {invoice.payment.paymentMethod.toUpperCase()} ·{' '}
                    {invoice.payment.paymentStatus.toUpperCase()}
                  </div>
                  {snap.invoiceFooterMessage && (
                    <div className="text-slate-600 pt-1">{snap.invoiceFooterMessage}</div>
                  )}
                </div>
              </div>
            ) : (
              /* A4 Tax Invoice Layout */
              <div>
                <div className="flex items-start justify-between gap-6 pb-6 border-b border-slate-200">
                  <div className="flex items-start gap-4">
                    {snap.logoUrl && (
                      <img
                        src={snap.logoUrl}
                        alt={snap.restaurantName}
                        referrerPolicy="no-referrer"
                        className="w-14 h-14 object-contain rounded-md border border-slate-200 p-1"
                      />
                    )}
                    <div>
                      <h3 className="font-display text-2xl font-bold text-slate-900">
                        {snap.restaurantName}
                      </h3>
                      <p className="mt-1 text-xs text-slate-600 max-w-sm leading-relaxed">
                        {snap.address}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        {[snap.mobile, snap.email].filter(Boolean).join(' · ')}
                      </p>
                      {snap.gstin && (
                        <p className="mt-1 font-mono text-xs font-semibold text-slate-800">
                          GSTIN: {snap.gstin}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-xs font-semibold tracking-wider text-slate-500">
                      TAX INVOICE
                    </div>
                    <div className="mt-1 font-mono text-lg font-bold text-slate-900">
                      {invoice.invoiceNumber}
                    </div>
                    <div className="mt-1 text-xs text-slate-600">{formattedDate}</div>
                    <div className="mt-0.5 text-xs font-semibold text-slate-800">
                      {orderChannelLabel}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      Billed by {invoice.createdByName}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-6 py-5 border-b border-slate-200 text-sm">
                  <div>
                    <div className="text-xs font-semibold text-slate-500">Billed To</div>
                    <div className="mt-1 font-medium text-slate-900">
                      {invoice.customerName || 'Walk-in Guest'}
                    </div>
                    {invoice.customerMobile && (
                      <div className="text-xs text-slate-600 font-mono mt-0.5">
                        {invoice.customerMobile}
                      </div>
                    )}
                    {invoice.deliveryAddress && (
                      <div className="text-xs text-slate-600 mt-1">
                        Delivery Address: {invoice.deliveryAddress}
                      </div>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-semibold text-slate-500">Payment Summary</div>
                    <div className="mt-1 font-medium text-slate-900">
                      Method: {invoice.payment.paymentMethod.toUpperCase()}
                    </div>
                    <div className="text-xs font-semibold text-emerald-700 mt-0.5">
                      Status: {invoice.payment.paymentStatus.toUpperCase()}
                    </div>
                  </div>
                </div>

                <table className="w-full mt-5 text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">Item Description</th>
                      <th className="py-2.5 px-3 text-right">Qty</th>
                      <th className="py-2.5 px-3 text-right">Unit Price</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.items.map((item, idx) => (
                      <tr key={item.id} className="border-b border-slate-100">
                        <td className="py-3 px-3 font-mono text-xs text-slate-500">{idx + 1}</td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <VegMarker foodType={item.foodTypeSnapshot} />
                            <span className="font-medium text-slate-900">
                              {item.itemNameSnapshot}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {item.quantity}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {formatINR(item.unitPricePaise)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold">
                          {formatINR(item.lineTotalPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="mt-6 flex justify-end">
                  <div className="w-72 space-y-2 text-sm">
                    <div className="flex justify-between text-slate-600">
                      <span>
                        {invoice.gstRateBps > 0 && invoice.gstPricingMode === 'inclusive'
                          ? 'Subtotal (Incl. GST)'
                          : 'Subtotal'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatINR(invoice.subtotalPaise)}
                      </span>
                    </div>
                    {invoice.discountPaise > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>Discount</span>
                        <span className="font-mono tabular-nums">
                          - {formatINR(invoice.discountPaise)}
                        </span>
                      </div>
                    )}
                    {invoice.additionalChargesPaise > 0 && (
                      <div className="flex justify-between text-slate-600">
                        <span>Additional Charges</span>
                        <span className="font-mono tabular-nums">
                          {formatINR(invoice.additionalChargesPaise)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-800 pt-1 border-t border-slate-200">
                      <span>Taxable Amount</span>
                      <span className="font-mono tabular-nums">
                        {formatINR(invoice.taxableAmountPaise)}
                      </span>
                    </div>
                    {invoice.gstRateBps > 0 && (
                      <>
                        <div className="flex justify-between text-slate-600">
                          <span>
                            CGST ({formatBps(invoice.cgstBps)}
                            {invoice.gstPricingMode === 'inclusive' ? ' Incl.' : ''})
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatINR(invoice.cgstPaise)}
                          </span>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>
                            SGST ({formatBps(invoice.sgstBps)}
                            {invoice.gstPricingMode === 'inclusive' ? ' Incl.' : ''})
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatINR(invoice.sgstPaise)}
                          </span>
                        </div>
                      </>
                    )}
                    <div className="flex justify-between pt-2.5 border-t-2 border-slate-900 text-base font-bold text-slate-900">
                      <span>Grand Total</span>
                      <span className="font-mono tabular-nums">
                        {formatINR(invoice.grandTotalPaise)}
                      </span>
                    </div>
                  </div>
                </div>

                {snap.invoiceFooterMessage && (
                  <div className="mt-10 pt-5 border-t border-slate-200 text-center text-xs text-slate-500">
                    {snap.invoiceFooterMessage}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
