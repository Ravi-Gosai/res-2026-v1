import type {
  AggregatorChannel,
  AuditLog,
  AuthUser,
  CreateInvoicePayload,
  CreateKotPayload,
  DashboardSummary,
  DiningArea,
  FoodType,
  InventoryOverview,
  InventoryUnit,
  Invoice,
  InvoiceListReport,
  KitchenStation,
  KotOrder,
  KotStatus,
  MenuCategory,
  MenuItem,
  MenuItemRecipe,
  OnlineChannelConfig,
  OwnerOverview,
  OwnerPasswordResetNotice,
  PayoutImportRowInput,
  PayoutImportSummary,
  PurchaseRecord,
  RawMaterial,
  RecipeIngredient,
  ReportsAndGstPayload,
  RestaurantSettings,
  RestaurantTenant,
  RiderStatus,
  SaveTableOrderPayload,
  StockMovement,
  StockMovementType,
  SubscriptionPaymentMethod,
  SubscriptionPlan,
  SubscriptionStatus,
  Supplier,
  TableFloorStatus,
  TableSummary,
  TaxRate,
  TenantSubscription,
  TenantSubscriptionSummary,
  UserRole,
  ZomatoIntegrationConfig,
  ZomatoMenuMapping,
  ZomatoOrder,
  ZomatoOrderStatus,
  ZomatoOverviewPayload,
} from '../../shared/types.ts';

let authToken: string | null = null;

export function setApiToken(token: string | null): void {
  authToken = token;
}

