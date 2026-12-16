import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  ChefHat,
  Clock,
  Edit3,
  KeyRound,
  LogOut,
  Plus,
  Radio,
  RefreshCw,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { onValue, ref } from 'firebase/database';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useRealtimeCollection } from '../hooks/useRealtimeCollection.ts';
import {
  firebaseConfig,
  getFirebaseAuth,
  getMissingFirebaseEnvVars,
  getRealtimeDb,
  isFirebaseConfigured,
} from '../lib/firebase.ts';
import { deleteRecord, setRecord } from '../services/realtimeDb.ts';

export type KitchenTicketStatus = 'pending' | 'preparing' | 'ready' | 'served';

export interface KitchenTicket extends Record<string, unknown> {
  title: string;
  tableLabel: string;
  notes: string;
  status: KitchenTicketStatus;
  createdByUid: string;
  createdByEmail?: string;
  tenantName?: string;
  createdAt?: number;
  updatedAt?: number;
}

interface CollaboratorRecord extends Record<string, unknown> {
  email: string;
  addedAt: number;
}

interface LiveKitchenSyncPageProps {
  workspaceTitle: string;
  defaultEmail?: string;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const STATUS_LABELS: Record<KitchenTicketStatus, string> = {
  pending: 'Pending',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Served',
};

const STATUS_STYLES: Record<KitchenTicketStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  preparing: 'bg-blue-50 text-blue-800 border-blue-200',
  ready: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  served: 'bg-slate-100 text-slate-700 border-slate-200',
};

const NEXT_STATUS: Record<KitchenTicketStatus, KitchenTicketStatus | null> = {
  pending: 'preparing',
  preparing: 'ready',
  ready: 'served',
  served: null,
};

const NEXT_STATUS_LABEL: Record<KitchenTicketStatus, string | null> = {
  pending: 'Start Preparing',
  preparing: 'Mark Ready',
  ready: 'Mark Served',
  served: null,
};

