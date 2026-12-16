import {
  Banknote,
  ChefHat,
  CreditCard,
  LayoutGrid,
  Lock,
  MapPin,
  Minus,
  Plus,
  Power,
  Printer,
  RefreshCw,
  Search,
  ShoppingBag,
  Smartphone,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  calculateBillTotals,
  formatBps,
  formatINR,
  rupeesToPaise,
} from '../../shared/money.ts';
import type {
  DiningArea,
  FoodType,
  Invoice,
  MenuCategory,
  MenuItem,
  PaymentMethod,
  RestaurantSettings,
  TableFloorStatus,
  TableOrderLine,
  TableSummary,
  TaxRate,
  TenantSubscriptionSummary,
  UserRole,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';
import { DishVisual, VegMarker } from './DishVisual.tsx';
import { SubscriptionPayPanel } from './SubscriptionPayPanel.tsx';

const TOTAL_TABLES = 10;

interface CounterDraft {
  counterOrderType: 'takeaway' | 'delivery';
  items: TableOrderLine[];
  customerName: string;
  customerMobile: string;
  deliveryAddress: string;
  discountType: 'flat' | 'percent';
  discountValue: string;
  additionalChargesValue: string;
}

function createEmptyTableSummary(tableNumber: number): TableSummary {
  return {
    tableNumber,
    tableLabel: `Table ${tableNumber}`,
    status: 'available',
    itemCount: 0,
    subtotalPaise: 0,
    items: [],
    customerName: '',
    customerMobile: '',
    discountType: 'flat',
    discountValue: '',
    additionalChargesValue: '',
    updatedByName: null,
    updatedAt: null,
  };
}

function createInitialTables(): TableSummary[] {
  return Array.from({ length: TOTAL_TABLES }, (_, idx) => createEmptyTableSummary(idx + 1));
}

function createEmptyCounterDraft(
  counterOrderType: 'takeaway' | 'delivery' = 'takeaway'
): CounterDraft {
  return {
    counterOrderType,
    items: [],
    customerName: '',
    customerMobile: '',
    deliveryAddress: '',
    discountType: 'flat',
    discountValue: '',
    additionalChargesValue: '',
  };
}

function summarizeLines(lines: TableOrderLine[]) {
  const itemCount = lines.reduce((sum, l) => sum + l.quantity, 0);
  const subtotalPaise = lines.reduce((sum, l) => sum + l.unitPricePaise * l.quantity, 0);
  return { itemCount, subtotalPaise };
}

interface PosBillingPageProps {
  userRole: UserRole;
  subscriptionSummary: TenantSubscriptionSummary | null;
  onSubscriptionActivated: (summary: TenantSubscriptionSummary) => void;
  onRefreshSubscription?: () => void;
  onInvoiceCreated: (invoice: Invoice) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  resetSignal: number;
  initialTableNumber?: number | null;
  onOpenFloorPlan?: () => void;
}

export function PosBillingPage({
  userRole,
  subscriptionSummary,
  onSubscriptionActivated,
  onRefreshSubscription,
  onInvoiceCreated,
  onSuccess,
  onError,
  resetSignal,
  initialTableNumber,
  onOpenFloorPlan,
}: PosBillingPageProps) {
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [loading, setLoading] = useState(true);

  // Billing mode: Direct Billing (selectedTableNumber = null) or Table Billing
  const [tables, setTables] = useState<TableSummary[]>(createInitialTables);
  const [areas, setAreas] = useState<DiningArea[]>([]);
  const [areaFilterId, setAreaFilterId] = useState<string>('all');
  const [selectedTableNumber, setSelectedTableNumber] = useState<number | null>(
    initialTableNumber !== undefined ? initialTableNumber : 1
  );
  const [lastTableNumber, setLastTableNumber] = useState<number>(
    initialTableNumber ?? 1
  );
  const [counterDraft, setCounterDraft] = useState<CounterDraft>(createEmptyCounterDraft);
  const [savingTableNumber, setSavingTableNumber] = useState<number | null>(null);
  const [updatingTableCount, setUpdatingTableCount] = useState(false);
  const [togglingPrint, setTogglingPrint] = useState(false);

  // Left pane filters
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [foodFilter, setFoodFilter] = useState<'all' | FoodType>('all');

  // Payment & KOT state
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [sendingKot, setSendingKot] = useState(false);

  // Quick Online Menu ON/OFF modal state
  const [onlineMenuOpen, setOnlineMenuOpen] = useState(false);
  const [onlineMenuSearch, setOnlineMenuSearch] = useState('');
  const [onlineMenuCategoryId, setOnlineMenuCategoryId] = useState<string>('all');
  const [onlineMenuBusyKey, setOnlineMenuBusyKey] = useState<string | null>(null);

  // Refs for serialized per-table persistence without losing rapid clicks
  const tablesRef = useRef<TableSummary[]>(tables);
  tablesRef.current = tables;
  const saveTimersRef = useRef<Map<number, number>>(new Map());
  const saveChainRef = useRef<Map<number, Promise<void>>>(new Map());

  const loadPosData = useCallback(async () => {
    setLoading(true);
    try {
      const [cats, items, settingsData, tableData] = await Promise.all([
        api.categories.list(true),
        api.menuItems.list(true),
        api.settings.get(),
        api.tables.listWithAreas(),
      ]);
      const tableList = tableData.tables;
      setCategories(cats);
      setMenuItems(items);
      setSettings(settingsData.settings);
      setTaxRates(settingsData.taxRates);
      setTables(tableList);
      setAreas(tableData.areas);
      setSelectedTableNumber((curr) => {
        if (curr === null) return null;
        if (tableList.length === 0) return null;
        return tableList.some((t) => t.tableNumber === curr) ? curr : tableList[0].tableNumber;
      });
      setLastTableNumber((curr) =>
        tableList.length > 0 && tableList.some((t) => t.tableNumber === curr)
          ? curr
          : (tableList[0]?.tableNumber ?? 1)
      );
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to load POS catalog.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void loadPosData();
  }, [loadPosData]);

  useEffect(() => {
    const timers = saveTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (initialTableNumber !== undefined && initialTableNumber !== null) {
      setSelectedTableNumber(initialTableNumber);
      setLastTableNumber(initialTableNumber);
    }
  }, [initialTableNumber]);

  const refreshTablesOnly = useCallback(async () => {
    try {
      const tableData = await api.tables.listWithAreas();
      setTables(tableData.tables);
      setAreas(tableData.areas);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to refresh tables.');
    }
  }, [onError]);

  useEffect(() => {
    if (resetSignal > 0) {
      setCounterDraft(createEmptyCounterDraft());
      setPaymentMethod('cash');
      setIdempotencyKey(crypto.randomUUID());
      void refreshTablesOnly();
    }
  }, [resetSignal, refreshTablesOnly]);

  const enqueueTableSave = useCallback(
    (tableNumber: number, delayMs = 60) => {
      const existingTimer = saveTimersRef.current.get(tableNumber);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }

      const timerId = window.setTimeout(() => {
        saveTimersRef.current.delete(tableNumber);
        const prevChain = saveChainRef.current.get(tableNumber) ?? Promise.resolve();
        const nextChain = prevChain
          .catch(() => undefined)
          .then(async () => {
            const latest = tablesRef.current.find((t) => t.tableNumber === tableNumber);
            if (!latest) return;
            setSavingTableNumber(tableNumber);
            try {
              const saved = await api.tables.save(tableNumber, {
                items: latest.items.map((l) => ({
                  menuItemId: l.menuItemId,
                  quantity: l.quantity,
                })),
                customerName: latest.customerName,
                customerMobile: latest.customerMobile,
                discountType: latest.discountType,
                discountValue: latest.discountValue,
                additionalChargesValue: latest.additionalChargesValue,
              });
              // Only apply server-computed metadata if local state wasn't modified further while in flight
              setTables((prev) =>
                prev.map((t) => {
                  if (t.tableNumber !== tableNumber) return t;
                  const sameCount =
                    t.items.length === latest.items.length &&
                    t.itemCount === latest.itemCount &&
                    t.customerName === latest.customerName &&
                    t.customerMobile === latest.customerMobile &&
                    t.discountType === latest.discountType &&
                    t.discountValue === latest.discountValue &&
                    t.additionalChargesValue === latest.additionalChargesValue;
                  return sameCount ? saved : t;
                })
              );
            } catch (err) {
              if (err instanceof ApiError && err.status === 402) {
                onRefreshSubscription?.();
              }
              onError(err instanceof ApiError ? err.message : `Failed to save Table ${tableNumber}.`);
            } finally {
              setSavingTableNumber((curr) => (curr === tableNumber ? null : curr));
            }
          });
        saveChainRef.current.set(tableNumber, nextChain);
      }, delayMs);

      saveTimersRef.current.set(tableNumber, timerId);
    },
    [onError, onRefreshSubscription]
  );

  const activeTable = useMemo(() => {
    if (selectedTableNumber === null) return null;
    return (
      tables.find((t) => t.tableNumber === selectedTableNumber) ??
      createEmptyTableSummary(selectedTableNumber)
    );
  }, [tables, selectedTableNumber]);

  const currentOrder: CounterDraft = activeTable
    ? {
        counterOrderType: 'takeaway',
        items: activeTable.items,
        customerName: activeTable.customerName,
        customerMobile: activeTable.customerMobile,
        deliveryAddress: '',
        discountType: activeTable.discountType,
        discountValue: activeTable.discountValue,
        additionalChargesValue: activeTable.additionalChargesValue,
      }
    : counterDraft;

  const updateCurrentOrder = useCallback(
    (updater: (prev: CounterDraft) => CounterDraft, syncDelayMs = 60) => {
      if (selectedTableNumber === null) {
        setCounterDraft(updater);
        return;
      }

      const targetTable = selectedTableNumber;
      setTables((prev) => {
        const nextTables = prev.map((t) => {
          if (t.tableNumber !== targetTable) return t;
          const updated = updater({
            counterOrderType: 'takeaway',
            items: t.items,
            customerName: t.customerName,
            customerMobile: t.customerMobile,
            deliveryAddress: '',
            discountType: t.discountType,
            discountValue: t.discountValue,
            additionalChargesValue: t.additionalChargesValue,
          });
          const { itemCount, subtotalPaise } = summarizeLines(updated.items);
          return {
            ...t,
            items: updated.items,
            itemCount,
            subtotalPaise,
            status: itemCount > 0 ? ('occupied' as const) : ('available' as const),
            customerName: updated.customerName,
            customerMobile: updated.customerMobile,
            discountType: updated.discountType,
            discountValue: updated.discountValue,
            additionalChargesValue: updated.additionalChargesValue,
          };
        });
        tablesRef.current = nextTables;
        return nextTables;
      });
      enqueueTableSave(targetTable, syncDelayMs);
    },
    [selectedTableNumber, enqueueTableSave]
  );

  function addItemToOrder(item: MenuItem) {
    if (!item.isAvailable) return;
    const now = new Date().toISOString();
    updateCurrentOrder((prev) => {
      const existing = prev.items.find((l) => l.menuItemId === item.id);
      if (existing) {
        return {
          ...prev,
          items: prev.items.map((l) =>
            l.menuItemId === item.id ? { ...l, quantity: l.quantity + 1 } : l
          ),
        };
      }
      return {
        ...prev,
        items: [
          ...prev.items,
          {
            menuItemId: item.id,
            itemNameSnapshot: item.name,
            foodTypeSnapshot: item.foodType,
            unitPricePaise: item.pricePaise,
            gstInclusiveSnapshot:
              typeof item.gstInclusive === 'boolean'
                ? item.gstInclusive
                : Boolean(settings?.gstInclusive),
            quantity: 1,
            addedAt: now,
          },
        ],
      };
    }, 50);
  }

  function updateQty(menuItemId: string, delta: number) {
    updateCurrentOrder(
      (prev) => ({
        ...prev,
        items: prev.items
          .map((l) => (l.menuItemId === menuItemId ? { ...l, quantity: l.quantity + delta } : l))
          .filter((l) => l.quantity > 0),
      }),
      50
    );
  }

  function removeItem(menuItemId: string) {
    updateCurrentOrder(
      (prev) => ({
        ...prev,
        items: prev.items.filter((l) => l.menuItemId !== menuItemId),
      }),
      50
    );
  }

  async function handleClearCurrentOrder() {
    if (selectedTableNumber === null) {
      setCounterDraft((prev) => createEmptyCounterDraft(prev.counterOrderType));
      return;
    }
    const targetTable = selectedTableNumber;
    const timer = saveTimersRef.current.get(targetTable);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      saveTimersRef.current.delete(targetTable);
    }

    setTables((prev) => {
      const next = prev.map((t) =>
        t.tableNumber === targetTable ? createEmptyTableSummary(targetTable) : t
      );
      tablesRef.current = next;
      return next;
    });

    try {
      const cleared = await api.tables.clear(targetTable);
      setTables((prev) => prev.map((t) => (t.tableNumber === targetTable ? cleared : t)));
      onSuccess(`Cleared Table ${targetTable}.`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : `Failed to clear Table ${targetTable}.`);
    }
  }

  function handleSelectTable(tableNumber: number | null) {
    if (tableNumber !== null) {
      setLastTableNumber(tableNumber);
    }
    setSelectedTableNumber(tableNumber);
    setIdempotencyKey(crypto.randomUUID());
  }

  function handleSwitchOrderType(type: 'dine_in' | 'takeaway' | 'delivery') {
    if (type === 'dine_in') {
      if (tables.length === 0) {
        onError('No dining tables configured. Use "+ Table" to add a table first.');
        return;
      }
      const fallbackNum = tables.some((t) => t.tableNumber === lastTableNumber)
        ? lastTableNumber
        : tables[0].tableNumber;
      handleSelectTable(fallbackNum);
      return;
    }
    setCounterDraft((prev) => ({ ...prev, counterOrderType: type }));
    handleSelectTable(null);
  }

  async function handleAdjustTableCount(delta: number) {
    if (updatingTableCount) return;
    const nextCount = Math.max(0, Math.min(50, tables.length + delta));
    if (nextCount === tables.length) return;
    setUpdatingTableCount(true);
    try {
      const res = await api.settings.updateTableCount(nextCount);
      setTables(res.tables);
      tablesRef.current = res.tables;
      if (selectedTableNumber !== null && selectedTableNumber > res.tableCount) {
        const nextSelected = res.tableCount > 0 ? res.tableCount : null;
        setSelectedTableNumber(nextSelected);
        if (nextSelected !== null) setLastTableNumber(nextSelected);
      } else if (res.tableCount > 0 && delta > 0 && selectedTableNumber === null && tables.length === 0) {
        setSelectedTableNumber(1);
        setLastTableNumber(1);
      } else if (res.tableCount > 0 && delta > 0) {
        setLastTableNumber(res.tableCount);
      }
      onSuccess(
        delta > 0
          ? `Added Table ${res.tableCount} (${res.tableCount} tables active).`
          : `Updated dining tables to ${res.tableCount}.`
      );
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Unable to update table count.');
    } finally {
      setUpdatingTableCount(false);
    }
  }

  const activeTaxRate = useMemo(() => {
    if (!settings) return null;
    return taxRates.find((t) => t.id === settings.taxRateId) ?? taxRates[0] ?? null;
  }, [settings, taxRates]);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (selectedCategoryId !== 'all' && item.categoryId !== selectedCategoryId) return false;
      if (foodFilter !== 'all' && item.foodType !== foodFilter) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [menuItems, selectedCategoryId, foodFilter, search]);

  const menuItemMap = useMemo(() => {
    const map = new Map<string, MenuItem>();
    for (const item of menuItems) map.set(item.id, item);
    return map;
  }, [menuItems]);

  const cartQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of currentOrder.items) map.set(line.menuItemId, line.quantity);
    return map;
  }, [currentOrder.items]);

  const subtotalPaise = useMemo(
    () => currentOrder.items.reduce((sum, l) => sum + l.unitPricePaise * l.quantity, 0),
    [currentOrder.items]
  );

  const discountPaise = useMemo(() => {
    if (!currentOrder.discountValue.trim()) return 0;
    if (currentOrder.discountType === 'flat') {
      return rupeesToPaise(currentOrder.discountValue);
    }
    const pct = Math.min(100, Math.max(0, Number(currentOrder.discountValue) || 0));
    return Math.round((subtotalPaise * pct) / 100);
  }, [currentOrder.discountType, currentOrder.discountValue, subtotalPaise]);

  const additionalChargesPaise = useMemo(() => {
    if (!currentOrder.additionalChargesValue.trim()) return 0;
    return rupeesToPaise(currentOrder.additionalChargesValue);
  }, [currentOrder.additionalChargesValue]);

  const totals = useMemo(() => {
    return calculateBillTotals(
      currentOrder.items.map((l) => {
        const liveItem = menuItemMap.get(l.menuItemId);
        const gstInclusive =
          typeof liveItem?.gstInclusive === 'boolean'
            ? liveItem.gstInclusive
            : typeof l.gstInclusiveSnapshot === 'boolean'
              ? l.gstInclusiveSnapshot
              : Boolean(settings?.gstInclusive);
        return {
          unitPricePaise: l.unitPricePaise,
          quantity: l.quantity,
          gstInclusive,
        };
      }),
      discountPaise,
      additionalChargesPaise,
      {
        gstEnabled: settings?.gstEnabled ?? true,
        rateBps: activeTaxRate?.rateBps ?? 500,
        cgstBps: activeTaxRate?.cgstBps ?? 250,
        sgstBps: activeTaxRate?.sgstBps ?? 250,
        gstInclusive: Boolean(settings?.gstInclusive),
      }
    );
  }, [currentOrder.items, menuItemMap, discountPaise, additionalChargesPaise, settings, activeTaxRate]);

  async function handleSendKot() {
    if (currentOrder.items.length === 0 || sendingKot) return;
    setSendingKot(true);
    try {
      const activeOrderType =
        selectedTableNumber !== null ? 'dine_in' : counterDraft.counterOrderType;
      const kot = await api.kitchen.createKot({
        orderType: activeOrderType,
        tableNumber: selectedTableNumber,
        customerName: currentOrder.customerName.trim() || undefined,
        notes:
          activeOrderType === 'delivery' && currentOrder.deliveryAddress.trim()
            ? `Delivery: ${currentOrder.deliveryAddress.trim()}`
            : undefined,
        items: currentOrder.items.map((l) => ({
          menuItemId: l.menuItemId,
          quantity: l.quantity,
        })),
      });
      onSuccess(
        `KOT ${kot.kotNumber} sent to Kitchen (${kot.items.reduce((s, i) => s + i.quantity, 0)} items).`
      );
      if (selectedTableNumber !== null) {
        void refreshTablesOnly();
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onRefreshSubscription?.();
      }
      onError(err instanceof ApiError ? err.message : 'Unable to send KOT to kitchen.');
    } finally {
      setSendingKot(false);
    }
  }

  async function handleToggleTablePrinted() {
    if (selectedTableNumber === null || togglingPrint) return;
    setTogglingPrint(true);
    try {
      const isCurrentlyPrinted = activeTable?.floorStatus === 'printed' || activeTable?.billPrinted;
      const nextStatus: TableFloorStatus = isCurrentlyPrinted ? 'running' : 'printed';
      const updated = await api.tables.setStatus(selectedTableNumber, nextStatus);
      setTables((prev) =>
        prev.map((t) => (t.tableNumber === updated.tableNumber ? updated : t))
      );
      onSuccess(
        nextStatus === 'printed'
          ? `${updated.tableCode ?? updated.tableLabel} marked as Printed Table.`
          : `${updated.tableCode ?? updated.tableLabel} unmarked from Printed.`
      );
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Unable to update printed status.');
    } finally {
      setTogglingPrint(false);
    }
  }

  async function handleQuickMenuToggleItem(
    item: MenuItem,
    available: boolean,
    durationHours?: number
  ) {
    setOnlineMenuBusyKey(item.id);
    try {
      const disabledUntil =
        !available && durationHours
          ? new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString()
          : null;
      await api.zomato.bulkToggleAvailability({
        available,
        itemIds: [item.id],
        disabledUntil,
        reason: available ? null : durationHours ? `POS quick pause (${durationHours}h)` : 'POS turned off',
      });
      setMenuItems((prev) =>
        prev.map((m) =>
          m.id === item.id
            ? {
                ...m,
                isAvailable: available,
                disabledUntil,
              }
            : m
        )
      );
      onSuccess(
        available
          ? `${item.name} is now ON across POS & online channels.`
          : durationHours
            ? `${item.name} paused for ${durationHours}h on POS & online channels.`
            : `${item.name} turned OFF on POS & online channels.`
      );
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to toggle item availability.');
    } finally {
      setOnlineMenuBusyKey(null);
    }
  }

  async function handleQuickMenuToggleCategory(available: boolean, durationHours?: number) {
    if (onlineMenuCategoryId === 'all') return;
    const catName =
      categories.find((c) => c.id === onlineMenuCategoryId)?.name ?? 'Selected category';
    setOnlineMenuBusyKey(`cat-${onlineMenuCategoryId}`);
    try {
      const disabledUntil =
        !available && durationHours
          ? new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString()
          : null;
      const res = await api.zomato.bulkToggleAvailability({
        available,
        categoryId: onlineMenuCategoryId,
        disabledUntil,
        reason: available ? null : `POS category "${catName}" paused`,
      });
      setMenuItems((prev) =>
        prev.map((m) =>
          m.categoryId === onlineMenuCategoryId
            ? {
                ...m,
                isAvailable: available,
                disabledUntil,
              }
            : m
        )
      );
      onSuccess(
        available
          ? `Turned ON ${res.updatedCount} item(s) in ${catName} across POS & online channels.`
          : `Paused ${res.updatedCount} item(s) in ${catName} across POS & online channels.`
      );
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to toggle category availability.');
    } finally {
      setOnlineMenuBusyKey(null);
    }
  }

  async function handleConfirmPayment() {
    if (currentOrder.items.length === 0 || submitting) return;
    const billedTableNumber = selectedTableNumber;
    const resolvedOrderType =
      billedTableNumber !== null ? 'dine_in' : counterDraft.counterOrderType;
    if (billedTableNumber !== null) {
      const pendingTimer = saveTimersRef.current.get(billedTableNumber);
      if (pendingTimer !== undefined) {
        window.clearTimeout(pendingTimer);
        saveTimersRef.current.delete(billedTableNumber);
      }
    }

    setSubmitting(true);
    try {
      const invoice = await api.invoices.create({
        orderType: resolvedOrderType,
        tableNumber: billedTableNumber,
        deliveryAddress:
          resolvedOrderType === 'delivery'
            ? counterDraft.deliveryAddress.trim() || undefined
            : undefined,
        items: currentOrder.items.map((l) => ({
          menuItemId: l.menuItemId,
          quantity: l.quantity,
        })),
        customerName: currentOrder.customerName.trim() || undefined,
        customerMobile: currentOrder.customerMobile.trim() || undefined,
        discountPaise: totals.discountPaise,
        additionalChargesPaise: totals.additionalChargesPaise,
        paymentMethod,
        idempotencyKey,
      });

      if (billedTableNumber !== null) {
        setTables((prev) => {
          const next = prev.map((t) =>
            t.tableNumber === billedTableNumber ? createEmptyTableSummary(billedTableNumber) : t
          );
          tablesRef.current = next;
          return next;
        });
      } else {
        setCounterDraft((prev) => createEmptyCounterDraft(prev.counterOrderType));
      }

      setPaymentMethod('cash');
      setIdempotencyKey(crypto.randomUUID());
      onInvoiceCreated(invoice);
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onRefreshSubscription?.();
      }
      onError(err instanceof ApiError ? err.message : 'Unable to generate bill.');
    } finally {
      setSubmitting(false);
    }
  }

  const totalItemsCount = currentOrder.items.reduce((sum, l) => sum + l.quantity, 0);
  const occupiedCount = tables.filter((t) => t.status === 'occupied').length;
  const availableCount = Math.max(0, tables.length - occupiedCount);
  const isTableMode = selectedTableNumber !== null && tables.length > 0;

  const hasOrderData =
    currentOrder.items.length > 0 ||
    Boolean(currentOrder.customerName) ||
    Boolean(currentOrder.customerMobile) ||
    Boolean(currentOrder.deliveryAddress) ||
    Boolean(currentOrder.discountValue) ||
    Boolean(currentOrder.additionalChargesValue);

  const activeTableCode = activeTable?.tableCode ?? (selectedTableNumber !== null ? `T${selectedTableNumber}` : '');
  const activeOrderLabel =
    selectedTableNumber !== null
      ? `${activeTableCode}${activeTable?.areaName ? ` · ${activeTable.areaName}` : ' · Dine-In'}`
      : counterDraft.counterOrderType === 'delivery'
        ? 'Delivery Order'
        : 'Takeaway Order';

  const visibleTables = useMemo(() => {
    if (areaFilterId === 'all') return tables;
    return tables.filter((t) => t.areaId === areaFilterId);
  }, [tables, areaFilterId]);

  const pausedMenuCount = useMemo(
    () => menuItems.filter((m) => !m.isAvailable).length,
    [menuItems]
  );

  const categoryNameById = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  const quickOnlineMenuList = useMemo(() => {
    const q = onlineMenuSearch.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (onlineMenuCategoryId !== 'all' && item.categoryId !== onlineMenuCategoryId) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [menuItems, onlineMenuCategoryId, onlineMenuSearch]);

  if (subscriptionSummary?.effectiveStatus === 'suspended') {
    return (
      <div className="max-w-xl mx-auto mt-8 bg-white border border-red-200 rounded-xl p-8 text-center">
        <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="mt-4 font-display text-lg font-bold text-slate-900">
          POS Suspended by Platform Owner
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          This restaurant outlet is currently suspended. Creating new customer orders is disabled
          until the platform owner reactivates your outlet.
        </p>
      </div>
    );
  }

  if (
    subscriptionSummary &&
    (subscriptionSummary.effectiveStatus === 'expired' ||
      subscriptionSummary.effectiveStatus === 'none')
  ) {
    return (
      <div className="py-2">
        <SubscriptionPayPanel
          subscriptionSummary={subscriptionSummary}
          isLockedDueToExpiry={true}
          onActivated={onSubscriptionActivated}
          onError={onError}
          onSuccess={onSuccess}
        />
      </div>
    );
  }

  function scrollToBillPanel() {
    const el = document.getElementById('pos-bill-panel');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  return (
    <div className="flex flex-col gap-4 pb-24 xl:pb-2">
      {/* Billing Mode Bar: Dine-In (Tables), Takeaway, Delivery */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 sm:p-3.5 shrink-0">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
          <div className="grid grid-cols-3 sm:inline-flex items-center p-1 bg-slate-100 rounded-md w-full sm:w-auto gap-1 sm:gap-0">
            <button
              type="button"
              onClick={() => handleSwitchOrderType('dine_in')}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs font-semibold rounded transition-colors min-h-[38px] ${
                isTableMode
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Dine-In ({tables.length})</span>
              {occupiedCount > 0 && (
                <span className="font-mono tabular-nums shrink-0">· {occupiedCount}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleSwitchOrderType('takeaway')}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs font-semibold rounded transition-colors min-h-[38px] ${
                selectedTableNumber === null && counterDraft.counterOrderType === 'takeaway'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Takeaway</span>
              {counterDraft.counterOrderType === 'takeaway' && counterDraft.items.length > 0 && (
                <span className="font-mono tabular-nums shrink-0">
                  ({counterDraft.items.reduce((s, l) => s + l.quantity, 0)})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleSwitchOrderType('delivery')}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs font-semibold rounded transition-colors min-h-[38px] ${
                selectedTableNumber === null && counterDraft.counterOrderType === 'delivery'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <Truck className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Delivery</span>
              {counterDraft.counterOrderType === 'delivery' && counterDraft.items.length > 0 && (
                <span className="font-mono tabular-nums shrink-0">
                  ({counterDraft.items.reduce((s, l) => s + l.quantity, 0)})
                </span>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5">
            {userRole === 'admin' && (
              <div className="inline-flex items-center border border-slate-300 rounded-md bg-white overflow-hidden">
                <button
                  type="button"
                  disabled={updatingTableCount || tables.length <= 0}
                  onClick={() => void handleAdjustTableCount(-1)}
                  title="Remove last table"
                  aria-label="Remove one table"
                  className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 min-h-[36px] inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Minus className="w-3 h-3" />
                  Table
                </button>
                <span className="px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 border-x border-slate-200 tabular-nums">
                  {tables.length}
                </span>
                <button
                  type="button"
                  disabled={updatingTableCount || tables.length >= 50}
                  onClick={() => void handleAdjustTableCount(1)}
                  title="Add new table"
                  aria-label="Add one table"
                  className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 min-h-[36px] inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  Table
                </button>
              </div>
            )}

            {!isTableMode ? (
              <span className="text-xs text-slate-600">
                {counterDraft.counterOrderType === 'delivery'
                  ? 'Delivery dispatch bill'
                  : 'Counter takeaway pickup'}
              </span>
            ) : (
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-mono text-slate-600 tabular-nums whitespace-nowrap">
                  {occupiedCount} Busy · {availableCount} Free
                </span>
                <button
                  type="button"
                  onClick={() => void refreshTablesOnly()}
                  title="Sync live table status"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 min-h-[36px] whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setOnlineMenuOpen(true)}
              title="Toggle dishes ON/OFF across POS & Zomato/Swiggy/ONDC"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border rounded-md min-h-[36px] whitespace-nowrap shrink-0 transition-colors ${
                pausedMenuCount > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>Online Menu</span>
              {pausedMenuCount > 0 && (
                <span className="font-mono tabular-nums">· {pausedMenuCount} Off</span>
              )}
            </button>
          </div>
        </div>

        {isTableMode && (
          <div className="mt-3 pt-3 border-t border-slate-200 space-y-2.5">
            {/* Area Filter + 4-State Legend + Floor Plan shortcut */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setAreaFilterId('all')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                    areaFilterId === 'all'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Areas
                </button>
                {areas.map((area) => (
                  <button
                    key={area.id}
                    type="button"
                    onClick={() => setAreaFilterId(area.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                      areaFilterId === area.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {area.name}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-white border border-slate-300" />
                  Blank
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-sky-100 border border-sky-200" />
                  Running
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-emerald-100 border border-emerald-200" />
                  Printed
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-amber-100 border border-amber-200" />
                  Running KOT
                </span>
                {onOpenFloorPlan && (
                  <button
                    type="button"
                    onClick={onOpenFloorPlan}
                    className="font-semibold text-slate-900 hover:underline ml-1"
                  >
                    Floor View
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 min-[460px]:grid-cols-5 sm:grid-cols-6 md:grid-cols-8 xl:grid-cols-10 gap-2 max-h-44 overflow-y-auto pos-scroll pr-0.5">
              {visibleTables.map((tbl) => {
                const isSelected = selectedTableNumber === tbl.tableNumber;
                const floorStatus =
                  tbl.floorStatus ?? (tbl.status === 'occupied' ? 'running' : 'available');
                const toneClass =
                  floorStatus === 'printed'
                    ? 'bg-emerald-100/90 border-emerald-200 text-slate-900 hover:border-emerald-400'
                    : floorStatus === 'running_kot'
                      ? 'bg-amber-100/90 border-amber-200 text-slate-900 hover:border-amber-400'
                      : floorStatus === 'running'
                        ? 'bg-sky-100/90 border-sky-200 text-slate-900 hover:border-sky-400'
                        : 'bg-white border-slate-200 text-slate-900 hover:border-slate-400';

                return (
                  <button
                    key={tbl.tableNumber}
                    type="button"
                    onClick={() => handleSelectTable(tbl.tableNumber)}
                    className={`text-center px-2.5 py-2 rounded-lg border transition-all min-h-[54px] flex flex-col items-center justify-center gap-0.5 ${toneClass} ${
                      isSelected ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                    }`}
                  >
                    <span className="font-display text-xs font-semibold whitespace-nowrap">
                      {tbl.tableCode ?? tbl.tableLabel}
                    </span>

                    <span className="font-mono text-[10px] text-slate-600 tabular-nums truncate max-w-full">
                      {tbl.itemCount > 0
                        ? formatINR(tbl.subtotalPaise, false)
                        : floorStatus === 'printed'
                          ? 'Printed'
                          : (tbl.activeKotCount ?? 0) > 0
                            ? `KOT · ${tbl.activeKotCount}`
                            : tbl.areaName ?? 'Free'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Main Split Workspace: Menu Selection + Active Table/Direct Bill */}
      <div className="flex flex-col xl:flex-row xl:items-start gap-4">
        {/* Left Section: Menu Selection */}
        <div className="flex-1 min-w-0 flex flex-col bg-white border border-slate-200 rounded-lg overflow-hidden">
          {/* Search & Veg Filter Bar */}
          <div className="p-3 sm:p-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search menu items..."
                className="w-full pl-9 pr-8 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 sm:inline-flex items-center p-1 bg-slate-100 rounded-md w-full sm:w-auto shrink-0">
              {(['all', 'veg', 'non_veg'] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setFoodFilter(type)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap text-center min-h-[32px] ${
                    foodFilter === type
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {type === 'all' ? 'All' : type === 'veg' ? 'Veg' : 'Non-Veg'}
                </button>
              ))}
            </div>
          </div>

          {/* Category Tabs */}
          <div className="px-3 sm:px-3.5 py-2 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2 overflow-x-auto pos-scroll">
            <button
              type="button"
              onClick={() => setSelectedCategoryId('all')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                selectedCategoryId === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              All Categories
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                  selectedCategoryId === cat.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {/* Menu Grid */}
          <div className="p-3 sm:p-3.5 xl:max-h-[calc(100vh-18rem)] xl:min-h-[420px] xl:overflow-y-auto pos-scroll">
            {loading ? (
              <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-44 rounded-lg bg-slate-100" />
                ))}
              </div>
            ) : filteredMenu.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center py-14">
                <ShoppingBag className="w-10 h-10 text-slate-300" />
                <h3 className="mt-3 font-display text-sm font-semibold text-slate-900">
                  No active menu items found
                </h3>
                <p className="mt-1 text-xs text-slate-500 max-w-xs">
                  Adjust your search or category filter, or activate dishes in Menu Management.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
                {filteredMenu.map((item) => {
                  const inCartQty = cartQtyMap.get(item.id) ?? 0;
                  return (
                    <div
                      key={item.id}
                      className={`group rounded-lg border transition-all overflow-hidden flex flex-col ${
                        !item.isAvailable
                          ? 'border-slate-200 bg-slate-50 opacity-60'
                          : inCartQty > 0
                            ? 'border-blue-600 bg-blue-50/30 ring-1 ring-blue-600'
                            : 'border-slate-200 bg-white hover:border-slate-400'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={!item.isAvailable}
                        onClick={() => addItemToOrder(item)}
                        className={`text-left flex-1 flex flex-col w-full ${
                          !item.isAvailable ? 'cursor-not-allowed' : 'cursor-pointer active:scale-[0.99]'
                        }`}
                      >
                        <div className="relative h-24 w-full overflow-hidden border-b border-slate-100">
                          <DishVisual
                            imageUrl={item.imageUrl}
                            name={item.name}
                            foodType={item.foodType}
                            className="w-full h-full group-hover:scale-[1.03] transition-transform duration-200"
                          />
                          <div className="absolute top-2 left-2">
                            <VegMarker foodType={item.foodType} />
                          </div>
                          {inCartQty > 0 && (
                            <div className="absolute top-2 right-2 bg-blue-600 text-white font-mono text-xs font-bold px-2 py-0.5 rounded tabular-nums">
                              ×{inCartQty}
                            </div>
                          )}
                          {!item.isAvailable && (
                            <div className="absolute inset-x-0 bottom-0 bg-slate-900/80 text-white text-[11px] font-medium text-center py-1 px-1 truncate">
                              {item.disabledUntil && !Number.isNaN(new Date(item.disabledUntil).getTime())
                                ? `Off until ${new Date(item.disabledUntil).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
                                : 'Unavailable'}
                            </div>
                          )}
                        </div>

                        <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5 w-full">
                          <div className="font-display text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                            {item.name}
                          </div>
                          <div className="flex items-end justify-between pt-0.5 gap-2">
                            <div>
                              <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                                {formatINR(item.pricePaise)}
                              </div>
                              {settings?.gstEnabled && (activeTaxRate?.rateBps ?? 0) > 0 && (
                                <div className="text-[10px] font-medium text-slate-500 leading-tight">
                                  {(item.gstInclusive ?? settings?.gstInclusive) ? 'Incl. GST' : '+ GST'}
                                </div>
                              )}
                            </div>
                            {item.isAvailable && inCartQty === 0 && (
                              <span className="text-xs font-semibold text-blue-600 whitespace-nowrap">
                                {selectedTableNumber !== null ? `+ T${selectedTableNumber}` : '+ Add'}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      {item.isAvailable && inCartQty > 0 && (
                        <div className="px-2.5 py-2 border-t border-blue-200/80 bg-blue-50/70 flex items-center justify-between gap-1.5">
                          <div className="inline-flex items-center border border-blue-300 rounded bg-white overflow-hidden">
                            <button
                              type="button"
                              onClick={() => updateQty(item.id, -1)}
                              aria-label={`Decrease quantity of ${item.name}`}
                              title="Decrease quantity"
                              className="w-7 h-7 flex items-center justify-center text-slate-700 hover:bg-slate-100 active:bg-slate-200"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-7 text-center font-mono text-xs font-bold text-slate-900 tabular-nums border-x border-slate-200">
                              {inCartQty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateQty(item.id, 1)}
                              aria-label={`Increase quantity of ${item.name}`}
                              title="Increase quantity"
                              className="w-7 h-7 flex items-center justify-center text-slate-700 hover:bg-slate-100 active:bg-slate-200"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => removeItem(item.id)}
                            aria-label={`Remove ${item.name} from order`}
                            title="Remove item"
                            className="inline-flex items-center gap-1 px-2 h-7 text-[11px] font-semibold text-red-600 bg-white border border-red-200 rounded hover:bg-red-50 active:bg-red-100 whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Section: Selected Table Running Order & Final Billing */}
        <div
          id="pos-bill-panel"
          className="w-full xl:w-[400px] 2xl:w-[440px] shrink-0 bg-white border border-slate-200 rounded-lg flex flex-col xl:sticky xl:top-6 xl:max-h-[calc(100vh-5.5rem)] xl:overflow-y-auto pos-scroll"
        >
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base font-bold text-slate-900 truncate">
                  {activeOrderLabel}
                </h2>
                {savingTableNumber !== null && savingTableNumber === selectedTableNumber && (
                  <span className="text-[11px] font-medium text-blue-600 shrink-0">Saving...</span>
                )}
              </div>
              <p className="text-xs text-slate-500 tabular-nums truncate">
                {totalItemsCount === 0
                  ? selectedTableNumber !== null
                    ? `${activeTableCode} is available — tap items to add`
                    : `${counterDraft.counterOrderType === 'delivery' ? 'Delivery' : 'Takeaway'} — tap items to start`
                  : `${totalItemsCount} item(s) added${
                      activeTable?.updatedByName ? ` · Updated by ${activeTable.updatedByName}` : ''
                    }`}
              </p>
            </div>
            {hasOrderData && (
              <button
                type="button"
                onClick={() => void handleClearCurrentOrder()}
                className="text-xs font-medium text-red-600 hover:text-red-700 px-2.5 py-1.5 rounded hover:bg-red-50 whitespace-nowrap shrink-0"
              >
                {selectedTableNumber !== null ? 'Clear Table' : 'Clear Order'}
              </button>
            )}
          </div>

          {/* Customer Info & Delivery Address */}
          <div className="px-4 py-2.5 border-b border-slate-200 space-y-2 shrink-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={currentOrder.customerName}
                onChange={(e) =>
                  updateCurrentOrder(
                    (prev) => ({ ...prev, customerName: e.target.value }),
                    350
                  )
                }
                placeholder="Customer Name (optional)"
                aria-label="Customer name"
                className="px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 min-w-0"
              />
              <input
                type="tel"
                value={currentOrder.customerMobile}
                onChange={(e) =>
                  updateCurrentOrder(
                    (prev) => ({ ...prev, customerMobile: e.target.value }),
                    350
                  )
                }
                placeholder="Mobile No. (optional)"
                aria-label="Customer mobile number"
                className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 min-w-0"
              />
            </div>

            {selectedTableNumber === null && counterDraft.counterOrderType === 'delivery' && (
              <div className="relative">
                <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={counterDraft.deliveryAddress}
                  onChange={(e) =>
                    setCounterDraft((prev) => ({ ...prev, deliveryAddress: e.target.value }))
                  }
                  placeholder="Delivery address / flat & landmark..."
                  aria-label="Delivery address"
                  className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            )}
          </div>

          {/* Selected Items List */}
          <div className="xl:flex-1 xl:overflow-y-auto pos-scroll divide-y divide-slate-100 min-h-[140px]">
            {currentOrder.items.length === 0 ? (
              <div className="flex flex-col items-center justify-center p-6 text-center text-slate-400 min-h-[140px]">
                <ShoppingBag className="w-8 h-8 mb-2 text-slate-300" />
                <p className="text-sm font-medium text-slate-600">
                  {selectedTableNumber !== null
                    ? `Table ${selectedTableNumber} has no items yet`
                    : 'Bill is empty'}
                </p>
                <p className="text-xs text-slate-400 mt-1 max-w-xs">
                  Tap dishes one by one as the table orders, or switch to another table anytime.
                </p>
              </div>
            ) : (
              currentOrder.items.map((line) => (
                <div
                  key={line.menuItemId}
                  className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <VegMarker foodType={line.foodTypeSnapshot} />
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {line.itemNameSnapshot}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-slate-500 tabular-nums">
                      {formatINR(line.unitPricePaise)} × {line.quantity}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                    {/* Touchscreen Quantity Controls */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateQty(line.menuItemId, -1)}
                        aria-label={`Decrease quantity of ${line.itemNameSnapshot}`}
                        className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-6 text-center font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(line.menuItemId, 1)}
                        aria-label={`Increase quantity of ${line.itemNameSnapshot}`}
                        className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="text-right min-w-[64px]">
                        <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatINR(line.unitPricePaise * line.quantity)}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeItem(line.menuItemId)}
                        aria-label={`Remove ${line.itemNameSnapshot}`}
                        className="p-2 text-slate-400 hover:text-red-600 rounded"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Adjustments, Totals & Payment */}
          <div className="border-t border-slate-200 bg-slate-50/80 p-3.5 space-y-3 shrink-0">
            {/* Discount & Additional Charges */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-medium text-slate-600" htmlFor="pos-discount">
                    Discount
                  </label>
                  <div className="inline-flex rounded border border-slate-300 bg-white overflow-hidden text-[10px] font-semibold">
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentOrder(
                          (prev) => ({ ...prev, discountType: 'flat' }),
                          200
                        )
                      }
                      className={`px-2 py-0.5 ${
                        currentOrder.discountType === 'flat'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      ₹
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentOrder(
                          (prev) => ({ ...prev, discountType: 'percent' }),
                          200
                        )
                      }
                      className={`px-2 py-0.5 ${
                        currentOrder.discountType === 'percent'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      %
                    </button>
                  </div>
                </div>
                <input
                  id="pos-discount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={currentOrder.discountValue}
                  onChange={(e) =>
                    updateCurrentOrder(
                      (prev) => ({ ...prev, discountValue: e.target.value }),
                      350
                    )
                  }
                  placeholder={currentOrder.discountType === 'flat' ? '0.00' : '0%'}
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                  htmlFor="pos-charges"
                >
                  Additional Charges (₹)
                </label>
                <input
                  id="pos-charges"
                  type="number"
                  min="0"
                  step="0.01"
                  value={currentOrder.additionalChargesValue}
                  onChange={(e) =>
                    updateCurrentOrder(
                      (prev) => ({ ...prev, additionalChargesValue: e.target.value }),
                      350
                    )
                  }
                  placeholder="0.00"
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            {/* Calculation Summary */}
            <div className="space-y-1 text-xs border-t border-slate-200 pt-2.5">
              <div className="flex justify-between gap-2 text-slate-600">
                <span>
                  {totals.gstRateBps > 0 && totals.gstPricingMode === 'inclusive'
                    ? 'Subtotal (Incl. GST)'
                    : 'Subtotal'}
                </span>
                <span className="font-mono tabular-nums">{formatINR(totals.subtotalPaise)}</span>
              </div>
              {totals.discountPaise > 0 && (
                <div className="flex justify-between gap-2 text-emerald-700">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">- {formatINR(totals.discountPaise)}</span>
                </div>
              )}
              {totals.additionalChargesPaise > 0 && (
                <div className="flex justify-between gap-2 text-slate-600">
                  <span>Additional Charges</span>
                  <span className="font-mono tabular-nums">
                    {formatINR(totals.additionalChargesPaise)}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2 text-slate-800 font-medium">
                <span>Taxable Amount</span>
                <span className="font-mono tabular-nums">
                  {formatINR(totals.taxableAmountPaise)}
                </span>
              </div>
              {totals.gstRateBps > 0 && (
                <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-slate-600">
                  <span>
                    GST ({formatBps(totals.gstRateBps)}: CGST {formatBps(totals.cgstBps)} + SGST{' '}
                    {formatBps(totals.sgstBps)})
                    {totals.gstPricingMode === 'inclusive'
                      ? ' · Included'
                      : totals.gstPricingMode === 'mixed'
                        ? ' · Mixed'
                        : ''}
                  </span>
                  <span className="font-mono tabular-nums">{formatINR(totals.totalTaxPaise)}</span>
                </div>
              )}
              <div className="flex justify-between items-baseline pt-2 border-t border-slate-300 text-base font-bold text-slate-900">
                <span>Grand Total</span>
                <span className="font-mono text-lg tabular-nums">
                  {formatINR(totals.grandTotalPaise)}
                </span>
              </div>
            </div>

            {/* Payment Method Selector */}
            <div>
              <span className="block text-[11px] font-medium text-slate-600 mb-1.5">
                Payment Method
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'cash', label: 'Cash', icon: Banknote },
                    { id: 'upi', label: 'UPI', icon: Smartphone },
                    { id: 'card', label: 'Card', icon: CreditCard },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPaymentMethod(id)}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md border text-xs font-semibold transition-colors min-h-[40px] ${
                      paymentMethod === id
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-stretch gap-2">
              <button
                type="button"
                disabled={currentOrder.items.length === 0 || sendingKot}
                onClick={() => void handleSendKot()}
                title="Send Kitchen Order Ticket without clearing table"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-3 bg-white hover:bg-slate-100 text-slate-900 border border-slate-300 text-xs font-semibold rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed min-h-[44px] whitespace-nowrap shrink-0"
              >
                <ChefHat className="w-4 h-4 shrink-0" />
                {sendingKot ? 'Sending...' : 'KOT'}
              </button>

              {selectedTableNumber !== null && (
                <button
                  type="button"
                  disabled={currentOrder.items.length === 0 || togglingPrint}
                  onClick={() => void handleToggleTablePrinted()}
                  title="Mark table bill as Printed"
                  className={`inline-flex items-center justify-center gap-1 px-2.5 py-3 border text-xs font-semibold rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed min-h-[44px] whitespace-nowrap shrink-0 ${
                    activeTable?.floorStatus === 'printed'
                      ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                  }`}
                >
                  <Printer className="w-4 h-4 shrink-0" />
                  <span>{activeTable?.floorStatus === 'printed' ? 'Printed' : 'Print'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={currentOrder.items.length === 0 || submitting}
                onClick={handleConfirmPayment}
                className="flex-1 py-3 px-4 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed min-h-[44px] truncate"
              >
                {submitting
                  ? 'Generating...'
                  : selectedTableNumber !== null
                    ? `Bill ${activeTableCode} · ${formatINR(totals.grandTotalPaise)}`
                    : `Generate ${counterDraft.counterOrderType === 'delivery' ? 'Delivery' : 'Takeaway'} · ${formatINR(totals.grandTotalPaise)}`}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile & Tablet Sticky Quick-Bill Dock */}
      <div className="xl:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-4 py-2 flex items-center justify-between gap-3 no-print shadow-sm">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900 truncate">
            {activeOrderLabel} ·{' '}
            <span className="font-mono tabular-nums">{totalItemsCount} items</span>
          </div>
          <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
            {formatINR(totals.grandTotalPaise)}
          </div>
        </div>

        <button
          type="button"
          onClick={scrollToBillPanel}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-md whitespace-nowrap shrink-0 min-h-[40px]"
        >
          {totalItemsCount > 0 ? 'View Bill & Pay' : 'Open Bill Panel'}
        </button>
      </div>

      {/* POS-INLINE QUICK ONLINE MENU ON/OFF MODAL */}
      {onlineMenuOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl shadow-md max-h-[85vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Quick Online Menu ON/OFF
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Instantly pause or enable items &amp; categories on POS, Zomato, Swiggy, ONDC, and Direct.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOnlineMenuOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/70 space-y-2.5 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={onlineMenuSearch}
                    onChange={(e) => setOnlineMenuSearch(e.target.value)}
                    placeholder="Search dish..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-slate-900"
                  />
                </div>
                <select
                  value={onlineMenuCategoryId}
                  onChange={(e) => setOnlineMenuCategoryId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800"
                >
                  <option value="all">All Categories</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              {onlineMenuCategoryId !== 'all' && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] font-medium text-slate-600">
                    Batch toggle entire category:
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={onlineMenuBusyKey === `cat-${onlineMenuCategoryId}`}
                      onClick={() => void handleQuickMenuToggleCategory(true)}
                      className="px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-white border border-emerald-200 hover:bg-emerald-50 rounded-md disabled:opacity-50"
                    >
                      Turn Category ON
                    </button>
                    <button
                      type="button"
                      disabled={onlineMenuBusyKey === `cat-${onlineMenuCategoryId}`}
                      onClick={() => void handleQuickMenuToggleCategory(false, 2)}
                      className="px-2.5 py-1 text-xs font-semibold text-amber-700 bg-white border border-amber-200 hover:bg-amber-50 rounded-md disabled:opacity-50"
                    >
                      Pause Category (2h)
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="overflow-y-auto divide-y divide-slate-100 flex-1">
              {quickOnlineMenuList.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No menu dishes match your filter.
                </div>
              ) : (
                quickOnlineMenuList.map((item) => {
                  const isBusy = onlineMenuBusyKey === item.id;
                  const catName = categoryNameById.get(item.categoryId) ?? 'Menu';
                  return (
                    <div
                      key={item.id}
                      className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/60"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <VegMarker foodType={item.foodType} />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {item.name}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            {catName} · {formatINR(item.pricePaise)} ·{' '}
                            <span
                              className={
                                item.isAvailable
                                  ? 'text-emerald-700 font-sans font-medium'
                                  : 'text-amber-700 font-sans font-medium'
                              }
                            >
                              {item.isAvailable
                                ? 'Live'
                                : item.disabledUntil
                                  ? `Paused until ${new Date(item.disabledUntil).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
                                  : 'Off'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.isAvailable ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickMenuToggleItem(item, false, 2)}
                              className="px-2.5 py-1 text-xs font-medium text-amber-700 bg-white border border-amber-200 hover:bg-amber-50 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              Pause 2h
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickMenuToggleItem(item, false)}
                              className="px-2.5 py-1 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              Turn Off
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleQuickMenuToggleItem(item, true)}
                            className="px-3 py-1 text-xs font-semibold text-emerald-700 bg-white border border-emerald-200 hover:bg-emerald-50 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            Turn ON
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
