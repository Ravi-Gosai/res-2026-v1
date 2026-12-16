import {
  Calendar,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Printer,
  Receipt,
  Search,
  ShoppingBag,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatINR } from '../../shared/money.ts';
import type {
  Invoice,
  InvoiceListReport,
  InvoiceReportSummary,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';
import { downloadInvoicePdf } from '../utils/invoicePdf.ts';

interface InvoiceHistoryPageProps {
  onViewInvoice: (invoice: Invoice) => void;
  onError: (msg: string) => void;
}

type DatePreset = 'all' | 'today' | 'yesterday' | 'last7' | 'month' | 'custom';

function toLocalDateStr(date: Date): string {
  return date.toLocaleDateString('en-CA');
}

function getPresetRange(preset: Exclude<DatePreset, 'custom'>): { from: string; to: string } {
  const now = new Date();
  const today = toLocalDateStr(now);
  if (preset === 'all') {
    return { from: '', to: '' };
  }
  if (preset === 'today') {
    return { from: today, to: today };
  }
  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    const yStr = toLocalDateStr(y);
    return { from: yStr, to: yStr };
  }
  if (preset === 'last7') {
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    return { from: toLocalDateStr(start), to: today };
  }
  // month
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  return { from: toLocalDateStr(monthStart), to: today };
}

