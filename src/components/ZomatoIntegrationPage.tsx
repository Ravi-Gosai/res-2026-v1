import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Boxes,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Copy,
  Download,
  Edit2,
  ExternalLink,
  IndianRupee,
  KeyRound,
  Layers,
  Link2,
  MapPin,
  PackageCheck,
  Phone,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Sparkles,
  Store,
  Trash2,
  Truck,
  Upload,
  Utensils,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { formatINR, paiseToRupeeString, rupeesToPaise } from '../../shared/money.ts';
import type {
  AggregatorChannel,
  Invoice,
  MenuItem,
  OnlineChannelConfig,
  PayoutImportRowInput,
  PayoutImportSummary,
  RiderStatus,
  UserRole,
  ZomatoItemSyncStatus,
  ZomatoMenuMapping,
  ZomatoOrder,
  ZomatoOrderStatus,
  ZomatoOverviewPayload,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { VegMarker } from './DishVisual.tsx';

interface ZomatoIntegrationPageProps {
  userRole: UserRole;
  refreshSignal: number;
  onNavigateMenu?: () => void;
  onViewInvoice?: (invoice: Invoice) => void;
  onOrdersUpdated?: (orders: ZomatoOrder[]) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

type OnlineTab = 'orders' | 'mappings' | 'reconciliation' | 'settings';
type OrderFilter =
  | 'active'
  | 'placed'
  | 'accepted'
  | 'preparing'
  | 'ready_for_pickup'
  | 'picked_up'
  | 'rejected'
  | 'all';
type ChannelFilter = 'all' | AggregatorChannel;
type MappingFilter = 'all' | ZomatoItemSyncStatus | 'inventory_depleted';
type ReconFilter = 'all' | 'pending' | 'reconciled' | 'discrepancy';

const ALL_CHANNELS: AggregatorChannel[] = ['zomato', 'swiggy', 'ondc', 'direct'];

const CHANNEL_META: Record<
  AggregatorChannel,
  { label: string; short: string; textClass: string }
> = {
  zomato: { label: 'Zomato', short: 'Zomato', textClass: 'text-rose-700' },
  swiggy: { label: 'Swiggy', short: 'Swiggy', textClass: 'text-orange-700' },
  ondc: { label: 'ONDC / Magicpin', short: 'ONDC', textClass: 'text-indigo-700' },
  direct: { label: 'Direct Website / QR', short: 'Direct', textClass: 'text-emerald-700' },
};

const ORDER_STATUS_META: Record<ZomatoOrderStatus, { label: string; textClass: string }> = {
  placed: { label: 'New Order', textClass: 'text-amber-700' },
  accepted: { label: 'Accepted', textClass: 'text-blue-700' },
  preparing: { label: 'Preparing', textClass: 'text-indigo-700' },
  ready_for_pickup: { label: 'Ready for Pickup', textClass: 'text-emerald-700' },
  picked_up: { label: 'Picked Up', textClass: 'text-slate-600' },
  delivered: { label: 'Delivered', textClass: 'text-emerald-700' },
  rejected: { label: 'Rejected', textClass: 'text-red-700' },
  cancelled: { label: 'Cancelled', textClass: 'text-red-700' },
};

const RIDER_STATUS_META: Record<RiderStatus, { label: string; textClass: string }> = {
  searching: { label: 'Searching rider', textClass: 'text-slate-500' },
  assigned: { label: 'Rider assigned', textClass: 'text-slate-600' },
  arrived_at_outlet: { label: 'Arrived at outlet', textClass: 'text-emerald-700 font-semibold' },
  picked_up: { label: 'Picked up', textClass: 'text-slate-600' },
  delivered: { label: 'Delivered', textClass: 'text-emerald-700' },
};

const REJECT_REASONS = [
  'Item out of stock',
  'Kitchen too busy',
  'Outlet closing soon',
  'Delivery area unavailable',
  'Other reason',
];

function formatTimeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 60_000) return 'Just now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function formatDisabledUntil(iso: string | null | undefined): string {
  if (!iso) return 'Until re-enabled';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Scheduled';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function buildCsvContent(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let curr = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        curr += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(curr.trim());
      curr = '';
    } else {
      curr += ch;
    }
  }
  result.push(curr.trim());
  return result;
}

function parsePayoutCsvText(text: string): PayoutImportRowInput[] {
  const cleanText = text.replace(/^\uFEFF/, '');
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const rawHeaders = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const findCol = (keywords: string[]) =>
    rawHeaders.findIndex((h) => keywords.some((kw) => h.includes(kw)));

  const orderCol = findCol(['external order', 'order id', 'order number', 'order_id', 'order ref', 'order']);
  const channelCol = findCol(['channel', 'platform', 'aggregator']);
  const settledCol = findCol(['settled', 'net payout', 'payout', 'amount']);
  const statusCol = findCol(['order status', 'external status', 'status']);
  const refCol = findCol(['utr', 'reference', 'ref']);

  const rows: PayoutImportRowInput[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    const rawOrder = (orderCol >= 0 ? cols[orderCol] : cols[0]) ?? '';
    if (!rawOrder.trim()) continue;
    const rawSettledStr = (settledCol >= 0 ? cols[settledCol] : cols[2]) ?? '0';
    const numericRupees = Number(rawSettledStr.replace(/[^\d.-]/g, ''));
    const settledAmountPaise = Number.isFinite(numericRupees)
      ? Math.max(0, Math.round(numericRupees * 100))
      : 0;

    const rawChan = ((channelCol >= 0 ? cols[channelCol] : '') ?? '').toLowerCase();
    let channel: AggregatorChannel | undefined;
    if (rawChan.includes('zomato')) channel = 'zomato';
    else if (rawChan.includes('swiggy')) channel = 'swiggy';
    else if (rawChan.includes('ondc') || rawChan.includes('magicpin')) channel = 'ondc';
    else if (rawChan.includes('direct') || rawChan.includes('web')) channel = 'direct';

    rows.push({
      orderRef: rawOrder.trim(),
      channel,
      settledAmountPaise,
      externalStatus: statusCol >= 0 ? cols[statusCol]?.trim() || undefined : undefined,
      settlementReference: refCol >= 0 ? cols[refCol]?.trim() || undefined : undefined,
    });
  }
  return rows;
}

