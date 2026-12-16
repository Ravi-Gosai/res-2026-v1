import crypto from 'node:crypto';
import type { Response } from 'express';
import { calculateBillTotals, formatINR } from '../shared/money.ts';
import type {
  AggregatorChannel,
  ChannelReconciliationSummary,
  Invoice,
  KotItem,
  KotOrder,
  MenuItem,
  OnlineChannelConfig,
  PayoutImportItemResult,
  PayoutImportRowInput,
  PayoutImportSummary,
  RawMaterial,
  RiderStatus,
  ZomatoIntegrationConfig,
  ZomatoMenuMapping,
  ZomatoOrder,
  ZomatoOrderItem,
  ZomatoOrderStatus,
  ZomatoSyncLog,
} from '../shared/types.ts';
import {
  createDefaultOnlineChannelsForTenant,
  createDefaultZomatoConfigForTenant,
  saveDatabase,
  type DatabaseState,
  type StoredOnlineChannelConfig,
  type StoredZomatoConfig,
} from './store.ts';

export const AGGREGATOR_CHANNEL_LABELS: Record<AggregatorChannel, string> = {
  zomato: 'Zomato',
  swiggy: 'Swiggy',
  ondc: 'ONDC / Magicpin',
  direct: 'Direct Website / QR',
};

// --- Live SSE Clients Map (tenantId -> Set<Response>) ---
const zomatoSseClients = new Map<string, Set<Response>>();

export function registerZomatoSseClient(tenantId: string, res: Response): void {
  let set = zomatoSseClients.get(tenantId);
  if (!set) {
    set = new Set<Response>();
    zomatoSseClients.set(tenantId, set);
  }
  set.add(res);
}

export function unregisterZomatoSseClient(tenantId: string, res: Response): void {
  const set = zomatoSseClients.get(tenantId);
  if (!set) return;
  set.delete(res);
  if (set.size === 0) {
    zomatoSseClients.delete(tenantId);
  }
}

export function broadcastZomatoEvent(
  tenantId: string,
  event: 'zomato:order_created' | 'zomato:order_updated' | 'zomato:menu_synced' | 'zomato:config_updated',
  data: unknown
): void {
  const set = zomatoSseClients.get(tenantId);
  if (!set || set.size === 0) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) {
    try {
      res.write(payload);
    } catch {
      set.delete(res);
    }
  }
}

// --- Security Helpers ---
export function timingSafeSecretMatch(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function isSafeOutboundWebhookUrl(rawUrl: string): boolean {
  if (!rawUrl.trim()) return true;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  // Block private IPv4 ranges & loopback & link-local metadata
  if (
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return false;
  }
  return true;
}

export function sanitizeZomatoConfig(cfg: StoredZomatoConfig): ZomatoIntegrationConfig {
  const { webhookSecret, ...rest } = cfg;
  const tail = webhookSecret ? webhookSecret.slice(-4) : '';
  return {
    ...rest,
    hasWebhookSecret: Boolean(webhookSecret),
    maskedWebhookSecret: tail ? `zom_wh_••••${tail}` : '',
  };
}

export function sanitizeOnlineChannelConfig(cfg: StoredOnlineChannelConfig): OnlineChannelConfig {
  const { webhookSecret, ...rest } = cfg;
  const tail = webhookSecret ? webhookSecret.slice(-4) : '';
  const prefix = cfg.channel.slice(0, 3);
  return {
    ...rest,
    hasWebhookSecret: Boolean(webhookSecret),
    maskedWebhookSecret: tail ? `${prefix}_wh_••••${tail}` : '',
  };
}

export function getOrCreateZomatoConfig(
  db: DatabaseState,
  tenantId: string
): StoredZomatoConfig {
  let cfg = db.zomatoConfigs.find((c) => c.tenantId === tenantId);
  if (!cfg) {
    const rest = db.restaurants.find((r) => r.id === tenantId);
    cfg = createDefaultZomatoConfigForTenant(
      tenantId,
      rest?.name ?? 'Restaurant Outlet',
      new Date().toISOString(),
      false
    );
    db.zomatoConfigs.push(cfg);
    saveDatabase(db);
  }
  return cfg;
}

export function getOrCreateOnlineChannels(
  db: DatabaseState,
  tenantId: string
): StoredOnlineChannelConfig[] {
  if (!Array.isArray(db.onlineChannels)) {
    db.onlineChannels = [];
  }
  const existing = db.onlineChannels.filter((c) => c.tenantId === tenantId);
  if (existing.length >= 4) {
    return existing;
  }
  const rest = db.restaurants.find((r) => r.id === tenantId);
  const zomCfg = getOrCreateZomatoConfig(db, tenantId);
  const defaults = createDefaultOnlineChannelsForTenant(
    tenantId,
    rest?.name ?? 'Restaurant Outlet',
    new Date().toISOString(),
    zomCfg.isEnabled,
    zomCfg
  );
  let added = false;
  for (const ch of defaults) {
    if (!existing.some((e) => e.channel === ch.channel)) {
      db.onlineChannels.push(ch);
      added = true;
    }
  }
  if (added) saveDatabase(db);
  return db.onlineChannels.filter((c) => c.tenantId === tenantId);
}

export function getOrCreateOnlineChannel(
  db: DatabaseState,
  tenantId: string,
  channel: AggregatorChannel
): StoredOnlineChannelConfig {
  const list = getOrCreateOnlineChannels(db, tenantId);
  return list.find((c) => c.channel === channel) ?? list[0];
}

export function appendZomatoSyncLog(
  db: DatabaseState,
  tenantId: string,
  direction: ZomatoSyncLog['direction'],
  eventType: string,
  status: ZomatoSyncLog['status'],
  summary: string,
  payload: unknown,
  channel: AggregatorChannel = 'zomato'
): ZomatoSyncLog {
  const log: ZomatoSyncLog = {
    id: `zlog_${crypto.randomUUID()}`,
    tenantId,
    channel,
    direction,
    eventType,
    status,
    summary,
    payloadPreview: JSON.stringify(payload).slice(0, 400),
    createdAt: new Date().toISOString(),
  };
  db.zomatoSyncLogs.unshift(log);
  const tenantLogs = db.zomatoSyncLogs.filter((l) => l.tenantId === tenantId);
  if (tenantLogs.length > 150) {
    const keepIds = new Set(tenantLogs.slice(0, 150).map((l) => l.id));
    db.zomatoSyncLogs = db.zomatoSyncLogs.filter(
      (l) => l.tenantId !== tenantId || keepIds.has(l.id)
    );
  }
  return log;
}

export function dispatchOutboundZomatoCallback(
  cfg: Pick<StoredZomatoConfig, 'apiCallbackUrl' | 'webhookSecret'> & {
    zomatoRestaurantId?: string;
    externalStoreId?: string;
  },
  eventType: string,
  payload: Record<string, unknown>
): void {
  if (!cfg.apiCallbackUrl || !isSafeOutboundWebhookUrl(cfg.apiCallbackUrl)) {
    return;
  }
  const body = JSON.stringify({
    eventType,
    zomatoRestaurantId: cfg.zomatoRestaurantId ?? cfg.externalStoreId ?? '',
    timestamp: new Date().toISOString(),
    payload,
  });
  const signature = crypto
    .createHmac('sha256', cfg.webhookSecret)
    .update(body)
    .digest('hex');

  void fetch(cfg.apiCallbackUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Zomato-Signature': signature,
    },
    body,
    signal: AbortSignal.timeout(3500),
  }).catch(() => {
    // Outbound webhook errors are non-blocking for POS flow
  });
}

function isNowWithinStoreHours(openTime: string, closeTime: string, nowDate: Date): boolean {
  const parseMinutes = (hhmm: string): number | null => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  };
  const openMins = parseMinutes(openTime);
  const closeMins = parseMinutes(closeTime);
  if (openMins === null || closeMins === null) return true;
  const currentMins = nowDate.getHours() * 60 + nowDate.getMinutes();
  if (openMins <= closeMins) {
    return currentMins >= openMins && currentMins <= closeMins;
  }
  // Overnight window (e.g. 18:00 to 02:00)
  return currentMins >= openMins || currentMins <= closeMins;
}

