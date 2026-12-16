import { CreditCard, History, KeyRound, Minus, Plus, Save, Store, Upload, Users, X } from 'lucide-react';
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { formatBps, formatINR, previewItemGstPrice } from '../../shared/money.ts';
import type {
  AuditLog,
  AuthUser,
  RestaurantSettings,
  TaxRate,
  TenantSubscriptionSummary,
  UserRole,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';
import { SubscriptionPayPanel } from './SubscriptionPayPanel.tsx';

interface SettingsPageProps {
  currentUser: AuthUser;
  subscriptionSummary: TenantSubscriptionSummary | null;
  onSubscriptionActivated: (summary: TenantSubscriptionSummary) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  onSettingsUpdated: (settings: RestaurantSettings) => void;
}

export function SettingsPage({
  currentUser,
  subscriptionSummary,
  onSubscriptionActivated,
  onSuccess,
  onError,
  onSettingsUpdated,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<'restaurant' | 'plan' | 'team' | 'audit'>(
    'restaurant'
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [restaurantName, setRestaurantName] = useState('');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [gstEnabled, setGstEnabled] = useState(true);
  const [gstInclusive, setGstInclusive] = useState(false);
  const [initialGstInclusive, setInitialGstInclusive] = useState(false);
  const [applyGstToExistingItems, setApplyGstToExistingItems] = useState(true);
  const [taxRateId, setTaxRateId] = useState('');
  const [invoicePrefix, setInvoicePrefix] = useState('INV');
  const [nextInvoiceNumber, setNextInvoiceNumber] = useState('1');
  const [invoicePadding, setInvoicePadding] = useState('4');
  const [invoiceFooterMessage, setInvoiceFooterMessage] = useState('');
  const [tableCount, setTableCount] = useState('10');
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // Custom GST slab form
  const [showNewTax, setShowNewTax] = useState(false);
  const [newTaxName, setNewTaxName] = useState('');
  const [newTaxPercent, setNewTaxPercent] = useState('');

  // Team users
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('operator');
  const [resetTargetUser, setResetTargetUser] = useState<AuthUser | null>(null);
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resettingTeamPw, setResettingTeamPw] = useState(false);

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const { settings, taxRates: rates } = await api.settings.get();
      setTaxRates(rates);
      setRestaurantName(settings.restaurantName);
      setLogoUrl(settings.logoUrl);
      setAddress(settings.address);
      setMobile(settings.mobile);
      setEmail(settings.email);
      setGstin(settings.gstin);
      setGstEnabled(settings.gstEnabled);
      const isIncl = Boolean(settings.gstInclusive);
      setGstInclusive(isIncl);
      setInitialGstInclusive(isIncl);
      setApplyGstToExistingItems(true);
      setTaxRateId(settings.taxRateId);
      setInvoicePrefix(settings.invoicePrefix);
      setNextInvoiceNumber(String(settings.nextInvoiceNumber));
      setInvoicePadding(String(settings.invoicePadding));
      setInvoiceFooterMessage(settings.invoiceFooterMessage);
      setTableCount(String(typeof settings.tableCount === 'number' ? settings.tableCount : 10));

      if (currentUser.role === 'admin') {
        const [teamList, logs] = await Promise.all([api.users.list(), api.auditLogs.list()]);
        setUsers(teamList);
        setAuditLogs(logs);
      }
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to load settings.');
    } finally {
      setLoading(false);
    }
  }, [currentUser.role, onError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleLogoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      onError('Logo must be smaller than 2 MB.');
      return;
    }
    setUploadingLogo(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to read logo file.'));
        reader.readAsDataURL(file);
      });
      const res = await api.uploads.uploadImage(dataUrl);
      setLogoUrl(res.url);
      onSuccess('Restaurant logo uploaded. Save settings to apply.');
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Logo upload failed.');
    } finally {
      setUploadingLogo(false);
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.settings.update({
        restaurantName: restaurantName.trim(),
        logoUrl,
        address: address.trim(),
        mobile: mobile.trim(),
        email: email.trim(),
        gstin: gstin.trim().toUpperCase(),
        gstEnabled,
        gstInclusive,
        applyGstInclusiveToAllItems: applyGstToExistingItems,
        taxRateId,
        invoicePrefix: invoicePrefix.trim().toUpperCase(),
        nextInvoiceNumber: Math.max(1, parseInt(nextInvoiceNumber, 10) || 1),
        invoicePadding: Math.max(3, Math.min(8, parseInt(invoicePadding, 10) || 4)),
        invoiceFooterMessage: invoiceFooterMessage.trim(),
        tableCount: Math.max(0, Math.min(50, Number.isFinite(parseInt(tableCount, 10)) ? parseInt(tableCount, 10) : 10)),
      });
      setInitialGstInclusive(Boolean(updated.gstInclusive));
      onSettingsUpdated(updated);
      onSuccess('Restaurant settings saved.');
      if (currentUser.role === 'admin') {
        setAuditLogs(await api.auditLogs.list());
      }
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddTaxRate(e: FormEvent) {
    e.preventDefault();
    const ratePercent = Number(newTaxPercent);
    try {
      const created = await api.settings.createTaxRate({
        name: newTaxName.trim(),
        ratePercent,
      });
      setTaxRates((prev) => [...prev, created]);
      setTaxRateId(created.id);
      setNewTaxName('');
      setNewTaxPercent('');
      setShowNewTax(false);
      onSuccess(`Added GST rate "${created.name}".`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to create tax rate.');
    }
  }

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    try {
      await api.users.create({
        name: newUserName.trim(),
        email: newUserEmail.trim(),
        password: newUserPassword,
        role: newUserRole,
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      setUsers(await api.users.list());
      setAuditLogs(await api.auditLogs.list());
      onSuccess('Team user created.');
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to add user.');
    }
  }

  async function handleToggleUser(user: AuthUser) {
    try {
      await api.users.toggleStatus(user.id, !user.isActive);
      setUsers(await api.users.list());
      onSuccess(`Updated ${user.name}.`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to update user.');
    }
  }

  const selectedRate = taxRates.find((t) => t.id === taxRateId);
  const sub = subscriptionSummary?.subscription;

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Restaurant Settings</h1>
        <p className="mt-1 text-sm text-slate-600">
          Configure outlet details, GST slabs, invoice numbering, monthly subscription status, and
          staff accounts.
        </p>
      </div>

      {/* Section Tabs */}
      <div className="inline-flex flex-wrap items-center p-1 bg-slate-200/70 rounded-lg gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('restaurant')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            activeTab === 'restaurant'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Store className="w-3.5 h-3.5" />
          Outlet &amp; GST Settings
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('plan')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            activeTab === 'plan'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <CreditCard className="w-3.5 h-3.5" />
          Monthly Plan
        </button>
        {currentUser.role === 'admin' && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('team')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'team'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Operators &amp; Access
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'audit'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Audit Trail
            </button>
          </>
        )}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 space-y-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-10 bg-slate-100 rounded" />
          ))}
        </div>
      ) : activeTab === 'restaurant' ? (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          {/* Restaurant Profile */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <h2 className="font-display text-base font-bold text-slate-900 border-b border-slate-200 pb-3">
              Outlet Information
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2 flex items-center gap-5">
                <div className="w-16 h-16 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt={restaurantName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain p-1"
                    />
                  ) : (
                    <Store className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingLogo ? 'Uploading...' : 'Upload Restaurant Logo'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      disabled={uploadingLogo}
                      onChange={handleLogoUpload}
                    />
                  </label>
                  {logoUrl && (
                    <button
                      type="button"
                      onClick={() => setLogoUrl(null)}
                      className="text-xs text-red-600 hover:text-red-700"
                    >
                      Remove Logo
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="set-name">
                  Restaurant Name
                </label>
                <input
                  id="set-name"
                  type="text"
                  required
                  value={restaurantName}
                  onChange={(e) => setRestaurantName(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="set-gstin">
                  GSTIN (Optional)
                </label>
                <input
                  id="set-gstin"
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value)}
                  placeholder="29AABCS1429B1ZS"
                  className="w-full px-3.5 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="set-mobile">
                  Mobile Number
                </label>
                <input
                  id="set-mobile"
                  type="text"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="set-email">
                  Contact Email
                </label>
                <input
                  id="set-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="set-addr">
                  Address
                </label>
                <textarea
                  id="set-addr"
                  rows={2}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
          </div>

          {/* GST Settings */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="font-display text-base font-bold text-slate-900">GST Configuration</h2>
              <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gstEnabled}
                  onChange={(e) => setGstEnabled(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                Enable GST on Bills
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="set-tax">
                  Configured GST Slab
                </label>
                <select
                  id="set-tax"
                  disabled={!gstEnabled}
                  value={taxRateId}
                  onChange={(e) => setTaxRateId(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {taxRates.map((rate) => (
                    <option key={rate.id} value={rate.id}>
                      {rate.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-3">
                {selectedRate && gstEnabled ? (
                  <div className="text-xs text-slate-600 font-mono">
                    Breakup: CGST {formatBps(selectedRate.cgstBps)} + SGST{' '}
                    {formatBps(selectedRate.sgstBps)}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">Tax disabled (0% applied)</div>
                )}

                <button
                  type="button"
                  onClick={() => setShowNewTax((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Custom Slab
                </button>
              </div>
            </div>

            {showNewTax && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Slab Name</label>
                  <input
                    type="text"
                    value={newTaxName}
                    onChange={(e) => setNewTaxName(e.target.value)}
                    placeholder="e.g., Special 10% GST"
                    className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Total Rate (%)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="40"
                    value={newTaxPercent}
                    onChange={(e) => setNewTaxPercent(e.target.value)}
                    placeholder="10"
                    className="w-full px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddTaxRate}
                  className="px-4 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-md hover:bg-slate-800 h-[34px]"
                >
                  Add GST Slab
                </button>
              </div>
            )}

            {/* Menu Price GST Pricing Mode */}
            <div className="pt-3 border-t border-slate-200 space-y-3">
              <div>
                <span className="block text-sm font-medium text-slate-700">
                  Menu Price GST Option
                </span>
                <p className="text-xs text-slate-500 mt-0.5">
                  Choose whether menu prices exclude GST (add GST on top) or include GST (auto-calculated inside price).
                </p>
              </div>

              {(() => {
                const rateBps = selectedRate?.rateBps ?? 500;
                const cgstBps = selectedRate?.cgstBps ?? 250;
                const sgstBps = selectedRate?.sgstBps ?? 250;
                const exclSample = previewItemGstPrice(20000, false, {
                  gstEnabled,
                  rateBps,
                  cgstBps,
                  sgstBps,
                });
                const inclSample = previewItemGstPrice(20000, true, {
                  gstEnabled,
                  rateBps,
                  cgstBps,
                  sgstBps,
                });

                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={!gstEnabled}
                      onClick={() => setGstInclusive(false)}
                      className={`text-left p-3.5 rounded-lg border transition-colors disabled:opacity-50 ${
                        !gstInclusive
                          ? 'border-slate-900 bg-slate-900/5 ring-1 ring-slate-900'
                          : 'border-slate-200 bg-white hover:border-slate-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          Price Excludes GST (Price + GST)
                        </span>
                        <span
                          className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                            !gstInclusive ? 'border-slate-900' : 'border-slate-300'
                          }`}
                        >
                          {!gstInclusive && <span className="w-2 h-2 rounded-full bg-slate-900" />}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
                        ₹200 + GST {formatINR(exclSample.totalTaxPaise)} ={' '}
                        <strong className="text-slate-900">
                          {formatINR(exclSample.grandTotalPaise)}
                        </strong>
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={!gstEnabled}
                      onClick={() => setGstInclusive(true)}
                      className={`text-left p-3.5 rounded-lg border transition-colors disabled:opacity-50 ${
                        gstInclusive
                          ? 'border-blue-600 bg-blue-50/60 ring-1 ring-blue-600'
                          : 'border-slate-200 bg-white hover:border-slate-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          Price Includes GST (GST in Price)
                        </span>
                        <span
                          className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                            gstInclusive ? 'border-blue-600' : 'border-slate-300'
                          }`}
                        >
                          {gstInclusive && <span className="w-2 h-2 rounded-full bg-blue-600" />}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
                        Base {formatINR(inclSample.taxableAmountPaise)} + GST{' '}
                        {formatINR(inclSample.totalTaxPaise)} ={' '}
                        <strong className="text-slate-900">
                          {formatINR(inclSample.grandTotalPaise)}
                        </strong>
                      </p>
                    </button>
                  </div>
                );
              })()}

              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={applyGstToExistingItems}
                  onChange={(e) => setApplyGstToExistingItems(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                Apply this GST pricing option to all existing menu items when saving
                {gstInclusive !== initialGstInclusive && (
                  <span className="text-blue-700 font-semibold">(Recommended)</span>
                )}
              </label>
            </div>
          </div>

          {/* Invoice Numbering & Footer */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 border-b border-slate-200 pb-3">
              Invoice Numbering &amp; Footer
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="set-prefix">
                  Invoice Prefix
                </label>
                <input
                  id="set-prefix"
                  type="text"
                  required
                  value={invoicePrefix}
                  onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="set-next">
                  Next Sequence Number
                </label>
                <input
                  id="set-next"
                  type="number"
                  min="1"
                  required
                  value={nextInvoiceNumber}
                  onChange={(e) => setNextInvoiceNumber(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="set-pad">
                  Digit Padding
                </label>
                <input
                  id="set-pad"
                  type="number"
                  min="3"
                  max="8"
                  required
                  value={invoicePadding}
                  onChange={(e) => setInvoicePadding(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="set-footer">
                  Invoice Footer Message
                </label>
                <input
                  id="set-footer"
                  type="text"
                  value={invoiceFooterMessage}
                  onChange={(e) => setInvoiceFooterMessage(e.target.value)}
                  placeholder="Thank you for dining with us!"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div className="pt-2 text-xs text-slate-500 font-mono">
              Preview next invoice number: {invoicePrefix || 'INV'}-{new Date().getFullYear()}-
              {String(Math.max(1, parseInt(nextInvoiceNumber, 10) || 1)).padStart(
                Math.max(3, Math.min(8, parseInt(invoicePadding, 10) || 4)),
                '0'
              )}
            </div>
          </div>

          {/* Dining Tables Count */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 border-b border-slate-200 pb-3">
              Dining Tables Configuration
            </h2>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700" htmlFor="set-tables">
                  Number of Dining Tables (0–50)
                </label>
                <p className="mt-1 text-xs text-slate-500">
                  Add or remove tables displayed in POS Table Billing mode. Set 0 for Direct Billing only.
                </p>
              </div>
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setTableCount((prev) => String(Math.max(0, (parseInt(prev, 10) || 0) - 1)))
                  }
                  aria-label="Decrease table count"
                  className="w-10 h-10 flex items-center justify-center rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  id="set-tables"
                  type="number"
                  min="0"
                  max="50"
                  required
                  value={tableCount}
                  onChange={(e) => setTableCount(e.target.value)}
                  className="w-20 px-3 py-2 text-center text-sm font-mono font-bold border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums"
                />
                <button
                  type="button"
                  onClick={() =>
                    setTableCount((prev) => String(Math.min(50, (parseInt(prev, 10) || 0) + 1)))
                  }
                  aria-label="Increase table count"
                  className="w-10 h-10 flex items-center justify-center rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving || uploadingLogo}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      ) : activeTab === 'plan' ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                {sub?.planNameSnapshot ?? 'No Subscription Assigned'}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Monthly subscription managed by your RestaurantOS Platform Owner.
              </p>
            </div>
            {subscriptionSummary && (
              <span
                className={`text-xs font-semibold px-3 py-1 rounded border uppercase ${
                  subscriptionSummary.effectiveStatus === 'active'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : subscriptionSummary.effectiveStatus === 'trial'
                      ? 'border-blue-200 bg-blue-50 text-blue-700'
                      : 'border-red-200 bg-red-50 text-red-700'
                }`}
              >
                {subscriptionSummary.effectiveStatus}
              </span>
            )}
          </div>

          {sub && subscriptionSummary && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50">
                <div className="text-xs text-slate-500">Monthly Price</div>
                <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {formatINR(sub.monthlyPricePaise)} / mo
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Valid until {new Date(sub.endsAt).toLocaleDateString('en-IN')} (
                  {subscriptionSummary.daysRemaining} days left)
                </div>
              </div>

              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50">
                <div className="text-xs text-slate-500">Menu Items Usage</div>
                <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {subscriptionSummary.menuItemsUsed} /{' '}
                  {sub.maxMenuItems === null ? '∞' : sub.maxMenuItems}
                </div>
                <div className="mt-1 text-xs text-slate-500">Active &amp; draft dishes</div>
              </div>

              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50">
                <div className="text-xs text-slate-500">Team Users Usage</div>
                <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {subscriptionSummary.operatorsUsed} /{' '}
                  {sub.maxOperators === null ? '∞' : sub.maxOperators}
                </div>
                <div className="mt-1 text-xs text-slate-500">Admins &amp; billing operators</div>
              </div>
            </div>
          )}

          {subscriptionSummary && subscriptionSummary.effectiveStatus !== 'suspended' && (
            <div className="pt-2">
              <SubscriptionPayPanel
                subscriptionSummary={subscriptionSummary}
                isLockedDueToExpiry={
                  subscriptionSummary.effectiveStatus === 'expired' ||
                  subscriptionSummary.effectiveStatus === 'none'
                }
                onActivated={onSubscriptionActivated}
                onError={onError}
                onSuccess={onSuccess}
              />
            </div>
          )}
        </div>
      ) : activeTab === 'team' ? (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateUser}
            className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
          >
            <h2 className="font-display text-base font-bold text-slate-900">
              Add Billing Operator or Admin (For This Restaurant Only)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                placeholder="Full Name"
                className="px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              <input
                type="email"
                required
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                placeholder="Email"
                className="px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              <input
                type="password"
                required
                minLength={6}
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                placeholder="Password (min 6)"
                className="px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              <div className="flex gap-2">
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                  className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="operator">Operator</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  type="submit"
                  className="px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-md hover:bg-slate-800 whitespace-nowrap"
                >
                  Add User
                </button>
              </div>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                  <th className="py-3 px-5">Name</th>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 px-5 font-medium text-slate-900">{u.name}</td>
                    <td className="py-3 px-4 text-slate-600 font-mono text-xs">{u.email}</td>
                    <td className="py-3 px-4 text-xs capitalize text-slate-700">{u.role}</td>
                    <td className="py-3 px-4 text-xs">
                      <span className={u.isActive ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                        {u.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap space-x-3">
                      {u.id !== currentUser.id && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setResetTargetUser(u);
                              setResetNewPassword('');
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-800"
                          >
                            <KeyRound className="w-3 h-3" />
                            Reset Password
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleUser(u)}
                            className="text-xs font-medium text-blue-600 hover:text-blue-700"
                          >
                            {u.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {resetTargetUser && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
              role="dialog"
              aria-modal="true"
            >
              <div className="w-full max-w-sm bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    Reset Password · {resetTargetUser.name}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setResetTargetUser(null)}
                    className="p-1 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (resetNewPassword.length < 6 || resettingTeamPw) return;
                    setResettingTeamPw(true);
                    try {
                      const res = await api.users.resetPassword(
                        resetTargetUser.id,
                        resetNewPassword
                      );
                      onSuccess(res.message);
                      setResetTargetUser(null);
                      setResetNewPassword('');
                    } catch (err) {
                      onError(
                        err instanceof ApiError ? err.message : 'Failed to reset user password.'
                      );
                    } finally {
                      setResettingTeamPw(false);
                    }
                  }}
                  className="p-5 space-y-4"
                >
                  <p className="text-xs text-slate-600">
                    Set a new login password for{' '}
                    <span className="font-mono text-slate-900">{resetTargetUser.email}</span>.
                  </p>
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="New password (min 6 chars)"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setResetTargetUser(null)}
                      className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={resettingTeamPw || resetNewPassword.length < 6}
                      className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-50"
                    >
                      {resettingTeamPw ? 'Updating...' : 'Update Password'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="font-display text-base font-bold text-slate-900">
              Billing &amp; Catalog Audit Trail
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                  <th className="py-3 px-5">Timestamp</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 px-5 font-mono text-xs text-slate-500 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium text-slate-900 whitespace-nowrap">
                      {log.userName}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-5 text-xs text-slate-600">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
