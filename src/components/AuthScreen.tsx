import { KeyRound, Lock, ShieldCheck, Store } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { AuthUser } from '../../shared/types.ts';
import { api, ApiError, type AuthStatusResponse } from '../services/api.ts';

interface AuthScreenProps {
  status: AuthStatusResponse;
  initialEmail?: string;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

type AuthMode = 'login' | 'setup' | 'forgot';

function isOwnerPortalPath(pathname: string): boolean {
  const p = pathname.toLowerCase();
  return (
    p === '/owner' ||
    p.startsWith('/owner/') ||
    p === '/platform' ||
    p.startsWith('/platform/') ||
    p === '/platform-owner'
  );
}

export function AuthScreen({ status, initialEmail, onAuthenticated }: AuthScreenProps) {
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const isOwnerPortal = isOwnerPortalPath(pathname);
  const canCreateOwner = isOwnerPortal && !status.initialized && !status.envPasscodeConfigured;

  const [mode, setMode] = useState<AuthMode>(canCreateOwner ? 'setup' : 'login');

  const [name, setName] = useState(canCreateOwner ? 'Platform Owner' : '');
  const [email, setEmail] = useState(
    initialEmail ?? (canCreateOwner ? 'osowner@restaurantos.in' : '')
  );
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Forgot password state (Restaurant Portal only)
  const [forgotStep, setForgotStep] = useState<'request' | 'reset'>('request');
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [notice, setNotice] = useState('');

  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Sync mode when switching between URLs
  useEffect(() => {
    setError('');
    setNotice('');
    setPassword('');
    setConfirmPassword('');
    if (isOwnerPortal) {
      setMode(canCreateOwner ? 'setup' : 'login');
      if (canCreateOwner) {
        setName('Platform Owner');
        setEmail('osowner@restaurantos.in');
      } else {
        setEmail('');
      }
    } else {
      setMode('login');
      setEmail(initialEmail ?? '');
    }
  }, [isOwnerPortal, canCreateOwner, initialEmail]);

  const isSetupMode = canCreateOwner && mode === 'setup';
  const isForgotMode = !isOwnerPortal && mode === 'forgot';

  function switchMode(nextMode: AuthMode) {
    if (!isOwnerPortal && nextMode === 'setup') return;
    if (isOwnerPortal && nextMode === 'forgot') return;
    setMode(nextMode);
    setError('');
    setNotice('');
    setPassword('');
    setConfirmPassword('');
    if (nextMode === 'forgot') {
      setForgotStep('request');
      setResetCode('');
      setNewPassword('');
      setConfirmNewPassword('');
    } else if (nextMode === 'setup') {
      if (!name) setName('Platform Owner');
      if (!email) setEmail('osowner@restaurantos.in');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    if (isForgotMode) {
      setSubmitting(true);
      try {
        if (forgotStep === 'request') {
          const res = await api.auth.forgotPassword(email.trim());
          setNotice(res.message);
          setForgotStep('reset');
        } else {
          if (newPassword.length < 6) {
            setError('New password must be at least 6 characters.');
            setSubmitting(false);
            return;
          }
          if (newPassword !== confirmNewPassword) {
            setError('Passwords do not match.');
            setSubmitting(false);
            return;
          }
          const res = await api.auth.resetPassword({
            email: email.trim(),
            resetCode: resetCode.trim(),
            newPassword,
          });
          setMode('login');
          setPassword('');
          setNotice(res.message);
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Unable to process password reset.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (isSetupMode) {
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const result = isSetupMode
        ? await api.auth.setup({ name: name.trim(), email: email.trim(), password })
        : await api.auth.login({
            email: email.trim(),
            password,
            portal: isOwnerPortal ? 'owner' : 'restaurant',
          });
      onAuthenticated(result.token, result.user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach the server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Brand Panel */}
      <div className="lg:w-[44%] bg-slate-900 text-white p-8 lg:p-14 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-blue-600 flex items-center justify-center">
              {isOwnerPortal ? (
                <ShieldCheck className="w-5 h-5 text-white" />
              ) : (
                <Store className="w-5 h-5 text-white" />
              )}
            </div>
            <div>
              <span className="font-display text-xl font-bold tracking-tight block">
                {status.platformName}
              </span>
              <span className="text-[11px] font-mono text-blue-300">
                {isOwnerPortal ? 'Platform Owner Portal (/owner)' : 'Restaurant Owner & POS Portal (/)'}
              </span>
            </div>
          </div>

          <div className="mt-14 max-w-md">
            <p className="text-xs font-medium tracking-wider text-blue-400">
              {isOwnerPortal
                ? 'Platform Owner Control Center'
                : 'Isolated Restaurant POS & GST Billing'}
            </p>
            <h1 className="mt-3 font-display text-3xl lg:text-4xl font-bold tracking-tight text-white [text-wrap:balance]">
              {isOwnerPortal
                ? 'Create restaurants, issue owner accounts, and manage monthly plans.'
                : 'Sign in to manage your menu, tables, and fast GST billing.'}
            </h1>
            <p className="mt-4 text-sm text-slate-300 leading-relaxed">
              {isOwnerPortal
                ? 'Only the Platform Owner can sign up, create new Platform Owner accounts, and provision restaurant owner credentials from this dedicated /owner portal.'
                : 'Restaurant accounts are provisioned by your Platform Owner. Sign in below using your restaurant owner or billing operator credentials.'}
            </p>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-slate-800 grid grid-cols-3 gap-6 text-xs">
          <div>
            <div className="font-mono text-lg font-semibold text-white">Isolated</div>
            <div className="mt-1 text-slate-400">Per-Tenant Data</div>
          </div>
          <div>
            <div className="font-mono text-lg font-semibold text-white">Monthly</div>
            <div className="mt-1 text-slate-400">Subscription Plans</div>
          </div>
          <div>
            <div className="font-mono text-lg font-semibold text-white">80mm / A4</div>
            <div className="mt-1 text-slate-400">Thermal &amp; PDF Prints</div>
          </div>
        </div>
      </div>

      {/* Right Auth Panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
          {/* Platform Owner Portal: Sign In & Initial Owner Sign Up Tabs */}
          {isOwnerPortal && canCreateOwner && (
            <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-lg mb-6">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                  mode === 'login'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Platform Owner Sign In
              </button>
              <button
                type="button"
                onClick={() => switchMode('setup')}
                className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                  mode === 'setup'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Platform Owner Sign Up
              </button>
            </div>
          )}

          <div className="flex items-center gap-2.5 text-slate-900">
            {isSetupMode || isOwnerPortal ? (
              <ShieldCheck className="w-5 h-5 text-blue-600" />
            ) : isForgotMode ? (
              <KeyRound className="w-5 h-5 text-blue-600" />
            ) : (
              <Lock className="w-5 h-5 text-slate-700" />
            )}
            <h2 className="font-display text-xl font-bold">
              {isOwnerPortal
                ? isSetupMode
                  ? 'Platform Owner Sign Up'
                  : 'Platform Owner Sign In'
                : isForgotMode
                  ? 'Reset Restaurant Password'
                  : 'Restaurant Owner & POS Sign In'}
            </h2>
          </div>

          <p className="mt-2 text-sm text-slate-600">
            {isOwnerPortal
              ? isSetupMode
                ? 'Create the Platform Owner account to onboard restaurants and manage subscriptions.'
                : 'Sign in as Platform Owner to create restaurants, assign restaurant owners, or add new Platform Owners.'
              : isForgotMode
                ? forgotStep === 'request'
                  ? 'Request a 15-minute 6-digit reset code. Your Platform Owner can view and share the code with you.'
                  : 'Enter the 6-digit reset code shared by your Platform Owner along with your new password.'
                : 'Login only. Contact your Platform Owner if you need a new restaurant account.'}
          </p>

          {notice && (
            <div className="mt-5 rounded-md bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800">
              {notice}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-md bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {isSetupMode && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5" htmlFor="auth-name">
                  Platform Owner Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  placeholder="e.g., OS Platform Owner"
                />
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5" htmlFor="auth-email">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                placeholder={isOwnerPortal ? 'osowner@restaurantos.in' : 'you@restaurant.in'}
              />
            </div>

            {isForgotMode && forgotStep === 'reset' && (
              <>
                <div>
                  <label
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                    htmlFor="auth-reset-code"
                  >
                    6-Digit Reset Code
                  </label>
                  <input
                    id="auth-reset-code"
                    type="text"
                    required
                    maxLength={6}
                    pattern="\d{6}"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="000000"
                  />
                </div>
                <div>
                  <label
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                    htmlFor="auth-new-pw"
                  >
                    New Password
                  </label>
                  <input
                    id="auth-new-pw"
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="Minimum 6 characters"
                  />
                </div>
                <div>
                  <label
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                    htmlFor="auth-confirm-new-pw"
                  >
                    Confirm New Password
                  </label>
                  <input
                    id="auth-confirm-new-pw"
                    type="password"
                    required
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="Re-enter new password"
                  />
                </div>
              </>
            )}

            {!isForgotMode && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-sm font-medium text-slate-700" htmlFor="auth-password">
                    {isSetupMode ? 'Create Password' : 'Password'}
                  </label>
                  {!isOwnerPortal && mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={isSetupMode ? 6 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  placeholder={isSetupMode ? 'Minimum 6 characters' : 'Enter password'}
                />
              </div>
            )}

            {isSetupMode && (
              <div>
                <label
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                  htmlFor="auth-confirm"
                >
                  Confirm Password
                </label>
                <input
                  id="auth-confirm"
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  placeholder="Re-enter password"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full mt-2 py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50"
            >
              {submitting
                ? 'Please wait...'
                : isSetupMode
                  ? 'Create Platform Owner Account'
                  : isForgotMode
                    ? forgotStep === 'request'
                      ? 'Request Reset Code'
                      : 'Update Password'
                    : isOwnerPortal
                      ? 'Sign In to Owner Dashboard'
                      : 'Sign In to Restaurant POS'}
            </button>

            {isForgotMode && (
              <div className="pt-1 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setForgotStep((s) => (s === 'request' ? 'reset' : 'request'))
                  }
                  className="text-blue-600 hover:text-blue-700 font-medium"
                >
                  {forgotStep === 'request'
                    ? 'Already have a 6-digit code?'
                    : 'Request a new code'}
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-slate-600 hover:text-slate-900 font-medium"
                >
                  Back to Sign In
                </button>
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
