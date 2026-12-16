import { Clock, Edit2, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  formatBps,
  formatINR,
  paiseToRupeeString,
  previewItemGstPrice,
  rupeesToPaise,
} from '../../shared/money.ts';
import type {
  FoodType,
  KitchenStation,
  MenuCategory,
  MenuItem,
  RestaurantSettings,
  TaxRate,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { DishVisual, VegMarker } from './DishVisual.tsx';

interface MenuItemsPageProps {
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const PRESET_DISH_IMAGES = [
  { label: 'Paneer Tikka', url: '/src/assets/images/menu_paneer_tikka_1795846833325.jpg' },
  { label: 'Crispy Corn', url: '/src/assets/images/menu_crispy_corn_1796015787785.jpg' },
  { label: 'Spring Rolls', url: '/src/assets/images/menu_veg_spring_roll.svg' },
  { label: 'Masala Dosa', url: '/src/assets/images/menu_masala_dosa_1795846834514.jpg' },
  { label: 'Dal Makhani', url: '/src/assets/images/menu_dal_makhani_1796015787062.jpg' },
  { label: 'Palak Paneer', url: '/src/assets/images/menu_palak_paneer.svg' },
  { label: 'Veg Biryani', url: '/src/assets/images/menu_veg_biryani.svg' },
  { label: 'Margherita Pizza', url: '/src/assets/images/menu_margherita_pizza_1795846833764.jpg' },
  { label: 'Farmhouse Pizza', url: '/src/assets/images/menu_farmhouse_pizza_1796015788370.jpg' },
  { label: 'Veg Burger', url: '/src/assets/images/menu_veg_burger.svg' },
  { label: 'Classic Burger', url: '/src/assets/images/menu_crispy_burger_1795846833301.jpg' },
  { label: 'Tandoori Tikka', url: '/src/assets/images/menu_tandoori_tikka_1796015786578.jpg' },
  { label: 'Butter Chicken', url: '/src/assets/images/menu_butter_chicken_1796015787058.jpg' },
  { label: 'Cold Coffee', url: '/src/assets/images/menu_cold_coffee_1795846833489.jpg' },
  { label: 'Fresh Lime Soda', url: '/src/assets/images/menu_lime_soda_1796015788977.jpg' },
  { label: 'Mango Lassi', url: '/src/assets/images/menu_mango_lassi.svg' },
  { label: 'Gulab Jamun', url: '/src/assets/images/menu_gulab_jamun_1795846833722.jpg' },
] as const;

export function MenuItemsPage({ onSuccess, onError }: MenuItemsPageProps) {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [stations, setStations] = useState<KitchenStation[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingGstMode, setUpdatingGstMode] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterFoodType, setFilterFoodType] = useState<'all' | FoodType>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive'>('all');

  // Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [kitchenStationId, setKitchenStationId] = useState('');
  const [description, setDescription] = useState('');
  const [priceRupees, setPriceRupees] = useState('');
  const [gstInclusive, setGstInclusive] = useState(false);
  const [foodType, setFoodType] = useState<FoodType>('veg');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [isAvailable, setIsAvailable] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<MenuItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Timed Disable / Snooze Modal State
  const [snoozeTarget, setSnoozeTarget] = useState<MenuItem | null>(null);
  const [snoozePreset, setSnoozePreset] = useState<
    'indefinite' | '1h' | '2h' | '4h' | 'midnight' | 'custom'
  >('2h');
  const [snoozeCustomUntil, setSnoozeCustomUntil] = useState('');
  const [snoozeReason, setSnoozeReason] = useState('');
  const [savingSnooze, setSavingSnooze] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [menuList, catList, settingsRes, stationList] = await Promise.all([
        api.menuItems.list(),
        api.categories.list(),
        api.settings.get(),
        api.kitchen.stations(),
      ]);
      setItems(menuList);
      setCategories(catList);
      setSettings(settingsRes.settings);
      setTaxRates(settingsRes.taxRates);
      setStations(stationList);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to load menu items.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeTaxRate = useMemo(() => {
    if (!settings) return taxRates[0] ?? null;
    return taxRates.find((t) => t.id === settings.taxRateId) ?? taxRates[0] ?? null;
  }, [settings, taxRates]);

  const gstConfig = useMemo(
    () => ({
      gstEnabled: settings?.gstEnabled ?? true,
      rateBps: activeTaxRate?.rateBps ?? 500,
      cgstBps: activeTaxRate?.cgstBps ?? 250,
      sgstBps: activeTaxRate?.sgstBps ?? 250,
    }),
    [settings, activeTaxRate]
  );

  const menuGstSummary = useMemo(() => {
    if (items.length === 0) {
      return settings?.gstInclusive ? 'inclusive' : 'exclusive';
    }
    let inclusiveCount = 0;
    let exclusiveCount = 0;
    for (const item of items) {
      const isIncl =
        typeof item.gstInclusive === 'boolean'
          ? item.gstInclusive
          : Boolean(settings?.gstInclusive);
      if (isIncl) inclusiveCount += 1;
      else exclusiveCount += 1;
    }
    if (inclusiveCount > 0 && exclusiveCount > 0) return 'mixed';
    return inclusiveCount > 0 ? 'inclusive' : 'exclusive';
  }, [items, settings]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, MenuCategory>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const stationMap = useMemo(() => {
    const map = new Map<string, KitchenStation>();
    for (const st of stations) map.set(st.id, st);
    return map;
  }, [stations]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filterCategory !== 'all' && item.categoryId !== filterCategory) return false;
      if (filterFoodType !== 'all' && item.foodType !== filterFoodType) return false;
      if (filterStatus === 'active' && !item.isActive) return false;
      if (filterStatus === 'inactive' && item.isActive) return false;
      if (q) {
        const catName = categoryMap.get(item.categoryId)?.name.toLowerCase() ?? '';
        if (
          !item.name.toLowerCase().includes(q) &&
          !item.description.toLowerCase().includes(q) &&
          !catName.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [items, filterCategory, filterFoodType, filterStatus, search, categoryMap]);

  function openCreate() {
    setEditing(null);
    setName('');
    setCategoryId(categories[0]?.id ?? '');
    const defaultSt = stations.find((st) => st.isActive && st.isDefault) ?? stations.find((st) => st.isActive);
    setKitchenStationId(defaultSt?.id ?? '');
    setDescription('');
    setPriceRupees('');
    setGstInclusive(Boolean(settings?.gstInclusive));
    setFoodType('veg');
    setImageUrl(null);
    setIsAvailable(true);
    setIsActive(true);
    setModalOpen(true);
  }

  function openEdit(item: MenuItem) {
    setEditing(item);
    setName(item.name);
    setCategoryId(item.categoryId);
    setKitchenStationId(item.kitchenStationId ?? '');
    setDescription(item.description);
    setPriceRupees(paiseToRupeeString(item.pricePaise));
    setGstInclusive(
      typeof item.gstInclusive === 'boolean'
        ? item.gstInclusive
        : Boolean(settings?.gstInclusive)
    );
    setFoodType(item.foodType);
    setImageUrl(item.imageUrl);
    setIsAvailable(item.isAvailable);
    setIsActive(item.isActive);
    setModalOpen(true);
  }

  async function handleBulkGstMode(nextInclusive: boolean) {
    if (updatingGstMode) return;
    setUpdatingGstMode(true);
    try {
      const res = await api.menuItems.bulkSetGstMode(nextInclusive);
      if (res.settings) {
        setSettings(res.settings);
      }
      onSuccess(
        `Updated ${res.updatedCount} menu item(s) to ${
          nextInclusive
            ? 'Include GST (GST included inside price)'
            : 'Exclude GST (Main Price + GST)'
        }.`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update menu GST pricing mode.');
    } finally {
      setUpdatingGstMode(false);
    }
  }

  async function handleImageFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      onError('Image must be smaller than 2 MB.');
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to read image file.'));
        reader.readAsDataURL(file);
      });
      const res = await api.uploads.uploadImage(dataUrl);
      setImageUrl(res.url);
      onSuccess('Item image uploaded.');
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Image upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const pricePaise = rupeesToPaise(priceRupees);
    if (pricePaise <= 0 && priceRupees.trim() !== '0') {
      onError('Please enter a valid item price.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        categoryId,
        kitchenStationId: kitchenStationId || null,
        name: name.trim(),
        description: description.trim(),
        pricePaise,
        gstInclusive,
        foodType,
        imageUrl,
        isAvailable,
        isActive,
      };
      if (editing) {
        await api.menuItems.update(editing.id, payload);
        onSuccess(`"${payload.name}" updated.`);
      } else {
        await api.menuItems.create(payload);
        onSuccess(`"${payload.name}" added to menu.`);
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to save menu item.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(item: MenuItem) {
    try {
      await api.menuItems.patchStatus(item.id, { isActive: !item.isActive });
      onSuccess(`"${item.name}" marked ${!item.isActive ? 'active' : 'inactive'}.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update status.');
    }
  }

  async function handleToggleAvailable(item: MenuItem) {
    if (item.isAvailable) {
      // Open timed-disable / out-of-stock modal so owner can pick indefinite or specific duration
      const defaultCustom = new Date(Date.now() + 2 * 60 * 60 * 1000);
      const localIso = new Date(
        defaultCustom.getTime() - defaultCustom.getTimezoneOffset() * 60000
      )
        .toISOString()
        .slice(0, 16);
      setSnoozeTarget(item);
      setSnoozePreset('2h');
      setSnoozeCustomUntil(localIso);
      setSnoozeReason('');
      return;
    }

    try {
      await api.menuItems.patchStatus(item.id, { isAvailable: true, disabledUntil: null });
      onSuccess(`"${item.name}" is now available on OS & Zomato.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update availability.');
    }
  }

  async function handleConfirmSnooze(e: FormEvent) {
    e.preventDefault();
    if (!snoozeTarget || savingSnooze) return;

    let disabledUntil: string | null = null;
    if (snoozePreset === '1h') {
      disabledUntil = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    } else if (snoozePreset === '2h') {
      disabledUntil = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    } else if (snoozePreset === '4h') {
      disabledUntil = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString();
    } else if (snoozePreset === 'midnight') {
      const endOfDay = new Date();
      endOfDay.setHours(23, 59, 0, 0);
      if (endOfDay.getTime() <= Date.now()) {
        endOfDay.setDate(endOfDay.getDate() + 1);
      }
      disabledUntil = endOfDay.toISOString();
    } else if (snoozePreset === 'custom') {
      if (!snoozeCustomUntil) {
        onError('Select a re-enable date and time.');
        return;
      }
      const parsed = new Date(snoozeCustomUntil);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        onError('Re-enable time must be in the future.');
        return;
      }
      disabledUntil = parsed.toISOString();
    }

    setSavingSnooze(true);
    try {
      await api.menuItems.patchStatus(snoozeTarget.id, {
        isAvailable: false,
        disabledUntil,
        disabledReason: snoozeReason.trim() || null,
      });
      onSuccess(
        disabledUntil
          ? `"${snoozeTarget.name}" disabled on OS & Zomato until ${new Date(disabledUntil).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}.`
          : `"${snoozeTarget.name}" marked unavailable on OS & Zomato.`
      );
      setSnoozeTarget(null);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to disable menu item.');
    } finally {
      setSavingSnooze(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.menuItems.remove(deleteTarget.id);
      onSuccess(`Deleted "${deleteTarget.name}" (synced removal to Zomato; invoice history preserved).`);
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to delete menu item.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Menu Items</h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage dishes, pricing, Veg/Non-Veg tags, availability, and photography.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          disabled={categories.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Add Menu Item
        </button>
      </div>

      {/* Search & Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search items by name or description..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          aria-label="Filter by category"
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
        >
          <option value="all">All Categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={filterFoodType}
          onChange={(e) => setFilterFoodType(e.target.value as 'all' | FoodType)}
          aria-label="Filter by food type"
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
        >
          <option value="all">Veg &amp; Non-Veg</option>
          <option value="veg">Veg Only</option>
          <option value="non_veg">Non-Veg Only</option>
        </select>

        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value as 'all' | 'active' | 'inactive')}
          aria-label="Filter by status"
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      {/* Menu Price GST Option Switcher */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-slate-900">
            Menu Price GST Option
            {gstConfig.gstEnabled && gstConfig.rateBps > 0 ? (
              <span className="ml-2 font-mono text-xs font-medium text-slate-600">
                (Active GST: {formatBps(gstConfig.rateBps)})
              </span>
            ) : (
              <span className="ml-2 text-xs font-medium text-amber-700">
                (GST Disabled in Settings)
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 mt-0.5">
            {menuGstSummary === 'mixed'
              ? 'Custom mix: some items include GST and some exclude GST. Choose an option to apply to all items, or edit per dish.'
              : menuGstSummary === 'inclusive'
                ? 'GST Included: e.g. ₹200 item auto-splits base + GST inside ₹200 (no extra GST added on bill).'
                : 'GST Excluded: e.g. ₹200 item adds GST on top of ₹200 at billing (Main Price + GST).'}
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center p-1 bg-slate-100 rounded-lg gap-1 shrink-0">
          <button
            type="button"
            disabled={updatingGstMode}
            onClick={() => void handleBulkGstMode(false)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap disabled:opacity-50 ${
              menuGstSummary === 'exclusive'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            Price Exclude GST (Price + GST)
          </button>
          <button
            type="button"
            disabled={updatingGstMode}
            onClick={() => void handleBulkGstMode(true)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap disabled:opacity-50 ${
              menuGstSummary === 'inclusive'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            Price Include GST (GST in Price)
          </button>
        </div>
      </div>

      {/* Menu Items Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-14 bg-slate-100 rounded" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-12 text-center">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              No menu items match your filters
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Try clearing search filters or add a new item to your restaurant menu.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-4 px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-md"
            >
              Add Menu Item
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                  <th className="py-3 px-5">Item</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4 text-right">Price</th>
                  <th className="py-3 px-4">Availability</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.map((item) => {
                  const category = categoryMap.get(item.categoryId);
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-5">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-9 rounded overflow-hidden border border-slate-200 shrink-0">
                            <DishVisual
                              imageUrl={item.imageUrl}
                              name={item.name}
                              foodType={item.foodType}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{item.name}</div>
                            {item.description && (
                              <div className="text-xs text-slate-500 truncate max-w-xs">
                                {item.description}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        <div>
                          {category?.name ?? 'Uncategorized'}
                          {category && !category.isActive && (
                            <span className="ml-1.5 text-amber-700">(Category Inactive)</span>
                          )}
                        </div>
                        {item.kitchenStationId && stationMap.get(item.kitchenStationId) && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Station: {stationMap.get(item.kitchenStationId)?.name}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                          <VegMarker foodType={item.foodType} />
                          <span>{item.foodType === 'veg' ? 'Veg' : 'Non-Veg'}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatINR(item.pricePaise)}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            !gstConfig.gstEnabled || gstConfig.rateBps <= 0
                              ? 'text-slate-400'
                              : (item.gstInclusive ?? settings?.gstInclusive)
                                ? 'text-blue-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {!gstConfig.gstEnabled || gstConfig.rateBps <= 0
                            ? 'GST Off'
                            : (item.gstInclusive ?? settings?.gstInclusive)
                              ? `Incl. ${formatBps(gstConfig.rateBps)} GST`
                              : `+ ${formatBps(gstConfig.rateBps)} GST`}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleToggleAvailable(item)}
                          title={
                            item.isAvailable
                              ? 'Click to mark unavailable or disable for a specific time (syncs to Zomato)'
                              : 'Click to re-enable now on OS & Zomato'
                          }
                          className={`text-xs font-medium px-2.5 py-1 rounded border transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                            item.isAvailable
                              ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                              : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                          }`}
                        >
                          {!item.isAvailable && item.disabledUntil && (
                            <Clock className="w-3 h-3 shrink-0" />
                          )}
                          {item.isAvailable
                            ? 'Available'
                            : item.disabledUntil
                              ? `Off until ${new Date(item.disabledUntil).toLocaleTimeString('en-IN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}`
                              : 'Unavailable'}
                        </button>
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(item)}
                          className={`text-xs font-semibold px-2.5 py-1 rounded border transition-colors whitespace-nowrap ${
                            item.isActive
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {item.isActive ? 'Active' : 'Inactive'}
                        </button>
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Item Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden my-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                {editing ? 'Edit Menu Item' : 'Add Menu Item'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="item-name">
                    Item Name
                  </label>
                  <input
                    id="item-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="e.g., Paneer Tikka"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="item-cat">
                    Category
                  </label>
                  <select
                    id="item-cat"
                    required
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="item-price">
                    Price (₹)
                  </label>
                  <input
                    id="item-price"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={priceRupees}
                    onChange={(e) => setPriceRupees(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="200.00"
                  />
                </div>

                {stations.length > 0 && (
                  <div className="sm:col-span-2">
                    <label
                      className="block text-sm font-medium text-slate-700 mb-1"
                      htmlFor="item-station"
                    >
                      Kitchen Station (for KOT Routing)
                    </label>
                    <select
                      id="item-station"
                      value={kitchenStationId}
                      onChange={(e) => setKitchenStationId(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="">Default Station</option>
                      {stations
                        .filter((st) => st.isActive || st.id === kitchenStationId)
                        .map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>

              {/* 2-Option GST Price Mode */}
              <div>
                <span className="block text-sm font-medium text-slate-700 mb-1.5">
                  Menu Price GST Calculation
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setGstInclusive(false)}
                    className={`text-left p-3 rounded-md border transition-colors ${
                      !gstInclusive
                        ? 'border-slate-900 bg-slate-900/5 ring-1 ring-slate-900'
                        : 'border-slate-300 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">
                      Price Exclude GST (Main Price + GST)
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      Adds GST on top of entered price
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setGstInclusive(true)}
                    className={`text-left p-3 rounded-md border transition-colors ${
                      gstInclusive
                        ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600'
                        : 'border-slate-300 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">
                      Price Include GST (GST in Price)
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      Auto-calculates GST inside entered price
                    </div>
                  </button>
                </div>

                {(() => {
                  const samplePaise = priceRupees.trim() ? rupeesToPaise(priceRupees) : 20000;
                  const preview = previewItemGstPrice(samplePaise, gstInclusive, gstConfig);
                  return (
                    <div className="mt-2 px-3 py-2 rounded bg-slate-50 border border-slate-200 text-xs text-slate-700 font-mono tabular-nums flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {priceRupees.trim() ? 'Preview' : 'Example (₹200)'}: Base{' '}
                        {formatINR(preview.taxableAmountPaise)}
                        {preview.gstRateBps > 0
                          ? ` + GST (${formatBps(preview.gstRateBps)}) ${formatINR(preview.totalTaxPaise)}`
                          : ' (GST Off)'}
                      </span>
                      <span className="font-bold text-slate-900">
                        Bill Total: {formatINR(preview.grandTotalPaise)}
                      </span>
                    </div>
                  );
                })()}
              </div>

              <div>
                <span className="block text-sm font-medium text-slate-700 mb-1.5">Food Type</span>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setFoodType('veg')}
                    className={`flex items-center justify-center gap-2 py-2 px-3 rounded-md border text-sm font-medium transition-colors ${
                      foodType === 'veg'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <VegMarker foodType="veg" />
                    Vegetarian
                  </button>
                  <button
                    type="button"
                    onClick={() => setFoodType('non_veg')}
                    className={`flex items-center justify-center gap-2 py-2 px-3 rounded-md border text-sm font-medium transition-colors ${
                      foodType === 'non_veg'
                        ? 'border-red-600 bg-red-50 text-red-900'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <VegMarker foodType="non_veg" />
                    Non-Vegetarian
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="item-desc">
                  Description
                </label>
                <textarea
                  id="item-desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  placeholder="Ingredients or serving note..."
                />
              </div>

              <div>
                <span className="block text-sm font-medium text-slate-700 mb-1.5">Item Image</span>
                <div className="flex items-center gap-4">
                  <div className="w-20 h-15 rounded-md overflow-hidden border border-slate-200 shrink-0">
                    <DishVisual
                      imageUrl={imageUrl}
                      name={name || 'Dish'}
                      foodType={foodType}
                      className="w-20 h-15"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploading ? 'Uploading...' : 'Upload Image'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        disabled={uploading}
                        onChange={handleImageFile}
                      />
                    </label>
                    {imageUrl && (
                      <button
                        type="button"
                        onClick={() => setImageUrl(null)}
                        className="px-2.5 py-2 text-xs text-red-600 hover:text-red-700"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-2.5">
                  <span className="block text-[11px] font-medium text-slate-500 mb-1.5">
                    Or quick-pick a dish photo
                  </span>
                  <div className="grid grid-cols-6 sm:grid-cols-9 gap-1.5 max-h-24 overflow-y-auto pos-scroll p-0.5">
                    {PRESET_DISH_IMAGES.map((preset) => {
                      const isPicked = imageUrl === preset.url;
                      return (
                        <button
                          key={preset.url}
                          type="button"
                          title={preset.label}
                          onClick={() => setImageUrl(preset.url)}
                          className={`relative aspect-[4/3] rounded overflow-hidden border transition-all ${
                            isPicked
                              ? 'border-blue-600 ring-2 ring-blue-600'
                              : 'border-slate-200 hover:border-slate-400'
                          }`}
                        >
                          <img
                            src={preset.url}
                            alt={preset.label}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-6 pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={isAvailable}
                    onChange={(e) => setIsAvailable(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  Currently Available
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  Active in Menu
                </label>
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || uploading}
                  className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editing ? 'Update Item' : 'Create Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Menu Item"
        message={`Are you sure you want to delete "${deleteTarget?.name}"? It will also be removed from Zomato menu sync, while historical invoice records remain unchanged.`}
        busy={deleting}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Timed Disable / Snooze Modal */}
      {snoozeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Disable Item on OS &amp; Zomato
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 truncate max-w-xs">
                  {snoozeTarget.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSnoozeTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmSnooze} className="p-5 space-y-4">
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2">
                  Disable Duration (auto re-enables on POS &amp; Zomato when timer ends)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: '1h', label: 'For 1 Hour' },
                      { id: '2h', label: 'For 2 Hours' },
                      { id: '4h', label: 'For 4 Hours' },
                      { id: 'midnight', label: 'Until Midnight' },
                      { id: 'indefinite', label: 'Until Re-enabled' },
                      { id: 'custom', label: 'Custom Date & Time' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSnoozePreset(opt.id)}
                      className={`px-3 py-2 text-xs font-semibold rounded-md border text-left transition-colors ${
                        snoozePreset === opt.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {snoozePreset === 'custom' && (
                <div>
                  <label
                    htmlFor="snooze-custom-until"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Re-enable Date &amp; Time
                  </label>
                  <input
                    id="snooze-custom-until"
                    type="datetime-local"
                    required
                    value={snoozeCustomUntil}
                    onChange={(e) => setSnoozeCustomUntil(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="snooze-reason"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Reason (optional)
                </label>
                <input
                  id="snooze-reason"
                  type="text"
                  value={snoozeReason}
                  onChange={(e) => setSnoozeReason(e.target.value)}
                  placeholder="e.g., Raw material out of stock"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSnoozeTarget(null)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSnooze}
                  className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-md disabled:opacity-50"
                >
                  {savingSnooze ? 'Updating...' : 'Disable & Sync to Zomato'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