export function ZomatoIntegrationPage({
  userRole,
  refreshSignal,
  onNavigateMenu,
  onViewInvoice,
  onOrdersUpdated,
  onSuccess,
  onError,
}: ZomatoIntegrationPageProps) {
  const isAdmin = userRole === 'admin';

  const [tab, setTab] = useState<OnlineTab>('orders');
  const [overview, setOverview] = useState<ZomatoOverviewPayload | null>(null);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Order filters & actions
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all');
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('active');
  const [simulateChannel, setSimulateChannel] = useState<AggregatorChannel>('zomato');
  const [prepTimesByOrder, setPrepTimesByOrder] = useState<Record<string, number>>({});
  const [rejectTarget, setRejectTarget] = useState<ZomatoOrder | null>(null);
  const [rejectPreset, setRejectPreset] = useState(REJECT_REASONS[0]);
  const [rejectCustomNote, setRejectCustomNote] = useState('');

  // Mapping & Bulk Push filters & modals
  const [mappingSearch, setMappingSearch] = useState('');
  const [mappingFilter, setMappingFilter] = useState<MappingFilter>('all');
  const [batchCategory, setBatchCategory] = useState('');
  const [snoozeTarget, setSnoozeTarget] = useState<ZomatoMenuMapping | null>(null);
  const [snoozePreset, setSnoozePreset] = useState<
    '1h' | '2h' | '4h' | 'midnight' | 'indefinite' | 'custom'
  >('2h');
  const [snoozeCustomDatetime, setSnoozeCustomDatetime] = useState('');
  const [snoozeReason, setSnoozeReason] = useState('');

  const [bulkPushOpen, setBulkPushOpen] = useState(false);
  const [bulkChannels, setBulkChannels] = useState<AggregatorChannel[]>([
    'zomato',
    'swiggy',
    'ondc',
    'direct',
  ]);
  const [bulkMarkup, setBulkMarkup] = useState('0');
  const [bulkSyncAvailability, setBulkSyncAvailability] = useState(true);

  const [mappingModalOpen, setMappingModalOpen] = useState(false);
  const [editingMapping, setEditingMapping] = useState<ZomatoMenuMapping | null>(null);
  const [mapMenuItemId, setMapMenuItemId] = useState<string>('');
  const [mapZomatoId, setMapZomatoId] = useState('');
  const [mapZomatoName, setMapZomatoName] = useState('');
  const [mapZomatoCategory, setMapZomatoCategory] = useState('Main Course');
  const [mapZomatoPrice, setMapZomatoPrice] = useState('');
  const [mapSyncEnabled, setMapSyncEnabled] = useState(true);
  const [deleteMappingTarget, setDeleteMappingTarget] = useState<ZomatoMenuMapping | null>(null);

  // Reconciliation filters & modals
  const [reconChannelFilter, setReconChannelFilter] = useState<ChannelFilter>('all');
  const [reconStatusFilter, setReconStatusFilter] = useState<ReconFilter>('all');
  const [reconTarget, setReconTarget] = useState<ZomatoOrder | null>(null);
  const [reconSettledRupees, setReconSettledRupees] = useState('');
  const [reconRef, setReconRef] = useState('');
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [csvRawText, setCsvRawText] = useState('');
  const [csvParsedRows, setCsvParsedRows] = useState<PayoutImportRowInput[]>([]);
  const [csvImportResult, setCsvImportResult] = useState<PayoutImportSummary | null>(null);

  // Multi-channel Settings & Logs state
  const [selectedChannel, setSelectedChannel] = useState<AggregatorChannel>('zomato');
  const [chEnabled, setChEnabled] = useState(true);
  const [chOutletOnline, setChOutletOnline] = useState(true);
  const [chExternalStoreId, setChExternalStoreId] = useState('');
  const [chOutletName, setChOutletName] = useState('');
  const [chOpenTime, setChOpenTime] = useState('09:00');
  const [chCloseTime, setChCloseTime] = useState('23:30');
  const [chEnforceSchedule, setChEnforceSchedule] = useState(false);
  const [chCommissionPct, setChCommissionPct] = useState('22');
  const [chPackagingRupees, setChPackagingRupees] = useState('20.00');
  const [chMarkupPct, setChMarkupPct] = useState('0');
  const [chPrepTime, setChPrepTime] = useState(20);
  const [chAutoAccept, setChAutoAccept] = useState(false);
  const [chAutoKot, setChAutoKot] = useState(true);
  const [chAutoInvoice, setChAutoInvoice] = useState(true);
  const [chAutoStockSync, setChAutoStockSync] = useState(true);
  const [chCallbackUrl, setChCallbackUrl] = useState('');
  const [revealedSecrets, setRevealedSecrets] = useState<Partial<Record<AggregatorChannel, string>>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [logChannelFilter, setLogChannelFilter] = useState<ChannelFilter>('all');

  const hydrateChannelForm = useCallback((cfg: OnlineChannelConfig) => {
    setChEnabled(cfg.isEnabled);
    setChOutletOnline(cfg.outletOnline);
    setChExternalStoreId(cfg.externalStoreId);
    setChOutletName(cfg.outletName);
    setChOpenTime(cfg.openTime || '09:00');
    setChCloseTime(cfg.closeTime || '23:30');
    setChEnforceSchedule(Boolean(cfg.enforceSchedule));
    setChCommissionPct(String((cfg.commissionBps ?? 0) / 100));
    setChPackagingRupees(paiseToRupeeString(cfg.packagingChargePaise ?? 0));
    setChMarkupPct(String(cfg.priceMarkupPercent ?? 0));
    setChPrepTime(cfg.defaultPrepTimeMinutes ?? 20);
    setChAutoAccept(Boolean(cfg.autoAcceptOrders));
    setChAutoKot(Boolean(cfg.autoCreateKot));
    setChAutoInvoice(Boolean(cfg.autoCreateInvoice));
    setChAutoStockSync(cfg.autoStockOutSync !== false);
    setChCallbackUrl(cfg.apiCallbackUrl || '');
  }, []);

  const onOrdersUpdatedRef = useRef(onOrdersUpdated);
  onOrdersUpdatedRef.current = onOrdersUpdated;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const selectedChannelRef = useRef(selectedChannel);
  selectedChannelRef.current = selectedChannel;

  const loadData = useCallback(async () => {
    try {
      const [zData, items] = await Promise.all([api.zomato.overview(), api.menuItems.list()]);
      const safeItems = Array.isArray(items) ? items : [];
      setMenuItems(safeItems);
      if (zData) {
        setOverview(zData);
        const channelsList = Array.isArray(zData.channels) ? zData.channels : [];
        const matched =
          channelsList.find((c) => c.channel === selectedChannelRef.current) ?? channelsList[0];
        if (matched) {
          hydrateChannelForm(matched);
        }
        if (Array.isArray(zData.orders)) {
          onOrdersUpdatedRef.current?.(zData.orders);
        }
      }
    } catch (err) {
      onErrorRef.current(
        err instanceof ApiError ? err.message : 'Failed to load online orders data.'
      );
    } finally {
      setLoading(false);
    }
  }, [hydrateChannelForm]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshSignal]);

  const channelsList = useMemo(
    () => (Array.isArray(overview?.channels) ? overview.channels : []),
    [overview?.channels]
  );

  const activeChannelCfg = useMemo(
    () => channelsList.find((c) => c.channel === selectedChannel) ?? channelsList[0] ?? null,
    [channelsList, selectedChannel]
  );

  useEffect(() => {
    if (activeChannelCfg) {
      hydrateChannelForm(activeChannelCfg);
    }
  }, [activeChannelCfg, hydrateChannelForm]);

  const safeMenuItems = useMemo(() => (Array.isArray(menuItems) ? menuItems : []), [menuItems]);
  const menuItemsById = useMemo(
    () => new Map(safeMenuItems.map((m) => [m.id, m])),
    [safeMenuItems]
  );

  const safeOrders = useMemo(
    () => (Array.isArray(overview?.orders) ? overview.orders : []),
    [overview?.orders]
  );
  const safeMappings = useMemo(
    () => (Array.isArray(overview?.mappings) ? overview.mappings : []),
    [overview?.mappings]
  );
  const safeReconciliation = useMemo(
    () => (Array.isArray(overview?.reconciliation) ? overview.reconciliation : []),
    [overview?.reconciliation]
  );
  const safeSyncLogs = useMemo(
    () => (Array.isArray(overview?.syncLogs) ? overview.syncLogs : []),
    [overview?.syncLogs]
  );

  const kpis = useMemo(() => {
    const placedCount = safeOrders.filter((o) => o.status === 'placed').length;
    const activeKitchenCount = safeOrders.filter(
      (o) => o.status === 'accepted' || o.status === 'preparing' || o.status === 'ready_for_pickup'
    ).length;
    const syncedCount = safeMappings.filter((m) => m.syncStatus === 'synced').length;
    const stockDepletedCount = safeMappings.filter(
      (m) => m.outOfStockReason === 'inventory_depleted'
    ).length;
    const disabledCount = safeMappings.filter(
      (m) => m.syncStatus === 'disabled_timed' || m.syncStatus === 'disabled_manual'
    ).length;
    const removedCount = safeMappings.filter((m) => m.syncStatus === 'removed_from_os').length;
    const revenueOrders = safeOrders.filter(
      (o) => o.status !== 'rejected' && o.status !== 'cancelled'
    );
    const grossPaise = revenueOrders.reduce((acc, o) => acc + o.grandTotalPaise, 0);
    const netPayoutPaise = revenueOrders.reduce(
      (acc, o) =>
        acc +
        (o.netPayoutPaise ??
          Math.max(0, o.grandTotalPaise - (o.commissionPaise ?? 0) - (o.commissionGstPaise ?? 0))),
      0
    );
    return {
      placedCount,
      activeKitchenCount,
      syncedCount,
      totalMappings: safeMappings.length,
      stockDepletedCount,
      disabledCount,
      removedCount,
      grossPaise,
      netPayoutPaise,
      revenueOrdersCount: revenueOrders.length,
    };
  }, [safeOrders, safeMappings]);

  const filteredOrders = useMemo(() => {
    return safeOrders.filter((o) => {
      const ch = o.channel ?? 'zomato';
      if (channelFilter !== 'all' && ch !== channelFilter) return false;
      if (orderFilter === 'all') return true;
      if (orderFilter === 'active') {
        return (
          o.status === 'placed' ||
          o.status === 'accepted' ||
          o.status === 'preparing' ||
          o.status === 'ready_for_pickup'
        );
      }
      return o.status === orderFilter;
    });
  }, [safeOrders, channelFilter, orderFilter]);

  const mappingCategories = useMemo(() => {
    const set = new Set<string>();
    for (const m of safeMappings) {
      if (m.zomatoCategoryName && m.syncStatus !== 'removed_from_os') {
        set.add(m.zomatoCategoryName);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [safeMappings]);

  useEffect(() => {
    if (mappingCategories.length > 0 && (!batchCategory || !mappingCategories.includes(batchCategory))) {
      setBatchCategory(mappingCategories[0]);
    }
  }, [mappingCategories, batchCategory]);

  const filteredMappings = useMemo(() => {
    const q = mappingSearch.trim().toLowerCase();
    return safeMappings.filter((m) => {
      if (mappingFilter === 'inventory_depleted') {
        if (m.outOfStockReason !== 'inventory_depleted') return false;
      } else if (mappingFilter !== 'all' && m.syncStatus !== mappingFilter) {
        return false;
      }
      if (!q) return true;
      return (
        m.zomatoItemName.toLowerCase().includes(q) ||
        m.zomatoItemId.toLowerCase().includes(q) ||
        m.zomatoCategoryName.toLowerCase().includes(q) ||
        m.menuItemNameSnapshot.toLowerCase().includes(q)
      );
    });
  }, [safeMappings, mappingSearch, mappingFilter]);

  const reconTotals = useMemo(() => {
    return safeReconciliation.reduce(
      (acc, r) => ({
        ordersCount: acc.ordersCount + r.ordersCount,
        grossSalesPaise: acc.grossSalesPaise + r.grossSalesPaise,
        commissionTotalPaise: acc.commissionTotalPaise + r.commissionPaise + r.commissionGstPaise,
        expectedNetPayoutPaise: acc.expectedNetPayoutPaise + r.expectedNetPayoutPaise,
        settledAmountPaise: acc.settledAmountPaise + r.settledAmountPaise,
        variancePaise: acc.variancePaise + r.variancePaise,
        pendingCount: acc.pendingCount + r.pendingCount,
        discrepancyCount: acc.discrepancyCount + r.discrepancyCount,
      }),
      {
        ordersCount: 0,
        grossSalesPaise: 0,
        commissionTotalPaise: 0,
        expectedNetPayoutPaise: 0,
        settledAmountPaise: 0,
        variancePaise: 0,
        pendingCount: 0,
        discrepancyCount: 0,
      }
    );
  }, [safeReconciliation]);

  const reconOrders = useMemo(() => {
    return safeOrders.filter((o) => {
      if (o.status === 'rejected' || o.status === 'cancelled') return false;
      const ch = o.channel ?? 'zomato';
      if (reconChannelFilter !== 'all' && ch !== reconChannelFilter) return false;
      const st = o.settlementStatus ?? 'pending';
      if (reconStatusFilter !== 'all' && st !== reconStatusFilter) return false;
      return true;
    });
  }, [safeOrders, reconChannelFilter, reconStatusFilter]);

  const filteredSyncLogs = useMemo(() => {
    if (logChannelFilter === 'all') return safeSyncLogs;
    return safeSyncLogs.filter((l) => (l.channel ?? 'zomato') === logChannelFilter);
  }, [safeSyncLogs, logChannelFilter]);

  async function handleQuickToggleChannelOnline(chCfg: OnlineChannelConfig) {
    if (!isAdmin) return;
    setBusyKey(`ch-toggle-${chCfg.channel}`);
    try {
      const updated = await api.zomato.updateChannel(chCfg.channel, {
        outletOnline: !chCfg.outletOnline,
      });
      onSuccess(`${updated.label} marked ${updated.outletOnline ? 'Online' : 'Offline'}.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to toggle channel status.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSimulateOrder() {
    setBusyKey('simulate');
    try {
      const created = await api.zomato.simulateOrder({ channel: simulateChannel });
      const label = CHANNEL_META[created.channel ?? simulateChannel].label;
      onSuccess(`Incoming ${label} order ${created.displayOrderNumber} received.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to simulate online order.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSyncInventoryStock() {
    setBusyKey('inventory-sync');
    try {
      const res = await api.zomato.syncInventory();
      onSuccess(
        res.pausedCount === 0 && res.restoredCount === 0
          ? 'Inventory stock check complete — all mapped online dishes are in sync.'
          : `Inventory sync complete: ${res.pausedCount} auto-paused (stock 0), ${res.restoredCount} auto-restored.`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to sync inventory stock-outs.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleOrderTransition(
    order: ZomatoOrder,
    nextStatus: ZomatoOrderStatus,
    options?: { prepTimeMinutes?: number; rejectionReason?: string }
  ) {
    setBusyKey(`order-${order.id}`);
    try {
      const res = await api.zomato.updateOrderStatus(order.id, {
        status: nextStatus,
        prepTimeMinutes: options?.prepTimeMinutes,
        rejectionReason: options?.rejectionReason,
      });
      const label = ORDER_STATUS_META[res.order.status].label;
      const chLabel = CHANNEL_META[order.channel ?? 'zomato'].label;
      onSuccess(`${chLabel} order ${order.displayOrderNumber} marked ${label}.`);
      setRejectTarget(null);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update online order status.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRiderArrived(order: ZomatoOrder) {
    setBusyKey(`rider-${order.id}`);
    try {
      await api.zomato.updateRiderStatus(order.id, { riderStatus: 'arrived_at_outlet' });
      onSuccess(`Rider marked arrived at outlet for ${order.displayOrderNumber}.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update rider arrival status.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleBatchCategoryAvailability(available: boolean) {
    if (!batchCategory) return;
    setBusyKey('batch-cat');
    try {
      const disabledUntil = available
        ? null
        : new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      const res = await api.zomato.bulkToggleAvailability({
        available,
        categoryName: batchCategory,
        disabledUntil,
        reason: available ? null : `Category "${batchCategory}" paused for 2 hours`,
      });
      onSuccess(
        available
          ? `Enabled ${res.updatedCount} dish(es) in "${batchCategory}" across POS & online channels.`
          : `Paused ${res.updatedCount} dish(es) in "${batchCategory}" for 2 hours.`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to toggle category availability.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleOpenLinkedInvoice(invoiceId: string) {
    if (!onViewInvoice) return;
    setBusyKey(`inv-${invoiceId}`);
    try {
      const inv = await api.invoices.get(invoiceId);
      onViewInvoice(inv);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Unable to load invoice.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAutoMapMenu() {
    setBusyKey('auto-map');
    try {
      const res = await api.zomato.autoMapMenu();
      onSuccess(
        res.createdCount > 0
          ? `Mapped ${res.createdCount} OS menu item(s) across online channels.`
          : 'All OS menu items are already mapped.'
      );
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to auto-map menu.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleBulkPushSubmit(e: FormEvent) {
    e.preventDefault();
    if (bulkChannels.length === 0) {
      onError('Select at least one online channel.');
      return;
    }
    const markupNum = Number(bulkMarkup);
    if (!Number.isFinite(markupNum) || markupNum < -50 || markupNum > 100) {
      onError('Price markup percentage must be between -50% and +100%.');
      return;
    }
    setBusyKey('bulk-push');
    try {
      const res = await api.zomato.bulkPushMenu({
        channels: bulkChannels,
        priceMarkupPercent: markupNum,
        syncAvailability: bulkSyncAvailability,
      });
      onSuccess(
        `Pushed ${res.updatedCount} menu item(s) & pricing to ${res.channels
          .map((c) => CHANNEL_META[c].short)
          .join(', ')}.`
      );
      setBulkPushOpen(false);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to bulk push menu.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleQuickLinkMenuItem(mapping: ZomatoMenuMapping, nextMenuItemId: string) {
    setBusyKey(`link-${mapping.id}`);
    try {
      await api.zomato.updateMapping(mapping.id, {
        menuItemId: nextMenuItemId || null,
      });
      onSuccess(`Updated OS link for ${mapping.zomatoItemName}.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update menu link.');
    } finally {
      setBusyKey(null);
    }
  }

  function openSnoozeModal(mapping: ZomatoMenuMapping) {
    setSnoozeTarget(mapping);
    setSnoozePreset('2h');
    setSnoozeReason('');
    const defaultCustom = new Date(Date.now() + 3 * 60 * 60 * 1000);
    const localIso = new Date(defaultCustom.getTime() - defaultCustom.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
    setSnoozeCustomDatetime(localIso);
  }

  async function handleConfirmSnooze(e: FormEvent) {
    e.preventDefault();
    if (!snoozeTarget) return;
    let disabledUntil: string | null = null;
    const now = new Date();
    if (snoozePreset === '1h') {
      disabledUntil = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
    } else if (snoozePreset === '2h') {
      disabledUntil = new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString();
    } else if (snoozePreset === '4h') {
      disabledUntil = new Date(now.getTime() + 4 * 60 * 60 * 1000).toISOString();
    } else if (snoozePreset === 'midnight') {
      const midnight = new Date(now);
      midnight.setHours(23, 59, 59, 999);
      disabledUntil = midnight.toISOString();
    } else if (snoozePreset === 'custom') {
      if (!snoozeCustomDatetime) {
        onError('Select a valid re-enable date and time.');
        return;
      }
      const parsed = new Date(snoozeCustomDatetime);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        onError('Re-enable time must be in the future.');
        return;
      }
      disabledUntil = parsed.toISOString();
    }

    setBusyKey(`sync-${snoozeTarget.id}`);
    try {
      await api.zomato.syncMappingAvailability(snoozeTarget.id, {
        available: false,
        disabledUntil,
        reason: snoozeReason.trim() || undefined,
      });
      onSuccess(
        disabledUntil
          ? `${snoozeTarget.zomatoItemName} paused until ${formatDisabledUntil(disabledUntil)}.`
          : `${snoozeTarget.zomatoItemName} paused on OS & online channels.`
      );
      setSnoozeTarget(null);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to pause item.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleReenableMapping(mapping: ZomatoMenuMapping) {
    setBusyKey(`sync-${mapping.id}`);
    try {
      await api.zomato.syncMappingAvailability(mapping.id, { available: true });
      onSuccess(`${mapping.zomatoItemName} re-enabled across OS & online channels.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to re-enable item.');
    } finally {
      setBusyKey(null);
    }
  }

  function openCreateMappingModal() {
    setEditingMapping(null);
    setMapMenuItemId('');
    setMapZomatoId(`ONL-${Math.floor(10000 + Math.random() * 89999)}`);
    setMapZomatoName('');
    setMapZomatoCategory('Main Course');
    setMapZomatoPrice('220.00');
    setMapSyncEnabled(true);
    setMappingModalOpen(true);
  }

  function openEditMappingModal(mapping: ZomatoMenuMapping) {
    setEditingMapping(mapping);
    setMapMenuItemId(mapping.menuItemId ?? '');
    setMapZomatoId(mapping.zomatoItemId);
    setMapZomatoName(mapping.zomatoItemName);
    setMapZomatoCategory(mapping.zomatoCategoryName);
    setMapZomatoPrice(paiseToRupeeString(mapping.zomatoPricePaise));
    setMapSyncEnabled(mapping.syncEnabled);
    setMappingModalOpen(true);
  }

  async function handleSaveMapping(e: FormEvent) {
    e.preventDefault();
    const pricePaise = rupeesToPaise(mapZomatoPrice);
    if (!mapZomatoId.trim() || !mapZomatoName.trim() || pricePaise === null || pricePaise < 0) {
      onError('Provide valid Item ID, dish name, and price.');
      return;
    }

    setBusyKey('save-mapping');
    try {
      if (editingMapping) {
        await api.zomato.updateMapping(editingMapping.id, {
          menuItemId: mapMenuItemId || null,
          zomatoItemId: mapZomatoId.trim(),
          zomatoItemName: mapZomatoName.trim(),
          zomatoCategoryName: mapZomatoCategory.trim() || 'Main Course',
          zomatoPricePaise: pricePaise,
          syncEnabled: mapSyncEnabled,
        });
        onSuccess(`Updated mapping for ${mapZomatoName.trim()}.`);
      } else {
        await api.zomato.createMapping({
          menuItemId: mapMenuItemId || null,
          zomatoItemId: mapZomatoId.trim(),
          zomatoItemName: mapZomatoName.trim(),
          zomatoCategoryName: mapZomatoCategory.trim() || 'Main Course',
          zomatoPricePaise: pricePaise,
          syncEnabled: mapSyncEnabled,
        });
        onSuccess(`Added online mapping for ${mapZomatoName.trim()}.`);
      }
      setMappingModalOpen(false);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to save mapping.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteMappingConfirm() {
    if (!deleteMappingTarget) return;
    setBusyKey('delete-mapping');
    try {
      await api.zomato.deleteMapping(deleteMappingTarget.id);
      onSuccess(`Removed mapping for ${deleteMappingTarget.zomatoItemName}.`);
      setDeleteMappingTarget(null);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to remove mapping.');
    } finally {
      setBusyKey(null);
    }
  }

  function openReconModal(order: ZomatoOrder) {
    const expectedNet =
      order.netPayoutPaise ??
      Math.max(
        0,
        order.grandTotalPaise - (order.commissionPaise ?? 0) - (order.commissionGstPaise ?? 0)
      );
    setReconTarget(order);
    setReconSettledRupees(paiseToRupeeString(order.settledAmountPaise ?? expectedNet));
    setReconRef(order.settlementReference ?? '');
  }

  async function handleConfirmReconcile(e: FormEvent) {
    e.preventDefault();
    if (!reconTarget) return;
    const settledPaise = rupeesToPaise(reconSettledRupees);
    if (settledPaise === null || settledPaise < 0) {
      onError('Enter a valid settled payout amount.');
      return;
    }
    setBusyKey(`recon-${reconTarget.id}`);
    try {
      const updated = await api.zomato.reconcileOrder(reconTarget.id, {
        settledAmountPaise: settledPaise,
        settlementReference: reconRef.trim() || undefined,
      });
      onSuccess(
        `Order ${updated.displayOrderNumber} marked ${
          updated.settlementStatus === 'reconciled' ? 'Reconciled' : 'Discrepancy'
        }.`
      );
      setReconTarget(null);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to reconcile payout.');
    } finally {
      setBusyKey(null);
    }
  }

  function handleDownloadReconciliationCsv() {
    const headers = [
      'Order Number',
      'Channel',
      'External Order ID',
      'Date',
      'Order Status',
      'Customer',
      'Payment Type',
      'Subtotal (INR)',
      'Packaging (INR)',
      'Discount (INR)',
      'Order GST (INR)',
      'Gross Total (INR)',
      'Commission Rate (%)',
      'Commission Fee (INR)',
      'Commission GST 18% (INR)',
      'Expected Net Payout (INR)',
      'Settlement Status',
      'Settled Amount (INR)',
      'Variance (INR)',
      'UTR / Reference',
    ];
    const rows = reconOrders.map((o) => {
      const ch = o.channel ?? 'zomato';
      const comm = o.commissionPaise ?? 0;
      const commGst = o.commissionGstPaise ?? 0;
      const expectedNet = o.netPayoutPaise ?? Math.max(0, o.grandTotalPaise - comm - commGst);
      const settled = o.settledAmountPaise ?? null;
      const variance = settled !== null ? settled - expectedNet : 0;
      return [
        o.displayOrderNumber,
        CHANNEL_META[ch].label,
        o.zomatoOrderId,
        new Date(o.placedAt).toLocaleString('en-IN'),
        ORDER_STATUS_META[o.status].label,
        o.customerName,
        o.paymentType.toUpperCase(),
        (o.subtotalPaise / 100).toFixed(2),
        (o.packagingChargePaise / 100).toFixed(2),
        (o.discountPaise / 100).toFixed(2),
        (o.gstPaise / 100).toFixed(2),
        (o.grandTotalPaise / 100).toFixed(2),
        ((o.commissionRateBps ?? 0) / 100).toFixed(2),
        (comm / 100).toFixed(2),
        (commGst / 100).toFixed(2),
        (expectedNet / 100).toFixed(2),
        (o.settlementStatus ?? 'pending').toUpperCase(),
        settled !== null ? (settled / 100).toFixed(2) : '',
        settled !== null ? (variance / 100).toFixed(2) : '',
        o.settlementReference ?? '',
      ];
    });
    const dateSlug = new Date().toISOString().slice(0, 10);
    downloadCsvFile(`online-orders-reconciliation-${dateSlug}.csv`, buildCsvContent(headers, rows));
    onSuccess(`Exported ${reconOrders.length} order(s) to CSV.`);
  }

  function handleDownloadSamplePayoutCsv() {
    const sampleSource = reconOrders.slice(0, 5);
    const headers = [
      'External Order ID',
      'Channel',
      'Order Status',
      'Settled Amount (INR)',
      'UTR Reference',
    ];
    const rows =
      sampleSource.length > 0
        ? sampleSource.map((o, idx) => {
            const expected =
              o.netPayoutPaise ??
              Math.max(
                0,
                o.grandTotalPaise - (o.commissionPaise ?? 0) - (o.commissionGstPaise ?? 0)
              );
            const settled = idx === 1 ? Math.max(0, expected - 1200) : expected;
            return [
              o.zomatoOrderId,
              CHANNEL_META[o.channel ?? 'zomato'].label,
              'Delivered',
              (settled / 100).toFixed(2),
              `UTR-${908120 + idx}`,
            ];
          })
        : [
            ['ZOM-IND-400101', 'Zomato', 'Delivered', '412.50', 'UTR-908120'],
            ['SWG-IND-500202', 'Swiggy', 'Delivered', '340.00', 'UTR-908121'],
          ];
    downloadCsvFile('sample-aggregator-payout.csv', buildCsvContent(headers, rows));
    onSuccess('Downloaded sample payout CSV template.');
  }

  function handleCsvFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setCsvRawText(text);
      setCsvParsedRows(parsePayoutCsvText(text));
      setCsvImportResult(null);
    };
    reader.readAsText(file);
  }

  async function handleRunPayoutCsvImport() {
    if (csvParsedRows.length === 0) {
      onError('Upload or paste a valid aggregator payout CSV first.');
      return;
    }
    setBusyKey('csv-import');
    try {
      const summary = await api.zomato.importPayoutSheet(csvParsedRows);
      setCsvImportResult(summary);
      onSuccess(
        `Processed ${summary.totalRows} row(s): ${summary.matchedCount} matched, ${summary.discrepancyCount} variance, ${summary.statusMismatchCount} status mismatch.`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to import payout CSV.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveChannelConfig(e: FormEvent) {
    e.preventDefault();
    const commNum = Number(chCommissionPct);
    const pkgPaise = rupeesToPaise(chPackagingRupees);
    const markupNum = Number(chMarkupPct);

    if (!Number.isFinite(commNum) || commNum < 0 || commNum > 50) {
      onError('Commission percentage must be between 0% and 50%.');
      return;
    }
    if (pkgPaise === null || pkgPaise < 0) {
      onError('Packaging charge must be a valid non-negative rupee amount.');
      return;
    }
    if (!Number.isFinite(markupNum) || markupNum < -50 || markupNum > 100) {
      onError('Menu price markup must be between -50% and +100%.');
      return;
    }

    setBusyKey('save-config');
    try {
      await api.zomato.updateChannel(selectedChannel, {
        isEnabled: chEnabled,
        outletOnline: chOutletOnline,
        externalStoreId: chExternalStoreId.trim(),
        outletName: chOutletName.trim(),
        openTime: chOpenTime,
        closeTime: chCloseTime,
        enforceSchedule: chEnforceSchedule,
        commissionBps: Math.round(commNum * 100),
        packagingChargePaise: pkgPaise,
        priceMarkupPercent: markupNum,
        defaultPrepTimeMinutes: chPrepTime,
        autoAcceptOrders: chAutoAccept,
        autoCreateKot: chAutoKot,
        autoCreateInvoice: chAutoInvoice,
        autoStockOutSync: chAutoStockSync,
        apiCallbackUrl: chCallbackUrl.trim(),
      });
      onSuccess(`${CHANNEL_META[selectedChannel].label} settings saved.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to save channel settings.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRotateChannelSecret() {
    setBusyKey('rotate-secret');
    try {
      const res = await api.zomato.rotateChannelSecret(selectedChannel);
      setRevealedSecrets((prev) => ({
        ...prev,
        [selectedChannel]: res.newWebhookSecret,
      }));
      onSuccess(
        `New ${CHANNEL_META[selectedChannel].label} webhook secret generated. Copy it now before leaving.`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to rotate webhook secret.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCopy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      onError('Copy to clipboard failed. Please select and copy manually.');
    }
  }

  if (loading && !overview) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-sm text-slate-500">
        Loading Online Orders &amp; Aggregator Sync...
      </div>
    );
  }

  const webhookPath =
    overview?.webhookPaths?.[selectedChannel] ??
    overview?.webhookEndpointPath ??
    `/api/webhooks/online-order/${selectedChannel}/default`;
  const fullWebhookUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${webhookPath}` : webhookPath;
  const revealedSecretForChannel = revealedSecrets[selectedChannel] ?? null;

  const sampleWebhookPayload = JSON.stringify(
    {
      zomatoOrderId: `${selectedChannel.toUpperCase()}-ORD-994120`,
      customerName: 'Ananya Verma',
      customerMobile: '9820011223',
      deliveryAddress: 'B-402 Lotus Residency, Sector 18',
      paymentType: 'prepaid',
      specialInstructions: 'Less spicy, extra mint chutney',
      items: [
        {
          zomatoItemId: safeMappings[0]?.zomatoItemId ?? 'ZOM-MENU-101',
          name: safeMappings[0]?.zomatoItemName ?? 'Paneer Tikka',
          quantity: 2,
          unitPricePaise:
            safeMappings[0]?.channelPrices?.[selectedChannel] ??
            safeMappings[0]?.zomatoPricePaise ??
            22000,
        },
      ],
    },
    null,
    2
  );

  return (
    <div className="space-y-6">
      {/* Editorial Header & Actions (Unboxed on Canvas) */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
            Online Orders
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Unified order queue, menu &amp; inventory sync, store hours, and payout reconciliation across Zomato, Swiggy, ONDC, and Direct.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center border border-slate-200 rounded-lg overflow-hidden bg-white">
            <select
              value={simulateChannel}
              onChange={(e) => setSimulateChannel(e.target.value as AggregatorChannel)}
              aria-label="Channel for test order simulation"
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border-r border-slate-200 focus:outline-none"
            >
              {ALL_CHANNELS.map((ch) => (
                <option key={ch} value={ch}>
                  {CHANNEL_META[ch].short}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busyKey === 'simulate'}
              onClick={() => void handleSimulateOrder()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {busyKey === 'simulate' ? 'Sending...' : 'Simulate Order'}
            </button>
          </div>

          {isAdmin && (
            <button
              type="button"
              disabled={busyKey === 'inventory-sync'}
              onClick={() => void handleSyncInventoryStock()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Boxes className="w-3.5 h-3.5 text-slate-500" />
              {busyKey === 'inventory-sync' ? 'Syncing...' : 'Sync Stock'}
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
            Refresh
          </button>
        </div>
      </div>

      {/* Unified 4-Column Metric Strip */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">New Incoming Orders</div>
          <div
            className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
              kpis.placedCount > 0 ? 'text-amber-600' : 'text-slate-900'
            }`}
          >
            {kpis.placedCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {kpis.placedCount > 0 ? 'Waiting for acceptance' : 'Queue clear'}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Kitchen &amp; Ready</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.activeKitchenCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">Synced with Kitchen KOT</div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Menu Synced</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.syncedCount}
            <span className="text-sm font-normal text-slate-400"> / {kpis.totalMappings}</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {kpis.disabledCount} paused · {kpis.stockDepletedCount} stock-out
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Gross Sales &amp; Net Payout</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {formatINR(kpis.grossPaise)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Est. net {formatINR(kpis.netPayoutPaise)} · {kpis.revenueOrdersCount} orders
          </div>
        </div>
      </div>

      {/* Unified Channel Status Strip */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        {channelsList.map((ch) => {
          const isOnline = ch.isEnabled && ch.outletOnline;
          return (
            <div key={ch.channel} className="px-5 py-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">{ch.label}</div>
                <div className="text-xs text-slate-500 mt-0.5 truncate font-mono tabular-nums">
                  {(ch.commissionBps / 100).toFixed(0)}% fee · {ch.openTime}–{ch.closeTime}
                </div>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  disabled={busyKey === `ch-toggle-${ch.channel}` || !ch.isEnabled}
                  onClick={() => void handleQuickToggleChannelOnline(ch)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    isOnline
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {!ch.isEnabled ? 'Disabled' : isOnline ? 'Online' : 'Offline'}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Clean Tab Navigation */}
      <div className="border-b border-slate-200 flex items-center gap-6 overflow-x-auto">
        {(
          [
            ['orders', `Live Orders (${safeOrders.length})`],
            ['mappings', `Menu & Stock Sync (${safeMappings.length})`],
            ['reconciliation', 'Reconciliation & Payouts'],
            ['settings', 'Channels, Hours & Logs'],
          ] as Array<[OnlineTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              tab === key
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: LIVE ORDERS */}
      {tab === 'orders' && (
        <div className="space-y-5">
          {/* Single Clean Filter Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              <button
                type="button"
                onClick={() => setChannelFilter('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  channelFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({safeOrders.length})
              </button>
              {ALL_CHANNELS.map((ch) => {
                const count = safeOrders.filter((o) => (o.channel ?? 'zomato') === ch).length;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setChannelFilter(ch)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      channelFilter === ch
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {CHANNEL_META[ch].short} ({count})
                  </button>
                );
              })}
            </div>

            <select
              value={orderFilter}
              onChange={(e) => setOrderFilter(e.target.value as OrderFilter)}
              aria-label="Filter by order status"
              className="px-3 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-white text-slate-700"
            >
              <option value="active">Active Queue</option>
              <option value="placed">New Orders ({kpis.placedCount})</option>
              <option value="accepted">Accepted</option>
              <option value="preparing">Preparing</option>
              <option value="ready_for_pickup">Ready for Pickup</option>
              <option value="picked_up">Picked Up</option>
              <option value="rejected">Rejected</option>
              <option value="all">All Orders</option>
            </select>
          </div>

          {filteredOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
              <Utensils className="w-8 h-8 text-slate-300 mx-auto mb-3" />
              <div className="text-sm font-semibold text-slate-900">No orders in this view</div>
              <p className="text-xs text-slate-500 mt-1">
                New orders from Zomato, Swiggy, ONDC, or Direct appear here in real time.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              {filteredOrders.map((order) => {
                const ch = order.channel ?? 'zomato';
                const chMeta = CHANNEL_META[ch];
                const statusMeta = ORDER_STATUS_META[order.status];
                const isBusy = busyKey === `order-${order.id}`;
                const channelDefaultPrep =
                  channelsList.find((c) => c.channel === ch)?.defaultPrepTimeMinutes ?? 20;
                const prepMins =
                  prepTimesByOrder[order.id] ?? order.prepTimeMinutes ?? channelDefaultPrep;
                const netPayout =
                  order.netPayoutPaise ??
                  Math.max(
                    0,
                    order.grandTotalPaise -
                      (order.commissionPaise ?? 0) -
                      (order.commissionGstPaise ?? 0)
                  );

                return (
                  <div
                    key={order.id}
                    className={`bg-white border rounded-lg flex flex-col justify-between ${
                      order.status === 'placed' ? 'border-amber-400' : 'border-slate-200'
                    }`}
                  >
                    <div>
                      {/* Calm Header — Unboxed Metadata */}
                      <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-sm">
                            <span className={`font-semibold ${chMeta.textClass}`}>
                              {chMeta.short}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono font-bold text-slate-900 tabular-nums">
                              {order.displayOrderNumber}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className={`text-xs font-semibold ${statusMeta.textClass}`}>
                              {statusMeta.label}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                            {order.paymentType === 'cod' ? 'Cash on Delivery' : 'Prepaid'} ·{' '}
                            {formatTimeAgo(order.placedAt)}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono text-base font-bold text-slate-900 tabular-nums">
                            {formatINR(order.grandTotalPaise)}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                            Net {formatINR(netPayout)}
                          </div>
                        </div>
                      </div>

                      {/* Petpooja-style Unboxed Order Progress Stepper */}
                      {order.status !== 'rejected' && order.status !== 'cancelled' && (
                        <div className="px-5 py-2.5 border-b border-slate-100 bg-slate-50/40">
                          {(() => {
                            const stepOrder: ZomatoOrderStatus[] = [
                              'placed',
                              'accepted',
                              'preparing',
                              'ready_for_pickup',
                              'picked_up',
                              'delivered',
                            ];
                            const currIdx = Math.max(0, stepOrder.indexOf(order.status));
                            const steps = [
                              { idx: 0, label: 'Placed' },
                              { idx: 1, label: 'Accepted' },
                              { idx: 2, label: 'Preparing' },
                              { idx: 3, label: 'Ready' },
                              { idx: 4, label: 'Picked Up' },
                            ];
                            return (
                              <div className="grid grid-cols-5 gap-2">
                                {steps.map((s) => {
                                  const done = currIdx >= s.idx;
                                  const current =
                                    currIdx === s.idx ||
                                    (s.idx === 4 && order.status === 'delivered');
                                  return (
                                    <div key={s.idx} className="space-y-1">
                                      <div
                                        className={`h-1 rounded-sm transition-colors ${
                                          done
                                            ? current
                                              ? 'bg-blue-600'
                                              : 'bg-slate-800'
                                            : 'bg-slate-200'
                                        }`}
                                      />
                                      <div
                                        className={`text-[11px] truncate ${
                                          current
                                            ? 'font-semibold text-slate-900'
                                            : done
                                              ? 'font-medium text-slate-600'
                                              : 'text-slate-400'
                                        }`}
                                      >
                                        {s.idx === 4 && order.status === 'delivered'
                                          ? 'Delivered'
                                          : s.label}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}
                        </div>
                      )}

                      {/* Customer & Refs */}
                      <div className="px-5 py-3.5 border-b border-slate-100 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-semibold text-slate-800">
                            {order.customerName}
                            {order.customerMobile && (
                              <span className="ml-2 font-mono font-normal text-slate-500">
                                <Phone className="w-3 h-3 inline mr-1" />
                                {order.customerMobile}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 font-mono text-[11px]">
                            {order.kotNumber && (
                              <span className="inline-flex items-center gap-1 text-indigo-700 font-medium">
                                <ChefHat className="w-3.5 h-3.5" />
                                {order.kotNumber}
                              </span>
                            )}
                            {order.invoiceId && order.invoiceNumber && (
                              <button
                                type="button"
                                onClick={() => void handleOpenLinkedInvoice(order.invoiceId!)}
                                className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium"
                              >
                                {order.invoiceNumber}
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {order.deliveryAddress && (
                          <div className="text-slate-600 flex items-start gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <span>{order.deliveryAddress}</span>
                          </div>
                        )}

                        {order.riderName && (
                          <div className="text-slate-600 flex flex-wrap items-center gap-1.5">
                            <Truck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>
                              {order.riderName}
                              {order.riderPhone ? ` · ${order.riderPhone}` : ''}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span
                              className={
                                RIDER_STATUS_META[order.riderStatus ?? 'assigned']?.textClass ??
                                'text-slate-600'
                              }
                            >
                              {RIDER_STATUS_META[order.riderStatus ?? 'assigned']?.label ??
                                'Rider assigned'}
                            </span>
                            {order.pickupOtp && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                  OTP {order.pickupOtp}
                                </span>
                              </>
                            )}
                          </div>
                        )}

                        {order.specialInstructions && (
                          <div className="text-amber-800 bg-amber-50/70 rounded-md px-3 py-1.5">
                            Note: {order.specialInstructions}
                          </div>
                        )}

                        {order.rejectionReason && (
                          <div className="text-red-700 bg-red-50/70 rounded-md px-3 py-1.5">
                            Rejected: {order.rejectionReason}
                          </div>
                        )}
                      </div>

                      {/* Order Items */}
                      <div className="px-5 py-3.5 space-y-2.5">
                        {(order.items ?? []).map((line) => (
                          <div
                            key={line.id}
                            className="flex items-start justify-between gap-3 text-xs"
                          >
                            <div className="flex items-start gap-2 min-w-0">
                              <div className="mt-0.5 shrink-0">
                                <VegMarker foodType={line.foodType} />
                              </div>
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900">
                                  <span className="font-mono font-semibold mr-1.5">
                                    {line.quantity}×
                                  </span>
                                  {line.zomatoItemName}
                                </div>
                                {!line.menuItemName && (
                                  <div className="text-[11px] text-amber-700">
                                    Unmapped item (KOT created)
                                  </div>
                                )}
                              </div>
                            </div>
                            <span className="font-mono text-slate-700 tabular-nums shrink-0">
                              {formatINR(line.lineTotalPaise)}
                            </span>
                          </div>
                        ))}

                        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="font-mono tabular-nums">
                            Subtotal {formatINR(order.subtotalPaise)}
                            {order.packagingChargePaise > 0 &&
                              ` · Pkg ${formatINR(order.packagingChargePaise)}`}
                            {order.gstPaise > 0 && ` · GST ${formatINR(order.gstPaise)}`}
                          </span>
                          <span className="font-mono text-slate-400">{order.zomatoOrderId}</span>
                        </div>
                      </div>
                    </div>

                    {/* Lifecycle Actions Footer */}
                    {(order.status === 'placed' ||
                      order.status === 'accepted' ||
                      order.status === 'preparing' ||
                      order.status === 'ready_for_pickup' ||
                      order.status === 'picked_up') && (
                      <div className="px-5 py-3 bg-slate-50/70 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 rounded-b-lg">
                        {order.status === 'placed' && (
                          <>
                            <div className="flex items-center gap-1.5 text-xs text-slate-600">
                              <Clock className="w-3.5 h-3.5 text-slate-400" />
                              <span>Prep:</span>
                              <select
                                value={prepMins}
                                onChange={(e) =>
                                  setPrepTimesByOrder((prev) => ({
                                    ...prev,
                                    [order.id]: Number(e.target.value),
                                  }))
                                }
                                className="border border-slate-200 rounded-md px-2 py-1 text-xs bg-white text-slate-800"
                              >
                                <option value={15}>15 mins</option>
                                <option value={20}>20 mins</option>
                                <option value={30}>30 mins</option>
                                <option value={45}>45 mins</option>
                              </select>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setRejectTarget(order);
                                  setRejectPreset(REJECT_REASONS[0]);
                                  setRejectCustomNote('');
                                }}
                                className="px-3.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-slate-200 hover:bg-red-50 rounded-md whitespace-nowrap shrink-0"
                              >
                                Reject
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleOrderTransition(order, 'accepted', {
                                    prepTimeMinutes: prepMins,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Accept Order
                              </button>
                            </div>
                          </>
                        )}

                        {order.status === 'accepted' && (
                          <>
                            <span className="text-xs text-slate-500 tabular-nums">
                              Prep target: {order.prepTimeMinutes} mins
                            </span>
                            <div className="flex items-center gap-2">
                              {(order.riderStatus ?? 'assigned') !== 'arrived_at_outlet' && (
                                <button
                                  type="button"
                                  disabled={busyKey === `rider-${order.id}`}
                                  onClick={() => void handleRiderArrived(order)}
                                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
                                >
                                  Rider Arrived
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleOrderTransition(order, 'preparing')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                              >
                                <ChefHat className="w-3.5 h-3.5" />
                                Start Preparing
                              </button>
                            </div>
                          </>
                        )}

                        {order.status === 'preparing' && (
                          <>
                            <span className="text-xs text-slate-500">Kitchen preparing</span>
                            <div className="flex items-center gap-2">
                              {(order.riderStatus ?? 'assigned') !== 'arrived_at_outlet' && (
                                <button
                                  type="button"
                                  disabled={busyKey === `rider-${order.id}`}
                                  onClick={() => void handleRiderArrived(order)}
                                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
                                >
                                  Rider Arrived
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleOrderTransition(order, 'ready_for_pickup')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                              >
                                <PackageCheck className="w-3.5 h-3.5" />
                                Ready for Pickup
                              </button>
                            </div>
                          </>
                        )}

                        {order.status === 'ready_for_pickup' && (
                          <>
                            <span className="text-xs text-emerald-700 font-medium tabular-nums">
                              {(order.riderStatus ?? 'assigned') === 'arrived_at_outlet'
                                ? `Rider waiting · Verify OTP ${order.pickupOtp ?? '—'}`
                                : `Awaiting ${chMeta.short} rider pickup`}
                            </span>
                            <div className="flex items-center gap-2">
                              {(order.riderStatus ?? 'assigned') !== 'arrived_at_outlet' && (
                                <button
                                  type="button"
                                  disabled={busyKey === `rider-${order.id}`}
                                  onClick={() => void handleRiderArrived(order)}
                                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
                                >
                                  Rider Arrived
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleOrderTransition(order, 'picked_up')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                              >
                                <Truck className="w-3.5 h-3.5" />
                                Mark Picked Up
                              </button>
                            </div>
                          </>
                        )}

                        {order.status === 'picked_up' && (
                          <>
                            <span className="text-xs text-slate-500">Out for delivery</span>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleOrderTransition(order, 'delivered')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              Mark Delivered
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CENTRALIZED MENU, PRICING & STOCK SYNC */}
      {tab === 'mappings' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 max-w-xs">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={mappingSearch}
                  onChange={(e) => setMappingSearch(e.target.value)}
                  placeholder="Search online or OS dish..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                />
              </div>

              <select
                value={mappingFilter}
                onChange={(e) => setMappingFilter(e.target.value as MappingFilter)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-700"
              >
                <option value="all">All Sync States</option>
                <option value="synced">Live / Synced</option>
                <option value="disabled_timed">Timed Snooze</option>
                <option value="disabled_manual">Disabled</option>
                <option value="inventory_depleted">Auto-Paused (Stock 0)</option>
                <option value="removed_from_os">Removed from OS</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onNavigateMenu && isAdmin && (
                <button
                  type="button"
                  onClick={onNavigateMenu}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                >
                  <Store className="w-3.5 h-3.5 text-slate-500" />
                  OS Menu
                </button>
              )}

              {isAdmin && (
                <>
                  <button
                    type="button"
                    disabled={busyKey === 'auto-map'}
                    onClick={() => void handleAutoMapMenu()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                  >
                    <Link2 className="w-3.5 h-3.5 text-slate-500" />
                    {busyKey === 'auto-map' ? 'Mapping...' : 'Auto-Map Menu'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setBulkPushOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Bulk Push Prices
                  </button>

                  <button
                    type="button"
                    onClick={openCreateMappingModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Item
                  </button>
                </>
              )}
            </div>
          </div>

          {isAdmin && mappingCategories.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-800">Category Quick ON/OFF:</span>
                <select
                  value={batchCategory}
                  onChange={(e) => setBatchCategory(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-800"
                >
                  {mappingCategories.map((catName) => (
                    <option key={catName} value={catName}>
                      {catName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyKey === 'batch-cat' || !batchCategory}
                  onClick={() => void handleBatchCategoryAvailability(true)}
                  className="px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-white border border-emerald-200 hover:bg-emerald-50 rounded-md disabled:opacity-50"
                >
                  Turn Category ON
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'batch-cat' || !batchCategory}
                  onClick={() => void handleBatchCategoryAvailability(false)}
                  className="px-3 py-1.5 text-xs font-semibold text-amber-700 bg-white border border-amber-200 hover:bg-amber-50 rounded-md disabled:opacity-50"
                >
                  Pause Category (2h)
                </button>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Dish</th>
                  <th className="py-3 px-4">Online Pricing</th>
                  <th className="py-3 px-4">Linked OS Dish</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredMappings.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500">
                      No menu mappings match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredMappings.map((mapping) => {
                    const linkedOs = mapping.menuItemId
                      ? menuItemsById.get(mapping.menuItemId)
                      : undefined;
                    const isRemoved = mapping.syncStatus === 'removed_from_os';
                    const isDisabled =
                      mapping.syncStatus === 'disabled_timed' ||
                      mapping.syncStatus === 'disabled_manual';
                    const mappingChannels =
                      Array.isArray(mapping.channels) && mapping.channels.length > 0
                        ? mapping.channels
                        : ALL_CHANNELS;
                    const channelPriceVals = mappingChannels.map(
                      (ch) => mapping.channelPrices?.[ch] ?? mapping.zomatoPricePaise
                    );
                    const allSamePrice = channelPriceVals.every((p) => p === channelPriceVals[0]);

                    return (
                      <tr key={mapping.id} className="hover:bg-slate-50/60">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900">
                            {mapping.zomatoItemName}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            <span className="font-mono">{mapping.zomatoItemId}</span>
                            <span className="mx-1.5">·</span>
                            <span>{mapping.zomatoCategoryName}</span>
                            {!mapping.syncEnabled && (
                              <span className="text-amber-700 font-medium"> · Auto-Sync Off</span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatINR(mapping.zomatoPricePaise)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                            {allSamePrice
                              ? `${mappingChannels.length} channels uniform`
                              : mappingChannels
                                  .map(
                                    (ch) =>
                                      `${CHANNEL_META[ch].short} ${formatINR(
                                        mapping.channelPrices?.[ch] ?? mapping.zomatoPricePaise
                                      )}`
                                  )
                                  .join(' · ')}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 min-w-[210px]">
                          {isAdmin ? (
                            <select
                              disabled={busyKey === `link-${mapping.id}`}
                              value={linkedOs ? linkedOs.id : ''}
                              onChange={(e) =>
                                void handleQuickLinkMenuItem(mapping, e.target.value)
                              }
                              className="w-full max-w-[240px] px-2.5 py-1.5 border border-slate-200 rounded-md text-xs bg-white text-slate-800"
                            >
                              <option value="">— Unmapped —</option>
                              {safeMenuItems.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.name} ({formatINR(item.pricePaise)})
                                  {!item.isAvailable || !item.isActive ? ' [Off]' : ''}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-slate-700">
                              {linkedOs ? linkedOs.name : mapping.menuItemNameSnapshot || 'Unmapped'}
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {mapping.syncStatus === 'synced' && (
                            <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Live
                            </span>
                          )}
                          {mapping.syncStatus === 'disabled_timed' && (
                            <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
                              <Clock className="w-3.5 h-3.5" />
                              Snoozed until {formatDisabledUntil(mapping.disabledUntil)}
                            </span>
                          )}
                          {mapping.syncStatus === 'disabled_manual' &&
                            mapping.outOfStockReason === 'inventory_depleted' && (
                              <span className="inline-flex items-center gap-1.5 text-orange-700 font-medium">
                                <Boxes className="w-3.5 h-3.5" />
                                Auto-Paused (Stock 0)
                              </span>
                            )}
                          {mapping.syncStatus === 'disabled_manual' &&
                            mapping.outOfStockReason !== 'inventory_depleted' && (
                              <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                                <Ban className="w-3.5 h-3.5" />
                                Paused
                              </span>
                            )}
                          {mapping.syncStatus === 'removed_from_os' && (
                            <span className="inline-flex items-center gap-1.5 text-red-700 font-medium">
                              <AlertCircle className="w-3.5 h-3.5" />
                              Removed from OS
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {isAdmin ? (
                            <div className="inline-flex items-center gap-1.5">
                              {!isRemoved && !isDisabled && (
                                <button
                                  type="button"
                                  disabled={busyKey === `sync-${mapping.id}`}
                                  onClick={() => openSnoozeModal(mapping)}
                                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
                                >
                                  Snooze
                                </button>
                              )}

                              {isDisabled && (
                                <button
                                  type="button"
                                  disabled={busyKey === `sync-${mapping.id}`}
                                  onClick={() => void handleReenableMapping(mapping)}
                                  className="px-2.5 py-1 text-xs font-medium text-emerald-700 bg-white border border-emerald-200 hover:bg-emerald-50 rounded-md"
                                >
                                  Re-enable
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => openEditMappingModal(mapping)}
                                title="Edit mapping"
                                className="p-1.5 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-md"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => setDeleteMappingTarget(mapping)}
                                title="Delete mapping"
                                className="p-1.5 text-slate-500 hover:text-red-600 border border-slate-200 rounded-md"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Admin only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: RECONCILIATION & PAYOUTS */}
      {tab === 'reconciliation' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            <div className="p-5">
              <div className="text-xs font-medium text-slate-500">Gross Online Sales</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(reconTotals.grossSalesPaise)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {reconTotals.ordersCount} active orders
              </div>
            </div>

            <div className="p-5">
              <div className="text-xs font-medium text-slate-500">Commission + 18% GST</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(reconTotals.commissionTotalPaise)}
              </div>
              <div className="mt-1 text-xs text-slate-500">Total aggregator deductions</div>
            </div>

            <div className="p-5">
              <div className="text-xs font-medium text-slate-500">Expected Net Payout</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                {formatINR(reconTotals.expectedNetPayoutPaise)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {reconTotals.pendingCount} awaiting settlement
              </div>
            </div>

            <div className="p-5">
              <div className="text-xs font-medium text-slate-500">Settled &amp; Variance</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(reconTotals.settledAmountPaise)}
              </div>
              <div
                className={`mt-1 text-xs font-mono tabular-nums ${
                  reconTotals.variancePaise < 0 ? 'text-red-600 font-semibold' : 'text-slate-500'
                }`}
              >
                Variance {reconTotals.variancePaise >= 0 ? '+' : ''}
                {formatINR(reconTotals.variancePaise)} · {reconTotals.discrepancyCount} mismatch
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900">
                  Platform Payout Summary
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Commission fees, expected payouts, and bank settlement reconciliation by channel
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={handleDownloadSamplePayoutCsv}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 text-slate-500" />
                      Sample Payout CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCsvRawText('');
                        setCsvParsedRows([]);
                        setCsvImportResult(null);
                        setCsvImportOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import Payout CSV
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleDownloadReconciliationCsv}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download CSV
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Channel</th>
                    <th className="py-3 px-4 text-right">Orders</th>
                    <th className="py-3 px-4 text-right">Gross Sales</th>
                    <th className="py-3 px-4 text-right">Comm + GST</th>
                    <th className="py-3 px-4 text-right">Expected Net</th>
                    <th className="py-3 px-4 text-right">Settled</th>
                    <th className="py-3 px-4 text-right">Variance</th>
                    <th className="py-3 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {safeReconciliation.map((row) => (
                    <tr key={row.channel} className="hover:bg-slate-50/60">
                      <td className="py-3 px-4 font-semibold text-slate-900">{row.label}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {row.ordersCount}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 font-semibold">
                        {formatINR(row.grossSalesPaise)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                        {formatINR(row.commissionPaise + row.commissionGstPaise)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                        {formatINR(row.expectedNetPayoutPaise)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                        {formatINR(row.settledAmountPaise)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums ${
                          row.variancePaise < 0
                            ? 'text-red-600 font-semibold'
                            : row.variancePaise > 0
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {row.variancePaise >= 0 ? '+' : ''}
                        {formatINR(row.variancePaise)}
                      </td>
                      <td className="py-3 px-4 text-right text-[11px] text-slate-500 whitespace-nowrap">
                        {row.reconciledCount} settled · {row.pendingCount} pending
                        {row.discrepancyCount > 0 ? ` · ${row.discrepancyCount} mismatch` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Order-Level Settlement Audit
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={reconChannelFilter}
                  onChange={(e) => setReconChannelFilter(e.target.value as ChannelFilter)}
                  className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
                >
                  <option value="all">All Channels</option>
                  {ALL_CHANNELS.map((ch) => (
                    <option key={ch} value={ch}>
                      {CHANNEL_META[ch].label}
                    </option>
                  ))}
                </select>
                <select
                  value={reconStatusFilter}
                  onChange={(e) => setReconStatusFilter(e.target.value as ReconFilter)}
                  className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
                >
                  <option value="all">All Settlement States</option>
                  <option value="pending">Pending Payout</option>
                  <option value="reconciled">Reconciled</option>
                  <option value="discrepancy">Discrepancy</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Order</th>
                    <th className="py-3 px-4">Channel</th>
                    <th className="py-3 px-4 text-right">Gross</th>
                    <th className="py-3 px-4 text-right">Comm + GST</th>
                    <th className="py-3 px-4 text-right">Expected Net</th>
                    <th className="py-3 px-4 text-right">Settled</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reconOrders.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No online orders match the reconciliation filter.
                      </td>
                    </tr>
                  ) : (
                    reconOrders.map((order) => {
                      const ch = order.channel ?? 'zomato';
                      const commTotal =
                        (order.commissionPaise ?? 0) + (order.commissionGstPaise ?? 0);
                      const expectedNet =
                        order.netPayoutPaise ?? Math.max(0, order.grandTotalPaise - commTotal);
                      const status = order.settlementStatus ?? 'pending';
                      return (
                        <tr key={order.id} className="hover:bg-slate-50/60">
                          <td className="py-3 px-4">
                            <div className="font-mono font-semibold text-slate-900">
                              {order.displayOrderNumber}
                            </div>
                            <div className="text-[11px] text-slate-500">{order.customerName}</div>
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-700">
                            {CHANNEL_META[ch].short}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                            {formatINR(order.grandTotalPaise)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">
                            {formatINR(commTotal)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700">
                            {formatINR(expectedNet)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                            {order.settledAmountPaise !== null &&
                            order.settledAmountPaise !== undefined
                              ? formatINR(order.settledAmountPaise)
                              : '—'}
                          </td>
                          <td className="py-3 px-4">
                            <div
                              className={`font-medium ${
                                status === 'reconciled'
                                  ? 'text-emerald-700'
                                  : status === 'discrepancy'
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {status === 'reconciled'
                                ? 'Reconciled'
                                : status === 'discrepancy'
                                  ? 'Discrepancy'
                                  : 'Pending'}
                            </div>
                            {order.settlementReference && (
                              <div className="text-[11px] font-mono text-slate-400">
                                {order.settlementReference}
                              </div>
                            )}
                            {order.settlementNote && (
                              <div className="text-[11px] text-slate-500 mt-0.5 max-w-[220px]">
                                {order.settlementNote}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {isAdmin ? (
                              <button
                                type="button"
                                onClick={() => openReconModal(order)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
                              >
                                <Scale className="w-3 h-3" />
                                {status === 'pending' ? 'Reconcile' : 'Update'}
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">Admin only</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: CHANNELS, STORE TIMINGS & LOGS */}
      {tab === 'settings' && activeChannelCfg && (
        <div className="space-y-6">
          {/* Sleek Channel Segmented Control */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {ALL_CHANNELS.map((ch) => {
              const cfg = channelsList.find((c) => c.channel === ch);
              const isSelected = selectedChannel === ch;
              return (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setSelectedChannel(ch)}
                  className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {CHANNEL_META[ch].label} ·{' '}
                  {cfg?.isEnabled ? (cfg.outletOnline ? 'Online' : 'Offline') : 'Off'}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left: Channel Config & Store Timings */}
            <div className="xl:col-span-7">
              <form
                onSubmit={(e) => void handleSaveChannelConfig(e)}
                className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
              >
                <div className="border-b border-slate-100 pb-3">
                  <h2 className="font-display text-base font-bold text-slate-900">
                    {CHANNEL_META[selectedChannel].label} Configuration
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Store timings, aggregator fee structure, menu price markup, and POS automation.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Partner / Store ID
                    </label>
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={chExternalStoreId}
                      onChange={(e) => setChExternalStoreId(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Outlet Display Name
                    </label>
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={chOutletName}
                      onChange={(e) => setChOutletName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Open Time
                    </label>
                    <input
                      type="time"
                      disabled={!isAdmin}
                      value={chOpenTime}
                      onChange={(e) => setChOpenTime(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md bg-white disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Close Time
                    </label>
                    <input
                      type="time"
                      disabled={!isAdmin}
                      value={chCloseTime}
                      onChange={(e) => setChCloseTime(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md bg-white disabled:bg-slate-50"
                    />
                  </div>
                  <label className="flex items-center gap-2 pt-5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={chEnforceSchedule}
                      onChange={(e) => setChEnforceSchedule(e.target.checked)}
                    />
                    <span className="text-xs font-medium text-slate-700">
                      Auto-toggle by schedule
                    </span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Commission (%)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="50"
                      disabled={!isAdmin}
                      value={chCommissionPct}
                      onChange={(e) => setChCommissionPct(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Packaging Charge (₹)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      disabled={!isAdmin}
                      value={chPackagingRupees}
                      onChange={(e) => setChPackagingRupees(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Menu Markup (%)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="-50"
                      max="100"
                      disabled={!isAdmin}
                      value={chMarkupPct}
                      onChange={(e) => setChMarkupPct(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Default Prep Time
                    </label>
                    <select
                      disabled={!isAdmin}
                      value={chPrepTime}
                      onChange={(e) => setChPrepTime(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50"
                    >
                      <option value={15}>15 minutes</option>
                      <option value={20}>20 minutes</option>
                      <option value={25}>25 minutes</option>
                      <option value={30}>30 minutes</option>
                      <option value={45}>45 minutes</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Outbound Sync Callback URL (Optional)
                    </label>
                    <input
                      type="url"
                      disabled={!isAdmin}
                      value={chCallbackUrl}
                      onChange={(e) => setChCallbackUrl(e.target.value)}
                      placeholder="https://partner-api.example.com/webhook"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 pt-3 border-t border-slate-100">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={chEnabled}
                      onChange={(e) => setChEnabled(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="text-xs font-semibold text-slate-800">Enable Channel</div>
                      <div className="text-[11px] text-slate-500">
                        Accept incoming webhook orders
                      </div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={chOutletOnline}
                      onChange={(e) => setChOutletOnline(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="text-xs font-semibold text-slate-800">Outlet Online</div>
                      <div className="text-[11px] text-slate-500">
                        Accepting orders right now
                      </div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={chAutoAccept}
                      onChange={(e) => setChAutoAccept(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="text-xs font-semibold text-slate-800">Auto-Accept Orders</div>
                      <div className="text-[11px] text-slate-500">
                        Accept automatically on arrival
                      </div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={chAutoKot}
                      onChange={(e) => setChAutoKot(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="text-xs font-semibold text-slate-800">Auto-Create KOT</div>
                      <div className="text-[11px] text-slate-500">
                        Route directly to Kitchen Display
                      </div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={chAutoInvoice}
                      onChange={(e) => setChAutoInvoice(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="text-xs font-semibold text-slate-800">
                        Auto-Create GST Invoice
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Bill &amp; deduct stock on pickup
                      </div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={chAutoStockSync}
                      onChange={(e) => setChAutoStockSync(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="text-xs font-semibold text-slate-800">
                        Auto Stock-Out Sync
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Pause dishes when ingredients hit 0
                      </div>
                    </div>
                  </label>
                </div>

                {isAdmin && (
                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={busyKey === 'save-config'}
                      className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
                    >
                      {busyKey === 'save-config'
                        ? 'Saving...'
                        : `Save ${CHANNEL_META[selectedChannel].short} Settings`}
                    </button>
                  </div>
                )}
              </form>
            </div>

            {/* Right: Webhook Endpoint & Secret */}
            <div className="xl:col-span-5">
              <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h2 className="font-display text-base font-bold text-slate-900">
                    {CHANNEL_META[selectedChannel].label} Webhook
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Configure this POST endpoint and signing secret in your aggregator portal.
                  </p>
                </div>

                <div>
                  <div className="text-xs font-medium text-slate-700 mb-1.5">Webhook POST URL</div>
                  <div className="flex items-center gap-2">
                    <input
                      readOnly
                      value={fullWebhookUrl}
                      className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-700"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopy('webhook-url', fullWebhookUrl)}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-50"
                    >
                      {copiedKey === 'webhook-url' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === 'webhook-url' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-medium text-slate-700">Signing Secret</span>
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={busyKey === 'rotate-secret'}
                        onClick={() => void handleRotateChannelSecret()}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {busyKey === 'rotate-secret' ? 'Rotating...' : 'Rotate Secret'}
                      </button>
                    )}
                  </div>

                  {revealedSecretForChannel ? (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md space-y-2">
                      <div className="text-[11px] font-semibold text-emerald-800">
                        One-time new webhook secret (store safely now):
                      </div>
                      <div className="flex items-center gap-2">
                        <code className="flex-1 text-xs font-mono text-emerald-950 break-all">
                          {revealedSecretForChannel}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopy('secret', revealedSecretForChannel)}
                          className="px-2.5 py-1 text-xs font-medium bg-white border border-emerald-300 rounded hover:bg-emerald-100"
                        >
                          {copiedKey === 'secret' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-600">
                      {activeChannelCfg.maskedWebhookSecret || 'Not configured'}
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-medium text-slate-700">
                      Sample JSON (`X-Webhook-Secret` / `X-Webhook-Signature`)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('payload', sampleWebhookPayload)}
                      className="text-xs font-medium text-blue-600 hover:text-blue-700"
                    >
                      {copiedKey === 'payload' ? 'Copied' : 'Copy JSON'}
                    </button>
                  </div>
                  <pre className="p-3 bg-slate-900 text-slate-100 text-[11px] font-mono rounded-md overflow-x-auto max-h-48">
                    {sampleWebhookPayload}
                  </pre>
                </div>
              </div>
            </div>
          </div>

          {/* Sync Activity Logs */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Sync &amp; Webhook Activity
                </h3>
                <span className="text-xs text-slate-500">
                  {filteredSyncLogs.length} recent event(s)
                </span>
              </div>
              <select
                value={logChannelFilter}
                onChange={(e) => setLogChannelFilter(e.target.value as ChannelFilter)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
              >
                <option value="all">All Channels</option>
                {ALL_CHANNELS.map((ch) => (
                  <option key={ch} value={ch}>
                    {CHANNEL_META[ch].label}
                  </option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Channel</th>
                    <th className="py-3 px-4">Direction</th>
                    <th className="py-3 px-4">Event</th>
                    <th className="py-3 px-4">Summary</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSyncLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No sync events recorded yet.
                      </td>
                    </tr>
                  ) : (
                    filteredSyncLogs.map((log) => {
                      const ch = log.channel ?? 'zomato';
                      return (
                        <tr key={log.id} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-4 font-semibold text-slate-700 whitespace-nowrap">
                            {CHANNEL_META[ch].short}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            {log.direction === 'inbound_webhook' ? (
                              <span className="inline-flex items-center gap-1 text-blue-700 font-medium">
                                <ArrowDownLeft className="w-3.5 h-3.5" />
                                Inbound
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-slate-600 font-medium">
                                <ArrowUpRight className="w-3.5 h-3.5" />
                                Outbound
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                            {log.eventType}
                          </td>
                          <td className="py-2.5 px-4 text-slate-800">
                            <div>{log.summary}</div>
                            {log.payloadPreview && (
                              <div className="text-[11px] font-mono text-slate-400 truncate max-w-xl">
                                {log.payloadPreview}
                              </div>
                            )}
                          </td>
                          <td
                            className={`py-2.5 px-4 whitespace-nowrap font-medium ${
                              log.status === 'success' ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {log.status === 'success' ? 'Success' : 'Failed'}
                          </td>
                          <td className="py-2.5 px-4 text-right text-slate-500 whitespace-nowrap font-mono">
                            {new Date(log.createdAt).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* REJECT ORDER MODAL */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-md">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                Reject {CHANNEL_META[rejectTarget.channel ?? 'zomato'].short} Order{' '}
                {rejectTarget.displayOrderNumber}
              </h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">Reason for rejection</div>
                <div className="grid grid-cols-1 gap-1.5">
                  {REJECT_REASONS.map((reason) => (
                    <label
                      key={reason}
                      className={`flex items-center gap-2.5 px-3 py-2 text-xs border rounded-md cursor-pointer ${
                        rejectPreset === reason
                          ? 'border-red-400 bg-red-50 text-red-900 font-medium'
                          : 'border-slate-200 text-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="reject-reason"
                        checked={rejectPreset === reason}
                        onChange={() => setRejectPreset(reason)}
                      />
                      <span>{reason}</span>
                    </label>
                  ))}
                </div>
              </div>

              {rejectPreset === 'Other reason' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Custom Rejection Note
                  </label>
                  <input
                    type="text"
                    value={rejectCustomNote}
                    onChange={(e) => setRejectCustomNote(e.target.value)}
                    placeholder="Enter reason..."
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyKey === `order-${rejectTarget.id}`}
                  onClick={() => {
                    const finalReason =
                      rejectPreset === 'Other reason'
                        ? rejectCustomNote.trim() || 'Rejected by restaurant'
                        : rejectPreset;
                    void handleOrderTransition(rejectTarget, 'rejected', {
                      rejectionReason: finalReason,
                    });
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-md"
                >
                  Confirm Rejection
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BULK MENU & PRICE PUSH MODAL */}
      {bulkPushOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-md">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                Bulk Push Menu &amp; Channel Pricing
              </h3>
              <button
                type="button"
                onClick={() => setBulkPushOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleBulkPushSubmit(e)} className="p-5 space-y-4">
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2">Target Channels</div>
                <div className="grid grid-cols-2 gap-2">
                  {ALL_CHANNELS.map((ch) => {
                    const checked = bulkChannels.includes(ch);
                    return (
                      <label
                        key={ch}
                        className={`flex items-center gap-2 px-3 py-2 text-xs border rounded-md cursor-pointer ${
                          checked
                            ? 'border-slate-900 bg-slate-50 text-slate-900 font-semibold'
                            : 'border-slate-200 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setBulkChannels((prev) => Array.from(new Set([...prev, ch])));
                            } else {
                              setBulkChannels((prev) => prev.filter((item) => item !== ch));
                            }
                          }}
                        />
                        <span>{CHANNEL_META[ch].label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Aggregator Price Markup (%) over OS Base Price
                </label>
                <input
                  type="number"
                  step="1"
                  min="-50"
                  max="100"
                  value={bulkMarkup}
                  onChange={(e) => setBulkMarkup(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Example: Enter 15 to apply a +15% markup over dine-in POS menu prices.
                </p>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bulkSyncAvailability}
                  onChange={(e) => setBulkSyncAvailability(e.target.checked)}
                />
                <span>Also push current OS item availability (In Stock / Snoozed)</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBulkPushOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyKey === 'bulk-push'}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md"
                >
                  {busyKey === 'bulk-push' ? 'Pushing...' : 'Push Menu & Prices'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RECONCILE ORDER MODAL */}
      {reconTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-md">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                Reconcile Payout · {reconTarget.displayOrderNumber}
              </h3>
              <button
                type="button"
                onClick={() => setReconTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleConfirmReconcile(e)} className="p-5 space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">Gross Order Value:</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatINR(reconTarget.grandTotalPaise)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Commission + 18% GST:</span>
                  <span className="font-mono text-slate-700">
                    -
                    {formatINR(
                      (reconTarget.commissionPaise ?? 0) + (reconTarget.commissionGstPaise ?? 0)
                    )}
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-slate-200 font-semibold">
                  <span className="text-slate-700">Expected Net Payout:</span>
                  <span className="font-mono text-emerald-700">
                    {formatINR(
                      reconTarget.netPayoutPaise ??
                        Math.max(
                          0,
                          reconTarget.grandTotalPaise -
                            (reconTarget.commissionPaise ?? 0) -
                            (reconTarget.commissionGstPaise ?? 0)
                        )
                    )}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Actual Bank Settled Amount (₹)
                </label>
                <div className="relative">
                  <IndianRupee className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={reconSettledRupees}
                    onChange={(e) => setReconSettledRupees(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 text-sm font-mono border border-slate-200 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bank UTR / Settlement Reference
                </label>
                <input
                  type="text"
                  value={reconRef}
                  onChange={(e) => setReconRef(e.target.value)}
                  placeholder="e.g., UTR-44881290"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReconTarget(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyKey === `recon-${reconTarget.id}`}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md"
                >
                  {busyKey === `recon-${reconTarget.id}` ? 'Saving...' : 'Save Settlement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AGGREGATOR PAYOUT CSV IMPORT MODAL */}
      {csvImportOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl shadow-md max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Import Aggregator Payout CSV
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Match bank settlements, catch commission variances, and detect cancelled/refunded order mismatches.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCsvImportOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-slate-50 rounded-md">
                <div className="text-xs text-slate-700">
                  Upload Zomato/Swiggy payout CSV (`External Order ID`, `Channel`, `Order Status`, `Settled Amount (INR)`, `UTR Reference`)
                </div>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Choose CSV File</span>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleCsvFileSelected}
                    className="hidden"
                  />
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Or Paste CSV Content
                </label>
                <textarea
                  rows={4}
                  value={csvRawText}
                  onChange={(e) => {
                    const txt = e.target.value;
                    setCsvRawText(txt);
                    setCsvParsedRows(parsePayoutCsvText(txt));
                    setCsvImportResult(null);
                  }}
                  placeholder={'External Order ID,Channel,Order Status,Settled Amount (INR),UTR Reference\nZOM-IND-400101,Zomato,Delivered,412.50,UTR-908120'}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-md focus:outline-none focus:border-slate-900"
                />
                <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  {csvParsedRows.length} row(s) detected ready for reconciliation.
                </div>
              </div>

              {csvImportResult && (
                <div className="space-y-3 border-t border-slate-200 pt-4">
                  <div className="grid grid-cols-4 divide-x divide-slate-200 text-center bg-slate-50 rounded-md py-3 text-xs">
                    <div className="px-2">
                      <div className="text-slate-500">Matched</div>
                      <div className="font-mono text-base font-bold text-emerald-700 tabular-nums">
                        {csvImportResult.matchedCount}
                      </div>
                    </div>
                    <div className="px-2">
                      <div className="text-slate-500">Variance</div>
                      <div className="font-mono text-base font-bold text-red-600 tabular-nums">
                        {csvImportResult.discrepancyCount}
                      </div>
                    </div>
                    <div className="px-2">
                      <div className="text-slate-500">Status Mismatch</div>
                      <div className="font-mono text-base font-bold text-amber-700 tabular-nums">
                        {csvImportResult.statusMismatchCount}
                      </div>
                    </div>
                    <div className="px-2">
                      <div className="text-slate-500">Not Found</div>
                      <div className="font-mono text-base font-bold text-slate-600 tabular-nums">
                        {csvImportResult.notFoundCount}
                      </div>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-md overflow-x-auto max-h-56">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                          <th className="py-2.5 px-3">Order Ref</th>
                          <th className="py-2.5 px-3">Outcome</th>
                          <th className="py-2.5 px-3 text-right">Expected</th>
                          <th className="py-2.5 px-3 text-right">Settled</th>
                          <th className="py-2.5 px-3">Audit Note</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {csvImportResult.results.map((r, idx) => (
                          <tr key={`${r.orderRef}-${idx}`}>
                            <td className="py-2 px-3 font-mono font-medium text-slate-900">
                              {r.displayOrderNumber || r.orderRef}
                            </td>
                            <td
                              className={`py-2 px-3 font-medium ${
                                r.outcome === 'matched'
                                  ? 'text-emerald-700'
                                  : r.outcome === 'not_found'
                                    ? 'text-slate-500'
                                    : 'text-red-700'
                              }`}
                            >
                              {r.outcome.replace(/_/g, ' ')}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                              {r.expectedNetPaise !== null ? formatINR(r.expectedNetPaise) : '—'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                              {formatINR(r.settledAmountPaise)}
                            </td>
                            <td className="py-2 px-3 text-slate-600">{r.note}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCsvImportOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'csv-import' || csvParsedRows.length === 0}
                  onClick={() => void handleRunPayoutCsvImport()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md"
                >
                  {busyKey === 'csv-import' ? 'Reconciling...' : 'Run Auto-Reconciliation'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TIMED DISABLE / SNOOZE MODAL */}
      {snoozeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-md">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                Snooze on OS &amp; Online Channels
              </h3>
              <button
                type="button"
                onClick={() => setSnoozeTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleConfirmSnooze(e)} className="p-5 space-y-4">
              <div className="text-xs text-slate-600">
                Pause <strong>{snoozeTarget.zomatoItemName}</strong> across Zomato, Swiggy, ONDC,
                and your linked OS menu item.
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['1h', 'For 1 Hour'],
                    ['2h', 'For 2 Hours'],
                    ['4h', 'For 4 Hours'],
                    ['midnight', 'Until Midnight'],
                    ['indefinite', 'Until Re-enabled'],
                    ['custom', 'Custom Date & Time'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setSnoozePreset(val)}
                    className={`px-3 py-2 text-xs font-medium border rounded-md text-left ${
                      snoozePreset === val
                        ? 'border-slate-900 bg-slate-50 text-slate-900 font-semibold'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {snoozePreset === 'custom' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Auto Re-enable At
                  </label>
                  <input
                    type="datetime-local"
                    value={snoozeCustomDatetime}
                    onChange={(e) => setSnoozeCustomDatetime(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason (Optional)
                </label>
                <input
                  type="text"
                  value={snoozeReason}
                  onChange={(e) => setSnoozeReason(e.target.value)}
                  placeholder="e.g., Fresh batch prepping, out of paneer"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSnoozeTarget(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyKey === `sync-${snoozeTarget.id}`}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md"
                >
                  Confirm &amp; Sync
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD / EDIT MAPPING MODAL */}
      {mappingModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-md">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editingMapping ? 'Edit Online Menu Mapping' : 'Add Online Menu Item'}
              </h3>
              <button
                type="button"
                onClick={() => setMappingModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveMapping(e)} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Link to OS Menu Item
                </label>
                <select
                  value={mapMenuItemId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setMapMenuItemId(nextId);
                    const found = menuItemsById.get(nextId);
                    if (found && !editingMapping && !mapZomatoName) {
                      setMapZomatoName(found.name);
                      setMapZomatoPrice(paiseToRupeeString(found.pricePaise));
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
                >
                  <option value="">— Unmapped —</option>
                  {safeMenuItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({formatINR(item.pricePaise)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Aggregator Item ID
                  </label>
                  <input
                    type="text"
                    required
                    value={mapZomatoId}
                    onChange={(e) => setMapZomatoId(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Base Online Price (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={mapZomatoPrice}
                    onChange={(e) => setMapZomatoPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Online Dish Name
                </label>
                <input
                  type="text"
                  required
                  value={mapZomatoName}
                  onChange={(e) => setMapZomatoName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Online Category
                </label>
                <input
                  type="text"
                  value={mapZomatoCategory}
                  onChange={(e) => setMapZomatoCategory(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mapSyncEnabled}
                  onChange={(e) => setMapSyncEnabled(e.target.checked)}
                />
                <span>
                  Sync OS stock status, timed snoozes, and deletions across all channels
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMappingModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyKey === 'save-mapping'}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md"
                >
                  {busyKey === 'save-mapping' ? 'Saving...' : 'Save Mapping'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CONFIRM */}
      <ConfirmDialog
        open={Boolean(deleteMappingTarget)}
        title="Remove Online Menu Mapping"
        message={
          deleteMappingTarget
            ? `Remove "${deleteMappingTarget.zomatoItemName}" (${deleteMappingTarget.zomatoItemId}) from online order sync? Your RestaurantOS menu item will remain intact.`
            : ''
        }
        confirmLabel="Remove Mapping"
        danger={true}
        busy={busyKey === 'delete-mapping'}
        onCancel={() => setDeleteMappingTarget(null)}
        onConfirm={() => void handleDeleteMappingConfirm()}
      />
    </div>
  );
}