function formatDateLabel(dateKey: string): string {
  if (!dateKey) return 'Unknown';
  const parsed = new Date(`${dateKey}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateKey;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function paiseToDecimal(paise: number): string {
  return (paise / 100).toFixed(2);
}

function csvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

const EMPTY_SUMMARY: InvoiceReportSummary = {
  totalOrders: 0,
  tableOrdersCount: 0,
  directOrdersCount: 0,
  totalItemsQty: 0,
  totalSubtotalPaise: 0,
  totalDiscountPaise: 0,
  totalAdditionalChargesPaise: 0,
  totalTaxablePaise: 0,
  totalCgstPaise: 0,
  totalSgstPaise: 0,
  totalGstPaise: 0,
  totalGrandPaise: 0,
  cashOrdersCount: 0,
  cashTotalPaise: 0,
  upiOrdersCount: 0,
  upiTotalPaise: 0,
  cardOrdersCount: 0,
  cardTotalPaise: 0,
};

export function InvoiceHistoryPage({ onViewInvoice, onError }: InvoiceHistoryPageProps) {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [report, setReport] = useState<InvoiceListReport>({
    summary: EMPTY_SUMMARY,
    dailyBreakdown: [],
  });
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState('');
  const [preset, setPreset] = useState<DatePreset>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('all');
  const [orderType, setOrderType] = useState('all');

  const todayKey = useMemo(() => toLocalDateStr(new Date()), []);

  const fetchInvoices = useCallback(async () => {
    setLoading(true);
    try {
      const effectiveFrom = fromDate && toDate && fromDate > toDate ? toDate : fromDate;
      const effectiveTo = fromDate && toDate && fromDate > toDate ? fromDate : toDate;
      const result = await api.invoices.listWithReport({
        q: query.trim() || undefined,
        fromDate: effectiveFrom || undefined,
        toDate: effectiveTo || undefined,
        paymentMethod,
        orderType,
      });
      setInvoices(result.invoices);
      setReport(result.report);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to load order and invoice history.');
    } finally {
      setLoading(false);
    }
  }, [query, fromDate, toDate, paymentMethod, orderType, onError]);

  useEffect(() => {
    void fetchInvoices();
  }, [fetchInvoices]);

  function applyPreset(nextPreset: Exclude<DatePreset, 'custom'>) {
    const range = getPresetRange(nextPreset);
    setPreset(nextPreset);
    setFromDate(range.from);
    setToDate(range.to);
  }

  function handleSelectSingleDay(dayKey: string) {
    setPreset(dayKey === todayKey ? 'today' : 'custom');
    setFromDate(dayKey);
    setToDate(dayKey);
  }

  function clearFilters() {
    setQuery('');
    setPreset('all');
    setFromDate('');
    setToDate('');
    setPaymentMethod('all');
    setOrderType('all');
  }

  function handleExportCsv() {
    if (invoices.length === 0) return;

    const lines: string[] = [];
    lines.push('DATE-WISE SALES & GST SUMMARY');
    lines.push(
      [
        'Date',
        'Total Orders',
        'Table Orders',
        'Direct Orders',
        'Items Qty',
        'Subtotal (INR)',
        'Discount (INR)',
        'Extra Charges (INR)',
        'Taxable Value (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'Total GST (INR)',
        'Grand Total (INR)',
        'Cash (INR)',
        'UPI (INR)',
        'Card (INR)',
      ]
        .map(csvCell)
        .join(',')
    );

    for (const day of report.dailyBreakdown) {
      lines.push(
        [
          day.date,
          day.totalOrders,
          day.tableOrdersCount,
          day.directOrdersCount,
          day.totalItemsQty,
          paiseToDecimal(day.totalSubtotalPaise),
          paiseToDecimal(day.totalDiscountPaise),
          paiseToDecimal(day.totalAdditionalChargesPaise),
          paiseToDecimal(day.totalTaxablePaise),
          paiseToDecimal(day.totalCgstPaise),
          paiseToDecimal(day.totalSgstPaise),
          paiseToDecimal(day.totalGstPaise),
          paiseToDecimal(day.totalGrandPaise),
          paiseToDecimal(day.cashTotalPaise),
          paiseToDecimal(day.upiTotalPaise),
          paiseToDecimal(day.cardTotalPaise),
        ]
          .map(csvCell)
          .join(',')
      );
    }

    const s = report.summary;
    lines.push(
      [
        'TOTAL',
        s.totalOrders,
        s.tableOrdersCount,
        s.directOrdersCount,
        s.totalItemsQty,
        paiseToDecimal(s.totalSubtotalPaise),
        paiseToDecimal(s.totalDiscountPaise),
        paiseToDecimal(s.totalAdditionalChargesPaise),
        paiseToDecimal(s.totalTaxablePaise),
        paiseToDecimal(s.totalCgstPaise),
        paiseToDecimal(s.totalSgstPaise),
        paiseToDecimal(s.totalGstPaise),
        paiseToDecimal(s.totalGrandPaise),
        paiseToDecimal(s.cashTotalPaise),
        paiseToDecimal(s.upiTotalPaise),
        paiseToDecimal(s.cardTotalPaise),
      ]
        .map(csvCell)
        .join(',')
    );

    lines.push('');
    lines.push('INVOICE DETAILS');
    lines.push(
      [
        'Invoice #',
        'Date & Time',
        'Order Type',
        'Customer Name',
        'Customer Mobile',
        'Subtotal (INR)',
        'Discount (INR)',
        'Extra Charges (INR)',
        'Taxable (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'Total GST (INR)',
        'Grand Total (INR)',
        'Payment Method',
        'Payment Status',
      ]
        .map(csvCell)
        .join(',')
    );

    for (const inv of invoices) {
      lines.push(
        [
          inv.invoiceNumber,
          new Date(inv.createdAt).toLocaleString('en-IN'),
          inv.tableLabel || 'Direct',
          inv.customerName || 'Walk-in Guest',
          inv.customerMobile || '',
          paiseToDecimal(inv.subtotalPaise),
          paiseToDecimal(inv.discountPaise),
          paiseToDecimal(inv.additionalChargesPaise),
          paiseToDecimal(inv.taxableAmountPaise),
          paiseToDecimal(inv.cgstPaise),
          paiseToDecimal(inv.sgstPaise),
          paiseToDecimal(inv.totalTaxPaise),
          paiseToDecimal(inv.grandTotalPaise),
          inv.payment.paymentMethod.toUpperCase(),
          inv.payment.paymentStatus,
        ]
          .map(csvCell)
          .join(',')
      );
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const suffix =
      fromDate && toDate
        ? fromDate === toDate
          ? fromDate
          : `${fromDate}_to_${toDate}`
        : fromDate || toDate || 'all-dates';
    link.href = url;
    link.download = `sales-gst-report-${suffix}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const hasFilters = Boolean(
    query || fromDate || toDate || paymentMethod !== 'all' || orderType !== 'all'
  );
  const isSingleDayView = Boolean(fromDate && toDate && fromDate === toDate);
  const { summary, dailyBreakdown } = report;

  const periodCaption = isSingleDayView
    ? `Full Day Report · ${formatDateLabel(fromDate)}${fromDate === todayKey ? ' (Today)' : ''}`
    : fromDate && toDate
      ? `Date Range · ${formatDateLabel(fromDate)} to ${formatDateLabel(toDate)}`
      : fromDate
        ? `From ${formatDateLabel(fromDate)}`
        : toDate
          ? `Up to ${formatDateLabel(toDate)}`
          : 'All Dates Combined';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 [text-wrap:balance]">
            Order &amp; Invoice History
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Full-day and date-wise sales report with total orders, subtotal, GST breakup, and bill
            history.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={loading || invoices.length === 0}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
        >
          <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
          Export Report CSV
        </button>
      </div>

      {/* Filters & Date Presets */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Dates' },
                { id: 'today', label: 'Today (Full Day)' },
                { id: 'yesterday', label: 'Yesterday' },
                { id: 'last7', label: 'Last 7 Days' },
                { id: 'month', label: 'This Month' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => applyPreset(btn.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  preset === btn.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>{periodCaption}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search invoice #, table, customer, or mobile..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <span className="font-medium">From</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setPreset('custom');
                  setFromDate(e.target.value);
                }}
                aria-label="From date"
                className="px-2.5 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </label>

            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <span className="font-medium">To</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setPreset('custom');
                  setToDate(e.target.value);
                }}
                aria-label="To date"
                className="px-2.5 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </label>
          </div>

          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            aria-label="Filter by payment method"
            className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="all">All Payments</option>
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
            <option value="card">Card</option>
          </select>

          <select
            value={orderType}
            onChange={(e) => setOrderType(e.target.value)}
            aria-label="Filter by order type"
            className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="all">All Orders</option>
            <option value="dine_in">Dine-In (Tables)</option>
            <option value="takeaway">Takeaway</option>
            <option value="delivery">Delivery</option>
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
            >
              <X className="w-3.5 h-3.5" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Report Summary KPI Cards */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
        {loading ? (
          Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="p-5 h-[116px]"
            >
              <div className="h-3.5 w-28 bg-slate-100 rounded" />
              <div className="mt-4 h-7 w-24 bg-slate-100 rounded" />
            </div>
          ))
        ) : (
          <>
            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Total Orders</span>
                <ShoppingBag className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {summary.totalOrders}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {summary.tableOrdersCount} Table · {summary.directOrdersCount} Direct ·{' '}
                {summary.totalItemsQty} items
              </div>
            </div>

            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Total Subtotal</span>
                <Receipt className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(summary.totalSubtotalPaise)}
              </div>
              <div className="mt-1 text-xs text-slate-500 truncate font-mono tabular-nums">
                Taxable {formatINR(summary.totalTaxablePaise)}
                {summary.totalDiscountPaise > 0
                  ? ` · Disc -${formatINR(summary.totalDiscountPaise)}`
                  : ''}
                {summary.totalAdditionalChargesPaise > 0
                  ? ` · Extra +${formatINR(summary.totalAdditionalChargesPaise)}`
                  : ''}
              </div>
            </div>

            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Total GST</span>
                <FileText className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(summary.totalGstPaise)}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                CGST {formatINR(summary.totalCgstPaise)} + SGST {formatINR(summary.totalSgstPaise)}
              </div>
            </div>

            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Grand Total Sales</span>
                <IndianRupee className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2.5 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                {formatINR(summary.totalGrandPaise)}
              </div>
              <div className="mt-1 text-xs text-slate-500 truncate font-mono tabular-nums">
                Cash {formatINR(summary.cashTotalPaise)} · UPI {formatINR(summary.upiTotalPaise)} ·
                Card {formatINR(summary.cardTotalPaise)}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Date-Wise Report Table */}
      {!loading && dailyBreakdown.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Date-Wise Sales &amp; GST Report
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {dailyBreakdown.length} day{dailyBreakdown.length === 1 ? '' : 's'} shown · Click a
                date row to inspect that full day&apos;s orders
              </p>
            </div>
            {isSingleDayView && (
              <button
                type="button"
                onClick={() => applyPreset('all')}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                Show All Dates
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-5">Date</th>
                  <th className="py-2.5 px-4 text-right">Orders</th>
                  <th className="py-2.5 px-4 text-right">Subtotal</th>
                  <th className="py-2.5 px-4 text-right">Taxable</th>
                  <th className="py-2.5 px-4 text-right">CGST</th>
                  <th className="py-2.5 px-4 text-right">SGST</th>
                  <th className="py-2.5 px-4 text-right">Total GST</th>
                  <th className="py-2.5 px-4">Payment Split</th>
                  <th className="py-2.5 px-5 text-right">Grand Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dailyBreakdown.map((day) => {
                  const isSelected = isSingleDayView && fromDate === day.date;
                  return (
                    <tr
                      key={day.date}
                      onClick={() => handleSelectSingleDay(day.date)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-3 px-5 font-medium text-slate-900 whitespace-nowrap">
                        <span>{formatDateLabel(day.date)}</span>
                        {day.date === todayKey && (
                          <span className="ml-2 text-[11px] font-semibold text-blue-700">
                            Today
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs whitespace-nowrap tabular-nums">
                        <span className="font-semibold text-slate-900">{day.totalOrders}</span>
                        <span className="text-slate-500 ml-1">
                          ({day.tableOrdersCount}T / {day.directOrdersCount}D)
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {formatINR(day.totalSubtotalPaise)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatINR(day.totalTaxablePaise)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatINR(day.totalCgstPaise)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatINR(day.totalSgstPaise)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                        {formatINR(day.totalGstPaise)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 font-mono whitespace-nowrap">
                        {[
                          day.cashOrdersCount > 0
                            ? `Cash ${formatINR(day.cashTotalPaise)}`
                            : null,
                          day.upiOrdersCount > 0 ? `UPI ${formatINR(day.upiTotalPaise)}` : null,
                          day.cardOrdersCount > 0
                            ? `Card ${formatINR(day.cardTotalPaise)}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </td>
                      <td className="py-3 px-5 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatINR(day.totalGrandPaise)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t-2 border-slate-200 text-xs font-bold text-slate-900">
                  <td className="py-3 px-5 whitespace-nowrap">
                    Total ({dailyBreakdown.length} day{dailyBreakdown.length === 1 ? '' : 's'})
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {summary.totalOrders}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatINR(summary.totalSubtotalPaise)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatINR(summary.totalTaxablePaise)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatINR(summary.totalCgstPaise)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatINR(summary.totalSgstPaise)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatINR(summary.totalGstPaise)}
                  </td>
                  <td className="py-3 px-4 font-mono font-medium text-slate-600 whitespace-nowrap">
                    Cash {formatINR(summary.cashTotalPaise)} · UPI {formatINR(summary.upiTotalPaise)}{' '}
                    · Card {formatINR(summary.cardTotalPaise)}
                  </td>
                  <td className="py-3 px-5 text-right font-mono text-emerald-700 tabular-nums whitespace-nowrap">
                    {formatINR(summary.totalGrandPaise)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Invoices Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Order &amp; Invoice Details
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {loading
                ? 'Loading invoices...'
                : `${invoices.length} invoice${invoices.length === 1 ? '' : 's'} matching current filters`}
            </p>
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-12 bg-slate-100 rounded" />
            ))}
          </div>
        ) : invoices.length === 0 ? (
          <div className="p-12 text-center">
            <FileText className="w-10 h-10 text-slate-300 mx-auto" />
            <h3 className="mt-3 font-display text-sm font-semibold text-slate-900">
              No orders or invoices found
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {hasFilters
                ? 'No invoices match your search or date filter.'
                : 'Generated customer bills will appear here.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                  <th className="py-3 px-5">Invoice #</th>
                  <th className="py-3 px-4">Date &amp; Time</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4 text-right">Subtotal</th>
                  <th className="py-3 px-4 text-right">GST</th>
                  <th className="py-3 px-4">Payment</th>
                  <th className="py-3 px-4 text-right">Grand Total</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {new Date(inv.createdAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      <div>
                        <span
                          className={`font-mono text-xs mr-1.5 ${
                            inv.tableLabel
                              ? 'font-semibold text-slate-900'
                              : 'font-medium text-slate-500'
                          }`}
                        >
                          {inv.tableLabel ||
                            (inv.orderType === 'delivery'
                              ? 'Delivery'
                              : inv.orderType === 'takeaway'
                                ? 'Takeaway'
                                : 'Direct')}{' '}
                          ·
                        </span>
                        {inv.customerName || 'Walk-in Guest'}
                      </div>
                      {inv.customerMobile && (
                        <div className="text-xs font-mono text-slate-500">{inv.customerMobile}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatINR(inv.subtotalPaise)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatINR(inv.totalTaxPaise)}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span className="font-semibold text-slate-800 uppercase">
                        {inv.payment.paymentMethod}
                      </span>
                      <span className="text-slate-400 mx-1">·</span>
                      <span className="text-emerald-700 font-medium capitalize">
                        {inv.payment.paymentStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatINR(inv.grandTotalPaise)}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onViewInvoice(inv)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => onViewInvoice(inv)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Print
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadInvoicePdf(inv, 'a4')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 border border-slate-200 rounded hover:bg-slate-200"
                        >
                          <Download className="w-3.5 h-3.5" />
                          PDF
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t-2 border-slate-200 text-xs font-bold text-slate-900">
                  <td colSpan={3} className="py-3 px-5">
                    Summary ({summary.totalOrders} order{summary.totalOrders === 1 ? '' : 's'} ·{' '}
                    {summary.totalItemsQty} items)
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatINR(summary.totalSubtotalPaise)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatINR(summary.totalGstPaise)}
                  </td>
                  <td className="py-3 px-4 text-slate-500 font-normal whitespace-nowrap">
                    CGST {formatINR(summary.totalCgstPaise)} + SGST{' '}
                    {formatINR(summary.totalSgstPaise)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-emerald-700 tabular-nums whitespace-nowrap">
                    {formatINR(summary.totalGrandPaise)}
                  </td>
                  <td className="py-3 px-5" />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
