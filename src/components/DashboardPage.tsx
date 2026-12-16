import {
  ArrowRight,
  BarChart3,
  Calendar,
  Download,
  Eye,
  FileSpreadsheet,
  FolderTree,
  IndianRupee,
  Percent,
  Plus,
  Receipt,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  UtensilsCrossed,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatINR } from '../../shared/money.ts';
import type { DashboardSummary, Invoice, InvoiceReportSummary } from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';
import { VegMarker } from './DishVisual.tsx';

interface DashboardPageProps {
  onNavigatePos: () => void;
  onNavigateHistory: () => void;
  onViewInvoice: (invoice: Invoice) => void;
  onError: (msg: string) => void;
}

type DatePreset = 'today' | 'yesterday' | 'last7' | 'month' | 'all' | 'custom';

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

function formatShortDay(dateKey: string): string {
  if (!dateKey) return '—';
  const parsed = new Date(`${dateKey}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateKey;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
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

const EMPTY_REPORT_SUMMARY: InvoiceReportSummary = {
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

const PRESET_OPTIONS: Array<{ id: Exclude<DatePreset, 'custom'>; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last7', label: 'Last 7 Days' },
  { id: 'month', label: 'This Month' },
  { id: 'all', label: 'All Dates' },
];

export function DashboardPage({
  onNavigatePos,
  onNavigateHistory,
  onViewInvoice,
  onError,
}: DashboardPageProps) {
  const initialRange = useMemo(() => getPresetRange('last7'), []);
  const [preset, setPreset] = useState<DatePreset>('last7');
  const [fromDate, setFromDate] = useState<string>(initialRange.from);
  const [toDate, setToDate] = useState<string>(initialRange.to);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [graphMetric, setGraphMetric] = useState<'sales' | 'orders'>('sales');
  const [hoveredDayKey, setHoveredDayKey] = useState<string | null>(null);

  const fetchDashboard = useCallback(
    async (isBackgroundRefresh = false) => {
      if (isBackgroundRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const effectiveFrom = fromDate && toDate && fromDate > toDate ? toDate : fromDate;
        const effectiveTo = fromDate && toDate && fromDate > toDate ? fromDate : toDate;
        const data = await api.dashboard.get({
          fromDate: effectiveFrom || undefined,
          toDate: effectiveTo || undefined,
        });
        setSummary(data);
      } catch (err) {
        onError(err instanceof ApiError ? err.message : 'Failed to load dashboard.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [fromDate, toDate, onError]
  );

  useEffect(() => {
    void fetchDashboard(summary !== null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchDashboard]);

  function applyPreset(nextPreset: Exclude<DatePreset, 'custom'>) {
    const range = getPresetRange(nextPreset);
    setPreset(nextPreset);
    setFromDate(range.from);
    setToDate(range.to);
  }

  const reportSummary = summary?.periodReport.summary ?? EMPTY_REPORT_SUMMARY;
  const dailyBreakdown = summary?.periodReport.dailyBreakdown ?? [];
  const topSellingItems = summary?.topSellingItems ?? [];

  const avgOrderPaise =
    reportSummary.totalOrders > 0
      ? Math.round(reportSummary.totalGrandPaise / reportSummary.totalOrders)
      : 0;

  const maxDaySalesPaise = useMemo(() => {
    return dailyBreakdown.reduce((max, row) => Math.max(max, row.totalGrandPaise), 0);
  }, [dailyBreakdown]);

  const maxDayOrders = useMemo(() => {
    return dailyBreakdown.reduce((max, row) => Math.max(max, row.totalOrders), 0);
  }, [dailyBreakdown]);

  const chronologicalDays = useMemo(() => {
    return [...dailyBreakdown].sort((a, b) => a.date.localeCompare(b.date)).slice(-14);
  }, [dailyBreakdown]);

  const activeGraphDay = useMemo(() => {
    if (chronologicalDays.length === 0) return null;
    if (hoveredDayKey) {
      const match = chronologicalDays.find((d) => d.date === hoveredDayKey);
      if (match) return match;
    }
    return chronologicalDays[chronologicalDays.length - 1];
  }, [chronologicalDays, hoveredDayKey]);

  const periodDescription = useMemo(() => {
    if (preset === 'all' || (!fromDate && !toDate)) {
      return 'All recorded sales across all dates';
    }
    const effectiveFrom = fromDate && toDate && fromDate > toDate ? toDate : fromDate;
    const effectiveTo = fromDate && toDate && fromDate > toDate ? fromDate : toDate;
    if (effectiveFrom && effectiveTo && effectiveFrom === effectiveTo) {
      return `Sales for ${formatDateLabel(effectiveFrom)}`;
    }
    if (effectiveFrom && effectiveTo) {
      return `${formatDateLabel(effectiveFrom)} – ${formatDateLabel(effectiveTo)}`;
    }
    if (effectiveFrom) return `From ${formatDateLabel(effectiveFrom)}`;
    return `Up to ${formatDateLabel(effectiveTo)}`;
  }, [preset, fromDate, toDate]);

  function handleExportSalesCsv() {
    if (!summary || dailyBreakdown.length === 0) return;

    const headers = [
      'Date',
      'Orders',
      'Table Orders',
      'Direct Orders',
      'Items Qty',
      'Subtotal (INR)',
      'Discount (INR)',
      'Extra Charges (INR)',
      'Taxable (INR)',
      'CGST (INR)',
      'SGST (INR)',
      'Total GST (INR)',
      'Grand Total (INR)',
    ];

    const rows = dailyBreakdown.map((d) => [
      csvCell(d.date),
      csvCell(d.totalOrders),
      csvCell(d.tableOrdersCount),
      csvCell(d.directOrdersCount),
      csvCell(d.totalItemsQty),
      csvCell(paiseToDecimal(d.totalSubtotalPaise)),
      csvCell(paiseToDecimal(d.totalDiscountPaise)),
      csvCell(paiseToDecimal(d.totalAdditionalChargesPaise)),
      csvCell(paiseToDecimal(d.totalTaxablePaise)),
      csvCell(paiseToDecimal(d.totalCgstPaise)),
      csvCell(paiseToDecimal(d.totalSgstPaise)),
      csvCell(paiseToDecimal(d.totalGstPaise)),
      csvCell(paiseToDecimal(d.totalGrandPaise)),
    ]);

    rows.push([
      csvCell('PERIOD TOTAL'),
      csvCell(reportSummary.totalOrders),
      csvCell(reportSummary.tableOrdersCount),
      csvCell(reportSummary.directOrdersCount),
      csvCell(reportSummary.totalItemsQty),
      csvCell(paiseToDecimal(reportSummary.totalSubtotalPaise)),
      csvCell(paiseToDecimal(reportSummary.totalDiscountPaise)),
      csvCell(paiseToDecimal(reportSummary.totalAdditionalChargesPaise)),
      csvCell(paiseToDecimal(reportSummary.totalTaxablePaise)),
      csvCell(paiseToDecimal(reportSummary.totalCgstPaise)),
      csvCell(paiseToDecimal(reportSummary.totalSgstPaise)),
      csvCell(paiseToDecimal(reportSummary.totalGstPaise)),
      csvCell(paiseToDecimal(reportSummary.totalGrandPaise)),
    ]);

    const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `restaurant-sales-report-${toLocalDateStr(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 [text-wrap:balance]">
            Dashboard Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Live restaurant overview with today&apos;s billing, period sales report, and recent invoices.
          </p>
        </div>

        <button
          type="button"
          onClick={onNavigatePos}
          className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New Bill / POS
        </button>
      </div>

      {/* Unified 4-Column Live Overview KPI Strip */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
        {loading && !summary ? (
          Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="p-5 h-[112px]">
              <div className="h-3.5 w-28 bg-slate-100 rounded" />
              <div className="mt-4 h-7 w-20 bg-slate-100 rounded" />
            </div>
          ))
        ) : summary ? (
          <>
            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Today&apos;s Sales</span>
                <IndianRupee className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="mt-2.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(summary.todaysSalesPaise)}
              </div>
              <div className="mt-1 text-xs text-slate-500">Inclusive of GST today</div>
            </div>

            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Today&apos;s Bills</span>
                <Receipt className="w-4 h-4 text-blue-600" />
              </div>
              <div className="mt-2.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {summary.todaysBills}
              </div>
              <div className="mt-1 text-xs text-slate-500">Finalized invoices today</div>
            </div>

            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Total Menu Items</span>
                <UtensilsCrossed className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {summary.totalMenuItems}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {summary.activeMenuItems} active on POS
              </div>
            </div>

            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Total Categories</span>
                <FolderTree className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {summary.totalCategories}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {summary.activeCategories} active categories
              </div>
            </div>
          </>
        ) : null}
      </div>

      {/* Sales Report Section (Single-Elevation, Hairline-Divided) */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {/* Report Header & Period Filters */}
        <div className="px-5 py-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <BarChart3 className="w-5 h-5 text-blue-600 shrink-0" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Sales Report
                </h2>
                <p className="text-xs text-slate-500">{periodDescription}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void fetchDashboard(true)}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>

              <button
                type="button"
                onClick={handleExportSalesCsv}
                disabled={!summary || dailyBreakdown.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-md transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>

              <button
                type="button"
                onClick={onNavigateHistory}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Detailed History
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
              {PRESET_OPTIONS.map((opt) => {
                const active = preset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => applyPreset(opt.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <label className="inline-flex items-center gap-1.5 text-slate-600">
                <span>From</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setPreset('custom');
                    setFromDate(e.target.value);
                  }}
                  className="px-2 py-1 border border-slate-200 rounded text-xs font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-600">
                <span>To</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setPreset('custom');
                    setToDate(e.target.value);
                  }}
                  className="px-2 py-1 border border-slate-200 rounded text-xs font-mono text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Report Body */}
        {loading && !summary ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="p-5 h-24">
                <div className="h-3 w-24 bg-slate-100 rounded" />
                <div className="mt-3 h-6 w-28 bg-slate-100 rounded" />
              </div>
            ))}
          </div>
        ) : (
          <div>
            {/* Period Financial KPI Strip (Hairline Divided) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/40">
              <div className="p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Period Gross Sales</span>
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                </div>
                <div className="mt-2 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {formatINR(reportSummary.totalGrandPaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                  Avg bill: {formatINR(avgOrderPaise)}
                </div>
              </div>

              <div className="p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Orders &amp; Items Sold</span>
                  <ShoppingBag className="w-4 h-4 text-blue-600" />
                </div>
                <div className="mt-2 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {reportSummary.totalOrders} bills
                </div>
                <div className="mt-1 text-xs text-slate-500 tabular-nums">
                  <span className="font-mono">{reportSummary.totalItemsQty}</span> items ·{' '}
                  <span className="font-mono">{reportSummary.tableOrdersCount}</span> Table ·{' '}
                  <span className="font-mono">{reportSummary.directOrdersCount}</span> Direct
                </div>
              </div>

              <div className="p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Net Taxable Sales</span>
                  <IndianRupee className="w-4 h-4 text-slate-500" />
                </div>
                <div className="mt-2 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {formatINR(reportSummary.totalTaxablePaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                  Disc: -{formatINR(reportSummary.totalDiscountPaise)} · Extra: +
                  {formatINR(reportSummary.totalAdditionalChargesPaise)}
                </div>
              </div>

              <div className="p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Total GST Collected</span>
                  <Percent className="w-4 h-4 text-slate-500" />
                </div>
                <div className="mt-2 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {formatINR(reportSummary.totalGstPaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                  CGST {formatINR(reportSummary.totalCgstPaise)} + SGST{' '}
                  {formatINR(reportSummary.totalSgstPaise)}
                </div>
              </div>
            </div>

            {reportSummary.totalOrders === 0 ? (
              <div className="py-12 px-5 text-center">
                <BarChart3 className="w-9 h-9 text-slate-300 mx-auto" />
                <h3 className="mt-2.5 font-display text-sm font-semibold text-slate-900">
                  No sales recorded in this date range
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Select &ldquo;All Dates&rdquo; or create a bill in POS to view sales analytics.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                {/* Left 8 cols: Interactive Sales Graph + Date-Wise Breakdown */}
                <div className="lg:col-span-8 p-5">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                      <div>
                        <h3 className="font-display text-sm font-semibold text-slate-900">
                          Sales Graph
                        </h3>
                        <p className="text-xs text-slate-500">
                          {graphMetric === 'sales'
                            ? 'Daily gross sales (Taxable + GST) across selected dates'
                            : 'Daily finalized bill volume across selected dates'}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => setGraphMetric('sales')}
                            className={`px-2.5 py-1 rounded font-semibold transition-colors ${
                              graphMetric === 'sales'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Sales (₹)
                          </button>
                          <button
                            type="button"
                            onClick={() => setGraphMetric('orders')}
                            className={`px-2.5 py-1 rounded font-semibold transition-colors ${
                              graphMetric === 'orders'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Bills
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Selected / Hovered Day Readout Bar */}
                    {activeGraphDay && (
                      <div className="mb-4 px-3.5 py-2 rounded-md bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {formatDateLabel(activeGraphDay.date)}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="font-mono text-slate-600">
                            {activeGraphDay.totalOrders}{' '}
                            {activeGraphDay.totalOrders === 1 ? 'bill' : 'bills'} (
                            {activeGraphDay.totalItemsQty} items)
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                          <span className="text-slate-600">
                            Taxable: {formatINR(activeGraphDay.totalTaxablePaise)}
                          </span>
                          <span className="text-emerald-700">
                            GST: {formatINR(activeGraphDay.totalGstPaise)}
                          </span>
                          <span className="font-semibold text-slate-900">
                            Total: {formatINR(activeGraphDay.totalGrandPaise)}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Vertical Column Bar Chart */}
                    <div className="relative pt-4 pb-1">
                      {/* Y-axis scale header + legend */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 mb-3">
                        <span className="font-mono">
                          Peak:{' '}
                          {graphMetric === 'sales'
                            ? formatINR(maxDaySalesPaise)
                            : `${maxDayOrders} ${maxDayOrders === 1 ? 'bill' : 'bills'}`}
                        </span>
                        {graphMetric === 'sales' ? (
                          <div className="flex items-center gap-3">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 inline-block" />
                              Net Taxable
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
                              GST
                            </span>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-xs bg-slate-800 inline-block" />
                            Bills Count
                          </span>
                        )}
                      </div>

                      <div className="relative h-56 border-b border-l border-slate-200 pl-3 pr-2 pt-5 flex items-end gap-2 sm:gap-3 overflow-x-auto">
                        {/* Subtle Horizontal Gridlines */}
                        <div className="pointer-events-none absolute inset-x-0 top-5 bottom-0 flex flex-col justify-between">
                          <div className="border-t border-dashed border-slate-200/80 w-full" />
                          <div className="border-t border-dashed border-slate-200/80 w-full" />
                          <div className="border-t border-dashed border-slate-200/80 w-full" />
                        </div>

                        {chronologicalDays.map((day) => {
                          const totalPct =
                            graphMetric === 'sales'
                              ? maxDaySalesPaise > 0
                                ? Math.max(8, Math.round((day.totalGrandPaise / maxDaySalesPaise) * 86))
                                : 0
                              : maxDayOrders > 0
                                ? Math.max(8, Math.round((day.totalOrders / maxDayOrders) * 86))
                                : 0;

                          const gstShareOfBar =
                            day.totalGrandPaise > 0
                              ? Math.min(100, Math.round((day.totalGstPaise / day.totalGrandPaise) * 100))
                              : 0;
                          const isSelected = activeGraphDay?.date === day.date;

                          return (
                            <button
                              key={day.date}
                              type="button"
                              onMouseEnter={() => setHoveredDayKey(day.date)}
                              onFocus={() => setHoveredDayKey(day.date)}
                              onClick={() => setHoveredDayKey(day.date)}
                              className="relative z-10 flex-1 min-w-[48px] max-w-[84px] h-full flex flex-col justify-end items-center group focus:outline-none"
                            >
                              <span className="mb-1 text-[10px] font-mono font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                                {graphMetric === 'sales'
                                  ? formatINR(day.totalGrandPaise).replace('.00', '')
                                  : day.totalOrders}
                              </span>

                              <div
                                className={`w-full max-w-[44px] rounded-t-sm overflow-hidden flex flex-col justify-end transition-all duration-300 ${
                                  isSelected
                                    ? 'ring-2 ring-blue-500 ring-offset-1'
                                    : 'opacity-90 group-hover:opacity-100'
                                }`}
                                style={{ height: `${totalPct}%` }}
                              >
                                {graphMetric === 'sales' ? (
                                  <>
                                    {gstShareOfBar > 0 && (
                                      <div
                                        className="w-full bg-emerald-500"
                                        style={{ height: `${gstShareOfBar}%` }}
                                      />
                                    )}
                                    <div className="w-full bg-blue-600 flex-1" />
                                  </>
                                ) : (
                                  <div className="w-full h-full bg-slate-800" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* X-axis date labels aligned under bars */}
                      <div className="pl-3 pr-2 pt-2 flex items-center gap-2 sm:gap-3 overflow-x-auto">
                        {chronologicalDays.map((day) => {
                          const isSelected = activeGraphDay?.date === day.date;
                          return (
                            <button
                              key={day.date}
                              type="button"
                              onClick={() => setHoveredDayKey(day.date)}
                              className={`flex-1 min-w-[46px] max-w-[84px] text-center font-mono text-[11px] whitespace-nowrap transition-colors ${
                                isSelected ? 'font-bold text-blue-700' : 'text-slate-500'
                              }`}
                            >
                              {formatShortDay(day.date)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Compact Date-wise Table */}
                    <div className="mt-4 pt-4 border-t border-slate-100 overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="text-left text-slate-500 border-b border-slate-200">
                            <th className="py-2 pr-3 font-semibold">Date</th>
                            <th className="py-2 px-2 text-right font-semibold">Bills</th>
                            <th className="py-2 px-2 text-right font-semibold">Taxable</th>
                            <th className="py-2 px-2 text-right font-semibold">GST</th>
                            <th className="py-2 pl-2 text-right font-semibold">Grand Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {dailyBreakdown.slice(0, 10).map((row) => (
                            <tr
                              key={row.date}
                              onMouseEnter={() => setHoveredDayKey(row.date)}
                              className="hover:bg-slate-50 cursor-pointer"
                            >
                              <td className="py-2 pr-3 font-mono font-medium text-slate-800 whitespace-nowrap">
                                {formatDateLabel(row.date)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-600 tabular-nums">
                                {row.totalOrders}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                                {formatINR(row.totalTaxablePaise)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                                {formatINR(row.totalGstPaise)}
                              </td>
                              <td className="py-2 pl-2 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                                {formatINR(row.totalGrandPaise)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Right 4 cols: Top Selling Dishes */}
                <div className="lg:col-span-4 p-5">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      Top Selling Dishes
                    </h3>
                    <span className="text-xs text-slate-500">By revenue</span>
                  </div>

                  {topSellingItems.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">
                      No dish sales in this period.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {topSellingItems.map((item, idx) => (
                        <div
                          key={`${item.menuItemId || item.itemName}-${idx}`}
                          className="py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-4 font-mono text-slate-400 tabular-nums shrink-0">
                              {idx + 1}.
                            </span>
                            <VegMarker foodType={item.foodType} />
                            <span className="font-medium text-slate-800 truncate">
                              {item.itemName}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                            <span className="text-slate-500">{item.quantitySold} qty</span>
                            <span className="font-semibold text-slate-900 w-20 text-right">
                              {formatINR(item.revenuePaise)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Recent Invoices Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">Recent Invoices</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Latest finalized bills with GST breakup and payment status
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateHistory}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0"
          >
            View All Invoices
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {loading && !summary ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-10 bg-slate-100 rounded" />
            ))}
          </div>
        ) : !summary || summary.recentInvoices.length === 0 ? (
          <div className="p-12 text-center">
            <FileSpreadsheet className="w-10 h-10 text-slate-300 mx-auto" />
            <h3 className="mt-3 font-display text-sm font-semibold text-slate-900">
              No invoices generated yet
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Create your first customer bill in the POS screen to see invoices here.
            </p>
            <button
              type="button"
              onClick={onNavigatePos}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-md hover:bg-slate-800"
            >
              Open Billing / POS
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                  <th className="py-3 px-5">Invoice #</th>
                  <th className="py-3 px-4">Date &amp; Time</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4 text-right">Items</th>
                  <th className="py-3 px-4">Payment</th>
                  <th className="py-3 px-4 text-right">Grand Total</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.recentInvoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap font-mono">
                      {new Date(inv.createdAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      <span
                        className={`font-mono text-xs mr-1.5 ${
                          inv.tableLabel
                            ? 'font-semibold text-slate-900'
                            : 'font-medium text-slate-500'
                        }`}
                      >
                        {inv.tableLabel || 'Direct'} ·
                      </span>
                      <span>{inv.customerName || 'Walk-in Guest'}</span>
                      {inv.customerMobile && (
                        <span className="ml-2 text-xs text-slate-500 font-mono">
                          · {inv.customerMobile}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums">
                      {inv.items.reduce((sum, line) => sum + line.quantity, 0)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span className="font-medium text-slate-800 uppercase">
                        {inv.payment.paymentMethod}
                      </span>
                      <span className="text-slate-400 mx-1">·</span>
                      <span className="text-emerald-700 font-medium">Paid</span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatINR(inv.grandTotalPaise)}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onViewInvoice(inv)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