export function syncStoreSchedules(db: DatabaseState): boolean {
  if (!Array.isArray(db.onlineChannels)) return false;
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  let changed = false;
  const affectedTenants = new Set<string>();

  for (const ch of db.onlineChannels) {
    if (!ch.isEnabled || !ch.enforceSchedule) continue;
    const shouldBeOnline = isNowWithinStoreHours(ch.openTime, ch.closeTime, nowDate);
    if (ch.outletOnline !== shouldBeOnline) {
      ch.outletOnline = shouldBeOnline;
      ch.updatedAt = nowIso;
      ch.lastSyncAt = nowIso;
      changed = true;
      affectedTenants.add(ch.tenantId);

      if (ch.channel === 'zomato') {
        const zCfg = db.zomatoConfigs.find((c) => c.tenantId === ch.tenantId);
        if (zCfg) {
          zCfg.outletOnline = shouldBeOnline;
          zCfg.updatedAt = nowIso;
          zCfg.lastSyncAt = nowIso;
        }
      }

      appendZomatoSyncLog(
        db,
        ch.tenantId,
        'outbound_sync',
        'outlet.schedule_toggled',
        'success',
        `Store schedule (${ch.openTime}–${ch.closeTime}) set ${ch.label} ${shouldBeOnline ? 'ONLINE' : 'OFFLINE'}`,
        { channel: ch.channel, outletOnline: shouldBeOnline, openTime: ch.openTime, closeTime: ch.closeTime },
        ch.channel
      );
      dispatchOutboundZomatoCallback(ch, 'outlet.status_updated', {
        channel: ch.channel,
        outletOnline: shouldBeOnline,
      });
    }
  }

  if (changed) {
    saveDatabase(db);
    for (const tenantId of affectedTenants) {
      broadcastZomatoEvent(tenantId, 'zomato:config_updated', { reason: 'schedule' });
    }
  }
  return changed;
}

export function syncInventoryDepletionToOnlineChannels(
  db: DatabaseState,
  tenantId: string
): { pausedCount: number; restoredCount: number } {
  const channels = getOrCreateOnlineChannels(db, tenantId);
  const autoSyncEnabled = channels.some((c) => c.isEnabled && c.autoStockOutSync);
  if (!autoSyncEnabled) return { pausedCount: 0, restoredCount: 0 };

  const now = new Date().toISOString();
  let pausedCount = 0;
  let restoredCount = 0;

  const tenantRecipes = db.recipes.filter((r) => r.tenantId === tenantId);
  for (const recipe of tenantRecipes) {
    const item = db.menuItems.find((m) => m.id === recipe.menuItemId && m.tenantId === tenantId);
    if (!item || !item.isActive || recipe.ingredients.length === 0) continue;

    const depletedIngredients: string[] = [];
    for (const ing of recipe.ingredients) {
      const mat = db.rawMaterials.find(
        (rm) => rm.id === ing.rawMaterialId && rm.tenantId === tenantId
      );
      if (mat && mat.currentStock <= 0) {
        depletedIngredients.push(mat.name);
      }
    }

    const mapping = db.zomatoMenuMappings.find(
      (m) => m.tenantId === tenantId && m.menuItemId === item.id
    );

    if (depletedIngredients.length > 0 && item.isAvailable) {
      item.isAvailable = false;
      item.disabledUntil = null;
      item.disabledReason = `Auto-paused: ${depletedIngredients[0]} out of stock`;
      item.updatedAt = now;
      pausedCount += 1;

      if (mapping && mapping.syncEnabled) {
        mapping.zomatoAvailable = false;
        mapping.syncStatus = 'disabled_manual';
        mapping.disabledUntil = null;
        mapping.outOfStockReason = 'inventory_depleted';
        mapping.lastSyncedAt = now;
        mapping.updatedAt = now;
      }

      appendZomatoSyncLog(
        db,
        tenantId,
        'outbound_sync',
        'menu.inventory_auto_paused',
        'success',
        `Auto-paused "${item.name}" on POS & online channels (${depletedIngredients.join(', ')} stock = 0)`,
        { menuItemId: item.id, depletedIngredients },
        'zomato'
      );
      for (const ch of channels.filter((c) => c.isEnabled && c.autoStockOutSync && c.apiCallbackUrl)) {
        dispatchOutboundZomatoCallback(ch, 'menu.availability_updated', {
          channel: ch.channel,
          menuItemId: item.id,
          zomatoItemId: mapping?.zomatoItemId ?? null,
          available: false,
          reason: 'inventory_depleted',
        });
      }
    } else if (
      depletedIngredients.length === 0 &&
      !item.isAvailable &&
      !item.disabledUntil &&
      (mapping?.outOfStockReason === 'inventory_depleted' ||
        (item.disabledReason && item.disabledReason.startsWith('Auto-paused:')))
    ) {
      item.isAvailable = true;
      item.disabledReason = null;
      item.updatedAt = now;
      restoredCount += 1;

      if (mapping && mapping.syncEnabled) {
        mapping.zomatoAvailable = true;
        mapping.syncStatus = 'synced';
        mapping.outOfStockReason = null;
        mapping.lastSyncedAt = now;
        mapping.updatedAt = now;
      }

      appendZomatoSyncLog(
        db,
        tenantId,
        'outbound_sync',
        'menu.inventory_auto_restored',
        'success',
        `Stock replenished — automatically restored "${item.name}" on POS & online channels`,
        { menuItemId: item.id },
        'zomato'
      );
      for (const ch of channels.filter((c) => c.isEnabled && c.autoStockOutSync && c.apiCallbackUrl)) {
        dispatchOutboundZomatoCallback(ch, 'menu.availability_updated', {
          channel: ch.channel,
          menuItemId: item.id,
          zomatoItemId: mapping?.zomatoItemId ?? null,
          available: true,
          reason: 'inventory_restored',
        });
      }
    }
  }

  if (pausedCount > 0 || restoredCount > 0) {
    saveDatabase(db);
    broadcastZomatoEvent(tenantId, 'zomato:menu_synced', {
      reason: 'inventory_sync',
      pausedCount,
      restoredCount,
    });
  }

  return { pausedCount, restoredCount };
}

// --- Timed Disable Auto-Reenable & Zomato Menu Sync ---
export function syncExpiredMenuDisables(db: DatabaseState): boolean {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let changed = false;
  const affectedTenants = new Set<string>();

  for (const item of db.menuItems) {
    if (!item.isAvailable && item.disabledUntil) {
      const untilMs = new Date(item.disabledUntil).getTime();
      if (Number.isFinite(untilMs) && untilMs <= nowMs) {
        item.isAvailable = true;
        item.disabledUntil = null;
        item.disabledReason = null;
        item.updatedAt = nowIso;
        changed = true;
        affectedTenants.add(item.tenantId);

        const mapping = db.zomatoMenuMappings.find(
          (m) => m.tenantId === item.tenantId && m.menuItemId === item.id
        );
        if (mapping && mapping.syncEnabled) {
          mapping.zomatoAvailable = item.isActive;
          mapping.syncStatus = item.isActive ? 'synced' : 'disabled_manual';
          mapping.disabledUntil = null;
          mapping.lastSyncedAt = nowIso;
          mapping.updatedAt = nowIso;

          const cfg = getOrCreateZomatoConfig(db, item.tenantId);
          cfg.lastSyncAt = nowIso;
          appendZomatoSyncLog(
            db,
            item.tenantId,
            'outbound_sync',
            'menu.auto_reenabled',
            'success',
            `Timed disable expired — automatically re-enabled "${item.name}" on OS & Zomato`,
            {
              menuItemId: item.id,
              zomatoItemId: mapping.zomatoItemId,
              zomatoAvailable: mapping.zomatoAvailable,
            }
          );
          dispatchOutboundZomatoCallback(cfg, 'menu.availability_updated', {
            zomatoItemId: mapping.zomatoItemId,
            available: mapping.zomatoAvailable,
            reason: 'timed_disable_expired',
          });
        }
      }
    }
  }

  if (changed) {
    saveDatabase(db);
    for (const tenantId of affectedTenants) {
      broadcastZomatoEvent(tenantId, 'zomato:menu_synced', { reason: 'auto_reenabled' });
    }
  }
  return changed;
}

