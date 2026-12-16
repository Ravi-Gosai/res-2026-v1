export type UserRole = 'owner' | 'admin' | 'operator';
export type FoodType = 'veg' | 'non_veg';
export type OrderType = 'dine_in' | 'takeaway' | 'delivery';
export type PaymentMethod = 'cash' | 'upi' | 'card';
export type PaymentStatus = 'paid' | 'pending' | 'failed';
export type InvoiceStatus = 'finalized';
export type SubscriptionStatus = 'active' | 'trial' | 'expired' | 'suspended';
export type SubscriptionPaymentMethod = 'upi' | 'card' | 'bank_transfer' | 'cash';

export interface AuthUser {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  description: string;
  monthlyPricePaise: number;
  maxMenuItems: number | null;
  maxOperators: number | null;
  isActive: boolean;
  createdAt: string;
}

export interface RestaurantTenant {
  id: string;
  name: string;
  ownerName: string;
  email: string;
  mobile: string;
  address: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TenantSubscription {
  id: string;
  tenantId: string;
  planId: string;
  planNameSnapshot: string;
  monthlyPricePaise: number;
  maxMenuItems: number | null;
  maxOperators: number | null;
  status: SubscriptionStatus;
  startsAt: string;
  endsAt: string;
  lastPaymentNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionPayment {
  id: string;
  tenantId: string;
  restaurantName: string;
  subscriptionId: string;
  planName: string;
  amountPaise: number;
  billingMonths: number;
  paymentMethod: SubscriptionPaymentMethod;
  periodStart: string;
  periodEnd: string;
  recordedByUserId: string;
  idempotencyKey?: string;
  paymentReference?: string;
  createdAt: string;
}

export interface TenantSubscriptionSummary {
  subscription: TenantSubscription | null;
  effectiveStatus: SubscriptionStatus | 'none';
  daysRemaining: number;
  menuItemsUsed: number;
  operatorsUsed: number;
}

export interface TenantAccountSummary {
  restaurant: RestaurantTenant;
  subscription: TenantSubscription | null;
  effectiveStatus: SubscriptionStatus | 'none';
  users: AuthUser[];
  menuItemCount: number;
  categoryCount: number;
  invoiceCount: number;
}

export interface OwnerPasswordResetNotice {
  id: string;
  userId: string;
  tenantId: string;
  restaurantName: string;
  userName: string;
  email: string;
  role: UserRole;
  resetCode: string;
  expiresAt: string;
  createdAt: string;
}

export interface OwnerOverview {
  totalRestaurants: number;
  activeSubscriptions: number;
  trialSubscriptions: number;
  inactiveOrExpired: number;
  monthlyRecurringRevenuePaise: number;
  totalTenantUsers: number;
  restaurants: TenantAccountSummary[];
  recentPayments: SubscriptionPayment[];
  pendingPasswordResets?: OwnerPasswordResetNotice[];
}

export interface TaxRate {
  id: string;
  tenantId: string;
  name: string;
  rateBps: number;
  cgstBps: number;
  sgstBps: number;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
}

export type GstPricingMode = 'exclusive' | 'inclusive' | 'mixed';

export interface RestaurantSettings {
  id: string;
  tenantId: string;
  restaurantName: string;
  logoUrl: string | null;
  address: string;
  mobile: string;
  email: string;
  gstin: string;
  gstEnabled: boolean;
  gstInclusive?: boolean;
  taxRateId: string;
  invoicePrefix: string;
  nextInvoiceNumber: number;
  invoicePadding: number;
  invoiceFooterMessage: string;
  tableCount: number;
  updatedAt: string;
}

export interface MenuCategory {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  displayOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MenuItem {
  id: string;
  tenantId: string;
  categoryId: string;
  kitchenStationId?: string | null;
  name: string;
  description: string;
  pricePaise: number;
  gstInclusive?: boolean;
  foodType: FoodType;
  imageUrl: string | null;
  isAvailable: boolean;
  disabledUntil?: string | null;
  disabledReason?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RestaurantSnapshot {
  restaurantName: string;
  logoUrl: string | null;
  address: string;
  mobile: string;
  email: string;
  gstin: string;
  invoiceFooterMessage: string;
}

export interface InvoiceItem {
  id: string;
  tenantId: string;
  invoiceId: string;
  menuItemId: string | null;
  itemNameSnapshot: string;
  foodTypeSnapshot: FoodType;
  unitPricePaise: number;
  gstInclusiveSnapshot?: boolean;
  quantity: number;
  lineTotalPaise: number;
  createdAt: string;
}

export interface InvoicePayment {
  id: string;
  tenantId: string;
  invoiceId: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  amountPaise: number;
  paidAt: string;
  createdAt: string;
}

export type TableStatus = 'available' | 'occupied';
export type TableFloorStatus = 'available' | 'running' | 'printed' | 'running_kot';

export interface DiningArea {
  id: string;
  tenantId: string;
  name: string;
  prefix: string;
  sortOrder: number;
  createdAt: string;
}

export interface DiningTableMeta {
  id: string;
  tenantId: string;
  tableNumber: number;
  code: string;
  areaId: string;
  seats: number;
  sortOrder: number;
}

export interface TableOrderLine {
  menuItemId: string;
  itemNameSnapshot: string;
  foodTypeSnapshot: FoodType;
  unitPricePaise: number;
  gstInclusiveSnapshot?: boolean;
  quantity: number;
  addedAt: string;
}

export interface TableOrder {
  id: string;
  tenantId: string;
  tableNumber: number;
  tableLabel: string;
  items: TableOrderLine[];
  customerName: string;
  customerMobile: string;
  discountType: 'flat' | 'percent';
  discountValue: string;
  additionalChargesValue: string;
  billPrinted?: boolean;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface TableSummary {
  tableNumber: number;
  tableLabel: string;
  tableCode?: string;
  areaId?: string;
  areaName?: string;
  seats?: number;
  status: TableStatus;
  floorStatus?: TableFloorStatus;
  billPrinted?: boolean;
  activeKotCount?: number;
  itemCount: number;
  subtotalPaise: number;
  items: TableOrderLine[];
  customerName: string;
  customerMobile: string;
  discountType: 'flat' | 'percent';
  discountValue: string;
  additionalChargesValue: string;
  updatedByName: string | null;
  updatedAt: string | null;
}

export interface SaveTableOrderPayload {
  items: Array<{
    menuItemId: string;
    quantity: number;
  }>;
  customerName?: string;
  customerMobile?: string;
  discountType?: 'flat' | 'percent';
  discountValue?: string;
  additionalChargesValue?: string;
  billPrinted?: boolean;
}

export interface Invoice {
  id: string;
  tenantId: string;
  invoiceNumber: string;
  orderType?: OrderType;
  tableNumber?: number | null;
  tableLabel?: string | null;
  deliveryAddress?: string | null;
  createdByUserId: string | null;
  createdByName: string;
  customerName: string | null;
  customerMobile: string | null;
  subtotalPaise: number;
  discountPaise: number;
  additionalChargesPaise: number;
  taxableAmountPaise: number;
  gstRateBps: number;
  cgstBps: number;
  sgstBps: number;
  cgstPaise: number;
  sgstPaise: number;
  totalTaxPaise: number;
  grandTotalPaise: number;
  cogsPaise?: number;
  gstPricingMode?: GstPricingMode;
  status: InvoiceStatus;
  idempotencyKey: string;
  restaurantSnapshot: RestaurantSnapshot;
  items: InvoiceItem[];
  payment: InvoicePayment;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  userId: string | null;
  userName: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface TopSellingItemRow {
  menuItemId: string | null;
  itemName: string;
  foodType: FoodType;
  quantitySold: number;
  revenuePaise: number;
}

export interface DashboardSummary {
  totalMenuItems: number;
  activeMenuItems: number;
  totalCategories: number;
  activeCategories: number;
  todaysBills: number;
  todaysSalesPaise: number;
  recentInvoices: Invoice[];
  periodReport: InvoiceListReport;
  topSellingItems: TopSellingItemRow[];
}

export interface CreateInvoicePayload {
  orderType?: OrderType;
  tableNumber?: number | null;
  deliveryAddress?: string;
  items: Array<{
    menuItemId: string;
    quantity: number;
  }>;
  customerName?: string;
  customerMobile?: string;
  discountPaise: number;
  additionalChargesPaise: number;
  paymentMethod: PaymentMethod;
  idempotencyKey: string;
}

export interface InvoiceReportSummary {
  totalOrders: number;
  tableOrdersCount: number;
  directOrdersCount: number;
  dineInOrdersCount?: number;
  takeawayOrdersCount?: number;
  deliveryOrdersCount?: number;
  totalItemsQty: number;
  totalSubtotalPaise: number;
  totalDiscountPaise: number;
  totalAdditionalChargesPaise: number;
  totalTaxablePaise: number;
  totalCgstPaise: number;
  totalSgstPaise: number;
  totalGstPaise: number;
  totalGrandPaise: number;
  cashOrdersCount: number;
  cashTotalPaise: number;
  upiOrdersCount: number;
  upiTotalPaise: number;
  cardOrdersCount: number;
  cardTotalPaise: number;
}

export interface InvoiceDailyReportRow extends InvoiceReportSummary {
  date: string;
}

export interface InvoiceListReport {
  summary: InvoiceReportSummary;
  dailyBreakdown: InvoiceDailyReportRow[];
}

// --- Kitchen Management & KOT ---
export type KotStatus = 'pending' | 'preparing' | 'ready' | 'served';

export interface KitchenStation {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface KotItem {
  id: string;
  menuItemId: string | null;
  itemName: string;
  foodType: FoodType;
  quantity: number;
  stationId: string;
  stationName: string;
  notes?: string;
}

export interface KotOrder {
  id: string;
  tenantId: string;
  kotNumber: string;
  orderType: OrderType;
  tableNumber: number | null;
  tableLabel: string | null;
  customerName: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  status: KotStatus;
  notes: string;
  items: KotItem[];
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateKotPayload {
  orderType: OrderType;
  tableNumber?: number | null;
  customerName?: string;
  notes?: string;
  items: Array<{
    menuItemId: string;
    quantity: number;
    notes?: string;
  }>;
}

// --- Inventory, Recipe, Supplier & Purchase Management ---
export type InventoryUnit = 'kg' | 'g' | 'L' | 'mL' | 'pcs';

export interface RawMaterial {
  id: string;
  tenantId: string;
  name: string;
  sku: string;
  category: string;
  unit: InventoryUnit;
  currentStock: number;
  reorderLevel: number;
  avgUnitCostPaise: number;
  updatedAt: string;
  createdAt: string;
}

export interface RecipeIngredient {
  rawMaterialId: string;
  quantityPerUnit: number;
}

export interface MenuItemRecipe {
  id: string;
  tenantId: string;
  menuItemId: string;
  ingredients: RecipeIngredient[];
  updatedAt: string;
}

export interface Supplier {
  id: string;
  tenantId: string;
  name: string;
  contactName: string;
  phone: string;
  gstin: string;
  address: string;
  isActive: boolean;
  createdAt: string;
}

export interface PurchaseItem {
  rawMaterialId: string;
  materialNameSnapshot: string;
  unitSnapshot: InventoryUnit;
  quantity: number;
  unitCostPaise: number;
  lineTotalPaise: number;
}

export interface PurchaseRecord {
  id: string;
  tenantId: string;
  purchaseNumber: string;
  supplierId: string;
  supplierNameSnapshot: string;
  supplierInvoiceRef: string;
  purchaseDate: string;
  totalAmountPaise: number;
  notes: string;
  items: PurchaseItem[];
  createdByName: string;
  createdAt: string;
}

export type StockMovementType = 'purchase' | 'auto_deduction' | 'adjustment' | 'wastage';

export interface StockMovement {
  id: string;
  tenantId: string;
  rawMaterialId: string;
  materialNameSnapshot: string;
  unitSnapshot: InventoryUnit;
  movementType: StockMovementType;
  quantityDelta: number;
  balanceAfter: number;
  unitCostPaise: number;
  totalCostPaise: number;
  referenceType: 'purchase' | 'invoice' | 'manual';
  referenceId: string | null;
  referenceLabel: string;
  notes: string;
  createdByName: string;
  createdAt: string;
}

export interface InventoryOverview {
  materials: RawMaterial[];
  recipes: MenuItemRecipe[];
  suppliers: Supplier[];
  purchases: PurchaseRecord[];
  movements: StockMovement[];
}

// --- Reports & GST ---
export interface GstRateSlabReportRow {
  gstRateBps: number;
  invoiceCount: number;
  taxableAmountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalTaxPaise: number;
  grandTotalPaise: number;
}

export interface ItemWiseSalesReportRow {
  menuItemId: string | null;
  itemName: string;
  categoryName: string;
  foodType: FoodType;
  quantitySold: number;
  grossRevenuePaise: number;
  estimatedCogsPaise: number;
  grossProfitPaise: number;
  marginPercent: number;
}

export interface OrderTypeReportRow {
  orderType: OrderType;
  label: string;
  ordersCount: number;
  itemsQty: number;
  taxablePaise: number;
  gstPaise: number;
  grandTotalPaise: number;
}

export interface ProfitLossSummary {
  grossSalesPaise: number;
  discountsPaise: number;
  additionalChargesPaise: number;
  netTaxableRevenuePaise: number;
  gstCollectedPaise: number;
  recipeCogsPaise: number;
  wastageCostPaise: number;
  purchaseSpendPaise: number;
  grossProfitPaise: number;
  grossMarginPercent: number;
  netOperatingProfitPaise: number;
  netOperatingMarginPercent: number;
}

export interface ReportsAndGstPayload {
  summary: InvoiceReportSummary;
  dailyBreakdown: InvoiceDailyReportRow[];
  gstSlabs: GstRateSlabReportRow[];
  profitLoss: ProfitLossSummary;
  itemWiseSales: ItemWiseSalesReportRow[];
  orderTypeBreakdown: OrderTypeReportRow[];
  invoices: Invoice[];
}

// --- Online Order Management (Zomato, Swiggy, ONDC, Direct Website) ---
export type AggregatorChannel = 'zomato' | 'swiggy' | 'ondc' | 'direct';

export type SettlementStatus = 'pending' | 'reconciled' | 'discrepancy';

export type RiderStatus =
  | 'searching'
  | 'assigned'
  | 'arrived_at_outlet'
  | 'picked_up'
  | 'delivered';

export type ZomatoOrderStatus =
  | 'placed'
  | 'accepted'
  | 'preparing'
  | 'ready_for_pickup'
  | 'picked_up'
  | 'delivered'
  | 'rejected'
  | 'cancelled';

export interface ZomatoOrderItem {
  id: string;
  zomatoItemId: string;
  zomatoItemName: string;
  menuItemId: string | null;
  menuItemName: string | null;
  foodType: FoodType;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  specialInstructions?: string;
}

export interface ZomatoOrder {
  id: string;
  tenantId: string;
  channel?: AggregatorChannel;
  zomatoOrderId: string;
  displayOrderNumber: string;
  status: ZomatoOrderStatus;
  customerName: string;
  customerMobile: string;
  deliveryAddress: string;
  riderName: string | null;
  riderPhone: string | null;
  riderStatus?: RiderStatus;
  pickupOtp?: string | null;
  prepTimeMinutes: number;
  rejectionReason: string | null;
  kotId: string | null;
  kotNumber: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  subtotalPaise: number;
  packagingChargePaise: number;
  discountPaise: number;
  gstPaise: number;
  grandTotalPaise: number;
  commissionRateBps?: number;
  commissionPaise?: number;
  commissionGstPaise?: number;
  netPayoutPaise?: number;
  settlementStatus?: SettlementStatus;
  settledAmountPaise?: number | null;
  settlementReference?: string | null;
  settlementNote?: string | null;
  reconciledAt?: string | null;
  paymentType: 'prepaid' | 'cod';
  specialInstructions: string;
  items: ZomatoOrderItem[];
  placedAt: string;
  acceptedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  pickedUpAt: string | null;
  updatedAt: string;
}

export interface PayoutImportRowInput {
  orderRef: string;
  channel?: AggregatorChannel;
  settledAmountPaise: number;
  externalStatus?: string;
  settlementReference?: string;
}

export interface PayoutImportItemResult {
  orderRef: string;
  orderId: string | null;
  displayOrderNumber: string | null;
  outcome: 'matched' | 'discrepancy' | 'status_mismatch' | 'not_found';
  expectedNetPaise: number | null;
  settledAmountPaise: number;
  variancePaise: number | null;
  note: string;
}

export interface PayoutImportSummary {
  totalRows: number;
  matchedCount: number;
  discrepancyCount: number;
  statusMismatchCount: number;
  notFoundCount: number;
  totalSettledPaise: number;
  results: PayoutImportItemResult[];
}

export type OnlineOrder = ZomatoOrder;

export type ZomatoItemSyncStatus = 'synced' | 'disabled_timed' | 'disabled_manual' | 'removed_from_os';

export interface ZomatoMenuMapping {
  id: string;
  tenantId: string;
  menuItemId: string | null;
  menuItemNameSnapshot: string;
  zomatoItemId: string;
  zomatoItemName: string;
  zomatoCategoryName: string;
  zomatoPricePaise: number;
  channels?: AggregatorChannel[];
  channelPrices?: Partial<Record<AggregatorChannel, number>>;
  outOfStockReason?: 'manual' | 'timed' | 'removed_from_os' | 'inventory_depleted' | null;
  syncEnabled: boolean;
  zomatoAvailable: boolean;
  syncStatus: ZomatoItemSyncStatus;
  disabledUntil: string | null;
  lastSyncedAt: string;
  updatedAt: string;
}

export type OnlineMenuMapping = ZomatoMenuMapping;

export interface ZomatoSyncLog {
  id: string;
  tenantId: string;
  channel?: AggregatorChannel;
  direction: 'inbound_webhook' | 'outbound_sync';
  eventType: string;
  status: 'success' | 'failed';
  summary: string;
  payloadPreview: string;
  createdAt: string;
}

export interface OnlineChannelConfig {
  id: string;
  tenantId: string;
  channel: AggregatorChannel;
  label: string;
  isEnabled: boolean;
  outletOnline: boolean;
  externalStoreId: string;
  outletName: string;
  openTime: string;
  closeTime: string;
  enforceSchedule: boolean;
  defaultPrepTimeMinutes: number;
  commissionBps: number;
  packagingChargePaise: number;
  priceMarkupPercent: number;
  autoAcceptOrders: boolean;
  autoCreateKot: boolean;
  autoCreateInvoice: boolean;
  autoStockOutSync: boolean;
  apiCallbackUrl: string;
  hasWebhookSecret: boolean;
  maskedWebhookSecret: string;
  lastSyncAt: string | null;
  updatedAt: string;
}

export interface ChannelReconciliationSummary {
  channel: AggregatorChannel;
  label: string;
  ordersCount: number;
  grossSalesPaise: number;
  packagingPaise: number;
  discountsPaise: number;
  gstPaise: number;
  commissionPaise: number;
  commissionGstPaise: number;
  expectedNetPayoutPaise: number;
  settledAmountPaise: number;
  variancePaise: number;
  pendingCount: number;
  reconciledCount: number;
  discrepancyCount: number;
}

export interface ZomatoIntegrationConfig {
  id: string;
  tenantId: string;
  isEnabled: boolean;
  outletOnline: boolean;
  zomatoRestaurantId: string;
  zomatoOutletName: string;
  apiCallbackUrl: string;
  hasWebhookSecret: boolean;
  maskedWebhookSecret: string;
  autoAcceptOrders: boolean;
  defaultPrepTimeMinutes: number;
  autoCreateKot: boolean;
  autoCreateInvoice: boolean;
  lastSyncAt: string | null;
  updatedAt: string;
}

export interface ZomatoOverviewPayload {
  config: ZomatoIntegrationConfig;
  channels: OnlineChannelConfig[];
  orders: ZomatoOrder[];
  mappings: ZomatoMenuMapping[];
  syncLogs: ZomatoSyncLog[];
  reconciliation: ChannelReconciliationSummary[];
  webhookEndpointPath: string;
  webhookPaths: Record<AggregatorChannel, string>;
}

export type OnlineOrderOverviewPayload = ZomatoOverviewPayload;


