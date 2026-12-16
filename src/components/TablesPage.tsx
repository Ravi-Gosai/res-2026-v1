import {
  ArrowRight,
  Edit3,
  Plus,
  Printer,
  RefreshCw,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatINR } from '../../shared/money.ts';
import type {
  DiningArea,
  TableFloorStatus,
  TableSummary,
  UserRole,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface TablesPageProps {
  userRole: UserRole;
  workspaceTitle: string;
  onOpenTableInPos: (tableNumber: number) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const FLOOR_LEGEND: Array<{
  status: TableFloorStatus;
  label: string;
  swatchClass: string;
}> = [
  {
    status: 'available',
    label: 'Available',
    swatchClass: 'bg-white border border-slate-300',
  },
  {
    status: 'running',
    label: 'Running Table',
    swatchClass: 'bg-sky-100 border border-sky-200',
  },
  {
    status: 'printed',
    label: 'Printed Table',
    swatchClass: 'bg-emerald-100 border border-emerald-200',
  },
  {
    status: 'running_kot',
    label: 'Running KOT Table',
    swatchClass: 'bg-amber-100 border border-amber-200',
  },
];

function getTileClasses(status: TableFloorStatus, isSelected: boolean): string {
  const ring = isSelected ? 'ring-2 ring-slate-900 ring-offset-2' : '';
  switch (status) {
    case 'running':
      return `bg-sky-100/90 border-sky-200 text-slate-900 hover:border-sky-400 ${ring}`;
    case 'printed':
      return `bg-emerald-100/90 border-emerald-200 text-slate-900 hover:border-emerald-400 ${ring}`;
    case 'running_kot':
      return `bg-amber-100/90 border-amber-200 text-slate-900 hover:border-amber-400 ${ring}`;
    case 'available':
    default:
      return `bg-white border-slate-200 text-slate-900 hover:border-slate-400 ${ring}`;
  }
}

function getStatusSelectClasses(status: TableFloorStatus): string {
  switch (status) {
    case 'running':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'printed':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'running_kot':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'available':
    default:
      return 'bg-emerald-50/70 text-emerald-700 border-emerald-200';
  }
}

export function TablesPage({
  userRole,
  workspaceTitle,
  onOpenTableInPos,
  onSuccess,
  onError,
}: TablesPageProps) {
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [areas, setAreas] = useState<DiningArea[]>([]);
  const [loading, setLoading] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<'table' | 'area'>('table');
  const [selectedTableNumber, setSelectedTableNumber] = useState<number | null>(null);
  const [areaFilterId, setAreaFilterId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<TableFloorStatus | 'all'>('all');
  const [busy, setBusy] = useState(false);

  // Modals
  const [editingTable, setEditingTable] = useState<TableSummary | null>(null);
  const [editTableCode, setEditTableCode] = useState('');
  const [editTableAreaId, setEditTableAreaId] = useState('');
  const [editTableSeats, setEditTableSeats] = useState('4');

  const [addTableOpen, setAddTableOpen] = useState(false);
  const [newTableAreaId, setNewTableAreaId] = useState('');
  const [newTableCode, setNewTableCode] = useState('');
  const [newTableSeats, setNewTableSeats] = useState('4');

  const [areaModalOpen, setAreaModalOpen] = useState(false);
  const [editingArea, setEditingArea] = useState<DiningArea | null>(null);
  const [areaNameInput, setAreaNameInput] = useState('');
  const [areaPrefixInput, setAreaPrefixInput] = useState('');
  const [areaInitialTablesInput, setAreaInitialTablesInput] = useState('4');

  const [confirmClearTable, setConfirmClearTable] = useState<TableSummary | null>(null);
  const [confirmDeleteTable, setConfirmDeleteTable] = useState<TableSummary | null>(null);
  const [confirmDeleteArea, setConfirmDeleteArea] = useState<DiningArea | null>(null);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const isAdmin = userRole === 'admin';

  const loadFloorPlan = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.tables.listWithAreas();
      setTables(res.tables);
      setAreas(res.areas);
      setSelectedTableNumber((curr) => {
        if (curr !== null && res.tables.some((t) => t.tableNumber === curr)) {
          return curr;
        }
        return res.tables[0]?.tableNumber ?? null;
      });
    } catch (err) {
      onErrorRef.current(
        err instanceof ApiError ? err.message : 'Unable to load dining floor plan.'
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFloorPlan();
  }, [loadFloorPlan]);

  const selectedTable = useMemo(() => {
    if (selectedTableNumber === null) return tables[0] ?? null;
    return tables.find((t) => t.tableNumber === selectedTableNumber) ?? tables[0] ?? null;
  }, [tables, selectedTableNumber]);

  const statusCounts = useMemo(() => {
    const counts: Record<TableFloorStatus, number> = {
      available: 0,
      running: 0,
      printed: 0,
      running_kot: 0,
    };
    for (const t of tables) {
      const st = t.floorStatus ?? (t.status === 'occupied' ? 'running' : 'available');
      counts[st] += 1;
    }
    return counts;
  }, [tables]);

  const groupedByArea = useMemo(() => {
    const visibleAreas =
      areaFilterId === 'all' ? areas : areas.filter((a) => a.id === areaFilterId);
    return visibleAreas
      .map((area) => {
        const areaTables = tables.filter((t) => {
          if (t.areaId !== area.id) return false;
          if (statusFilter !== 'all') {
            const st = t.floorStatus ?? (t.status === 'occupied' ? 'running' : 'available');
            if (st !== statusFilter) return false;
          }
          return true;
        });
        return { area, tables: areaTables };
      })
      .filter((group) => group.tables.length > 0 || areaFilterId === group.area.id);
  }, [areas, tables, areaFilterId, statusFilter]);

  async function handleStatusChange(table: TableSummary, nextStatus: TableFloorStatus) {
    if (nextStatus === 'available' && table.itemCount > 0) {
      setConfirmClearTable(table);
      return;
    }
    setBusy(true);
    try {
      const updated = await api.tables.setStatus(table.tableNumber, nextStatus);
      setTables((prev) =>
        prev.map((t) => (t.tableNumber === updated.tableNumber ? updated : t))
      );
      onSuccess(
        nextStatus === 'printed'
          ? `${updated.tableCode ?? updated.tableLabel} marked as Printed Table.`
          : nextStatus === 'available'
            ? `${updated.tableCode ?? updated.tableLabel} marked Available.`
            : `${updated.tableCode ?? updated.tableLabel} set to Running Table.`
      );
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Unable to update table status.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmClearTable() {
    if (!confirmClearTable) return;
    setBusy(true);
    try {
      const cleared = await api.tables.clear(confirmClearTable.tableNumber);
      setTables((prev) =>
        prev.map((t) => (t.tableNumber === cleared.tableNumber ? cleared : t))
      );
      onSuccess(`Cleared ${confirmClearTable.tableCode ?? confirmClearTable.tableLabel}.`);
      setConfirmClearTable(null);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to clear table.');
    } finally {
      setBusy(false);
    }
  }

  function openEditTableModal(table: TableSummary) {
    setEditingTable(table);
    setEditTableCode(table.tableCode ?? table.tableLabel);
    setEditTableAreaId(table.areaId || areas[0]?.id || '');
    setEditTableSeats(String(table.seats ?? 4));
  }

  async function handleSaveTableMeta(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTable) return;
    setBusy(true);
    try {
      const updated = await api.tables.updateMeta(editingTable.tableNumber, {
        code: editTableCode.trim(),
        areaId: editTableAreaId,
        seats: Math.max(1, Math.min(30, Number(editTableSeats) || 4)),
      });
      setTables((prev) =>
        prev.map((t) => (t.tableNumber === updated.tableNumber ? updated : t))
      );
      setEditingTable(null);
      onSuccess(`Updated table ${updated.tableCode ?? updated.tableLabel}.`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Unable to update table.');
    } finally {
      setBusy(false);
    }
  }

  function openAddTableModal(defaultAreaId?: string) {
    setNewTableAreaId(
      defaultAreaId || (areaFilterId !== 'all' ? areaFilterId : areas[0]?.id || '')
    );
    setNewTableCode('');
    setNewTableSeats('4');
    setAddTableOpen(true);
  }

  async function handleCreateTable(e: React.FormEvent) {
    e.preventDefault();
    if (!newTableAreaId) return;
    setBusy(true);
    try {
      const res = await api.tables.createTable({
        areaId: newTableAreaId,
        code: newTableCode.trim() || undefined,
        seats: Math.max(1, Math.min(30, Number(newTableSeats) || 4)),
      });
      setTables(res.tables);
      setAreas(res.areas);
      setSelectedTableNumber(res.data.tableNumber);
      setAddTableOpen(false);
      onSuccess(`Added ${res.data.tableCode ?? res.data.tableLabel}.`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Unable to add table.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDeleteTable() {
    if (!confirmDeleteTable) return;
    setBusy(true);
    try {
      const res = await api.tables.removeTable(confirmDeleteTable.tableNumber);
      setTables(res.tables);
      setAreas(res.areas);
      setSelectedTableNumber(res.tables[0]?.tableNumber ?? null);
      onSuccess(`Removed table ${confirmDeleteTable.tableCode ?? confirmDeleteTable.tableLabel}.`);
      setConfirmDeleteTable(null);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Unable to remove table.');
    } finally {
      setBusy(false);
    }
  }

  function openCreateAreaModal() {
    setEditingArea(null);
    setAreaNameInput('');
    setAreaPrefixInput('');
    setAreaInitialTablesInput('4');
    setAreaModalOpen(true);
  }

  function openEditAreaModal(area: DiningArea) {
    setEditingArea(area);
    setAreaNameInput(area.name);
    setAreaPrefixInput(area.prefix);
    setAreaModalOpen(true);
  }

  async function handleSaveArea(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingArea) {
        const res = await api.tables.updateArea(editingArea.id, {
          name: areaNameInput.trim(),
          prefix: areaPrefixInput.trim().toUpperCase(),
        });
        setTables(res.tables);
        setAreas(res.areas);
        onSuccess(`Updated area "${res.data.name}".`);
      } else {
        const res = await api.tables.createArea({
          name: areaNameInput.trim(),
          prefix: areaPrefixInput.trim().toUpperCase() || undefined,
          initialTablesCount: Math.max(0, Math.min(15, Number(areaInitialTablesInput) || 0)),
        });
        setTables(res.tables);
        setAreas(res.areas);
        onSuccess(`Created area "${res.data.name}".`);
      }
      setAreaModalOpen(false);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Unable to save dining area.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDeleteArea() {
    if (!confirmDeleteArea) return;
    setBusy(true);
    try {
      const res = await api.tables.deleteArea(confirmDeleteArea.id);
      setTables(res.tables);
      setAreas(res.areas);
      if (areaFilterId === confirmDeleteArea.id) setAreaFilterId('all');
      onSuccess(`Deleted area "${confirmDeleteArea.name}".`);
      setConfirmDeleteArea(null);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Unable to delete area.');
    } finally {
      setBusy(false);
    }
  }

  const activeFloorStatus: TableFloorStatus = selectedTable
    ? selectedTable.floorStatus ?? (selectedTable.status === 'occupied' ? 'running' : 'available')
    : 'available';

  return (
    <div className="max-w-[1440px] mx-auto flex flex-col lg:flex-row items-start gap-6">
      {/* Left Column: Table | Area Inspector Card */}
      <aside className="w-full lg:w-72 shrink-0 bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Split Table | Area Tabs */}
        <div className="grid grid-cols-2 border-b border-slate-200 text-sm font-semibold">
          <button
            type="button"
            onClick={() => setInspectorTab('table')}
            className={`py-3 text-center transition-colors ${
              inspectorTab === 'table'
                ? 'bg-rose-50/70 text-rose-700 border-b-2 border-rose-600'
                : 'bg-slate-50 text-slate-600 hover:text-slate-900'
            }`}
          >
            Table
          </button>
          <button
            type="button"
            onClick={() => setInspectorTab('area')}
            className={`py-3 text-center transition-colors border-l border-slate-200 ${
              inspectorTab === 'area'
                ? 'bg-rose-50/70 text-rose-700 border-b-2 border-rose-600'
                : 'bg-slate-50 text-slate-600 hover:text-slate-900'
            }`}
          >
            Area
          </button>
        </div>

        {inspectorTab === 'table' ? (
          <div className="p-5">
            {loading ? (
              <div className="space-y-3">
                <div className="h-8 w-28 bg-slate-100 rounded-md" />
                <div className="h-5 w-36 bg-slate-100 rounded" />
                <div className="h-5 w-40 bg-slate-100 rounded" />
              </div>
            ) : !selectedTable ? (
              <div className="text-center py-6">
                <p className="text-sm text-slate-600">No dining tables configured.</p>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => openAddTableModal()}
                    className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 text-white text-xs font-semibold rounded-md hover:bg-slate-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add First Table
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Status Selector */}
                <div className="flex items-center justify-between gap-2">
                  <select
                    aria-label="Table floor status"
                    disabled={busy}
                    value={activeFloorStatus}
                    onChange={(e) =>
                      void handleStatusChange(
                        selectedTable,
                        e.target.value as TableFloorStatus
                      )
                    }
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md border focus:outline-none focus:ring-2 focus:ring-slate-900 cursor-pointer ${getStatusSelectClasses(
                      activeFloorStatus
                    )}`}
                  >
                    <option value="available">Available</option>
                    <option value="running">Running Table</option>
                    <option value="printed">Printed Table</option>
                    {selectedTable.activeKotCount && selectedTable.activeKotCount > 0 ? (
                      <option value="running_kot">Running KOT Table</option>
                    ) : null}
                  </select>

                  {isAdmin && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditTableModal(selectedTable)}
                        title="Edit table code or area"
                        className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteTable(selectedTable)}
                        title="Remove table"
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Unboxed Key-Value Table Summary */}
                <div className="space-y-1.5 text-sm">
                  <div className="flex items-baseline gap-2">
                    <span className="text-slate-500">Table no:</span>
                    <span className="font-semibold text-slate-900">
                      {selectedTable.tableCode ?? selectedTable.tableLabel}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-slate-500">Area:</span>
                    <span className="font-semibold text-slate-900">
                      {selectedTable.areaName || 'Main Dining'}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 text-xs text-slate-500">
                    <span>Capacity:</span>
                    <span className="font-mono tabular-nums text-slate-700">
                      {selectedTable.seats ?? 4} seats
                    </span>
                    {(selectedTable.activeKotCount ?? 0) > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-amber-700 font-mono tabular-nums">
                          {selectedTable.activeKotCount} active KOT
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {/* Live Running Order Preview */}
                {selectedTable.items.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>Running order ({selectedTable.itemCount} items)</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(selectedTable.subtotalPaise)}
                      </span>
                    </div>
                    <ul className="space-y-1 max-h-36 overflow-y-auto text-xs text-slate-700">
                      {selectedTable.items.map((line) => (
                        <li
                          key={line.menuItemId}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="truncate">
                            {line.quantity}× {line.itemNameSnapshot}
                          </span>
                          <span className="font-mono text-slate-500 tabular-nums shrink-0">
                            {formatINR(line.unitPricePaise * line.quantity, false)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Actions */}
                <div className="pt-2 space-y-2">
                  <button
                    type="button"
                    onClick={() => onOpenTableInPos(selectedTable.tableNumber)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors"
                  >
                    <span>
                      {selectedTable.itemCount > 0 ? 'Continue in POS' : 'Take Order in POS'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  {selectedTable.itemCount > 0 && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleStatusChange(
                            selectedTable,
                            activeFloorStatus === 'printed' ? 'running' : 'printed'
                          )
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>{activeFloorStatus === 'printed' ? 'Unmark Print' : 'Mark Printed'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmClearTable(selectedTable)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-white border border-slate-200 hover:bg-red-50 rounded-lg transition-colors"
                      >
                        Clear Table
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Dining Areas</span>
              {isAdmin && (
                <button
                  type="button"
                  onClick={openCreateAreaModal}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 hover:text-blue-700"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Area
                </button>
              )}
            </div>

            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setAreaFilterId('all')}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                  areaFilterId === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span>All Areas</span>
                <span className="font-mono tabular-nums opacity-80">{tables.length}</span>
              </button>

              {areas.map((area) => {
                const areaTables = tables.filter((t) => t.areaId === area.id);
                const busyCount = areaTables.filter(
                  (t) => (t.floorStatus ?? 'available') !== 'available'
                ).length;
                const isSelected = areaFilterId === area.id;

                return (
                  <div
                    key={area.id}
                    className={`flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg transition-colors ${
                      isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setAreaFilterId(area.id)}
                      className="flex-1 text-left px-1 py-0.5 min-w-0"
                    >
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {area.name}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {areaTables.length} tables · {busyCount} busy
                      </div>
                    </button>

                    {isAdmin && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openAddTableModal(area.id)}
                          title={`Add table to ${area.name}`}
                          className="p-1.5 text-slate-500 hover:text-slate-900 rounded"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditAreaModal(area)}
                          title={`Rename ${area.name}`}
                          className="p-1.5 text-slate-500 hover:text-slate-900 rounded"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {areas.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteArea(area)}
                            title={`Delete ${area.name}`}
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </aside>

      {/* Right Main Floor Plan Canvas */}
      <section className="flex-1 min-w-0 w-full bg-white border border-slate-200 rounded-xl p-5 sm:p-7">
        {/* Outlet Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div className="flex items-center gap-3 min-w-0">
            <Store className="w-6 h-6 text-slate-700 shrink-0" />
            <div className="min-w-0">
              <h1 className="font-display text-lg font-semibold text-slate-900 truncate">
                {workspaceTitle}
              </h1>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                {tables.length} tables · {tables.length - statusCounts.available} active ·{' '}
                {statusCounts.available} available
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadFloorPlan(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => openAddTableModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Table</span>
              </button>
            )}
          </div>
        </div>

        {/* 4-State Pastel Status Legend */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 py-4">
          {FLOOR_LEGEND.map(({ status, label, swatchClass }) => {
            const active = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter((curr) => (curr === status ? 'all' : status))}
                className={`inline-flex items-center gap-2 text-xs transition-opacity ${
                  statusFilter !== 'all' && !active ? 'opacity-45 hover:opacity-80' : 'opacity-100'
                }`}
              >
                <span className={`w-5 h-5 rounded-md shrink-0 ${swatchClass}`} />
                <span className="font-medium text-slate-700">{label}</span>
                <span className="font-mono text-slate-400 tabular-nums">
                  {statusCounts[status]}
                </span>
              </button>
            );
          })}
          {statusFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              Show all
            </button>
          )}
        </div>

        {/* Area Sections */}
        {loading ? (
          <div className="space-y-6 mt-2">
            {[1, 2, 3].map((row) => (
              <div key={row} className="space-y-2.5">
                <div className="h-4 w-28 bg-slate-100 rounded" />
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                  {[1, 2, 3, 4, 5].map((cell) => (
                    <div key={cell} className="h-20 bg-slate-100 rounded-xl" />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : groupedByArea.length === 0 ? (
          <div className="py-12 text-center border-t border-slate-100">
            <p className="text-sm text-slate-600">No tables match the selected filter.</p>
            <button
              type="button"
              onClick={() => {
                setAreaFilterId('all');
                setStatusFilter('all');
              }}
              className="mt-2 text-xs font-semibold text-slate-900 underline"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="space-y-7 mt-2">
            {groupedByArea.map(({ area, tables: areaTables }) => (
              <div key={area.id}>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h2 className="text-sm font-semibold text-slate-900">{area.name}</h2>
                  <span className="text-xs text-slate-400 font-mono tabular-nums">
                    {areaTables.length} {areaTables.length === 1 ? 'table' : 'tables'}
                  </span>
                </div>

                {areaTables.length === 0 ? (
                  <div className="py-5 px-4 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500 flex items-center justify-between">
                    <span>No tables in {area.name} yet.</span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => openAddTableModal(area.id)}
                        className="font-semibold text-slate-900 hover:underline"
                      >
                        + Add table
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 min-[460px]:grid-cols-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-3">
                    {areaTables.map((tbl) => {
                      const floorStatus =
                        tbl.floorStatus ?? (tbl.status === 'occupied' ? 'running' : 'available');
                      const isSelected = selectedTable?.tableNumber === tbl.tableNumber;

                      return (
                        <button
                          key={tbl.tableNumber}
                          type="button"
                          onClick={() => {
                            setSelectedTableNumber(tbl.tableNumber);
                            setInspectorTab('table');
                          }}
                          onDoubleClick={() => onOpenTableInPos(tbl.tableNumber)}
                          title="Click to inspect · Double-click to open in POS"
                          className={`rounded-xl border px-3 py-4 min-h-[78px] flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${getTileClasses(
                            floorStatus,
                            isSelected
                          )}`}
                        >
                          <span className="font-display text-sm font-semibold tracking-tight whitespace-nowrap">
                            {tbl.tableCode ?? tbl.tableLabel}
                          </span>

                          {tbl.itemCount > 0 ? (
                            <span className="font-mono text-[11px] font-medium text-slate-700 tabular-nums whitespace-nowrap">
                              {formatINR(tbl.subtotalPaise, false)}
                            </span>
                          ) : floorStatus === 'printed' ? (
                            <span className="text-[11px] font-medium text-emerald-800 whitespace-nowrap">
                              Printed
                            </span>
                          ) : (tbl.activeKotCount ?? 0) > 0 ? (
                            <span className="text-[11px] font-medium text-amber-800 font-mono tabular-nums whitespace-nowrap">
                              KOT · {tbl.activeKotCount}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Edit Table Modal */}
      {editingTable && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveTableMeta}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Edit Table {editingTable.tableCode ?? editingTable.tableLabel}
              </h3>
              <button
                type="button"
                onClick={() => setEditingTable(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Table Code / No.
              </label>
              <input
                type="text"
                required
                value={editTableCode}
                onChange={(e) => setEditTableCode(e.target.value)}
                placeholder="e.g. AC 3"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Area</label>
                <select
                  value={editTableAreaId}
                  onChange={(e) => setEditTableAreaId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 bg-white"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Seats</label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={editTableSeats}
                  onChange={(e) => setEditTableSeats(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTable(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Table Modal */}
      {addTableOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateTable}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Add Dining Table
              </h3>
              <button
                type="button"
                onClick={() => setAddTableOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Area</label>
              <select
                value={newTableAreaId}
                onChange={(e) => setNewTableAreaId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 bg-white"
              >
                {areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.prefix})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Table Code (optional)
                </label>
                <input
                  type="text"
                  value={newTableCode}
                  onChange={(e) => setNewTableCode(e.target.value)}
                  placeholder="Auto (e.g. AC 5)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Seats</label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={newTableSeats}
                  onChange={(e) => setNewTableSeats(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAddTableOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
              >
                Add Table
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Area Modal */}
      {areaModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveArea}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {editingArea ? `Rename Area` : 'Add Dining Area'}
              </h3>
              <button
                type="button"
                onClick={() => setAreaModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Area Name</label>
              <input
                type="text"
                required
                value={areaNameInput}
                onChange={(e) => setAreaNameInput(e.target.value)}
                placeholder="e.g. Rooftop Lounge"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Table Prefix
                </label>
                <input
                  type="text"
                  maxLength={6}
                  value={areaPrefixInput}
                  onChange={(e) => setAreaPrefixInput(e.target.value.toUpperCase())}
                  placeholder="e.g. R"
                  className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              {!editingArea && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Initial Tables
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    value={areaInitialTablesInput}
                    onChange={(e) => setAreaInitialTablesInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAreaModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
              >
                {editingArea ? 'Save Area' : 'Create Area'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation Dialogs */}
      <ConfirmDialog
        open={Boolean(confirmClearTable)}
        title={`Clear ${confirmClearTable?.tableCode ?? confirmClearTable?.tableLabel}?`}
        message="This will remove all unsaved or running items on this table and reset it to Available."
        confirmLabel="Clear Table"
        danger={true}
        busy={busy}
        onConfirm={() => void handleConfirmClearTable()}
        onCancel={() => setConfirmClearTable(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteTable)}
        title={`Remove ${confirmDeleteTable?.tableCode ?? confirmDeleteTable?.tableLabel}?`}
        message="This permanently removes the table from your dining floor layout."
        confirmLabel="Remove Table"
        danger={true}
        busy={busy}
        onConfirm={() => void handleConfirmDeleteTable()}
        onCancel={() => setConfirmDeleteTable(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteArea)}
        title={`Delete area "${confirmDeleteArea?.name}"?`}
        message="This removes the dining area and all empty tables assigned to it."
        confirmLabel="Delete Area"
        danger={true}
        busy={busy}
        onConfirm={() => void handleConfirmDeleteArea()}
        onCancel={() => setConfirmDeleteArea(null)}
      />
    </div>
  );
}