export function syncMenuItemToZomato(
  db: DatabaseState,
  tenantId: string,
  item: MenuItem,
  action: 'created' | 'updated' | 'status' | 'deleted'
): ZomatoMenuMapping | null {
  const cfg = getOrCreateZomatoConfig(db, tenantId);
  const now = new Date().toISOString();
  const catName =
    db.categories.find((c) => c.id === item.categoryId && c.tenantId === tenantId)?.name ?? 'Menu';

  let mapping = db.zomatoMenuMappings.find(
    (m) => m.tenantId === tenantId && m.menuItemId === item.id
  );

  if (action === 'deleted') {
    if (!mapping) return null;
    mapping.menuItemId = null;
    mapping.zomatoAvailable = false;
    mapping.syncStatus = 'removed_from_os';
    mapping.disabledUntil = null;
    mapping.lastSyncedAt = now;
    mapping.updatedAt = now;
    cfg.lastSyncAt = now;

    appendZomatoSyncLog(
      db,
      tenantId,
      'outbound_sync',
      'menu.item_removed',
      'success',
      `Removed "${item.name}" (${mapping.zomatoItemId}) from Zomato after product deletion in OS`,
      {
        zomatoItemId: mapping.zomatoItemId,
        zomatoAvailable: false,
        syncStatus: 'removed_from_os',
      }
    );
    dispatchOutboundZomatoCallback(cfg, 'menu.item_removed', {
      zomatoItemId: mapping.zomatoItemId,
      available: false,
      removed: true,
    });
    saveDatabase(db);
    broadcastZomatoEvent(tenantId, 'zomato:menu_synced', {
      action: 'deleted',
      mapping,
    });
    return mapping;
  }

  if (!mapping && action === 'created' && cfg.isEnabled) {
    const existingCount = db.zomatoMenuMappings.filter((m) => m.tenantId === tenantId).length;
    mapping = {
      id: `zmap_${item.id}`,
      tenantId,
      menuItemId: item.id,
      menuItemNameSnapshot: item.name,
      zomatoItemId: `ZOM-MENU-${101 + existingCount}`,
      zomatoItemName: item.name,
      zomatoCategoryName: catName,
      zomatoPricePaise: item.pricePaise,
      syncEnabled: true,
      zomatoAvailable: item.isActive && item.isAvailable,
      syncStatus:
        item.isActive && item.isAvailable
          ? 'synced'
          : item.disabledUntil
            ? 'disabled_timed'
            : 'disabled_manual',
      disabledUntil: item.isAvailable ? null : item.disabledUntil ?? null,
      lastSyncedAt: now,
      updatedAt: now,
    };
    db.zomatoMenuMappings.push(mapping);
    cfg.lastSyncAt = now;
    appendZomatoSyncLog(
      db,
      tenantId,
      'outbound_sync',
      'menu.item_created',
      'success',
      `Auto-mapped & synced new dish "${item.name}" -> ${mapping.zomatoItemId}`,
      mapping
    );
    saveDatabase(db);
    broadcastZomatoEvent(tenantId, 'zomato:menu_synced', { action: 'created', mapping });
    return mapping;
  }

  if (!mapping || !mapping.syncEnabled) {
    return mapping ?? null;
  }

  const prevName = mapping.menuItemNameSnapshot;
  mapping.menuItemNameSnapshot = item.name;
  if (mapping.zomatoItemName === prevName) {
    mapping.zomatoItemName = item.name;
  }
  mapping.zomatoCategoryName = catName;
  mapping.zomatoPricePaise = item.pricePaise;
  mapping.zomatoAvailable = item.isActive && item.isAvailable;
  mapping.disabledUntil = !item.isAvailable ? item.disabledUntil ?? null : null;
  mapping.syncStatus =
    item.isActive && item.isAvailable
      ? 'synced'
      : !item.isAvailable && item.disabledUntil
        ? 'disabled_timed'
        : 'disabled_manual';
  mapping.lastSyncedAt = now;
  mapping.updatedAt = now;
  cfg.lastSyncAt = now;

  let summary = '';
  if (!item.isActive) {
    summary = `Disabled "${item.name}" (${mapping.zomatoItemId}) on Zomato (item marked Inactive in OS)`;
  } else if (!item.isAvailable && item.disabledUntil) {
    const untilLabel = new Date(item.disabledUntil).toLocaleString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: 'short',
    });
    summary = `Snoozed "${item.name}" (${mapping.zomatoItemId}) on Zomato until ${untilLabel}`;
  } else if (!item.isAvailable) {
    summary = `Marked "${item.name}" (${mapping.zomatoItemId}) Out of Stock on Zomato`;
  } else if (action === 'status') {
    summary = `Marked "${item.name}" (${mapping.zomatoItemId}) Available on Zomato`;
  } else {
    summary = `Synced "${item.name}" (${mapping.zomatoItemId}, ${formatINR(item.pricePaise)}) to Zomato`;
  }

  appendZomatoSyncLog(
    db,
    tenantId,
    'outbound_sync',
    action === 'status' ? 'menu.availability_updated' : 'menu.item_updated',
    'success',
    summary,
    {
      zomatoItemId: mapping.zomatoItemId,
      zomatoAvailable: mapping.zomatoAvailable,
      syncStatus: mapping.syncStatus,
      disabledUntil: mapping.disabledUntil,
      pricePaise: mapping.zomatoPricePaise,
    }
  );
  dispatchOutboundZomatoCallback(
    cfg,
    action === 'status' ? 'menu.availability_updated' : 'menu.item_updated',
    {
      zomatoItemId: mapping.zomatoItemId,
      available: mapping.zomatoAvailable,
      disabledUntil: mapping.disabledUntil,
      pricePaise: mapping.zomatoPricePaise,
    }
  );
  saveDatabase(db);
  broadcastZomatoEvent(tenantId, 'zomato:menu_synced', { action, mapping });
  return mapping;
}

// --- KOT & Invoice Automation for Zomato Orders ---
export function createKotForZomatoOrder(
  db: DatabaseState,
  tenantId: string,
  order: ZomatoOrder,
  actorName: string
): KotOrder | null {
  if (order.kotId) {
    return db.kotOrders.find((k) => k.id === order.kotId && k.tenantId === tenantId) ?? null;
  }

  const tenantStations = db.kitchenStations.filter(
    (st) => st.tenantId === tenantId && st.isActive
  );
  const fallbackStation =
    tenantStations.find((st) => st.isDefault) ??
    tenantStations[0] ?? {
      id: `st_${tenantId}_main`,
      name: 'Main Kitchen',
    };

  const kotItems: KotItem[] = order.items.map((line) => {
    const menuItem = line.menuItemId
      ? db.menuItems.find((m) => m.id === line.menuItemId && m.tenantId === tenantId)
      : undefined;
    const assignedStation =
      (menuItem?.kitchenStationId
        ? tenantStations.find((st) => st.id === menuItem.kitchenStationId)
        : undefined) ?? fallbackStation;
    return {
      id: `koti_${crypto.randomUUID()}`,
      menuItemId: menuItem?.id ?? line.menuItemId,
      itemName: menuItem?.name ?? line.zomatoItemName,
      foodType: menuItem?.foodType ?? line.foodType,
      quantity: line.quantity,
      stationId: assignedStation.id,
      stationName: assignedStation.name,
      notes: line.specialInstructions,
    };
  });

  if (kotItems.length === 0) return null;

  const existingCount = db.kotOrders.filter((k) => k.tenantId === tenantId).length;
  const kotNumber = `KOT-${101 + existingCount}`;
  const now = new Date().toISOString();

  const orderChannel = order.channel ?? 'zomato';
  const channelLabel = AGGREGATOR_CHANNEL_LABELS[orderChannel];
  const kot: KotOrder = {
    id: `kot_${crypto.randomUUID()}`,
    tenantId,
    kotNumber,
    orderType: 'delivery',
    tableNumber: null,
    tableLabel: null,
    customerName: `${order.customerName} (${channelLabel} ${order.displayOrderNumber})`,
    invoiceId: order.invoiceId,
    invoiceNumber: order.invoiceNumber,
    status: order.status === 'preparing' ? 'preparing' : order.status === 'ready_for_pickup' ? 'ready' : 'pending',
    notes: order.specialInstructions
      ? `${channelLabel} ${order.displayOrderNumber} · ${order.specialInstructions}`
      : `${channelLabel} ${order.displayOrderNumber} · Delivery`,
    items: kotItems,
    createdByName: actorName,
    createdAt: now,
    updatedAt: now,
  };

  db.kotOrders.unshift(kot);
  order.kotId = kot.id;
  order.kotNumber = kot.kotNumber;
  return kot;
}

