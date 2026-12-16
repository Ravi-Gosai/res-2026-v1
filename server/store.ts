import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AggregatorChannel,
  AuditLog,
  AuthUser,
  DiningArea,
  DiningTableMeta,
  Invoice,
  KitchenStation,
  KotOrder,
  MenuCategory,
  MenuItem,
  MenuItemRecipe,
  OnlineChannelConfig,
  PurchaseRecord,
  RawMaterial,
  RestaurantSettings,
  RestaurantTenant,
  StockMovement,
  SubscriptionPayment,
  SubscriptionPlan,
  Supplier,
  TableOrder,
  TaxRate,
  TenantSubscription,
  ZomatoIntegrationConfig,
  ZomatoMenuMapping,
  ZomatoOrder,
  ZomatoSyncLog,
} from '../shared/types.ts';

export interface StoredUser extends AuthUser {
  passwordHash: string;
}

export interface StoredZomatoConfig extends Omit<ZomatoIntegrationConfig, 'hasWebhookSecret' | 'maskedWebhookSecret'> {
  webhookSecret: string;
}

export interface StoredOnlineChannelConfig
  extends Omit<OnlineChannelConfig, 'hasWebhookSecret' | 'maskedWebhookSecret'> {
  webhookSecret: string;
}

export interface StoredPasswordReset {
  id: string;
  userId: string;
  tenantId: string;
  restaurantName: string;
  userName: string;
  email: string;
  role: AuthUser['role'];
  codeHash: string;
  resetCode: string;
  expiresAt: string;
  attemptsLeft: number;
  createdAt: string;
}

export interface DatabaseState {
  restaurants: RestaurantTenant[];
  subscriptionPlans: SubscriptionPlan[];
  subscriptions: TenantSubscription[];
  subscriptionPayments: SubscriptionPayment[];
  users: StoredUser[];
  passwordResets: StoredPasswordReset[];
  taxRates: TaxRate[];
  settings: RestaurantSettings[];
  categories: MenuCategory[];
  menuItems: MenuItem[];
  diningAreas: DiningArea[];
  diningTables: DiningTableMeta[];
  tableOrders: TableOrder[];
  invoices: Invoice[];
  auditLogs: AuditLog[];
  kitchenStations: KitchenStation[];
  kotOrders: KotOrder[];
  rawMaterials: RawMaterial[];
  recipes: MenuItemRecipe[];
  suppliers: Supplier[];
  purchases: PurchaseRecord[];
  stockMovements: StockMovement[];
  zomatoConfigs: StoredZomatoConfig[];
  onlineChannels: StoredOnlineChannelConfig[];
  zomatoOrders: ZomatoOrder[];
  zomatoMenuMappings: ZomatoMenuMapping[];
  zomatoSyncLogs: ZomatoSyncLog[];
}

export const PLATFORM_OWNER_TENANT_ID = 'platform_owner';
export const DEFAULT_TENANT_ID = 'tenant_spice_garden';
export const SECOND_TENANT_ID = 'tenant_bombay_bistro';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_FILE = path.resolve(DATA_DIR, 'restaurantos-db.json');

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function isoHoursAgo(hoursAgo: number): string {
  return new Date(Date.now() - hoursAgo * 3600 * 1000).toISOString();
}

export function addMonthsIso(baseIso: string, months: number): string {
  const d = new Date(baseIso);
  d.setMonth(d.getMonth() + months);
  return d.toISOString();
}

export function createDefaultKitchenStationsForTenant(
  tenantId: string,
  now: string
): KitchenStation[] {
  return [
    {
      id: `st_${tenantId}_main`,
      tenantId,
      name: 'Main Kitchen',
      description: 'Curries, dals, rice & South Indian hot line',
      isDefault: true,
      isActive: true,
      createdAt: now,
    },
    {
      id: `st_${tenantId}_tandoor`,
      tenantId,
      name: 'Tandoor & Grill',
      description: 'Kebabs, tikkas, grilled starters & burgers',
      isDefault: false,
      isActive: true,
      createdAt: now,
    },
    {
      id: `st_${tenantId}_bakery`,
      tenantId,
      name: 'Pizza & Bakery',
      description: 'Wood-fired pizzas, breads & desserts',
      isDefault: false,
      isActive: true,
      createdAt: now,
    },
    {
      id: `st_${tenantId}_bar`,
      tenantId,
      name: 'Beverage Bar',
      description: 'Coffees, mocktails, lassi & cold drinks',
      isDefault: false,
      isActive: true,
      createdAt: now,
    },
  ];
}

export function ensureTenantDiningLayout(
  db: DatabaseState,
  tenantId: string,
  targetTableCount?: number
): boolean {
  let dirty = false;
  if (!Array.isArray(db.diningAreas)) {
    db.diningAreas = [];
    dirty = true;
  }
  if (!Array.isArray(db.diningTables)) {
    db.diningTables = [];
    dirty = true;
  }

  const now = new Date().toISOString();
  let areas = db.diningAreas.filter((a) => a.tenantId === tenantId);
  if (areas.length === 0) {
    const defaultAreas: DiningArea[] = [
      {
        id: `area_${tenantId}_ac`,
        tenantId,
        name: 'AC Premium',
        prefix: 'AC',
        sortOrder: 0,
        createdAt: now,
      },
      {
        id: `area_${tenantId}_garden`,
        tenantId,
        name: 'Garden',
        prefix: 'G',
        sortOrder: 1,
        createdAt: now,
      },
      {
        id: `area_${tenantId}_bar`,
        tenantId,
        name: 'Bar',
        prefix: 'H',
        sortOrder: 2,
        createdAt: now,
      },
    ];
    db.diningAreas.push(...defaultAreas);
    areas = defaultAreas;
    dirty = true;
  }

  const settings = db.settings.find((s) => s.tenantId === tenantId);
  const count =
    typeof targetTableCount === 'number'
      ? Math.max(0, Math.min(50, Math.trunc(targetTableCount)))
      : typeof settings?.tableCount === 'number'
        ? Math.max(0, Math.min(50, Math.trunc(settings.tableCount)))
        : 10;

  let tables = db.diningTables.filter((t) => t.tenantId === tenantId);
  if (tables.length === 0 && count > 0) {
    const sortedAreas = [...areas].sort((a, b) => a.sortOrder - b.sortOrder);
    const areaCount = sortedAreas.length;
    const basePerArea = Math.floor(count / areaCount);
    let remainder = count % areaCount;

    let tableNum = 1;
    for (const area of sortedAreas) {
      const nForArea = basePerArea + (remainder > 0 ? 1 : 0);
      if (remainder > 0) remainder -= 1;
      for (let i = 1; i <= nForArea; i++) {
        const meta: DiningTableMeta = {
          id: `tblmeta_${tenantId}_${tableNum}`,
          tenantId,
          tableNumber: tableNum,
          code: `${area.prefix} ${i}`,
          areaId: area.id,
          seats: 4,
          sortOrder: i - 1,
        };
        db.diningTables.push(meta);
        tables.push(meta);
        tableNum += 1;
      }
    }
    dirty = true;
  }

  return dirty;
}

export function createDefaultZomatoConfigForTenant(
  tenantId: string,
  outletName: string,
  now: string,
  enableByDefault = false
): StoredZomatoConfig {
  const shortCode = tenantId.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase() || '0001';
  return {
    id: `zom_cfg_${tenantId}`,
    tenantId,
    isEnabled: enableByDefault,
    outletOnline: enableByDefault,
    zomatoRestaurantId: `ZOM-${shortCode}-8841`,
    zomatoOutletName: outletName,
    apiCallbackUrl: '',
    webhookSecret: `zom_wh_${crypto.randomBytes(16).toString('hex')}`,
    autoAcceptOrders: false,
    defaultPrepTimeMinutes: 20,
    autoCreateKot: true,
    autoCreateInvoice: true,
    lastSyncAt: enableByDefault ? now : null,
    updatedAt: now,
  };
}

export function createDefaultOnlineChannelsForTenant(
  tenantId: string,
  outletName: string,
  now: string,
  enableByDefault = false,
  existingZomato?: StoredZomatoConfig
): StoredOnlineChannelConfig[] {
  const shortCode = tenantId.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase() || '0001';
  const defs: Array<{
    channel: AggregatorChannel;
    label: string;
    prefix: string;
    suffix: string;
    commissionBps: number;
    packagingChargePaise: number;
    openTime: string;
    closeTime: string;
  }> = [
    {
      channel: 'zomato',
      label: 'Zomato',
      prefix: 'ZOM',
      suffix: '8841',
      commissionBps: 2200,
      packagingChargePaise: 2000,
      openTime: '09:00',
      closeTime: '23:30',
    },
    {
      channel: 'swiggy',
      label: 'Swiggy',
      prefix: 'SWG',
      suffix: '4412',
      commissionBps: 2300,
      packagingChargePaise: 2000,
      openTime: '09:00',
      closeTime: '23:30',
    },
    {
      channel: 'ondc',
      label: 'ONDC / Magicpin',
      prefix: 'ONDC',
      suffix: '7109',
      commissionBps: 500,
      packagingChargePaise: 1500,
      openTime: '09:00',
      closeTime: '23:00',
    },
    {
      channel: 'direct',
      label: 'Direct Website / QR',
      prefix: 'WEB',
      suffix: '1001',
      commissionBps: 0,
      packagingChargePaise: 1000,
      openTime: '09:00',
      closeTime: '23:30',
    },
  ];

  return defs.map((d) => {
    const isZomato = d.channel === 'zomato';
    return {
      id: `och_${tenantId}_${d.channel}`,
      tenantId,
      channel: d.channel,
      label: d.label,
      isEnabled: isZomato && existingZomato ? existingZomato.isEnabled : enableByDefault,
      outletOnline: isZomato && existingZomato ? existingZomato.outletOnline : enableByDefault,
      externalStoreId:
        isZomato && existingZomato ? existingZomato.zomatoRestaurantId : `${d.prefix}-${shortCode}-${d.suffix}`,
      outletName: isZomato && existingZomato ? existingZomato.zomatoOutletName : outletName,
      openTime: d.openTime,
      closeTime: d.closeTime,
      enforceSchedule: false,
      defaultPrepTimeMinutes:
        isZomato && existingZomato ? existingZomato.defaultPrepTimeMinutes : 20,
      commissionBps: d.commissionBps,
      packagingChargePaise: d.packagingChargePaise,
      priceMarkupPercent: 0,
      autoAcceptOrders: isZomato && existingZomato ? existingZomato.autoAcceptOrders : false,
      autoCreateKot: isZomato && existingZomato ? existingZomato.autoCreateKot : true,
      autoCreateInvoice: isZomato && existingZomato ? existingZomato.autoCreateInvoice : true,
      autoStockOutSync: true,
      apiCallbackUrl: isZomato && existingZomato ? existingZomato.apiCallbackUrl : '',
      webhookSecret:
        isZomato && existingZomato
          ? existingZomato.webhookSecret
          : `${d.channel.slice(0, 3)}_wh_${crypto.randomBytes(16).toString('hex')}`,
      lastSyncAt: enableByDefault ? now : null,
      updatedAt: now,
    };
  });
}

