import { Banknote, Building2, CheckCircle2, CreditCard, Lock, Smartphone } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { formatINR } from '../../shared/money.ts';
import type {
  SubscriptionPaymentMethod,
  SubscriptionPlan,
  TenantSubscriptionSummary,
} from '../../shared/types.ts';
import { api, ApiError } from '../services/api.ts';

interface SubscriptionPayPanelProps {
  subscriptionSummary: TenantSubscriptionSummary;
  isLockedDueToExpiry: boolean;
  onActivated: (updatedSummary: TenantSubscriptionSummary) => void;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

export function SubscriptionPayPanel({
  subscriptionSummary,
  isLockedDueToExpiry,
  onActivated,
  onError,
  onSuccess,
}: SubscriptionPayPanelProps) {
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedPlanId, setSelectedPlanId] = useState(
    subscriptionSummary.subscription?.planId ?? ''
  );
  const [billingMonths, setBillingMonths] = useState(1);
  const [paymentMethod, setPaymentMethod] = useState<SubscriptionPaymentMethod>('upi');
  const [paymentReference, setPaymentReference] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);

  const initialPlanId = subscriptionSummary.subscription?.planId;

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.subscription
      .plans()
      .then((list) => {
        if (!active) return;
        setPlans(list);
        setSelectedPlanId((prev) => {
          if (prev && list.some((p) => p.id === prev)) return prev;
          const match = list.find((p) => p.id === initialPlanId) ?? list[0];
          return match ? match.id : '';
        });
      })
      .catch((err) => {
        if (active) {
          onError(err instanceof ApiError ? err.message : 'Failed to load subscription plans.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onError, initialPlanId]);

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) ?? plans[0] ?? null;
  const totalPayablePaise = selectedPlan ? selectedPlan.monthlyPricePaise * billingMonths : 0;

  async function handlePayAndActivate(e: FormEvent) {
    e.preventDefault();
    if (!selectedPlan || submitting) return;
    if (paymentReference.trim().length < 3) {
      onError('Enter your UPI ID, card last 4 digits, or transaction reference.');
      return;
    }

    setSubmitting(true);
    try {
      const updatedSummary = await api.subscription.pay({
        planId: selectedPlan.id,
        billingMonths,
        paymentMethod,
        paymentReference: paymentReference.trim(),
        idempotencyKey,
      });
      setIdempotencyKey(crypto.randomUUID());
      setPaymentReference('');
      onSuccess(
        `Payment of ${formatINR(totalPayablePaise)} succeeded! Your restaurant account is now active.`
      );
      onActivated(updatedSummary);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Subscription payment failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Header Banner */}
      <div
        className={`px-6 py-5 border-b ${
          isLockedDueToExpiry
            ? 'bg-red-50 border-red-200'
            : 'bg-slate-50 border-slate-200'
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
              isLockedDueToExpiry ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
            }`}
          >
            {isLockedDueToExpiry ? <Lock className="w-5 h-5" /> : <CreditCard className="w-5 h-5" />}
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              {isLockedDueToExpiry
                ? 'Account Inactive — Monthly Subscription Expired'
                : 'Renew or Upgrade Monthly Subscription'}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {isLockedDueToExpiry
                ? 'Creating new orders is paused because your monthly plan expired. Complete your subscription payment below to reactivate your account automatically.'
                : 'Pay your monthly subscription directly inside POS to extend your billing validity immediately.'}
            </p>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="p-6 space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-16 bg-slate-100 rounded-lg" />
          ))}
        </div>
      ) : (
        <form onSubmit={handlePayAndActivate} className="p-6 space-y-6">
          {/* Plan Selection */}
          <div>
            <span className="block text-xs font-semibold text-slate-700 mb-2.5">
              1. Select Monthly Plan
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {plans.map((plan) => {
                const isSelected = plan.id === selectedPlan?.id;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => setSelectedPlanId(plan.id)}
                    className={`text-left p-4 rounded-lg border transition-colors ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/40 ring-1 ring-blue-600'
                        : 'border-slate-200 bg-white hover:border-slate-400'
                    }`}
                  >
                    <div className="font-display text-sm font-bold text-slate-900">
                      {plan.name}
                    </div>
                    <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {formatINR(plan.monthlyPricePaise)}
                      <span className="text-xs font-normal text-slate-500"> / mo</span>
                    </div>
                    <div className="mt-2 text-[11px] text-slate-600">
                      {plan.maxMenuItems === null ? 'Unlimited items' : `Up to ${plan.maxMenuItems} items`}
                      {' · '}
                      {plan.maxOperators === null ? 'Unlimited users' : `Up to ${plan.maxOperators} users`}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Term & Payment Method */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="sub-months">
                2. Billing Duration
              </label>
              <select
                id="sub-months"
                value={billingMonths}
                onChange={(e) => setBillingMonths(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value={1}>1 Month</option>
                <option value={3}>3 Months</option>
                <option value={6}>6 Months</option>
                <option value={12}>12 Months</option>
              </select>
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                3. Payment Method
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'upi', label: 'UPI', icon: Smartphone },
                    { id: 'card', label: 'Card', icon: CreditCard },
                    { id: 'bank_transfer', label: 'Bank', icon: Building2 },
                    { id: 'cash', label: 'Cash', icon: Banknote },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPaymentMethod(id)}
                    className={`flex flex-col items-center justify-center py-2 px-1 rounded-md border text-[11px] font-semibold transition-colors ${
                      paymentMethod === id
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 mb-0.5" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Payment Reference */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="sub-ref">
              4.{' '}
              {paymentMethod === 'upi'
                ? 'UPI Transaction ID / VPA'
                : paymentMethod === 'card'
                  ? 'Card Last 4 Digits / Auth Code'
                  : paymentMethod === 'bank_transfer'
                    ? 'NEFT / IMPS Reference Number'
                    : 'Cash Receipt Reference'}
            </label>
            <input
              id="sub-ref"
              type="text"
              required
              minLength={3}
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
              placeholder={
                paymentMethod === 'upi'
                  ? 'e.g., spicegarden@okicici or UTR4910283'
                  : paymentMethod === 'card'
                    ? 'e.g., VISA-4242'
                    : 'e.g., IMPS-884120'
              }
              className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {/* Total & Confirm Button */}
          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs text-slate-500">Total Subscription Amount</div>
              <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(totalPayablePaise)}
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !selectedPlan}
              className="inline-flex items-center gap-2 px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50 min-h-[44px]"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting
                ? 'Processing Payment...'
                : `Pay ${formatINR(totalPayablePaise)} & Activate Account`}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
