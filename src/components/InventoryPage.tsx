import {
  AlertTriangle,
  BookOpen,
  Boxes,
  ClipboardList,
  Edit2,
  PackagePlus,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { formatINR, paiseToRupeeString, rupeesToPaise } from '../../shared/money.ts';
import type {
  InventoryOverview,
  InventoryUnit,
  MenuItem,
  RawMaterial,
  RecipeIngredient,
  StockMovementType,
  UserRole,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';
import { VegMarker } from './DishVisual.tsx';

interface InventoryPageProps {
  userRole: UserRole;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

type InventoryTab = 'stock' | 'recipes' | 'purchases' | 'ledger';

const UNITS: InventoryUnit[] = ['kg', 'g', 'L', 'mL', 'pcs'];

function formatStockQty(qty: number, unit: InventoryUnit): string {
  const formatted = Number.isInteger(qty) ? String(qty) : qty.toFixed(2).replace(/\.?0+$/, '');
  return `${formatted} ${unit}`;
}

export function InventoryPage({ userRole, onSuccess, onError }: InventoryPageProps) {
  const [activeTab, setActiveTab] = useState<InventoryTab>('stock');
  const [overview, setOverview] = useState<InventoryOverview>({
    materials: [],
    recipes: [],
    suppliers: [],
    purchases: [],
    movements: [],
  });
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Stock filters
  const [stockSearch, setStockSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low'>('all');

  // Material Add/Edit Modal
  const [matModalOpen, setMatModalOpen] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState<RawMaterial | null>(null);
  const [matName, setMatName] = useState('');
  const [matSku, setMatSku] = useState('');
  const [matCategory, setMatCategory] = useState('Vegetables');
  const [matUnit, setMatUnit] = useState<InventoryUnit>('kg');
  const [matStock, setMatStock] = useState('');
  const [matReorder, setMatReorder] = useState('');
  const [matCostRupees, setMatCostRupees] = useState('');
  const [savingMat, setSavingMat] = useState(false);

  // Stock Adjust / Wastage Modal
  const [adjustTarget, setAdjustTarget] = useState<RawMaterial | null>(null);
  const [adjustType, setAdjustType] = useState<'adjustment' | 'wastage'>('adjustment');
  const [adjustDirection, setAdjustDirection] = useState<'add' | 'deduct'>('deduct');
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustNotes, setAdjustNotes] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  // Recipe Management State
  const [recipeSearch, setRecipeSearch] = useState('');
  const [selectedMenuItemId, setSelectedMenuItemId] = useState<string>('');
  const [draftIngredients, setDraftIngredients] = useState<RecipeIngredient[]>([]);
  const [savingRecipe, setSavingRecipe] = useState(false);

  // Purchase & Suppliers State
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supGstin, setSupGstin] = useState('');
  const [supAddress, setSupAddress] = useState('');
  const [savingSup, setSavingSup] = useState(false);

  const [purchaseSupplierId, setPurchaseSupplierId] = useState('');
  const [purchaseInvoiceRef, setPurchaseInvoiceRef] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [purchaseNotes, setPurchaseNotes] = useState('');
  const [purchaseLines, setPurchaseLines] = useState<
    Array<{ rawMaterialId: string; quantity: string; unitCostRupees: string }>
  >([]);
  const [savingPurchase, setSavingPurchase] = useState(false);

  // Ledger filters
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<'all' | StockMovementType>('all');
  const [ledgerSearch, setLedgerSearch] = useState('');

  const isAdmin = userRole === 'admin';

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [invData, items] = await Promise.all([
        api.inventory.overview(),
        api.menuItems.list(),
      ]);
      setOverview(invData);
      setMenuItems(items);
      setSelectedMenuItemId((curr) => (curr && items.some((i) => i.id === curr) ? curr : items[0]?.id ?? ''));
      setPurchaseSupplierId((curr) =>
        curr && invData.suppliers.some((s) => s.id === curr)
          ? curr
          : invData.suppliers[0]?.id ?? ''
      );
      setPurchaseLines((curr) =>
        curr.length > 0
          ? curr
          : invData.materials[0]
            ? [
                {
                  rawMaterialId: invData.materials[0].id,
                  quantity: '5',
                  unitCostRupees: paiseToRupeeString(invData.materials[0].avgUnitCostPaise),
                },
              ]
            : []
      );
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to load inventory data.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const materialMap = useMemo(() => {
    const map = new Map<string, RawMaterial>();
    for (const m of overview.materials) map.set(m.id, m);
    return map;
  }, [overview.materials]);

  const recipeByMenuId = useMemo(() => {
    const map = new Map<string, RecipeIngredient[]>();
    for (const rec of overview.recipes) map.set(rec.menuItemId, rec.ingredients);
    return map;
  }, [overview.recipes]);

  // Sync draft recipe whenever selected dish changes
  useEffect(() => {
    if (!selectedMenuItemId) {
      setDraftIngredients([]);
      return;
    }
    const existing = recipeByMenuId.get(selectedMenuItemId) ?? [];
    setDraftIngredients(existing.map((e) => ({ ...e })));
  }, [selectedMenuItemId, recipeByMenuId]);

  const stockKpis = useMemo(() => {
    let lowCount = 0;
    let totalValuePaise = 0;
    for (const m of overview.materials) {
      if (m.currentStock <= m.reorderLevel) lowCount += 1;
      totalValuePaise += Math.round(m.currentStock * m.avgUnitCostPaise);
    }
    return {
      totalMaterials: overview.materials.length,
      lowCount,
      totalValuePaise,
    };
  }, [overview.materials]);

  const filteredMaterials = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return overview.materials.filter((m) => {
      if (stockFilter === 'low' && m.currentStock > m.reorderLevel) return false;
      if (
        q &&
        !m.name.toLowerCase().includes(q) &&
        !m.sku.toLowerCase().includes(q) &&
        !m.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [overview.materials, stockSearch, stockFilter]);

  function computeRecipeCostPaise(ingredients: RecipeIngredient[]): number {
    let total = 0;
    for (const ing of ingredients) {
      const mat = materialMap.get(ing.rawMaterialId);
      if (mat && ing.quantityPerUnit > 0) {
        total += Math.round(ing.quantityPerUnit * mat.avgUnitCostPaise);
      }
    }
    return total;
  }

  const filteredRecipeMenu = useMemo(() => {
    const q = recipeSearch.trim().toLowerCase();
    return menuItems.filter((item) => !q || item.name.toLowerCase().includes(q));
  }, [menuItems, recipeSearch]);

  const selectedMenuItem = useMemo(
    () => menuItems.find((m) => m.id === selectedMenuItemId) ?? null,
    [menuItems, selectedMenuItemId]
  );

  const draftRecipeCostPaise = useMemo(
    () => computeRecipeCostPaise(draftIngredients),
    [draftIngredients, materialMap]
  );

  const filteredMovements = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return overview.movements.filter((m) => {
      if (ledgerTypeFilter !== 'all' && m.movementType !== ledgerTypeFilter) return false;
      if (
        q &&
        !m.materialNameSnapshot.toLowerCase().includes(q) &&
        !m.referenceLabel.toLowerCase().includes(q) &&
        !m.notes.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [overview.movements, ledgerTypeFilter, ledgerSearch]);

  function openCreateMaterial() {
    setEditingMaterial(null);
    setMatName('');
    setMatSku('');
    setMatCategory('Vegetables');
    setMatUnit('kg');
    setMatStock('10');
    setMatReorder('3');
    setMatCostRupees('80.00');
    setMatModalOpen(true);
  }

  function openEditMaterial(m: RawMaterial) {
    setEditingMaterial(m);
    setMatName(m.name);
    setMatSku(m.sku);
    setMatCategory(m.category);
    setMatUnit(m.unit);
    setMatStock(String(m.currentStock));
    setMatReorder(String(m.reorderLevel));
    setMatCostRupees(paiseToRupeeString(m.avgUnitCostPaise));
    setMatModalOpen(true);
  }

  async function handleSaveMaterial(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin || savingMat) return;
    setSavingMat(true);
    try {
      const avgUnitCostPaise = rupeesToPaise(matCostRupees);
      const reorderLevel = Math.max(0, Number(matReorder) || 0);
      if (editingMaterial) {
        await api.inventory.updateMaterial(editingMaterial.id, {
          name: matName.trim(),
          sku: matSku.trim(),
          category: matCategory.trim(),
          unit: matUnit,
          reorderLevel,
          avgUnitCostPaise,
        });
        onSuccess(`Updated raw material "${matName.trim()}".`);
      } else {
        await api.inventory.createMaterial({
          name: matName.trim(),
          sku: matSku.trim() || undefined,
          category: matCategory.trim(),
          unit: matUnit,
          currentStock: Math.max(0, Number(matStock) || 0),
          reorderLevel,
          avgUnitCostPaise,
        });
        onSuccess(`Added "${matName.trim()}" to raw material inventory.`);
      }
      setMatModalOpen(false);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to save raw material.');
    } finally {
      setSavingMat(false);
    }
  }

  function openAdjustModal(m: RawMaterial, defaultType: 'adjustment' | 'wastage' = 'adjustment') {
    setAdjustTarget(m);
    setAdjustType(defaultType);
    setAdjustDirection('deduct');
    setAdjustQty('');
    setAdjustNotes('');
  }

  async function handleSubmitAdjust(e: FormEvent) {
    e.preventDefault();
    if (!adjustTarget || !isAdmin || adjusting) return;
    const rawQty = Math.abs(Number(adjustQty) || 0);
    if (rawQty <= 0) {
      onError('Enter a valid quantity greater than 0.');
      return;
    }
    const sign = adjustType === 'wastage' || adjustDirection === 'deduct' ? -1 : 1;
    setAdjusting(true);
    try {
      await api.inventory.adjustMaterial(adjustTarget.id, {
        quantityDelta: sign * rawQty,
        movementType: adjustType,
        notes: adjustNotes.trim() || undefined,
      });
      onSuccess(
        `Updated stock for ${adjustTarget.name} (${sign > 0 ? '+' : '-'}${rawQty} ${adjustTarget.unit}).`
      );
      setAdjustTarget(null);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to adjust stock.');
    } finally {
      setAdjusting(false);
    }
  }

  function handleAddIngredientRow() {
    const unused =
      overview.materials.find(
        (m) => !draftIngredients.some((d) => d.rawMaterialId === m.id)
      ) ?? overview.materials[0];
    if (!unused) {
      onError('Add raw materials first before creating recipes.');
      return;
    }
    setDraftIngredients((prev) => [...prev, { rawMaterialId: unused.id, quantityPerUnit: 0.1 }]);
  }

  async function handleSaveRecipe() {
    if (!selectedMenuItem || !isAdmin || savingRecipe) return;
    setSavingRecipe(true);
    try {
      const cleaned = draftIngredients.filter((d) => d.rawMaterialId && d.quantityPerUnit > 0);
      await api.inventory.saveRecipe(selectedMenuItem.id, cleaned);
      onSuccess(`Saved recipe for "${selectedMenuItem.name}" (${cleaned.length} ingredient(s)).`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to save dish recipe.');
    } finally {
      setSavingRecipe(false);
    }
  }

  async function handleCreateSupplier(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin || savingSup) return;
    setSavingSup(true);
    try {
      const created = await api.inventory.createSupplier({
        name: supName.trim(),
        contactName: supContact.trim(),
        phone: supPhone.trim(),
        gstin: supGstin.trim(),
        address: supAddress.trim(),
      });
      setSupplierModalOpen(false);
      setSupName('');
      setSupContact('');
      setSupPhone('');
      setSupGstin('');
      setSupAddress('');
      setPurchaseSupplierId(created.id);
      onSuccess(`Supplier "${created.name}" added.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to add supplier.');
    } finally {
      setSavingSup(false);
    }
  }

  function handleAddPurchaseLine() {
    const mat = overview.materials[0];
    if (!mat) {
      onError('Create at least one raw material first.');
      return;
    }
    setPurchaseLines((prev) => [
      ...prev,
      {
        rawMaterialId: mat.id,
        quantity: '1',
        unitCostRupees: paiseToRupeeString(mat.avgUnitCostPaise),
      },
    ]);
  }

  async function handleRecordPurchase(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin || savingPurchase) return;
    if (!purchaseSupplierId) {
      onError('Select a supplier first.');
      return;
    }
    const validLines = purchaseLines
      .map((l) => ({
        rawMaterialId: l.rawMaterialId,
        quantity: Number(l.quantity) || 0,
        unitCostPaise: rupeesToPaise(l.unitCostRupees),
      }))
      .filter((l) => l.rawMaterialId && l.quantity > 0);

    if (validLines.length === 0) {
      onError('Add at least one purchase item with quantity > 0.');
      return;
    }

    setSavingPurchase(true);
    try {
      const created = await api.inventory.createPurchase({
        supplierId: purchaseSupplierId,
        supplierInvoiceRef: purchaseInvoiceRef.trim() || undefined,
        purchaseDate,
        notes: purchaseNotes.trim() || undefined,
        items: validLines,
      });
      setPurchaseInvoiceRef('');
      setPurchaseNotes('');
      onSuccess(
        `Recorded purchase ${created.purchaseNumber} (${formatINR(created.totalAmountPaise)}). Stock updated automatically.`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to record purchase.');
    } finally {
      setSavingPurchase(false);
    }
  }

  const draftPurchaseTotalPaise = useMemo(() => {
    return purchaseLines.reduce((sum, line) => {
      const qty = Math.max(0, Number(line.quantity) || 0);
      const cost = rupeesToPaise(line.unitCostRupees);
      return sum + Math.round(qty * cost);
    }, 0);
  }, [purchaseLines]);

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Inventory &amp; Recipe Control
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track raw material stock, dish recipes with automatic POS deduction, supplier purchases,
            and stock ledger.
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center p-1 bg-slate-200/70 rounded-lg gap-1">
          {(
            [
              { id: 'stock', label: 'Raw Material Stock', icon: Boxes },
              { id: 'recipes', label: 'Recipe Management', icon: BookOpen },
              { id: 'purchases', label: 'Purchases & Suppliers', icon: Truck },
              { id: 'ledger', label: 'Stock Ledger', icon: ClipboardList },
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
      </div>

      {/* TAB 1: RAW MATERIAL STOCK */}
      {activeTab === 'stock' && (
        <div className="space-y-5">
          {/* KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-500">Tracked Raw Materials</div>
              <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {stockKpis.totalMaterials}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {overview.recipes.length} dish recipe(s) linked for auto-deduction
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Low / Reorder Alerts</span>
                {stockKpis.lowCount > 0 && <AlertTriangle className="w-4 h-4 text-amber-600" />}
              </div>
              <div
                className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                  stockKpis.lowCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {stockKpis.lowCount}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {stockKpis.lowCount > 0
                  ? 'Materials at or below reorder threshold'
                  : 'All stock levels above reorder threshold'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-500">Current Stock Valuation</div>
              <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(stockKpis.totalValuePaise)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Calculated using weighted average cost
              </div>
            </div>
          </div>

          {/* Search & Actions */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[200px] max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  placeholder="Search raw material, SKU, or category..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="inline-flex p-1 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setStockFilter('all')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded ${
                    stockFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  All ({overview.materials.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStockFilter('low')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded ${
                    stockFilter === 'low' ? 'bg-white text-amber-800 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Low Stock ({stockKpis.lowCount})
                </button>
              </div>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={openCreateMaterial}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Raw Material
              </button>
            )}
          </div>

          {/* Stock Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {loading ? (
              <div className="p-6 space-y-3">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-12 bg-slate-100 rounded" />
                ))}
              </div>
            ) : filteredMaterials.length === 0 ? (
              <div className="p-12 text-center">
                <Boxes className="w-10 h-10 text-slate-300 mx-auto" />
                <h3 className="mt-3 font-display text-sm font-semibold text-slate-900">
                  No raw materials found
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Add ingredients like Paneer, Butter, Flour, or Milk to enable recipe deduction.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                      <th className="py-3 px-5">Material</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4 text-right">Current Stock</th>
                      <th className="py-3 px-4 text-right">Reorder At</th>
                      <th className="py-3 px-4 text-right">Avg Cost / Unit</th>
                      <th className="py-3 px-4 text-right">Stock Value</th>
                      <th className="py-3 px-4">Health</th>
                      {isAdmin && <th className="py-3 px-5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredMaterials.map((mat) => {
                      const isOut = mat.currentStock <= 0;
                      const isLow = !isOut && mat.currentStock <= mat.reorderLevel;
                      const valuePaise = Math.round(mat.currentStock * mat.avgUnitCostPaise);
                      return (
                        <tr key={mat.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-5 whitespace-nowrap">
                            <div className="font-semibold text-slate-900">{mat.name}</div>
                            <div className="font-mono text-[11px] text-slate-500">{mat.sku}</div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                            {mat.category}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatStockQty(mat.currentStock, mat.unit)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                            {formatStockQty(mat.reorderLevel, mat.unit)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {formatINR(mat.avgUnitCostPaise)} / {mat.unit}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatINR(valuePaise)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 text-xs font-semibold rounded border ${
                                isOut
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : isLow
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              {isOut ? 'Out of Stock' : isLow ? 'Low Stock' : 'In Stock'}
                            </span>
                          </td>
                          {isAdmin && (
                            <td className="py-3 px-5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openAdjustModal(mat, 'adjustment')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                                >
                                  <SlidersHorizontal className="w-3 h-3" />
                                  Adjust / Waste
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditMaterial(mat)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                                >
                                  <Edit2 className="w-3 h-3" />
                                  Edit
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: RECIPE MANAGEMENT */}
      {activeTab === 'recipes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Menu Items List */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-slate-900">
                  Menu Dishes ({menuItems.length})
                </h2>
                <span className="text-xs text-slate-500">
                  {overview.recipes.length} mapped
                </span>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={recipeSearch}
                  onChange={(e) => setRecipeSearch(e.target.value)}
                  placeholder="Search menu item..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto pos-scroll">
              {filteredRecipeMenu.map((item) => {
                const ingredients = recipeByMenuId.get(item.id) ?? [];
                const costPaise = computeRecipeCostPaise(ingredients);
                const isSelected = item.id === selectedMenuItemId;
                const marginPct =
                  item.pricePaise > 0 && ingredients.length > 0
                    ? Math.round(((item.pricePaise - costPaise) / item.pricePaise) * 100)
                    : null;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedMenuItemId(item.id)}
                    className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <VegMarker foodType={item.foodType} />
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {item.name}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
                        {ingredients.length > 0
                          ? `${ingredients.length} ingredient(s) · Cost ${formatINR(costPaise)}`
                          : 'No recipe mapped'}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                        {formatINR(item.pricePaise)}
                      </div>
                      {marginPct !== null && (
                        <div className="font-mono text-[11px] font-semibold text-emerald-700 tabular-nums">
                          {marginPct}% margin
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Selected Dish Recipe Editor */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
            {!selectedMenuItem ? (
              <div className="py-12 text-center text-sm text-slate-500">
                Select a menu dish on the left to configure its recipe ingredients.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200">
                  <div>
                    <div className="flex items-center gap-2">
                      <VegMarker foodType={selectedMenuItem.foodType} />
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        {selectedMenuItem.name}
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      Ingredients below are automatically deducted from raw material stock whenever
                      this dish is billed in POS.
                    </p>
                  </div>

                  {isAdmin && (
                    <button
                      type="button"
                      onClick={handleAddIngredientRow}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Ingredient
                    </button>
                  )}
                </div>

                {/* Live Food Cost & Margin Preview */}
                <div className="grid grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">Menu Price</div>
                    <div className="mt-0.5 font-mono text-base font-bold text-slate-900 tabular-nums">
                      {formatINR(selectedMenuItem.pricePaise)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">Recipe Food Cost</div>
                    <div className="mt-0.5 font-mono text-base font-bold text-slate-900 tabular-nums">
                      {formatINR(draftRecipeCostPaise)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">Estimated Margin</div>
                    <div className="mt-0.5 font-mono text-base font-bold text-emerald-700 tabular-nums">
                      {selectedMenuItem.pricePaise > 0
                        ? `${Math.round(
                            ((selectedMenuItem.pricePaise - draftRecipeCostPaise) /
                              selectedMenuItem.pricePaise) *
                              100
                          )}%`
                        : '0%'}
                    </div>
                  </div>
                </div>

                {/* Ingredient Lines */}
                {draftIngredients.length === 0 ? (
                  <div className="py-10 text-center border border-dashed border-slate-300 rounded-lg">
                    <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
                    <p className="mt-2 text-xs text-slate-600">
                      No ingredients mapped for this dish yet.
                    </p>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={handleAddIngredientRow}
                        className="mt-3 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md"
                      >
                        Add First Ingredient
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {draftIngredients.map((row, idx) => {
                      const mat = materialMap.get(row.rawMaterialId);
                      const lineCost = mat
                        ? Math.round((row.quantityPerUnit || 0) * mat.avgUnitCostPaise)
                        : 0;
                      return (
                        <div
                          key={`${row.rawMaterialId}-${idx}`}
                          className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center bg-slate-50/60 border border-slate-200 rounded-md p-2.5"
                        >
                          <div className="sm:col-span-6">
                            <select
                              value={row.rawMaterialId}
                              disabled={!isAdmin}
                              onChange={(e) =>
                                setDraftIngredients((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, rawMaterialId: e.target.value } : p
                                  )
                                )
                              }
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                            >
                              {overview.materials.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name} ({m.unit})
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="sm:col-span-3 flex items-center gap-1.5">
                            <input
                              type="number"
                              step="0.001"
                              min="0.001"
                              disabled={!isAdmin}
                              value={row.quantityPerUnit}
                              onChange={(e) =>
                                setDraftIngredients((prev) =>
                                  prev.map((p, i) =>
                                    i === idx
                                      ? { ...p, quantityPerUnit: Number(e.target.value) || 0 }
                                      : p
                                  )
                                )
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                            />
                            <span className="text-xs font-mono text-slate-600 shrink-0">
                              {mat?.unit ?? ''}
                            </span>
                          </div>

                          <div className="sm:col-span-2 text-right font-mono text-xs font-semibold text-slate-800 tabular-nums">
                            {formatINR(lineCost)}
                          </div>

                          <div className="sm:col-span-1 text-right">
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDraftIngredients((prev) => prev.filter((_, i) => i !== idx))
                                }
                                aria-label="Remove ingredient"
                                className="p-1.5 text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {isAdmin && (
                  <div className="pt-3 border-t border-slate-200 flex justify-end">
                    <button
                      type="button"
                      disabled={savingRecipe}
                      onClick={() => void handleSaveRecipe()}
                      className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
                    >
                      {savingRecipe ? 'Saving Recipe...' : 'Save Dish Recipe'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: PURCHASES & SUPPLIERS */}
      {activeTab === 'purchases' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Record Purchase / GRN Form */}
            <form
              onSubmit={handleRecordPurchase}
              className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div className="flex items-center gap-2">
                  <PackagePlus className="w-4 h-4 text-blue-600" />
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Record Raw Material Purchase (GRN)
                  </h2>
                </div>
                <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                  Total: {formatINR(draftPurchaseTotalPaise)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="pur-supplier"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Supplier *
                  </label>
                  <select
                    id="pur-supplier"
                    required
                    disabled={!isAdmin}
                    value={purchaseSupplierId}
                    onChange={(e) => setPurchaseSupplierId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    {overview.suppliers.length === 0 ? (
                      <option value="">Add supplier first</option>
                    ) : (
                      overview.suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label htmlFor="pur-ref" className="block text-xs font-medium text-slate-700 mb-1">
                    Supplier Invoice #
                  </label>
                  <input
                    id="pur-ref"
                    type="text"
                    disabled={!isAdmin}
                    value={purchaseInvoiceRef}
                    onChange={(e) => setPurchaseInvoiceRef(e.target.value)}
                    placeholder="e.g., BILL-8421"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label htmlFor="pur-date" className="block text-xs font-medium text-slate-700 mb-1">
                    Purchase Date
                  </label>
                  <input
                    id="pur-date"
                    type="date"
                    disabled={!isAdmin}
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">Purchased Materials</span>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={handleAddPurchaseLine}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Material Line
                    </button>
                  )}
                </div>

                {purchaseLines.map((line, idx) => {
                  const mat = materialMap.get(line.rawMaterialId);
                  const lineTotal = Math.round(
                    (Math.max(0, Number(line.quantity) || 0) * rupeesToPaise(line.unitCostRupees))
                  );
                  return (
                    <div
                      key={idx}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-slate-50 border border-slate-200 rounded-md p-2"
                    >
                      <div className="sm:col-span-5">
                        <select
                          disabled={!isAdmin}
                          value={line.rawMaterialId}
                          onChange={(e) => {
                            const nextMat = materialMap.get(e.target.value);
                            setPurchaseLines((prev) =>
                              prev.map((p, i) =>
                                i === idx
                                  ? {
                                      ...p,
                                      rawMaterialId: e.target.value,
                                      unitCostRupees: nextMat
                                        ? paiseToRupeeString(nextMat.avgUnitCostPaise)
                                        : p.unitCostRupees,
                                    }
                                  : p
                              )
                            );
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                        >
                          {overview.materials.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} ({m.unit})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          disabled={!isAdmin}
                          value={line.quantity}
                          onChange={(e) =>
                            setPurchaseLines((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, quantity: e.target.value } : p))
                            )
                          }
                          placeholder={`Qty (${mat?.unit ?? ''})`}
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          disabled={!isAdmin}
                          value={line.unitCostRupees}
                          onChange={(e) =>
                            setPurchaseLines((prev) =>
                              prev.map((p, i) =>
                                i === idx ? { ...p, unitCostRupees: e.target.value } : p
                              )
                            )
                          }
                          placeholder="Rate ₹"
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                        />
                      </div>
                      <div className="sm:col-span-2 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                        {formatINR(lineTotal)}
                      </div>
                      <div className="sm:col-span-1 text-right">
                        {isAdmin && purchaseLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPurchaseLines((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="p-1 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={purchaseNotes}
                  onChange={(e) => setPurchaseNotes(e.target.value)}
                  placeholder="Optional delivery / quality note..."
                  className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
                {isAdmin && (
                  <button
                    type="submit"
                    disabled={savingPurchase || overview.suppliers.length === 0}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50 whitespace-nowrap"
                  >
                    {savingPurchase ? 'Recording...' : 'Record Purchase & Stock In'}
                  </button>
                )}
              </div>
            </form>

            {/* Suppliers Directory */}
            <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Suppliers ({overview.suppliers.length})
                  </h2>
                  <p className="text-xs text-slate-500">Vendors for raw material procurement</p>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setSupplierModalOpen(true)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Supplier
                  </button>
                )}
              </div>

              {overview.suppliers.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No suppliers added yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto pos-scroll">
                  {overview.suppliers.map((sup) => (
                    <div key={sup.id} className="px-5 py-3 space-y-0.5">
                      <div className="font-semibold text-sm text-slate-900">{sup.name}</div>
                      <div className="text-xs text-slate-600">
                        {[sup.contactName, sup.phone].filter(Boolean).join(' · ') || 'No contact'}
                      </div>
                      {(sup.gstin || sup.address) && (
                        <div className="text-[11px] font-mono text-slate-500">
                          {[sup.gstin ? `GSTIN: ${sup.gstin}` : '', sup.address]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Purchase History Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Purchase Bills History ({overview.purchases.length})
              </h2>
            </div>

            {overview.purchases.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                No purchase records yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                      <th className="py-3 px-5">PO #</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Supplier</th>
                      <th className="py-3 px-4">Invoice Ref</th>
                      <th className="py-3 px-4">Items</th>
                      <th className="py-3 px-5 text-right">Total Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview.purchases.map((pur) => (
                      <tr key={pur.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {pur.purchaseNumber}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {pur.purchaseDate}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-900 whitespace-nowrap">
                          {pur.supplierNameSnapshot}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {pur.supplierInvoiceRef || '—'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {pur.items
                            .map(
                              (it) =>
                                `${it.materialNameSnapshot} (${it.quantity} ${it.unitSnapshot})`
                            )
                            .join(', ')}
                        </td>
                        <td className="py-3 px-5 text-right font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatINR(pur.totalAmountPaise)}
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

      {/* TAB 4: STOCK LEDGER */}
      {activeTab === 'ledger' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder="Search material, invoice #, PO #, or note..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="inline-flex flex-wrap p-1 bg-slate-100 rounded-md gap-1">
              {(
                [
                  { id: 'all', label: 'All Movements' },
                  { id: 'auto_deduction', label: 'POS Auto-Deduction' },
                  { id: 'purchase', label: 'Purchase In' },
                  { id: 'adjustment', label: 'Adjustment' },
                  { id: 'wastage', label: 'Wastage' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLedgerTypeFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded ${
                    ledgerTypeFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {filteredMovements.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                No stock movements match your filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                      <th className="py-3 px-5">Date &amp; Time</th>
                      <th className="py-3 px-4">Material</th>
                      <th className="py-3 px-4">Movement</th>
                      <th className="py-3 px-4 text-right">Qty Delta</th>
                      <th className="py-3 px-4 text-right">Balance After</th>
                      <th className="py-3 px-4 text-right">Cost Impact</th>
                      <th className="py-3 px-4">Reference &amp; Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredMovements.map((mv) => {
                      const isPositive = mv.quantityDelta > 0;
                      return (
                        <tr key={mv.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-5 font-mono text-xs text-slate-600 whitespace-nowrap">
                            {new Date(mv.createdAt).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="py-3 px-4 font-semibold text-xs text-slate-900 whitespace-nowrap">
                            {mv.materialNameSnapshot}
                          </td>
                          <td className="py-3 px-4 text-xs whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 font-semibold rounded border ${
                                mv.movementType === 'purchase'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : mv.movementType === 'auto_deduction'
                                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                                    : mv.movementType === 'wastage'
                                      ? 'bg-red-50 text-red-700 border-red-200'
                                      : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {mv.movementType === 'auto_deduction'
                                ? 'Auto Deduction'
                                : mv.movementType === 'purchase'
                                  ? 'Purchase In'
                                  : mv.movementType === 'wastage'
                                    ? 'Wastage'
                                    : 'Adjustment'}
                            </span>
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap ${
                              isPositive ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {isPositive ? '+' : ''}
                            {formatStockQty(mv.quantityDelta, mv.unitSnapshot)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {formatStockQty(mv.balanceAfter, mv.unitSnapshot)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {formatINR(mv.totalCostPaise)}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            <span className="font-mono font-semibold text-slate-800 mr-1.5">
                              {mv.referenceLabel}
                            </span>
                            · {mv.notes} ({mv.createdByName})
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Add / Edit Raw Material */}
      {matModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden my-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                {editingMaterial ? 'Edit Raw Material' : 'Add Raw Material'}
              </h2>
              <button
                type="button"
                onClick={() => setMatModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveMaterial} className="p-6 space-y-4">
              <div>
                <label htmlFor="mat-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Material Name *
                </label>
                <input
                  id="mat-name"
                  type="text"
                  required
                  value={matName}
                  onChange={(e) => setMatName(e.target.value)}
                  placeholder="e.g., Fresh Malai Paneer"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mat-sku" className="block text-xs font-medium text-slate-700 mb-1">
                    SKU Code
                  </label>
                  <input
                    id="mat-sku"
                    type="text"
                    value={matSku}
                    onChange={(e) => setMatSku(e.target.value)}
                    placeholder="Auto if blank"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="mat-cat" className="block text-xs font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <input
                    id="mat-cat"
                    type="text"
                    value={matCategory}
                    onChange={(e) => setMatCategory(e.target.value)}
                    placeholder="Dairy / Vegetables"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mat-unit" className="block text-xs font-medium text-slate-700 mb-1">
                    Unit
                  </label>
                  <select
                    id="mat-unit"
                    value={matUnit}
                    onChange={(e) => setMatUnit(e.target.value as InventoryUnit)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="mat-cost" className="block text-xs font-medium text-slate-700 mb-1">
                    Avg Cost per Unit (₹)
                  </label>
                  <input
                    id="mat-cost"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={matCostRupees}
                    onChange={(e) => setMatCostRupees(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {!editingMaterial && (
                  <div>
                    <label
                      htmlFor="mat-stock"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Opening Stock
                    </label>
                    <input
                      id="mat-stock"
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={matStock}
                      onChange={(e) => setMatStock(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                )}

                <div className={editingMaterial ? 'col-span-2' : ''}>
                  <label
                    htmlFor="mat-reorder"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Low-Stock Alert Threshold
                  </label>
                  <input
                    id="mat-reorder"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={matReorder}
                    onChange={(e) => setMatReorder(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setMatModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMat}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingMat ? 'Saving...' : editingMaterial ? 'Update Material' : 'Add Material'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Adjust / Log Wastage */}
      {adjustTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                Adjust / Log Wastage · {adjustTarget.name}
              </h2>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitAdjust} className="p-6 space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 flex justify-between">
                <span>Current Stock Balance:</span>
                <span className="font-mono font-bold text-slate-900">
                  {formatStockQty(adjustTarget.currentStock, adjustTarget.unit)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustType('adjustment')}
                  className={`py-2 px-3 rounded-md border text-xs font-semibold ${
                    adjustType === 'adjustment'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Stock Audit Adjustment
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdjustType('wastage');
                    setAdjustDirection('deduct');
                  }}
                  className={`py-2 px-3 rounded-md border text-xs font-semibold ${
                    adjustType === 'wastage'
                      ? 'bg-red-700 text-white border-red-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Spoilage / Wastage
                </button>
              </div>

              {adjustType === 'adjustment' && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAdjustDirection('add')}
                    className={`py-1.5 px-3 rounded border text-xs font-medium ${
                      adjustDirection === 'add'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-300 text-slate-600'
                    }`}
                  >
                    + Add Stock
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdjustDirection('deduct')}
                    className={`py-1.5 px-3 rounded border text-xs font-medium ${
                      adjustDirection === 'deduct'
                        ? 'border-amber-600 bg-amber-50 text-amber-800'
                        : 'border-slate-300 text-slate-600'
                    }`}
                  >
                    - Deduct Stock
                  </button>
                </div>
              )}

              <div>
                <label htmlFor="adj-qty" className="block text-xs font-medium text-slate-700 mb-1">
                  Quantity ({adjustTarget.unit}) *
                </label>
                <input
                  id="adj-qty"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={adjustQty}
                  onChange={(e) => setAdjustQty(e.target.value)}
                  placeholder="0.50"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label htmlFor="adj-notes" className="block text-xs font-medium text-slate-700 mb-1">
                  Reason / Notes
                </label>
                <input
                  id="adj-notes"
                  type="text"
                  maxLength={160}
                  value={adjustNotes}
                  onChange={(e) => setAdjustNotes(e.target.value)}
                  placeholder={
                    adjustType === 'wastage'
                      ? 'e.g., Expired batch discarded'
                      : 'e.g., Physical stock recount'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adjusting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  {adjusting ? 'Updating...' : 'Apply Stock Update'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Supplier */}
      {supplierModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">Add Supplier</h2>
              <button
                type="button"
                onClick={() => setSupplierModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSupplier} className="p-6 space-y-3.5">
              <div>
                <label htmlFor="sup-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Vendor / Business Name *
                </label>
                <input
                  id="sup-name"
                  type="text"
                  required
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  placeholder="e.g., FreshHarvest Agro Traders"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="sup-contact"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Contact Person
                  </label>
                  <input
                    id="sup-contact"
                    type="text"
                    value={supContact}
                    onChange={(e) => setSupContact(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sup-phone"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Phone
                  </label>
                  <input
                    id="sup-phone"
                    type="tel"
                    value={supPhone}
                    onChange={(e) => setSupPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="sup-gstin" className="block text-xs font-medium text-slate-700 mb-1">
                  GSTIN (optional)
                </label>
                <input
                  id="sup-gstin"
                  type="text"
                  value={supGstin}
                  onChange={(e) => setSupGstin(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label htmlFor="sup-addr" className="block text-xs font-medium text-slate-700 mb-1">
                  Address
                </label>
                <input
                  id="sup-addr"
                  type="text"
                  value={supAddress}
                  onChange={(e) => setSupAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setSupplierModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSup}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingSup ? 'Saving...' : 'Save Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