function formatZomatoInvoiceNumber(settings: {
  nextInvoiceNumber: number;
  invoicePadding: number;
  invoicePrefix: string;
}): string {
  const year = new Date().getFullYear();
  const seq = String(settings.nextInvoiceNumber).padStart(
    Math.max(3, Math.min(8, settings.invoicePadding || 4)),
    '0'
  );
  const prefix = settings.invoicePrefix.trim() || 'INV';
  return `${prefix}-${year}-${seq}`;
}

export function createInvoiceForZomatoOrder(
  db: DatabaseState,
  tenantId: string,
  order: ZomatoOrder,
  actorUserId: string | null,
  actorName: string
): Invoice | null {
  if (order.invoiceId) {
    return db.invoices.find((i) => i.id === order.invoiceId && i.tenantId === tenantId) ?? null;
  }

  const idempotencyKey = `zomato_${order.zomatoOrderId}`;
  const existing = db.invoices.find(
    (i) => i.tenantId === tenantId && i.idempotencyKey === idempotencyKey
  );
  if (existing) {
    order.invoiceId = existing.id;
    order.invoiceNumber = existing.invoiceNumber;
    return existing;
  }

  const settings = db.settings.find((s) => s.tenantId === tenantId);
  if (!settings) return null;

  const taxRate =
    db.taxRates.find((t) => t.id === settings.taxRateId && t.tenantId === tenantId) ??
    db.taxRates.find((t) => t.tenantId === tenantId && t.isDefault);

  const now = new Date().toISOString();
  const invoiceId = `inv_${crypto.randomUUID()}`;
  const invoiceNumber = formatZomatoInvoiceNumber(settings);
  settings.nextInvoiceNumber += 1;
  settings.updatedAt = now;

  // Compute totals using linked MenuItem GST flags if available
  const billLines = order.items.map((line) => {
    const menuItem = line.menuItemId
      ? db.menuItems.find((m) => m.id === line.menuItemId && m.tenantId === tenantId)
      : undefined;
    const gstInclusive =
      typeof menuItem?.gstInclusive === 'boolean'
        ? menuItem.gstInclusive
        : Boolean(settings.gstInclusive);
    return {
      unitPricePaise: line.unitPricePaise,
      quantity: line.quantity,
      gstInclusive,
    };
  });

  const totals = calculateBillTotals(
    billLines,
    order.discountPaise,
    order.packagingChargePaise,
    {
      gstEnabled: settings.gstEnabled,
      rateBps: taxRate?.rateBps ?? 0,
      cgstBps: taxRate?.cgstBps ?? 0,
      sgstBps: taxRate?.sgstBps ?? 0,
      gstInclusive: Boolean(settings.gstInclusive),
    }
  );

  // Automatic Recipe Stock Deduction for mapped MenuItems
  let invoiceCogsPaise = 0;
  const deductedSummaryByMaterial = new Map<
    string,
    { material: RawMaterial; totalDeductQty: number; itemNames: string[] }
  >();

  for (const line of order.items) {
    if (!line.menuItemId) continue;
    const recipe = db.recipes.find(
      (r) => r.tenantId === tenantId && r.menuItemId === line.menuItemId
    );
    if (!recipe) continue;
    const itemName = line.menuItemName ?? line.zomatoItemName;
    for (const ing of recipe.ingredients) {
      const mat = db.rawMaterials.find(
        (m) => m.id === ing.rawMaterialId && m.tenantId === tenantId
      );
      if (!mat) continue;
      const consumeQty = Number((ing.quantityPerUnit * line.quantity).toFixed(4));
      if (consumeQty <= 0) continue;
      const prev = deductedSummaryByMaterial.get(mat.id);
      if (prev) {
        prev.totalDeductQty = Number((prev.totalDeductQty + consumeQty).toFixed(4));
        if (!prev.itemNames.includes(itemName)) prev.itemNames.push(itemName);
      } else {
        deductedSummaryByMaterial.set(mat.id, {
          material: mat,
          totalDeductQty: consumeQty,
          itemNames: [itemName],
        });
      }
    }
  }

  for (const entry of deductedSummaryByMaterial.values()) {
    const { material, totalDeductQty, itemNames } = entry;
    material.currentStock = Number(Math.max(0, material.currentStock - totalDeductQty).toFixed(3));
    material.updatedAt = now;
    const costPaise = Math.round(totalDeductQty * material.avgUnitCostPaise);
    invoiceCogsPaise += costPaise;

    db.stockMovements.unshift({
      id: `sm_${crypto.randomUUID()}`,
      tenantId,
      rawMaterialId: material.id,
      materialNameSnapshot: material.name,
      unitSnapshot: material.unit,
      movementType: 'auto_deduction',
      quantityDelta: -totalDeductQty,
      balanceAfter: material.currentStock,
      unitCostPaise: material.avgUnitCostPaise,
      totalCostPaise: costPaise,
      referenceType: 'invoice',
      referenceId: invoiceId,
      referenceLabel: invoiceNumber,
      notes: `Zomato ${order.displayOrderNumber} auto recipe deduction (${itemNames.join(', ')})`,
      createdByName: actorName,
      createdAt: now,
    });
  }

  const orderChannel = order.channel ?? 'zomato';
  const channelLabel = AGGREGATOR_CHANNEL_LABELS[orderChannel];
  const invoice: Invoice = {
    id: invoiceId,
    tenantId,
    invoiceNumber,
    orderType: 'delivery',
    tableNumber: null,
    tableLabel: null,
    deliveryAddress: `${channelLabel} ${order.displayOrderNumber} · ${order.deliveryAddress}`,
    createdByUserId: actorUserId,
    createdByName: actorName,
    customerName: `${order.customerName} (${channelLabel})`,
    customerMobile: order.customerMobile || null,
    subtotalPaise: totals.subtotalPaise,
    discountPaise: totals.discountPaise,
    additionalChargesPaise: totals.additionalChargesPaise,
    taxableAmountPaise: totals.taxableAmountPaise,
    gstRateBps: totals.gstRateBps,
    cgstBps: totals.cgstBps,
    sgstBps: totals.sgstBps,
    cgstPaise: totals.cgstPaise,
    sgstPaise: totals.sgstPaise,
    totalTaxPaise: totals.totalTaxPaise,
    grandTotalPaise: totals.grandTotalPaise,
    cogsPaise: invoiceCogsPaise,
    gstPricingMode: totals.gstPricingMode,
    status: 'finalized',
    idempotencyKey,
    restaurantSnapshot: {
      restaurantName: settings.restaurantName,
      logoUrl: settings.logoUrl,
      address: settings.address,
      mobile: settings.mobile,
      email: settings.email,
      gstin: settings.gstin,
      invoiceFooterMessage: settings.invoiceFooterMessage,
    },
    items: order.items.map((line) => ({
      id: `invi_${crypto.randomUUID()}`,
      tenantId,
      invoiceId,
      menuItemId: line.menuItemId,
      itemNameSnapshot: line.menuItemName ?? line.zomatoItemName,
      foodTypeSnapshot: line.foodType,
      unitPricePaise: line.unitPricePaise,
      gstInclusiveSnapshot: Boolean(settings.gstInclusive),
      quantity: line.quantity,
      lineTotalPaise: line.lineTotalPaise,
      createdAt: now,
    })),
    payment: {
      id: `pay_${crypto.randomUUID()}`,
      tenantId,
      invoiceId,
      paymentMethod: order.paymentType === 'cod' ? 'cash' : 'upi',
      paymentStatus: 'paid',
      amountPaise: totals.grandTotalPaise,
      paidAt: now,
      createdAt: now,
    },
    createdAt: now,
  };

  db.invoices.unshift(invoice);
  order.invoiceId = invoice.id;
  order.invoiceNumber = invoice.invoiceNumber;

  if (order.kotId) {
    const linkedKot = db.kotOrders.find((k) => k.id === order.kotId && k.tenantId === tenantId);
    if (linkedKot) {
      linkedKot.invoiceId = invoice.id;
      linkedKot.invoiceNumber = invoice.invoiceNumber;
      linkedKot.updatedAt = now;
    }
  }

  syncInventoryDepletionToOnlineChannels(db, tenantId);

  return invoice;
}

