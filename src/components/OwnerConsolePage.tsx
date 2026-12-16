import {
  Building2,
  CalendarClock,
  Copy,
  CreditCard,
  Edit2,
  IndianRupee,
  KeyRound,
  LogIn,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatINR, paiseToRupeeString, rupeesToPaise } from '../../shared/money.ts';
import type {
  AuthUser,
  OwnerOverview,
  SubscriptionPaymentMethod,
  SubscriptionPlan,
  SubscriptionStatus,
  TenantAccountSummary,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';

interface OwnerConsolePageProps {
  section: 'owner-overview' | 'owner-restaurants' | 'owner-plans';
  onNavigate: (section: 'owner-overview' | 'owner-restaurants' | 'owner-plans') => void;
  onSwitchToUserSignIn?: (email: string) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

function StatusLabel({ status }: { status: SubscriptionStatus | 'none' }) {
  const styles: Record<string, string> = {
    active: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    trial: 'border-blue-200 bg-blue-50 text-blue-700',
    expired: 'border-red-200 bg-red-50 text-red-700',
    suspended: 'border-amber-200 bg-amber-50 text-amber-800',
    none: 'border-slate-200 bg-slate-100 text-slate-600',
  };
  const labels: Record<string, string> = {
    active: 'Active',
    trial: 'Trial',
    expired: 'Expired',
    suspended: 'Suspended',
    none: 'No Plan',
  };
  return (
    <span
      className={`inline-block text-xs font-semibold px-2.5 py-0.5 rounded border ${
        styles[status] ?? styles.none
      }`}
    >
      {labels[status] ?? 'Unknown'}
    </span>
  );
}

export function OwnerConsolePage({
  section,
  onNavigate,
  onSwitchToUserSignIn,
  onSuccess,
  onError,
}: OwnerConsolePageProps) {
  const [overview, setOverview] = useState<OwnerOverview | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal: Create Restaurant + Admin User + Monthly Plan
  const [createRestOpen, setCreateRestOpen] = useState(false);
  const [restName, setRestName] = useState('');
  const [restOwnerName, setRestOwnerName] = useState('');
  const [restMobile, setRestMobile] = useState('');
  const [restAddress, setRestAddress] = useState('');
  const [restGstin, setRestGstin] = useState('');
  const [restPrefix, setRestPrefix] = useState('INV');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [subStatus, setSubStatus] = useState<'active' | 'trial'>('active');
  const [billingMonths, setBillingMonths] = useState('1');
  const [subPaymentMethod, setSubPaymentMethod] = useState<SubscriptionPaymentMethod>('upi');
  const [savingRest, setSavingRest] = useState(false);

  // Modal: Add User to Restaurant
  const [userModalTenant, setUserModalTenant] = useState<TenantAccountSummary | null>(null);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<'admin' | 'operator'>('admin');
  const [savingUser, setSavingUser] = useState(false);

  // Modal: Assign / Renew Monthly Subscription
  const [subModalTenant, setSubModalTenant] = useState<TenantAccountSummary | null>(null);
  const [editSubPlanId, setEditSubPlanId] = useState('');
  const [editSubStatus, setEditSubStatus] = useState<SubscriptionStatus>('active');
  const [editSubMonths, setEditSubMonths] = useState('1');
  const [editSubMethod, setEditSubMethod] = useState<SubscriptionPaymentMethod>('upi');
  const [editSubNote, setEditSubNote] = useState('');
  const [savingSub, setSavingSub] = useState(false);

  // Modal: Create / Edit Subscription Plan
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlan | null>(null);
  const [planName, setPlanName] = useState('');
  const [planDesc, setPlanDesc] = useState('');
  const [planPriceRupees, setPlanPriceRupees] = useState('');
  const [planMaxItems, setPlanMaxItems] = useState('');
  const [planMaxUsers, setPlanMaxUsers] = useState('');
  const [planActive, setPlanActive] = useState(true);
  const [savingPlan, setSavingPlan] = useState(false);

  // Modal: Create New Platform Owner
  const [ownerModalOpen, setOwnerModalOpen] = useState(false);
  const [newOwnerName, setNewOwnerName] = useState('');
  const [newOwnerEmail, setNewOwnerEmail] = useState('');
  const [newOwnerPassword, setNewOwnerPassword] = useState('');
  const [savingOwner, setSavingOwner] = useState(false);

  // Modal: Reset Restaurant User Password / Reset Code
  const [resetModal, setResetModal] = useState<{
    tenantId: string;
    restaurantName: string;
    user: AuthUser;
  } | null>(null);
  const [resetCustomPassword, setResetCustomPassword] = useState('');
  const [resetResultTempPw, setResetResultTempPw] = useState<string | null>(null);
  const [resetResultCode, setResetResultCode] = useState<string | null>(null);
  const [resettingPw, setResettingPw] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, planList] = await Promise.all([api.owner.overview(), api.owner.listPlans()]);
      setOverview(ov);
      setPlans(planList);
      if (!selectedPlanId && planList.length > 0) {
        const firstActive = planList.find((p) => p.isActive) ?? planList[0];
        setSelectedPlanId(firstActive.id);
      }
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to load owner console.');
    } finally {
      setLoading(false);
    }
  }, [onError, selectedPlanId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function openCreateRestaurant() {
    setRestName('');
    setRestOwnerName('');
    setRestMobile('');
    setRestAddress('');
    setRestGstin('');
    setRestPrefix('INV');
    setAdminEmail('');
    setAdminPassword('');
    const firstActive = plans.find((p) => p.isActive) ?? plans[0];
    setSelectedPlanId(firstActive?.id ?? '');
    setSubStatus('active');
    setBillingMonths('1');
    setSubPaymentMethod('upi');
    setCreateRestOpen(true);
  }

  async function handleCreateRestaurant(e: FormEvent) {
    e.preventDefault();
    setSavingRest(true);
    try {
      await api.owner.createRestaurant({
        restaurantName: restName.trim(),
        ownerName: restOwnerName.trim(),
        address: restAddress.trim(),
        mobile: restMobile.trim(),
        gstin: restGstin.trim().toUpperCase(),
        invoicePrefix: restPrefix.trim().toUpperCase() || 'INV',
        adminName: restOwnerName.trim(),
        adminEmail: adminEmail.trim(),
        adminPassword,
        planId: selectedPlanId,
        subscriptionStatus: subStatus,
        billingMonths: Math.max(1, parseInt(billingMonths, 10) || 1),
        paymentMethod: subPaymentMethod,
      });
      onSuccess(`Created restaurant "${restName.trim()}" and its isolated admin account.`);
      setCreateRestOpen(false);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to create restaurant.');
    } finally {
      setSavingRest(false);
    }
  }

  async function handleToggleRestaurant(t: TenantAccountSummary) {
    try {
      await api.owner.toggleRestaurantStatus(t.restaurant.id, !t.restaurant.isActive);
      onSuccess(
        `"${t.restaurant.name}" is now ${!t.restaurant.isActive ? 'active' : 'suspended'}.`
      );
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update restaurant status.');
    }
  }

  function openAddUser(t: TenantAccountSummary) {
    setUserModalTenant(t);
    setNewUserName('');
    setNewUserEmail('');
    setNewUserPassword('');
    setNewUserRole('admin');
  }

  async function handleAddUser(e: FormEvent) {
    e.preventDefault();
    if (!userModalTenant) return;
    setSavingUser(true);
    try {
      await api.owner.createRestaurantUser(userModalTenant.restaurant.id, {
        name: newUserName.trim(),
        email: newUserEmail.trim(),
        password: newUserPassword,
        role: newUserRole,
      });
      onSuccess(`Added ${newUserRole} account for "${userModalTenant.restaurant.name}".`);
      setUserModalTenant(null);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to add restaurant user.');
    } finally {
      setSavingUser(false);
    }
  }

  async function handleToggleUser(tenantId: string, userId: string, currentActive: boolean) {
    try {
      await api.owner.toggleRestaurantUserStatus(tenantId, userId, !currentActive);
      onSuccess(`User account ${!currentActive ? 'activated' : 'deactivated'}.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update user status.');
    }
  }

  function openResetModal(tenantId: string, restaurantName: string, user: AuthUser) {
    setResetModal({ tenantId, restaurantName, user });
    setResetCustomPassword('');
    setResetResultTempPw(null);
    setResetResultCode(null);
  }

  async function handleOwnerResetPassword(generateTemp: boolean) {
    if (!resetModal || resettingPw) return;
    if (!generateTemp && resetCustomPassword.length < 6) {
      onError('New password must be at least 6 characters.');
      return;
    }
    setResettingPw(true);
    try {
      const result = await api.owner.resetUserPassword(resetModal.tenantId, resetModal.user.id, {
        newPassword: generateTemp ? undefined : resetCustomPassword,
        generateTemp,
      });
      setResetResultTempPw(result.temporaryPassword);
      setResetResultCode(null);
      setResetCustomPassword('');
      onSuccess(`Password updated for ${result.email}.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to reset user password.');
    } finally {
      setResettingPw(false);
    }
  }

  async function handleOwnerGenerateCode() {
    if (!resetModal || resettingPw) return;
    setResettingPw(true);
    try {
      const notice = await api.owner.generateResetCode(resetModal.tenantId, resetModal.user.id);
      setResetResultCode(notice.resetCode);
      setResetResultTempPw(null);
      onSuccess(`Generated 15-minute reset code for ${notice.email}.`);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to generate reset code.');
    } finally {
      setResettingPw(false);
    }
  }

  function openSubscriptionModal(t: TenantAccountSummary) {
    setSubModalTenant(t);
    setEditSubPlanId(t.subscription?.planId ?? plans[0]?.id ?? '');
    setEditSubStatus(t.subscription?.status ?? 'active');
    setEditSubMonths('1');
    setEditSubMethod('upi');
    setEditSubNote('');
  }

  async function handleSaveSubscription(e: FormEvent) {
    e.preventDefault();
    if (!subModalTenant) return;
    setSavingSub(true);
    try {
      await api.owner.updateSubscription(subModalTenant.restaurant.id, {
        planId: editSubPlanId,
        status: editSubStatus,
        billingMonths: Math.max(1, parseInt(editSubMonths, 10) || 1),
        paymentMethod: editSubMethod,
        note: editSubNote.trim(),
      });
      onSuccess(`Updated monthly subscription for "${subModalTenant.restaurant.name}".`);
      setSubModalTenant(null);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update subscription.');
    } finally {
      setSavingSub(false);
    }
  }

  function openPlanModal(plan?: SubscriptionPlan) {
    if (plan) {
      setEditingPlan(plan);
      setPlanName(plan.name);
      setPlanDesc(plan.description);
      setPlanPriceRupees(paiseToRupeeString(plan.monthlyPricePaise));
      setPlanMaxItems(plan.maxMenuItems !== null ? String(plan.maxMenuItems) : '');
      setPlanMaxUsers(plan.maxOperators !== null ? String(plan.maxOperators) : '');
      setPlanActive(plan.isActive);
    } else {
      setEditingPlan(null);
      setPlanName('');
      setPlanDesc('');
      setPlanPriceRupees('');
      setPlanMaxItems('');
      setPlanMaxUsers('');
      setPlanActive(true);
    }
    setPlanModalOpen(true);
  }

  async function handleSavePlan(e: FormEvent) {
    e.preventDefault();
    setSavingPlan(true);
    try {
      const payload = {
        name: planName.trim(),
        description: planDesc.trim(),
        monthlyPricePaise: rupeesToPaise(planPriceRupees),
        maxMenuItems: planMaxItems.trim() ? Math.max(1, parseInt(planMaxItems, 10)) : null,
        maxOperators: planMaxUsers.trim() ? Math.max(1, parseInt(planMaxUsers, 10)) : null,
        isActive: planActive,
      };
      if (editingPlan) {
        await api.owner.updatePlan(editingPlan.id, payload);
        onSuccess(`Updated plan "${payload.name}".`);
      } else {
        await api.owner.createPlan(payload);
        onSuccess(`Created monthly plan "${payload.name}".`);
      }
      setPlanModalOpen(false);
      await loadData();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to save plan.');
    } finally {
      setSavingPlan(false);
    }
  }

  async function handleCreatePlatformOwner(e: FormEvent) {
    e.preventDefault();
    setSavingOwner(true);
    try {
      const created = await api.owner.createOwner({
        name: newOwnerName.trim(),
        email: newOwnerEmail.trim(),
        password: newOwnerPassword,
      });
      onSuccess(`Created Platform Owner account (${created.email}).`);
      setOwnerModalOpen(false);
      setNewOwnerName('');
      setNewOwnerEmail('');
      setNewOwnerPassword('');
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to create Platform Owner account.');
    } finally {
      setSavingOwner(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {section === 'owner-overview'
              ? 'Main Owner Dashboard'
              : section === 'owner-restaurants'
                ? 'Restaurants & User Accounts'
                : 'Monthly Subscription Plans'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {section === 'owner-overview'
              ? 'Monitor onboarded restaurants, isolated user accounts, and monthly subscription revenue.'
              : section === 'owner-restaurants'
                ? 'Create separate restaurants, assign dedicated login users, and manage their monthly subscriptions.'
                : 'Configure monthly subscription tiers, pricing, and item/user quotas.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setNewOwnerName('');
              setNewOwnerEmail('');
              setNewOwnerPassword('');
              setOwnerModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-semibold rounded-md transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            Add Platform Owner
          </button>

          {section === 'owner-plans' ? (
            <button
              type="button"
              onClick={() => openPlanModal()}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-md transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Create Monthly Plan
            </button>
          ) : (
            <button
              type="button"
              onClick={openCreateRestaurant}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-md transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Create Restaurant &amp; User
            </button>
          )}
        </div>
      </div>

      {loading || !overview ? (
        <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="p-5 h-28 space-y-3">
              <div className="h-3.5 w-24 bg-slate-100 rounded" />
              <div className="h-7 w-20 bg-slate-100 rounded" />
            </div>
          ))}
        </div>
      ) : section === 'owner-overview' ? (
        <>
          {/* 4 KPI Cards */}
          <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Total Restaurants</span>
                <Building2 className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-3 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {overview.totalRestaurants}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {overview.activeSubscriptions} active · {overview.trialSubscriptions} trial
              </div>
            </div>

            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Monthly Recurring Revenue</span>
                <IndianRupee className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-3 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(overview.monthlyRecurringRevenuePaise)}
              </div>
              <div className="mt-1 text-xs text-slate-500">Active monthly plans</div>
            </div>

            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Restaurant Users</span>
                <Users className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-3 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {overview.totalTenantUsers}
              </div>
              <div className="mt-1 text-xs text-slate-500">Isolated per restaurant</div>
            </div>

            <div className="p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Expired / Suspended</span>
                <CalendarClock className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-3 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {overview.inactiveOrExpired}
              </div>
              <div className="mt-1 text-xs text-slate-500">Require plan renewal</div>
            </div>
          </div>

          {/* Restaurant Directory Summary */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Restaurants &amp; Active Subscriptions
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('owner-restaurants')}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                Manage All Restaurants →
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                    <th className="py-3 px-5">Restaurant</th>
                    <th className="py-3 px-4">Monthly Plan</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Renews / Ends</th>
                    <th className="py-3 px-4 text-right">Users</th>
                    <th className="py-3 px-4 text-right">Menu Items</th>
                    <th className="py-3 px-5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.restaurants.map((t) => (
                    <tr key={t.restaurant.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-5">
                        <div className="font-semibold text-slate-900">{t.restaurant.name}</div>
                        <div className="text-xs text-slate-500">{t.restaurant.ownerName}</div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="font-medium text-slate-900">
                          {t.subscription?.planNameSnapshot ?? 'Unassigned'}
                        </div>
                        {t.subscription && (
                          <div className="font-mono text-slate-500">
                            {formatINR(t.subscription.monthlyPricePaise)} / mo
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <StatusLabel status={t.effectiveStatus} />
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {t.subscription
                          ? new Date(t.subscription.endsAt).toLocaleDateString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            })
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {t.users.length}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {t.menuItemCount}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openSubscriptionModal(t)}
                          className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                        >
                          Manage Plan
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Subscription Payment Ledger */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Recent Subscription Payments
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                    <th className="py-3 px-5">Date</th>
                    <th className="py-3 px-4">Restaurant</th>
                    <th className="py-3 px-4">Plan</th>
                    <th className="py-3 px-4 text-right">Months</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.recentPayments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 px-5 font-mono text-xs text-slate-500 whitespace-nowrap">
                        {new Date(p.createdAt).toLocaleDateString('en-IN')}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">{p.restaurantName}</td>
                      <td className="py-3 px-4 text-xs text-slate-700">{p.planName}</td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {p.billingMonths}
                      </td>
                      <td className="py-3 px-4 text-xs uppercase text-slate-600">
                        {p.paymentMethod.replace('_', ' ')}
                      </td>
                      <td className="py-3 px-5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(p.amountPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : section === 'owner-restaurants' ? (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 space-y-1">
              <div>
                <span className="font-semibold text-slate-900">Restaurant Sign-In URL:</span>{' '}
                <span className="font-mono text-slate-800">{`${window.location.origin}/admin`}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900">Restaurant Sign-Up URL:</span>{' '}
                <span className="font-mono text-slate-800">{`${window.location.origin}/signup`}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(`${window.location.origin}/admin`);
                  onSuccess('Copied Restaurant Sign-In URL.');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Login URL
              </button>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(`${window.location.origin}/signup`);
                  onSuccess('Copied Restaurant Sign-Up URL.');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Sign-Up URL
              </button>
            </div>
          </div>

          {overview.pendingPasswordResets && overview.pendingPasswordResets.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-amber-950 font-display text-sm font-bold">
                  <KeyRound className="w-4 h-4 text-amber-700" />
                  Pending Forgot-Password Requests ({overview.pendingPasswordResets.length})
                </div>
                <span className="text-[11px] text-amber-800">
                  Share this 6-digit code with the restaurant user to let them set a new password.
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {overview.pendingPasswordResets.map((req) => (
                  <div
                    key={req.id}
                    className="bg-white border border-amber-200 rounded-md px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {req.restaurantName} · {req.userName}
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 truncate">
                        {req.email}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Expires at{' '}
                        {new Date(req.expiresAt).toLocaleTimeString('en-IN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-base font-bold tracking-widest text-slate-900 bg-slate-100 px-2.5 py-1 rounded border border-slate-200">
                        {req.resetCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(req.resetCode);
                          onSuccess(`Copied reset code for ${req.email}.`);
                        }}
                        className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded hover:bg-slate-50"
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {overview.restaurants.map((t) => (
            <div
              key={t.restaurant.id}
              className="bg-white border border-slate-200 rounded-lg overflow-hidden"
            >
              {/* Restaurant Header Row */}
              <div className="p-5 flex flex-wrap items-start justify-between gap-4 border-b border-slate-100">
                <div>
                  <div className="flex items-center gap-3 flex-wrap">
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      {t.restaurant.name}
                    </h2>
                    <StatusLabel status={t.effectiveStatus} />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Owner: {t.restaurant.ownerName} · {t.restaurant.email} · {t.restaurant.mobile || 'No phone'}
                  </p>
                  {t.restaurant.address && (
                    <p className="mt-0.5 text-xs text-slate-500">{t.restaurant.address}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openSubscriptionModal(t)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Subscription / Renew
                  </button>
                  <button
                    type="button"
                    onClick={() => openAddUser(t)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Add User
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleRestaurant(t)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md border ${
                      t.restaurant.isActive
                        ? 'border-red-200 text-red-700 bg-white hover:bg-red-50'
                        : 'border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                    }`}
                  >
                    {t.restaurant.isActive ? 'Suspend Outlet' : 'Activate Outlet'}
                  </button>
                </div>
              </div>

              {/* Subscription & Data Isolation Metrics Strip */}
              <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="flex flex-wrap items-center gap-4 text-slate-600">
                  <span>
                    Plan:{' '}
                    <strong className="text-slate-900">
                      {t.subscription?.planNameSnapshot ?? 'None'}
                    </strong>
                    {t.subscription && (
                      <span className="font-mono ml-1">
                        ({formatINR(t.subscription.monthlyPricePaise)}/mo)
                      </span>
                    )}
                  </span>
                  <span>·</span>
                  <span>
                    Valid until:{' '}
                    <strong className="font-mono text-slate-900">
                      {t.subscription
                        ? new Date(t.subscription.endsAt).toLocaleDateString('en-IN')
                        : '—'}
                    </strong>
                  </span>
                  <span>·</span>
                  <span className="font-mono">
                    {t.categoryCount} categories · {t.menuItemCount} items · {t.invoiceCount} bills
                  </span>
                </div>
                <div className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Isolated Workspace
                </div>
              </div>

              {/* Assigned Users */}
              <div className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="text-xs font-semibold text-slate-600">
                    Assigned Restaurant Users ({t.users.length})
                  </h3>
                  <span className="text-[11px] text-slate-400">
                    Passwords are encrypted (one-way hashed). Use Reset Password if forgotten.
                  </span>
                </div>
                {t.users.length === 0 ? (
                  <div className="text-xs text-slate-500 flex items-center justify-between bg-slate-50 border border-slate-200 rounded-md px-4 py-3">
                    <span>
                      No login users created for this restaurant yet. Add a user so this restaurant
                      can sign in and manage its own menu and billing.
                    </span>
                    <button
                      type="button"
                      onClick={() => openAddUser(t)}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700 ml-4 whitespace-nowrap"
                    >
                      + Create User
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-md">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-left font-semibold text-slate-600">
                          <th className="py-2 px-3.5">User Name</th>
                          <th className="py-2 px-3.5">Login Email</th>
                          <th className="py-2 px-3.5">Role</th>
                          <th className="py-2 px-3.5">Status</th>
                          <th className="py-2 px-3.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {t.users.map((u) => (
                          <tr key={u.id}>
                            <td className="py-2 px-3.5 font-medium text-slate-900">{u.name}</td>
                            <td className="py-2 px-3.5 font-mono text-slate-600">{u.email}</td>
                            <td className="py-2 px-3.5 capitalize text-slate-700">
                              {u.role === 'admin' ? 'Restaurant Admin' : 'Billing Operator'}
                            </td>
                            <td className="py-2 px-3.5">
                              {!u.isActive ? (
                                <span className="text-slate-500">Deactivated</span>
                              ) : t.effectiveStatus === 'expired' || t.effectiveStatus === 'none' ? (
                                <span className="text-red-700 font-medium">
                                  Inactive (Subscription Expired)
                                </span>
                              ) : t.effectiveStatus === 'suspended' ? (
                                <span className="text-red-700 font-medium">
                                  Inactive (Outlet Suspended)
                                </span>
                              ) : (
                                <span className="text-emerald-700 font-medium">Active</span>
                              )}
                            </td>
                            <td className="py-2 px-3.5 text-right whitespace-nowrap space-x-3">
                              {onSwitchToUserSignIn && u.isActive && (
                                <button
                                  type="button"
                                  onClick={() => onSwitchToUserSignIn(u.email)}
                                  className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-900"
                                >
                                  <LogIn className="w-3 h-3" />
                                  Sign In Page
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openResetModal(t.restaurant.id, t.restaurant.name, u)}
                                className="inline-flex items-center gap-1 font-semibold text-amber-700 hover:text-amber-800"
                              >
                                <KeyRound className="w-3 h-3" />
                                Reset Password
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleUser(t.restaurant.id, u.id, u.isActive)}
                                className="font-semibold text-blue-600 hover:text-blue-700"
                              >
                                {u.isActive ? 'Deactivate' : 'Activate'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        /* Subscription Plans Grid */
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {plans.map((plan) => (
            <div
              key={plan.id}
              className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h2 className="font-display text-lg font-bold text-slate-900">{plan.name}</h2>
                  <span
                    className={`text-xs font-semibold px-2 py-0.5 rounded border ${
                      plan.isActive
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-slate-100 text-slate-500'
                    }`}
                  >
                    {plan.isActive ? 'Active' : 'Archived'}
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-1">
                  <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatINR(plan.monthlyPricePaise)}
                  </span>
                  <span className="text-xs text-slate-500">/ month</span>
                </div>
                <p className="mt-3 text-xs text-slate-600 leading-relaxed">{plan.description}</p>

                <div className="mt-5 pt-4 border-t border-slate-100 space-y-2 text-xs text-slate-700">
                  <div className="flex justify-between">
                    <span>Menu Items Limit</span>
                    <span className="font-mono font-semibold">
                      {plan.maxMenuItems === null ? 'Unlimited' : plan.maxMenuItems}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Users / Operators Limit</span>
                    <span className="font-mono font-semibold">
                      {plan.maxOperators === null ? 'Unlimited' : plan.maxOperators}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => openPlanModal(plan)}
                className="mt-6 w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded-md hover:bg-slate-100"
              >
                <Edit2 className="w-3.5 h-3.5" />
                Edit Monthly Plan
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Modal: Create Restaurant + Admin User + Monthly Plan */}
      {createRestOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden my-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                Create Restaurant, User Account &amp; Monthly Plan
              </h2>
              <button
                type="button"
                onClick={() => setCreateRestOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateRestaurant} className="p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Restaurant Name
                  </label>
                  <input
                    type="text"
                    required
                    value={restName}
                    onChange={(e) => setRestName(e.target.value)}
                    placeholder="e.g., Royal Biryani House"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Restaurant Manager Name
                  </label>
                  <input
                    type="text"
                    required
                    value={restOwnerName}
                    onChange={(e) => setRestOwnerName(e.target.value)}
                    placeholder="e.g., Karan Malhotra"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={restMobile}
                    onChange={(e) => setRestMobile(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Invoice Prefix
                    </label>
                    <input
                      type="text"
                      value={restPrefix}
                      onChange={(e) => setRestPrefix(e.target.value.toUpperCase())}
                      placeholder="RBH"
                      className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      GSTIN (Optional)
                    </label>
                    <input
                      type="text"
                      value={restGstin}
                      onChange={(e) => setRestGstin(e.target.value.toUpperCase())}
                      placeholder="27AABCU..."
                      className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                  <input
                    type="text"
                    value={restAddress}
                    onChange={(e) => setRestAddress(e.target.value)}
                    placeholder="Street, City, State, PIN"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200">
                <h3 className="text-xs font-bold text-slate-800 mb-3">
                  Isolated Restaurant Login User
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Login Email
                    </label>
                    <input
                      type="email"
                      required
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      placeholder="manager@royalbiryani.in"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Initial Password (min 6 chars)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Create login password"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200">
                <h3 className="text-xs font-bold text-slate-800 mb-3">
                  Monthly Subscription Assignment
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Monthly Plan
                    </label>
                    <select
                      required
                      value={selectedPlanId}
                      onChange={(e) => setSelectedPlanId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                    >
                      {plans
                        .filter((p) => p.isActive)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} — {formatINR(p.monthlyPricePaise)}/mo
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                      <select
                        value={subStatus}
                        onChange={(e) => setSubStatus(e.target.value as 'active' | 'trial')}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                      >
                        <option value="active">Active (Paid)</option>
                        <option value="trial">Trial</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Months</label>
                      <select
                        value={billingMonths}
                        onChange={(e) => setBillingMonths(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                      >
                        <option value="1">1 Month</option>
                        <option value="3">3 Months</option>
                        <option value="6">6 Months</option>
                        <option value="12">12 Months</option>
                      </select>
                    </div>
                  </div>
                  {subStatus === 'active' && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Subscription Payment Method
                      </label>
                      <select
                        value={subPaymentMethod}
                        onChange={(e) =>
                          setSubPaymentMethod(e.target.value as SubscriptionPaymentMethod)
                        }
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                      >
                        <option value="upi">UPI</option>
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="card">Card</option>
                        <option value="cash">Cash</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setCreateRestOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRest}
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingRest ? 'Creating...' : 'Create Restaurant & User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add User to Existing Restaurant */}
      {userModalTenant && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                Add User · {userModalTenant.restaurant.name}
              </h2>
              <button
                type="button"
                onClick={() => setUserModalTenant(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddUser} className="p-6 space-y-4">
              <p className="text-xs text-slate-600">
                This user will only have access to{' '}
                <strong>{userModalTenant.restaurant.name}</strong>&apos;s menu and billing data.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Login Email</label>
                <input
                  type="email"
                  required
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Password (min 6 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as 'admin' | 'operator')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="admin">Restaurant Admin (Menu, Billing &amp; Settings)</option>
                  <option value="operator">Billing Operator (POS &amp; Invoices Only)</option>
                </select>
              </div>
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setUserModalTenant(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingUser ? 'Adding...' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Assign / Renew Monthly Subscription */}
      {subModalTenant && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-blue-600" />
                Subscription · {subModalTenant.restaurant.name}
              </h2>
              <button
                type="button"
                onClick={() => setSubModalTenant(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSubscription} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Monthly Plan</label>
                <select
                  value={editSubPlanId}
                  onChange={(e) => setEditSubPlanId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatINR(p.monthlyPricePaise)}/mo
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={editSubStatus}
                    onChange={(e) => setEditSubStatus(e.target.value as SubscriptionStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="trial">Trial</option>
                    <option value="suspended">Suspended</option>
                    <option value="expired">Expired</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Extend / Term
                  </label>
                  <select
                    value={editSubMonths}
                    onChange={(e) => setEditSubMonths(e.target.value)}
                    disabled={editSubStatus === 'suspended' || editSubStatus === 'expired'}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                  >
                    <option value="1">1 Month</option>
                    <option value="3">3 Months</option>
                    <option value="6">6 Months</option>
                    <option value="12">12 Months</option>
                  </select>
                </div>
              </div>
              {editSubStatus === 'active' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={editSubMethod}
                    onChange={(e) => setEditSubMethod(e.target.value as SubscriptionPaymentMethod)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="upi">UPI</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="card">Card</option>
                    <option value="cash">Cash</option>
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reference / Note (Optional)
                </label>
                <input
                  type="text"
                  value={editSubNote}
                  onChange={(e) => setEditSubNote(e.target.value)}
                  placeholder="e.g., Monthly renewal UTR #49102"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setSubModalTenant(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSub}
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingSub ? 'Updating...' : 'Apply Subscription'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Create / Edit Subscription Plan */}
      {planModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                {editingPlan ? 'Edit Monthly Plan' : 'Create Monthly Plan'}
              </h2>
              <button
                type="button"
                onClick={() => setPlanModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSavePlan} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Plan Name</label>
                <input
                  type="text"
                  required
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder="e.g., Enterprise Monthly"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Monthly Price (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={planPriceRupees}
                  onChange={(e) => setPlanPriceRupees(e.target.value)}
                  placeholder="1999.00"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={planDesc}
                  onChange={(e) => setPlanDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Max Menu Items (blank = ∞)
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={planMaxItems}
                    onChange={(e) => setPlanMaxItems(e.target.value)}
                    placeholder="Unlimited"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Max Users (blank = ∞)
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={planMaxUsers}
                    onChange={(e) => setPlanMaxUsers(e.target.value)}
                    placeholder="Unlimited"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              {editingPlan && (
                <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={planActive}
                    onChange={(e) => setPlanActive(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                  Plan Active for New Subscriptions
                </label>
              )}
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setPlanModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPlan}
                  className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingPlan ? 'Saving...' : editingPlan ? 'Save Plan' : 'Create Plan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Reset Restaurant User Password / Issue Reset Code */}
      {resetModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-600" />
                <h2 className="font-display text-base font-bold text-slate-900">
                  Reset Password · {resetModal.user.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setResetModal(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md p-3 space-y-1">
                <div>
                  Restaurant: <strong className="text-slate-900">{resetModal.restaurantName}</strong>
                </div>
                <div>
                  Login Email: <span className="font-mono text-slate-900">{resetModal.user.email}</span>
                </div>
                <div className="text-[11px] text-slate-500 pt-1">
                  Existing passwords are one-way hashed for security and cannot be read. You can
                  set a new password or issue a 15-minute 6-digit reset code.
                </div>
              </div>

              {resetResultTempPw && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-md p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-emerald-900">
                    New password active now (copy and share with the user):
                  </div>
                  <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded px-3 py-2">
                    <span className="font-mono text-sm font-bold text-slate-900">
                      {resetResultTempPw}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(resetResultTempPw);
                        onSuccess('Copied new temporary password.');
                      }}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                    >
                      Copy
                    </button>
                  </div>
                </div>
              )}

              {resetResultCode && (
                <div className="bg-amber-50 border border-amber-200 rounded-md p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-amber-900">
                    15-minute Reset Code (for &ldquo;Forgot password?&rdquo; on Sign In):
                  </div>
                  <div className="flex items-center justify-between gap-2 bg-white border border-amber-200 rounded px-3 py-2">
                    <span className="font-mono text-lg font-bold tracking-widest text-slate-900">
                      {resetResultCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(resetResultCode);
                        onSuccess('Copied 6-digit reset code.');
                      }}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                    >
                      Copy Code
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="owner-reset-pw">
                  Set Custom New Password (min 6 chars)
                </label>
                <div className="flex gap-2">
                  <input
                    id="owner-reset-pw"
                    type="text"
                    value={resetCustomPassword}
                    onChange={(e) => setResetCustomPassword(e.target.value)}
                    placeholder="Enter new password..."
                    className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                  <button
                    type="button"
                    disabled={resettingPw || resetCustomPassword.length < 6}
                    onClick={() => handleOwnerResetPassword(false)}
                    className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-md disabled:opacity-50 whitespace-nowrap"
                  >
                    Set Password
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={resettingPw}
                  onClick={() => handleOwnerResetPassword(true)}
                  className="px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  Generate Temp Password
                </button>
                <button
                  type="button"
                  disabled={resettingPw}
                  onClick={handleOwnerGenerateCode}
                  className="px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 rounded-md"
                >
                  Issue 6-Digit Reset Code
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Create Additional Platform Owner */}
      {ownerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-blue-600" />
                <h2 className="font-display text-base font-bold text-slate-900">
                  Add Platform Owner Account
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setOwnerModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePlatformOwner} className="p-6 space-y-4">
              <p className="text-xs text-slate-600">
                New Platform Owners sign in at <span className="font-mono font-semibold">/owner</span>{' '}
                to create restaurants and manage plans.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="new-owner-name">
                  Owner Name *
                </label>
                <input
                  id="new-owner-name"
                  type="text"
                  required
                  value={newOwnerName}
                  onChange={(e) => setNewOwnerName(e.target.value)}
                  placeholder="e.g., Co-Founder Owner"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="new-owner-email">
                  Email Address *
                </label>
                <input
                  id="new-owner-email"
                  type="email"
                  required
                  value={newOwnerEmail}
                  onChange={(e) => setNewOwnerEmail(e.target.value)}
                  placeholder="partner@restaurantos.in"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="new-owner-pw">
                  Password (min 6 chars) *
                </label>
                <input
                  id="new-owner-pw"
                  type="password"
                  required
                  minLength={6}
                  value={newOwnerPassword}
                  onChange={(e) => setNewOwnerPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOwnerModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingOwner}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-50"
                >
                  {savingOwner ? 'Creating...' : 'Create Platform Owner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