function seedSpiceGardenZomato(
  menuItems: MenuItem[],
  categories: MenuCategory[],
  now: string
): {
  zomatoConfigs: StoredZomatoConfig[];
  onlineChannels: StoredOnlineChannelConfig[];
  zomatoMenuMappings: ZomatoMenuMapping[];
  zomatoOrders: ZomatoOrder[];
  zomatoSyncLogs: ZomatoSyncLog[];
} {
  const spiceCfg = createDefaultZomatoConfigForTenant(
    DEFAULT_TENANT_ID,
    'Spice Garden Kitchen',
    now,
    true
  );
  const bistroCfg = createDefaultZomatoConfigForTenant(
    SECOND_TENANT_ID,
    'Bombay Bistro & Cafe',
    now,
    false
  );
  const onlineChannels = [
    ...createDefaultOnlineChannelsForTenant(DEFAULT_TENANT_ID, 'Spice Garden Kitchen', now, true, spiceCfg),
    ...createDefaultOnlineChannelsForTenant(SECOND_TENANT_ID, 'Bombay Bistro & Cafe', now, false, bistroCfg),
  ];

  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const spiceItems = menuItems.filter((m) => m.tenantId === DEFAULT_TENANT_ID);

  const zomatoMenuMappings: ZomatoMenuMapping[] = spiceItems.map((item, idx) => ({
    id: `zmap_${item.id}`,
    tenantId: DEFAULT_TENANT_ID,
    menuItemId: item.id,
    menuItemNameSnapshot: item.name,
    zomatoItemId: `ZOM-MENU-${101 + idx}`,
    zomatoItemName: item.name,
    zomatoCategoryName: catMap.get(item.categoryId) ?? 'Menu',
    zomatoPricePaise: item.pricePaise,
    channels: ['zomato', 'swiggy', 'ondc', 'direct'],
    channelPrices: {
      zomato: item.pricePaise,
      swiggy: item.pricePaise,
      ondc: item.pricePaise,
      direct: item.pricePaise,
    },
    outOfStockReason: item.isAvailable && item.isActive ? null : 'manual',
    syncEnabled: true,
    zomatoAvailable: item.isAvailable && item.isActive,
    syncStatus: item.isAvailable && item.isActive ? 'synced' : 'disabled_manual',
    disabledUntil: item.disabledUntil ?? null,
    lastSyncedAt: now,
    updatedAt: now,
  }));

  const zomatoOrders: ZomatoOrder[] = [
    {
      id: 'zom_ord_seed_1',
      tenantId: DEFAULT_TENANT_ID,
      channel: 'zomato',
      zomatoOrderId: 'ZOM-IND-8849201',
      displayOrderNumber: '#849201',
      status: 'placed',
      customerName: 'Aarav Mehta',
      customerMobile: '9820194421',
      deliveryAddress: 'Flat 402, Skylark Residency, Indiranagar 100ft Rd, Bengaluru',
      riderName: 'Vikram Singh (Zomato)',
      riderPhone: '9811402290',
      prepTimeMinutes: 20,
      rejectionReason: null,
      kotId: null,
      kotNumber: null,
      invoiceId: null,
      invoiceNumber: null,
      subtotalPaise: 54000,
      packagingChargePaise: 2000,
      discountPaise: 0,
      gstPaise: 2800,
      grandTotalPaise: 58800,
      commissionRateBps: 2200,
      commissionPaise: 12320,
      commissionGstPaise: 2218,
      netPayoutPaise: 44262,
      settlementStatus: 'pending',
      settledAmountPaise: null,
      settlementReference: null,
      reconciledAt: null,
      paymentType: 'prepaid',
      specialInstructions: 'Make paneer tikka medium spicy and pack mint chutney separately.',
      items: [
        {
          id: 'zomi_seed_1',
          zomatoItemId: 'ZOM-MENU-101',
          zomatoItemName: 'Paneer Tikka',
          menuItemId: 'item_paneer_tikka',
          menuItemName: 'Paneer Tikka',
          foodType: 'veg',
          quantity: 2,
          unitPricePaise: 22000,
          lineTotalPaise: 44000,
          specialInstructions: 'Medium spicy',
        },
        {
          id: 'zomi_seed_2',
          zomatoItemId: 'ZOM-MENU-114',
          zomatoItemName: 'Cold Coffee',
          menuItemId: 'item_cold_coffee',
          menuItemName: 'Cold Coffee',
          foodType: 'veg',
          quantity: 1,
          unitPricePaise: 10000,
          lineTotalPaise: 10000,
        },
      ],
      placedAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
      acceptedAt: null,
      preparingAt: null,
      readyAt: null,
      pickedUpAt: null,
      updatedAt: now,
    },
    {
      id: 'zom_ord_seed_2',
      tenantId: DEFAULT_TENANT_ID,
      channel: 'zomato',
      zomatoOrderId: 'ZOM-IND-8849174',
      displayOrderNumber: '#849174',
      status: 'preparing',
      customerName: 'Neha Sharma',
      customerMobile: '9900451234',
      deliveryAddress: '18, 2nd Cross, HAL 2nd Stage, Indiranagar, Bengaluru',
      riderName: 'Manoj Kumar (Zomato)',
      riderPhone: '9740118832',
      prepTimeMinutes: 20,
      rejectionReason: null,
      kotId: null,
      kotNumber: null,
      invoiceId: null,
      invoiceNumber: null,
      subtotalPaise: 49000,
      packagingChargePaise: 2000,
      discountPaise: 0,
      gstPaise: 2550,
      grandTotalPaise: 53550,
      commissionRateBps: 2200,
      commissionPaise: 11220,
      commissionGstPaise: 2020,
      netPayoutPaise: 40310,
      settlementStatus: 'pending',
      settledAmountPaise: null,
      settlementReference: null,
      reconciledAt: null,
      paymentType: 'prepaid',
      specialInstructions: 'Extra butter on naan/curry if possible.',
      items: [
        {
          id: 'zomi_seed_3',
          zomatoItemId: 'ZOM-MENU-106',
          zomatoItemName: 'Butter Chicken',
          menuItemId: 'item_butter_chicken',
          menuItemName: 'Butter Chicken',
          foodType: 'non_veg',
          quantity: 1,
          unitPricePaise: 34000,
          lineTotalPaise: 34000,
        },
        {
          id: 'zomi_seed_4',
          zomatoItemId: 'ZOM-MENU-105',
          zomatoItemName: 'Masala Dosa',
          menuItemId: 'item_masala_dosa',
          menuItemName: 'Masala Dosa',
          foodType: 'veg',
          quantity: 1,
          unitPricePaise: 15000,
          lineTotalPaise: 15000,
        },
      ],
      placedAt: new Date(Date.now() - 12 * 60 * 1000).toISOString(),
      acceptedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString(),
      preparingAt: new Date(Date.now() - 9 * 60 * 1000).toISOString(),
      readyAt: null,
      pickedUpAt: null,
      updatedAt: now,
    },
    {
      id: 'swg_ord_seed_3',
      tenantId: DEFAULT_TENANT_ID,
      channel: 'swiggy',
      zomatoOrderId: 'SWG-IND-441088',
      displayOrderNumber: '#441088',
      status: 'placed',
      customerName: 'Siddharth Nair',
      customerMobile: '9880112244',
      deliveryAddress: '301, Pearl Gardens, 12th Main Indiranagar, Bengaluru',
      riderName: 'Ramesh Rao (Swiggy)',
      riderPhone: '9845123001',
      prepTimeMinutes: 20,
      rejectionReason: null,
      kotId: null,
      kotNumber: null,
      invoiceId: null,
      invoiceNumber: null,
      subtotalPaise: 46000,
      packagingChargePaise: 2000,
      discountPaise: 0,
      gstPaise: 2400,
      grandTotalPaise: 50400,
      commissionRateBps: 2300,
      commissionPaise: 11040,
      commissionGstPaise: 1987,
      netPayoutPaise: 37373,
      settlementStatus: 'pending',
      settledAmountPaise: null,
      settlementReference: null,
      reconciledAt: null,
      paymentType: 'prepaid',
      specialInstructions: 'Ring doorbell twice, leave with security if unavailable.',
      items: [
        {
          id: 'zomi_seed_5',
          zomatoItemId: 'ZOM-MENU-102',
          zomatoItemName: 'Tandoori Chicken Tikka',
          menuItemId: 'item_tandoori_tikka',
          menuItemName: 'Tandoori Chicken Tikka',
          foodType: 'non_veg',
          quantity: 1,
          unitPricePaise: 29000,
          lineTotalPaise: 29000,
        },
        {
          id: 'zomi_seed_6',
          zomatoItemId: 'ZOM-MENU-103',
          zomatoItemName: 'Crispy Chilli Corn',
          menuItemId: 'item_crispy_corn',
          menuItemName: 'Crispy Chilli Corn',
          foodType: 'veg',
          quantity: 1,
          unitPricePaise: 17000,
          lineTotalPaise: 17000,
        },
      ],
      placedAt: new Date(Date.now() - 4 * 60 * 1000).toISOString(),
      acceptedAt: null,
      preparingAt: null,
      readyAt: null,
      pickedUpAt: null,
      updatedAt: now,
    },
    {
      id: 'ondc_ord_seed_4',
      tenantId: DEFAULT_TENANT_ID,
      channel: 'ondc',
      zomatoOrderId: 'ONDC-IND-710294',
      displayOrderNumber: '#710294',
      status: 'delivered',
      customerName: 'Priya Menon',
      customerMobile: '9741223344',
      deliveryAddress: '92, Defence Colony, Indiranagar, Bengaluru',
      riderName: 'Arjun Das (Shadowfax)',
      riderPhone: '9886701122',
      prepTimeMinutes: 20,
      rejectionReason: null,
      kotId: null,
      kotNumber: null,
      invoiceId: null,
      invoiceNumber: null,
      subtotalPaise: 22000,
      packagingChargePaise: 1500,
      discountPaise: 0,
      gstPaise: 1175,
      grandTotalPaise: 24675,
      commissionRateBps: 500,
      commissionPaise: 1175,
      commissionGstPaise: 212,
      netPayoutPaise: 23288,
      settlementStatus: 'reconciled',
      settledAmountPaise: 23288,
      settlementReference: 'UTR-ONDC-90841',
      reconciledAt: isoHoursAgo(1),
      paymentType: 'prepaid',
      specialInstructions: '',
      items: [
        {
          id: 'zomi_seed_7',
          zomatoItemId: 'ZOM-MENU-101',
          zomatoItemName: 'Paneer Tikka',
          menuItemId: 'item_paneer_tikka',
          menuItemName: 'Paneer Tikka',
          foodType: 'veg',
          quantity: 1,
          unitPricePaise: 22000,
          lineTotalPaise: 22000,
        },
      ],
      placedAt: isoHoursAgo(3),
      acceptedAt: isoHoursAgo(3),
      preparingAt: isoHoursAgo(3),
      readyAt: isoHoursAgo(2),
      pickedUpAt: isoHoursAgo(2),
      updatedAt: isoHoursAgo(1),
    },
  ];

  const zomatoSyncLogs: ZomatoSyncLog[] = [
    {
      id: 'zlog_seed_1',
      tenantId: DEFAULT_TENANT_ID,
      channel: 'zomato',
      direction: 'outbound_sync',
      eventType: 'menu.catalog_mapped',
      status: 'success',
      summary: `Synced ${zomatoMenuMappings.length} RestaurantOS menu items across Zomato, Swiggy, ONDC & Direct Web`,
      payloadPreview: JSON.stringify({
        zomatoRestaurantId: spiceCfg.zomatoRestaurantId,
        mappedItems: zomatoMenuMappings.length,
        channels: ['zomato', 'swiggy', 'ondc', 'direct'],
      }),
      createdAt: isoHoursAgo(2),
    },
    {
      id: 'zlog_seed_2',
      tenantId: DEFAULT_TENANT_ID,
      channel: 'zomato',
      direction: 'inbound_webhook',
      eventType: 'order.placed',
      status: 'success',
      summary: 'Received Zomato order #849201 from Aarav Mehta (₹588.00 · Prepaid)',
      payloadPreview: JSON.stringify({
        zomatoOrderId: 'ZOM-IND-8849201',
        total: 58800,
        itemsCount: 2,
      }),
      createdAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
    },
    {
      id: 'zlog_seed_3',
      tenantId: DEFAULT_TENANT_ID,
      channel: 'swiggy',
      direction: 'inbound_webhook',
      eventType: 'order.placed',
      status: 'success',
      summary: 'Received Swiggy order #441088 from Siddharth Nair (₹504.00 · Prepaid)',
      payloadPreview: JSON.stringify({
        zomatoOrderId: 'SWG-IND-441088',
        total: 50400,
        itemsCount: 2,
      }),
      createdAt: new Date(Date.now() - 4 * 60 * 1000).toISOString(),
    },
  ];

  return {
    zomatoConfigs: [spiceCfg, bistroCfg],
    onlineChannels,
    zomatoMenuMappings,
    zomatoOrders,
    zomatoSyncLogs,
  };
}

