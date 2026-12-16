import {
  CheckCircle2,
  ChefHat,
  Clock,
  Layers,
  Minus,
  Plus,
  Printer,
  Radio,
  RefreshCw,
  Search,
  ShoppingBag,
  Truck,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type {
  KitchenStation,
  KotOrder,
  KotStatus,
  MenuItem,
  OrderType,
  TableSummary,
  UserRole,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';
import { VegMarker } from './DishVisual.tsx';
import { LiveKitchenSyncPage } from './LiveKitchenSyncPage.tsx';

interface KitchenManagementPageProps {
  userRole: UserRole;
  workspaceTitle: string;
  defaultEmail?: string;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

type KitchenTab = 'kds' | 'stations' | 'firebase';

const STATUS_LABELS: Record<KotStatus, string> = {
  pending: 'Pending',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Served',
};

const STATUS_TEXT_CLASS: Record<KotStatus, string> = {
  pending: 'text-amber-700',
  preparing: 'text-blue-700',
  ready: 'text-emerald-700',
  served: 'text-slate-500',
};

const NEXT_KOT_STATUS: Record<KotStatus, KotStatus | null> = {
  pending: 'preparing',
  preparing: 'ready',
  ready: 'served',
  served: null,
};

const NEXT_KOT_ACTION_LABEL: Record<KotStatus, string | null> = {
  pending: 'Start Preparing',
  preparing: 'Mark Ready',
  ready: 'Mark Served',
  served: null,
};

function formatElapsedTime(iso: string, nowMs: number): string {
  const createdMs = new Date(iso).getTime();
  if (!Number.isFinite(createdMs)) return 'Just now';
  const diffMin = Math.max(0, Math.floor((nowMs - createdMs) / 60000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  const remMin = diffMin % 60;
  return `${hrs}h ${remMin}m ago`;
}

function formatChannelLabel(kot: KotOrder): string {
  if (kot.orderType === 'dine_in') {
    return kot.tableLabel ? `Dine-In · ${kot.tableLabel}` : 'Dine-In';
  }
  if (kot.orderType === 'delivery') return 'Delivery';
  return 'Takeaway';
}

export function KitchenManagementPage({
  userRole,
  workspaceTitle,
  defaultEmail,
  onSuccess,
  onError,
}: KitchenManagementPageProps) {
  const [activeTab, setActiveTab] = useState<KitchenTab>('kds');

  // KDS & Stations data
  const [stations, setStations] = useState<KitchenStation[]>([]);
  const [kots, setKots] = useState<KotOrder[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatingKotId, setUpdatingKotId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Filters
  const [stationFilter, setStationFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | KotStatus>('active');

  // Manual KOT Modal
  const [newKotOpen, setNewKotOpen] = useState(false);
  const [kotOrderType, setKotOrderType] = useState<OrderType>('dine_in');
  const [kotTableNumber, setKotTableNumber] = useState<number>(1);
  const [kotCustomerName, setKotCustomerName] = useState('');
  const [kotNotes, setKotNotes] = useState('');
  const [kotSearch, setKotSearch] = useState('');
  const [kotSelectedItems, setKotSelectedItems] = useState<
    Array<{ menuItem: MenuItem; quantity: number }>
  >([]);
  const [creatingKot, setCreatingKot] = useState(false);

  // Print KOT Modal
  const [printKot, setPrintKot] = useState<KotOrder | null>(null);

  // Stations Management State
  const [newStationName, setNewStationName] = useState('');
  const [newStationDesc, setNewStationDesc] = useState('');
  const [creatingStation, setCreatingStation] = useState(false);
  const [togglingStationId, setTogglingStationId] = useState<string | null>(null);

  const loadKitchenData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const [kotData, itemsList, tableList] = await Promise.all([
          api.kitchen.listKots(),
          api.menuItems.list(),
          api.tables.list(),
        ]);
        setStations(kotData.stations);
        setKots(kotData.kots);
        setMenuItems(itemsList);
        setTables(tableList);
      } catch (err) {
        if (!silent) {
          onError(err instanceof ApiError ? err.message : 'Failed to load kitchen queue.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onError]
  );

  useEffect(() => {
    void loadKitchenData(false);
  }, [loadKitchenData]);

  // Auto-poll KDS every 10s when on KDS tab
  useEffect(() => {
    if (activeTab !== 'kds') return;
    const pollId = window.setInterval(() => {
      void loadKitchenData(true);
    }, 10000);
    const clockId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => {
      window.clearInterval(pollId);
      window.clearInterval(clockId);
    };
  }, [activeTab, loadKitchenData]);

  const activeStations = useMemo(
    () => stations.filter((st) => st.isActive),
    [stations]
  );

  const statusCounts = useMemo(() => {
    const counts = { active: 0, pending: 0, preparing: 0, ready: 0, served: 0 };
    for (const kot of kots) {
      counts[kot.status] += 1;
      if (kot.status !== 'served') counts.active += 1;
    }
    return counts;
  }, [kots]);

  const filteredKots = useMemo(() => {
    return kots.filter((kot) => {
      if (statusFilter === 'active' && kot.status === 'served') return false;
      if (statusFilter !== 'active' && statusFilter !== 'all' && kot.status !== statusFilter) {
        return false;
      }
      if (stationFilter !== 'all') {
        const hasStationItem = kot.items.some((item) => item.stationId === stationFilter);
        if (!hasStationItem) return false;
      }
      return true;
    });
  }, [kots, statusFilter, stationFilter]);

  const stationItemCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of menuItems) {
      if (item.kitchenStationId) {
        map.set(item.kitchenStationId, (map.get(item.kitchenStationId) ?? 0) + 1);
      }
    }
    return map;
  }, [menuItems]);

  const filteredManualMenu = useMemo(() => {
    const q = kotSearch.trim().toLowerCase();
    return menuItems.filter((m) => {
      if (!m.isActive || !m.isAvailable) return false;
      if (q && !m.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [menuItems, kotSearch]);

  async function handleAdvanceStatus(kot: KotOrder) {
    const next = NEXT_KOT_STATUS[kot.status];
    if (!next || updatingKotId) return;
    setUpdatingKotId(kot.id);
    try {
      const updated = await api.kitchen.updateKotStatus(kot.id, next);
      setKots((prev) => prev.map((k) => (k.id === updated.id ? updated : k)));
      onSuccess(`${updated.kotNumber} marked as ${STATUS_LABELS[updated.status]}.`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update KOT status.');
    } finally {
      setUpdatingKotId(null);
    }
  }

  function addManualKotItem(item: MenuItem) {
    setKotSelectedItems((prev) => {
      const idx = prev.findIndex((p) => p.menuItem.id === item.id);
      if (idx >= 0) {
        return prev.map((p, i) => (i === idx ? { ...p, quantity: p.quantity + 1 } : p));
      }
      return [...prev, { menuItem: item, quantity: 1 }];
    });
  }

  function updateManualKotQty(menuItemId: string, delta: number) {
    setKotSelectedItems((prev) =>
      prev
        .map((p) => (p.menuItem.id === menuItemId ? { ...p, quantity: p.quantity + delta } : p))
        .filter((p) => p.quantity > 0)
    );
  }

  async function handleCreateManualKot(e: FormEvent) {
    e.preventDefault();
    if (kotSelectedItems.length === 0 || creatingKot) {
      onError('Select at least one dish to generate a KOT.');
      return;
    }
    setCreatingKot(true);
    try {
      const created = await api.kitchen.createKot({
        orderType: kotOrderType,
        tableNumber: kotOrderType === 'dine_in' && tables.length > 0 ? kotTableNumber : null,
        customerName: kotCustomerName.trim() || undefined,
        notes: kotNotes.trim() || undefined,
        items: kotSelectedItems.map((entry) => ({
          menuItemId: entry.menuItem.id,
          quantity: entry.quantity,
        })),
      });
      setKots((prev) => [created, ...prev]);
      setNewKotOpen(false);
      setKotSelectedItems([]);
      setKotCustomerName('');
      setKotNotes('');
      setKotSearch('');
      onSuccess(`KOT ${created.kotNumber} sent to Kitchen Display.`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to create KOT.');
    } finally {
      setCreatingKot(false);
    }
  }

  async function handleCreateStation(e: FormEvent) {
    e.preventDefault();
    if (!newStationName.trim() || creatingStation) return;
    setCreatingStation(true);
    try {
      const created = await api.kitchen.createStation({
        name: newStationName.trim(),
        description: newStationDesc.trim(),
      });
      setStations((prev) => [...prev, created]);
      setNewStationName('');
      setNewStationDesc('');
      onSuccess(`Station "${created.name}" created.`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to create kitchen station.');
    } finally {
      setCreatingStation(false);
    }
  }

  async function handleToggleStation(station: KitchenStation) {
    if (togglingStationId) return;
    setTogglingStationId(station.id);
    try {
      const updated = await api.kitchen.updateStation(station.id, {
        isActive: !station.isActive,
      });
      setStations((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      onSuccess(`Station "${updated.name}" is now ${updated.isActive ? 'active' : 'inactive'}.`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update station.');
    } finally {
      setTogglingStationId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Top Tab Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 [text-wrap:balance]">
            Kitchen Management &amp; KDS
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            KOT ticket queue, station routing, preparation status tracking, and live kitchen sync.
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center p-1 bg-slate-200/70 rounded-lg gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('kds')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'kds'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <ChefHat className="w-3.5 h-3.5" />
            Kitchen Display (KDS)
            {statusCounts.active > 0 && (
              <span className="font-mono tabular-nums opacity-85">({statusCounts.active})</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('stations')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'stations'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Kitchen Stations ({activeStations.length})
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('firebase')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'firebase'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            Live Firebase Sync
          </button>
        </div>
      </div>

      {/* TAB 1: KITCHEN DISPLAY SYSTEM (KDS) */}
      {activeTab === 'kds' && (
        <div className="space-y-5">
          {/* Unified 5-Column Status KPI Filter Strip */}
          <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
            {(
              [
                { id: 'active', label: 'Active Queue', count: statusCounts.active },
                { id: 'pending', label: 'Pending', count: statusCounts.pending },
                { id: 'preparing', label: 'Preparing', count: statusCounts.preparing },
                { id: 'ready', label: 'Ready to Serve', count: statusCounts.ready },
                { id: 'served', label: 'Served History', count: statusCounts.served },
              ] as const
            ).map((card) => {
              const isSelected = statusFilter === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => setStatusFilter(card.id)}
                  className={`text-left p-4 transition-colors border-b-2 ${
                    isSelected
                      ? 'bg-slate-50/80 border-b-blue-600'
                      : 'border-b-transparent hover:bg-slate-50/50'
                  }`}
                >
                  <div
                    className={`text-xs font-medium ${
                      isSelected ? 'text-blue-700 font-semibold' : 'text-slate-500'
                    }`}
                  >
                    {card.label}
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {card.count}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Station Filter + Actions Toolbar */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setStationFilter('all')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  stationFilter === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                All Stations
              </button>
              {activeStations.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStationFilter(st.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    stationFilter === st.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {st.name}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 hidden sm:inline">
                Auto-refreshes every 10s
              </span>
              <button
                type="button"
                onClick={() => void loadKitchenData(true)}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => setNewKotOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                New Manual KOT
              </button>
            </div>
          </div>

          {/* KOT Tickets Grid */}
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="bg-white border border-slate-200 rounded-lg p-5 h-52"
                />
              ))}
            </div>
          ) : filteredKots.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
              <ChefHat className="w-10 h-10 text-slate-300 mx-auto" />
              <h3 className="mt-3 font-display text-sm font-semibold text-slate-900">
                No KOT tickets match the current view
              </h3>
              <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
                Send a KOT from POS Billing or click &ldquo;New Manual KOT&rdquo; to dispatch a
                kitchen ticket.
              </p>
              <div className="mt-4 flex justify-center gap-2">
                {statusFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all');
                      setStationFilter('all');
                    }}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                  >
                    Show All KOTs
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setNewKotOpen(true)}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                >
                  New Manual KOT
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredKots.map((kot) => {
                const nextLabel = NEXT_KOT_ACTION_LABEL[kot.status];
                const isBusy = updatingKotId === kot.id;
                const totalQty = kot.items.reduce((sum, i) => sum + i.quantity, 0);

                return (
                  <div
                    key={kot.id}
                    className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-3.5"
                  >
                    <div className="space-y-3">
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold text-slate-900">
                              {kot.kotNumber}
                            </span>
                            <span className="text-xs font-medium text-slate-600 truncate">
                              · {formatChannelLabel(kot)}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {formatElapsedTime(kot.createdAt, nowMs)}
                            </span>
                            <span>· {totalQty} items</span>
                            {kot.customerName && <span>· {kot.customerName}</span>}
                          </div>
                        </div>

                        <span
                          className={`text-xs font-semibold shrink-0 whitespace-nowrap ${
                            STATUS_TEXT_CLASS[kot.status]
                          }`}
                        >
                          {STATUS_LABELS[kot.status]}
                        </span>
                      </div>

                      {/* Ticket Items */}
                      <div className="divide-y divide-slate-100">
                        {kot.items.map((item) => {
                          const matchesStation =
                            stationFilter === 'all' || item.stationId === stationFilter;
                          return (
                            <div
                              key={item.id}
                              className={`py-2 flex items-start justify-between gap-2 ${
                                matchesStation ? '' : 'opacity-45'
                              }`}
                            >
                              <div className="min-w-0 flex items-start gap-2">
                                <div className="mt-1 shrink-0">
                                  <VegMarker foodType={item.foodType} />
                                </div>
                                <div className="min-w-0">
                                  <div className="text-sm font-semibold text-slate-900 leading-snug">
                                    {item.itemName}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    Station: {item.stationName}
                                    {item.notes ? ` · ${item.notes}` : ''}
                                  </div>
                                </div>
                              </div>
                              <span className="font-mono text-sm font-bold text-slate-900 tabular-nums shrink-0">
                                ×{item.quantity}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      {kot.notes && (
                        <div className="px-3 py-2 rounded bg-amber-50/70 border border-amber-200 text-xs text-amber-900">
                          Note: {kot.notes}
                        </div>
                      )}
                    </div>

                    {/* Card Footer */}
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setPrintKot(kot)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Print KOT
                      </button>

                      {nextLabel ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAdvanceStatus(kot)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {isBusy ? 'Updating...' : nextLabel}
                        </button>
                      ) : (
                        <span className="text-xs font-medium text-slate-500">
                          Completed · {kot.createdByName}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: KITCHEN STATIONS */}
      {activeTab === 'stations' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Stations Directory */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Configured Kitchen Stations
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Separate counters for Tandoor, Pizza/Bakery, Beverages, and Main Kitchen. Assign
                stations inside Menu Items.
              </p>
            </div>

            {stations.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No kitchen stations configured yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                      <th className="py-3 px-5">Station Name</th>
                      <th className="py-3 px-4">Description</th>
                      <th className="py-3 px-4 text-right">Menu Items</th>
                      <th className="py-3 px-4">Status</th>
                      {userRole === 'admin' && <th className="py-3 px-5 text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stations.map((st) => (
                      <tr key={st.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-5 font-semibold text-slate-900 whitespace-nowrap">
                          {st.name}
                          {st.isDefault && (
                            <span className="ml-2 text-[11px] font-medium text-blue-700">
                              · Default
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {st.description || '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-slate-800 tabular-nums">
                          {stationItemCounts.get(st.id) ?? 0}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs">
                          <span
                            className={`font-semibold ${
                              st.isActive ? 'text-emerald-700' : 'text-slate-500'
                            }`}
                          >
                            {st.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        {userRole === 'admin' && (
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={togglingStationId === st.id}
                              onClick={() => void handleToggleStation(st)}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-50"
                            >
                              {st.isActive ? 'Disable' : 'Enable'}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Add Kitchen Station Form */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="font-display text-base font-bold text-slate-900">
              Add Kitchen Station
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Create specialized prep counters so KOTs split cleanly by section.
            </p>

            {userRole !== 'admin' ? (
              <div className="mt-4 p-3 rounded bg-slate-50 border border-slate-200 text-xs text-slate-600">
                Only a Restaurant Admin can add or modify kitchen stations.
              </div>
            ) : (
              <form onSubmit={handleCreateStation} className="mt-4 space-y-3.5">
                <div>
                  <label
                    htmlFor="station-name"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Station Name *
                  </label>
                  <input
                    id="station-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={60}
                    value={newStationName}
                    onChange={(e) => setNewStationName(e.target.value)}
                    placeholder="e.g., Dessert & Chaat Counter"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="station-desc"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Description / Dishes Handled
                  </label>
                  <textarea
                    id="station-desc"
                    rows={2}
                    maxLength={140}
                    value={newStationDesc}
                    onChange={(e) => setNewStationDesc(e.target.value)}
                    placeholder="e.g., Cold desserts, gulab jamun & chaats"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <button
                  type="submit"
                  disabled={creatingStation}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-md disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {creatingStation ? 'Creating...' : 'Create Kitchen Station'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: LIVE FIREBASE SYNC */}
      {activeTab === 'firebase' && (
        <LiveKitchenSyncPage
          workspaceTitle={workspaceTitle}
          defaultEmail={defaultEmail}
          onSuccess={onSuccess}
          onError={onError}
        />
      )}

      {/* New Manual KOT Modal */}
      {newKotOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden my-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                Create Manual Kitchen Order Ticket (KOT)
              </h2>
              <button
                type="button"
                onClick={() => setNewKotOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateManualKot} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1">Order Type</span>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md">
                    {(
                      [
                        { id: 'dine_in', label: 'Dine-In', icon: UtensilsCrossed },
                        { id: 'takeaway', label: 'Takeaway', icon: ShoppingBag },
                        { id: 'delivery', label: 'Delivery', icon: Truck },
                      ] as const
                    ).map(({ id, label, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setKotOrderType(id)}
                        className={`flex flex-col items-center justify-center py-1.5 px-1 rounded text-[11px] font-semibold transition-colors ${
                          kotOrderType === id
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-700 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 mb-0.5" />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {kotOrderType === 'dine_in' && tables.length > 0 && (
                  <div>
                    <label
                      htmlFor="kot-table"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Table
                    </label>
                    <select
                      id="kot-table"
                      value={kotTableNumber}
                      onChange={(e) => setKotTableNumber(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      {tables.map((t) => (
                        <option key={t.tableNumber} value={t.tableNumber}>
                          {t.tableLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="kot-customer"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Guest Name (optional)
                  </label>
                  <input
                    id="kot-customer"
                    type="text"
                    value={kotCustomerName}
                    onChange={(e) => setKotCustomerName(e.target.value)}
                    placeholder="Walk-in / Rider"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              {/* Dish Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="border border-slate-200 rounded-lg overflow-hidden flex flex-col">
                  <div className="p-2.5 border-b border-slate-200 bg-slate-50">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={kotSearch}
                        onChange={(e) => setKotSearch(e.target.value)}
                        placeholder="Search dishes to add..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 pos-scroll">
                    {filteredManualMenu.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => addManualKotItem(item)}
                        className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <VegMarker foodType={item.foodType} />
                          <span className="text-xs font-medium text-slate-900 truncate">
                            {item.name}
                          </span>
                        </div>
                        <span className="text-xs font-semibold text-blue-600 shrink-0">+ Add</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-lg overflow-hidden flex flex-col">
                  <div className="px-3 py-2.5 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                    Selected KOT Items ({kotSelectedItems.reduce((s, i) => s + i.quantity, 0)})
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 pos-scroll flex-1">
                    {kotSelectedItems.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-400">
                        Tap dishes on the left to add them to this KOT.
                      </div>
                    ) : (
                      kotSelectedItems.map((entry) => (
                        <div
                          key={entry.menuItem.id}
                          className="px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <span className="text-xs font-medium text-slate-900 truncate">
                            {entry.menuItem.name}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => updateManualKotQty(entry.menuItem.id, -1)}
                              className="w-6 h-6 flex items-center justify-center rounded border border-slate-300 text-slate-700 hover:bg-slate-100"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-5 text-center font-mono text-xs font-bold tabular-nums">
                              {entry.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateManualKotQty(entry.menuItem.id, 1)}
                              className="w-6 h-6 flex items-center justify-center rounded border border-slate-300 text-slate-700 hover:bg-slate-100"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="kot-notes" className="block text-xs font-medium text-slate-700 mb-1">
                  Chef Instructions / Notes
                </label>
                <input
                  id="kot-notes"
                  type="text"
                  maxLength={200}
                  value={kotNotes}
                  onChange={(e) => setKotNotes(e.target.value)}
                  placeholder="e.g., Less spicy, no onion, pack separately..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setNewKotOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingKot || kotSelectedItems.length === 0}
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
                >
                  {creatingKot ? 'Sending...' : 'Dispatch KOT'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable 80mm KOT Ticket Modal */}
      {printKot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-md overflow-hidden max-w-sm w-full">
            <div className="no-print flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
              <span className="font-display text-sm font-bold text-slate-900">
                Print KOT Slip ({printKot.kotNumber})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => setPrintKot(null)}
                  className="p-1 text-slate-500 hover:text-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 bg-slate-100 flex justify-center">
              <div
                id="printable-invoice-root"
                data-print-format="thermal"
                className="w-[300px] bg-white border border-slate-300 p-4 text-slate-900 font-mono text-xs"
              >
                <div className="text-center pb-2.5 border-b border-dashed border-slate-400">
                  <div className="font-bold text-sm">KITCHEN ORDER TICKET</div>
                  <div className="text-[11px] mt-0.5">{workspaceTitle}</div>
                </div>
                <div className="py-2 border-b border-dashed border-slate-400 space-y-0.5 text-[11px]">
                  <div className="flex justify-between font-bold">
                    <span>{printKot.kotNumber}</span>
                    <span>{formatChannelLabel(printKot)}</span>
                  </div>
                  <div>
                    Time:{' '}
                    {new Date(printKot.createdAt).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                  {printKot.customerName && <div>Guest: {printKot.customerName}</div>}
                  <div>Steward: {printKot.createdByName}</div>
                </div>

                <table className="w-full my-2 text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-dashed border-slate-400 text-left">
                      <th className="py-1 font-bold">Item &amp; Station</th>
                      <th className="py-1 font-bold text-right">Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printKot.items.map((item) => (
                      <tr key={item.id} className="border-b border-dotted border-slate-200">
                        <td className="py-1.5 pr-2">
                          <div className="font-bold">{item.itemName}</div>
                          <div className="text-[10px] text-slate-600">{item.stationName}</div>
                        </td>
                        <td className="py-1.5 text-right font-bold tabular-nums align-top">
                          ×{item.quantity}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {printKot.notes && (
                  <div className="pt-2 border-t border-dashed border-slate-400 text-[11px]">
                    <span className="font-bold">Notes:</span> {printKot.notes}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
