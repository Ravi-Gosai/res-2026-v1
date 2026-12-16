/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useState } from 'react';
import type {
  AuthUser,
  Invoice,
  RestaurantSettings,
  TenantSubscriptionSummary,
  ZomatoOrder,
} from '../shared/types.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { CategoriesPage } from './components/CategoriesPage.tsx';
import { DashboardPage } from './components/DashboardPage.tsx';
import { InventoryPage } from './components/InventoryPage.tsx';
import { InvoiceHistoryPage } from './components/InvoiceHistoryPage.tsx';
import { InvoiceModal } from './components/InvoiceModal.tsx';
import { KitchenManagementPage } from './components/KitchenManagementPage.tsx';
import { Layout, type NavSection } from './components/Layout.tsx';
import { MenuItemsPage } from './components/MenuItemsPage.tsx';
import { OwnerConsolePage } from './components/OwnerConsolePage.tsx';
import { PosBillingPage } from './components/PosBillingPage.tsx';
import { ReportsGstPage } from './components/ReportsGstPage.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';
import { TablesPage } from './components/TablesPage.tsx';
import { ToastContainer, type ToastMessage } from './components/Toast.tsx';
import { ZomatoIntegrationPage } from './components/ZomatoIntegrationPage.tsx';
import { api, ApiError, getApiToken, setApiToken, type AuthStatusResponse } from './services/api.ts';

function playIncomingOrderChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const tones = [880, 1174.66];
    tones.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.08, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.2);
    });
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore audio errors when browser blocks autoplay before interaction
  }
}

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspaceTitle, setWorkspaceTitle] = useState('RestaurantOS');
  const [subscriptionSummary, setSubscriptionSummary] =
    useState<TenantSubscriptionSummary | null>(null);
  const [activePage, setActivePage] = useState<NavSection>('dashboard');
  const [activeInvoice, setActiveInvoice] = useState<Invoice | null>(null);
  const [posResetSignal, setPosResetSignal] = useState(0);
  const [posSelectedTable, setPosSelectedTable] = useState<number | null | undefined>(undefined);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [prefillLoginEmail, setPrefillLoginEmail] = useState<string | undefined>(undefined);
  const [pendingZomatoOrders, setPendingZomatoOrders] = useState<ZomatoOrder[]>([]);
  const [zomatoRefreshSignal, setZomatoRefreshSignal] = useState(0);
  const [busyZomatoOrderId, setBusyZomatoOrderId] = useState<string | null>(null);

  const pushToast = useCallback((type: 'success' | 'error', text: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const handleSuccess = useCallback((msg: string) => pushToast('success', msg), [pushToast]);
  const handleError = useCallback((msg: string) => pushToast('error', msg), [pushToast]);

  const loadAuthStatus = useCallback(async () => {
    try {
      const status = await api.auth.status();
      setAuthStatus(status);
      setWorkspaceTitle(status.platformName);
    } catch {
      handleError('Failed to connect to RestaurantOS server.');
    }
  }, [handleError]);

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  const loadTenantContext = useCallback(async () => {
    try {
      const [settingsData, subSummary] = await Promise.all([
        api.settings.get(),
        api.subscription.me(),
      ]);
      setWorkspaceTitle(settingsData.settings.restaurantName);
      setSubscriptionSummary(subSummary);
    } catch {
      // Handled by view-level error handlers if needed
    }
  }, []);

  function handleAuthenticated(token: string, authedUser: AuthUser) {
    setApiToken(token);
    setUser(authedUser);
    setPrefillLoginEmail(undefined);
    void loadAuthStatus();
    if (authedUser.role === 'owner') {
      if (!window.location.pathname.toLowerCase().startsWith('/owner')) {
        window.history.replaceState({}, '', '/owner');
      }
      setWorkspaceTitle('Main Owner Dashboard');
      setSubscriptionSummary(null);
      setActivePage('owner-overview');
      return;
    }

    if (window.location.pathname.toLowerCase().startsWith('/owner')) {
      window.history.replaceState({}, '', '/');
    }
    setActivePage(authedUser.role === 'operator' ? 'billing' : 'dashboard');
    void loadTenantContext();
  }

  function handleSignOut() {
    setApiToken(null);
    setUser(null);
    setActiveInvoice(null);
    setSubscriptionSummary(null);
    setPendingZomatoOrders([]);
    void loadAuthStatus();
  }

  // Subscribe to real-time Zomato SSE stream for restaurant users
  useEffect(() => {
    if (!user || user.role === 'owner') {
      setPendingZomatoOrders([]);
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let activeController: AbortController | null = null;

    const loadInitialPending = async () => {
      try {
        const zOverview = await api.zomato.overview();
        if (!cancelled) {
          setPendingZomatoOrders(zOverview.orders.filter((o) => o.status === 'placed'));
        }
      } catch {
        // Ignore silent background fetch failure
      }
    };

    const connectStream = async () => {
      const token = getApiToken();
      if (!token || cancelled) return;

      activeController = new AbortController();
      try {
        const response = await fetch('/api/zomato/stream', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal: activeController.signal,
        });

        if (!response.ok || !response.body) {
          throw new Error(`Stream status ${response.status}`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let separatorIdx = buffer.indexOf('\n\n');
          while (separatorIdx !== -1) {
            const rawBlock = buffer.slice(0, separatorIdx);
            buffer = buffer.slice(separatorIdx + 2);
            separatorIdx = buffer.indexOf('\n\n');

            const lines = rawBlock.split('\n');
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of lines) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length === 0) continue;

            try {
              const parsed = JSON.parse(dataLines.join('\n')) as unknown;
              if (eventName === 'zomato:order_created' && parsed && typeof parsed === 'object') {
                const order = parsed as ZomatoOrder;
                setPendingZomatoOrders((prev) => {
                  const without = prev.filter((o) => o.id !== order.id);
                  return order.status === 'placed' ? [order, ...without] : without;
                });
                setZomatoRefreshSignal((n) => n + 1);
                if (order.status === 'placed') {
                  playIncomingOrderChime();
                  const chLabel =
                    order.channel === 'swiggy'
                      ? 'Swiggy'
                      : order.channel === 'ondc'
                        ? 'ONDC'
                        : order.channel === 'direct'
                          ? 'Direct'
                          : 'Zomato';
                  handleSuccess(`New ${chLabel} order ${order.displayOrderNumber} from ${order.customerName}!`);
                }
              } else if (eventName === 'zomato:order_updated' && parsed && typeof parsed === 'object') {
                const order = parsed as ZomatoOrder;
                setPendingZomatoOrders((prev) => {
                  const without = prev.filter((o) => o.id !== order.id);
                  return order.status === 'placed' ? [order, ...without] : without;
                });
                setZomatoRefreshSignal((n) => n + 1);
              } else if (
                eventName === 'zomato:menu_synced' ||
                eventName === 'zomato:config_updated'
              ) {
                setZomatoRefreshSignal((n) => n + 1);
              }
            } catch {
              // Ignore malformed SSE data frame
            }
          }
        }
      } catch {
        // Reconnect below if still active
      }

      if (!cancelled) {
        reconnectTimer = setTimeout(() => {
          void connectStream();
        }, 3000);
      }
    };

    void loadInitialPending();
    void connectStream();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (activeController) activeController.abort();
    };
  }, [user, handleSuccess]);

  async function handleQuickAcceptZomato(orderId: string, prepMins = 20) {
    setBusyZomatoOrderId(orderId);
    try {
      const res = await api.zomato.updateOrderStatus(orderId, {
        status: 'accepted',
        prepTimeMinutes: prepMins,
      });
      setPendingZomatoOrders((prev) => prev.filter((o) => o.id !== orderId));
      setZomatoRefreshSignal((n) => n + 1);
      const chLabel =
        res.order.channel === 'swiggy'
          ? 'Swiggy'
          : res.order.channel === 'ondc'
            ? 'ONDC'
            : res.order.channel === 'direct'
              ? 'Direct'
              : 'Zomato';
      handleSuccess(`${chLabel} order ${res.order.displayOrderNumber} accepted (${prepMins}m prep).`);
    } catch (err) {
      handleError(err instanceof ApiError ? err.message : 'Failed to accept online order.');
    } finally {
      setBusyZomatoOrderId(null);
    }
  }

  const handleZomatoOrdersUpdated = useCallback((orders: ZomatoOrder[]) => {
    const safeOrders = Array.isArray(orders) ? orders : [];
    setPendingZomatoOrders(safeOrders.filter((o) => o.status === 'placed'));
  }, []);

  async function handleQuickRejectZomato(orderId: string) {
    setBusyZomatoOrderId(orderId);
    try {
      const res = await api.zomato.updateOrderStatus(orderId, {
        status: 'rejected',
        rejectionReason: 'Item out of stock',
      });
      setPendingZomatoOrders((prev) => prev.filter((o) => o.id !== orderId));
      setZomatoRefreshSignal((n) => n + 1);
      const chLabel =
        res.order.channel === 'swiggy'
          ? 'Swiggy'
          : res.order.channel === 'ondc'
            ? 'ONDC'
            : res.order.channel === 'direct'
              ? 'Direct'
              : 'Zomato';
      handleSuccess(`${chLabel} order ${res.order.displayOrderNumber} rejected.`);
    } catch (err) {
      handleError(err instanceof ApiError ? err.message : 'Failed to reject online order.');
    } finally {
      setBusyZomatoOrderId(null);
    }
  }

  function handleInvoiceCreated(invoice: Invoice) {
    setActiveInvoice(invoice);
    handleSuccess(`Invoice ${invoice.invoiceNumber} finalized.`);
  }

  function handleCreateNewBillFromModal() {
    setActiveInvoice(null);
    setPosResetSignal((n) => n + 1);
    setActivePage('billing');
  }

  function handleSettingsUpdated(updated: RestaurantSettings) {
    setWorkspaceTitle(updated.restaurantName);
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm font-medium text-slate-600">Loading RestaurantOS...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen
          status={authStatus}
          initialEmail={prefillLoginEmail}
          onAuthenticated={handleAuthenticated}
        />
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const isOwner = user.role === 'owner';

  return (
    <>
      <Layout
        activePage={activePage}
        onNavigate={setActivePage}
        user={user}
        workspaceTitle={workspaceTitle}
        subscriptionSummary={subscriptionSummary}
        pendingZomatoOrders={!isOwner ? pendingZomatoOrders : []}
        busyZomatoOrderId={busyZomatoOrderId}
        onAcceptZomatoOrder={!isOwner ? (id, mins) => void handleQuickAcceptZomato(id, mins) : undefined}
        onRejectZomatoOrder={!isOwner ? (id) => void handleQuickRejectZomato(id) : undefined}
        onSignOut={handleSignOut}
      >
        {isOwner &&
          (activePage === 'owner-overview' ||
            activePage === 'owner-restaurants' ||
            activePage === 'owner-plans') && (
            <OwnerConsolePage
              section={activePage}
              onNavigate={(sec) => setActivePage(sec)}
              onSwitchToUserSignIn={(email) => {
                window.history.pushState({}, '', '/');
                setPrefillLoginEmail(email);
                handleSignOut();
              }}
              onSuccess={handleSuccess}
              onError={handleError}
            />
          )}

        {!isOwner && activePage === 'dashboard' && (
          <DashboardPage
            onNavigatePos={() => setActivePage('billing')}
            onNavigateHistory={() => setActivePage('history')}
            onViewInvoice={(inv) => setActiveInvoice(inv)}
            onError={handleError}
          />
        )}

        {!isOwner && activePage === 'categories' && user.role === 'admin' && (
          <CategoriesPage onSuccess={handleSuccess} onError={handleError} />
        )}

        {!isOwner && activePage === 'menu-items' && user.role === 'admin' && (
          <MenuItemsPage onSuccess={handleSuccess} onError={handleError} />
        )}

        {!isOwner && activePage === 'billing' && (
          <PosBillingPage
            userRole={user.role}
            subscriptionSummary={subscriptionSummary}
            onSubscriptionActivated={(summary) => setSubscriptionSummary(summary)}
            onRefreshSubscription={() => void loadTenantContext()}
            onInvoiceCreated={handleInvoiceCreated}
            onSuccess={handleSuccess}
            onError={handleError}
            resetSignal={posResetSignal}
            initialTableNumber={posSelectedTable}
            onOpenFloorPlan={() => setActivePage('tables')}
          />
        )}

        {!isOwner && activePage === 'tables' && (
          <TablesPage
            userRole={user.role}
            workspaceTitle={workspaceTitle}
            onOpenTableInPos={(tableNumber) => {
              setPosSelectedTable(tableNumber);
              setActivePage('billing');
            }}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}

        {!isOwner && activePage === 'kitchen' && (
          <KitchenManagementPage
            userRole={user.role}
            workspaceTitle={workspaceTitle}
            defaultEmail={user.email}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}

        {!isOwner && activePage === 'zomato' && (
          <ZomatoIntegrationPage
            userRole={user.role}
            refreshSignal={zomatoRefreshSignal}
            onNavigateMenu={user.role === 'admin' ? () => setActivePage('menu-items') : undefined}
            onViewInvoice={(inv) => setActiveInvoice(inv)}
            onOrdersUpdated={handleZomatoOrdersUpdated}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}

        {!isOwner && activePage === 'inventory' && user.role === 'admin' && (
          <InventoryPage
            userRole={user.role}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}

        {!isOwner && activePage === 'reports' && user.role === 'admin' && (
          <ReportsGstPage
            restaurantName={workspaceTitle}
            onViewInvoice={(inv) => setActiveInvoice(inv)}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}

        {!isOwner && activePage === 'history' && (
          <InvoiceHistoryPage
            onViewInvoice={(inv) => setActiveInvoice(inv)}
            onError={handleError}
          />
        )}

        {!isOwner && activePage === 'settings' && user.role === 'admin' && (
          <SettingsPage
            currentUser={user}
            subscriptionSummary={subscriptionSummary}
            onSubscriptionActivated={(summary) => setSubscriptionSummary(summary)}
            onSuccess={handleSuccess}
            onError={handleError}
            onSettingsUpdated={handleSettingsUpdated}
          />
        )}
      </Layout>

      <InvoiceModal
        invoice={activeInvoice}
        onClose={() => setActiveInvoice(null)}
        onCreateNewBill={activePage === 'billing' ? handleCreateNewBillFromModal : undefined}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </>
  );
}
