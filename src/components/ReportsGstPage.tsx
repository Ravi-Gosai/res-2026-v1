import {
  BarChart3,
  Calendar,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Receipt,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TrendingUp,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatBps, formatINR } from '../../shared/money.ts';
import type {
  InventoryOverview,
  Invoice,
  OrderType,
  PaymentMethod,
  ReportsAndGstPayload,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';
import {
  ALL_REPORT_CSV_SECTION_IDS,
  buildFullOrCustomReportCsv,
  buildSingleTabCsv,
  REPORT_CSV_SECTIONS,
  resolveInvoiceOrderType,
  triggerCsvDownload,
  type ReportCsvSectionId,
} from '../utils/reportCsv.ts';
import { VegMarker } from './DishVisual.tsx';

interface ReportsGstPageProps {
  restaurantName?: string;
  onViewInvoice: (invoice: Invoice) => void;
  onSuccess?: (msg: string) => void;
  onError: (msg: string) => void;
}

type ReportTab = 'daily' | 'gst' | 'pl' | 'items' | 'payments';
type DatePreset = 'all' | 'today' | 'yesterday' | 'last7' | 'month' | 'custom';

function toLocalDateStr(date: Date): string {
  return date.toLocaleDateString('en-CA');
}

function getPresetRange(preset: Exclude<DatePreset, 'custom'>): { from: string; to: string } {
  const now = new Date();
  const today = toLocalDateStr(now);
  if (preset === 'all') return { from: '', to: '' };
  if (preset === 'today') return { from: today, to: today };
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

function formatChannel(inv: Invoice): string {
  if (inv.tableLabel) return `Dine-In · ${inv.tableLabel}`;
  if (inv.orderType === 'delivery') return 'Delivery';
  if (inv.orderType === 'takeaway') return 'Takeaway';
  return 'Direct';
}

function buildPeriodSlug(fromDate: string, toDate: string): string {
  if (fromDate && toDate) {
    return fromDate === toDate ? fromDate : `${fromDate}_to_${toDate}`;
  }
  if (fromDate) return `from_${fromDate}`;
  if (toDate) return `until_${toDate}`;
  return 'all-dates';
}

function buildPeriodHumanLabel(fromDate: string, toDate: string): string {
  if (fromDate && toDate) {
    return fromDate === toDate
      ? formatDateLabel(fromDate)
      : `${formatDateLabel(fromDate)} to ${formatDateLabel(toDate)}`;
  }
  if (fromDate) return `From ${formatDateLabel(fromDate)}`;
  if (toDate) return `Up to ${formatDateLabel(toDate)}`;
  return 'All Dates';
}

export function ReportsGstPage({
  restaurantName,
  onViewInvoice,
  onSuccess,
  onError,
}: ReportsGstPageProps) {
  const [activeTab, setActiveTab] = useState<ReportTab>('daily');
  const [preset, setPreset] = useState<DatePreset>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<ReportsAndGstPayload | null>(null);
  const [inventoryCache, setInventoryCache] = useState<InventoryOverview | null>(null);
  const [downloadingFullCsv, setDownloadingFullCsv] = useState(false);

  // Custom Report CSV Builder Modal State
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customPreset, setCustomPreset] = useState<DatePreset>('all');
  const [customFromDate, setCustomFromDate] = useState('');
  const [customToDate, setCustomToDate] = useState('');
  const [customReportData, setCustomReportData] = useState<ReportsAndGstPayload | null>(null);
  const [loadingCustomData, setLoadingCustomData] = useState(false);
  const [selectedSections, setSelectedSections] = useState<ReportCsvSectionId[]>([
    'executive_summary',
    'daily_sales',
    'gst_slabs',
    'profit_loss',
    'item_sales',
    'payment_modes',
  ]);
  const [customPaymentFilter, setCustomPaymentFilter] = useState<'all' | PaymentMethod>('all');
  const [customChannelFilter, setCustomChannelFilter] = useState<'all' | OrderType>('all');
  const [includeCogsMargins, setIncludeCogsMargins] = useState(true);
  const [includeCustomerDetails, setIncludeCustomerDetails] = useState(true);

  const [itemSearch, setItemSearch] = useState('');
  const [itemSort, setItemSort] = useState<'revenue' | 'qty' | 'profit'>('revenue');

  const fetchReports = useCallback(async () => {
    setLoading(true);
    try {
      const effectiveFrom = fromDate && toDate && fromDate > toDate ? toDate : fromDate;
      const effectiveTo = fromDate && toDate && fromDate > toDate ? fromDate : toDate;
      const res = await api.reports.gstAndPl({
        fromDate: effectiveFrom || undefined,
        toDate: effectiveTo || undefined,
      });
      setData(res);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to load Reports & GST analytics.');
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, onError]);

  const ensureInventoryOverview = useCallback(async (): Promise<InventoryOverview | null> => {
    if (inventoryCache) return inventoryCache;
    try {
      const inv = await api.inventory.overview();
      setInventoryCache(inv);
      return inv;
    } catch {
      return null;
    }
  }, [inventoryCache]);

  useEffect(() => {
    void fetchReports();
  }, [fetchReports]);

  function applyPreset(nextPreset: Exclude<DatePreset, 'custom'>) {
    const range = getPresetRange(nextPreset);
    setPreset(nextPreset);
    setFromDate(range.from);
    setToDate(range.to);
  }

  const dailyChronological = useMemo(() => {
    if (!data) return [];
    return [...data.dailyBreakdown].sort((a, b) => a.date.localeCompare(b.date));
  }, [data]);

  const maxDailyGrand = useMemo(() => {
    return Math.max(1, ...dailyChronological.map((d) => d.totalGrandPaise));
  }, [dailyChronological]);

  const filteredItemSales = useMemo(() => {
    if (!data) return [];
    const q = itemSearch.trim().toLowerCase();
    return [...data.itemWiseSales]
      .filter((row) => !q || row.itemName.toLowerCase().includes(q) || row.categoryName.toLowerCase().includes(q))
      .sort((a, b) => {
        if (itemSort === 'qty') return b.quantitySold - a.quantitySold;
        if (itemSort === 'profit') return b.grossProfitPaise - a.grossProfitPaise;
        return b.grossRevenuePaise - a.grossRevenuePaise;
      });
  }, [data, itemSearch, itemSort]);

  useEffect(() => {
    if (!customModalOpen) return;
    let active = true;
    const effectiveFrom =
      customFromDate && customToDate && customFromDate > customToDate
        ? customToDate
        : customFromDate;
    const effectiveTo =
      customFromDate && customToDate && customFromDate > customToDate
        ? customFromDate
        : customToDate;

    const matchesCurrentPageRange =
      effectiveFrom === (fromDate && toDate && fromDate > toDate ? toDate : fromDate) &&
      effectiveTo === (fromDate && toDate && fromDate > toDate ? fromDate : toDate);

    if (matchesCurrentPageRange && data) {
      setCustomReportData(data);
      return;
    }

    setLoadingCustomData(true);
    void api.reports
      .gstAndPl({
        fromDate: effectiveFrom || undefined,
        toDate: effectiveTo || undefined,
      })
      .then((res) => {
        if (active) setCustomReportData(res);
      })
      .catch((err) => {
        if (active) {
          onError(
            err instanceof ApiError ? err.message : 'Failed to load custom report date range.'
          );
        }
      })
      .finally(() => {
        if (active) setLoadingCustomData(false);
      });

    return () => {
      active = false;
    };
  }, [customModalOpen, customFromDate, customToDate, fromDate, toDate, data, onError]);

  const customPreviewCounts = useMemo(() => {
    if (!customReportData) return { invoicesCount: 0, materialsCount: 0 };
    const matchedInvoices = customReportData.invoices.filter((inv) => {
      if (customPaymentFilter !== 'all' && inv.payment.paymentMethod !== customPaymentFilter) {
        return false;
      }
      if (customChannelFilter !== 'all' && resolveInvoiceOrderType(inv) !== customChannelFilter) {
        return false;
      }
      return true;
    });
    return {
      invoicesCount: matchedInvoices.length,
      materialsCount: inventoryCache?.materials.length ?? 0,
    };
  }, [customReportData, customPaymentFilter, customChannelFilter, inventoryCache]);

  function handleExportCsv() {
    if (!data) return;
    const lines = buildSingleTabCsv(activeTab, data, filteredItemSales);
    const slug = buildPeriodSlug(fromDate, toDate);
    triggerCsvDownload(`sunpro-${activeTab}-report-${slug}.csv`, lines);
    onSuccess?.(`Exported ${activeTab.toUpperCase()} CSV report.`);
  }

  async function handleDownloadFullReportCsv() {
    if (!data) return;
    setDownloadingFullCsv(true);
    try {
      const invOverview = await ensureInventoryOverview();
      const effectiveFrom = fromDate && toDate && fromDate > toDate ? toDate : fromDate;
      const effectiveTo = fromDate && toDate && fromDate > toDate ? fromDate : toDate;
      const lines = buildFullOrCustomReportCsv({
        report: data,
        inventory: invOverview,
        sections: ALL_REPORT_CSV_SECTION_IDS,
        periodLabel: buildPeriodHumanLabel(effectiveFrom, effectiveTo),
        fromDate: effectiveFrom || undefined,
        toDate: effectiveTo || undefined,
        restaurantName,
        paymentFilter: 'all',
        channelFilter: 'all',
        includeCogsMargins: true,
        includeCustomerDetails: true,
      });
      const slug = buildPeriodSlug(effectiveFrom, effectiveTo);
      triggerCsvDownload(`sunpro-full-report-${slug}.csv`, lines);
      onSuccess?.('Full restaurant CSV report downloaded.');
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to generate full CSV report.');
    } finally {
      setDownloadingFullCsv(false);
    }
  }

  function openCustomReportModal() {
    setCustomPreset(preset);
    setCustomFromDate(fromDate);
    setCustomToDate(toDate);
    setCustomReportData(data);
    setCustomModalOpen(true);
    void ensureInventoryOverview();
  }

  function applyCustomPreset(nextPreset: Exclude<DatePreset, 'custom'>) {
    const range = getPresetRange(nextPreset);
    setCustomPreset(nextPreset);
    setCustomFromDate(range.from);
    setCustomToDate(range.to);
  }

  function toggleCustomSection(id: ReportCsvSectionId) {
    setSelectedSections((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function handleDownloadCustomCsv() {
    if (!customReportData || selectedSections.length === 0) return;
    const needsInventory = selectedSections.some(
      (id) => id === 'inventory_stock' || id === 'purchases' || id === 'stock_ledger'
    );
    const invOverview = needsInventory ? await ensureInventoryOverview() : inventoryCache;
    const effectiveFrom =
      customFromDate && customToDate && customFromDate > customToDate
        ? customToDate
        : customFromDate;
    const effectiveTo =
      customFromDate && customToDate && customFromDate > customToDate
        ? customFromDate
        : customToDate;

    const lines = buildFullOrCustomReportCsv({
      report: customReportData,
      inventory: invOverview,
      sections: selectedSections,
      periodLabel: buildPeriodHumanLabel(effectiveFrom, effectiveTo),
      fromDate: effectiveFrom || undefined,
      toDate: effectiveTo || undefined,
      restaurantName,
      paymentFilter: customPaymentFilter,
      channelFilter: customChannelFilter,
      includeCogsMargins,
      includeCustomerDetails,
    });
    const slug = buildPeriodSlug(effectiveFrom, effectiveTo);
    triggerCsvDownload(`sunpro-custom-report-${slug}.csv`, lines);
    setCustomModalOpen(false);
    onSuccess?.(`Custom CSV report downloaded (${selectedSections.length} sections).`);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 [text-wrap:balance]">
            Reports, GST &amp; Profit / Loss
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Daily sales, CGST/SGST tax slabs, recipe-backed P&amp;L statement, item performance, and
            cash/payment reconciliation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={loading || !data}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            Export Tab CSV
          </button>

          <button
            type="button"
            onClick={openCustomReportModal}
            disabled={loading || !data}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-4 h-4 text-blue-600" />
            Custom Report CSV
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadFullReportCsv()}
            disabled={loading || !data || downloadingFullCsv}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            {downloadingFullCsv ? 'Preparing CSV...' : 'Download Full Report CSV'}
          </button>
        </div>
      </div>

      {/* Period Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All Dates' },
              { id: 'today', label: 'Today' },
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

        <div className="flex flex-wrap items-center gap-2">
          <Calendar className="w-3.5 h-3.5 text-slate-400 hidden sm:inline" />
          <input
            type="date"
            value={fromDate}
            onChange={(e) => {
              setPreset('custom');
              setFromDate(e.target.value);
            }}
            aria-label="From date"
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => {
              setPreset('custom');
              setToDate(e.target.value);
            }}
            aria-label="To date"
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
          />
          <button
            type="button"
            onClick={() => void fetchReports()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Report Tabs */}
      <div className="inline-flex flex-wrap items-center p-1 bg-slate-200/70 rounded-lg gap-1">
        {(
          [
            { id: 'daily', label: 'Daily Sales', icon: BarChart3 },
            { id: 'gst', label: 'GST Reports', icon: FileText },
            { id: 'pl', label: 'Profit & Loss', icon: TrendingUp },
            { id: 'items', label: 'Item-Wise Sales', icon: Utensils },
            { id: 'payments', label: 'Cash & Payment Reports', icon: Wallet },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === id
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {loading || !data ? (
        <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="p-5 h-28 space-y-3">
              <div className="h-3.5 w-24 bg-slate-100 rounded" />
              <div className="h-7 w-28 bg-slate-100 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <>
          {/* TAB 1: DAILY SALES REPORTS */}
          {activeTab === 'daily' && (
            <div className="space-y-5">
              <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Total Bills / Orders</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {data.summary.totalOrders}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                    {data.summary.totalItemsQty} items sold
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Net Taxable Revenue</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatINR(data.summary.totalTaxablePaise)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                    Discounts: -{formatINR(data.summary.totalDiscountPaise)}
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Total GST Collected</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatINR(data.summary.totalGstPaise)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                    CGST {formatINR(data.summary.totalCgstPaise)} · SGST{' '}
                    {formatINR(data.summary.totalSgstPaise)}
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Grand Total Sales</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                    {formatINR(data.summary.totalGrandPaise)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                    Avg Ticket:{' '}
                    {formatINR(
                      data.summary.totalOrders > 0
                        ? Math.round(data.summary.totalGrandPaise / data.summary.totalOrders)
                        : 0
                    )}
                  </div>
                </div>
              </div>

              {/* Daily Trend Bar Chart */}
              {dailyChronological.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-base font-semibold text-slate-900">
                        Daily Sales Trend
                      </h2>
                      <p className="text-xs text-slate-500">
                        Day-by-day gross billing across the selected date range
                      </p>
                    </div>
                  </div>
                  <div className="h-48 flex items-end gap-2 sm:gap-3 pt-4 overflow-x-auto pos-scroll">
                    {dailyChronological.map((day) => {
                      const pct = Math.max(8, Math.round((day.totalGrandPaise / maxDailyGrand) * 100));
                      return (
                        <div
                          key={day.date}
                          className="flex-1 min-w-[54px] flex flex-col items-center gap-1.5 h-full justify-end"
                        >
                          <div className="font-mono text-[10px] font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                            {formatINR(day.totalGrandPaise, false)}
                          </div>
                          <div
                            className="w-full max-w-[44px] bg-blue-600 rounded-t transition-all"
                            style={{ height: `${pct}%` }}
                            title={`${formatDateLabel(day.date)}: ${formatINR(day.totalGrandPaise)} (${day.totalOrders} bills)`}
                          />
                          <div className="font-mono text-[10px] text-slate-500 whitespace-nowrap">
                            {day.date.slice(5)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Daily Breakdown Table */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Date-Wise Sales Register
                  </h2>
                </div>
                {data.dailyBreakdown.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-500">
                    No sales recorded for the selected period.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                          <th className="py-3 px-5">Date</th>
                          <th className="py-3 px-4 text-right">Orders</th>
                          <th className="py-3 px-4">Channels (DI / TA / DL)</th>
                          <th className="py-3 px-4 text-right">Items Qty</th>
                          <th className="py-3 px-4 text-right">Taxable</th>
                          <th className="py-3 px-4 text-right">GST</th>
                          <th className="py-3 px-5 text-right">Grand Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.dailyBreakdown.map((day) => (
                          <tr key={day.date} className="hover:bg-slate-50/70">
                            <td className="py-3 px-5 font-medium text-slate-900 whitespace-nowrap">
                              {formatDateLabel(day.date)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                              {day.totalOrders}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                              {day.dineInOrdersCount ?? day.tableOrdersCount} /{' '}
                              {day.takeawayOrdersCount ?? day.directOrdersCount} /{' '}
                              {day.deliveryOrdersCount ?? 0}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                              {day.totalItemsQty}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                              {formatINR(day.totalTaxablePaise)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                              {formatINR(day.totalGstPaise)}
                            </td>
                            <td className="py-3 px-5 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                              {formatINR(day.totalGrandPaise)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: GST REPORTS */}
          {activeTab === 'gst' && (
            <div className="space-y-5">
              <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Taxable Value</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatINR(data.summary.totalTaxablePaise)}
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">CGST Collected</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatINR(data.summary.totalCgstPaise)}
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">SGST Collected</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatINR(data.summary.totalSgstPaise)}
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Total GST Liability</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-blue-700 tabular-nums">
                    {formatINR(data.summary.totalGstPaise)}
                  </div>
                </div>
              </div>

              {/* Rate Slab Summary */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    GST Tax Slab Summary (GSTR-1 Ready)
                  </h2>
                </div>
                {data.gstSlabs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No invoices in selected date range.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                          <th className="py-3 px-5">GST Rate Slab</th>
                          <th className="py-3 px-4 text-right">Invoices</th>
                          <th className="py-3 px-4 text-right">Taxable Value</th>
                          <th className="py-3 px-4 text-right">CGST</th>
                          <th className="py-3 px-4 text-right">SGST</th>
                          <th className="py-3 px-4 text-right">Total GST</th>
                          <th className="py-3 px-5 text-right">Invoice Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.gstSlabs.map((slab) => (
                          <tr key={slab.gstRateBps} className="hover:bg-slate-50/70">
                            <td className="py-3 px-5 font-mono text-xs font-bold text-slate-900">
                              {slab.gstRateBps === 0 ? '0% (Exempt / Off)' : `${formatBps(slab.gstRateBps)} GST`}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                              {slab.invoiceCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                              {formatINR(slab.taxableAmountPaise)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                              {formatINR(slab.cgstPaise)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                              {formatINR(slab.sgstPaise)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                              {formatINR(slab.totalTaxPaise)}
                            </td>
                            <td className="py-3 px-5 text-right font-mono text-xs font-bold text-slate-900 tabular-nums">
                              {formatINR(slab.grandTotalPaise)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Invoice-wise GST Register */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Invoice-Wise GST Register ({data.invoices.length})
                  </h2>
                </div>
                {data.invoices.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No invoices to display.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                          <th className="py-3 px-5">Invoice #</th>
                          <th className="py-3 px-4">Date</th>
                          <th className="py-3 px-4">Channel &amp; Guest</th>
                          <th className="py-3 px-4 text-right">Taxable</th>
                          <th className="py-3 px-4 text-right">Rate</th>
                          <th className="py-3 px-4 text-right">CGST</th>
                          <th className="py-3 px-4 text-right">SGST</th>
                          <th className="py-3 px-4 text-right">Total</th>
                          <th className="py-3 px-5 text-right">View</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.invoices.map((inv) => (
                          <tr key={inv.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                              {inv.invoiceNumber}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                              {new Date(inv.createdAt).toLocaleDateString('en-IN', {
                                day: '2-digit',
                                month: 'short',
                                year: 'numeric',
                              })}
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                              {formatChannel(inv)} · {inv.customerName || 'Walk-in'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                              {formatINR(inv.taxableAmountPaise)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 whitespace-nowrap">
                              {formatBps(inv.gstRateBps)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                              {formatINR(inv.cgstPaise)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                              {formatINR(inv.sgstPaise)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                              {formatINR(inv.grandTotalPaise)}
                            </td>
                            <td className="py-3 px-5 text-right">
                              <button
                                type="button"
                                onClick={() => onViewInvoice(inv)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                              >
                                <Eye className="w-3 h-3" />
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
          )}

          {/* TAB 3: PROFIT & LOSS */}
          {activeTab === 'pl' && (
            <div className="space-y-5">
              <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Net Taxable Revenue</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatINR(data.profitLoss.netTaxableRevenuePaise)}
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Recipe Food Cost (COGS)</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatINR(data.profitLoss.recipeCogsPaise)}
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Gross Profit</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                    {formatINR(data.profitLoss.grossProfitPaise)}
                  </div>
                  <div className="mt-1 font-mono text-xs text-emerald-700 tabular-nums">
                    {data.profitLoss.grossMarginPercent}% Gross Margin
                  </div>
                </div>
                <div className="p-5">
                  <div className="text-xs font-medium text-slate-500">Net Operating Profit</div>
                  <div
                    className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                      data.profitLoss.netOperatingProfitPaise >= 0
                        ? 'text-emerald-700'
                        : 'text-red-700'
                    }`}
                  >
                    {formatINR(data.profitLoss.netOperatingProfitPaise)}
                  </div>
                  <div className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
                    {data.profitLoss.netOperatingMarginPercent}% Net Margin
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Profit &amp; Loss Statement (Operating Summary)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Derived from Net Taxable Sales (excluding GST pass-through), Dish Recipe COGS,
                    and Kitchen Wastage Ledger.
                  </p>
                </div>

                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                      <th className="py-3 px-6">Particulars</th>
                      <th className="py-3 px-6 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="py-3 px-6 text-slate-700">Gross Menu Sales</td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-900">
                        {formatINR(data.profitLoss.grossSalesPaise)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-6 text-slate-600">Less: Discounts Offered</td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-red-700">
                        - {formatINR(data.profitLoss.discountsPaise)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-6 text-slate-600">
                        Plus: Packaging / Service Additional Charges
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-900">
                        + {formatINR(data.profitLoss.additionalChargesPaise)}
                      </td>
                    </tr>
                    <tr className="bg-slate-50/80 font-semibold">
                      <td className="py-3 px-6 text-slate-900">
                        Net Taxable Revenue (Excluding GST)
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-900">
                        {formatINR(data.profitLoss.netTaxableRevenuePaise)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-6 text-slate-600">
                        Less: Recipe Food Cost (COGS from Mapped Ingredients)
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-red-700">
                        - {formatINR(data.profitLoss.recipeCogsPaise)}
                      </td>
                    </tr>
                    <tr className="bg-emerald-50/40 font-semibold">
                      <td className="py-3 px-6 text-slate-900">
                        Gross Profit ({data.profitLoss.grossMarginPercent}% Margin)
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-emerald-700">
                        {formatINR(data.profitLoss.grossProfitPaise)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-6 text-slate-600">
                        Less: Kitchen Spoilage &amp; Wastage Cost
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-red-700">
                        - {formatINR(data.profitLoss.wastageCostPaise)}
                      </td>
                    </tr>
                    <tr className="bg-slate-900 text-white font-bold">
                      <td className="py-3.5 px-6">
                        Net Operating Profit ({data.profitLoss.netOperatingMarginPercent}% Margin)
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono text-base tabular-nums">
                        {formatINR(data.profitLoss.netOperatingProfitPaise)}
                      </td>
                    </tr>
                    <tr className="bg-slate-50 text-xs text-slate-600">
                      <td className="py-2.5 px-6">
                        Memo: GST Collected for Government Remittance (Pass-through)
                      </td>
                      <td className="py-2.5 px-6 text-right font-mono tabular-nums">
                        {formatINR(data.profitLoss.gstCollectedPaise)}
                      </td>
                    </tr>
                    <tr className="bg-slate-50 text-xs text-slate-600">
                      <td className="py-2.5 px-6">
                        Memo: Raw Material Inventory Purchases in Period
                      </td>
                      <td className="py-2.5 px-6 text-right font-mono tabular-nums">
                        {formatINR(data.profitLoss.purchaseSpendPaise)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: ITEM-WISE SALES */}
          {activeTab === 'items' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder="Filter dish or category..."
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-slate-600">Sort by:</span>
                  <select
                    value={itemSort}
                    onChange={(e) => setItemSort(e.target.value as 'revenue' | 'qty' | 'profit')}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="revenue">Gross Revenue</option>
                    <option value="qty">Quantity Sold</option>
                    <option value="profit">Gross Dish Profit</option>
                  </select>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                {filteredItemSales.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-500">
                    No item sales found for this period.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                          <th className="py-3 px-5">Dish Name</th>
                          <th className="py-3 px-4">Category</th>
                          <th className="py-3 px-4 text-right">Qty Sold</th>
                          <th className="py-3 px-4 text-right">Gross Revenue</th>
                          <th className="py-3 px-4 text-right">Recipe COGS</th>
                          <th className="py-3 px-4 text-right">Gross Profit</th>
                          <th className="py-3 px-5 text-right">Margin %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredItemSales.map((row, idx) => (
                          <tr key={`${row.itemName}-${idx}`} className="hover:bg-slate-50/70">
                            <td className="py-3 px-5 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <VegMarker foodType={row.foodType} />
                                <span className="font-semibold text-slate-900">{row.itemName}</span>
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                              {row.categoryName}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                              {row.quantitySold}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                              {formatINR(row.grossRevenuePaise)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                              {formatINR(row.estimatedCogsPaise)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                              {formatINR(row.grossProfitPaise)}
                            </td>
                            <td className="py-3 px-5 text-right font-mono text-xs text-slate-700 tabular-nums">
                              {row.marginPercent}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: CASH & PAYMENT REPORTS */}
          {activeTab === 'payments' && (
            <div className="space-y-5">
              <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
                {[
                  {
                    label: 'Cash Collection',
                    count: data.summary.cashOrdersCount,
                    total: data.summary.cashTotalPaise,
                  },
                  {
                    label: 'UPI Collection',
                    count: data.summary.upiOrdersCount,
                    total: data.summary.upiTotalPaise,
                  },
                  {
                    label: 'Card Collection',
                    count: data.summary.cardOrdersCount,
                    total: data.summary.cardTotalPaise,
                  },
                ].map((mode) => {
                  const share =
                    data.summary.totalGrandPaise > 0
                      ? ((mode.total / data.summary.totalGrandPaise) * 100).toFixed(1)
                      : '0.0';
                  return (
                    <div key={mode.label} className="p-5">
                      <div className="flex items-center justify-between text-slate-500">
                        <span className="text-xs font-medium">{mode.label}</span>
                        <IndianRupee className="w-4 h-4 text-slate-400" />
                      </div>
                      <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                        {formatINR(mode.total)}
                      </div>
                      <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                        {mode.count} bill(s) · {share}% share
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Order Channel Breakdown */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-slate-500" />
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Sales by Order Channel (Dine-In, Takeaway &amp; Delivery)
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                        <th className="py-3 px-5">Order Channel</th>
                        <th className="py-3 px-4 text-right">Orders</th>
                        <th className="py-3 px-4 text-right">Items Sold</th>
                        <th className="py-3 px-4 text-right">Taxable Value</th>
                        <th className="py-3 px-4 text-right">Total GST</th>
                        <th className="py-3 px-5 text-right">Grand Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.orderTypeBreakdown.map((ch) => (
                        <tr key={ch.orderType} className="hover:bg-slate-50/70">
                          <td className="py-3 px-5 font-semibold text-slate-900">{ch.label}</td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                            {ch.ordersCount}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                            {ch.itemsQty}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                            {formatINR(ch.taxablePaise)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                            {formatINR(ch.gstPaise)}
                          </td>
                          <td className="py-3 px-5 text-right font-mono text-xs font-bold text-slate-900 tabular-nums">
                            {formatINR(ch.grandTotalPaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-50 border-t-2 border-slate-200 text-xs font-bold text-slate-900">
                        <td className="py-3 px-5">Total</td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {data.summary.totalOrders}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {data.summary.totalItemsQty}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {formatINR(data.summary.totalTaxablePaise)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {formatINR(data.summary.totalGstPaise)}
                        </td>
                        <td className="py-3 px-5 text-right font-mono text-emerald-700 tabular-nums">
                          {formatINR(data.summary.totalGrandPaise)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Custom Report Builder Modal */}
      {customModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-lg shadow-md w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Custom Report Builder (CSV)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Choose date range, report sections, channel/payment filters, and detail columns.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md hover:bg-slate-100"
                aria-label="Close custom report builder"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto pos-scroll space-y-5">
              {/* 1. Date Range */}
              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-slate-700">
                  1. Date Range
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: 'all', label: 'All Dates' },
                      { id: 'today', label: 'Today' },
                      { id: 'yesterday', label: 'Yesterday' },
                      { id: 'last7', label: 'Last 7 Days' },
                      { id: 'month', label: 'This Month' },
                    ] as const
                  ).map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => applyCustomPreset(btn.id)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                        customPreset === btn.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {btn.label}
                    </button>
                  ))}
                  <div className="flex items-center gap-2 ml-auto">
                    <input
                      type="date"
                      value={customFromDate}
                      onChange={(e) => {
                        setCustomPreset('custom');
                        setCustomFromDate(e.target.value);
                      }}
                      aria-label="Custom report from date"
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                    />
                    <span className="text-xs text-slate-400">to</span>
                    <input
                      type="date"
                      value={customToDate}
                      onChange={(e) => {
                        setCustomPreset('custom');
                        setCustomToDate(e.target.value);
                      }}
                      aria-label="Custom report to date"
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Sections to Include */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-700">
                    2. Report Sections ({selectedSections.length}/{REPORT_CSV_SECTIONS.length})
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedSections(ALL_REPORT_CSV_SECTION_IDS)}
                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSections([
                          'executive_summary',
                          'daily_sales',
                          'gst_slabs',
                          'invoice_register',
                        ])
                      }
                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                    >
                      Sales &amp; GST
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSections([
                          'profit_loss',
                          'item_sales',
                          'payment_modes',
                          'order_channels',
                        ])
                      }
                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                    >
                      P&amp;L &amp; Items
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSections(['inventory_stock', 'purchases', 'stock_ledger'])
                      }
                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                    >
                      Inventory
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedSections([])}
                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-500 bg-white border border-slate-200 rounded hover:bg-slate-50"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {REPORT_CSV_SECTIONS.map((sec) => {
                    const checked = selectedSections.includes(sec.id);
                    return (
                      <label
                        key={sec.id}
                        className={`flex items-start gap-2.5 p-3 border rounded-md cursor-pointer transition-colors ${
                          checked
                            ? 'border-slate-900 bg-slate-50'
                            : 'border-slate-200 bg-white hover:bg-slate-50/70'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCustomSection(sec.id)}
                          className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900">{sec.label}</div>
                          <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                            {sec.description}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* 3. Filters & Column Options */}
              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border border-slate-200 rounded-md overflow-hidden">
                <div className="space-y-2.5 p-3.5">
                  <div className="text-xs font-semibold text-slate-700">
                    3. Filters
                  </div>
                  <div className="space-y-2">
                    <label className="block">
                      <span className="text-xs font-medium text-slate-700">Payment Method</span>
                      <select
                        value={customPaymentFilter}
                        onChange={(e) =>
                          setCustomPaymentFilter(e.target.value as 'all' | PaymentMethod)
                        }
                        className="mt-1 w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="all">All Payment Modes</option>
                        <option value="cash">Cash Only</option>
                        <option value="upi">UPI Only</option>
                        <option value="card">Card Only</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium text-slate-700">Order Channel</span>
                      <select
                        value={customChannelFilter}
                        onChange={(e) =>
                          setCustomChannelFilter(e.target.value as 'all' | OrderType)
                        }
                        className="mt-1 w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="all">All Order Channels</option>
                        <option value="dine_in">Dine-In Tables Only</option>
                        <option value="takeaway">Takeaway Only</option>
                        <option value="delivery">Delivery Only</option>
                      </select>
                    </label>
                  </div>
                </div>

                <div className="space-y-2.5 p-3.5">
                  <div className="text-xs font-semibold text-slate-700">
                    4. Detail Columns
                  </div>
                  <div className="space-y-2.5 pt-1">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeCogsMargins}
                        onChange={(e) => setIncludeCogsMargins(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Include Recipe COGS &amp; Profit Margin %
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Adds food cost and gross profit columns in P&amp;L, invoices, and items.
                        </div>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeCustomerDetails}
                        onChange={(e) => setIncludeCustomerDetails(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Include Customer Mobile &amp; Delivery Address
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Includes guest phone number and delivery address in Invoice GST Register.
                        </div>
                      </div>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600 font-mono tabular-nums">
                {loadingCustomData
                  ? 'Loading period metrics...'
                  : `${selectedSections.length} section(s) · ${customPreviewCounts.invoicesCount} matching invoice(s) · ${customPreviewCounts.materialsCount} material(s)`}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCustomModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadCustomCsv()}
                  disabled={loadingCustomData || !customReportData || selectedSections.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Custom CSV
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
