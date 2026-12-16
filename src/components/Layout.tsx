import {
  AlertTriangle,
  BarChart3,
  BellRing,
  Boxes,
  Building2,
  ChefHat,
  ChevronDown,
  ChevronRight,
  CreditCard,
  FolderTree,
  History,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  Receipt,
  Settings,
  ShoppingBag,
  Store,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { formatINR } from '../../shared/money.ts';
import type { AuthUser, TenantSubscriptionSummary, ZomatoOrder } from '../../shared/types.ts';

export type NavSection =
  | 'owner-overview'
  | 'owner-restaurants'
  | 'owner-plans'
  | 'dashboard'
  | 'categories'
  | 'menu-items'
  | 'billing'
  | 'tables'
  | 'kitchen'
  | 'zomato'
  | 'inventory'
  | 'reports'
  | 'history'
  | 'settings';

interface LayoutProps {
  activePage: NavSection;
  onNavigate: (page: NavSection) => void;
  user: AuthUser;
  workspaceTitle: string;
  subscriptionSummary?: TenantSubscriptionSummary | null;
  canClaimOwner?: boolean;
  onOpenClaimOwner?: () => void;
  pendingZomatoOrders?: ZomatoOrder[];
  busyZomatoOrderId?: string | null;
  onAcceptZomatoOrder?: (orderId: string, prepMins?: number) => void;
  onRejectZomatoOrder?: (orderId: string) => void;
  onSignOut: () => void;
  children: ReactNode;
}

const PAGE_TITLES: Record<NavSection, string> = {
  'owner-overview': 'Main Owner Dashboard',
  'owner-restaurants': 'Restaurants & Users',
  'owner-plans': 'Subscription Plans',
  dashboard: 'Dashboard',
  categories: 'Menu Management / Categories',
  'menu-items': 'Menu Management / Menu Items',
  billing: 'Billing / POS',
  tables: 'Tables & Floor',
  kitchen: 'Kitchen & KOT',
  zomato: 'Online Orders & Sync',
  inventory: 'Inventory & Recipes',
  reports: 'Reports & GST',
  history: 'Order & Invoice History',
  settings: 'Settings',
};

export function Layout({
  activePage,
  onNavigate,
  user,
  workspaceTitle,
  subscriptionSummary,
  canClaimOwner,
  onOpenClaimOwner,
  pendingZomatoOrders = [],
  busyZomatoOrderId,
  onAcceptZomatoOrder,
  onRejectZomatoOrder,
  onSignOut,
  children,
}: LayoutProps) {
  const [menuExpanded, setMenuExpanded] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const isOwner = user.role === 'owner';
  const isAdmin = user.role === 'admin';
  const subStatus = subscriptionSummary?.effectiveStatus;
  const isSubBlocked =
    !isOwner &&
    subscriptionSummary &&
    subStatus !== 'active' &&
    subStatus !== 'trial';

  function handleNav(page: NavSection) {
    onNavigate(page);
    setMobileNavOpen(false);
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200 select-none">
      {/* Sidebar Brand */}
      <div className="h-16 px-5 flex items-center gap-3 border-b border-slate-800 shrink-0">
        <div className="w-8 h-8 rounded-md bg-blue-600 flex items-center justify-center shrink-0">
          <Store className="w-4 h-4 text-white" />
        </div>
        <span className="font-display text-base font-bold text-white tracking-tight truncate">
          RestaurantOS
        </span>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1 text-sm">
        {isOwner ? (
          <>
            <button
              type="button"
              onClick={() => handleNav('owner-overview')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                activePage === 'owner-overview'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <LayoutDashboard className="w-4 h-4 shrink-0" />
              <span className="truncate">Main Owner Dashboard</span>
            </button>

            <button
              type="button"
              onClick={() => handleNav('owner-restaurants')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                activePage === 'owner-restaurants'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Building2 className="w-4 h-4 shrink-0" />
              <span className="truncate">Restaurants &amp; Users</span>
            </button>

            <button
              type="button"
              onClick={() => handleNav('owner-plans')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                activePage === 'owner-plans'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <CreditCard className="w-4 h-4 shrink-0" />
              <span className="truncate">Subscription Plans</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => handleNav('dashboard')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                activePage === 'dashboard'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <LayoutDashboard className="w-4 h-4 shrink-0" />
              <span className="truncate">Dashboard</span>
            </button>

            {isAdmin && (
              <div>
                <button
                  type="button"
                  onClick={() => setMenuExpanded((v) => !v)}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-md font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                >
                  <span className="flex items-center gap-3 truncate">
                    <UtensilsCrossed className="w-4 h-4 shrink-0" />
                    <span className="truncate">Menu Management</span>
                  </span>
                  {menuExpanded ? (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {menuExpanded && (
                  <div className="mt-1 pl-4 space-y-1">
                    <button
                      type="button"
                      onClick={() => handleNav('categories')}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs font-medium transition-colors ${
                        activePage === 'categories'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      <FolderTree className="w-3.5 h-3.5 shrink-0" />
                      <span>Categories</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNav('menu-items')}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs font-medium transition-colors ${
                        activePage === 'menu-items'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      <UtensilsCrossed className="w-3.5 h-3.5 shrink-0" />
                      <span>Menu Items</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => handleNav('billing')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                activePage === 'billing'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span className="truncate">Billing / POS</span>
            </button>

            <button
              type="button"
              onClick={() => handleNav('tables')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                activePage === 'tables'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-4 h-4 shrink-0" />
              <span className="truncate">Tables &amp; Floor</span>
            </button>

            <button
              type="button"
              onClick={() => handleNav('kitchen')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                activePage === 'kitchen'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <ChefHat className="w-4 h-4 shrink-0" />
              <span className="truncate">Kitchen &amp; KOT</span>
            </button>

            <button
              type="button"
              onClick={() => handleNav('zomato')}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md font-medium transition-colors ${
                activePage === 'zomato'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 truncate">
                <ShoppingBag className="w-4 h-4 shrink-0" />
                <span className="truncate">Online Orders</span>
              </span>
              {pendingZomatoOrders.length > 0 && (
                <span className="text-xs font-mono font-bold text-amber-400 tabular-nums shrink-0">
                  {pendingZomatoOrders.length}
                </span>
              )}
            </button>

            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => handleNav('inventory')}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                    activePage === 'inventory'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Boxes className="w-4 h-4 shrink-0" />
                  <span className="truncate">Inventory</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleNav('reports')}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                    activePage === 'reports'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <BarChart3 className="w-4 h-4 shrink-0" />
                  <span className="truncate">Reports &amp; GST</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => handleNav('history')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                activePage === 'history'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <History className="w-4 h-4 shrink-0" />
              <span className="truncate">Order &amp; Invoice History</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => handleNav('settings')}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md font-medium transition-colors ${
                  activePage === 'settings'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Settings className="w-4 h-4 shrink-0" />
                <span className="truncate">Settings</span>
              </button>
            )}
          </>
        )}
      </nav>

      {/* Outlet / Owner Footer */}
      <div className="p-4 border-t border-slate-800 text-xs">
        <div className="font-semibold text-white truncate">{workspaceTitle}</div>
        <div className="mt-0.5 text-slate-400 truncate">
          {user.name} ·{' '}
          {user.role === 'owner'
            ? 'Platform / POS Owner'
            : user.role === 'admin'
              ? 'Restaurant Admin'
              : 'Operator'}
        </div>
        {!isOwner && subscriptionSummary?.subscription && (
          <div className="mt-2 pt-2 border-t border-slate-800 text-[11px] text-slate-400">
            {subscriptionSummary.subscription.planNameSnapshot} ·{' '}
            <span
              className={
                subStatus === 'active' || subStatus === 'trial'
                  ? 'text-emerald-400'
                  : 'text-red-400'
              }
            >
              {subStatus === 'expired'
                ? 'INACTIVE (EXPIRED)'
                : subStatus === 'suspended'
                  ? 'SUSPENDED'
                  : subStatus?.toUpperCase()}
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={onSignOut}
          className="mt-3 w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 no-print">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] h-full z-10">
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-4 right-3 p-1.5 text-slate-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on left, primary action on right */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-3 sm:gap-6 shrink-0 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-medium text-slate-500 truncate">
              <span>{workspaceTitle}</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="text-slate-900 font-semibold">{PAGE_TITLES[activePage]}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!isOwner && activePage !== 'billing' && (
              <button
                type="button"
                onClick={() => handleNav('billing')}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                Open POS Billing
              </button>
            )}
            {isOwner && activePage !== 'owner-restaurants' && (
              <button
                type="button"
                onClick={() => handleNav('owner-restaurants')}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                Manage Restaurants
              </button>
            )}
          </div>
        </header>

        {/* Subscription Expired / Suspended Banner for Restaurant Users */}
        {isSubBlocked && (
          <div className="no-print bg-red-50 border-b border-red-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-red-800">
            <div className="flex items-center gap-3">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>
                {subStatus === 'suspended'
                  ? 'This restaurant workspace is currently suspended. Creating new bills or editing the menu is paused until reactivated by the platform owner.'
                  : 'Account inactive: your monthly subscription has expired. Creating new orders is paused until you pay your subscription inside Billing / POS.'}
              </span>
            </div>
            {subStatus !== 'suspended' && activePage !== 'billing' && (
              <button
                type="button"
                onClick={() => handleNav('billing')}
                className="px-3.5 py-1.5 bg-red-700 hover:bg-red-800 text-white text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Pay Subscription in POS
              </button>
            )}
          </div>
        )}

        {/* Initial Claim Owner Banner (Only shown when no Platform Owner exists yet) */}
        {canClaimOwner && onOpenClaimOwner && (
          <div className="no-print bg-blue-50 border-b border-blue-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-blue-900">
            <span>
              You are currently signed in as a <strong>Restaurant Admin</strong>. No Main POS Owner
              account exists yet — switch this account to open the{' '}
              <strong>Main Owner Dashboard</strong>.
            </span>
            <button
              type="button"
              onClick={onOpenClaimOwner}
              className="px-3.5 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Open Main Owner Dashboard
            </button>
          </div>
        )}

        {/* Live Incoming Online Order Alert Bar */}
        {!isOwner && pendingZomatoOrders.length > 0 && (
          <div className="no-print bg-white border-b border-slate-200 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-slate-900">
            {(() => {
              const latest = pendingZomatoOrders[0];
              const totalItems = latest.items.reduce((acc, item) => acc + item.quantity, 0);
              const isBusy = busyZomatoOrderId === latest.id;
              const ch = latest.channel ?? 'zomato';
              const channelLabel =
                ch === 'swiggy'
                  ? 'Swiggy'
                  : ch === 'ondc'
                    ? 'ONDC'
                    : ch === 'direct'
                      ? 'Direct'
                      : 'Zomato';
              return (
                <>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <BellRing className="w-4 h-4 text-amber-600 shrink-0" />
                    <div className="truncate">
                      <span className="font-semibold text-slate-900">
                        New {channelLabel} {latest.displayOrderNumber}
                      </span>{' '}
                      <span className="text-slate-500">
                        · {latest.customerName} · {totalItems} item(s) ·{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {formatINR(latest.grandTotalPaise)}
                        </span>
                      </span>
                      {pendingZomatoOrders.length > 1 && (
                        <span className="ml-2 text-xs font-medium text-amber-700">
                          (+{pendingZomatoOrders.length - 1} more)
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onAcceptZomatoOrder && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onAcceptZomatoOrder(latest.id, latest.prepTimeMinutes || 20)}
                        className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        Accept ({latest.prepTimeMinutes || 20}m)
                      </button>
                    )}
                    {onRejectZomatoOrder && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onRejectZomatoOrder(latest.id)}
                        className="px-3.5 py-1.5 bg-white border border-slate-200 hover:bg-red-50 disabled:opacity-50 text-red-700 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        Reject
                      </button>
                    )}
                    {activePage !== 'zomato' && (
                      <button
                        type="button"
                        onClick={() => handleNav('zomato')}
                        className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        Open Orders
                      </button>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 overflow-x-hidden">{children}</main>
      </div>
    </div>
  );
}