export function getApiToken(): string | null {
  return authToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers ?? {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('Accept', 'application/json');
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (res.ok) {
        throw new ApiError('Server returned an unexpected response. Please refresh.', 502);
      }
      json = {};
    }
  }
  if (!res.ok) {
    const msg = typeof json.message === 'string' ? json.message : `Request failed (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return json as T;
}

export interface AuthStatusResponse {
  initialized: boolean;
  hasAnyUsers: boolean;
  envPasscodeConfigured: boolean;
  platformName: string;
}

export const api = {
  auth: {
    status: () => request<AuthStatusResponse>('/api/auth/status'),
    setup: (payload: { name: string; email: string; password: string }) =>
      request<{ token: string; user: AuthUser }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    login: (payload: { email: string; password: string; portal?: 'owner' | 'restaurant' }) =>
      request<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    plans: async () => {
      const res = await request<{ data: SubscriptionPlan[] }>('/api/auth/plans');
      return res.data;
    },
    signup: (payload: {
      restaurantName: string;
      name: string;
      email: string;
      password: string;
      mobile?: string;
      address?: string;
      planId?: string;
    }) =>
      request<{ token: string; user: AuthUser }>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    claimOwner: (password: string) =>
      request<{ token: string; user: AuthUser }>('/api/auth/claim-owner', {
        method: 'POST',
        body: JSON.stringify({ password }),
      }),
    forgotPassword: (email: string) =>
      request<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
    resetPassword: (payload: { email: string; resetCode: string; newPassword: string }) =>
      request<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    me: () => request<{ user: AuthUser }>('/api/auth/me'),
  },

  owner: {
    createOwner: async (payload: { name: string; email: string; password: string }) => {
      const res = await request<{ data: AuthUser }>('/api/owner/owners', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    overview: async () => {
      const res = await request<{ data: OwnerOverview }>('/api/owner/overview');
      return res.data;
    },
    listPlans: async () => {
      const res = await request<{ data: SubscriptionPlan[] }>('/api/owner/plans');
      return res.data;
    },
    createPlan: async (payload: {
      name: string;
      description: string;
      monthlyPricePaise: number;
      maxMenuItems: number | null;
      maxOperators: number | null;
    }) => {
      const res = await request<{ data: SubscriptionPlan }>('/api/owner/plans', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    updatePlan: async (
      id: string,
      payload: {
        name: string;
        description: string;
        monthlyPricePaise: number;
        maxMenuItems: number | null;
        maxOperators: number | null;
        isActive: boolean;
      }
    ) => {
      const res = await request<{ data: SubscriptionPlan }>(
        `/api/owner/plans/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    createRestaurant: async (payload: {
      restaurantName: string;
      ownerName: string;
      address: string;
      mobile: string;
      gstin: string;
      invoicePrefix: string;
      adminName: string;
      adminEmail: string;
      adminPassword: string;
      planId: string;
      subscriptionStatus: 'active' | 'trial';
      billingMonths: number;
      paymentMethod: SubscriptionPaymentMethod;
    }) => {
      const res = await request<{
        data: { restaurant: RestaurantTenant; subscription: TenantSubscription; user: AuthUser };
      }>('/api/owner/restaurants', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    toggleRestaurantStatus: async (tenantId: string, isActive: boolean) => {
      const res = await request<{ data: RestaurantTenant }>(
        `/api/owner/restaurants/${encodeURIComponent(tenantId)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive }),
        }
      );
      return res.data;
    },
    createRestaurantUser: async (
      tenantId: string,
      payload: { name: string; email: string; password: string; role: 'admin' | 'operator' }
    ) => {
      const res = await request<{ data: AuthUser }>(
        `/api/owner/restaurants/${encodeURIComponent(tenantId)}/users`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    toggleRestaurantUserStatus: async (tenantId: string, userId: string, isActive: boolean) => {
      const res = await request<{ data: AuthUser }>(
        `/api/owner/restaurants/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(userId)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive }),
        }
      );
      return res.data;
    },
    resetUserPassword: async (
      tenantId: string,
      userId: string,
      payload: { newPassword?: string; generateTemp?: boolean }
    ) => {
      const res = await request<{
        data: { userId: string; email: string; temporaryPassword: string };
      }>(
        `/api/owner/restaurants/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(userId)}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    generateResetCode: async (tenantId: string, userId: string) => {
      const res = await request<{ data: OwnerPasswordResetNotice }>(
        `/api/owner/restaurants/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(userId)}/reset-code`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        }
      );
      return res.data;
    },
    updateSubscription: async (
      tenantId: string,
      payload: {
        planId: string;
        status: SubscriptionStatus;
        billingMonths: number;
        paymentMethod: SubscriptionPaymentMethod;
        note: string;
      }
    ) => {
      const res = await request<{ data: TenantSubscription }>(
        `/api/owner/restaurants/${encodeURIComponent(tenantId)}/subscription`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
  },

  subscription: {
    me: async () => {
      const res = await request<{ data: TenantSubscriptionSummary }>('/api/subscription/me');
      return res.data;
    },
    plans: async () => {
      const res = await request<{ data: SubscriptionPlan[] }>('/api/subscription/plans');
      return res.data;
    },
    pay: async (payload: {
      planId: string;
      billingMonths: number;
      paymentMethod: SubscriptionPaymentMethod;
      paymentReference: string;
      idempotencyKey: string;
    }) => {
      const res = await request<{ data: TenantSubscriptionSummary }>('/api/subscription/pay', {
        method: 'POST',
        headers: {
          'X-Idempotency-Key': payload.idempotencyKey,
        },
        body: JSON.stringify(payload),
      });
      return res.data;
    },
  },

  dashboard: {
    get: async (params?: { fromDate?: string; toDate?: string }) => {
      const qs = new URLSearchParams();
      if (params?.fromDate) qs.set('fromDate', params.fromDate);
      if (params?.toDate) qs.set('toDate', params.toDate);
      qs.set('tzOffsetMinutes', String(new Date().getTimezoneOffset()));
      const res = await request<{ data: DashboardSummary }>(`/api/dashboard?${qs.toString()}`);
      return res.data;
    },
  },

  categories: {
    list: async (activeOnly = false) => {
      const res = await request<{ data: MenuCategory[] }>(
        `/api/categories${activeOnly ? '?activeOnly=true' : ''}`
      );
      return res.data;
    },
    create: async (payload: {
      name: string;
      description: string;
      displayOrder: number;
      isActive: boolean;
    }) => {
      const res = await request<{ data: MenuCategory }>('/api/categories', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    update: async (
      id: string,
      payload: {
        name: string;
        description: string;
        displayOrder: number;
        isActive: boolean;
      }
    ) => {
      const res = await request<{ data: MenuCategory }>(`/api/categories/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    toggleStatus: async (id: string, isActive: boolean) => {
      const res = await request<{ data: MenuCategory }>(
        `/api/categories/${encodeURIComponent(id)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive }),
        }
      );
      return res.data;
    },
    remove: (id: string) =>
      request<{ ok: boolean }>(`/api/categories/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
  },

  menuItems: {
    list: async (activeOnly = false) => {
      const res = await request<{ data?: MenuItem[] }>(
        `/api/menu-items${activeOnly ? '?activeOnly=true' : ''}`
      );
      return Array.isArray(res?.data) ? res.data : [];
    },
    create: async (payload: {
      categoryId: string;
      kitchenStationId?: string | null;
      name: string;
      description: string;
      pricePaise: number;
      gstInclusive?: boolean;
      foodType: FoodType;
      imageUrl: string | null;
      isAvailable: boolean;
      isActive: boolean;
    }) => {
      const res = await request<{ data: MenuItem }>('/api/menu-items', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    update: async (
      id: string,
      payload: {
        categoryId: string;
        kitchenStationId?: string | null;
        name: string;
        description: string;
        pricePaise: number;
        gstInclusive?: boolean;
        foodType: FoodType;
        imageUrl: string | null;
        isAvailable: boolean;
        isActive: boolean;
      }
    ) => {
      const res = await request<{ data: MenuItem }>(`/api/menu-items/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    bulkSetGstMode: async (gstInclusive: boolean) => {
      const res = await request<{
        data: { settings: RestaurantSettings | undefined; updatedCount: number };
      }>('/api/menu-items/gst-mode', {
        method: 'PATCH',
        body: JSON.stringify({ gstInclusive }),
      });
      return res.data;
    },
    patchStatus: async (
      id: string,
      payload: {
        isActive?: boolean;
        isAvailable?: boolean;
        disabledUntil?: string | null;
        disabledReason?: string | null;
      }
    ) => {
      const res = await request<{ data: MenuItem }>(
        `/api/menu-items/${encodeURIComponent(id)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    remove: (id: string) =>
      request<{ ok: boolean }>(`/api/menu-items/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
  },

  tables: {
    list: async () => {
      const res = await request<{ data: TableSummary[] }>('/api/tables');
      return res.data;
    },
    listWithAreas: async () => {
      const res = await request<{ data: TableSummary[]; areas?: DiningArea[] }>('/api/tables');
      return {
        tables: Array.isArray(res.data) ? res.data : [],
        areas: Array.isArray(res.areas) ? res.areas : [],
      };
    },
    save: async (tableNumber: number, payload: SaveTableOrderPayload) => {
      const res = await request<{ data: TableSummary }>(`/api/tables/${tableNumber}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    setStatus: async (tableNumber: number, floorStatus: TableFloorStatus) => {
      const res = await request<{ data: TableSummary }>(`/api/tables/${tableNumber}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ floorStatus }),
      });
      return res.data;
    },
    updateMeta: async (
      tableNumber: number,
      payload: { code?: string; areaId?: string; seats?: number }
    ) => {
      const res = await request<{ data: TableSummary }>(`/api/tables/${tableNumber}/meta`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    createTable: async (payload: { areaId: string; code?: string; seats?: number }) => {
      return request<{ data: TableSummary; tables: TableSummary[]; areas: DiningArea[] }>(
        '/api/tables',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
    },
    removeTable: async (tableNumber: number) => {
      return request<{ tables: TableSummary[]; areas: DiningArea[] }>(
        `/api/tables/config/${tableNumber}`,
        {
          method: 'DELETE',
        }
      );
    },
    createArea: async (payload: {
      name: string;
      prefix?: string;
      initialTablesCount?: number;
    }) => {
      return request<{ data: DiningArea; tables: TableSummary[]; areas: DiningArea[] }>(
        '/api/tables/areas',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
    },
    updateArea: async (areaId: string, payload: { name?: string; prefix?: string }) => {
      return request<{ data: DiningArea; tables: TableSummary[]; areas: DiningArea[] }>(
        `/api/tables/areas/${encodeURIComponent(areaId)}`,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );
    },
    deleteArea: async (areaId: string) => {
      return request<{ tables: TableSummary[]; areas: DiningArea[] }>(
        `/api/tables/areas/${encodeURIComponent(areaId)}`,
        {
          method: 'DELETE',
        }
      );
    },
    clear: async (tableNumber: number) => {
      const res = await request<{ data: TableSummary }>(`/api/tables/${tableNumber}`, {
        method: 'DELETE',
      });
      return res.data;
    },
  },

  invoices: {
    list: async (params?: { q?: string; date?: string; paymentMethod?: string }) => {
      const qs = new URLSearchParams();
      if (params?.q) qs.set('q', params.q);
      if (params?.date) qs.set('date', params.date);
      if (params?.paymentMethod && params.paymentMethod !== 'all') {
        qs.set('paymentMethod', params.paymentMethod);
      }
      qs.set('tzOffsetMinutes', String(new Date().getTimezoneOffset()));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const res = await request<{ data: Invoice[] }>(`/api/invoices${suffix}`);
      return res.data;
    },
    listWithReport: async (params?: {
      q?: string;
      date?: string;
      fromDate?: string;
      toDate?: string;
      paymentMethod?: string;
      orderType?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.q) qs.set('q', params.q);
      if (params?.date) qs.set('date', params.date);
      if (params?.fromDate) qs.set('fromDate', params.fromDate);
      if (params?.toDate) qs.set('toDate', params.toDate);
      if (params?.paymentMethod && params.paymentMethod !== 'all') {
        qs.set('paymentMethod', params.paymentMethod);
      }
      if (params?.orderType && params.orderType !== 'all') {
        qs.set('orderType', params.orderType);
      }
      qs.set('tzOffsetMinutes', String(new Date().getTimezoneOffset()));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const res = await request<{ data: Invoice[]; report: InvoiceListReport }>(
        `/api/invoices${suffix}`
      );
      return { invoices: res.data, report: res.report };
    },
    get: async (id: string) => {
      const res = await request<{ data: Invoice }>(`/api/invoices/${encodeURIComponent(id)}`);
      return res.data;
    },
    create: async (payload: CreateInvoicePayload) => {
      const res = await request<{ data: Invoice; deduplicated?: boolean }>('/api/invoices', {
        method: 'POST',
        headers: {
          'X-Idempotency-Key': payload.idempotencyKey,
        },
        body: JSON.stringify(payload),
      });
      return res.data;
    },
  },

  settings: {
    get: async () => {
      const res = await request<{
        data: { settings: RestaurantSettings; taxRates: TaxRate[] };
      }>('/api/settings');
      return res.data;
    },
    update: async (
      payload: Omit<RestaurantSettings, 'id' | 'tenantId' | 'updatedAt'> & {
        applyGstInclusiveToAllItems?: boolean;
      }
    ) => {
      const res = await request<{ data: RestaurantSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    updateTableCount: async (tableCount: number) => {
      const res = await request<{ data: { tableCount: number; tables: TableSummary[] } }>(
        '/api/settings/table-count',
        {
          method: 'PATCH',
          body: JSON.stringify({ tableCount }),
        }
      );
      return res.data;
    },
    createTaxRate: async (payload: { name: string; ratePercent: number }) => {
      const res = await request<{ data: TaxRate }>('/api/tax-rates', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
  },

  users: {
    list: async () => {
      const res = await request<{ data: AuthUser[] }>('/api/users');
      return res.data;
    },
    create: async (payload: { name: string; email: string; password: string; role: UserRole }) => {
      const res = await request<{ data: AuthUser }>('/api/users', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    toggleStatus: async (id: string, isActive: boolean) => {
      const res = await request<{ data: AuthUser }>(
        `/api/users/${encodeURIComponent(id)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive }),
        }
      );
      return res.data;
    },
    resetPassword: async (id: string, newPassword: string) => {
      return request<{ message: string }>(`/api/users/${encodeURIComponent(id)}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
    },
  },

  auditLogs: {
    list: async () => {
      const res = await request<{ data: AuditLog[] }>('/api/audit-logs');
      return res.data;
    },
  },

  uploads: {
    uploadImage: async (dataUrl: string) => {
      return request<{ url: string }>('/api/uploads', {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      });
    },
  },

  kitchen: {
    stations: async () => {
      const res = await request<{ data: KitchenStation[] }>('/api/kitchen/stations');
      return res.data;
    },
    createStation: async (payload: { name: string; description: string }) => {
      const res = await request<{ data: KitchenStation }>('/api/kitchen/stations', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    updateStation: async (
      id: string,
      payload: { name?: string; description?: string; isActive?: boolean }
    ) => {
      const res = await request<{ data: KitchenStation }>(
        `/api/kitchen/stations/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    listKots: async () => {
      const res = await request<{ data: { stations: KitchenStation[]; kots: KotOrder[] } }>(
        '/api/kitchen/kots'
      );
      return res.data;
    },
    createKot: async (payload: CreateKotPayload) => {
      const res = await request<{ data: KotOrder }>('/api/kitchen/kots', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    updateKotStatus: async (id: string, status: KotStatus) => {
      const res = await request<{ data: KotOrder }>(
        `/api/kitchen/kots/${encodeURIComponent(id)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        }
      );
      return res.data;
    },
  },

  inventory: {
    overview: async () => {
      const res = await request<{ data: InventoryOverview }>('/api/inventory/overview');
      return res.data;
    },
    createMaterial: async (payload: {
      name: string;
      sku?: string;
      category?: string;
      unit: InventoryUnit;
      currentStock: number;
      reorderLevel: number;
      avgUnitCostPaise: number;
    }) => {
      const res = await request<{ data: RawMaterial }>('/api/inventory/materials', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    updateMaterial: async (
      id: string,
      payload: {
        name?: string;
        sku?: string;
        category?: string;
        unit?: InventoryUnit;
        reorderLevel?: number;
        avgUnitCostPaise?: number;
      }
    ) => {
      const res = await request<{ data: RawMaterial }>(
        `/api/inventory/materials/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    adjustMaterial: async (
      id: string,
      payload: { quantityDelta: number; movementType: StockMovementType; notes?: string }
    ) => {
      const res = await request<{ data: { material: RawMaterial; movement: StockMovement } }>(
        `/api/inventory/materials/${encodeURIComponent(id)}/adjust`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    saveRecipe: async (menuItemId: string, ingredients: RecipeIngredient[]) => {
      const res = await request<{ data: MenuItemRecipe | null }>(
        `/api/inventory/recipes/${encodeURIComponent(menuItemId)}`,
        {
          method: 'PUT',
          body: JSON.stringify({ ingredients }),
        }
      );
      return res.data;
    },
    createSupplier: async (payload: {
      name: string;
      contactName: string;
      phone: string;
      gstin: string;
      address: string;
    }) => {
      const res = await request<{ data: Supplier }>('/api/inventory/suppliers', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    createPurchase: async (payload: {
      supplierId: string;
      supplierInvoiceRef?: string;
      purchaseDate?: string;
      notes?: string;
      items: Array<{
        rawMaterialId: string;
        quantity: number;
        unitCostPaise: number;
      }>;
    }) => {
      const res = await request<{ data: PurchaseRecord }>('/api/inventory/purchases', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
  },

  reports: {
    gstAndPl: async (params?: { fromDate?: string; toDate?: string }) => {
      const qs = new URLSearchParams();
      if (params?.fromDate) qs.set('fromDate', params.fromDate);
      if (params?.toDate) qs.set('toDate', params.toDate);
      qs.set('tzOffsetMinutes', String(new Date().getTimezoneOffset()));
      const res = await request<{ data: ReportsAndGstPayload }>(
        `/api/reports/gst-pl?${qs.toString()}`
      );
      return res.data;
    },
  },

  zomato: {
    overview: async () => {
      const res = await request<{ data?: ZomatoOverviewPayload }>('/api/zomato/overview');
      if (!res?.data) {
        throw new ApiError('Online order data is unavailable. Please refresh.', 502);
      }
      return {
        ...res.data,
        channels: Array.isArray(res.data.channels) ? res.data.channels : [],
        reconciliation: Array.isArray(res.data.reconciliation) ? res.data.reconciliation : [],
        orders: Array.isArray(res.data.orders) ? res.data.orders : [],
        mappings: Array.isArray(res.data.mappings) ? res.data.mappings : [],
        syncLogs: Array.isArray(res.data.syncLogs) ? res.data.syncLogs : [],
      };
    },
    updateConfig: async (payload: {
      isEnabled?: boolean;
      outletOnline?: boolean;
      zomatoRestaurantId?: string;
      zomatoOutletName?: string;
      apiCallbackUrl?: string;
      autoAcceptOrders?: boolean;
      defaultPrepTimeMinutes?: number;
      autoCreateKot?: boolean;
      autoCreateInvoice?: boolean;
    }) => {
      const res = await request<{ data: ZomatoIntegrationConfig }>('/api/zomato/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    updateChannel: async (
      channel: AggregatorChannel,
      payload: Partial<
        Omit<
          OnlineChannelConfig,
          'id' | 'tenantId' | 'channel' | 'label' | 'hasWebhookSecret' | 'maskedWebhookSecret' | 'lastSyncAt' | 'updatedAt'
        >
      >
    ) => {
      const res = await request<{ data: OnlineChannelConfig }>(
        `/api/online-orders/channels/${encodeURIComponent(channel)}`,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    rotateSecret: async () => {
      const res = await request<{
        data: { config: ZomatoIntegrationConfig; newWebhookSecret: string };
      }>('/api/zomato/config/rotate-secret', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      return res.data;
    },
    rotateChannelSecret: async (channel: AggregatorChannel) => {
      const res = await request<{
        data: { channel: OnlineChannelConfig; newWebhookSecret: string };
      }>(`/api/online-orders/channels/${encodeURIComponent(channel)}/rotate-secret`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      return res.data;
    },
    bulkPushMenu: async (payload: {
      channels: AggregatorChannel[];
      priceMarkupPercent?: number;
      syncAvailability?: boolean;
    }) => {
      const res = await request<{
        data: { updatedCount: number; channels: AggregatorChannel[] };
      }>('/api/online-orders/menu/bulk-push', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    syncInventory: async () => {
      const res = await request<{
        data: { pausedCount: number; restoredCount: number };
      }>('/api/online-orders/inventory-sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      return res.data;
    },
    reconcileOrder: async (
      orderId: string,
      payload: { settledAmountPaise: number; settlementReference?: string }
    ) => {
      const res = await request<{ data: ZomatoOrder }>(
        `/api/online-orders/orders/${encodeURIComponent(orderId)}/reconcile`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    bulkToggleAvailability: async (payload: {
      available: boolean;
      categoryId?: string;
      categoryName?: string;
      itemIds?: string[];
      disabledUntil?: string | null;
      reason?: string | null;
    }) => {
      const res = await request<{
        data: { updatedCount: number; updatedMenuItemIds: string[]; updatedMappingIds: string[] };
      }>('/api/online-orders/menu/bulk-availability', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    importPayoutSheet: async (rows: PayoutImportRowInput[]) => {
      const res = await request<{ data: PayoutImportSummary }>('/api/online-orders/reconcile/import', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      return res.data;
    },
    updateRiderStatus: async (
      orderId: string,
      payload: { riderStatus: RiderStatus; riderName?: string; riderPhone?: string }
    ) => {
      const res = await request<{ data: ZomatoOrder }>(
        `/api/online-orders/orders/${encodeURIComponent(orderId)}/rider`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    autoMapMenu: async () => {
      const res = await request<{
        data: { createdCount: number; mappings: ZomatoMenuMapping[] };
      }>('/api/zomato/mappings/auto-map', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      return res.data;
    },
    createMapping: async (payload: {
      menuItemId: string | null;
      zomatoItemId: string;
      zomatoItemName: string;
      zomatoCategoryName: string;
      zomatoPricePaise: number;
      syncEnabled: boolean;
    }) => {
      const res = await request<{ data: ZomatoMenuMapping }>('/api/zomato/mappings', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    updateMapping: async (
      id: string,
      payload: {
        menuItemId?: string | null;
        zomatoItemId?: string;
        zomatoItemName?: string;
        zomatoCategoryName?: string;
        zomatoPricePaise?: number;
        syncEnabled?: boolean;
      }
    ) => {
      const res = await request<{ data: ZomatoMenuMapping }>(
        `/api/zomato/mappings/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    deleteMapping: (id: string) =>
      request<{ ok: boolean }>(`/api/zomato/mappings/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    syncMappingAvailability: async (
      id: string,
      payload: { available: boolean; disabledUntil?: string | null; reason?: string }
    ) => {
      const res = await request<{ data: ZomatoMenuMapping }>(
        `/api/zomato/mappings/${encodeURIComponent(id)}/sync-availability`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      return res.data;
    },
    updateOrderStatus: async (
      id: string,
      payload: {
        status: ZomatoOrderStatus;
        prepTimeMinutes?: number;
        rejectionReason?: string;
      }
    ) => {
      const res = await request<{
        data: { order: ZomatoOrder; kot: unknown; invoice: unknown };
      }>(`/api/zomato/orders/${encodeURIComponent(id)}/status`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },
    simulateOrder: async (payload?: {
      channel?: AggregatorChannel;
      customerName?: string;
      customerMobile?: string;
      deliveryAddress?: string;
      paymentType?: 'prepaid' | 'cod';
      specialInstructions?: string;
      items?: Array<{
        zomatoItemId?: string;
        name: string;
        quantity: number;
        unitPricePaise?: number;
      }>;
    }) => {
      const res = await request<{ data: ZomatoOrder }>('/api/zomato/orders/simulate', {
        method: 'POST',
        body: JSON.stringify(payload ?? {}),
      });
      return res.data;
    },
  },
};