export function transitionZomatoOrderStatus(
  db: DatabaseState,
  tenantId: string,
  order: ZomatoOrder,
  nextStatus: ZomatoOrderStatus,
  options: {
    prepTimeMinutes?: number;
    rejectionReason?: string;
    actorUserId: string | null;
    actorName: string;
  }
): { order: ZomatoOrder; kot: KotOrder | null; invoice: Invoice | null } {
  const cfg = getOrCreateZomatoConfig(db, tenantId);
  const now = new Date().toISOString();
  let createdOrUpdatedKot: KotOrder | null = null;
  let createdInvoice: Invoice | null = null;

  if (!order.pickupOtp) {
    order.pickupOtp = String(crypto.randomInt(1000, 9999));
  }

  if (nextStatus === 'accepted') {
    order.status = 'accepted';
    order.prepTimeMinutes =
      typeof options.prepTimeMinutes === 'number' && options.prepTimeMinutes >= 5
        ? Math.min(120, Math.trunc(options.prepTimeMinutes))
        : order.prepTimeMinutes || cfg.defaultPrepTimeMinutes;
    order.acceptedAt = order.acceptedAt ?? now;
    if (!order.riderStatus || order.riderStatus === 'searching') {
      order.riderStatus = order.riderName ? 'assigned' : 'searching';
    }
    if (cfg.autoCreateKot) {
      createdOrUpdatedKot = createKotForZomatoOrder(db, tenantId, order, options.actorName);
    }
  } else if (nextStatus === 'preparing') {
    order.status = 'preparing';
    order.acceptedAt = order.acceptedAt ?? now;
    order.preparingAt = order.preparingAt ?? now;
    if (!order.riderStatus || order.riderStatus === 'searching') {
      order.riderStatus = order.riderName ? 'assigned' : 'searching';
    }
    if (cfg.autoCreateKot && !order.kotId) {
      createdOrUpdatedKot = createKotForZomatoOrder(db, tenantId, order, options.actorName);
    }
    if (order.kotId) {
      const kot = db.kotOrders.find((k) => k.id === order.kotId && k.tenantId === tenantId);
      if (kot) {
        kot.status = 'preparing';
        kot.updatedAt = now;
        createdOrUpdatedKot = kot;
      }
    }
  } else if (nextStatus === 'ready_for_pickup') {
    order.status = 'ready_for_pickup';
    order.acceptedAt = order.acceptedAt ?? now;
    order.preparingAt = order.preparingAt ?? now;
    order.readyAt = order.readyAt ?? now;
    if (!order.riderStatus || order.riderStatus === 'searching') {
      order.riderStatus = 'assigned';
    }
    if (order.kotId) {
      const kot = db.kotOrders.find((k) => k.id === order.kotId && k.tenantId === tenantId);
      if (kot) {
        kot.status = 'ready';
        kot.updatedAt = now;
        createdOrUpdatedKot = kot;
      }
    }
  } else if (nextStatus === 'picked_up' || nextStatus === 'delivered') {
    order.status = nextStatus;
    order.acceptedAt = order.acceptedAt ?? now;
    order.preparingAt = order.preparingAt ?? now;
    order.readyAt = order.readyAt ?? now;
    order.pickedUpAt = order.pickedUpAt ?? now;
    order.riderStatus = nextStatus === 'delivered' ? 'delivered' : 'picked_up';
    if (order.kotId) {
      const kot = db.kotOrders.find((k) => k.id === order.kotId && k.tenantId === tenantId);
      if (kot) {
        kot.status = 'served';
        kot.updatedAt = now;
        createdOrUpdatedKot = kot;
      }
    }
    if (cfg.autoCreateInvoice && !order.invoiceId) {
      createdInvoice = createInvoiceForZomatoOrder(
        db,
        tenantId,
        order,
        options.actorUserId,
        options.actorName
      );
    }
  } else if (nextStatus === 'rejected' || nextStatus === 'cancelled') {
    order.status = nextStatus;
    order.rejectionReason = options.rejectionReason?.trim() || 'Rejected by restaurant';
  }

  order.updatedAt = now;
  cfg.lastSyncAt = now;

  appendZomatoSyncLog(
    db,
    tenantId,
    'outbound_sync',
    `order.${nextStatus}`,
    'success',
    `Updated Zomato order ${order.displayOrderNumber} -> ${nextStatus.replace(/_/g, ' ').toUpperCase()}${
      order.kotNumber ? ` (${order.kotNumber})` : ''
    }${createdInvoice ? ` · Bill ${createdInvoice.invoiceNumber}` : ''}`,
    {
      zomatoOrderId: order.zomatoOrderId,
      status: order.status,
      prepTimeMinutes: order.prepTimeMinutes,
      rejectionReason: order.rejectionReason,
    }
  );
  dispatchOutboundZomatoCallback(cfg, `order.${nextStatus}`, {
    zomatoOrderId: order.zomatoOrderId,
    status: order.status,
    prepTimeMinutes: order.prepTimeMinutes,
    rejectionReason: order.rejectionReason,
  });

  saveDatabase(db);
  broadcastZomatoEvent(tenantId, 'zomato:order_updated', order);
  return { order, kot: createdOrUpdatedKot, invoice: createdInvoice };
}

export interface IncomingZomatoOrderPayload {
  channel?: AggregatorChannel;
  zomatoOrderId?: string;
  customerName?: string;
  customerMobile?: string;
  deliveryAddress?: string;
  riderName?: string;
  riderPhone?: string;
  paymentType?: 'prepaid' | 'cod';
  specialInstructions?: string;
  packagingChargePaise?: number;
  discountPaise?: number;
  items: Array<{
    zomatoItemId?: string;
    name: string;
    quantity: number;
    unitPricePaise?: number;
    specialInstructions?: string;
  }>;
}