function seedSpiceGardenOperations(now: string): {
  kitchenStations: KitchenStation[];
  kotOrders: KotOrder[];
  rawMaterials: RawMaterial[];
  recipes: MenuItemRecipe[];
  suppliers: Supplier[];
  purchases: PurchaseRecord[];
  stockMovements: StockMovement[];
} {
  const kitchenStations = createDefaultKitchenStationsForTenant(DEFAULT_TENANT_ID, now);
  const bistroStations = createDefaultKitchenStationsForTenant(SECOND_TENANT_ID, now);
  const allStations = [...kitchenStations, ...bistroStations];

  const kotOrders: KotOrder[] = [
    {
      id: 'kot_seed_1',
      tenantId: DEFAULT_TENANT_ID,
      kotNumber: 'KOT-101',
      orderType: 'dine_in',
      tableNumber: 2,
      tableLabel: 'Table 2',
      customerName: 'Ananya Verma',
      invoiceId: null,
      invoiceNumber: null,
      status: 'preparing',
      notes: 'Less spicy on Paneer Tikka',
      createdByName: 'Floor Counter 1',
      createdAt: isoHoursAgo(0.35),
      updatedAt: isoHoursAgo(0.25),
      items: [
        {
          id: 'koti_1',
          menuItemId: 'item_paneer_tikka',
          itemName: 'Paneer Tikka',
          foodType: 'veg',
          quantity: 2,
          stationId: `st_${DEFAULT_TENANT_ID}_tandoor`,
          stationName: 'Tandoor & Grill',
        },
        {
          id: 'koti_2',
          menuItemId: 'item_butter_chicken',
          itemName: 'Butter Chicken',
          foodType: 'non_veg',
          quantity: 1,
          stationId: `st_${DEFAULT_TENANT_ID}_main`,
          stationName: 'Main Kitchen',
        },
        {
          id: 'koti_3',
          menuItemId: 'item_cold_coffee',
          itemName: 'Cold Coffee',
          foodType: 'veg',
          quantity: 2,
          stationId: `st_${DEFAULT_TENANT_ID}_bar`,
          stationName: 'Beverage Bar',
        },
      ],
    },
    {
      id: 'kot_seed_2',
      tenantId: DEFAULT_TENANT_ID,
      kotNumber: 'KOT-102',
      orderType: 'takeaway',
      tableNumber: null,
      tableLabel: null,
      customerName: 'Rohan Mehta',
      invoiceId: null,
      invoiceNumber: null,
      status: 'pending',
      notes: 'Pack chutney separately',
      createdByName: 'Vikram Rao',
      createdAt: isoHoursAgo(0.12),
      updatedAt: isoHoursAgo(0.12),
      items: [
        {
          id: 'koti_4',
          menuItemId: 'item_margherita_pizza',
          itemName: 'Margherita Pizza',
          foodType: 'veg',
          quantity: 1,
          stationId: `st_${DEFAULT_TENANT_ID}_bakery`,
          stationName: 'Pizza & Bakery',
        },
        {
          id: 'koti_5',
          menuItemId: 'item_classic_burger',
          itemName: 'Classic Smash Burger',
          foodType: 'non_veg',
          quantity: 1,
          stationId: `st_${DEFAULT_TENANT_ID}_tandoor`,
          stationName: 'Tandoor & Grill',
        },
      ],
    },
    {
      id: 'kot_seed_3',
      tenantId: DEFAULT_TENANT_ID,
      kotNumber: 'KOT-103',
      orderType: 'delivery',
      tableNumber: null,
      tableLabel: null,
      customerName: 'Siddharth Joshi',
      invoiceId: null,
      invoiceNumber: null,
      status: 'ready',
      notes: 'Include cutlery & tissues',
      createdByName: 'Vikram Rao',
      createdAt: isoHoursAgo(0.5),
      updatedAt: isoHoursAgo(0.08),
      items: [
        {
          id: 'koti_6',
          menuItemId: 'item_veg_biryani',
          itemName: 'Hyderabadi Veg Dum Biryani',
          foodType: 'veg',
          quantity: 2,
          stationId: `st_${DEFAULT_TENANT_ID}_main`,
          stationName: 'Main Kitchen',
        },
      ],
    },
  ];

  const rawMaterials: RawMaterial[] = [
    {
      id: 'rm_paneer',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Fresh Malai Paneer',
      sku: 'RM-DAIRY-01',
      category: 'Dairy',
      unit: 'kg',
      currentStock: 14.5,
      reorderLevel: 5,
      avgUnitCostPaise: 38000,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rm_chicken',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Boneless Chicken Tikka Cut',
      sku: 'RM-POULTRY-01',
      category: 'Meat & Poultry',
      unit: 'kg',
      currentStock: 11.2,
      reorderLevel: 4,
      avgUnitCostPaise: 32000,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rm_mozzarella',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Buffalo Mozzarella Shredded',
      sku: 'RM-DAIRY-02',
      category: 'Dairy',
      unit: 'kg',
      currentStock: 2.4,
      reorderLevel: 3,
      avgUnitCostPaise: 54000,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rm_pizza_dough',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Artisan Pizza Dough Balls (250g)',
      sku: 'RM-BAKERY-01',
      category: 'Bakery Base',
      unit: 'pcs',
      currentStock: 36,
      reorderLevel: 15,
      avgUnitCostPaise: 3500,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rm_burger_buns',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Brioche Burger Buns',
      sku: 'RM-BAKERY-02',
      category: 'Bakery Base',
      unit: 'pcs',
      currentStock: 42,
      reorderLevel: 12,
      avgUnitCostPaise: 1800,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rm_basmati',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Aged Royal Basmati Rice',
      sku: 'RM-GRAIN-01',
      category: 'Grains & Pulses',
      unit: 'kg',
      currentStock: 28.0,
      reorderLevel: 8,
      avgUnitCostPaise: 14500,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rm_tomato_gravy',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Vine Tomatoes & Makhani Puree',
      sku: 'RM-PRODUCE-01',
      category: 'Produce & Sauces',
      unit: 'kg',
      currentStock: 18.0,
      reorderLevel: 6,
      avgUnitCostPaise: 8500,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rm_cream_butter',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Cooking Cream & White Butter',
      sku: 'RM-DAIRY-03',
      category: 'Dairy',
      unit: 'L',
      currentStock: 3.2,
      reorderLevel: 4,
      avgUnitCostPaise: 29000,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rm_coffee_beans',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Chikmagalur Arabica Espresso Roast',
      sku: 'RM-BEV-01',
      category: 'Beverages',
      unit: 'kg',
      currentStock: 4.5,
      reorderLevel: 2,
      avgUnitCostPaise: 96000,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rm_milk',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Full Cream Dairy Milk',
      sku: 'RM-BEV-02',
      category: 'Beverages',
      unit: 'L',
      currentStock: 22.0,
      reorderLevel: 8,
      avgUnitCostPaise: 6600,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const recipes: MenuItemRecipe[] = [
    {
      id: 'rec_paneer_tikka',
      tenantId: DEFAULT_TENANT_ID,
      menuItemId: 'item_paneer_tikka',
      ingredients: [
        { rawMaterialId: 'rm_paneer', quantityPerUnit: 0.2 },
        { rawMaterialId: 'rm_cream_butter', quantityPerUnit: 0.05 },
      ],
      updatedAt: now,
    },
    {
      id: 'rec_butter_chicken',
      tenantId: DEFAULT_TENANT_ID,
      menuItemId: 'item_butter_chicken',
      ingredients: [
        { rawMaterialId: 'rm_chicken', quantityPerUnit: 0.25 },
        { rawMaterialId: 'rm_tomato_gravy', quantityPerUnit: 0.2 },
        { rawMaterialId: 'rm_cream_butter', quantityPerUnit: 0.08 },
      ],
      updatedAt: now,
    },
    {
      id: 'rec_margherita_pizza',
      tenantId: DEFAULT_TENANT_ID,
      menuItemId: 'item_margherita_pizza',
      ingredients: [
        { rawMaterialId: 'rm_pizza_dough', quantityPerUnit: 1 },
        { rawMaterialId: 'rm_mozzarella', quantityPerUnit: 0.14 },
        { rawMaterialId: 'rm_tomato_gravy', quantityPerUnit: 0.1 },
      ],
      updatedAt: now,
    },
    {
      id: 'rec_classic_burger',
      tenantId: DEFAULT_TENANT_ID,
      menuItemId: 'item_classic_burger',
      ingredients: [
        { rawMaterialId: 'rm_burger_buns', quantityPerUnit: 1 },
        { rawMaterialId: 'rm_chicken', quantityPerUnit: 0.16 },
        { rawMaterialId: 'rm_mozzarella', quantityPerUnit: 0.04 },
      ],
      updatedAt: now,
    },
    {
      id: 'rec_masala_dosa',
      tenantId: DEFAULT_TENANT_ID,
      menuItemId: 'item_masala_dosa',
      ingredients: [
        { rawMaterialId: 'rm_basmati', quantityPerUnit: 0.12 },
        { rawMaterialId: 'rm_cream_butter', quantityPerUnit: 0.03 },
      ],
      updatedAt: now,
    },
    {
      id: 'rec_cold_coffee',
      tenantId: DEFAULT_TENANT_ID,
      menuItemId: 'item_cold_coffee',
      ingredients: [
        { rawMaterialId: 'rm_coffee_beans', quantityPerUnit: 0.02 },
        { rawMaterialId: 'rm_milk', quantityPerUnit: 0.22 },
      ],
      updatedAt: now,
    },
    {
      id: 'rec_veg_biryani',
      tenantId: DEFAULT_TENANT_ID,
      menuItemId: 'item_veg_biryani',
      ingredients: [
        { rawMaterialId: 'rm_basmati', quantityPerUnit: 0.22 },
        { rawMaterialId: 'rm_cream_butter', quantityPerUnit: 0.04 },
      ],
      updatedAt: now,
    },
    {
      id: 'rec_dal_makhani',
      tenantId: DEFAULT_TENANT_ID,
      menuItemId: 'item_dal_makhani',
      ingredients: [
        { rawMaterialId: 'rm_tomato_gravy', quantityPerUnit: 0.15 },
        { rawMaterialId: 'rm_cream_butter', quantityPerUnit: 0.08 },
      ],
      updatedAt: now,
    },
  ];

  const suppliers: Supplier[] = [
    {
      id: 'sup_nandini_dairy',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Nandini Fresh Dairy & Cheese Distributors',
      contactName: 'Suresh Gowda',
      phone: '+91 98451 11890',
      gstin: '29AABCN1234M1Z5',
      address: 'KR Market Cold Chain Hub, Bengaluru',
      isActive: true,
      createdAt: now,
    },
    {
      id: 'sup_metro_agro',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Metro HoReCa Agro & Poultry Supply',
      contactName: 'Farhan Khan',
      phone: '+91 99002 64710',
      gstin: '29AABCM5678P1Z2',
      address: 'Yeshwanthpur APMC Yard, Bengaluru',
      isActive: true,
      createdAt: now,
    },
  ];

  const purchases: PurchaseRecord[] = [
    {
      id: 'pur_seed_1',
      tenantId: DEFAULT_TENANT_ID,
      purchaseNumber: 'PO-2026-001',
      supplierId: 'sup_nandini_dairy',
      supplierNameSnapshot: 'Nandini Fresh Dairy & Cheese Distributors',
      supplierInvoiceRef: 'NDC/26/409',
      purchaseDate: isoHoursAgo(18).slice(0, 10),
      totalAmountPaise: 853200,
      notes: 'Weekly cold chain dairy restock',
      createdByName: 'Vikram Rao',
      createdAt: isoHoursAgo(18),
      items: [
        {
          rawMaterialId: 'rm_paneer',
          materialNameSnapshot: 'Fresh Malai Paneer',
          unitSnapshot: 'kg',
          quantity: 15,
          unitCostPaise: 38000,
          lineTotalPaise: 570000,
        },
        {
          rawMaterialId: 'rm_mozzarella',
          materialNameSnapshot: 'Buffalo Mozzarella Shredded',
          unitSnapshot: 'kg',
          quantity: 2.5,
          unitCostPaise: 54000,
          lineTotalPaise: 135000,
        },
        {
          rawMaterialId: 'rm_milk',
          materialNameSnapshot: 'Full Cream Dairy Milk',
          unitSnapshot: 'L',
          quantity: 22.5,
          unitCostPaise: 6600,
          lineTotalPaise: 148500,
        },
      ],
    },
    {
      id: 'pur_seed_2',
      tenantId: DEFAULT_TENANT_ID,
      purchaseNumber: 'PO-2026-002',
      supplierId: 'sup_metro_agro',
      supplierNameSnapshot: 'Metro HoReCa Agro & Poultry Supply',
      supplierInvoiceRef: 'MHA/26/882',
      purchaseDate: isoHoursAgo(10).slice(0, 10),
      totalAmountPaise: 966000,
      notes: 'Fresh poultry, rice, and gravy produce',
      createdByName: 'Vikram Rao',
      createdAt: isoHoursAgo(10),
      items: [
        {
          rawMaterialId: 'rm_chicken',
          materialNameSnapshot: 'Boneless Chicken Tikka Cut',
          unitSnapshot: 'kg',
          quantity: 12,
          unitCostPaise: 32000,
          lineTotalPaise: 384000,
        },
        {
          rawMaterialId: 'rm_basmati',
          materialNameSnapshot: 'Aged Royal Basmati Rice',
          unitSnapshot: 'kg',
          quantity: 28,
          unitCostPaise: 14500,
          lineTotalPaise: 406000,
        },
        {
          rawMaterialId: 'rm_tomato_gravy',
          materialNameSnapshot: 'Vine Tomatoes & Makhani Puree',
          unitSnapshot: 'kg',
          quantity: 20,
          unitCostPaise: 8800,
          lineTotalPaise: 176000,
        },
      ],
    },
  ];

  const stockMovements: StockMovement[] = [
    {
      id: 'sm_seed_1',
      tenantId: DEFAULT_TENANT_ID,
      rawMaterialId: 'rm_paneer',
      materialNameSnapshot: 'Fresh Malai Paneer',
      unitSnapshot: 'kg',
      movementType: 'purchase',
      quantityDelta: 15,
      balanceAfter: 15,
      unitCostPaise: 38000,
      totalCostPaise: 570000,
      referenceType: 'purchase',
      referenceId: 'pur_seed_1',
      referenceLabel: 'PO-2026-001',
      notes: 'Stock-in from Nandini Fresh Dairy',
      createdByName: 'Vikram Rao',
      createdAt: isoHoursAgo(18),
    },
    {
      id: 'sm_seed_2',
      tenantId: DEFAULT_TENANT_ID,
      rawMaterialId: 'rm_paneer',
      materialNameSnapshot: 'Fresh Malai Paneer',
      unitSnapshot: 'kg',
      movementType: 'auto_deduction',
      quantityDelta: -0.4,
      balanceAfter: 14.6,
      unitCostPaise: 38000,
      totalCostPaise: 15200,
      referenceType: 'invoice',
      referenceId: 'inv_seed_0005',
      referenceLabel: `SGK-${new Date().getFullYear()}-0005`,
      notes: 'Auto recipe deduction (2 x Paneer Tikka)',
      createdByName: 'Floor Counter 1',
      createdAt: isoHoursAgo(1),
    },
    {
      id: 'sm_seed_3',
      tenantId: DEFAULT_TENANT_ID,
      rawMaterialId: 'rm_chicken',
      materialNameSnapshot: 'Boneless Chicken Tikka Cut',
      unitSnapshot: 'kg',
      movementType: 'auto_deduction',
      quantityDelta: -0.32,
      balanceAfter: 11.2,
      unitCostPaise: 32000,
      totalCostPaise: 10240,
      referenceType: 'invoice',
      referenceId: 'inv_seed_0004',
      referenceLabel: `SGK-${new Date().getFullYear()}-0004`,
      notes: 'Auto recipe deduction (2 x Classic Smash Burger)',
      createdByName: 'Floor Counter 1',
      createdAt: isoHoursAgo(2),
    },
  ];

  return {
    kitchenStations: allStations,
    kotOrders,
    rawMaterials,
    recipes,
    suppliers,
    purchases,
    stockMovements,
  };
}

export function createDefaultTaxRatesForTenant(tenantId: string, now: string): TaxRate[] {
  return [
    {
      id: `tax_${tenantId}_0`,
      tenantId,
      name: 'Exempt (0% GST)',
      rateBps: 0,
      cgstBps: 0,
      sgstBps: 0,
      isDefault: false,
      isActive: true,
      createdAt: now,
    },
    {
      id: `tax_${tenantId}_5`,
      tenantId,
      name: 'Restaurant GST 5% (2.5% CGST + 2.5% SGST)',
      rateBps: 500,
      cgstBps: 250,
      sgstBps: 250,
      isDefault: true,
      isActive: true,
      createdAt: now,
    },
    {
      id: `tax_${tenantId}_12`,
      tenantId,
      name: 'Standard GST 12% (6% CGST + 6% SGST)',
      rateBps: 1200,
      cgstBps: 600,
      sgstBps: 600,
      isDefault: false,
      isActive: true,
      createdAt: now,
    },
    {
      id: `tax_${tenantId}_18`,
      tenantId,
      name: 'Premium GST 18% (9% CGST + 9% SGST)',
      rateBps: 1800,
      cgstBps: 900,
      sgstBps: 900,
      isDefault: false,
      isActive: true,
      createdAt: now,
    },
  ];
}

function createInitialPlans(now: string): SubscriptionPlan[] {
  return [
    {
      id: 'plan_starter_monthly',
      name: 'Starter Monthly',
      description: 'Ideal for cafes and single-counter kiosks (up to 40 menu items, 2 operators)',
      monthlyPricePaise: 99900,
      maxMenuItems: 40,
      maxOperators: 2,
      isActive: true,
      createdAt: now,
    },
    {
      id: 'plan_growth_monthly',
      name: 'Growth Monthly',
      description: 'Full-service restaurant billing (up to 150 menu items, 6 operators)',
      monthlyPricePaise: 199900,
      maxMenuItems: 150,
      maxOperators: 6,
      isActive: true,
      createdAt: now,
    },
    {
      id: 'plan_pro_unlimited',
      name: 'Pro Unlimited Monthly',
      description: 'High-volume outlets with unlimited menu items and billing operators',
      monthlyPricePaise: 349900,
      maxMenuItems: null,
      maxOperators: null,
      isActive: true,
      createdAt: now,
    },
  ];
}

function createInitialRestaurants(now: string): RestaurantTenant[] {
  return [
    {
      id: DEFAULT_TENANT_ID,
      name: 'Spice Garden Kitchen',
      ownerName: 'Vikram Rao',
      email: 'billing@spicegardenkitchen.in',
      mobile: '+91 98450 22410',
      address: '42 Indiranagar 100 Feet Road, Bengaluru, Karnataka 560038',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: SECOND_TENANT_ID,
      name: 'Bombay Bistro Cafe',
      ownerName: 'Meera Deshmukh',
      email: 'counter@bombaybistro.in',
      mobile: '+91 98201 55312',
      address: '14 Pali Hill Road, Bandra West, Mumbai, Maharashtra 400050',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function createInitialSubscriptions(now: string): {
  subscriptions: TenantSubscription[];
  payments: SubscriptionPayment[];
} {
  const monthLater = addMonthsIso(now, 1);
  const subscriptions: TenantSubscription[] = [
    {
      id: 'sub_spice_garden',
      tenantId: DEFAULT_TENANT_ID,
      planId: 'plan_growth_monthly',
      planNameSnapshot: 'Growth Monthly',
      monthlyPricePaise: 199900,
      maxMenuItems: 150,
      maxOperators: 6,
      status: 'active',
      startsAt: now,
      endsAt: monthLater,
      lastPaymentNote: 'Initial monthly subscription activated',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sub_bombay_bistro',
      tenantId: SECOND_TENANT_ID,
      planId: 'plan_starter_monthly',
      planNameSnapshot: 'Starter Monthly',
      monthlyPricePaise: 99900,
      maxMenuItems: 40,
      maxOperators: 2,
      status: 'active',
      startsAt: now,
      endsAt: monthLater,
      lastPaymentNote: 'Initial monthly subscription activated',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const payments: SubscriptionPayment[] = [
    {
      id: 'subpay_seed_1',
      tenantId: DEFAULT_TENANT_ID,
      restaurantName: 'Spice Garden Kitchen',
      subscriptionId: 'sub_spice_garden',
      planName: 'Growth Monthly',
      amountPaise: 199900,
      billingMonths: 1,
      paymentMethod: 'upi',
      periodStart: now,
      periodEnd: monthLater,
      recordedByUserId: 'system',
      createdAt: isoHoursAgo(4),
    },
    {
      id: 'subpay_seed_2',
      tenantId: SECOND_TENANT_ID,
      restaurantName: 'Bombay Bistro Cafe',
      subscriptionId: 'sub_bombay_bistro',
      planName: 'Starter Monthly',
      amountPaise: 99900,
      billingMonths: 1,
      paymentMethod: 'bank_transfer',
      periodStart: now,
      periodEnd: monthLater,
      recordedByUserId: 'system',
      createdAt: isoHoursAgo(2),
    },
  ];

  return { subscriptions, payments };
}

function createInitialUsers(now: string): StoredUser[] {
  return [
    {
      id: 'usr_os_owner',
      tenantId: PLATFORM_OWNER_TENANT_ID,
      name: 'OS Platform Owner',
      email: 'osowner@restaurantos.in',
      role: 'owner',
      passwordHash: hashPassword('Owner@123'),
      isActive: true,
      createdAt: now,
    },
    {
      id: 'usr_spice_owner',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Vikram Rao',
      email: 'billing@spicegardenkitchen.in',
      role: 'admin',
      passwordHash: hashPassword('Spice@123'),
      isActive: true,
      createdAt: now,
    },
  ];
}

function createInitialState(): DatabaseState {
  const now = new Date().toISOString();
  const subscriptionPlans = createInitialPlans(now);
  const restaurants = createInitialRestaurants(now);
  const { subscriptions, payments: subscriptionPayments } = createInitialSubscriptions(now);

  const taxRates: TaxRate[] = [
    ...createDefaultTaxRatesForTenant(DEFAULT_TENANT_ID, now),
    ...createDefaultTaxRatesForTenant(SECOND_TENANT_ID, now),
  ];

  const spiceSettings: RestaurantSettings = {
    id: 'settings_spice_garden',
    tenantId: DEFAULT_TENANT_ID,
    restaurantName: 'Spice Garden Kitchen',
    logoUrl: null,
    address: '42 Indiranagar 100 Feet Road, Bengaluru, Karnataka 560038',
    mobile: '+91 98450 22410',
    email: 'billing@spicegardenkitchen.in',
    gstin: '29AABCS1429B1ZS',
    gstEnabled: true,
    gstInclusive: false,
    taxRateId: `tax_${DEFAULT_TENANT_ID}_5`,
    invoicePrefix: 'SGK',
    nextInvoiceNumber: 6,
    invoicePadding: 4,
    invoiceFooterMessage: 'Thank you for dining with us! Visit again.',
    tableCount: 10,
    updatedAt: now,
  };

  const bistroSettings: RestaurantSettings = {
    id: 'settings_bombay_bistro',
    tenantId: SECOND_TENANT_ID,
    restaurantName: 'Bombay Bistro Cafe',
    logoUrl: null,
    address: '14 Pali Hill Road, Bandra West, Mumbai, Maharashtra 400050',
    mobile: '+91 98201 55312',
    email: 'counter@bombaybistro.in',
    gstin: '27AADCB2230M1Z9',
    gstEnabled: true,
    gstInclusive: false,
    taxRateId: `tax_${SECOND_TENANT_ID}_5`,
    invoicePrefix: 'BBC',
    nextInvoiceNumber: 2,
    invoicePadding: 4,
    invoiceFooterMessage: 'See you soon at Bombay Bistro Cafe!',
    tableCount: 10,
    updatedAt: now,
  };

  const categories: MenuCategory[] = [
    // Spice Garden Kitchen categories
    {
      id: 'cat_starters',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Starters',
      description: 'Tandoor skewers, crispy appetizers, and small plates',
      displayOrder: 1,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cat_main_course',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Main Course',
      description: 'South Indian classics, curries, and signature mains',
      displayOrder: 2,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cat_pizza',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Pizza',
      description: 'Hand-stretched wood-fired artisan pizzas',
      displayOrder: 3,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cat_burger',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Burger',
      description: 'Toasted brioche burgers with house sauces',
      displayOrder: 4,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cat_beverages',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Beverages',
      description: 'Cold coffees, mocktails, and fresh coolers',
      displayOrder: 5,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cat_desserts',
      tenantId: DEFAULT_TENANT_ID,
      name: 'Desserts',
      description: 'Warm Indian sweets and baked treats',
      displayOrder: 6,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    // Bombay Bistro Cafe isolated categories
    {
      id: 'cat_bistro_coffee',
      tenantId: SECOND_TENANT_ID,
      name: 'Artisan Coffee',
      description: 'Single-origin cold brews and espresso drinks',
      displayOrder: 1,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cat_bistro_plates',
      tenantId: SECOND_TENANT_ID,
      name: 'Bistro Plates',
      description: 'Sourdough pizzas, burgers, and cafe bites',
      displayOrder: 2,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const menuItems: MenuItem[] = [
    // Spice Garden Kitchen items
    {
      id: 'item_paneer_tikka',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_starters',
      name: 'Paneer Tikka',
      description: 'Char-grilled cottage cheese cubes marinated in hung curd and spices',
      pricePaise: 22000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_paneer_tikka_1795846833325.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_chicken_tikka',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_starters',
      name: 'Tandoori Chicken Tikka',
      description: 'Boneless chicken thighs roasted in clay oven with mint chutney',
      pricePaise: 29000,
      foodType: 'non_veg',
      imageUrl: '/src/assets/images/menu_tandoori_tikka_1796015786578.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_crispy_corn',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_starters',
      name: 'Crispy Chilli Corn',
      description: 'Wok-tossed golden sweet corn with scallions and cracked pepper',
      pricePaise: 18000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_crispy_corn_1796015787785.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_veg_spring_rolls',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_starters',
      name: 'Crispy Veg Spring Rolls',
      description: 'Golden pastry rolls stuffed with wok-tossed cabbage, carrots, and sweet chilli dip',
      pricePaise: 19000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_veg_spring_roll.svg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_masala_dosa',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_main_course',
      name: 'Masala Dosa',
      description: 'Crisp fermented rice crepe filled with spiced potato mash, sambar & chutney',
      pricePaise: 15000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_masala_dosa_1795846834514.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_butter_chicken',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_main_course',
      name: 'Butter Chicken',
      description: 'Slow-simmered tomato makhani gravy with smoked tandoori chicken',
      pricePaise: 34000,
      foodType: 'non_veg',
      imageUrl: '/src/assets/images/menu_butter_chicken_1796015787058.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_dal_makhani',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_main_course',
      name: 'Dal Makhani',
      description: '24-hour slow-cooked black lentils finished with white butter and cream',
      pricePaise: 26000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_dal_makhani_1796015787062.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_palak_paneer',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_main_course',
      name: 'Palak Paneer',
      description: 'Soft cottage cheese cubes simmered in velvety spiced spinach puree and cream',
      pricePaise: 25000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_palak_paneer.svg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_veg_biryani',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_main_course',
      name: 'Hyderabadi Veg Dum Biryani',
      description: 'Fragrant saffron basmati rice slow-cooked with seasonal vegetables, mint, and raita',
      pricePaise: 24000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_veg_biryani.svg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_margherita_pizza',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_pizza',
      name: 'Margherita Pizza',
      description: 'San Marzano tomato base, fresh buffalo mozzarella, and basil leaves',
      pricePaise: 32000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_margherita_pizza_1795846833764.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_farmhouse_pizza',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_pizza',
      name: 'Roasted Farmhouse Pizza',
      description: 'Bell peppers, charred mushrooms, sweet corn, red onion, and mozzarella',
      pricePaise: 39000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_farmhouse_pizza_1796015788370.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_veg_aloo_burger',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_burger',
      name: 'Crispy Aloo Tikki Burger',
      description: 'Spiced golden potato herb patty, cheddar cheese, crisp lettuce, and mint mayo',
      pricePaise: 16000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_veg_burger.svg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_classic_burger',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_burger',
      name: 'Classic Smash Burger',
      description: 'Seared patty, aged cheddar, crisp lettuce, tomato, and house relish',
      pricePaise: 26000,
      foodType: 'non_veg',
      imageUrl: '/src/assets/images/menu_crispy_burger_1795846833301.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_cold_coffee',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_beverages',
      name: 'Cold Coffee',
      description: 'Double-shot arabica espresso blended chilled with creamy milk foam',
      pricePaise: 10000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_cold_coffee_1795846833489.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_lime_soda',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_beverages',
      name: 'Fresh Lime Soda',
      description: 'Chilled sparkling citrus cooler with mint and black salt',
      pricePaise: 9000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_lime_soda_1796015788977.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_mango_lassi',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_beverages',
      name: 'Kesar Mango Lassi',
      description: 'Thick Alphonso mango yogurt smoothie finished with saffron and pistachios',
      pricePaise: 11000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_mango_lassi.svg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_gulab_jamun',
      tenantId: DEFAULT_TENANT_ID,
      categoryId: 'cat_desserts',
      name: 'Gulab Jamun (2 pcs)',
      description: 'Warm khoya dumplings soaked in saffron cardamom rose syrup',
      pricePaise: 12000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_gulab_jamun_1795846833722.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },

    // Bombay Bistro Cafe isolated items
    {
      id: 'item_bistro_cold_coffee',
      tenantId: SECOND_TENANT_ID,
      categoryId: 'cat_bistro_coffee',
      name: 'House Iced Cold Coffee',
      description: 'Chikmagalur estate espresso shaken with chilled milk',
      pricePaise: 14000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_cold_coffee_1795846833489.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_bistro_lime_soda',
      tenantId: SECOND_TENANT_ID,
      categoryId: 'cat_bistro_coffee',
      name: 'Fresh Mint Lime Cooler',
      description: 'Sparkling soda with pressed lime and crushed garden mint',
      pricePaise: 11000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_lime_soda_1796015788977.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_bistro_margherita',
      tenantId: SECOND_TENANT_ID,
      categoryId: 'cat_bistro_plates',
      name: 'Bandra Sourdough Margherita',
      description: '48-hour fermented sourdough crust with basil pesto & mozzarella',
      pricePaise: 36000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_margherita_pizza_1795846833764.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_bistro_farmhouse',
      tenantId: SECOND_TENANT_ID,
      categoryId: 'cat_bistro_plates',
      name: 'Roasted Veggie Sourdough Flatbread',
      description: 'Charred peppers, mushrooms, sweet corn, and fresh mozzarella',
      pricePaise: 41000,
      foodType: 'veg',
      imageUrl: '/src/assets/images/menu_farmhouse_pizza_1796015788370.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_bistro_burger',
      tenantId: SECOND_TENANT_ID,
      categoryId: 'cat_bistro_plates',
      name: 'Pali Hill Brioche Burger',
      description: 'Double smash patty with caramelized onions and house mustard',
      pricePaise: 29000,
      foodType: 'non_veg',
      imageUrl: '/src/assets/images/menu_crispy_burger_1795846833301.jpg',
      isAvailable: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const spiceSnapshot = {
    restaurantName: spiceSettings.restaurantName,
    logoUrl: spiceSettings.logoUrl,
    address: spiceSettings.address,
    mobile: spiceSettings.mobile,
    email: spiceSettings.email,
    gstin: spiceSettings.gstin,
    invoiceFooterMessage: spiceSettings.invoiceFooterMessage,
  };

  const bistroSnapshot = {
    restaurantName: bistroSettings.restaurantName,
    logoUrl: bistroSettings.logoUrl,
    address: bistroSettings.address,
    mobile: bistroSettings.mobile,
    email: bistroSettings.email,
    gstin: bistroSettings.gstin,
    invoiceFooterMessage: bistroSettings.invoiceFooterMessage,
  };

  const year = new Date().getFullYear();

  const invoices: Invoice[] = [
    {
      id: 'inv_seed_0005',
      tenantId: DEFAULT_TENANT_ID,
      invoiceNumber: `SGK-${year}-0005`,
      createdByUserId: null,
      createdByName: 'Floor Counter 1',
      customerName: 'Aarav Mehta',
      customerMobile: '9886011223',
      subtotalPaise: 79000,
      discountPaise: 5000,
      additionalChargesPaise: 0,
      taxableAmountPaise: 74000,
      gstRateBps: 500,
      cgstBps: 250,
      sgstBps: 250,
      cgstPaise: 1850,
      sgstPaise: 1850,
      totalTaxPaise: 3700,
      grandTotalPaise: 77700,
      status: 'finalized',
      idempotencyKey: 'seed-0005',
      restaurantSnapshot: spiceSnapshot,
      items: [
        {
          id: 'invi_0005_1',
          tenantId: DEFAULT_TENANT_ID,
          invoiceId: 'inv_seed_0005',
          menuItemId: 'item_paneer_tikka',
          itemNameSnapshot: 'Paneer Tikka',
          foodTypeSnapshot: 'veg',
          unitPricePaise: 22000,
          quantity: 2,
          lineTotalPaise: 44000,
          createdAt: isoHoursAgo(1),
        },
        {
          id: 'invi_0005_2',
          tenantId: DEFAULT_TENANT_ID,
          invoiceId: 'inv_seed_0005',
          menuItemId: 'item_masala_dosa',
          itemNameSnapshot: 'Masala Dosa',
          foodTypeSnapshot: 'veg',
          unitPricePaise: 15000,
          quantity: 1,
          lineTotalPaise: 15000,
          createdAt: isoHoursAgo(1),
        },
        {
          id: 'invi_0005_3',
          tenantId: DEFAULT_TENANT_ID,
          invoiceId: 'inv_seed_0005',
          menuItemId: 'item_cold_coffee',
          itemNameSnapshot: 'Cold Coffee',
          foodTypeSnapshot: 'veg',
          unitPricePaise: 10000,
          quantity: 2,
          lineTotalPaise: 20000,
          createdAt: isoHoursAgo(1),
        },
      ],
      payment: {
        id: 'pay_seed_0005',
        tenantId: DEFAULT_TENANT_ID,
        invoiceId: 'inv_seed_0005',
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        amountPaise: 77700,
        paidAt: isoHoursAgo(1),
        createdAt: isoHoursAgo(1),
      },
      createdAt: isoHoursAgo(1),
    },
    {
      id: 'inv_seed_0004',
      tenantId: DEFAULT_TENANT_ID,
      invoiceNumber: `SGK-${year}-0004`,
      createdByUserId: null,
      createdByName: 'Floor Counter 1',
      customerName: 'Priya Nair',
      customerMobile: '9741234560',
      subtotalPaise: 84000,
      discountPaise: 0,
      additionalChargesPaise: 0,
      taxableAmountPaise: 84000,
      gstRateBps: 500,
      cgstBps: 250,
      sgstBps: 250,
      cgstPaise: 2100,
      sgstPaise: 2100,
      totalTaxPaise: 4200,
      grandTotalPaise: 88200,
      status: 'finalized',
      idempotencyKey: 'seed-0004',
      restaurantSnapshot: spiceSnapshot,
      items: [
        {
          id: 'invi_0004_1',
          tenantId: DEFAULT_TENANT_ID,
          invoiceId: 'inv_seed_0004',
          menuItemId: 'item_margherita_pizza',
          itemNameSnapshot: 'Margherita Pizza',
          foodTypeSnapshot: 'veg',
          unitPricePaise: 32000,
          quantity: 1,
          lineTotalPaise: 32000,
          createdAt: isoHoursAgo(2),
        },
        {
          id: 'invi_0004_2',
          tenantId: DEFAULT_TENANT_ID,
          invoiceId: 'inv_seed_0004',
          menuItemId: 'item_classic_burger',
          itemNameSnapshot: 'Classic Smash Burger',
          foodTypeSnapshot: 'non_veg',
          unitPricePaise: 26000,
          quantity: 2,
          lineTotalPaise: 52000,
          createdAt: isoHoursAgo(2),
        },
      ],
      payment: {
        id: 'pay_seed_0004',
        tenantId: DEFAULT_TENANT_ID,
        invoiceId: 'inv_seed_0004',
        paymentMethod: 'card',
        paymentStatus: 'paid',
        amountPaise: 88200,
        paidAt: isoHoursAgo(2),
        createdAt: isoHoursAgo(2),
      },
      createdAt: isoHoursAgo(2),
    },
    {
      id: 'inv_bistro_0001',
      tenantId: SECOND_TENANT_ID,
      invoiceNumber: `BBC-${year}-0001`,
      createdByUserId: null,
      createdByName: 'Bandra Desk',
      customerName: 'Kabir Sen',
      customerMobile: '9820012345',
      subtotalPaise: 50000,
      discountPaise: 0,
      additionalChargesPaise: 0,
      taxableAmountPaise: 50000,
      gstRateBps: 500,
      cgstBps: 250,
      sgstBps: 250,
      cgstPaise: 1250,
      sgstPaise: 1250,
      totalTaxPaise: 2500,
      grandTotalPaise: 52500,
      status: 'finalized',
      idempotencyKey: 'seed-bistro-0001',
      restaurantSnapshot: bistroSnapshot,
      items: [
        {
          id: 'invi_bbc_1',
          tenantId: SECOND_TENANT_ID,
          invoiceId: 'inv_bistro_0001',
          menuItemId: 'item_bistro_margherita',
          itemNameSnapshot: 'Bandra Sourdough Margherita',
          foodTypeSnapshot: 'veg',
          unitPricePaise: 36000,
          quantity: 1,
          lineTotalPaise: 36000,
          createdAt: isoHoursAgo(1),
        },
        {
          id: 'invi_bbc_2',
          tenantId: SECOND_TENANT_ID,
          invoiceId: 'inv_bistro_0001',
          menuItemId: 'item_bistro_cold_coffee',
          itemNameSnapshot: 'House Iced Cold Coffee',
          foodTypeSnapshot: 'veg',
          unitPricePaise: 14000,
          quantity: 1,
          lineTotalPaise: 14000,
          createdAt: isoHoursAgo(1),
        },
      ],
      payment: {
        id: 'pay_bbc_0001',
        tenantId: SECOND_TENANT_ID,
        invoiceId: 'inv_bistro_0001',
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        amountPaise: 52500,
        paidAt: isoHoursAgo(1),
        createdAt: isoHoursAgo(1),
      },
      createdAt: isoHoursAgo(1),
    },
  ];

  const auditLogs: AuditLog[] = [
    {
      id: 'audit_seed_1',
      tenantId: DEFAULT_TENANT_ID,
      userId: null,
      userName: 'System',
      action: 'invoice.finalized',
      entityType: 'invoice',
      entityId: 'inv_seed_0005',
      details: `Finalized invoice SGK-${year}-0005 for ₹777.00 via UPI`,
      createdAt: isoHoursAgo(1),
    },
  ];

  const opsSeed = seedSpiceGardenOperations(now);
  const zomatoSeed = seedSpiceGardenZomato(menuItems, categories, now);

  const stationByCategory: Record<string, string> = {
    cat_starters: `st_${DEFAULT_TENANT_ID}_tandoor`,
    cat_main_course: `st_${DEFAULT_TENANT_ID}_main`,
    cat_pizza: `st_${DEFAULT_TENANT_ID}_bakery`,
    cat_burger: `st_${DEFAULT_TENANT_ID}_tandoor`,
    cat_beverages: `st_${DEFAULT_TENANT_ID}_bar`,
    cat_desserts: `st_${DEFAULT_TENANT_ID}_bakery`,
  };
  for (const item of menuItems) {
    if (!item.kitchenStationId && stationByCategory[item.categoryId]) {
      item.kitchenStationId = stationByCategory[item.categoryId];
    }
  }

  const initialState: DatabaseState = {
    restaurants,
    subscriptionPlans,
    subscriptions,
    subscriptionPayments,
    users: createInitialUsers(now),
    passwordResets: [],
    taxRates,
    settings: [spiceSettings, bistroSettings],
    categories,
    menuItems,
    diningAreas: [],
    diningTables: [],
    tableOrders: [],
    invoices,
    auditLogs,
    ...opsSeed,
    ...zomatoSeed,
  };
  for (const r of restaurants) {
    ensureTenantDiningLayout(initialState, r.id);
  }
  return initialState;
}

let cachedState: DatabaseState | null = null;

function migrateDatabaseIfNeeded(db: DatabaseState): boolean {
  let dirty = false;
  const now = new Date().toISOString();

  if (!Array.isArray(db.subscriptionPlans) || db.subscriptionPlans.length === 0) {
    db.subscriptionPlans = createInitialPlans(now);
    dirty = true;
  }
  if (!Array.isArray(db.restaurants) || db.restaurants.length === 0) {
    db.restaurants = createInitialRestaurants(now);
    dirty = true;
  }
  if (!Array.isArray(db.subscriptions) || db.subscriptions.length === 0) {
    const init = createInitialSubscriptions(now);
    db.subscriptions = init.subscriptions;
    db.subscriptionPayments = init.payments;
    dirty = true;
  }
  if (!Array.isArray(db.subscriptionPayments)) {
    db.subscriptionPayments = [];
    dirty = true;
  }
  if (!Array.isArray(db.users) || db.users.length === 0) {
    db.users = createInitialUsers(now);
    dirty = true;
  }
  if (!Array.isArray(db.passwordResets)) {
    db.passwordResets = [];
    dirty = true;
  }
  if (!Array.isArray(db.tableOrders)) {
    db.tableOrders = [];
    dirty = true;
  }
  if (Array.isArray(db.settings)) {
    for (const s of db.settings) {
      if (typeof s.tableCount !== 'number' || !Number.isFinite(s.tableCount)) {
        s.tableCount = 10;
        dirty = true;
      }
      if (typeof s.gstInclusive !== 'boolean') {
        s.gstInclusive = false;
        dirty = true;
      }
    }
  }
  if (Array.isArray(db.menuItems)) {
    const knownImages: Record<string, string> = {
      item_paneer_tikka: '/src/assets/images/menu_paneer_tikka_1795846833325.jpg',
      item_chicken_tikka: '/src/assets/images/menu_tandoori_tikka_1796015786578.jpg',
      item_crispy_corn: '/src/assets/images/menu_crispy_corn_1796015787785.jpg',
      item_veg_spring_rolls: '/src/assets/images/menu_veg_spring_roll.svg',
      item_masala_dosa: '/src/assets/images/menu_masala_dosa_1795846834514.jpg',
      item_butter_chicken: '/src/assets/images/menu_butter_chicken_1796015787058.jpg',
      item_dal_makhani: '/src/assets/images/menu_dal_makhani_1796015787062.jpg',
      item_palak_paneer: '/src/assets/images/menu_palak_paneer.svg',
      item_veg_biryani: '/src/assets/images/menu_veg_biryani.svg',
      item_margherita_pizza: '/src/assets/images/menu_margherita_pizza_1795846833764.jpg',
      item_farmhouse_pizza: '/src/assets/images/menu_farmhouse_pizza_1796015788370.jpg',
      item_veg_aloo_burger: '/src/assets/images/menu_veg_burger.svg',
      item_classic_burger: '/src/assets/images/menu_crispy_burger_1795846833301.jpg',
      item_cold_coffee: '/src/assets/images/menu_cold_coffee_1795846833489.jpg',
      item_lime_soda: '/src/assets/images/menu_lime_soda_1796015788977.jpg',
      item_mango_lassi: '/src/assets/images/menu_mango_lassi.svg',
      item_gulab_jamun: '/src/assets/images/menu_gulab_jamun_1795846833722.jpg',
    };
    for (const item of db.menuItems) {
      if (!item.imageUrl && knownImages[item.id]) {
        item.imageUrl = knownImages[item.id];
        dirty = true;
      }
      if (typeof item.gstInclusive !== 'boolean') {
        const tenantSetting = db.settings.find((s) => s.tenantId === item.tenantId);
        item.gstInclusive = Boolean(tenantSetting?.gstInclusive);
        dirty = true;
      }
    }
  }

  if (!Array.isArray(db.kitchenStations) || db.kitchenStations.length === 0) {
    const opsSeed = seedSpiceGardenOperations(now);
    db.kitchenStations = opsSeed.kitchenStations;
    if (!Array.isArray(db.kotOrders) || db.kotOrders.length === 0) {
      db.kotOrders = opsSeed.kotOrders;
    }
    if (!Array.isArray(db.rawMaterials) || db.rawMaterials.length === 0) {
      db.rawMaterials = opsSeed.rawMaterials;
    }
    if (!Array.isArray(db.recipes) || db.recipes.length === 0) {
      db.recipes = opsSeed.recipes;
    }
    if (!Array.isArray(db.suppliers) || db.suppliers.length === 0) {
      db.suppliers = opsSeed.suppliers;
    }
    if (!Array.isArray(db.purchases) || db.purchases.length === 0) {
      db.purchases = opsSeed.purchases;
    }
    if (!Array.isArray(db.stockMovements) || db.stockMovements.length === 0) {
      db.stockMovements = opsSeed.stockMovements;
    }
    dirty = true;
  }

  const stationByCategory: Record<string, string> = {
    cat_starters: `st_${DEFAULT_TENANT_ID}_tandoor`,
    cat_main_course: `st_${DEFAULT_TENANT_ID}_main`,
    cat_pizza: `st_${DEFAULT_TENANT_ID}_bakery`,
    cat_burger: `st_${DEFAULT_TENANT_ID}_tandoor`,
    cat_beverages: `st_${DEFAULT_TENANT_ID}_bar`,
    cat_desserts: `st_${DEFAULT_TENANT_ID}_bakery`,
  };
  if (Array.isArray(db.menuItems)) {
    for (const item of db.menuItems) {
      if (!item.kitchenStationId && stationByCategory[item.categoryId]) {
        item.kitchenStationId = stationByCategory[item.categoryId];
        dirty = true;
      }
    }
  }

  if (!Array.isArray(db.kotOrders)) {
    db.kotOrders = [];
    dirty = true;
  }
  if (!Array.isArray(db.rawMaterials)) {
    db.rawMaterials = [];
    dirty = true;
  }
  if (!Array.isArray(db.recipes)) {
    db.recipes = [];
    dirty = true;
  }
  if (!Array.isArray(db.suppliers)) {
    db.suppliers = [];
    dirty = true;
  }
  if (!Array.isArray(db.purchases)) {
    db.purchases = [];
    dirty = true;
  }
  if (!Array.isArray(db.stockMovements)) {
    db.stockMovements = [];
    dirty = true;
  }

  // Ensure every restaurant tenant has kitchen stations & dining areas/tables
  if (Array.isArray(db.restaurants)) {
    for (const rest of db.restaurants) {
      const hasStation = db.kitchenStations.some((st) => st.tenantId === rest.id);
      if (!hasStation) {
        db.kitchenStations.push(...createDefaultKitchenStationsForTenant(rest.id, now));
        dirty = true;
      }
      if (ensureTenantDiningLayout(db, rest.id)) {
        dirty = true;
      }
    }
  }

  // Migrate Zomato collections for existing databases
  if (!Array.isArray(db.zomatoConfigs) || db.zomatoConfigs.length === 0) {
    const zomatoSeed = seedSpiceGardenZomato(db.menuItems ?? [], db.categories ?? [], now);
    db.zomatoConfigs = zomatoSeed.zomatoConfigs;
    if (!Array.isArray(db.zomatoMenuMappings) || db.zomatoMenuMappings.length === 0) {
      db.zomatoMenuMappings = zomatoSeed.zomatoMenuMappings;
    }
    if (!Array.isArray(db.zomatoOrders) || db.zomatoOrders.length === 0) {
      db.zomatoOrders = zomatoSeed.zomatoOrders;
    }
    if (!Array.isArray(db.zomatoSyncLogs) || db.zomatoSyncLogs.length === 0) {
      db.zomatoSyncLogs = zomatoSeed.zomatoSyncLogs;
    }
    dirty = true;
  }
  if (!Array.isArray(db.zomatoOrders)) {
    db.zomatoOrders = [];
    dirty = true;
  }
  if (!Array.isArray(db.zomatoMenuMappings)) {
    db.zomatoMenuMappings = [];
    dirty = true;
  }
  if (!Array.isArray(db.zomatoSyncLogs)) {
    db.zomatoSyncLogs = [];
    dirty = true;
  }
  if (!Array.isArray(db.onlineChannels)) {
    db.onlineChannels = [];
    dirty = true;
  }
  if (Array.isArray(db.restaurants)) {
    for (const rest of db.restaurants) {
      const hasCfg = db.zomatoConfigs.some((c) => c.tenantId === rest.id);
      if (!hasCfg) {
        db.zomatoConfigs.push(
          createDefaultZomatoConfigForTenant(rest.id, rest.name, now, rest.id === DEFAULT_TENANT_ID)
        );
        dirty = true;
      }
      const existingZom = db.zomatoConfigs.find((c) => c.tenantId === rest.id);
      const tenantChannels = db.onlineChannels.filter((c) => c.tenantId === rest.id);
      if (tenantChannels.length < 4) {
        const defaults = createDefaultOnlineChannelsForTenant(
          rest.id,
          rest.name,
          now,
          rest.id === DEFAULT_TENANT_ID,
          existingZom
        );
        for (const ch of defaults) {
          if (!tenantChannels.some((existing) => existing.channel === ch.channel)) {
            db.onlineChannels.push(ch);
            dirty = true;
          }
        }
      }
    }
  }

  for (const order of db.zomatoOrders) {
    if (!order.channel) {
      order.channel = 'zomato';
      dirty = true;
    }
    if (typeof order.commissionRateBps !== 'number') {
      const bps = order.channel === 'zomato' ? 2200 : order.channel === 'swiggy' ? 2300 : order.channel === 'ondc' ? 500 : 0;
      const base = Math.max(0, order.subtotalPaise - order.discountPaise + order.packagingChargePaise);
      const comm = Math.round((base * bps) / 10000);
      const commGst = Math.round(comm * 0.18);
      order.commissionRateBps = bps;
      order.commissionPaise = comm;
      order.commissionGstPaise = commGst;
      order.netPayoutPaise = Math.max(0, order.grandTotalPaise - comm - commGst);
      order.settlementStatus = order.settlementStatus ?? 'pending';
      dirty = true;
    }
  }

  for (const mapping of db.zomatoMenuMappings) {
    if (!Array.isArray(mapping.channels) || mapping.channels.length === 0) {
      mapping.channels = ['zomato', 'swiggy', 'ondc', 'direct'];
      dirty = true;
    }
    if (!mapping.channelPrices) {
      mapping.channelPrices = {
        zomato: mapping.zomatoPricePaise,
        swiggy: mapping.zomatoPricePaise,
        ondc: mapping.zomatoPricePaise,
        direct: mapping.zomatoPricePaise,
      };
      dirty = true;
    }
  }

  return dirty;
}

export function loadDatabase(): DatabaseState {
  if (cachedState) return cachedState;
  ensureDirs();
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as DatabaseState;
      if (parsed && Array.isArray(parsed.categories) && Array.isArray(parsed.menuItems)) {
        const migrated = migrateDatabaseIfNeeded(parsed);
        cachedState = parsed;
        if (migrated) saveDatabase(cachedState);
        return cachedState;
      }
    } catch {
      // Fallback to clean seed state
    }
  }
  cachedState = createInitialState();
  saveDatabase(cachedState);
  return cachedState;
}

export function saveDatabase(state: DatabaseState): void {
  ensureDirs();
  cachedState = state;
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}