export function LiveKitchenSyncPage({
  workspaceTitle,
  defaultEmail,
  onSuccess,
  onError,
}: LiveKitchenSyncPageProps) {
  const missingEnvVars = useMemo(() => getMissingFirebaseEnvVars(), []);

  // Firebase Auth & Live Socket (.info/connected) state
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [authChecking, setAuthChecking] = useState(isFirebaseConfigured);
  const [rtdbConnected, setRtdbConnected] = useState<boolean | null>(null);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authEmail, setAuthEmail] = useState(defaultEmail ?? '');
  const [authPassword, setAuthPassword] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState('');

  // Workspace selector (defaults to signed-in user's UID; staff can join an owner's workspace UID)
  const [customWorkspaceUid, setCustomWorkspaceUid] = useState('');
  const activeWorkspaceUid = customWorkspaceUid.trim() || fbUser?.uid || null;
  const isOwnerOfWorkspace = Boolean(fbUser && activeWorkspaceUid === fbUser.uid);

  // Real-time tickets collection via onValue()
  const ticketsPath = activeWorkspaceUid
    ? `workspaces/${activeWorkspaceUid}/kitchenTickets`
    : null;
  const {
    items: tickets,
    loading: ticketsLoading,
    mutating: ticketsMutating,
    error: ticketsError,
    clearError: clearTicketsError,
    refresh: refreshTickets,
    createItem,
    updateItem,
    deleteItem,
  } = useRealtimeCollection<KitchenTicket>(ticketsPath, {
    enabled: Boolean(isFirebaseConfigured && fbUser && activeWorkspaceUid),
  });

  // Collaborators collection via onValue()
  const collaboratorsPath =
    fbUser && isOwnerOfWorkspace ? `workspaces/${fbUser.uid}/collaborators` : null;
  const {
    items: collaborators,
    error: collaboratorsError,
  } = useRealtimeCollection<CollaboratorRecord>(collaboratorsPath, {
    enabled: Boolean(isFirebaseConfigured && fbUser && isOwnerOfWorkspace),
  });

  // Create form state
  const [title, setTitle] = useState('');
  const [tableLabel, setTableLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [initialStatus, setInitialStatus] = useState<KitchenTicketStatus>('pending');
  const [statusFilter, setStatusFilter] = useState<'all' | KitchenTicketStatus>('all');

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTableLabel, setEditTableLabel] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStatus, setEditStatus] = useState<KitchenTicketStatus>('pending');

  // Collaborator add form
  const [showCollabPanel, setShowCollabPanel] = useState(false);
  const [collabUid, setCollabUid] = useState('');
  const [collabEmail, setCollabEmail] = useState('');
  const [collabSaving, setCollabSaving] = useState(false);

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setAuthChecking(false);
      return;
    }
    const auth = getFirebaseAuth();
    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      setFbUser(nextUser);
      setAuthChecking(false);
    });

    const db = getRealtimeDb();
    const connectedRef = ref(db, '.info/connected');
    const unsubConn = onValue(
      connectedRef,
      (snap) => {
        setRtdbConnected(snap.val() === true);
      },
      () => {
        setRtdbConnected(false);
      }
    );

    return () => {
      unsubAuth();
      unsubConn();
    };
  }, []);

  async function handleEmailAuth(e: FormEvent) {
    e.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);
    try {
      const auth = getFirebaseAuth();
      if (authMode === 'signup') {
        await createUserWithEmailAndPassword(auth, authEmail.trim(), authPassword);
        onSuccess('Firebase account created and connected to Realtime Database.');
      } else {
        await signInWithEmailAndPassword(auth, authEmail.trim(), authPassword);
        onSuccess('Signed in to Firebase Realtime Database.');
      }
      setAuthPassword('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Firebase authentication failed.';
      setAuthError(msg);
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleGoogleSignIn() {
    setAuthError('');
    setAuthSubmitting(true);
    try {
      const auth = getFirebaseAuth();
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
      onSuccess('Signed in with Google for Firebase Realtime Database.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setAuthError(msg);
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleFirebaseSignOut() {
    try {
      await signOut(getFirebaseAuth());
      setCustomWorkspaceUid('');
      onSuccess('Signed out of Firebase Realtime Database.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to sign out.');
    }
  }

  async function handleCreateTicket(e: FormEvent) {
    e.preventDefault();
    if (!fbUser) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      onError('Please enter a ticket or dish order title.');
      return;
    }
    try {
      await createItem({
        title: trimmedTitle.slice(0, 120),
        tableLabel: tableLabel.trim().slice(0, 40),
        notes: notes.trim().slice(0, 300),
        status: initialStatus,
        createdByUid: fbUser.uid,
        createdByEmail: fbUser.email ?? undefined,
        tenantName: workspaceTitle.slice(0, 120),
      });
      setTitle('');
      setTableLabel('');
      setNotes('');
      setInitialStatus('pending');
      onSuccess('Live ticket added to Firebase Realtime Database.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create ticket.');
    }
  }

  async function handleAdvanceStatus(ticketId: string, currentStatus: KitchenTicketStatus) {
    const next = NEXT_STATUS[currentStatus];
    if (!next) return;
    try {
      await updateItem(ticketId, { status: next });
      onSuccess(`Ticket marked as ${STATUS_LABELS[next]}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  }

  function startEditing(ticket: { id: string } & KitchenTicket) {
    setEditingId(ticket.id);
    setEditTitle(ticket.title);
    setEditTableLabel(ticket.tableLabel || '');
    setEditNotes(ticket.notes || '');
    setEditStatus(ticket.status);
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingId) return;
    const trimmed = editTitle.trim();
    if (!trimmed) {
      onError('Ticket title cannot be empty.');
      return;
    }
    try {
      await updateItem(editingId, {
        title: trimmed.slice(0, 120),
        tableLabel: editTableLabel.trim().slice(0, 40),
        notes: editNotes.trim().slice(0, 300),
        status: editStatus,
      });
      setEditingId(null);
      onSuccess('Ticket updated in Firebase Realtime Database.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update ticket.');
    }
  }

  async function handleDeleteTicket(ticketId: string) {
    try {
      await deleteItem(ticketId);
      if (editingId === ticketId) setEditingId(null);
      onSuccess('Ticket deleted from Firebase Realtime Database.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to delete ticket.');
    }
  }

  async function handleAddCollaborator(e: FormEvent) {
    e.preventDefault();
    if (!fbUser || !isOwnerOfWorkspace) return;
    const uid = collabUid.trim();
    const email = collabEmail.trim();
    if (!uid || !email) {
      onError('Enter both staff Firebase UID and email.');
      return;
    }
    setCollabSaving(true);
    try {
      await setRecord<CollaboratorRecord>(`workspaces/${fbUser.uid}/collaborators/${uid}`, {
        email,
        addedAt: Date.now(),
      });
      setCollabUid('');
      setCollabEmail('');
      onSuccess('Staff collaborator added to workspace.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to add collaborator.');
    } finally {
      setCollabSaving(false);
    }
  }

  async function handleRemoveCollaborator(uid: string) {
    if (!fbUser || !isOwnerOfWorkspace) return;
    try {
      await deleteRecord(`workspaces/${fbUser.uid}/collaborators/${uid}`);
      onSuccess('Collaborator removed.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to remove collaborator.');
    }
  }

  const sortedTickets = useMemo(() => {
    return [...tickets]
      .filter((t) => statusFilter === 'all' || t.status === statusFilter)
      .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0));
  }, [tickets, statusFilter]);

  const counts = useMemo(() => {
    const summary = { pending: 0, preparing: 0, ready: 0, served: 0 };
    for (const t of tickets) {
      if (t.status in summary) {
        summary[t.status] += 1;
      }
    }
    return summary;
  }, [tickets]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Live Kitchen Sync
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-semibold rounded-md border ${
                isFirebaseConfigured && fbUser
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              {isFirebaseConfigured && fbUser
                ? 'Firebase RTDB Live'
                : isFirebaseConfigured
                  ? 'Sign-In Required'
                  : 'Config Required'}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Real-time kitchen &amp; counter ticket board powered by Firebase Realtime Database{' '}
            <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">onValue()</code>
            . Changes sync instantly across devices without refreshing.
          </p>
        </div>

        {fbUser && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshTickets()}
              disabled={ticketsLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${ticketsLoading ? 'animate-spin' : ''}`} />
              Read Now
            </button>
            <button
              type="button"
              onClick={() => void handleFirebaseSignOut()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out Firebase
            </button>
          </div>
        )}
      </div>

      {/* Live DB Configuration & Connection Diagnostics Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div className="flex items-start gap-2.5">
          <span
            className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
              isFirebaseConfigured ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
          />
          <div className="min-w-0">
            <div className="font-semibold text-slate-900">
              1. Firebase Config: {isFirebaseConfigured ? 'Configured' : 'Missing'}
            </div>
            <div className="text-slate-500 font-mono truncate">
              {isFirebaseConfigured
                ? `${firebaseConfig.projectId} · ${firebaseConfig.databaseURL}`
                : `${missingEnvVars.length} variable(s) missing`}
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2.5">
          <span
            className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
              !isFirebaseConfigured
                ? 'bg-slate-300'
                : rtdbConnected === true
                  ? 'bg-emerald-500'
                  : 'bg-amber-500'
            }`}
          />
          <div>
            <div className="font-semibold text-slate-900">
              2. Realtime DB Socket:{' '}
              {!isFirebaseConfigured
                ? 'Not Configured'
                : rtdbConnected === true
                  ? 'Connected'
                  : rtdbConnected === false
                    ? 'Connecting / Offline'
                    : 'Checking...'}
            </div>
            <div className="text-slate-500">Live status via .info/connected</div>
          </div>
        </div>

        <div className="flex items-start gap-2.5">
          <span
            className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
              !fbUser
                ? 'bg-slate-300'
                : ticketsError
                  ? 'bg-red-500'
                  : 'bg-emerald-500'
            }`}
          />
          <div>
            <div className="font-semibold text-slate-900">
              3. Auth &amp; Security Rules:{' '}
              {!isFirebaseConfigured
                ? 'Waiting for Config'
                : !fbUser
                  ? 'Sign-In Required'
                  : ticketsError
                    ? 'Rules / Access Error'
                    : 'Verified & Active'}
            </div>
            <div className="text-slate-500 truncate">
              {fbUser ? fbUser.email || fbUser.uid : 'Sign in below to read/write data'}
            </div>
          </div>
        </div>
      </div>

      {/* State 1: Missing Firebase Env Config */}
      {!isFirebaseConfigured ? (
        <div className="bg-white border border-amber-200 rounded-lg p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Connect Your Firebase Realtime Database Project
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Firebase SDK is ready in <code className="font-mono text-xs">src/lib/firebase.ts</code>,
                but the required environment variables are not set yet. Existing POS billing and
                invoice features continue working normally.
              </p>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-4">
            <div className="text-xs font-semibold text-slate-700 mb-2">
              Missing Environment Variables:
            </div>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-xs text-slate-800">
              {missingEnvVars.map((envVar) => (
                <li key={envVar} className="flex items-center gap-1.5">
                  <span className="text-amber-600 font-bold" aria-hidden="true">-</span>
                  {envVar}
                </li>
              ))}
            </ul>
          </div>

          <div className="text-xs text-slate-600 space-y-1">
            <p>
              1. Add the <code className="font-mono">VITE_FIREBASE_*</code> variables from your
              Firebase Console (Project Settings → Web App) to your <code className="font-mono">.env</code>{' '}
              or environment secrets and restart the server.
            </p>
            <p>
              2. Deploy <code className="font-mono">database.rules.json</code> to your Firebase
              Realtime Database and enable Authentication (Email/Password or Google).
            </p>
          </div>
        </div>
      ) : authChecking ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
          Checking Firebase session...
        </div>
      ) : !fbUser ? (
        /* State 2: Firebase Auth Gate (required by secure database.rules.json) */
        <div className="max-w-lg bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Sign in to Firebase Realtime Database
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Your Realtime Database security rules require an authenticated Firebase user before
                reading or writing live kitchen tickets.
              </p>
            </div>
          </div>

          {authError && (
            <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
              {authError}
            </div>
          )}

          <div className="flex gap-2 border-b border-slate-200 pb-3">
            <button
              type="button"
              onClick={() => {
                setAuthMode('signin');
                setAuthError('');
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                authMode === 'signin'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('signup');
                setAuthError('');
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                authMode === 'signup'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleEmailAuth} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="fb-email">
                Firebase Email
              </label>
              <input
                id="fb-email"
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="kitchen@spicegardenkitchen.in"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="fb-pw">
                Password
              </label>
              <input
                id="fb-pw"
                type="password"
                required
                minLength={6}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-md disabled:opacity-50"
            >
              {authSubmitting
                ? 'Connecting...'
                : authMode === 'signup'
                  ? 'Create Firebase Account'
                  : 'Sign In & Connect Live'}
            </button>
          </form>

          <div className="relative flex py-1 items-center">
            <div className="flex-grow border-t border-slate-200" />
            <span className="shrink mx-3 text-[11px] text-slate-400 uppercase">or</span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <button
            type="button"
            onClick={() => void handleGoogleSignIn()}
            disabled={authSubmitting}
            className="w-full py-2.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-semibold rounded-md disabled:opacity-50"
          >
            Continue with Google
          </button>
        </div>
      ) : (
        /* State 3: Connected Live Realtime Database Workspace */
        <div className="space-y-6">
          {/* Connection & Workspace Bar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5 text-xs">
              <div className="flex items-center gap-2 text-slate-900 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Connected as {fbUser.email || fbUser.uid}</span>
              </div>
              <div className="text-slate-500 font-mono">
                Your UID: <span className="text-slate-800">{fbUser.uid}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={customWorkspaceUid}
                onChange={(e) => setCustomWorkspaceUid(e.target.value)}
                placeholder="Optional: Join owner Workspace UID..."
                aria-label="Workspace UID"
                className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md w-60 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              {customWorkspaceUid && (
                <button
                  type="button"
                  onClick={() => setCustomWorkspaceUid('')}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  My Workspace
                </button>
              )}
              {isOwnerOfWorkspace && (
                <button
                  type="button"
                  onClick={() => setShowCollabPanel((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  <Users className="w-3.5 h-3.5" />
                  Staff Access ({collaborators.length})
                </button>
              )}
            </div>
          </div>

          {/* Optional Collaborators Panel (Owner only) */}
          {showCollabPanel && isOwnerOfWorkspace && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-slate-900">
                  Authorized Staff UIDs for This Workspace
                </h2>
                <button
                  type="button"
                  onClick={() => setShowCollabPanel(false)}
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {collaboratorsError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">
                  {collaboratorsError}
                </div>
              )}
              <form onSubmit={handleAddCollaborator} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={collabUid}
                  onChange={(e) => setCollabUid(e.target.value)}
                  placeholder="Staff Firebase UID"
                  className="flex-1 min-w-[180px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                />
                <input
                  type="email"
                  value={collabEmail}
                  onChange={(e) => setCollabEmail(e.target.value)}
                  placeholder="Staff Email"
                  className="flex-1 min-w-[180px] px-3 py-1.5 text-xs border border-slate-300 rounded-md"
                />
                <button
                  type="submit"
                  disabled={collabSaving}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {collabSaving ? 'Adding...' : 'Allow Staff'}
                </button>
              </form>
              {collaborators.length > 0 && (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                  {collaborators.map((c) => (
                    <div key={c.id} className="px-3 py-2 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-medium text-slate-900">{c.email}</span>
                        <span className="ml-2 font-mono text-slate-500">{c.id}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveCollaborator(c.id)}
                        className="text-red-600 hover:text-red-700 font-medium"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Error Banner */}
          {ticketsError && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-lg flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-red-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{ticketsError}</span>
              </div>
              <button
                type="button"
                onClick={clearTicketsError}
                className="text-red-500 hover:text-red-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Status Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {(
              [
                { key: 'pending', label: 'Pending' },
                { key: 'preparing', label: 'Preparing' },
                { key: 'ready', label: 'Ready' },
                { key: 'served', label: 'Served' },
              ] as const
            ).map((stat) => (
              <button
                key={stat.key}
                type="button"
                onClick={() =>
                  setStatusFilter((prev) => (prev === stat.key ? 'all' : stat.key))
                }
                className={`text-left bg-white border rounded-lg p-4 transition-colors ${
                  statusFilter === stat.key
                    ? 'border-blue-600 ring-1 ring-blue-600'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-medium text-slate-500">{stat.label}</div>
                <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {counts[stat.key]}
                </div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            {/* Create Kitchen Ticket Form */}
            <form
              onSubmit={handleCreateTicket}
              className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
            >
              <div className="flex items-center gap-2">
                <ChefHat className="w-4 h-4 text-blue-600" />
                <h2 className="font-display text-base font-bold text-slate-900">
                  New Kitchen Ticket
                </h2>
              </div>

              <div>
                <label
                  className="block text-xs font-medium text-slate-700 mb-1"
                  htmlFor="ticket-title"
                >
                  Order / Dish Summary *
                </label>
                <input
                  id="ticket-title"
                  type="text"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., 2x Paneer Tikka, 1x Masala Dosa"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    className="block text-xs font-medium text-slate-700 mb-1"
                    htmlFor="ticket-table"
                  >
                    Table / Counter
                  </label>
                  <input
                    id="ticket-table"
                    type="text"
                    maxLength={40}
                    value={tableLabel}
                    onChange={(e) => setTableLabel(e.target.value)}
                    placeholder="Table 4 or Direct"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    className="block text-xs font-medium text-slate-700 mb-1"
                    htmlFor="ticket-status"
                  >
                    Initial Status
                  </label>
                  <select
                    id="ticket-status"
                    value={initialStatus}
                    onChange={(e) => setInitialStatus(e.target.value as KitchenTicketStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="pending">Pending</option>
                    <option value="preparing">Preparing</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  className="block text-xs font-medium text-slate-700 mb-1"
                  htmlFor="ticket-notes"
                >
                  Chef Notes
                </label>
                <textarea
                  id="ticket-notes"
                  rows={2}
                  maxLength={300}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Less spicy, extra chutney..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <button
                type="submit"
                disabled={ticketsMutating}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-md disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                {ticketsMutating ? 'Saving...' : 'Push Live Ticket'}
              </button>
            </form>

            {/* Real-Time Tickets List */}
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Real-Time Ticket Queue
                  </h2>
                  <p className="text-xs text-slate-500">
                    {ticketsLoading
                      ? 'Syncing with Firebase Realtime Database...'
                      : `${sortedTickets.length} ticket${sortedTickets.length === 1 ? '' : 's'} shown`}
                  </p>
                </div>

                {statusFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                  >
                    Show All ({tickets.length})
                  </button>
                )}
              </div>

              {ticketsLoading ? (
                <div className="p-6 space-y-3">
                  {Array.from({ length: 3 }).map((_, idx) => (
                    <div key={idx} className="h-20 bg-slate-100 rounded-md" />
                  ))}
                </div>
              ) : sortedTickets.length === 0 ? (
                <div className="p-12 text-center">
                  <Clock className="w-9 h-9 text-slate-300 mx-auto" />
                  <h3 className="mt-3 font-display text-sm font-semibold text-slate-900">
                    No live tickets yet
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Push a kitchen ticket on the left — updates sync automatically across devices.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {sortedTickets.map((ticket) => {
                    const nextStatusLabel = NEXT_STATUS_LABEL[ticket.status];
                    const isEditing = editingId === ticket.id;

                    return (
                      <div key={ticket.id} className="p-4 space-y-3">
                        {isEditing ? (
                          <form onSubmit={handleSaveEdit} className="space-y-3 bg-slate-50 p-3 rounded-md border border-slate-200">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <input
                                type="text"
                                required
                                maxLength={120}
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                className="sm:col-span-2 px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                              />
                              <input
                                type="text"
                                maxLength={40}
                                value={editTableLabel}
                                onChange={(e) => setEditTableLabel(e.target.value)}
                                placeholder="Table / Direct"
                                className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                              />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <input
                                type="text"
                                maxLength={300}
                                value={editNotes}
                                onChange={(e) => setEditNotes(e.target.value)}
                                placeholder="Notes"
                                className="sm:col-span-2 px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                              />
                              <select
                                value={editStatus}
                                onChange={(e) =>
                                  setEditStatus(e.target.value as KitchenTicketStatus)
                                }
                                className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                              >
                                <option value="pending">Pending</option>
                                <option value="preparing">Preparing</option>
                                <option value="ready">Ready</option>
                                <option value="served">Served</option>
                              </select>
                            </div>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={ticketsMutating}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
                              >
                                Save Changes
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                                    STATUS_STYLES[ticket.status]
                                  }`}
                                >
                                  {STATUS_LABELS[ticket.status]}
                                </span>
                                {ticket.tableLabel && (
                                  <span className="font-mono text-xs font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                                    {ticket.tableLabel}
                                  </span>
                                )}
                                <h3 className="text-sm font-semibold text-slate-900 break-words">
                                  {ticket.title}
                                </h3>
                              </div>
                              {ticket.notes && (
                                <p className="text-xs text-slate-600 break-words">{ticket.notes}</p>
                              )}
                              <div className="text-[11px] text-slate-400 font-mono">
                                {ticket.createdAt
                                  ? new Date(Number(ticket.createdAt)).toLocaleTimeString('en-IN', {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })
                                  : 'Just now'}
                                {ticket.createdByEmail ? ` · ${ticket.createdByEmail}` : ''}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {nextStatusLabel && (
                                <button
                                  type="button"
                                  disabled={ticketsMutating}
                                  onClick={() => void handleAdvanceStatus(ticket.id, ticket.status)}
                                  className="px-2.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-50"
                                >
                                  {nextStatusLabel}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => startEditing(ticket)}
                                aria-label="Edit ticket"
                                className="p-1.5 text-slate-600 hover:text-slate-900 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={ticketsMutating}
                                onClick={() => void handleDeleteTicket(ticket.id)}
                                aria-label="Delete ticket"
                                className="p-1.5 text-red-600 hover:text-red-700 bg-white border border-slate-300 rounded-md hover:bg-red-50 disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