export function ingestZomatoOrder(
  db: DatabaseState,
  tenantId: string,
  payload: IncomingZomatoOrderPayload
): { order: ZomatoOrder; deduplicated: boolean } {
  const channel: AggregatorChannel =
    payload.channel === 'swiggy' || payload.channel === 'ondc' || payload.channel === 'direct'
      ? payload.channel
      : 'zomato';
  const channelCfg = getOrCreateOnlineChannel(db, tenantId, channel);
  const channelLabel = AGGREGATOR_CHANNEL_LABELS[channel];
  const now = new Date().toISOString();
  const prefix = channel === 'swiggy' ? 'SWG-IND' : channel === 'ondc' ? 'ONDC-IND' : channel === 'direct' ? 'WEB-IND' : 'ZOM-IND';
  const zomatoOrderId =
    payload.zomatoOrderId?.trim() || `${prefix}-${crypto.randomInt(400000, 999999)}`;

  const existing = db.zomatoOrders.find(
    (o) => o.tenantId === tenantId && o.zomatoOrderId === zomatoOrderId
  );
  if (existing) {
    return { order: existing, deduplicated: true };
  }

  const mappings = db.zomatoMenuMappings.filter((m) => m.tenantId === tenantId);
  const tenantItems = db.menuItems.filter((m) => m.tenantId === tenantId);

  const orderItems: ZomatoOrderItem[] = [];
  let subtotalPaise = 0;

  for (const rawLine of payload.items) {
    const qty = Math.max(1, Math.min(100, Math.trunc(Number(rawLine.quantity) || 1)));
    const rawName = String(rawLine.name || 'Menu Item').trim();
    const rawZomId = rawLine.zomatoItemId?.trim() || '';

    const matchedMapping =
      (rawZomId
        ? mappings.find((m) => m.zomatoItemId.toLowerCase() === rawZomId.toLowerCase())
        : undefined) ??
      mappings.find((m) => m.zomatoItemName.toLowerCase() === rawName.toLowerCase()) ??
      mappings.find((m) => m.menuItemNameSnapshot.toLowerCase() === rawName.toLowerCase());

    const matchedMenuItem =
      (matchedMapping?.menuItemId
        ? tenantItems.find((i) => i.id === matchedMapping.menuItemId)
        : undefined) ??
      tenantItems.find((i) => i.name.toLowerCase() === rawName.toLowerCase());

    const channelPrice = matchedMapping?.channelPrices?.[channel];
    const unitPricePaise = Math.max(
      0,
      Math.trunc(
        Number(
          rawLine.unitPricePaise ??
            channelPrice ??
            matchedMapping?.zomatoPricePaise ??
            matchedMenuItem?.pricePaise ??
            15000
        )
      )
    );
    const lineTotalPaise = unitPricePaise * qty;
    subtotalPaise += lineTotalPaise;

    orderItems.push({
      id: `zomi_${crypto.randomUUID()}`,
      zomatoItemId: rawZomId || matchedMapping?.zomatoItemId || `${prefix}-EXT-${crypto.randomInt(100, 999)}`,
      zomatoItemName: rawName,
      menuItemId: matchedMenuItem?.id ?? matchedMapping?.menuItemId ?? null,
      menuItemName: matchedMenuItem?.name ?? matchedMapping?.menuItemNameSnapshot ?? null,
      foodType: matchedMenuItem?.foodType ?? 'veg',
      quantity: qty,
      unitPricePaise,
      lineTotalPaise,
      specialInstructions: rawLine.specialInstructions?.trim() || undefined,
    });
  }

  const packagingChargePaise = Math.max(
    0,
    Math.trunc(Number(payload.packagingChargePaise ?? channelCfg.packagingChargePaise ?? 2000))
  );
  const discountPaise = Math.max(0, Math.trunc(Number(payload.discountPaise ?? 0)));
  const taxableBase = Math.max(0, subtotalPaise - discountPaise + packagingChargePaise);
  const gstPaise = Math.round(taxableBase * 0.05);
  const grandTotalPaise = taxableBase + gstPaise;

  const commissionRateBps = channelCfg.commissionBps ?? 0;
  const commissionPaise = Math.round((taxableBase * commissionRateBps) / 10000);
  const commissionGstPaise = Math.round(commissionPaise * 0.18);
  const netPayoutPaise = Math.max(0, grandTotalPaise - commissionPaise - commissionGstPaise);

  const digits = zomatoOrderId.replace(/\D/g, '').slice(-6) || String(crypto.randomInt(100000, 999999));
  const order: ZomatoOrder = {
    id: `${channel.slice(0, 3)}_ord_${crypto.randomUUID()}`,
    tenantId,
    channel,
    zomatoOrderId,
    displayOrderNumber: `#${digits}`,
    status: 'placed',
    customerName: payload.customerName?.trim() || `${channelLabel} Guest`,
    customerMobile: payload.customerMobile?.trim() || '9800000000',
    deliveryAddress: payload.deliveryAddress?.trim() || 'Indiranagar, Bengaluru',
    riderName:
      payload.riderName?.trim() ||
      (channel === 'direct' ? 'Self / In-House Rider' : `Assigned ${channelLabel} Rider`),
    riderPhone: payload.riderPhone?.trim() || '9811000000',
    riderStatus: 'assigned',
    pickupOtp: String(crypto.randomInt(1000, 9999)),
    prepTimeMinutes: channelCfg.defaultPrepTimeMinutes || 20,
    rejectionReason: null,
    kotId: null,
    kotNumber: null,
    invoiceId: null,
    invoiceNumber: null,
    subtotalPaise,
    packagingChargePaise,
    discountPaise,
    gstPaise,
    grandTotalPaise,
    commissionRateBps,
    commissionPaise,
    commissionGstPaise,
    netPayoutPaise,
    settlementStatus: channel === 'direct' ? 'reconciled' : 'pending',
    settledAmountPaise: channel === 'direct' ? netPayoutPaise : null,
    settlementReference: channel === 'direct' ? 'DIRECT-INSTANT' : null,
    reconciledAt: channel === 'direct' ? now : null,
    paymentType: payload.paymentType === 'cod' ? 'cod' : 'prepaid',
    specialInstructions: payload.specialInstructions?.trim() || '',
    items: orderItems,
    placedAt: now,
    acceptedAt: null,
    preparingAt: null,
    readyAt: null,
    pickedUpAt: null,
    updatedAt: now,
  };

  db.zomatoOrders.unshift(order);
  channelCfg.lastSyncAt = now;

  appendZomatoSyncLog(
    db,
    tenantId,
    'inbound_webhook',
    'order.placed',
    'success',
    `Incoming ${channelLabel} order ${order.displayOrderNumber} from ${order.customerName} (${formatINR(order.grandTotalPaise)})`,
    {
      channel,
      zomatoOrderId: order.zomatoOrderId,
      itemsCount: order.items.length,
      grandTotalPaise: order.grandTotalPaise,
    },
    channel
  );

  if (channelCfg.autoAcceptOrders) {
    transitionZomatoOrderStatus(db, tenantId, order, 'accepted', {
      prepTimeMinutes: channelCfg.defaultPrepTimeMinutes,
      actorUserId: null,
      actorName: `${channelLabel} Auto-Accept`,
    });
  } else {
    saveDatabase(db);
  }

  broadcastZomatoEvent(tenantId, 'zomato:order_created', order);
  return { order, deduplicated: false };
}

export function computeChannelReconciliation(
  db: DatabaseState,
  tenantId: string
): ChannelReconciliationSummary[] {
  const channels: AggregatorChannel[] = ['zomato', 'swiggy', 'ondc', 'direct'];
  const tenantOrders = db.zomatoOrders.filter(
    (o) => o.tenantId === tenantId && o.status !== 'rejected' && o.status !== 'cancelled'
  );

  return channels.map((ch) => {
    const rows = tenantOrders.filter((o) => (o.channel ?? 'zomato') === ch);
    let grossSalesPaise = 0;
    let packagingPaise = 0;
    let discountsPaise = 0;
    let gstPaise = 0;
    let commissionPaise = 0;
    let commissionGstPaise = 0;
    let expectedNetPayoutPaise = 0;
    let settledAmountPaise = 0;
    let pendingCount = 0;
    let reconciledCount = 0;
    let discrepancyCount = 0;

    for (const o of rows) {
      grossSalesPaise += o.grandTotalPaise;
      packagingPaise += o.packagingChargePaise;
      discountsPaise += o.discountPaise;
      gstPaise += o.gstPaise;
      const comm = o.commissionPaise ?? 0;
      const commGst = o.commissionGstPaise ?? 0;
      const net = o.netPayoutPaise ?? Math.max(0, o.grandTotalPaise - comm - commGst);
      commissionPaise += comm;
      commissionGstPaise += commGst;
      expectedNetPayoutPaise += net;

      const status = o.settlementStatus ?? 'pending';
      if (status === 'reconciled') {
        reconciledCount += 1;
        settledAmountPaise += o.settledAmountPaise ?? net;
      } else if (status === 'discrepancy') {
        discrepancyCount += 1;
        settledAmountPaise += o.settledAmountPaise ?? 0;
      } else {
        pendingCount += 1;
      }
    }

    const variancePaise =
      reconciledCount + discrepancyCount > 0
        ? rows
            .filter((r) => (r.settlementStatus ?? 'pending') !== 'pending')
            .reduce(
              (acc, r) => acc + ((r.settledAmountPaise ?? 0) - (r.netPayoutPaise ?? r.grandTotalPaise)),
              0
            )
        : 0;

    return {
      channel: ch,
      label: AGGREGATOR_CHANNEL_LABELS[ch],
      ordersCount: rows.length,
      grossSalesPaise,
      packagingPaise,
      discountsPaise,
      gstPaise,
      commissionPaise,
      commissionGstPaise,
      expectedNetPayoutPaise,
      settledAmountPaise,
      variancePaise,
      pendingCount,
      reconciledCount,
      discrepancyCount,
    };
  });
}

export function reconcileOnlineOrder(
  db: DatabaseState,
  tenantId: string,
  order: ZomatoOrder,
  options: {
    settledAmountPaise: number;
    settlementReference?: string;
  }
): ZomatoOrder {
  const now = new Date().toISOString();
  const expectedNet =
    order.netPayoutPaise ??
    Math.max(0, order.grandTotalPaise - (order.commissionPaise ?? 0) - (order.commissionGstPaise ?? 0));
  const settled = Math.max(0, Math.trunc(options.settledAmountPaise));
  const diff = Math.abs(settled - expectedNet);

  order.settledAmountPaise = settled;
  order.settlementReference = options.settlementReference?.trim() || `UTR-${Date.now().toString().slice(-6)}`;
  order.settlementStatus = diff <= 100 ? 'reconciled' : 'discrepancy';
  order.reconciledAt = now;
  order.updatedAt = now;

  const channel = order.channel ?? 'zomato';
  appendZomatoSyncLog(
    db,
    tenantId,
    'outbound_sync',
    'payout.reconciled',
    'success',
    `Reconciled ${AGGREGATOR_CHANNEL_LABELS[channel]} ${order.displayOrderNumber}: Expected ${formatINR(expectedNet)} vs Settled ${formatINR(settled)} (${order.settlementStatus})`,
    {
      orderId: order.id,
      expectedNet,
      settled,
      status: order.settlementStatus,
      ref: order.settlementReference,
    },
    channel
  );
  saveDatabase(db);
  broadcastZomatoEvent(tenantId, 'zomato:order_updated', order);
  return order;
}

export function bulkPushOnlineMenu(
  db: DatabaseState,
  tenantId: string,
  options: {
    channels: AggregatorChannel[];
    priceMarkupPercent?: number;
    syncAvailability?: boolean;
  }
): { updatedCount: number; channels: AggregatorChannel[] } {
  const now = new Date().toISOString();
  const targetChannels: AggregatorChannel[] =
    options.channels.length > 0 ? options.channels : ['zomato', 'swiggy', 'ondc', 'direct'];
  const markup = Number.isFinite(options.priceMarkupPercent)
    ? Math.max(-50, Math.min(100, Number(options.priceMarkupPercent)))
    : null;

  const tenantMappings = db.zomatoMenuMappings.filter((m) => m.tenantId === tenantId);
  let updatedCount = 0;

  for (const mapping of tenantMappings) {
    if (mapping.syncStatus === 'removed_from_os') continue;
    const osItem = mapping.menuItemId
      ? db.menuItems.find((i) => i.id === mapping.menuItemId && i.tenantId === tenantId)
      : undefined;

    const basePrice = osItem ? osItem.pricePaise : mapping.zomatoPricePaise;
    const nextChannelSet = new Set<AggregatorChannel>(mapping.channels ?? ['zomato', 'swiggy', 'ondc', 'direct']);
    if (!mapping.channelPrices) mapping.channelPrices = {};

    for (const ch of targetChannels) {
      nextChannelSet.add(ch);
      const chCfg = getOrCreateOnlineChannel(db, tenantId, ch);
      const effectiveMarkup = markup !== null ? markup : chCfg.priceMarkupPercent;
      const computedPrice = Math.max(0, Math.round(basePrice * (1 + effectiveMarkup / 100)));
      mapping.channelPrices[ch] = computedPrice;
      if (ch === 'zomato') {
        mapping.zomatoPricePaise = computedPrice;
      }
      chCfg.lastSyncAt = now;
    }

    mapping.channels = Array.from(nextChannelSet);
    if (options.syncAvailability !== false && osItem) {
      mapping.zomatoAvailable = osItem.isActive && osItem.isAvailable;
      mapping.syncStatus =
        osItem.isActive && osItem.isAvailable
          ? 'synced'
          : !osItem.isAvailable && osItem.disabledUntil
            ? 'disabled_timed'
            : 'disabled_manual';
      mapping.disabledUntil = !osItem.isAvailable ? osItem.disabledUntil ?? null : null;
    }
    mapping.lastSyncedAt = now;
    mapping.updatedAt = now;
    updatedCount += 1;
  }

  for (const ch of targetChannels) {
    const chCfg = getOrCreateOnlineChannel(db, tenantId, ch);
    if (markup !== null) {
      chCfg.priceMarkupPercent = markup;
      chCfg.updatedAt = now;
    }
    dispatchOutboundZomatoCallback(chCfg, 'menu.bulk_pushed', {
      channel: ch,
      updatedCount,
      markupPercent: chCfg.priceMarkupPercent,
    });
  }

  appendZomatoSyncLog(
    db,
    tenantId,
    'outbound_sync',
    'menu.bulk_pushed',
    'success',
    `Bulk pushed ${updatedCount} menu item(s) & pricing to ${targetChannels.map((c) => AGGREGATOR_CHANNEL_LABELS[c]).join(', ')}`,
    { updatedCount, channels: targetChannels, priceMarkupPercent: markup },
    targetChannels[0]
  );

  saveDatabase(db);
  broadcastZomatoEvent(tenantId, 'zomato:menu_synced', {
    reason: 'bulk_push',
    updatedCount,
    channels: targetChannels,
  });

  return { updatedCount, channels: targetChannels };
}

export function updateOrderRiderStatus(
  db: DatabaseState,
  tenantId: string,
  order: ZomatoOrder,
  options: {
    riderStatus: RiderStatus;
    riderName?: string;
    riderPhone?: string;
  }
): ZomatoOrder {
  const now = new Date().toISOString();
  order.riderStatus = options.riderStatus;
  if (options.riderName && options.riderName.trim()) {
    order.riderName = options.riderName.trim().slice(0, 80);
  }
  if (options.riderPhone && options.riderPhone.trim()) {
    order.riderPhone = options.riderPhone.trim().slice(0, 20);
  }
  if (!order.pickupOtp) {
    order.pickupOtp = String(crypto.randomInt(1000, 9999));
  }
  order.updatedAt = now;

  const ch = order.channel ?? 'zomato';
  const chCfg = getOrCreateOnlineChannel(db, tenantId, ch);
  appendZomatoSyncLog(
    db,
    tenantId,
    'inbound_webhook',
    'order.rider_updated',
    'success',
    `${AGGREGATOR_CHANNEL_LABELS[ch]} ${order.displayOrderNumber} rider status -> ${options.riderStatus.replace(/_/g, ' ')}`,
    {
      zomatoOrderId: order.zomatoOrderId,
      riderStatus: order.riderStatus,
      riderName: order.riderName,
    },
    ch
  );
  dispatchOutboundZomatoCallback(chCfg, 'order.rider_updated', {
    zomatoOrderId: order.zomatoOrderId,
    riderStatus: order.riderStatus,
  });

  saveDatabase(db);
  broadcastZomatoEvent(tenantId, 'zomato:order_updated', order);
  return order;
}

export function bulkToggleOnlineMenuAvailability(
  db: DatabaseState,
  tenantId: string,
  options: {
    available: boolean;
    categoryId?: string;
    categoryName?: string;
    itemIds?: string[];
    disabledUntil?: string | null;
    reason?: string | null;
  }
): {
  updatedCount: number;
  updatedMenuItemIds: string[];
  updatedMappingIds: string[];
} {
  const now = new Date().toISOString();
  const available = Boolean(options.available);
  const disabledUntil = available ? null : options.disabledUntil ?? null;
  const reason = available ? null : options.reason?.trim().slice(0, 120) || null;
  const targetItemIdSet = Array.isArray(options.itemIds) && options.itemIds.length > 0
    ? new Set(options.itemIds)
    : null;
  const normalizedCatName = options.categoryName?.trim().toLowerCase() || '';

  const catNameById = new Map(
    db.categories.filter((c) => c.tenantId === tenantId).map((c) => [c.id, c.name])
  );

  const matchedMenuItems = db.menuItems.filter((item) => {
    if (item.tenantId !== tenantId) return false;
    if (targetItemIdSet) return targetItemIdSet.has(item.id);
    if (options.categoryId) return item.categoryId === options.categoryId;
    if (normalizedCatName) {
      const catName = (catNameById.get(item.categoryId) ?? '').trim().toLowerCase();
      return catName === normalizedCatName;
    }
    return false;
  });

  const updatedMenuItemIds: string[] = [];
  const touchedMappingIds = new Set<string>();

  for (const item of matchedMenuItems) {
    item.isAvailable = available;
    item.disabledUntil = disabledUntil;
    item.disabledReason = reason;
    item.updatedAt = now;
    updatedMenuItemIds.push(item.id);

    const mapping = db.zomatoMenuMappings.find(
      (m) => m.tenantId === tenantId && m.menuItemId === item.id && m.syncEnabled
    );
    if (mapping && mapping.syncStatus !== 'removed_from_os') {
      mapping.zomatoAvailable = item.isActive && available;
      mapping.disabledUntil = available ? null : disabledUntil;
      mapping.outOfStockReason = available ? null : disabledUntil ? 'timed' : 'manual';
      mapping.syncStatus =
        item.isActive && available
          ? 'synced'
          : disabledUntil
            ? 'disabled_timed'
            : 'disabled_manual';
      mapping.lastSyncedAt = now;
      mapping.updatedAt = now;
      touchedMappingIds.add(mapping.id);
    }
  }

  // Also apply to unlinked mappings if categoryName was specified
  if (normalizedCatName) {
    for (const mapping of db.zomatoMenuMappings) {
      if (
        mapping.tenantId === tenantId &&
        !touchedMappingIds.has(mapping.id) &&
        mapping.syncStatus !== 'removed_from_os' &&
        mapping.zomatoCategoryName.trim().toLowerCase() === normalizedCatName
      ) {
        mapping.zomatoAvailable = available;
        mapping.disabledUntil = disabledUntil;
        mapping.outOfStockReason = available ? null : disabledUntil ? 'timed' : 'manual';
        mapping.syncStatus = available ? 'synced' : disabledUntil ? 'disabled_timed' : 'disabled_manual';
        mapping.lastSyncedAt = now;
        mapping.updatedAt = now;
        touchedMappingIds.add(mapping.id);
      }
    }
  }

  const updatedCount = Math.max(updatedMenuItemIds.length, touchedMappingIds.size);
  if (updatedCount > 0) {
    const scopeLabel = options.categoryId
      ? catNameById.get(options.categoryId) ?? 'Category'
      : options.categoryName?.trim() || `${updatedCount} dish(es)`;
    const channels = getOrCreateOnlineChannels(db, tenantId);
    for (const ch of channels.filter((c) => c.isEnabled && c.apiCallbackUrl)) {
      dispatchOutboundZomatoCallback(ch, 'menu.bulk_availability_updated', {
        channel: ch.channel,
        available,
        disabledUntil,
        scope: scopeLabel,
        updatedCount,
      });
    }
    appendZomatoSyncLog(
      db,
      tenantId,
      'outbound_sync',
      'menu.bulk_availability_updated',
      'success',
      `${available ? 'Enabled' : 'Paused'} ${updatedCount} item(s) in "${scopeLabel}" across POS & online channels${
        disabledUntil ? ` until ${new Date(disabledUntil).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : ''
      }`,
      { available, scope: scopeLabel, updatedCount, disabledUntil },
      'zomato'
    );
    saveDatabase(db);
    broadcastZomatoEvent(tenantId, 'zomato:menu_synced', {
      reason: 'bulk_availability',
      available,
      updatedCount,
    });
  }

  return {
    updatedCount,
    updatedMenuItemIds,
    updatedMappingIds: Array.from(touchedMappingIds),
  };
}

function normalizeOrderRef(value: string): string {
  return value.trim().replace(/^#/, '').toLowerCase();
}

export function importAggregatorPayoutRows(
  db: DatabaseState,
  tenantId: string,
  rows: PayoutImportRowInput[]
): PayoutImportSummary {
  const now = new Date().toISOString();
  const tenantOrders = db.zomatoOrders.filter((o) => o.tenantId === tenantId);

  const results: PayoutImportItemResult[] = [];
  let matchedCount = 0;
  let discrepancyCount = 0;
  let statusMismatchCount = 0;
  let notFoundCount = 0;
  let totalSettledPaise = 0;
  const updatedOrders: ZomatoOrder[] = [];

  for (const row of rows) {
    const rawRef = String(row.orderRef || '').trim();
    const normRef = normalizeOrderRef(rawRef);
    const settled = Math.max(0, Math.trunc(Number(row.settledAmountPaise) || 0));
    totalSettledPaise += settled;

    if (!normRef) {
      notFoundCount += 1;
      results.push({
        orderRef: rawRef || '(blank)',
        orderId: null,
        displayOrderNumber: null,
        outcome: 'not_found',
        expectedNetPaise: null,
        settledAmountPaise: settled,
        variancePaise: null,
        note: 'Missing order reference in CSV row',
      });
      continue;
    }

    const matched = tenantOrders.find((o) => {
      if (row.channel && (o.channel ?? 'zomato') !== row.channel) {
        return false;
      }
      return (
        normalizeOrderRef(o.zomatoOrderId) === normRef ||
        normalizeOrderRef(o.displayOrderNumber) === normRef
      );
    });

    if (!matched) {
      notFoundCount += 1;
      results.push({
        orderRef: rawRef,
        orderId: null,
        displayOrderNumber: null,
        outcome: 'not_found',
        expectedNetPaise: null,
        settledAmountPaise: settled,
        variancePaise: null,
        note: 'Order not found in POS online order history',
      });
      continue;
    }

    const expectedNet =
      matched.netPayoutPaise ??
      Math.max(
        0,
        matched.grandTotalPaise - (matched.commissionPaise ?? 0) - (matched.commissionGstPaise ?? 0)
      );
    const variance = settled - expectedNet;
    const extStatus = String(row.externalStatus || '').trim().toLowerCase();
    const posCompleted =
      matched.status === 'accepted' ||
      matched.status === 'preparing' ||
      matched.status === 'ready_for_pickup' ||
      matched.status === 'picked_up' ||
      matched.status === 'delivered';
    const isStatusMismatch =
      posCompleted &&
      (extStatus.includes('cancel') || extStatus.includes('reject') || extStatus.includes('refund'));

    matched.settledAmountPaise = settled;
    matched.settlementReference =
      row.settlementReference?.trim() ||
      matched.settlementReference ||
      `CSV-${Date.now().toString().slice(-6)}`;
    matched.reconciledAt = now;
    matched.updatedAt = now;

    if (isStatusMismatch) {
      statusMismatchCount += 1;
      const note = `Status mismatch: Aggregator sheet reports "${row.externalStatus}" while POS shows ${matched.status.replace(/_/g, ' ')}`;
      matched.settlementStatus = 'discrepancy';
      matched.settlementNote = note;
      results.push({
        orderRef: rawRef,
        orderId: matched.id,
        displayOrderNumber: matched.displayOrderNumber,
        outcome: 'status_mismatch',
        expectedNetPaise: expectedNet,
        settledAmountPaise: settled,
        variancePaise: variance,
        note,
      });
    } else if (Math.abs(variance) <= 100) {
      matchedCount += 1;
      const note = 'Matched via payout CSV import';
      matched.settlementStatus = 'reconciled';
      matched.settlementNote = note;
      results.push({
        orderRef: rawRef,
        orderId: matched.id,
        displayOrderNumber: matched.displayOrderNumber,
        outcome: 'matched',
        expectedNetPaise: expectedNet,
        settledAmountPaise: settled,
        variancePaise: variance,
        note,
      });
    } else {
      discrepancyCount += 1;
      const note = `Payout variance ${variance >= 0 ? '+' : ''}${formatINR(variance)} vs expected ${formatINR(expectedNet)}`;
      matched.settlementStatus = 'discrepancy';
      matched.settlementNote = note;
      results.push({
        orderRef: rawRef,
        orderId: matched.id,
        displayOrderNumber: matched.displayOrderNumber,
        outcome: 'discrepancy',
        expectedNetPaise: expectedNet,
        settledAmountPaise: settled,
        variancePaise: variance,
        note,
      });
    }

    updatedOrders.push(matched);
  }

  appendZomatoSyncLog(
    db,
    tenantId,
    'inbound_webhook',
    'payout.csv_imported',
    'success',
    `Imported ${rows.length} payout row(s): ${matchedCount} matched, ${discrepancyCount} variance, ${statusMismatchCount} status mismatch, ${notFoundCount} unmatched`,
    {
      totalRows: rows.length,
      matchedCount,
      discrepancyCount,
      statusMismatchCount,
      notFoundCount,
    },
    'zomato'
  );

  saveDatabase(db);
  for (const ord of updatedOrders) {
    broadcastZomatoEvent(tenantId, 'zomato:order_updated', ord);
  }

  return {
    totalRows: rows.length,
    matchedCount,
    discrepancyCount,
    statusMismatchCount,
    notFoundCount,
    totalSettledPaise,
    results,
  };
}
