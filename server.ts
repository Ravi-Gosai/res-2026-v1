import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { calculateBillTotals } from './shared/money.ts';
import type {
  AuthUser,
  CreateInvoicePayload,
  CreateKotPayload,
  DiningArea,
  DiningTableMeta,
  FoodType,
  GstRateSlabReportRow,
  InventoryUnit,
  Invoice,
  InvoiceDailyReportRow,
  InvoiceReportSummary,
  ItemWiseSalesReportRow,
  KitchenStation,
  AggregatorChannel,
  KotItem,
  KotOrder,
  KotStatus,
  MenuCategory,
  MenuItem,
  MenuItemRecipe,
  OrderType,
  OrderTypeReportRow,
  OwnerPasswordResetNotice,
  PaymentMethod,
  PayoutImportRowInput,
  ProfitLossSummary,
  PurchaseItem,
  PurchaseRecord,
  RawMaterial,
  RecipeIngredient,
  ReportsAndGstPayload,
  RestaurantSettings,
  RestaurantTenant,
  RiderStatus,
  StockMovement,
  StockMovementType,
  SubscriptionPayment,
  SubscriptionPaymentMethod,
  SubscriptionPlan,
  SubscriptionStatus,
  Supplier,
  TableFloorStatus,
  TableOrder,
  TableOrderLine,
  TableSummary,
  TaxRate,
  TenantAccountSummary,
  TenantSubscription,
  TenantSubscriptionSummary,
  TopSellingItemRow,
  UserRole,
  ZomatoMenuMapping,
  ZomatoOrderStatus,
} from './shared/types.ts';
import {
  PLATFORM_OWNER_TENANT_ID,
  UPLOADS_DIR,
  addMonthsIso,
  createDefaultTaxRatesForTenant,
  ensureTenantDiningLayout,
  hashPassword,
  loadDatabase,
  saveDatabase,
  verifyPassword,
  type DatabaseState,
  type StoredPasswordReset,
  type StoredUser,
} from './server/store.ts';
import {
  appendZomatoSyncLog,
  broadcastZomatoEvent,
  bulkPushOnlineMenu,
  bulkToggleOnlineMenuAvailability,
  computeChannelReconciliation,
  dispatchOutboundZomatoCallback,
  getOrCreateOnlineChannel,
  getOrCreateOnlineChannels,
  getOrCreateZomatoConfig,
  importAggregatorPayoutRows,
  ingestZomatoOrder,
  isSafeOutboundWebhookUrl,
  reconcileOnlineOrder,
  registerZomatoSseClient,
  sanitizeOnlineChannelConfig,
  sanitizeZomatoConfig,
  syncExpiredMenuDisables,
  syncInventoryDepletionToOnlineChannels,
  syncMenuItemToZomato,
  syncStoreSchedules,
  timingSafeSecretMatch,
  transitionZomatoOrderStatus,
  unregisterZomatoSseClient,
  updateOrderRiderStatus,
  type IncomingZomatoOrderPayload,
} from './server/zomato.ts';

interface SessionPayload {
  uid: string;
  tid: string;
  role: UserRole;
  exp: number;
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
}

const PORT = 3000;
const DEFAULT_RESTAURANT_TABLES = 10;
const MAX_ALLOWED_TABLES = 50;
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

function getEnvAdminPasscode(): string {
  return process.env.ADMIN_PASSCODE?.trim() ?? '';
}

function timingSafeStringMatch(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function signSessionToken(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const bufA = Buffer.from(providedSig, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.uid || !parsed.tid || !parsed.role || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeUser(u: StoredUser): AuthUser {
  return {
    id: u.id,
    tenantId: u.tenantId,
    name: u.name,
    email: u.email,
    role: u.role,
    isActive: u.isActive,
    createdAt: u.createdAt,
  };
}

function recordAudit(
  user: AuthUser,
  action: string,
  entityType: string,
  entityId: string,
  details: string,
  targetTenantId?: string
): void {
  const db = loadDatabase();
  db.auditLogs.unshift({
    id: `audit_${crypto.randomUUID()}`,
    tenantId: targetTenantId ?? user.tenantId,
    userId: user.id,
    userName: user.name,
    action,
    entityType,
    entityId,
    details,
    createdAt: new Date().toISOString(),
  });
  if (db.auditLogs.length > 1000) {
    db.auditLogs.length = 1000;
  }
  saveDatabase(db);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function pruneExpiredPasswordResets(db: DatabaseState): boolean {
  const nowMs = Date.now();
  const before = db.passwordResets.length;
  db.passwordResets = db.passwordResets.filter(
    (r) => r.attemptsLeft > 0 && new Date(r.expiresAt).getTime() > nowMs
  );
  if (db.passwordResets.length !== before) {
    saveDatabase(db);
    return true;
  }
  return false;
}

function syncExpiredSubscriptions(db: DatabaseState): boolean {
  let changed = false;
  const nowMs = Date.now();
  for (const sub of db.subscriptions) {
    if (
      (sub.status === 'active' || sub.status === 'trial') &&
      new Date(sub.endsAt).getTime() <= nowMs
    ) {
      sub.status = 'expired';
      sub.updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) {
    saveDatabase(db);
  }
  return changed;
}

function computeEffectiveSubscriptionStatus(
  restaurant: RestaurantTenant | undefined,
  sub: TenantSubscription | undefined
): SubscriptionStatus | 'none' {
  if (!restaurant || !restaurant.isActive) return 'suspended';
  if (!sub) return 'none';
  if (sub.status === 'suspended') return 'suspended';
  if (sub.status === 'expired') return 'expired';
  if (new Date(sub.endsAt).getTime() <= Date.now()) return 'expired';
  return sub.status;
}

function buildTenantSubscriptionSummary(
  db: DatabaseState,
  tenantId: string
): TenantSubscriptionSummary {
  syncExpiredSubscriptions(db);
  const restaurant = db.restaurants.find((r) => r.id === tenantId);
  const sub = db.subscriptions.find((s) => s.tenantId === tenantId) ?? null;
  const effectiveStatus = computeEffectiveSubscriptionStatus(restaurant, sub ?? undefined);
  const msRemaining = sub ? new Date(sub.endsAt).getTime() - Date.now() : 0;
  const daysRemaining = sub ? Math.max(0, Math.ceil(msRemaining / (1000 * 60 * 60 * 24))) : 0;

  return {
    subscription: sub,
    effectiveStatus,
    daysRemaining,
    menuItemsUsed: db.menuItems.filter((m) => m.tenantId === tenantId).length,
    operatorsUsed: db.users.filter((u) => u.tenantId === tenantId && u.role !== 'owner').length,
  };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Authentication required.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ message: 'Session expired or invalid.' });
    return;
  }

  const db = loadDatabase();
  if (payload.uid === 'env_owner_virtual') {
    if (!getEnvAdminPasscode()) {
      res.status(401).json({ message: 'Invalid session.' });
      return;
    }
    req.authUser = {
      id: 'env_owner_virtual',
      tenantId: PLATFORM_OWNER_TENANT_ID,
      name: 'Platform Owner',
      email: 'owner@restaurantos.in',
      role: 'owner',
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    next();
    return;
  }

  const found = db.users.find(
    (u) => u.id === payload.uid && u.tenantId === payload.tid && u.isActive
  );
  if (!found) {
    res.status(401).json({ message: 'User account inactive or not found.' });
    return;
  }
  req.authUser = sanitizeUser(found);
  next();
}

function requireOwner(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'owner') {
    res.status(403).json({ message: 'Platform Owner permissions required.' });
    return;
  }
  next();
}

function requireTenantUser(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role === 'owner') {
    res.status(403).json({
      message: 'Please sign in with a restaurant user account to access restaurant billing and menus.',
    });
    return;
  }
  next();
}

function requireTenantAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'admin') {
    res.status(403).json({ message: 'Restaurant administrator permissions required.' });
    return;
  }
  next();
}

function requireActiveSubscription(req: AuthedRequest, res: Response, next: NextFunction): void {
  const db = loadDatabase();
  const tenantId = req.authUser!.tenantId;
  const summary = buildTenantSubscriptionSummary(db, tenantId);
  if (summary.effectiveStatus !== 'active' && summary.effectiveStatus !== 'trial') {
    res.status(402).json({
      message:
        summary.effectiveStatus === 'suspended'
          ? 'This restaurant subscription is currently suspended. Contact the platform owner.'
          : 'Your monthly subscription has expired and your account is inactive for new orders. Pay your subscription directly inside Billing / POS to reactivate automatically.',
    });
    return;
  }
  next();
}

function formatInvoiceNumber(settings: RestaurantSettings): string {
  const year = new Date().getFullYear();
  const seq = String(settings.nextInvoiceNumber).padStart(
    Math.max(3, Math.min(8, settings.invoicePadding || 4)),
    '0'
  );
  const prefix = settings.invoicePrefix.trim() || 'INV';
  return `${prefix}-${year}-${seq}`;
}

async function startServer() {
  const initialDb = loadDatabase();
  syncExpiredMenuDisables(initialDb);
  syncStoreSchedules(initialDb);
  setInterval(() => {
    try {
      const currentDb = loadDatabase();
      syncExpiredMenuDisables(currentDb);
      syncStoreSchedules(currentDb);
    } catch {
      // Ignore background timer errors
    }
  }, 15000);

  const app = express();
  app.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // --- Auth Endpoints ---
  app.get('/api/auth/status', (_req, res) => {
    const db = loadDatabase();
    const hasOwner = db.users.some((u) => u.role === 'owner' && u.isActive);
    res.json({
      initialized: hasOwner,
      hasAnyUsers: db.users.length > 0,
      envPasscodeConfigured: Boolean(getEnvAdminPasscode()),
      platformName: 'RestaurantOS',
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const db = loadDatabase();
    const envPasscode = getEnvAdminPasscode();
    const hasOwner = db.users.some((u) => u.role === 'owner' && u.isActive);
    if (hasOwner || envPasscode) {
      res.status(409).json({ message: 'Platform Owner account is already initialized. Please sign in.' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2) {
      res.status(422).json({ message: 'Name must be at least 2 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(422).json({ message: 'Enter a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(422).json({ message: 'Password must be at least 6 characters.' });
      return;
    }

    const existingUser = db.users.find((u) => u.email.toLowerCase() === email);
    if (existingUser) {
      if (!verifyPassword(password, existingUser.passwordHash)) {
        res.status(401).json({
          message:
            'This email is already registered. Enter its current password to claim Main Owner access, or use a different email.',
        });
        return;
      }
      existingUser.role = 'owner';
      existingUser.tenantId = PLATFORM_OWNER_TENANT_ID;
      existingUser.isActive = true;
      if (name.length >= 2) {
        existingUser.name = name;
      }
      saveDatabase(db);

      const promotedUser = sanitizeUser(existingUser);
      recordAudit(
        promotedUser,
        'auth.owner_claimed',
        'user',
        promotedUser.id,
        `Upgraded initial account (${email}) to Platform Owner`
      );
      const token = signSessionToken({
        uid: promotedUser.id,
        tid: promotedUser.tenantId,
        role: promotedUser.role,
        exp: Date.now() + SESSION_TTL_MS,
      });
      res.status(200).json({ token, user: promotedUser });
      return;
    }

    const now = new Date().toISOString();
    const ownerUser: StoredUser = {
      id: `usr_${crypto.randomUUID()}`,
      tenantId: PLATFORM_OWNER_TENANT_ID,
      name,
      email,
      role: 'owner',
      passwordHash: hashPassword(password),
      isActive: true,
      createdAt: now,
    };

    db.users.push(ownerUser);
    saveDatabase(db);

    const safeUser = sanitizeUser(ownerUser);
    recordAudit(safeUser, 'auth.owner_claimed', 'user', safeUser.id, `Initialized Platform Owner (${email})`);

    const token = signSessionToken({
      uid: safeUser.id,
      tid: safeUser.tenantId,
      role: safeUser.role,
      exp: Date.now() + SESSION_TTL_MS,
    });
    res.status(201).json({ token, user: safeUser });
  });

  app.post(
    '/api/auth/claim-owner',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (_req: AuthedRequest, res) => {
      res.status(403).json({
        message: 'Restaurant accounts cannot claim Platform Owner access.',
      });
    }
  );

  app.post('/api/auth/login', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const portal =
      req.body?.portal === 'owner' || req.body?.portal === 'restaurant'
        ? (req.body.portal as 'owner' | 'restaurant')
        : undefined;
    if (!email || !password) {
      res.status(422).json({ message: 'Email and password are required.' });
      return;
    }

    const db = loadDatabase();
    const envPasscode = getEnvAdminPasscode();

    if (envPasscode && timingSafeStringMatch(password, envPasscode)) {
      const existingOwner = db.users.find(
        (u) => u.email.toLowerCase() === email && u.role === 'owner' && u.isActive
      );
      if (existingOwner) {
        if (portal === 'restaurant') {
          res.status(403).json({
            message: 'Platform Owners must sign in at the Platform Owner URL (/owner).',
          });
          return;
        }
        const safe = sanitizeUser(existingOwner);
        const token = signSessionToken({
          uid: safe.id,
          tid: safe.tenantId,
          role: safe.role,
          exp: Date.now() + SESSION_TTL_MS,
        });
        res.json({ token, user: safe });
        return;
      }
      if (email === 'owner@restaurantos.in') {
        if (portal === 'restaurant') {
          res.status(403).json({
            message: 'Platform Owners must sign in at the Platform Owner URL (/owner).',
          });
          return;
        }
        const virtualOwner: AuthUser = {
          id: 'env_owner_virtual',
          tenantId: PLATFORM_OWNER_TENANT_ID,
          name: 'Platform Owner',
          email: 'owner@restaurantos.in',
          role: 'owner',
          isActive: true,
          createdAt: new Date().toISOString(),
        };
        const token = signSessionToken({
          uid: virtualOwner.id,
          tid: virtualOwner.tenantId,
          role: virtualOwner.role,
          exp: Date.now() + SESSION_TTL_MS,
        });
        res.json({ token, user: virtualOwner });
        return;
      }
    }

    const user = db.users.find((u) => u.email.toLowerCase() === email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ message: 'Invalid email or password.' });
      return;
    }
    if (!user.isActive) {
      res.status(403).json({ message: 'Your user account has been deactivated. Contact your administrator.' });
      return;
    }
    if (portal === 'owner' && user.role !== 'owner') {
      res.status(403).json({
        message: 'This URL (/owner) is for Platform Owners only. Please sign in at the Restaurant URL (/).',
      });
      return;
    }
    if (portal === 'restaurant' && user.role === 'owner') {
      res.status(403).json({
        message: 'Platform Owners must sign in at the Platform Owner URL (/owner).',
      });
      return;
    }

    const safeUser = sanitizeUser(user);
    const token = signSessionToken({
      uid: safeUser.id,
      tid: safeUser.tenantId,
      role: safeUser.role,
      exp: Date.now() + SESSION_TTL_MS,
    });
    res.json({ token, user: safeUser });
  });

  app.get('/api/auth/plans', (_req, res) => {
    const db = loadDatabase();
    const plans = db.subscriptionPlans
      .filter((p) => p.isActive)
      .sort((a, b) => a.monthlyPricePaise - b.monthlyPricePaise);
    res.json({ data: plans });
  });

  app.post('/api/auth/signup', (_req, res) => {
    res.status(403).json({
      message:
        'Restaurant self-signup is disabled. Only the Platform Owner can create restaurant accounts.',
    });
  });

  app.post('/api/auth/forgot-password', (req, res) => {
    const db = loadDatabase();
    pruneExpiredPasswordResets(db);

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(422).json({ message: 'Enter a valid email address.' });
      return;
    }

    const user = db.users.find(
      (u) => u.email.toLowerCase() === email && u.isActive && u.role !== 'owner'
    );
    if (user) {
      const restaurant = db.restaurants.find((r) => r.id === user.tenantId);
      const resetCode = String(crypto.randomInt(100000, 1000000));
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();

      db.passwordResets = db.passwordResets.filter((r) => r.userId !== user.id);
      const entry: StoredPasswordReset = {
        id: `pwd_${crypto.randomUUID()}`,
        userId: user.id,
        tenantId: user.tenantId,
        restaurantName: restaurant?.name ?? 'Restaurant Workspace',
        userName: user.name,
        email: user.email,
        role: user.role,
        codeHash: sha256Hex(resetCode),
        resetCode,
        expiresAt,
        attemptsLeft: 5,
        createdAt: now.toISOString(),
      };
      db.passwordResets.unshift(entry);
      saveDatabase(db);
      recordAudit(
        sanitizeUser(user),
        'auth.password_reset_requested',
        'user',
        user.id,
        `Requested 15-minute password reset code for ${user.email}`,
        user.tenantId
      );
    }

    res.json({
      message:
        'If an active restaurant account exists for this email, a 15-minute reset code is now visible to your Platform Owner in Restaurants & Users. Enter the code below to set a new password.',
    });
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const db = loadDatabase();
    pruneExpiredPasswordResets(db);

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const resetCode =
      typeof req.body?.resetCode === 'string' ? req.body.resetCode.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(422).json({ message: 'Enter a valid email address.' });
      return;
    }
    if (!/^\d{6}$/.test(resetCode)) {
      res.status(422).json({ message: 'Enter the 6-digit reset code from your Platform Owner.' });
      return;
    }
    if (newPassword.length < 6) {
      res.status(422).json({ message: 'New password must be at least 6 characters.' });
      return;
    }

    const entry = db.passwordResets.find((r) => r.email.toLowerCase() === email);
    if (!entry || new Date(entry.expiresAt).getTime() <= Date.now() || entry.attemptsLeft <= 0) {
      res.status(400).json({ message: 'Reset code is invalid or has expired. Request a new code.' });
      return;
    }

    if (!timingSafeStringMatch(sha256Hex(resetCode), entry.codeHash)) {
      entry.attemptsLeft -= 1;
      if (entry.attemptsLeft <= 0) {
        db.passwordResets = db.passwordResets.filter((r) => r.id !== entry.id);
      }
      saveDatabase(db);
      res.status(400).json({
        message:
          entry.attemptsLeft > 0
            ? `Incorrect reset code (${entry.attemptsLeft} attempts remaining).`
            : 'Reset code locked after too many incorrect attempts. Request a new code.',
      });
      return;
    }

    const user = db.users.find((u) => u.id === entry.userId && u.isActive && u.role !== 'owner');
    if (!user) {
      db.passwordResets = db.passwordResets.filter((r) => r.id !== entry.id);
      saveDatabase(db);
      res.status(404).json({ message: 'Active restaurant account not found.' });
      return;
    }

    user.passwordHash = hashPassword(newPassword);
    db.passwordResets = db.passwordResets.filter((r) => r.userId !== user.id);
    saveDatabase(db);

    recordAudit(
      sanitizeUser(user),
      'auth.password_reset_completed',
      'user',
      user.id,
      `Password reset completed for ${user.email}`,
      user.tenantId
    );
    res.json({ message: 'Password updated successfully. You can now sign in with your new password.' });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.authUser });
  });

  // =========================================================================
  // PLATFORM OWNER ROUTES (/api/owner/*)
  // =========================================================================

  app.post('/api/owner/owners', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2) {
      res.status(422).json({ message: 'Owner name must be at least 2 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(422).json({ message: 'Enter a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(422).json({ message: 'Password must be at least 6 characters.' });
      return;
    }
    if (db.users.some((u) => u.email.toLowerCase() === email)) {
      res.status(409).json({ message: 'This email address is already registered.' });
      return;
    }

    const newOwner: StoredUser = {
      id: `usr_${crypto.randomUUID()}`,
      tenantId: PLATFORM_OWNER_TENANT_ID,
      name,
      email,
      role: 'owner',
      passwordHash: hashPassword(password),
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    db.users.push(newOwner);
    saveDatabase(db);

    const safeOwner = sanitizeUser(newOwner);
    recordAudit(
      req.authUser!,
      'owner.account_created',
      'user',
      safeOwner.id,
      `Created Platform Owner account (${safeOwner.email})`
    );
    res.status(201).json({ data: safeOwner });
  });

  app.get('/api/owner/overview', requireAuth, requireOwner, (_req: AuthedRequest, res) => {
    const db = loadDatabase();
    syncExpiredSubscriptions(db);
    pruneExpiredPasswordResets(db);
    let activeSubscriptions = 0;
    let trialSubscriptions = 0;
    let inactiveOrExpired = 0;
    let monthlyRecurringRevenuePaise = 0;

    const restaurants: TenantAccountSummary[] = db.restaurants
      .map((restaurant) => {
        const subscription = db.subscriptions.find((s) => s.tenantId === restaurant.id) ?? null;
        const effectiveStatus = computeEffectiveSubscriptionStatus(restaurant, subscription ?? undefined);

        if (effectiveStatus === 'active') {
          activeSubscriptions += 1;
          monthlyRecurringRevenuePaise += subscription?.monthlyPricePaise ?? 0;
        } else if (effectiveStatus === 'trial') {
          trialSubscriptions += 1;
        } else {
          inactiveOrExpired += 1;
        }

        return {
          restaurant,
          subscription,
          effectiveStatus,
          users: db.users.filter((u) => u.tenantId === restaurant.id).map(sanitizeUser),
          menuItemCount: db.menuItems.filter((m) => m.tenantId === restaurant.id).length,
          categoryCount: db.categories.filter((c) => c.tenantId === restaurant.id).length,
          invoiceCount: db.invoices.filter((i) => i.tenantId === restaurant.id).length,
        };
      })
      .sort((a, b) => new Date(b.restaurant.createdAt).getTime() - new Date(a.restaurant.createdAt).getTime());

    const totalTenantUsers = db.users.filter((u) => u.role !== 'owner').length;
    const recentPayments = [...db.subscriptionPayments]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 20);

    const pendingPasswordResets: OwnerPasswordResetNotice[] = db.passwordResets.map((r) => ({
      id: r.id,
      userId: r.userId,
      tenantId: r.tenantId,
      restaurantName: r.restaurantName,
      userName: r.userName,
      email: r.email,
      role: r.role,
      resetCode: r.resetCode,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    }));

    res.json({
      data: {
        totalRestaurants: db.restaurants.length,
        activeSubscriptions,
        trialSubscriptions,
        inactiveOrExpired,
        monthlyRecurringRevenuePaise,
        totalTenantUsers,
        restaurants,
        recentPayments,
        pendingPasswordResets,
      },
    });
  });

  app.get('/api/owner/plans', requireAuth, requireOwner, (_req: AuthedRequest, res) => {
    const db = loadDatabase();
    const plans = [...db.subscriptionPlans].sort(
      (a, b) => a.monthlyPricePaise - b.monthlyPricePaise
    );
    res.json({ data: plans });
  });

  app.post('/api/owner/plans', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const monthlyPricePaise = Math.trunc(Number(req.body?.monthlyPricePaise));
    const maxMenuItems =
      req.body?.maxMenuItems === null || req.body?.maxMenuItems === '' || req.body?.maxMenuItems === undefined
        ? null
        : Math.max(1, Math.trunc(Number(req.body.maxMenuItems)));
    const maxOperators =
      req.body?.maxOperators === null || req.body?.maxOperators === '' || req.body?.maxOperators === undefined
        ? null
        : Math.max(1, Math.trunc(Number(req.body.maxOperators)));

    if (name.length < 2 || name.length > 80) {
      res.status(422).json({ message: 'Plan name must be between 2 and 80 characters.' });
      return;
    }
    if (!Number.isFinite(monthlyPricePaise) || monthlyPricePaise < 0) {
      res.status(422).json({ message: 'Monthly price must be non-negative.' });
      return;
    }

    const plan: SubscriptionPlan = {
      id: `plan_${crypto.randomUUID()}`,
      name,
      description,
      monthlyPricePaise,
      maxMenuItems,
      maxOperators,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    db.subscriptionPlans.push(plan);
    saveDatabase(db);
    recordAudit(
      req.authUser!,
      'subscription_plan.created',
      'subscription_plan',
      plan.id,
      `Created monthly plan "${name}" (₹${(monthlyPricePaise / 100).toFixed(2)}/mo)`
    );
    res.status(201).json({ data: plan });
  });

  app.put('/api/owner/plans/:id', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const plan = db.subscriptionPlans.find((p) => p.id === req.params.id);
    if (!plan) {
      res.status(404).json({ message: 'Subscription plan not found.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const monthlyPricePaise = Math.trunc(Number(req.body?.monthlyPricePaise));
    const maxMenuItems =
      req.body?.maxMenuItems === null || req.body?.maxMenuItems === '' || req.body?.maxMenuItems === undefined
        ? null
        : Math.max(1, Math.trunc(Number(req.body.maxMenuItems)));
    const maxOperators =
      req.body?.maxOperators === null || req.body?.maxOperators === '' || req.body?.maxOperators === undefined
        ? null
        : Math.max(1, Math.trunc(Number(req.body.maxOperators)));
    const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : plan.isActive;

    if (name.length < 2) {
      res.status(422).json({ message: 'Plan name is required.' });
      return;
    }
    if (!Number.isFinite(monthlyPricePaise) || monthlyPricePaise < 0) {
      res.status(422).json({ message: 'Monthly price must be non-negative.' });
      return;
    }

    plan.name = name;
    plan.description = description;
    plan.monthlyPricePaise = monthlyPricePaise;
    plan.maxMenuItems = maxMenuItems;
    plan.maxOperators = maxOperators;
    plan.isActive = isActive;

    saveDatabase(db);
    recordAudit(
      req.authUser!,
      'subscription_plan.updated',
      'subscription_plan',
      plan.id,
      `Updated monthly plan "${name}"`
    );
    res.json({ data: plan });
  });

  app.post('/api/owner/restaurants', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const db = loadDatabase();

    const restaurantName =
      typeof req.body?.restaurantName === 'string' ? req.body.restaurantName.trim() : '';
    const ownerName = typeof req.body?.ownerName === 'string' ? req.body.ownerName.trim() : '';
    const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
    const mobile = typeof req.body?.mobile === 'string' ? req.body.mobile.trim() : '';
    const gstin = typeof req.body?.gstin === 'string' ? req.body.gstin.trim().toUpperCase() : '';
    const invoicePrefix =
      typeof req.body?.invoicePrefix === 'string' && req.body.invoicePrefix.trim()
        ? req.body.invoicePrefix.trim().toUpperCase().slice(0, 10)
        : 'INV';

    const adminName = typeof req.body?.adminName === 'string' ? req.body.adminName.trim() : ownerName;
    const adminEmail =
      typeof req.body?.adminEmail === 'string' ? req.body.adminEmail.trim().toLowerCase() : '';
    const adminPassword = typeof req.body?.adminPassword === 'string' ? req.body.adminPassword : '';

    const planId = typeof req.body?.planId === 'string' ? req.body.planId : '';
    const subscriptionStatus: SubscriptionStatus =
      req.body?.subscriptionStatus === 'trial' ? 'trial' : 'active';
    const billingMonths = Math.max(1, Math.min(24, Math.trunc(Number(req.body?.billingMonths) || 1)));
    const paymentMethod: SubscriptionPaymentMethod =
      req.body?.paymentMethod === 'card' ||
      req.body?.paymentMethod === 'bank_transfer' ||
      req.body?.paymentMethod === 'cash'
        ? req.body.paymentMethod
        : 'upi';

    if (restaurantName.length < 2) {
      res.status(422).json({ message: 'Restaurant name must be at least 2 characters.' });
      return;
    }
    if (adminName.length < 2) {
      res.status(422).json({ message: 'Manager/User name must be at least 2 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
      res.status(422).json({ message: 'Enter a valid email address for the restaurant user.' });
      return;
    }
    if (adminPassword.length < 6) {
      res.status(422).json({ message: 'User password must be at least 6 characters.' });
      return;
    }
    if (db.users.some((u) => u.email.toLowerCase() === adminEmail)) {
      res.status(409).json({ message: 'This email is already assigned to another account.' });
      return;
    }

    const plan = db.subscriptionPlans.find((p) => p.id === planId && p.isActive);
    if (!plan) {
      res.status(422).json({ message: 'Select an active monthly subscription plan.' });
      return;
    }

    const now = new Date().toISOString();
    const tenantId = `tenant_${crypto.randomUUID().slice(0, 12)}`;

    const restaurant: RestaurantTenant = {
      id: tenantId,
      name: restaurantName,
      ownerName: ownerName || adminName,
      email: adminEmail,
      mobile,
      address,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    const taxRates = createDefaultTaxRatesForTenant(tenantId, now);
    const defaultTax = taxRates.find((t) => t.isDefault) ?? taxRates[0];

    const settings: RestaurantSettings = {
      id: `settings_${tenantId}`,
      tenantId,
      restaurantName,
      logoUrl: null,
      address,
      mobile,
      email: adminEmail,
      gstin,
      gstEnabled: true,
      gstInclusive: false,
      taxRateId: defaultTax.id,
      invoicePrefix,
      nextInvoiceNumber: 1,
      invoicePadding: 4,
      invoiceFooterMessage: `Thank you for dining at ${restaurantName}!`,
      tableCount: DEFAULT_RESTAURANT_TABLES,
      updatedAt: now,
    };

    const adminUser: StoredUser = {
      id: `usr_${crypto.randomUUID()}`,
      tenantId,
      name: adminName,
      email: adminEmail,
      role: 'admin',
      passwordHash: hashPassword(adminPassword),
      isActive: true,
      createdAt: now,
    };

    const endsAt = addMonthsIso(now, billingMonths);
    const subscription: TenantSubscription = {
      id: `sub_${crypto.randomUUID()}`,
      tenantId,
      planId: plan.id,
      planNameSnapshot: plan.name,
      monthlyPricePaise: plan.monthlyPricePaise,
      maxMenuItems: plan.maxMenuItems,
      maxOperators: plan.maxOperators,
      status: subscriptionStatus,
      startsAt: now,
      endsAt,
      lastPaymentNote:
        subscriptionStatus === 'trial'
          ? `Trial started (${billingMonths} mo)`
          : `Subscribed (${billingMonths} mo via ${paymentMethod.toUpperCase()})`,
      createdAt: now,
      updatedAt: now,
    };

    db.restaurants.push(restaurant);
    db.taxRates.push(...taxRates);
    db.settings.push(settings);
    db.users.push(adminUser);
    db.subscriptions.push(subscription);
    ensureTenantDiningLayout(db, tenantId, DEFAULT_RESTAURANT_TABLES);

    if (subscriptionStatus === 'active' && plan.monthlyPricePaise > 0) {
      db.subscriptionPayments.unshift({
        id: `subpay_${crypto.randomUUID()}`,
        tenantId,
        restaurantName,
        subscriptionId: subscription.id,
        planName: plan.name,
        amountPaise: plan.monthlyPricePaise * billingMonths,
        billingMonths,
        paymentMethod,
        periodStart: now,
        periodEnd: endsAt,
        recordedByUserId: req.authUser!.id,
        createdAt: now,
      });
    }

    saveDatabase(db);
    recordAudit(
      req.authUser!,
      'tenant.created',
      'restaurant',
      tenantId,
      `Created restaurant "${restaurantName}" with admin ${adminEmail} on ${plan.name}`,
      tenantId
    );

    res.status(201).json({
      data: {
        restaurant,
        subscription,
        user: sanitizeUser(adminUser),
      },
    });
  });

  app.patch(
    '/api/owner/restaurants/:tenantId/status',
    requireAuth,
    requireOwner,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const restaurant = db.restaurants.find((r) => r.id === req.params.tenantId);
      if (!restaurant) {
        res.status(404).json({ message: 'Restaurant not found.' });
        return;
      }
      restaurant.isActive = Boolean(req.body?.isActive);
      restaurant.updatedAt = new Date().toISOString();
      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'tenant.status_updated',
        'restaurant',
        restaurant.id,
        `Set "${restaurant.name}" active=${restaurant.isActive}`,
        restaurant.id
      );
      res.json({ data: restaurant });
    }
  );

  app.post(
    '/api/owner/restaurants/:tenantId/users',
    requireAuth,
    requireOwner,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const restaurant = db.restaurants.find((r) => r.id === req.params.tenantId);
      if (!restaurant) {
        res.status(404).json({ message: 'Restaurant not found.' });
        return;
      }

      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const role: UserRole = req.body?.role === 'admin' ? 'admin' : 'operator';

      if (name.length < 2) {
        res.status(422).json({ message: 'Name must be at least 2 characters.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(422).json({ message: 'Enter a valid email address.' });
        return;
      }
      if (password.length < 6) {
        res.status(422).json({ message: 'Password must be at least 6 characters.' });
        return;
      }
      if (db.users.some((u) => u.email.toLowerCase() === email)) {
        res.status(409).json({ message: 'A user with this email already exists.' });
        return;
      }

      const newUser: StoredUser = {
        id: `usr_${crypto.randomUUID()}`,
        tenantId: restaurant.id,
        name,
        email,
        role,
        passwordHash: hashPassword(password),
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      db.users.push(newUser);
      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'tenant_user.created',
        'user',
        newUser.id,
        `Owner created ${role} ${email} for ${restaurant.name}`,
        restaurant.id
      );
      res.status(201).json({ data: sanitizeUser(newUser) });
    }
  );

  app.patch(
    '/api/owner/restaurants/:tenantId/users/:userId/status',
    requireAuth,
    requireOwner,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const user = db.users.find(
        (u) => u.id === req.params.userId && u.tenantId === req.params.tenantId && u.role !== 'owner'
      );
      if (!user) {
        res.status(404).json({ message: 'Restaurant user not found.' });
        return;
      }
      user.isActive = Boolean(req.body?.isActive);
      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'tenant_user.status_updated',
        'user',
        user.id,
        `Owner set ${user.email} active=${user.isActive}`,
        user.tenantId
      );
      res.json({ data: sanitizeUser(user) });
    }
  );

  app.post(
    '/api/owner/restaurants/:tenantId/users/:userId/reset-password',
    requireAuth,
    requireOwner,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const user = db.users.find(
        (u) => u.id === req.params.userId && u.tenantId === req.params.tenantId && u.role !== 'owner'
      );
      if (!user) {
        res.status(404).json({ message: 'Restaurant user not found.' });
        return;
      }

      const provided = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      const generateTemp = Boolean(req.body?.generateTemp);
      const nextPassword =
        generateTemp || !provided
          ? `RST-${crypto.randomBytes(4).toString('hex')}`
          : provided;

      if (nextPassword.length < 6) {
        res.status(422).json({ message: 'Password must be at least 6 characters.' });
        return;
      }

      user.passwordHash = hashPassword(nextPassword);
      db.passwordResets = db.passwordResets.filter((r) => r.userId !== user.id);
      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'tenant_user.password_reset',
        'user',
        user.id,
        `Platform Owner reset password for ${user.email}`,
        user.tenantId
      );

      res.json({
        data: {
          userId: user.id,
          email: user.email,
          temporaryPassword: nextPassword,
        },
      });
    }
  );

  app.post(
    '/api/owner/restaurants/:tenantId/users/:userId/reset-code',
    requireAuth,
    requireOwner,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      pruneExpiredPasswordResets(db);
      const user = db.users.find(
        (u) => u.id === req.params.userId && u.tenantId === req.params.tenantId && u.role !== 'owner'
      );
      if (!user) {
        res.status(404).json({ message: 'Restaurant user not found.' });
        return;
      }
      const restaurant = db.restaurants.find((r) => r.id === user.tenantId);
      const resetCode = String(crypto.randomInt(100000, 1000000));
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();

      db.passwordResets = db.passwordResets.filter((r) => r.userId !== user.id);
      const entry: StoredPasswordReset = {
        id: `pwd_${crypto.randomUUID()}`,
        userId: user.id,
        tenantId: user.tenantId,
        restaurantName: restaurant?.name ?? 'Restaurant Workspace',
        userName: user.name,
        email: user.email,
        role: user.role,
        codeHash: sha256Hex(resetCode),
        resetCode,
        expiresAt,
        attemptsLeft: 5,
        createdAt: now.toISOString(),
      };
      db.passwordResets.unshift(entry);
      saveDatabase(db);

      recordAudit(
        req.authUser!,
        'tenant_user.reset_code_issued',
        'user',
        user.id,
        `Platform Owner issued 15-minute password reset code for ${user.email}`,
        user.tenantId
      );

      res.json({
        data: {
          id: entry.id,
          userId: entry.userId,
          tenantId: entry.tenantId,
          restaurantName: entry.restaurantName,
          userName: entry.userName,
          email: entry.email,
          role: entry.role,
          resetCode: entry.resetCode,
          expiresAt: entry.expiresAt,
          createdAt: entry.createdAt,
        } satisfies OwnerPasswordResetNotice,
      });
    }
  );

  app.post(
    '/api/owner/restaurants/:tenantId/subscription',
    requireAuth,
    requireOwner,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const restaurant = db.restaurants.find((r) => r.id === req.params.tenantId);
      if (!restaurant) {
        res.status(404).json({ message: 'Restaurant not found.' });
        return;
      }

      const planId = typeof req.body?.planId === 'string' ? req.body.planId : '';
      const plan = db.subscriptionPlans.find((p) => p.id === planId);
      if (!plan) {
        res.status(422).json({ message: 'Selected subscription plan not found.' });
        return;
      }

      const statusInput = req.body?.status;
      const status: SubscriptionStatus =
        statusInput === 'trial' || statusInput === 'suspended' || statusInput === 'expired'
          ? statusInput
          : 'active';
      const billingMonths = Math.max(1, Math.min(24, Math.trunc(Number(req.body?.billingMonths) || 1)));
      const paymentMethod: SubscriptionPaymentMethod =
        req.body?.paymentMethod === 'card' ||
        req.body?.paymentMethod === 'bank_transfer' ||
        req.body?.paymentMethod === 'cash'
          ? req.body.paymentMethod
          : 'upi';
      const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

      const now = new Date().toISOString();
      let sub = db.subscriptions.find((s) => s.tenantId === restaurant.id);

      const baseStart =
        sub && new Date(sub.endsAt).getTime() > Date.now() && status === 'active'
          ? sub.endsAt
          : now;
      const newEndsAt =
        status === 'expired'
          ? now
          : status === 'suspended'
            ? sub?.endsAt ?? now
            : addMonthsIso(baseStart, billingMonths);

      if (!sub) {
        sub = {
          id: `sub_${crypto.randomUUID()}`,
          tenantId: restaurant.id,
          planId: plan.id,
          planNameSnapshot: plan.name,
          monthlyPricePaise: plan.monthlyPricePaise,
          maxMenuItems: plan.maxMenuItems,
          maxOperators: plan.maxOperators,
          status,
          startsAt: now,
          endsAt: newEndsAt,
          lastPaymentNote: note || `Assigned ${plan.name}`,
          createdAt: now,
          updatedAt: now,
        };
        db.subscriptions.push(sub);
      } else {
        sub.planId = plan.id;
        sub.planNameSnapshot = plan.name;
        sub.monthlyPricePaise = plan.monthlyPricePaise;
        sub.maxMenuItems = plan.maxMenuItems;
        sub.maxOperators = plan.maxOperators;
        sub.status = status;
        if (status === 'active' || status === 'trial') {
          sub.startsAt = now;
          sub.endsAt = newEndsAt;
        } else if (status === 'expired') {
          sub.endsAt = now;
        }
        sub.lastPaymentNote = note || `${status.toUpperCase()} · ${plan.name} (${billingMonths} mo)`;
        sub.updatedAt = now;
      }

      if (status === 'active' && plan.monthlyPricePaise > 0) {
        db.subscriptionPayments.unshift({
          id: `subpay_${crypto.randomUUID()}`,
          tenantId: restaurant.id,
          restaurantName: restaurant.name,
          subscriptionId: sub.id,
          planName: plan.name,
          amountPaise: plan.monthlyPricePaise * billingMonths,
          billingMonths,
          paymentMethod,
          periodStart: baseStart,
          periodEnd: newEndsAt,
          recordedByUserId: req.authUser!.id,
          createdAt: now,
        });
      }

      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'subscription.updated',
        'subscription',
        sub.id,
        `Updated "${restaurant.name}" subscription: ${plan.name} (${status}, ${billingMonths} mo)`,
        restaurant.id
      );

      res.json({ data: sub });
    }
  );

  // =========================================================================
  // TENANT-SCOPED ROUTES (Strictly isolated by req.authUser.tenantId)
  // =========================================================================

  app.get('/api/subscription/me', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const summary = buildTenantSubscriptionSummary(db, req.authUser!.tenantId);
    res.json({ data: summary });
  });

  app.get('/api/subscription/plans', requireAuth, requireTenantUser, (_req: AuthedRequest, res) => {
    const db = loadDatabase();
    const plans = db.subscriptionPlans
      .filter((p) => p.isActive)
      .sort((a, b) => a.monthlyPricePaise - b.monthlyPricePaise);
    res.json({ data: plans });
  });

  app.post('/api/subscription/pay', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    syncExpiredSubscriptions(db);
    const tenantId = req.authUser!.tenantId;

    const restaurant = db.restaurants.find((r) => r.id === tenantId);
    if (!restaurant) {
      res.status(404).json({ message: 'Restaurant account not found.' });
      return;
    }

    const existingSub = db.subscriptions.find((s) => s.tenantId === tenantId);
    if (!restaurant.isActive || existingSub?.status === 'suspended') {
      res.status(403).json({
        message: 'This outlet is manually suspended by the platform owner and cannot self-activate.',
      });
      return;
    }

    const headerIdem =
      typeof req.headers['x-idempotency-key'] === 'string'
        ? req.headers['x-idempotency-key'].trim()
        : '';
    const bodyIdem = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
    const idempotencyKey = headerIdem || bodyIdem;
    if (!idempotencyKey || idempotencyKey.length < 8) {
      res.status(422).json({ message: 'A valid idempotency key is required.' });
      return;
    }

    const duplicatePayment = db.subscriptionPayments.find(
      (p) => p.tenantId === tenantId && p.idempotencyKey === idempotencyKey
    );
    if (duplicatePayment) {
      res.status(200).json({ data: buildTenantSubscriptionSummary(db, tenantId) });
      return;
    }

    const planId = typeof req.body?.planId === 'string' ? req.body.planId : existingSub?.planId ?? '';
    const plan = db.subscriptionPlans.find((p) => p.id === planId && p.isActive);
    if (!plan) {
      res.status(422).json({ message: 'Selected monthly subscription plan is not available.' });
      return;
    }

    const billingMonths = Math.max(1, Math.min(24, Math.trunc(Number(req.body?.billingMonths) || 1)));
    const paymentMethod: SubscriptionPaymentMethod =
      req.body?.paymentMethod === 'card' ||
      req.body?.paymentMethod === 'bank_transfer' ||
      req.body?.paymentMethod === 'cash'
        ? req.body.paymentMethod
        : 'upi';
    const paymentReference =
      typeof req.body?.paymentReference === 'string' ? req.body.paymentReference.trim().slice(0, 80) : '';

    if (paymentReference.length < 3) {
      res.status(422).json({ message: 'Enter a valid UPI ID, card last 4 digits, or transaction reference.' });
      return;
    }

    const now = new Date().toISOString();
    const isCurrentlyValid =
      existingSub &&
      (existingSub.status === 'active' || existingSub.status === 'trial') &&
      new Date(existingSub.endsAt).getTime() > Date.now();
    const baseStart = isCurrentlyValid && existingSub ? existingSub.endsAt : now;
    const newEndsAt = addMonthsIso(baseStart, billingMonths);
    const amountPaise = plan.monthlyPricePaise * billingMonths;

    let sub = existingSub;
    if (!sub) {
      sub = {
        id: `sub_${crypto.randomUUID()}`,
        tenantId,
        planId: plan.id,
        planNameSnapshot: plan.name,
        monthlyPricePaise: plan.monthlyPricePaise,
        maxMenuItems: plan.maxMenuItems,
        maxOperators: plan.maxOperators,
        status: 'active',
        startsAt: now,
        endsAt: newEndsAt,
        lastPaymentNote: `POS Self-Payment (${paymentMethod.toUpperCase()} · ${paymentReference})`,
        createdAt: now,
        updatedAt: now,
      };
      db.subscriptions.push(sub);
    } else {
      sub.planId = plan.id;
      sub.planNameSnapshot = plan.name;
      sub.monthlyPricePaise = plan.monthlyPricePaise;
      sub.maxMenuItems = plan.maxMenuItems;
      sub.maxOperators = plan.maxOperators;
      sub.status = 'active';
      if (!isCurrentlyValid) {
        sub.startsAt = now;
      }
      sub.endsAt = newEndsAt;
      sub.lastPaymentNote = `POS Self-Payment (${paymentMethod.toUpperCase()} · ${paymentReference})`;
      sub.updatedAt = now;
    }

    db.subscriptionPayments.unshift({
      id: `subpay_${crypto.randomUUID()}`,
      tenantId,
      restaurantName: restaurant.name,
      subscriptionId: sub.id,
      planName: plan.name,
      amountPaise,
      billingMonths,
      paymentMethod,
      periodStart: baseStart,
      periodEnd: newEndsAt,
      recordedByUserId: req.authUser!.id,
      idempotencyKey,
      paymentReference,
      createdAt: now,
    });

    saveDatabase(db);
    recordAudit(
      req.authUser!,
      'subscription.self_paid',
      'subscription',
      sub.id,
      `Paid ₹${(amountPaise / 100).toFixed(2)} inside POS for ${plan.name} (${billingMonths} mo via ${paymentMethod.toUpperCase()} · ${paymentReference}) — account activated`,
      tenantId
    );

    res.status(200).json({ data: buildTenantSubscriptionSummary(db, tenantId) });
  });

  // --- Team Users (Tenant Admin only) ---
  app.get('/api/users', requireAuth, requireTenantUser, requireTenantAdmin, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    const users = db.users
      .filter((u) => u.tenantId === tenantId && u.role !== 'owner')
      .map(sanitizeUser);
    res.json({ data: users });
  });

  app.post(
    '/api/users',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const summary = buildTenantSubscriptionSummary(db, tenantId);
      const maxOps = summary.subscription?.maxOperators ?? null;
      if (maxOps !== null && summary.operatorsUsed >= maxOps) {
        res.status(403).json({
          message: `Monthly plan limit reached (max ${maxOps} restaurant users). Ask the platform owner to upgrade your subscription.`,
        });
        return;
      }

      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const role: UserRole = req.body?.role === 'admin' ? 'admin' : 'operator';

      if (name.length < 2) {
        res.status(422).json({ message: 'Name must be at least 2 characters.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(422).json({ message: 'Enter a valid email address.' });
        return;
      }
      if (password.length < 6) {
        res.status(422).json({ message: 'Password must be at least 6 characters.' });
        return;
      }
      if (db.users.some((u) => u.email.toLowerCase() === email)) {
        res.status(409).json({ message: 'A user with this email already exists.' });
        return;
      }

      const newUser: StoredUser = {
        id: `usr_${crypto.randomUUID()}`,
        tenantId,
        name,
        email,
        role,
        passwordHash: hashPassword(password),
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      db.users.push(newUser);
      saveDatabase(db);
      recordAudit(req.authUser!, 'user.created', 'user', newUser.id, `Added ${role}: ${email}`);
      res.status(201).json({ data: sanitizeUser(newUser) });
    }
  );

  app.patch(
    '/api/users/:id/status',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const target = db.users.find(
        (u) => u.id === req.params.id && u.tenantId === tenantId && u.role !== 'owner'
      );
      if (!target) {
        res.status(404).json({ message: 'User not found.' });
        return;
      }
      if (target.id === req.authUser!.id) {
        res.status(422).json({ message: 'You cannot deactivate your own active session.' });
        return;
      }
      target.isActive = Boolean(req.body?.isActive);
      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'user.status_updated',
        'user',
        target.id,
        `Set ${target.email} active=${target.isActive}`
      );
      res.json({ data: sanitizeUser(target) });
    }
  );

  app.post(
    '/api/users/:id/reset-password',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const target = db.users.find(
        (u) => u.id === req.params.id && u.tenantId === tenantId && u.role !== 'owner'
      );
      if (!target) {
        res.status(404).json({ message: 'User not found.' });
        return;
      }
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (newPassword.length < 6) {
        res.status(422).json({ message: 'Password must be at least 6 characters.' });
        return;
      }
      target.passwordHash = hashPassword(newPassword);
      db.passwordResets = db.passwordResets.filter((r) => r.userId !== target.id);
      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'user.password_reset',
        'user',
        target.id,
        `Reset password for team user ${target.email}`
      );
      res.json({ message: `Password updated for ${target.email}.` });
    }
  );

  // --- Image Upload (Tenant Admin only, validated & confined) ---
  app.post('/api/uploads', requireAuth, requireTenantUser, requireTenantAdmin, (req: AuthedRequest, res) => {
    const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
    const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      res.status(422).json({ message: 'Only PNG, JPEG, or WebP images are supported.' });
      return;
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) {
      res.status(422).json({ message: 'Image must be smaller than 2 MB.' });
      return;
    }

    const isPng =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    const isJpg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';

    let ext = '';
    if (isPng) ext = 'png';
    else if (isJpg) ext = 'jpg';
    else if (isWebp) ext = 'webp';
    else {
      res.status(422).json({ message: 'Invalid image file signature.' });
      return;
    }

    const fileName = `${crypto.randomUUID()}.${ext}`;
    const resolved = path.resolve(UPLOADS_DIR, fileName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ message: 'Invalid upload path.' });
      return;
    }
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(resolved, buffer);
    res.status(201).json({ url: `/api/uploads/${fileName}` });
  });

  app.get('/api/uploads/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^[a-f0-9-]+\.(png|jpg|webp)$/.test(filename)) {
      res.status(404).end();
      return;
    }
    const resolved = path.resolve(UPLOADS_DIR, filename);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    res.sendFile(resolved);
  });

  // --- Shared Sales Report Helpers ---
  function getLocalDateKey(iso: string, tzOffsetMinutes: number | null): string {
    const ms = new Date(iso).getTime();
    if (!Number.isFinite(ms)) return '';
    if (tzOffsetMinutes !== null && Number.isFinite(tzOffsetMinutes)) {
      return new Date(ms - tzOffsetMinutes * 60_000).toISOString().slice(0, 10);
    }
    return new Date(ms).toLocaleDateString('en-CA');
  }

  function createEmptyReportSummary(): InvoiceReportSummary {
    return {
      totalOrders: 0,
      tableOrdersCount: 0,
      directOrdersCount: 0,
      dineInOrdersCount: 0,
      takeawayOrdersCount: 0,
      deliveryOrdersCount: 0,
      totalItemsQty: 0,
      totalSubtotalPaise: 0,
      totalDiscountPaise: 0,
      totalAdditionalChargesPaise: 0,
      totalTaxablePaise: 0,
      totalCgstPaise: 0,
      totalSgstPaise: 0,
      totalGstPaise: 0,
      totalGrandPaise: 0,
      cashOrdersCount: 0,
      cashTotalPaise: 0,
      upiOrdersCount: 0,
      upiTotalPaise: 0,
      cardOrdersCount: 0,
      cardTotalPaise: 0,
    };
  }

  function resolveInvoiceOrderType(inv: Invoice): OrderType {
    if (inv.orderType === 'dine_in' || inv.orderType === 'takeaway' || inv.orderType === 'delivery') {
      return inv.orderType;
    }
    return inv.tableNumber || inv.tableLabel ? 'dine_in' : 'takeaway';
  }

  function accumulateInvoiceIntoSummary(summary: InvoiceReportSummary, inv: Invoice): void {
    const resolvedOrderType = resolveInvoiceOrderType(inv);
    const isTable = Boolean(inv.tableNumber || inv.tableLabel);
    const itemsQty = inv.items.reduce((sum, line) => sum + line.quantity, 0);

    summary.totalOrders += 1;
    if (isTable) {
      summary.tableOrdersCount += 1;
    } else {
      summary.directOrdersCount += 1;
    }
    if (resolvedOrderType === 'dine_in') {
      summary.dineInOrdersCount = (summary.dineInOrdersCount ?? 0) + 1;
    } else if (resolvedOrderType === 'delivery') {
      summary.deliveryOrdersCount = (summary.deliveryOrdersCount ?? 0) + 1;
    } else {
      summary.takeawayOrdersCount = (summary.takeawayOrdersCount ?? 0) + 1;
    }

    summary.totalItemsQty += itemsQty;
    summary.totalSubtotalPaise += inv.subtotalPaise;
    summary.totalDiscountPaise += inv.discountPaise;
    summary.totalAdditionalChargesPaise += inv.additionalChargesPaise;
    summary.totalTaxablePaise += inv.taxableAmountPaise;
    summary.totalCgstPaise += inv.cgstPaise;
    summary.totalSgstPaise += inv.sgstPaise;
    summary.totalGstPaise += inv.totalTaxPaise;
    summary.totalGrandPaise += inv.grandTotalPaise;

    if (inv.payment.paymentMethod === 'cash') {
      summary.cashOrdersCount += 1;
      summary.cashTotalPaise += inv.grandTotalPaise;
    } else if (inv.payment.paymentMethod === 'upi') {
      summary.upiOrdersCount += 1;
      summary.upiTotalPaise += inv.grandTotalPaise;
    } else if (inv.payment.paymentMethod === 'card') {
      summary.cardOrdersCount += 1;
      summary.cardTotalPaise += inv.grandTotalPaise;
    }
  }

  function buildInvoiceListReport(
    invoices: Invoice[],
    tzOffsetMinutes: number | null
  ): { summary: InvoiceReportSummary; dailyBreakdown: InvoiceDailyReportRow[] } {
    const summary = createEmptyReportSummary();
    const dailyMap = new Map<string, InvoiceDailyReportRow>();

    for (const inv of invoices) {
      accumulateInvoiceIntoSummary(summary, inv);
      const dayKey = getLocalDateKey(inv.createdAt, tzOffsetMinutes);
      let dayRow = dailyMap.get(dayKey);
      if (!dayRow) {
        dayRow = { date: dayKey, ...createEmptyReportSummary() };
        dailyMap.set(dayKey, dayRow);
      }
      accumulateInvoiceIntoSummary(dayRow, inv);
    }

    const dailyBreakdown = Array.from(dailyMap.values()).sort((a, b) =>
      b.date.localeCompare(a.date)
    );
    return { summary, dailyBreakdown };
  }

  // --- Dashboard ---
  app.get('/api/dashboard', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate.trim() : '';
    const rawTz = typeof req.query.tzOffsetMinutes === 'string' ? Number(req.query.tzOffsetMinutes) : NaN;
    const tzOffsetMinutes =
      Number.isInteger(rawTz) && rawTz >= -840 && rawTz <= 840 ? rawTz : null;

    const tenantCategories = db.categories.filter((c) => c.tenantId === tenantId);
    const tenantItems = db.menuItems.filter((m) => m.tenantId === tenantId);
    const tenantInvoices = db.invoices
      .filter((inv) => inv.tenantId === tenantId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const todayKey = getLocalDateKey(new Date().toISOString(), tzOffsetMinutes);
    const todaysInvoices = tenantInvoices.filter(
      (inv) => getLocalDateKey(inv.createdAt, tzOffsetMinutes) === todayKey
    );
    const todaysSalesPaise = todaysInvoices.reduce((acc, inv) => acc + inv.grandTotalPaise, 0);

    const periodInvoices = tenantInvoices.filter((inv) => {
      const invLocalDate = getLocalDateKey(inv.createdAt, tzOffsetMinutes);
      if (fromDate && invLocalDate < fromDate) return false;
      if (toDate && invLocalDate > toDate) return false;
      return true;
    });

    const periodReport = buildInvoiceListReport(periodInvoices, tzOffsetMinutes);

    const itemMap = new Map<string, TopSellingItemRow>();
    for (const inv of periodInvoices) {
      for (const line of inv.items) {
        const key = line.menuItemId || `name:${line.itemNameSnapshot.toLowerCase()}`;
        const existing = itemMap.get(key);
        if (existing) {
          existing.quantitySold += line.quantity;
          existing.revenuePaise += line.lineTotalPaise;
        } else {
          itemMap.set(key, {
            menuItemId: line.menuItemId || null,
            itemName: line.itemNameSnapshot,
            foodType: line.foodTypeSnapshot,
            quantitySold: line.quantity,
            revenuePaise: line.lineTotalPaise,
          });
        }
      }
    }

    const topSellingItems = Array.from(itemMap.values())
      .sort((a, b) => b.revenuePaise - a.revenuePaise || b.quantitySold - a.quantitySold)
      .slice(0, 8);

    res.json({
      data: {
        totalMenuItems: tenantItems.length,
        activeMenuItems: tenantItems.filter((i) => i.isActive).length,
        totalCategories: tenantCategories.length,
        activeCategories: tenantCategories.filter((c) => c.isActive).length,
        todaysBills: todaysInvoices.length,
        todaysSalesPaise,
        recentInvoices: tenantInvoices.slice(0, 8),
        periodReport,
        topSellingItems,
      },
    });
  });

  // --- Menu Categories ---
  app.get('/api/categories', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    const activeOnly = req.query.activeOnly === 'true';
    const categories = db.categories
      .filter((c) => c.tenantId === tenantId && (!activeOnly || c.isActive))
      .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
    res.json({ data: categories });
  });

  app.post(
    '/api/categories',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const displayOrder = Number.isFinite(Number(req.body?.displayOrder))
        ? Math.trunc(Number(req.body.displayOrder))
        : 1;
      const isActive = req.body?.isActive !== false;

      if (name.length < 2 || name.length > 80) {
        res.status(422).json({ message: 'Category name must be between 2 and 80 characters.' });
        return;
      }
      if (
        db.categories.some(
          (c) => c.tenantId === tenantId && c.name.toLowerCase() === name.toLowerCase()
        )
      ) {
        res.status(409).json({ message: 'A category with this name already exists.' });
        return;
      }

      const now = new Date().toISOString();
      const category: MenuCategory = {
        id: `cat_${crypto.randomUUID()}`,
        tenantId,
        name,
        description,
        displayOrder,
        isActive,
        createdAt: now,
        updatedAt: now,
      };

      db.categories.push(category);
      saveDatabase(db);
      recordAudit(req.authUser!, 'category.created', 'menu_category', category.id, `Created category "${name}"`);
      res.status(201).json({ data: category });
    }
  );

  app.put(
    '/api/categories/:id',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const category = db.categories.find((c) => c.id === req.params.id && c.tenantId === tenantId);
      if (!category) {
        res.status(404).json({ message: 'Category not found.' });
        return;
      }

      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const displayOrder = Number.isFinite(Number(req.body?.displayOrder))
        ? Math.trunc(Number(req.body.displayOrder))
        : category.displayOrder;
      const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : category.isActive;

      if (name.length < 2 || name.length > 80) {
        res.status(422).json({ message: 'Category name must be between 2 and 80 characters.' });
        return;
      }
      if (
        db.categories.some(
          (c) =>
            c.tenantId === tenantId &&
            c.id !== category.id &&
            c.name.toLowerCase() === name.toLowerCase()
        )
      ) {
        res.status(409).json({ message: 'Another category already uses this name.' });
        return;
      }

      category.name = name;
      category.description = description;
      category.displayOrder = displayOrder;
      category.isActive = isActive;
      category.updatedAt = new Date().toISOString();

      saveDatabase(db);
      recordAudit(req.authUser!, 'category.updated', 'menu_category', category.id, `Updated category "${name}"`);
      res.json({ data: category });
    }
  );

  app.patch(
    '/api/categories/:id/status',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const category = db.categories.find((c) => c.id === req.params.id && c.tenantId === tenantId);
      if (!category) {
        res.status(404).json({ message: 'Category not found.' });
        return;
      }
      category.isActive = Boolean(req.body?.isActive);
      category.updatedAt = new Date().toISOString();
      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'category.status_updated',
        'menu_category',
        category.id,
        `Set category "${category.name}" active=${category.isActive}`
      );
      res.json({ data: category });
    }
  );

  app.delete(
    '/api/categories/:id',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const index = db.categories.findIndex((c) => c.id === req.params.id && c.tenantId === tenantId);
      if (index === -1) {
        res.status(404).json({ message: 'Category not found.' });
        return;
      }
      const category = db.categories[index];
      const linkedItemsCount = db.menuItems.filter(
        (m) => m.tenantId === tenantId && m.categoryId === category.id
      ).length;
      if (linkedItemsCount > 0) {
        res.status(409).json({
          message: `Cannot delete "${category.name}" because ${linkedItemsCount} menu item(s) belong to it. Reassign or delete those items first.`,
        });
        return;
      }

      db.categories.splice(index, 1);
      saveDatabase(db);
      recordAudit(req.authUser!, 'category.deleted', 'menu_category', category.id, `Deleted category "${category.name}"`);
      res.json({ ok: true });
    }
  );

  // --- Menu Items ---
  app.get('/api/menu-items', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    syncExpiredMenuDisables(db);
    const tenantId = req.authUser!.tenantId;
    const activeOnly = req.query.activeOnly === 'true';
    const activeCategoryIds = new Set(
      db.categories.filter((c) => c.tenantId === tenantId && c.isActive).map((c) => c.id)
    );

    const items = db.menuItems.filter((item) => {
      if (item.tenantId !== tenantId) return false;
      if (activeOnly && (!item.isActive || !activeCategoryIds.has(item.categoryId))) {
        return false;
      }
      return true;
    });
    res.json({ data: items });
  });

  app.post(
    '/api/menu-items',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const subSummary = buildTenantSubscriptionSummary(db, tenantId);
      const maxItems = subSummary.subscription?.maxMenuItems ?? null;
      if (maxItems !== null && subSummary.menuItemsUsed >= maxItems) {
        res.status(403).json({
          message: `Monthly plan limit reached (max ${maxItems} menu items). Ask the platform owner to upgrade your plan.`,
        });
        return;
      }

      const categoryId = typeof req.body?.categoryId === 'string' ? req.body.categoryId : '';
      const kitchenStationId =
        typeof req.body?.kitchenStationId === 'string' && req.body.kitchenStationId.trim()
          ? req.body.kitchenStationId.trim()
          : null;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const pricePaise = Math.trunc(Number(req.body?.pricePaise));
      const tenantSettings = db.settings.find((s) => s.tenantId === tenantId);
      const gstInclusive =
        typeof req.body?.gstInclusive === 'boolean'
          ? req.body.gstInclusive
          : Boolean(tenantSettings?.gstInclusive);
      const foodType: FoodType = req.body?.foodType === 'non_veg' ? 'non_veg' : 'veg';
      const imageUrl =
        typeof req.body?.imageUrl === 'string' && req.body.imageUrl.trim()
          ? req.body.imageUrl.trim()
          : null;
      const isAvailable = req.body?.isAvailable !== false;
      const isActive = req.body?.isActive !== false;

      if (!db.categories.some((c) => c.id === categoryId && c.tenantId === tenantId)) {
        res.status(422).json({ message: 'Please select a valid category.' });
        return;
      }
      if (
        kitchenStationId &&
        !db.kitchenStations.some((st) => st.id === kitchenStationId && st.tenantId === tenantId)
      ) {
        res.status(422).json({ message: 'Selected kitchen station is invalid.' });
        return;
      }
      if (name.length < 2 || name.length > 120) {
        res.status(422).json({ message: 'Item name must be between 2 and 120 characters.' });
        return;
      }
      if (!Number.isFinite(pricePaise) || pricePaise < 0) {
        res.status(422).json({ message: 'Price must be a valid non-negative amount.' });
        return;
      }
      if (
        imageUrl &&
        !imageUrl.startsWith('/api/uploads/') &&
        !imageUrl.startsWith('/src/assets/images/')
      ) {
        res.status(422).json({ message: 'Invalid image reference.' });
        return;
      }

      const now = new Date().toISOString();
      const item: MenuItem = {
        id: `item_${crypto.randomUUID()}`,
        tenantId,
        categoryId,
        kitchenStationId,
        name,
        description,
        pricePaise,
        gstInclusive,
        foodType,
        imageUrl,
        isAvailable,
        isActive,
        createdAt: now,
        updatedAt: now,
      };

      db.menuItems.push(item);
      saveDatabase(db);
      syncMenuItemToZomato(db, tenantId, item, 'created');
      recordAudit(
        req.authUser!,
        'menu_item.created',
        'menu_item',
        item.id,
        `Created menu item "${name}" (${gstInclusive ? 'GST Inclusive' : 'GST Exclusive'})`
      );
      res.status(201).json({ data: item });
    }
  );

  app.put(
    '/api/menu-items/:id',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const item = db.menuItems.find((m) => m.id === req.params.id && m.tenantId === tenantId);
      if (!item) {
        res.status(404).json({ message: 'Menu item not found.' });
        return;
      }

      const categoryId = typeof req.body?.categoryId === 'string' ? req.body.categoryId : '';
      const kitchenStationId =
        req.body?.kitchenStationId === null
          ? null
          : typeof req.body?.kitchenStationId === 'string' && req.body.kitchenStationId.trim()
            ? req.body.kitchenStationId.trim()
            : item.kitchenStationId ?? null;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const pricePaise = Math.trunc(Number(req.body?.pricePaise));
      const tenantSettings = db.settings.find((s) => s.tenantId === tenantId);
      const gstInclusive =
        typeof req.body?.gstInclusive === 'boolean'
          ? req.body.gstInclusive
          : typeof item.gstInclusive === 'boolean'
            ? item.gstInclusive
            : Boolean(tenantSettings?.gstInclusive);
      const foodType: FoodType = req.body?.foodType === 'non_veg' ? 'non_veg' : 'veg';
      const imageUrl =
        typeof req.body?.imageUrl === 'string' && req.body.imageUrl.trim()
          ? req.body.imageUrl.trim()
          : null;
      const isAvailable =
        typeof req.body?.isAvailable === 'boolean' ? req.body.isAvailable : item.isAvailable;
      const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : item.isActive;

      if (!db.categories.some((c) => c.id === categoryId && c.tenantId === tenantId)) {
        res.status(422).json({ message: 'Please select a valid category.' });
        return;
      }
      if (
        kitchenStationId &&
        !db.kitchenStations.some((st) => st.id === kitchenStationId && st.tenantId === tenantId)
      ) {
        res.status(422).json({ message: 'Selected kitchen station is invalid.' });
        return;
      }
      if (name.length < 2 || name.length > 120) {
        res.status(422).json({ message: 'Item name must be between 2 and 120 characters.' });
        return;
      }
      if (!Number.isFinite(pricePaise) || pricePaise < 0) {
        res.status(422).json({ message: 'Price must be a valid non-negative amount.' });
        return;
      }
      if (
        imageUrl &&
        !imageUrl.startsWith('/api/uploads/') &&
        !imageUrl.startsWith('/src/assets/images/')
      ) {
        res.status(422).json({ message: 'Invalid image reference.' });
        return;
      }

      item.categoryId = categoryId;
      item.kitchenStationId = kitchenStationId;
      item.name = name;
      item.description = description;
      item.pricePaise = pricePaise;
      item.gstInclusive = gstInclusive;
      item.foodType = foodType;
      item.imageUrl = imageUrl;
      item.isAvailable = isAvailable;
      item.isActive = isActive;
      item.updatedAt = new Date().toISOString();

      saveDatabase(db);
      syncMenuItemToZomato(db, tenantId, item, 'updated');
      recordAudit(
        req.authUser!,
        'menu_item.updated',
        'menu_item',
        item.id,
        `Updated menu item "${name}" (${gstInclusive ? 'GST Inclusive' : 'GST Exclusive'})`
      );
      res.json({ data: item });
    }
  );

  app.patch(
    '/api/menu-items/gst-mode',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      if (typeof req.body?.gstInclusive !== 'boolean') {
        res.status(422).json({ message: 'Specify gstInclusive (true or false).' });
        return;
      }
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const gstInclusive = req.body.gstInclusive;
      const now = new Date().toISOString();

      const settings = db.settings.find((s) => s.tenantId === tenantId);
      if (settings) {
        settings.gstInclusive = gstInclusive;
        settings.updatedAt = now;
      }

      let updatedCount = 0;
      for (const item of db.menuItems) {
        if (item.tenantId === tenantId) {
          item.gstInclusive = gstInclusive;
          item.updatedAt = now;
          updatedCount += 1;
        }
      }

      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'menu_item.gst_mode_bulk_updated',
        'menu_item',
        tenantId,
        `Set GST pricing mode to ${gstInclusive ? 'Include GST' : 'Exclude GST'} across ${updatedCount} menu items`
      );
      res.json({ data: { settings, updatedCount } });
    }
  );

  app.patch(
    '/api/menu-items/:id/status',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const item = db.menuItems.find((m) => m.id === req.params.id && m.tenantId === tenantId);
      if (!item) {
        res.status(404).json({ message: 'Menu item not found.' });
        return;
      }
      if (typeof req.body?.isActive === 'boolean') {
        item.isActive = req.body.isActive;
      }
      if (typeof req.body?.isAvailable === 'boolean') {
        item.isAvailable = req.body.isAvailable;
        if (req.body.isAvailable) {
          item.disabledUntil = null;
          item.disabledReason = null;
        }
      }
      if (!item.isAvailable) {
        if (typeof req.body?.disabledUntil === 'string' && req.body.disabledUntil.trim()) {
          const parsedUntil = new Date(req.body.disabledUntil);
          if (Number.isNaN(parsedUntil.getTime()) || parsedUntil.getTime() <= Date.now()) {
            res.status(422).json({ message: 'Timed disable end time must be in the future.' });
            return;
          }
          item.disabledUntil = parsedUntil.toISOString();
        } else if (req.body?.disabledUntil === null) {
          item.disabledUntil = null;
        }
        if (typeof req.body?.disabledReason === 'string') {
          item.disabledReason = req.body.disabledReason.trim().slice(0, 120) || null;
        }
      }
      item.updatedAt = new Date().toISOString();
      saveDatabase(db);
      syncMenuItemToZomato(db, tenantId, item, 'status');
      recordAudit(
        req.authUser!,
        'menu_item.status_updated',
        'menu_item',
        item.id,
        `Updated status for "${item.name}" (active=${item.isActive}, available=${item.isAvailable}${item.disabledUntil ? `, disabledUntil=${item.disabledUntil}` : ''})`
      );
      res.json({ data: item });
    }
  );

  app.delete(
    '/api/menu-items/:id',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const index = db.menuItems.findIndex((m) => m.id === req.params.id && m.tenantId === tenantId);
      if (index === -1) {
        res.status(404).json({ message: 'Menu item not found.' });
        return;
      }
      const [removed] = db.menuItems.splice(index, 1);
      saveDatabase(db);
      syncMenuItemToZomato(db, tenantId, removed, 'deleted');
      recordAudit(
        req.authUser!,
        'menu_item.deleted',
        'menu_item',
        removed.id,
        `Deleted menu item "${removed.name}" (historical invoice snapshots preserved, Zomato catalog synced)`
      );
      res.json({ ok: true });
    }
  );

  // --- Table & Area Floor Plan Management ---
  function getSortedAreasForTenant(db: DatabaseState, tenantId: string): DiningArea[] {
    if (ensureTenantDiningLayout(db, tenantId)) {
      saveDatabase(db);
    }
    return db.diningAreas
      .filter((a) => a.tenantId === tenantId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }

  function getSortedDiningTablesForTenant(db: DatabaseState, tenantId: string): DiningTableMeta[] {
    if (ensureTenantDiningLayout(db, tenantId)) {
      saveDatabase(db);
    }
    const areas = db.diningAreas.filter((a) => a.tenantId === tenantId);
    const areaOrder = new Map(areas.map((a) => [a.id, a.sortOrder]));
    return db.diningTables
      .filter((t) => t.tenantId === tenantId)
      .sort((a, b) => {
        const ao = areaOrder.get(a.areaId) ?? 999;
        const bo = areaOrder.get(b.areaId) ?? 999;
        if (ao !== bo) return ao - bo;
        return a.sortOrder - b.sortOrder || a.tableNumber - b.tableNumber;
      });
  }

  function nextTableCodeForArea(
    db: DatabaseState,
    tenantId: string,
    area: DiningArea
  ): string {
    const existingCodes = new Set(
      db.diningTables
        .filter((t) => t.tenantId === tenantId && t.areaId === area.id)
        .map((t) => t.code.toUpperCase())
    );
    let idx = 1;
    while (existingCodes.has(`${area.prefix.toUpperCase()} ${idx}`)) {
      idx += 1;
    }
    return `${area.prefix} ${idx}`;
  }

  function syncDiningLayoutWithCount(
    db: DatabaseState,
    tenantId: string,
    targetCount: number
  ): void {
    ensureTenantDiningLayout(db, tenantId, targetCount);
    const areas = db.diningAreas
      .filter((a) => a.tenantId === tenantId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    let currentTables = db.diningTables
      .filter((t) => t.tenantId === tenantId)
      .sort((a, b) => a.tableNumber - b.tableNumber);

    if (currentTables.length < targetCount && areas.length > 0) {
      let nextNum =
        currentTables.reduce((max, t) => Math.max(max, t.tableNumber), 0) + 1;
      while (currentTables.length < targetCount) {
        const area = areas[currentTables.length % areas.length];
        const code = nextTableCodeForArea(db, tenantId, area);
        const areaTablesCount = currentTables.filter((t) => t.areaId === area.id).length;
        const meta: DiningTableMeta = {
          id: `tblmeta_${tenantId}_${nextNum}_${crypto.randomUUID().slice(0, 4)}`,
          tenantId,
          tableNumber: nextNum,
          code,
          areaId: area.id,
          seats: 4,
          sortOrder: areaTablesCount,
        };
        db.diningTables.push(meta);
        currentTables.push(meta);
        nextNum += 1;
      }
    } else if (currentTables.length > targetCount) {
      const toRemove = currentTables
        .slice(targetCount)
        .map((t) => t.tableNumber);
      const removeSet = new Set(toRemove);
      db.diningTables = db.diningTables.filter(
        (t) => !(t.tenantId === tenantId && removeSet.has(t.tableNumber))
      );
      db.tableOrders = db.tableOrders.filter(
        (t) => !(t.tenantId === tenantId && removeSet.has(t.tableNumber))
      );
    }
  }

  function buildTableSummary(
    db: DatabaseState,
    tenantId: string,
    tableNumber: number
  ): TableSummary {
    const meta = db.diningTables.find(
      (t) => t.tenantId === tenantId && t.tableNumber === tableNumber
    );
    const area = meta
      ? db.diningAreas.find((a) => a.id === meta.areaId && a.tenantId === tenantId)
      : undefined;
    const tableCode = meta?.code ?? `T${tableNumber}`;
    const areaName = area?.name ?? 'Main Dining';

    const activeKotCount = db.kotOrders.filter(
      (k) =>
        k.tenantId === tenantId &&
        k.tableNumber === tableNumber &&
        !k.invoiceId &&
        k.status !== 'served'
    ).length;

    const order = db.tableOrders.find(
      (t) => t.tenantId === tenantId && t.tableNumber === tableNumber
    );
    if (!order) {
      const floorStatus: TableFloorStatus = activeKotCount > 0 ? 'running_kot' : 'available';
      return {
        tableNumber,
        tableLabel: tableCode,
        tableCode,
        areaId: area?.id ?? '',
        areaName,
        seats: meta?.seats ?? 4,
        status: activeKotCount > 0 ? 'occupied' : 'available',
        floorStatus,
        billPrinted: false,
        activeKotCount,
        itemCount: 0,
        subtotalPaise: 0,
        items: [],
        customerName: '',
        customerMobile: '',
        discountType: 'flat',
        discountValue: '',
        additionalChargesValue: '',
        updatedByName: null,
        updatedAt: null,
      };
    }

    const tenantSettings = db.settings.find((s) => s.tenantId === tenantId);
    const activeCategoryIds = new Set(
      db.categories.filter((c) => c.tenantId === tenantId && c.isActive).map((c) => c.id)
    );
    const items = order.items.map((line) => {
      const liveItem = db.menuItems.find(
        (m) =>
          m.id === line.menuItemId &&
          m.tenantId === tenantId &&
          m.isActive &&
          activeCategoryIds.has(m.categoryId)
      );
      if (liveItem) {
        return {
          ...line,
          itemNameSnapshot: liveItem.name,
          foodTypeSnapshot: liveItem.foodType,
          unitPricePaise: liveItem.pricePaise,
          gstInclusiveSnapshot:
            typeof liveItem.gstInclusive === 'boolean'
              ? liveItem.gstInclusive
              : Boolean(tenantSettings?.gstInclusive),
        };
      }
      return line;
    });

    const itemCount = items.reduce((sum, l) => sum + l.quantity, 0);
    const subtotalPaise = items.reduce((sum, l) => sum + l.unitPricePaise * l.quantity, 0);
    const billPrinted = Boolean(order.billPrinted);
    const floorStatus: TableFloorStatus = billPrinted
      ? 'printed'
      : activeKotCount > 0
        ? 'running_kot'
        : itemCount > 0
          ? 'running'
          : 'available';

    return {
      tableNumber,
      tableLabel: tableCode,
      tableCode,
      areaId: area?.id ?? '',
      areaName,
      seats: meta?.seats ?? 4,
      status: itemCount > 0 || billPrinted || activeKotCount > 0 ? 'occupied' : 'available',
      floorStatus,
      billPrinted,
      activeKotCount,
      itemCount,
      subtotalPaise,
      items,
      customerName: order.customerName,
      customerMobile: order.customerMobile,
      discountType: order.discountType,
      discountValue: order.discountValue,
      additionalChargesValue: order.additionalChargesValue,
      updatedByName: order.updatedByName,
      updatedAt: order.updatedAt,
    };
  }

  function getTenantTableCount(db: DatabaseState, tenantId: string): number {
    const metaTables = db.diningTables.filter((t) => t.tenantId === tenantId);
    if (metaTables.length > 0) {
      return metaTables.length;
    }
    const settings = db.settings.find((s) => s.tenantId === tenantId);
    const raw = settings?.tableCount;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      return DEFAULT_RESTAURANT_TABLES;
    }
    return Math.max(0, Math.min(MAX_ALLOWED_TABLES, Math.trunc(raw)));
  }

  function buildTablesForTenant(db: DatabaseState, tenantId: string): TableSummary[] {
    const sortedMeta = getSortedDiningTablesForTenant(db, tenantId);
    return sortedMeta.map((m) => buildTableSummary(db, tenantId, m.tableNumber));
  }

  function parseTableNumberParam(
    raw: string,
    db: DatabaseState,
    tenantId: string
  ): number | null {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) return null;
    const tables = getSortedDiningTablesForTenant(db, tenantId);
    if (tables.some((t) => t.tableNumber === n)) return n;
    return null;
  }

  app.get('/api/tables', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    const areas = getSortedAreasForTenant(db, tenantId);
    const tables = buildTablesForTenant(db, tenantId);
    res.json({ data: tables, areas });
  });

  app.put(
    '/api/tables/:tableNumber',
    requireAuth,
    requireTenantUser,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const maxTables = getTenantTableCount(db, tenantId);
      const tableNumber = parseTableNumberParam(req.params.tableNumber, db, tenantId);
      if (!tableNumber) {
        res.status(422).json({
          message:
            maxTables === 0
              ? 'No dining tables are currently configured for this restaurant.'
              : 'Selected dining table was not found.',
        });
        return;
      }
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

      const activeCategoryIds = new Set(
        db.categories.filter((c) => c.tenantId === tenantId && c.isActive).map((c) => c.id)
      );

      const qtyByItemId = new Map<string, number>();
      for (const line of rawItems) {
        if (!line || typeof line.menuItemId !== 'string') {
          res.status(422).json({ message: 'Invalid table order item.' });
          return;
        }
        const qty = Math.trunc(Number(line.quantity));
        if (!Number.isFinite(qty) || qty < 1 || qty > 500) {
          res.status(422).json({ message: 'Item quantity must be between 1 and 500.' });
          return;
        }
        qtyByItemId.set(line.menuItemId, (qtyByItemId.get(line.menuItemId) ?? 0) + qty);
      }

      const now = new Date().toISOString();
      const existingOrder = db.tableOrders.find(
        (t) => t.tenantId === tenantId && t.tableNumber === tableNumber
      );

      const tenantSettings = db.settings.find((s) => s.tenantId === tenantId);
      const verifiedLines: TableOrderLine[] = [];
      for (const [menuItemId, quantity] of qtyByItemId.entries()) {
        const menuItem = db.menuItems.find((m) => m.id === menuItemId && m.tenantId === tenantId);
        if (!menuItem || !menuItem.isActive || !activeCategoryIds.has(menuItem.categoryId)) {
          res.status(422).json({
            message: 'Menu item is inactive or belongs to another restaurant.',
          });
          return;
        }
        if (!menuItem.isAvailable) {
          res.status(422).json({
            message: `"${menuItem.name}" is currently marked unavailable.`,
          });
          return;
        }
        const prevLine = existingOrder?.items.find((l) => l.menuItemId === menuItem.id);
        verifiedLines.push({
          menuItemId: menuItem.id,
          itemNameSnapshot: menuItem.name,
          foodTypeSnapshot: menuItem.foodType,
          unitPricePaise: menuItem.pricePaise,
          gstInclusiveSnapshot:
            typeof menuItem.gstInclusive === 'boolean'
              ? menuItem.gstInclusive
              : Boolean(tenantSettings?.gstInclusive),
          quantity,
          addedAt: prevLine?.addedAt ?? now,
        });
      }

      const customerName =
        typeof req.body?.customerName === 'string'
          ? req.body.customerName.trim().slice(0, 100)
          : '';
      const customerMobile =
        typeof req.body?.customerMobile === 'string'
          ? req.body.customerMobile.trim().slice(0, 20)
          : '';
      const discountType: 'flat' | 'percent' =
        req.body?.discountType === 'percent' ? 'percent' : 'flat';
      const discountValue =
        typeof req.body?.discountValue === 'string'
          ? req.body.discountValue.trim().slice(0, 20)
          : '';
      const additionalChargesValue =
        typeof req.body?.additionalChargesValue === 'string'
          ? req.body.additionalChargesValue.trim().slice(0, 20)
          : '';
      const billPrinted =
        typeof req.body?.billPrinted === 'boolean'
          ? req.body.billPrinted
          : Boolean(existingOrder?.billPrinted);

      const isCompletelyEmpty =
        verifiedLines.length === 0 &&
        !customerName &&
        !customerMobile &&
        !discountValue &&
        !additionalChargesValue &&
        !billPrinted;

      if (isCompletelyEmpty) {
        db.tableOrders = db.tableOrders.filter(
          (t) => !(t.tenantId === tenantId && t.tableNumber === tableNumber)
        );
        saveDatabase(db);
        res.json({ data: buildTableSummary(db, tenantId, tableNumber) });
        return;
      }

      const meta = db.diningTables.find(
        (t) => t.tenantId === tenantId && t.tableNumber === tableNumber
      );
      const resolvedLabel = meta?.code ?? `Table ${tableNumber}`;

      if (existingOrder) {
        existingOrder.tableLabel = resolvedLabel;
        existingOrder.items = verifiedLines;
        existingOrder.customerName = customerName;
        existingOrder.customerMobile = customerMobile;
        existingOrder.discountType = discountType;
        existingOrder.discountValue = discountValue;
        existingOrder.additionalChargesValue = additionalChargesValue;
        existingOrder.billPrinted = billPrinted;
        existingOrder.updatedByName = req.authUser!.name;
        existingOrder.updatedAt = now;
      } else {
        const order: TableOrder = {
          id: `tbl_${crypto.randomUUID()}`,
          tenantId,
          tableNumber,
          tableLabel: resolvedLabel,
          items: verifiedLines,
          customerName,
          customerMobile,
          discountType,
          discountValue,
          additionalChargesValue,
          billPrinted,
          updatedByName: req.authUser!.name,
          createdAt: now,
          updatedAt: now,
        };
        db.tableOrders.push(order);
      }

      saveDatabase(db);
      res.json({ data: buildTableSummary(db, tenantId, tableNumber) });
    }
  );

  app.patch(
    '/api/tables/:tableNumber/status',
    requireAuth,
    requireTenantUser,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const tableNumber = parseTableNumberParam(req.params.tableNumber, db, tenantId);
      if (!tableNumber) {
        res.status(422).json({ message: 'Selected dining table was not found.' });
        return;
      }
      const nextFloorStatus = req.body?.floorStatus as TableFloorStatus | undefined;
      const now = new Date().toISOString();
      const meta = db.diningTables.find(
        (t) => t.tenantId === tenantId && t.tableNumber === tableNumber
      );
      const resolvedLabel = meta?.code ?? `Table ${tableNumber}`;

      if (nextFloorStatus === 'available') {
        db.tableOrders = db.tableOrders.filter(
          (t) => !(t.tenantId === tenantId && t.tableNumber === tableNumber)
        );
        saveDatabase(db);
        res.json({ data: buildTableSummary(db, tenantId, tableNumber) });
        return;
      }

      let order = db.tableOrders.find(
        (t) => t.tenantId === tenantId && t.tableNumber === tableNumber
      );
      if (!order) {
        order = {
          id: `tbl_${crypto.randomUUID()}`,
          tenantId,
          tableNumber,
          tableLabel: resolvedLabel,
          items: [],
          customerName: '',
          customerMobile: '',
          discountType: 'flat',
          discountValue: '',
          additionalChargesValue: '',
          billPrinted: nextFloorStatus === 'printed',
          updatedByName: req.authUser!.name,
          createdAt: now,
          updatedAt: now,
        };
        db.tableOrders.push(order);
      } else {
        order.billPrinted = nextFloorStatus === 'printed';
        order.updatedByName = req.authUser!.name;
        order.updatedAt = now;
      }

      saveDatabase(db);
      res.json({ data: buildTableSummary(db, tenantId, tableNumber) });
    }
  );

  app.patch(
    '/api/tables/:tableNumber/meta',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const tableNumber = parseTableNumberParam(req.params.tableNumber, db, tenantId);
      if (!tableNumber) {
        res.status(422).json({ message: 'Dining table not found.' });
        return;
      }
      const meta = db.diningTables.find(
        (t) => t.tenantId === tenantId && t.tableNumber === tableNumber
      );
      if (!meta) {
        res.status(404).json({ message: 'Dining table metadata not found.' });
        return;
      }

      if (typeof req.body?.code === 'string') {
        const cleanCode = req.body.code.trim().slice(0, 20);
        if (cleanCode.length < 1) {
          res.status(422).json({ message: 'Table code cannot be empty.' });
          return;
        }
        const dup = db.diningTables.some(
          (t) =>
            t.tenantId === tenantId &&
            t.tableNumber !== tableNumber &&
            t.code.toLowerCase() === cleanCode.toLowerCase()
        );
        if (dup) {
          res.status(409).json({ message: `Table code "${cleanCode}" already exists.` });
          return;
        }
        meta.code = cleanCode;
        const order = db.tableOrders.find(
          (t) => t.tenantId === tenantId && t.tableNumber === tableNumber
        );
        if (order) order.tableLabel = cleanCode;
      }

      if (typeof req.body?.areaId === 'string') {
        const area = db.diningAreas.find(
          (a) => a.id === req.body.areaId && a.tenantId === tenantId
        );
        if (!area) {
          res.status(422).json({ message: 'Selected area does not exist.' });
          return;
        }
        meta.areaId = area.id;
      }

      if (req.body?.seats !== undefined) {
        const seats = Math.trunc(Number(req.body.seats));
        if (!Number.isFinite(seats) || seats < 1 || seats > 30) {
          res.status(422).json({ message: 'Seats must be between 1 and 30.' });
          return;
        }
        meta.seats = seats;
      }

      saveDatabase(db);
      res.json({ data: buildTableSummary(db, tenantId, tableNumber) });
    }
  );

  app.post(
    '/api/tables',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const areas = getSortedAreasForTenant(db, tenantId);
      const currentTables = getSortedDiningTablesForTenant(db, tenantId);
      if (currentTables.length >= MAX_ALLOWED_TABLES) {
        res.status(422).json({
          message: `Maximum ${MAX_ALLOWED_TABLES} dining tables supported per outlet.`,
        });
        return;
      }

      const areaId =
        typeof req.body?.areaId === 'string' && req.body.areaId.trim()
          ? req.body.areaId.trim()
          : areas[0]?.id;
      const area = areas.find((a) => a.id === areaId);
      if (!area) {
        res.status(422).json({ message: 'Create a dining area before adding a table.' });
        return;
      }

      const nextNum =
        currentTables.reduce((max, t) => Math.max(max, t.tableNumber), 0) + 1;
      const requestedCode =
        typeof req.body?.code === 'string' && req.body.code.trim()
          ? req.body.code.trim().slice(0, 20)
          : nextTableCodeForArea(db, tenantId, area);

      if (
        currentTables.some((t) => t.code.toLowerCase() === requestedCode.toLowerCase())
      ) {
        res.status(409).json({ message: `Table "${requestedCode}" already exists.` });
        return;
      }

      const seatsRaw = req.body?.seats !== undefined ? Math.trunc(Number(req.body.seats)) : 4;
      const seats = Number.isFinite(seatsRaw) && seatsRaw >= 1 && seatsRaw <= 30 ? seatsRaw : 4;

      const meta: DiningTableMeta = {
        id: `tblmeta_${tenantId}_${nextNum}_${crypto.randomUUID().slice(0, 4)}`,
        tenantId,
        tableNumber: nextNum,
        code: requestedCode,
        areaId: area.id,
        seats,
        sortOrder: currentTables.filter((t) => t.areaId === area.id).length,
      };
      db.diningTables.push(meta);

      const settings = db.settings.find((s) => s.tenantId === tenantId);
      if (settings) {
        settings.tableCount = currentTables.length + 1;
        settings.updatedAt = new Date().toISOString();
      }
      saveDatabase(db);
      res.status(201).json({
        data: buildTableSummary(db, tenantId, nextNum),
        tables: buildTablesForTenant(db, tenantId),
        areas: getSortedAreasForTenant(db, tenantId),
      });
    }
  );

  app.delete(
    '/api/tables/config/:tableNumber',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const tableNumber = parseTableNumberParam(req.params.tableNumber, db, tenantId);
      if (!tableNumber) {
        res.status(404).json({ message: 'Dining table not found.' });
        return;
      }
      const summary = buildTableSummary(db, tenantId, tableNumber);
      if (summary.itemCount > 0 || (summary.activeKotCount ?? 0) > 0) {
        res.status(409).json({
          message: `Table ${summary.tableCode} has an active order or KOT. Clear or bill it first.`,
        });
        return;
      }
      db.diningTables = db.diningTables.filter(
        (t) => !(t.tenantId === tenantId && t.tableNumber === tableNumber)
      );
      db.tableOrders = db.tableOrders.filter(
        (t) => !(t.tenantId === tenantId && t.tableNumber === tableNumber)
      );
      const settings = db.settings.find((s) => s.tenantId === tenantId);
      if (settings) {
        settings.tableCount = db.diningTables.filter((t) => t.tenantId === tenantId).length;
        settings.updatedAt = new Date().toISOString();
      }
      saveDatabase(db);
      res.json({
        tables: buildTablesForTenant(db, tenantId),
        areas: getSortedAreasForTenant(db, tenantId),
      });
    }
  );

  app.post(
    '/api/tables/areas',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 40) : '';
      const rawPrefix =
        typeof req.body?.prefix === 'string' ? req.body.prefix.trim().toUpperCase().slice(0, 6) : '';
      if (name.length < 2) {
        res.status(422).json({ message: 'Area name must be at least 2 characters.' });
        return;
      }
      const existingAreas = getSortedAreasForTenant(db, tenantId);
      if (existingAreas.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
        res.status(409).json({ message: `Area "${name}" already exists.` });
        return;
      }
      const prefix =
        rawPrefix ||
        name
          .replace(/[^a-zA-Z0-9]/g, '')
          .slice(0, 2)
          .toUpperCase() ||
        'T';
      const area: DiningArea = {
        id: `area_${tenantId}_${crypto.randomUUID().slice(0, 6)}`,
        tenantId,
        name,
        prefix,
        sortOrder: existingAreas.length,
        createdAt: new Date().toISOString(),
      };
      db.diningAreas.push(area);

      const initialCount = Math.max(0, Math.min(15, Math.trunc(Number(req.body?.initialTablesCount ?? 0))));
      const currentTables = getSortedDiningTablesForTenant(db, tenantId);
      let nextNum = currentTables.reduce((max, t) => Math.max(max, t.tableNumber), 0) + 1;
      for (let i = 1; i <= initialCount; i++) {
        if (db.diningTables.filter((t) => t.tenantId === tenantId).length >= MAX_ALLOWED_TABLES) {
          break;
        }
        db.diningTables.push({
          id: `tblmeta_${tenantId}_${nextNum}_${crypto.randomUUID().slice(0, 4)}`,
          tenantId,
          tableNumber: nextNum,
          code: `${prefix} ${i}`,
          areaId: area.id,
          seats: 4,
          sortOrder: i - 1,
        });
        nextNum += 1;
      }

      const settings = db.settings.find((s) => s.tenantId === tenantId);
      if (settings) {
        settings.tableCount = db.diningTables.filter((t) => t.tenantId === tenantId).length;
        settings.updatedAt = new Date().toISOString();
      }
      saveDatabase(db);
      res.status(201).json({
        data: area,
        tables: buildTablesForTenant(db, tenantId),
        areas: getSortedAreasForTenant(db, tenantId),
      });
    }
  );

  app.put(
    '/api/tables/areas/:areaId',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const area = db.diningAreas.find(
        (a) => a.id === req.params.areaId && a.tenantId === tenantId
      );
      if (!area) {
        res.status(404).json({ message: 'Dining area not found.' });
        return;
      }
      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 40) : '';
      if (name.length >= 2) {
        const dup = db.diningAreas.some(
          (a) =>
            a.tenantId === tenantId &&
            a.id !== area.id &&
            a.name.toLowerCase() === name.toLowerCase()
        );
        if (dup) {
          res.status(409).json({ message: `Area "${name}" already exists.` });
          return;
        }
        area.name = name;
      }
      if (typeof req.body?.prefix === 'string' && req.body.prefix.trim()) {
        area.prefix = req.body.prefix.trim().toUpperCase().slice(0, 6);
      }
      saveDatabase(db);
      res.json({
        data: area,
        tables: buildTablesForTenant(db, tenantId),
        areas: getSortedAreasForTenant(db, tenantId),
      });
    }
  );

  app.delete(
    '/api/tables/areas/:areaId',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const area = db.diningAreas.find(
        (a) => a.id === req.params.areaId && a.tenantId === tenantId
      );
      if (!area) {
        res.status(404).json({ message: 'Dining area not found.' });
        return;
      }
      const areaTables = db.diningTables.filter(
        (t) => t.tenantId === tenantId && t.areaId === area.id
      );
      const busyTable = areaTables.find((t) => {
        const sum = buildTableSummary(db, tenantId, t.tableNumber);
        return sum.itemCount > 0 || (sum.activeKotCount ?? 0) > 0;
      });
      if (busyTable) {
        res.status(409).json({
          message: `Cannot delete "${area.name}" while ${busyTable.code} has an active order.`,
        });
        return;
      }
      const remainingAreas = db.diningAreas.filter(
        (a) => a.tenantId === tenantId && a.id !== area.id
      );
      if (remainingAreas.length === 0) {
        res.status(422).json({ message: 'Keep at least one dining area.' });
        return;
      }

      const removedTableNums = new Set(areaTables.map((t) => t.tableNumber));
      db.diningTables = db.diningTables.filter(
        (t) => !(t.tenantId === tenantId && t.areaId === area.id)
      );
      db.tableOrders = db.tableOrders.filter(
        (t) => !(t.tenantId === tenantId && removedTableNums.has(t.tableNumber))
      );
      db.diningAreas = db.diningAreas.filter(
        (a) => !(a.tenantId === tenantId && a.id === area.id)
      );
      const settings = db.settings.find((s) => s.tenantId === tenantId);
      if (settings) {
        settings.tableCount = db.diningTables.filter((t) => t.tenantId === tenantId).length;
        settings.updatedAt = new Date().toISOString();
      }
      saveDatabase(db);
      res.json({
        tables: buildTablesForTenant(db, tenantId),
        areas: getSortedAreasForTenant(db, tenantId),
      });
    }
  );

  app.delete(
    '/api/tables/:tableNumber',
    requireAuth,
    requireTenantUser,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const maxTables = getTenantTableCount(db, tenantId);
      const tableNumber = parseTableNumberParam(req.params.tableNumber, db, tenantId);
      if (!tableNumber) {
        res.status(422).json({
          message:
            maxTables === 0
              ? 'No dining tables are currently configured for this restaurant.'
              : 'Selected dining table was not found.',
        });
        return;
      }
      const before = db.tableOrders.length;
      db.tableOrders = db.tableOrders.filter(
        (t) => !(t.tenantId === tenantId && t.tableNumber === tableNumber)
      );
      if (db.tableOrders.length !== before) {
        saveDatabase(db);
        recordAudit(
          req.authUser!,
          'table.cleared',
          'table_order',
          `table_${tableNumber}`,
          `Cleared running order for Table ${tableNumber}`
        );
      }
      res.json({ data: buildTableSummary(db, tenantId, tableNumber) });
    }
  );

  // --- Invoices / Billing ---
  app.get('/api/invoices', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate.trim() : '';
    const paymentMethod =
      typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod.trim() : '';
    const orderType =
      typeof req.query.orderType === 'string' ? req.query.orderType.trim() : '';
    const rawTz = typeof req.query.tzOffsetMinutes === 'string' ? Number(req.query.tzOffsetMinutes) : NaN;
    const tzOffsetMinutes =
      Number.isInteger(rawTz) && rawTz >= -840 && rawTz <= 840 ? rawTz : null;

    const list = db.invoices
      .filter((inv) => {
        if (inv.tenantId !== tenantId) return false;
        if (paymentMethod && paymentMethod !== 'all' && inv.payment.paymentMethod !== paymentMethod) {
          return false;
        }
        const isTable = Boolean(inv.tableNumber || inv.tableLabel);
        const resolvedChannel = resolveInvoiceOrderType(inv);
        if (orderType === 'table' && !isTable) return false;
        if (orderType === 'direct' && isTable) return false;
        if (
          (orderType === 'dine_in' || orderType === 'takeaway' || orderType === 'delivery') &&
          resolvedChannel !== orderType
        ) {
          return false;
        }

        const invLocalDate = getLocalDateKey(inv.createdAt, tzOffsetMinutes);
        if (date && invLocalDate !== date) return false;
        if (fromDate && invLocalDate < fromDate) return false;
        if (toDate && invLocalDate > toDate) return false;

        if (q) {
          const matchesNumber = inv.invoiceNumber.toLowerCase().includes(q);
          const matchesName = (inv.customerName ?? '').toLowerCase().includes(q);
          const matchesMobile = (inv.customerMobile ?? '').toLowerCase().includes(q);
          const matchesTable = (inv.tableLabel ?? '').toLowerCase().includes(q);
          if (!matchesNumber && !matchesName && !matchesMobile && !matchesTable) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const { summary, dailyBreakdown } = buildInvoiceListReport(list, tzOffsetMinutes);

    res.json({
      data: list,
      report: {
        summary,
        dailyBreakdown,
      },
    });
  });

  app.get('/api/invoices/:id', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    const inv = db.invoices.find((i) => i.id === req.params.id && i.tenantId === tenantId);
    if (!inv) {
      res.status(404).json({ message: 'Invoice not found.' });
      return;
    }
    res.json({ data: inv });
  });

  app.post(
    '/api/invoices',
    requireAuth,
    requireTenantUser,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const body = req.body as Partial<CreateInvoicePayload>;

      const headerIdem =
        typeof req.headers['x-idempotency-key'] === 'string'
          ? req.headers['x-idempotency-key'].trim()
          : '';
      const idempotencyKey = (headerIdem || body.idempotencyKey || '').trim();
      if (!idempotencyKey || idempotencyKey.length < 8) {
        res.status(422).json({ message: 'A valid idempotency key is required.' });
        return;
      }

      const existing = db.invoices.find(
        (i) => i.tenantId === tenantId && i.idempotencyKey === idempotencyKey
      );
      if (existing) {
        res.status(200).json({ data: existing, deduplicated: true });
        return;
      }

      if (!Array.isArray(body.items) || body.items.length === 0) {
        res.status(422).json({ message: 'Select at least one menu item to generate a bill.' });
        return;
      }

      const requestedOrderType: OrderType =
        body.orderType === 'delivery'
          ? 'delivery'
          : body.orderType === 'takeaway'
            ? 'takeaway'
            : body.orderType === 'dine_in'
              ? 'dine_in'
              : body.tableNumber !== undefined && body.tableNumber !== null
                ? 'dine_in'
                : 'takeaway';

      let tableNumber: number | null = null;
      let tableLabel: string | null = null;
      const maxTables = getTenantTableCount(db, tenantId);
      if (requestedOrderType === 'dine_in' && body.tableNumber !== undefined && body.tableNumber !== null) {
        const parsedTable = parseTableNumberParam(String(body.tableNumber), db, tenantId);
        if (!parsedTable) {
          res.status(422).json({
            message:
              maxTables === 0
                ? 'No dining tables are configured. Use Takeaway/Delivery or add tables in Tables / Settings.'
                : 'Selected dining table was not found.',
          });
          return;
        }
        const meta = db.diningTables.find(
          (t) => t.tenantId === tenantId && t.tableNumber === parsedTable
        );
        tableNumber = parsedTable;
        tableLabel = meta?.code ?? `Table ${parsedTable}`;
      }

      const deliveryAddress =
        requestedOrderType === 'delivery' &&
        typeof body.deliveryAddress === 'string' &&
        body.deliveryAddress.trim()
          ? body.deliveryAddress.trim().slice(0, 200)
          : null;

      const paymentMethod: PaymentMethod =
        body.paymentMethod === 'upi' || body.paymentMethod === 'card' ? body.paymentMethod : 'cash';

      const settings = db.settings.find((s) => s.tenantId === tenantId);
      if (!settings) {
        res.status(500).json({ message: 'Restaurant settings are not configured.' });
        return;
      }
      const taxRate =
        db.taxRates.find((t) => t.id === settings.taxRateId && t.tenantId === tenantId) ??
        db.taxRates.find((t) => t.tenantId === tenantId && t.isDefault);

      const activeCategoryIds = new Set(
        db.categories.filter((c) => c.tenantId === tenantId && c.isActive).map((c) => c.id)
      );

      const qtyByItemId = new Map<string, number>();
      for (const line of body.items) {
        if (!line || typeof line.menuItemId !== 'string') {
          res.status(422).json({ message: 'Invalid bill line item.' });
          return;
        }
        const qty = Math.trunc(Number(line.quantity));
        if (!Number.isFinite(qty) || qty < 1 || qty > 500) {
          res.status(422).json({ message: 'Item quantity must be between 1 and 500.' });
          return;
        }
        qtyByItemId.set(line.menuItemId, (qtyByItemId.get(line.menuItemId) ?? 0) + qty);
      }

      const now = new Date().toISOString();
      const invoiceId = `inv_${crypto.randomUUID()}`;

      const verifiedLines: Array<{
        menuItem: MenuItem;
        quantity: number;
        lineTotalPaise: number;
      }> = [];

      for (const [menuItemId, quantity] of qtyByItemId.entries()) {
        const menuItem = db.menuItems.find((m) => m.id === menuItemId && m.tenantId === tenantId);
        if (!menuItem || !menuItem.isActive || !activeCategoryIds.has(menuItem.categoryId)) {
          res.status(422).json({
            message: `Menu item is inactive or belongs to another restaurant.`,
          });
          return;
        }
        if (!menuItem.isAvailable) {
          res.status(422).json({
            message: `"${menuItem.name}" is currently marked unavailable.`,
          });
          return;
        }
        verifiedLines.push({
          menuItem,
          quantity,
          lineTotalPaise: menuItem.pricePaise * quantity,
        });
      }

      const discountPaise = Math.max(0, Math.trunc(Number(body.discountPaise) || 0));
      const additionalChargesPaise = Math.max(0, Math.trunc(Number(body.additionalChargesPaise) || 0));

      const totals = calculateBillTotals(
        verifiedLines.map((l) => ({
          unitPricePaise: l.menuItem.pricePaise,
          quantity: l.quantity,
          gstInclusive:
            typeof l.menuItem.gstInclusive === 'boolean'
              ? l.menuItem.gstInclusive
              : Boolean(settings.gstInclusive),
        })),
        discountPaise,
        additionalChargesPaise,
        {
          gstEnabled: settings.gstEnabled,
          rateBps: taxRate?.rateBps ?? 0,
          cgstBps: taxRate?.cgstBps ?? 0,
          sgstBps: taxRate?.sgstBps ?? 0,
          gstInclusive: Boolean(settings.gstInclusive),
        }
      );

      const customerName =
        typeof body.customerName === 'string' && body.customerName.trim()
          ? body.customerName.trim().slice(0, 100)
          : null;
      const customerMobile =
        typeof body.customerMobile === 'string' && body.customerMobile.trim()
          ? body.customerMobile.trim().slice(0, 20)
          : null;

      if (customerMobile && !/^[0-9+\-\s]{7,20}$/.test(customerMobile)) {
        res.status(422).json({ message: 'Enter a valid customer mobile number.' });
        return;
      }

      const invoiceNumber = formatInvoiceNumber(settings);
      settings.nextInvoiceNumber += 1;
      settings.updatedAt = now;

      // Automatic Recipe Stock Deduction & COGS calculation
      let invoiceCogsPaise = 0;
      const deductedSummaryByMaterial = new Map<
        string,
        { material: RawMaterial; totalDeductQty: number; itemNames: string[] }
      >();

      for (const line of verifiedLines) {
        const recipe = db.recipes.find(
          (r) => r.tenantId === tenantId && r.menuItemId === line.menuItem.id
        );
        if (!recipe) continue;
        for (const ing of recipe.ingredients) {
          const mat = db.rawMaterials.find(
            (m) => m.id === ing.rawMaterialId && m.tenantId === tenantId
          );
          if (!mat) continue;
          const consumeQty = Number((ing.quantityPerUnit * line.quantity).toFixed(4));
          if (consumeQty <= 0) continue;
          const prev = deductedSummaryByMaterial.get(mat.id);
          if (prev) {
            prev.totalDeductQty = Number((prev.totalDeductQty + consumeQty).toFixed(4));
            if (!prev.itemNames.includes(line.menuItem.name)) {
              prev.itemNames.push(line.menuItem.name);
            }
          } else {
            deductedSummaryByMaterial.set(mat.id, {
              material: mat,
              totalDeductQty: consumeQty,
              itemNames: [line.menuItem.name],
            });
          }
        }
      }

      for (const entry of deductedSummaryByMaterial.values()) {
        const { material, totalDeductQty, itemNames } = entry;
        material.currentStock = Number(Math.max(0, material.currentStock - totalDeductQty).toFixed(3));
        material.updatedAt = now;
        const costPaise = Math.round(totalDeductQty * material.avgUnitCostPaise);
        invoiceCogsPaise += costPaise;

        db.stockMovements.unshift({
          id: `sm_${crypto.randomUUID()}`,
          tenantId,
          rawMaterialId: material.id,
          materialNameSnapshot: material.name,
          unitSnapshot: material.unit,
          movementType: 'auto_deduction',
          quantityDelta: -totalDeductQty,
          balanceAfter: material.currentStock,
          unitCostPaise: material.avgUnitCostPaise,
          totalCostPaise: costPaise,
          referenceType: 'invoice',
          referenceId: invoiceId,
          referenceLabel: invoiceNumber,
          notes: `Auto recipe deduction (${itemNames.join(', ')})`,
          createdByName: req.authUser!.name,
          createdAt: now,
        });
      }

      const invoice: Invoice = {
        id: invoiceId,
        tenantId,
        invoiceNumber,
        orderType: requestedOrderType,
        tableNumber,
        tableLabel,
        deliveryAddress,
        createdByUserId: req.authUser!.id,
        createdByName: req.authUser!.name,
        customerName,
        customerMobile,
        subtotalPaise: totals.subtotalPaise,
        discountPaise: totals.discountPaise,
        additionalChargesPaise: totals.additionalChargesPaise,
        taxableAmountPaise: totals.taxableAmountPaise,
        gstRateBps: totals.gstRateBps,
        cgstBps: totals.cgstBps,
        sgstBps: totals.sgstBps,
        cgstPaise: totals.cgstPaise,
        sgstPaise: totals.sgstPaise,
        totalTaxPaise: totals.totalTaxPaise,
        grandTotalPaise: totals.grandTotalPaise,
        cogsPaise: invoiceCogsPaise,
        gstPricingMode: totals.gstPricingMode,
        status: 'finalized',
        idempotencyKey,
        restaurantSnapshot: {
          restaurantName: settings.restaurantName,
          logoUrl: settings.logoUrl,
          address: settings.address,
          mobile: settings.mobile,
          email: settings.email,
          gstin: settings.gstin,
          invoiceFooterMessage: settings.invoiceFooterMessage,
        },
        items: verifiedLines.map((line) => ({
          id: `invi_${crypto.randomUUID()}`,
          tenantId,
          invoiceId,
          menuItemId: line.menuItem.id,
          itemNameSnapshot: line.menuItem.name,
          foodTypeSnapshot: line.menuItem.foodType,
          unitPricePaise: line.menuItem.pricePaise,
          gstInclusiveSnapshot:
            typeof line.menuItem.gstInclusive === 'boolean'
              ? line.menuItem.gstInclusive
              : Boolean(settings.gstInclusive),
          quantity: line.quantity,
          lineTotalPaise: line.lineTotalPaise,
          createdAt: now,
        })),
        payment: {
          id: `pay_${crypto.randomUUID()}`,
          tenantId,
          invoiceId,
          paymentMethod,
          paymentStatus: 'paid',
          amountPaise: totals.grandTotalPaise,
          paidAt: now,
          createdAt: now,
        },
        createdAt: now,
      };

      db.invoices.unshift(invoice);
      if (tableNumber !== null) {
        db.tableOrders = db.tableOrders.filter(
          (t) => !(t.tenantId === tenantId && t.tableNumber === tableNumber)
        );
        for (const kot of db.kotOrders) {
          if (kot.tenantId === tenantId && kot.tableNumber === tableNumber && !kot.invoiceId) {
            kot.invoiceId = invoice.id;
            kot.invoiceNumber = invoice.invoiceNumber;
          }
        }
      }
      saveDatabase(db);
      syncInventoryDepletionToOnlineChannels(db, tenantId);

      recordAudit(
        req.authUser!,
        'invoice.finalized',
        'invoice',
        invoice.id,
        `Generated ${invoiceNumber} (${requestedOrderType.toUpperCase()}${tableLabel ? ` · ${tableLabel}` : ''}, ${verifiedLines.length} items, ₹${(totals.grandTotalPaise / 100).toFixed(2)}, ${paymentMethod.toUpperCase()})`
      );

      res.status(201).json({ data: invoice });
    }
  );

  // --- Settings & Tax Rates ---
  app.get('/api/settings', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    const settings = db.settings.find((s) => s.tenantId === tenantId);
    const taxRates = db.taxRates.filter((t) => t.tenantId === tenantId && t.isActive);
    res.json({ data: { settings, taxRates } });
  });

  app.put(
    '/api/settings',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const settings = db.settings.find((s) => s.tenantId === tenantId);
      if (!settings) {
        res.status(404).json({ message: 'Settings not found.' });
        return;
      }

      const restaurantName =
        typeof req.body?.restaurantName === 'string' ? req.body.restaurantName.trim() : '';
      const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
      const mobile = typeof req.body?.mobile === 'string' ? req.body.mobile.trim() : '';
      const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
      const gstin = typeof req.body?.gstin === 'string' ? req.body.gstin.trim().toUpperCase() : '';
      const gstEnabled = Boolean(req.body?.gstEnabled);
      const gstInclusive =
        typeof req.body?.gstInclusive === 'boolean'
          ? req.body.gstInclusive
          : Boolean(settings.gstInclusive);
      const applyGstInclusiveToAllItems = Boolean(req.body?.applyGstInclusiveToAllItems);
      const taxRateId = typeof req.body?.taxRateId === 'string' ? req.body.taxRateId : settings.taxRateId;
      const invoicePrefix =
        typeof req.body?.invoicePrefix === 'string' ? req.body.invoicePrefix.trim().toUpperCase() : 'INV';
      const nextInvoiceNumber = Math.max(
        1,
        Math.trunc(Number(req.body?.nextInvoiceNumber) || settings.nextInvoiceNumber)
      );
      const invoicePadding = Math.max(
        3,
        Math.min(8, Math.trunc(Number(req.body?.invoicePadding) || settings.invoicePadding))
      );
      const invoiceFooterMessage =
        typeof req.body?.invoiceFooterMessage === 'string'
          ? req.body.invoiceFooterMessage.trim()
          : '';
      const logoUrl =
        typeof req.body?.logoUrl === 'string' && req.body.logoUrl.trim()
          ? req.body.logoUrl.trim()
          : null;
      const requestedTableCount =
        req.body?.tableCount !== undefined && req.body?.tableCount !== null
          ? Number(req.body.tableCount)
          : getTenantTableCount(db, tenantId);

      if (restaurantName.length < 2) {
        res.status(422).json({ message: 'Restaurant name is required.' });
        return;
      }
      if (!db.taxRates.some((t) => t.id === taxRateId && t.tenantId === tenantId)) {
        res.status(422).json({ message: 'Selected GST rate is invalid.' });
        return;
      }
      if (!/^[A-Z0-9-]{2,16}$/.test(invoicePrefix)) {
        res.status(422).json({ message: 'Invoice prefix must be 2–16 alphanumeric characters.' });
        return;
      }
      if (logoUrl && !logoUrl.startsWith('/api/uploads/') && !logoUrl.startsWith('/src/assets/images/')) {
        res.status(422).json({ message: 'Invalid logo path.' });
        return;
      }
      if (
        !Number.isInteger(requestedTableCount) ||
        requestedTableCount < 0 ||
        requestedTableCount > MAX_ALLOWED_TABLES
      ) {
        res.status(422).json({
          message: `Tables count must be a whole number between 0 and ${MAX_ALLOWED_TABLES}.`,
        });
        return;
      }

      const blockingTable = db.tableOrders.find(
        (t) =>
          t.tenantId === tenantId &&
          t.tableNumber > requestedTableCount &&
          t.items.length > 0
      );
      if (blockingTable) {
        res.status(409).json({
          message: `Cannot reduce tables to ${requestedTableCount} while Table ${blockingTable.tableNumber} has an active order. Clear or bill Table ${blockingTable.tableNumber} first.`,
        });
        return;
      }

      settings.restaurantName = restaurantName;
      settings.logoUrl = logoUrl;
      settings.address = address;
      settings.mobile = mobile;
      settings.email = email;
      settings.gstin = gstin;
      settings.gstEnabled = gstEnabled;
      settings.gstInclusive = gstInclusive;
      settings.taxRateId = taxRateId;
      settings.invoicePrefix = invoicePrefix;
      settings.nextInvoiceNumber = nextInvoiceNumber;
      settings.invoicePadding = invoicePadding;
      settings.invoiceFooterMessage = invoiceFooterMessage;
      settings.tableCount = requestedTableCount;
      settings.updatedAt = new Date().toISOString();

      if (applyGstInclusiveToAllItems) {
        for (const item of db.menuItems) {
          if (item.tenantId === tenantId) {
            item.gstInclusive = gstInclusive;
            item.updatedAt = settings.updatedAt;
          }
        }
      }

      syncDiningLayoutWithCount(db, tenantId, requestedTableCount);

      const restaurant = db.restaurants.find((r) => r.id === tenantId);
      if (restaurant) {
        restaurant.name = restaurantName;
        restaurant.address = address;
        restaurant.mobile = mobile;
        restaurant.email = email;
        restaurant.updatedAt = settings.updatedAt;
      }

      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'settings.updated',
        'restaurant_settings',
        settings.id,
        `Updated restaurant profile, ${requestedTableCount} tables, & GST (${gstInclusive ? 'Inclusive' : 'Exclusive'})/invoice configuration`
      );
      res.json({ data: settings });
    }
  );

  app.patch(
    '/api/settings/table-count',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const settings = db.settings.find((s) => s.tenantId === tenantId);
      if (!settings) {
        res.status(404).json({ message: 'Settings not found.' });
        return;
      }

      const tableCount = Number(req.body?.tableCount);
      if (!Number.isInteger(tableCount) || tableCount < 0 || tableCount > MAX_ALLOWED_TABLES) {
        res.status(422).json({
          message: `Tables count must be between 0 and ${MAX_ALLOWED_TABLES}.`,
        });
        return;
      }

      const blockingTable = db.tableOrders.find(
        (t) => t.tenantId === tenantId && t.tableNumber > tableCount && t.items.length > 0
      );
      if (blockingTable) {
        res.status(409).json({
          message: `Table ${blockingTable.tableNumber} has an active order. Clear or bill Table ${blockingTable.tableNumber} before removing it.`,
        });
        return;
      }

      settings.tableCount = tableCount;
      settings.updatedAt = new Date().toISOString();
      syncDiningLayoutWithCount(db, tenantId, tableCount);

      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'settings.table_count_updated',
        'restaurant_settings',
        settings.id,
        `Updated dining tables count to ${tableCount}`
      );
      res.json({
        data: {
          tableCount,
          tables: buildTablesForTenant(db, tenantId),
        },
      });
    }
  );

  app.post(
    '/api/tax-rates',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const ratePercent = Number(req.body?.ratePercent);

      if (name.length < 2) {
        res.status(422).json({ message: 'Tax rate name is required.' });
        return;
      }
      if (!Number.isFinite(ratePercent) || ratePercent < 0 || ratePercent > 40) {
        res.status(422).json({ message: 'GST percentage must be between 0% and 40%.' });
        return;
      }

      const rateBps = Math.round(ratePercent * 100);
      const cgstBps = Math.floor(rateBps / 2);
      const sgstBps = rateBps - cgstBps;

      const taxRate: TaxRate = {
        id: `tax_${crypto.randomUUID()}`,
        tenantId,
        name,
        rateBps,
        cgstBps,
        sgstBps,
        isDefault: false,
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      db.taxRates.push(taxRate);
      saveDatabase(db);
      recordAudit(req.authUser!, 'tax_rate.created', 'tax_rate', taxRate.id, `Added GST rate "${name}" (${ratePercent}%)`);
      res.status(201).json({ data: taxRate });
    }
  );

  app.get(
    '/api/audit-logs',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const logs = db.auditLogs.filter((l) => l.tenantId === tenantId).slice(0, 50);
      res.json({ data: logs });
    }
  );

  // =========================================================================
  // Kitchen Management: Kitchen Stations & KOT / Kitchen Display System (KDS)
  // =========================================================================
  app.get('/api/kitchen/stations', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    const stations = db.kitchenStations.filter((st) => st.tenantId === tenantId);
    res.json({ data: stations });
  });

  app.post(
    '/api/kitchen/stations',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';

      if (name.length < 2 || name.length > 60) {
        res.status(422).json({ message: 'Station name must be between 2 and 60 characters.' });
        return;
      }
      if (
        db.kitchenStations.some(
          (st) => st.tenantId === tenantId && st.name.toLowerCase() === name.toLowerCase()
        )
      ) {
        res.status(409).json({ message: 'A kitchen station with this name already exists.' });
        return;
      }

      const station: KitchenStation = {
        id: `st_${crypto.randomUUID()}`,
        tenantId,
        name,
        description,
        isDefault: db.kitchenStations.filter((st) => st.tenantId === tenantId).length === 0,
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      db.kitchenStations.push(station);
      saveDatabase(db);
      recordAudit(req.authUser!, 'kitchen_station.created', 'kitchen_station', station.id, `Created station "${name}"`);
      res.status(201).json({ data: station });
    }
  );

  app.patch(
    '/api/kitchen/stations/:id',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const station = db.kitchenStations.find(
        (st) => st.id === req.params.id && st.tenantId === tenantId
      );
      if (!station) {
        res.status(404).json({ message: 'Kitchen station not found.' });
        return;
      }
      if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
        station.name = req.body.name.trim().slice(0, 60);
      }
      if (typeof req.body?.description === 'string') {
        station.description = req.body.description.trim().slice(0, 140);
      }
      if (typeof req.body?.isActive === 'boolean') {
        station.isActive = req.body.isActive;
      }
      saveDatabase(db);
      res.json({ data: station });
    }
  );

  app.get('/api/kitchen/kots', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    const stations = db.kitchenStations.filter((st) => st.tenantId === tenantId);
    const kots = db.kotOrders
      .filter((k) => k.tenantId === tenantId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ data: { stations, kots } });
  });

  app.post(
    '/api/kitchen/kots',
    requireAuth,
    requireTenantUser,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const body = req.body as Partial<CreateKotPayload>;

      if (!Array.isArray(body.items) || body.items.length === 0) {
        res.status(422).json({ message: 'Add at least one item to generate a KOT.' });
        return;
      }

      const orderType: OrderType =
        body.orderType === 'delivery'
          ? 'delivery'
          : body.orderType === 'takeaway'
            ? 'takeaway'
            : 'dine_in';

      const maxTables = getTenantTableCount(db, tenantId);
      let tableNumber: number | null = null;
      let tableLabel: string | null = null;
      if (orderType === 'dine_in' && body.tableNumber !== undefined && body.tableNumber !== null) {
        const parsed = parseTableNumberParam(String(body.tableNumber), db, tenantId);
        if (parsed) {
          const meta = db.diningTables.find(
            (t) => t.tenantId === tenantId && t.tableNumber === parsed
          );
          tableNumber = parsed;
          tableLabel = meta?.code ?? `Table ${parsed}`;
        }
      }

      const tenantStations = db.kitchenStations.filter((st) => st.tenantId === tenantId && st.isActive);
      const fallbackStation =
        tenantStations.find((st) => st.isDefault) ??
        tenantStations[0] ?? {
          id: `st_${tenantId}_main`,
          name: 'Main Kitchen',
        };

      const kotItems: KotItem[] = [];
      for (const line of body.items) {
        if (!line || typeof line.menuItemId !== 'string') continue;
        const qty = Math.trunc(Number(line.quantity));
        if (!Number.isFinite(qty) || qty < 1) continue;
        const menuItem = db.menuItems.find((m) => m.id === line.menuItemId && m.tenantId === tenantId);
        if (!menuItem) {
          res.status(422).json({ message: 'One or more menu items were not found.' });
          return;
        }
        const assignedStation =
          tenantStations.find((st) => st.id === menuItem.kitchenStationId) ?? fallbackStation;
        kotItems.push({
          id: `koti_${crypto.randomUUID()}`,
          menuItemId: menuItem.id,
          itemName: menuItem.name,
          foodType: menuItem.foodType,
          quantity: qty,
          stationId: assignedStation.id,
          stationName: assignedStation.name,
          notes: typeof line.notes === 'string' && line.notes.trim() ? line.notes.trim().slice(0, 100) : undefined,
        });
      }

      if (kotItems.length === 0) {
        res.status(422).json({ message: 'No valid KOT items provided.' });
        return;
      }

      const existingCount = db.kotOrders.filter((k) => k.tenantId === tenantId).length;
      const kotNumber = `KOT-${101 + existingCount}`;
      const now = new Date().toISOString();

      const kot: KotOrder = {
        id: `kot_${crypto.randomUUID()}`,
        tenantId,
        kotNumber,
        orderType,
        tableNumber,
        tableLabel,
        customerName:
          typeof body.customerName === 'string' && body.customerName.trim()
            ? body.customerName.trim().slice(0, 80)
            : null,
        invoiceId: null,
        invoiceNumber: null,
        status: 'pending',
        notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 200) : '',
        items: kotItems,
        createdByName: req.authUser!.name,
        createdAt: now,
        updatedAt: now,
      };

      db.kotOrders.unshift(kot);
      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'kot.created',
        'kot_order',
        kot.id,
        `Generated ${kotNumber} (${orderType.toUpperCase()}${tableLabel ? ` · ${tableLabel}` : ''}, ${kotItems.length} item line(s))`
      );
      res.status(201).json({ data: kot });
    }
  );

  app.patch(
    '/api/kitchen/kots/:id/status',
    requireAuth,
    requireTenantUser,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const kot = db.kotOrders.find((k) => k.id === req.params.id && k.tenantId === tenantId);
      if (!kot) {
        res.status(404).json({ message: 'KOT order not found.' });
        return;
      }
      const nextStatus = req.body?.status as KotStatus;
      if (
        nextStatus !== 'pending' &&
        nextStatus !== 'preparing' &&
        nextStatus !== 'ready' &&
        nextStatus !== 'served'
      ) {
        res.status(422).json({ message: 'Invalid KOT status.' });
        return;
      }
      kot.status = nextStatus;
      kot.updatedAt = new Date().toISOString();
      saveDatabase(db);

      // Bidirectional sync with linked Zomato Order if this KOT came from Zomato
      const linkedZomato = db.zomatoOrders.find(
        (z) => z.tenantId === tenantId && z.kotId === kot.id
      );
      if (linkedZomato) {
        const mappedZomStatus: ZomatoOrderStatus | null =
          nextStatus === 'preparing'
            ? 'preparing'
            : nextStatus === 'ready'
              ? 'ready_for_pickup'
              : nextStatus === 'served'
                ? 'picked_up'
                : null;
        if (mappedZomStatus && linkedZomato.status !== mappedZomStatus) {
          transitionZomatoOrderStatus(db, tenantId, linkedZomato, mappedZomStatus, {
            actorUserId: req.authUser!.id,
            actorName: req.authUser!.name,
          });
        }
      }

      recordAudit(
        req.authUser!,
        'kot.status_updated',
        'kot_order',
        kot.id,
        `Updated ${kot.kotNumber} status to ${nextStatus.toUpperCase()}`
      );
      res.json({ data: kot });
    }
  );

  // =========================================================================
  // Inventory, Recipes, Suppliers, Purchases & Stock Movement Ledger
  // =========================================================================
  app.get('/api/inventory/overview', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    res.json({
      data: {
        materials: db.rawMaterials
          .filter((m) => m.tenantId === tenantId)
          .sort((a, b) => a.name.localeCompare(b.name)),
        recipes: db.recipes.filter((r) => r.tenantId === tenantId),
        suppliers: db.suppliers
          .filter((s) => s.tenantId === tenantId)
          .sort((a, b) => a.name.localeCompare(b.name)),
        purchases: db.purchases
          .filter((p) => p.tenantId === tenantId)
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
        movements: db.stockMovements
          .filter((m) => m.tenantId === tenantId)
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          .slice(0, 120),
      },
    });
  });

  app.post(
    '/api/inventory/materials',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const sku = typeof req.body?.sku === 'string' ? req.body.sku.trim().toUpperCase() : '';
      const category = typeof req.body?.category === 'string' ? req.body.category.trim() : 'General';
      const rawUnit = req.body?.unit;
      const unit: InventoryUnit =
        rawUnit === 'g' || rawUnit === 'L' || rawUnit === 'mL' || rawUnit === 'pcs'
          ? rawUnit
          : 'kg';
      const currentStock = Math.max(0, Number(req.body?.currentStock) || 0);
      const reorderLevel = Math.max(0, Number(req.body?.reorderLevel) || 0);
      const avgUnitCostPaise = Math.max(0, Math.trunc(Number(req.body?.avgUnitCostPaise) || 0));

      if (name.length < 2 || name.length > 100) {
        res.status(422).json({ message: 'Raw material name must be between 2 and 100 characters.' });
        return;
      }

      const now = new Date().toISOString();
      const material: RawMaterial = {
        id: `rm_${crypto.randomUUID()}`,
        tenantId,
        name,
        sku: sku || `RM-${Date.now().toString().slice(-5)}`,
        category: category || 'General',
        unit,
        currentStock: Number(currentStock.toFixed(3)),
        reorderLevel: Number(reorderLevel.toFixed(3)),
        avgUnitCostPaise,
        createdAt: now,
        updatedAt: now,
      };
      db.rawMaterials.push(material);
      if (material.currentStock > 0) {
        db.stockMovements.unshift({
          id: `sm_${crypto.randomUUID()}`,
          tenantId,
          rawMaterialId: material.id,
          materialNameSnapshot: material.name,
          unitSnapshot: material.unit,
          movementType: 'adjustment',
          quantityDelta: material.currentStock,
          balanceAfter: material.currentStock,
          unitCostPaise: material.avgUnitCostPaise,
          totalCostPaise: Math.round(material.currentStock * material.avgUnitCostPaise),
          referenceType: 'manual',
          referenceId: material.id,
          referenceLabel: 'OPENING',
          notes: 'Opening stock added',
          createdByName: req.authUser!.name,
          createdAt: now,
        });
      }
      saveDatabase(db);
      res.status(201).json({ data: material });
    }
  );

  app.put(
    '/api/inventory/materials/:id',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const material = db.rawMaterials.find(
        (m) => m.id === req.params.id && m.tenantId === tenantId
      );
      if (!material) {
        res.status(404).json({ message: 'Raw material not found.' });
        return;
      }

      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : material.name;
      if (name.length < 2) {
        res.status(422).json({ message: 'Material name is required.' });
        return;
      }
      material.name = name;
      if (typeof req.body?.sku === 'string' && req.body.sku.trim()) {
        material.sku = req.body.sku.trim().toUpperCase();
      }
      if (typeof req.body?.category === 'string' && req.body.category.trim()) {
        material.category = req.body.category.trim();
      }
      const rawUnit = req.body?.unit;
      if (rawUnit === 'kg' || rawUnit === 'g' || rawUnit === 'L' || rawUnit === 'mL' || rawUnit === 'pcs') {
        material.unit = rawUnit;
      }
      if (req.body?.reorderLevel !== undefined) {
        material.reorderLevel = Math.max(0, Number(Number(req.body.reorderLevel).toFixed(3)) || 0);
      }
      if (req.body?.avgUnitCostPaise !== undefined) {
        material.avgUnitCostPaise = Math.max(0, Math.trunc(Number(req.body.avgUnitCostPaise) || 0));
      }
      material.updatedAt = new Date().toISOString();
      saveDatabase(db);
      res.json({ data: material });
    }
  );

  app.post(
    '/api/inventory/materials/:id/adjust',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const material = db.rawMaterials.find(
        (m) => m.id === req.params.id && m.tenantId === tenantId
      );
      if (!material) {
        res.status(404).json({ message: 'Raw material not found.' });
        return;
      }

      const delta = Number(req.body?.quantityDelta);
      if (!Number.isFinite(delta) || delta === 0) {
        res.status(422).json({ message: 'Enter a non-zero quantity adjustment.' });
        return;
      }
      const movementType: StockMovementType =
        req.body?.movementType === 'wastage' ? 'wastage' : 'adjustment';
      const notes =
        typeof req.body?.notes === 'string' && req.body.notes.trim()
          ? req.body.notes.trim().slice(0, 160)
          : movementType === 'wastage'
            ? 'Kitchen wastage / spoilage recorded'
            : 'Manual stock count adjustment';

      const nextBalance = Number(Math.max(0, material.currentStock + delta).toFixed(3));
      const actualDelta = Number((nextBalance - material.currentStock).toFixed(3));
      const now = new Date().toISOString();

      material.currentStock = nextBalance;
      material.updatedAt = now;

      const movement: StockMovement = {
        id: `sm_${crypto.randomUUID()}`,
        tenantId,
        rawMaterialId: material.id,
        materialNameSnapshot: material.name,
        unitSnapshot: material.unit,
        movementType,
        quantityDelta: actualDelta,
        balanceAfter: nextBalance,
        unitCostPaise: material.avgUnitCostPaise,
        totalCostPaise: Math.round(Math.abs(actualDelta) * material.avgUnitCostPaise),
        referenceType: 'manual',
        referenceId: material.id,
        referenceLabel: movementType === 'wastage' ? 'WASTAGE' : 'ADJUST',
        notes,
        createdByName: req.authUser!.name,
        createdAt: now,
      };
      db.stockMovements.unshift(movement);
      saveDatabase(db);
      syncInventoryDepletionToOnlineChannels(db, tenantId);
      res.json({ data: { material, movement } });
    }
  );

  app.put(
    '/api/inventory/recipes/:menuItemId',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const menuItem = db.menuItems.find(
        (m) => m.id === req.params.menuItemId && m.tenantId === tenantId
      );
      if (!menuItem) {
        res.status(404).json({ message: 'Menu item not found.' });
        return;
      }

      const rawList = Array.isArray(req.body?.ingredients) ? req.body.ingredients : [];
      const cleaned: RecipeIngredient[] = [];
      const seenMaterial = new Set<string>();

      for (const entry of rawList) {
        const rawMaterialId = typeof entry?.rawMaterialId === 'string' ? entry.rawMaterialId : '';
        const qty = Number(entry?.quantityPerUnit);
        if (!rawMaterialId || !Number.isFinite(qty) || qty <= 0 || seenMaterial.has(rawMaterialId)) {
          continue;
        }
        if (!db.rawMaterials.some((m) => m.id === rawMaterialId && m.tenantId === tenantId)) {
          res.status(422).json({ message: 'One or more recipe raw materials are invalid.' });
          return;
        }
        seenMaterial.add(rawMaterialId);
        cleaned.push({ rawMaterialId, quantityPerUnit: Number(qty.toFixed(4)) });
      }

      const now = new Date().toISOString();
      let recipe = db.recipes.find(
        (r) => r.tenantId === tenantId && r.menuItemId === menuItem.id
      );

      if (cleaned.length === 0) {
        db.recipes = db.recipes.filter(
          (r) => !(r.tenantId === tenantId && r.menuItemId === menuItem.id)
        );
        saveDatabase(db);
        res.json({ data: null });
        return;
      }

      if (recipe) {
        recipe.ingredients = cleaned;
        recipe.updatedAt = now;
      } else {
        recipe = {
          id: `rec_${crypto.randomUUID()}`,
          tenantId,
          menuItemId: menuItem.id,
          ingredients: cleaned,
          updatedAt: now,
        };
        db.recipes.push(recipe);
      }

      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'recipe.updated',
        'recipe',
        recipe.id,
        `Updated recipe for "${menuItem.name}" (${cleaned.length} ingredient(s))`
      );
      res.json({ data: recipe });
    }
  );

  app.post(
    '/api/inventory/suppliers',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const contactName = typeof req.body?.contactName === 'string' ? req.body.contactName.trim() : '';
      const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
      const gstin = typeof req.body?.gstin === 'string' ? req.body.gstin.trim().toUpperCase() : '';
      const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';

      if (name.length < 2 || name.length > 100) {
        res.status(422).json({ message: 'Supplier name must be at least 2 characters.' });
        return;
      }

      const supplier: Supplier = {
        id: `sup_${crypto.randomUUID()}`,
        tenantId,
        name,
        contactName,
        phone,
        gstin,
        address,
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      db.suppliers.push(supplier);
      saveDatabase(db);
      res.status(201).json({ data: supplier });
    }
  );

  app.post(
    '/api/inventory/purchases',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const supplierId = typeof req.body?.supplierId === 'string' ? req.body.supplierId : '';
      const supplier = db.suppliers.find((s) => s.id === supplierId && s.tenantId === tenantId);
      if (!supplier) {
        res.status(422).json({ message: 'Please select a valid supplier.' });
        return;
      }

      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0) {
        res.status(422).json({ message: 'Add at least one raw material line to record a purchase.' });
        return;
      }

      const purchaseDate =
        typeof req.body?.purchaseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.purchaseDate)
          ? req.body.purchaseDate
          : new Date().toLocaleDateString('en-CA');
      const supplierInvoiceRef =
        typeof req.body?.supplierInvoiceRef === 'string'
          ? req.body.supplierInvoiceRef.trim().slice(0, 60)
          : '';
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 180) : '';

      const purchaseItems: PurchaseItem[] = [];
      let totalAmountPaise = 0;

      for (const entry of rawItems) {
        const rawMaterialId = typeof entry?.rawMaterialId === 'string' ? entry.rawMaterialId : '';
        const quantity = Number(entry?.quantity);
        const unitCostPaise = Math.max(0, Math.trunc(Number(entry?.unitCostPaise) || 0));
        const mat = db.rawMaterials.find((m) => m.id === rawMaterialId && m.tenantId === tenantId);
        if (!mat || !Number.isFinite(quantity) || quantity <= 0) {
          res.status(422).json({ message: 'Each purchase line requires a valid material and quantity > 0.' });
          return;
        }
        const lineTotalPaise = Math.round(quantity * unitCostPaise);
        totalAmountPaise += lineTotalPaise;
        purchaseItems.push({
          rawMaterialId: mat.id,
          materialNameSnapshot: mat.name,
          unitSnapshot: mat.unit,
          quantity: Number(quantity.toFixed(3)),
          unitCostPaise,
          lineTotalPaise,
        });
      }

      const now = new Date().toISOString();
      const existingCount = db.purchases.filter((p) => p.tenantId === tenantId).length;
      const purchaseNumber = `PO-${new Date().getFullYear()}-${String(existingCount + 1).padStart(3, '0')}`;
      const purchaseId = `pur_${crypto.randomUUID()}`;

      for (const pLine of purchaseItems) {
        const mat = db.rawMaterials.find(
          (m) => m.id === pLine.rawMaterialId && m.tenantId === tenantId
        );
        if (!mat) continue;
        const prevValue = mat.currentStock * mat.avgUnitCostPaise;
        const nextStock = Number((mat.currentStock + pLine.quantity).toFixed(3));
        const weightedAvg =
          nextStock > 0
            ? Math.round((prevValue + pLine.lineTotalPaise) / nextStock)
            : pLine.unitCostPaise;

        mat.currentStock = nextStock;
        mat.avgUnitCostPaise = weightedAvg;
        mat.updatedAt = now;

        db.stockMovements.unshift({
          id: `sm_${crypto.randomUUID()}`,
          tenantId,
          rawMaterialId: mat.id,
          materialNameSnapshot: mat.name,
          unitSnapshot: mat.unit,
          movementType: 'purchase',
          quantityDelta: pLine.quantity,
          balanceAfter: nextStock,
          unitCostPaise: pLine.unitCostPaise,
          totalCostPaise: pLine.lineTotalPaise,
          referenceType: 'purchase',
          referenceId: purchaseId,
          referenceLabel: purchaseNumber,
          notes: `Purchase from ${supplier.name}${supplierInvoiceRef ? ` (${supplierInvoiceRef})` : ''}`,
          createdByName: req.authUser!.name,
          createdAt: now,
        });
      }

      const purchase: PurchaseRecord = {
        id: purchaseId,
        tenantId,
        purchaseNumber,
        supplierId: supplier.id,
        supplierNameSnapshot: supplier.name,
        supplierInvoiceRef,
        purchaseDate,
        totalAmountPaise,
        notes,
        items: purchaseItems,
        createdByName: req.authUser!.name,
        createdAt: now,
      };
      db.purchases.unshift(purchase);
      saveDatabase(db);
      syncInventoryDepletionToOnlineChannels(db, tenantId);
      recordAudit(
        req.authUser!,
        'purchase.recorded',
        'purchase',
        purchase.id,
        `Recorded ${purchaseNumber} from ${supplier.name} (₹${(totalAmountPaise / 100).toFixed(2)})`
      );
      res.status(201).json({ data: purchase });
    }
  );

  // =========================================================================
  // Reports & GST (Daily Sales, GST Reports, P&L, Item-wise, Cash & Payments)
  // =========================================================================
  app.get('/api/reports/gst-pl', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tenantId = req.authUser!.tenantId;
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate.trim() : '';
    const rawTz = typeof req.query.tzOffsetMinutes === 'string' ? Number(req.query.tzOffsetMinutes) : NaN;
    const tzOffsetMinutes =
      Number.isInteger(rawTz) && rawTz >= -840 && rawTz <= 840 ? rawTz : null;

    const invoices = db.invoices
      .filter((inv) => {
        if (inv.tenantId !== tenantId) return false;
        const invLocalDate = getLocalDateKey(inv.createdAt, tzOffsetMinutes);
        if (fromDate && invLocalDate < fromDate) return false;
        if (toDate && invLocalDate > toDate) return false;
        return true;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const { summary, dailyBreakdown } = buildInvoiceListReport(invoices, tzOffsetMinutes);

    // Compute per-unit recipe cost map for dynamic fallback when older invoices lack cogsPaise
    const materialById = new Map(
      db.rawMaterials.filter((m) => m.tenantId === tenantId).map((m) => [m.id, m])
    );
    const recipeUnitCostByMenuId = new Map<string, number>();
    for (const rec of db.recipes.filter((r) => r.tenantId === tenantId)) {
      let unitCost = 0;
      for (const ing of rec.ingredients) {
        const mat = materialById.get(ing.rawMaterialId);
        if (mat) {
          unitCost += Math.round(ing.quantityPerUnit * mat.avgUnitCostPaise);
        }
      }
      recipeUnitCostByMenuId.set(rec.menuItemId, unitCost);
    }

    const menuItemsById = new Map(
      db.menuItems.filter((m) => m.tenantId === tenantId).map((m) => [m.id, m])
    );
    const categoriesById = new Map(
      db.categories.filter((c) => c.tenantId === tenantId).map((c) => [c.id, c.name])
    );

    // 1) GST Rate Slabs
    const slabMap = new Map<number, GstRateSlabReportRow>();
    // 2) Order Type Breakdown
    const orderTypeMap = new Map<OrderType, OrderTypeReportRow>([
      [
        'dine_in',
        {
          orderType: 'dine_in',
          label: 'Dine-In',
          ordersCount: 0,
          itemsQty: 0,
          taxablePaise: 0,
          gstPaise: 0,
          grandTotalPaise: 0,
        },
      ],
      [
        'takeaway',
        {
          orderType: 'takeaway',
          label: 'Takeaway / Counter',
          ordersCount: 0,
          itemsQty: 0,
          taxablePaise: 0,
          gstPaise: 0,
          grandTotalPaise: 0,
        },
      ],
      [
        'delivery',
        {
          orderType: 'delivery',
          label: 'Delivery',
          ordersCount: 0,
          itemsQty: 0,
          taxablePaise: 0,
          gstPaise: 0,
          grandTotalPaise: 0,
        },
      ],
    ]);

    // 3) Item-wise sales & COGS
    const itemSalesMap = new Map<string, ItemWiseSalesReportRow>();
    let totalRecipeCogsPaise = 0;

    for (const inv of invoices) {
      const slabKey = inv.gstRateBps;
      let slab = slabMap.get(slabKey);
      if (!slab) {
        slab = {
          gstRateBps: slabKey,
          invoiceCount: 0,
          taxableAmountPaise: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          totalTaxPaise: 0,
          grandTotalPaise: 0,
        };
        slabMap.set(slabKey, slab);
      }
      slab.invoiceCount += 1;
      slab.taxableAmountPaise += inv.taxableAmountPaise;
      slab.cgstPaise += inv.cgstPaise;
      slab.sgstPaise += inv.sgstPaise;
      slab.totalTaxPaise += inv.totalTaxPaise;
      slab.grandTotalPaise += inv.grandTotalPaise;

      const ot = resolveInvoiceOrderType(inv);
      const otRow = orderTypeMap.get(ot)!;
      const invQty = inv.items.reduce((s, l) => s + l.quantity, 0);
      otRow.ordersCount += 1;
      otRow.itemsQty += invQty;
      otRow.taxablePaise += inv.taxableAmountPaise;
      otRow.gstPaise += inv.totalTaxPaise;
      otRow.grandTotalPaise += inv.grandTotalPaise;

      let computedInvoiceCogs = 0;
      for (const line of inv.items) {
        const unitRecipeCost = line.menuItemId
          ? recipeUnitCostByMenuId.get(line.menuItemId) ?? 0
          : 0;
        const lineCogs = unitRecipeCost * line.quantity;
        computedInvoiceCogs += lineCogs;

        const key = line.menuItemId || `name:${line.itemNameSnapshot.toLowerCase()}`;
        const menuObj = line.menuItemId ? menuItemsById.get(line.menuItemId) : undefined;
        const categoryName = menuObj ? categoriesById.get(menuObj.categoryId) ?? 'Uncategorized' : 'Menu';

        const existingItem = itemSalesMap.get(key);
        if (existingItem) {
          existingItem.quantitySold += line.quantity;
          existingItem.grossRevenuePaise += line.lineTotalPaise;
          existingItem.estimatedCogsPaise += lineCogs;
        } else {
          itemSalesMap.set(key, {
            menuItemId: line.menuItemId,
            itemName: line.itemNameSnapshot,
            categoryName,
            foodType: line.foodTypeSnapshot,
            quantitySold: line.quantity,
            grossRevenuePaise: line.lineTotalPaise,
            estimatedCogsPaise: lineCogs,
            grossProfitPaise: 0,
            marginPercent: 0,
          });
        }
      }

      totalRecipeCogsPaise += typeof inv.cogsPaise === 'number' && inv.cogsPaise > 0
        ? inv.cogsPaise
        : computedInvoiceCogs;
    }

    const itemWiseSales = Array.from(itemSalesMap.values())
      .map((row) => {
        const grossProfitPaise = row.grossRevenuePaise - row.estimatedCogsPaise;
        const marginPercent =
          row.grossRevenuePaise > 0
            ? Number(((grossProfitPaise / row.grossRevenuePaise) * 100).toFixed(1))
            : 0;
        return { ...row, grossProfitPaise, marginPercent };
      })
      .sort((a, b) => b.grossRevenuePaise - a.grossRevenuePaise || b.quantitySold - a.quantitySold);

    // Period purchases & wastage
    const periodPurchases = db.purchases.filter((p) => {
      if (p.tenantId !== tenantId) return false;
      if (fromDate && p.purchaseDate < fromDate) return false;
      if (toDate && p.purchaseDate > toDate) return false;
      return true;
    });
    const purchaseSpendPaise = periodPurchases.reduce((s, p) => s + p.totalAmountPaise, 0);

    const wastageCostPaise = db.stockMovements
      .filter((m) => {
        if (m.tenantId !== tenantId || m.movementType !== 'wastage') return false;
        const d = getLocalDateKey(m.createdAt, tzOffsetMinutes);
        if (fromDate && d < fromDate) return false;
        if (toDate && d > toDate) return false;
        return true;
      })
      .reduce((s, m) => s + m.totalCostPaise, 0);

    const netTaxableRevenuePaise = summary.totalTaxablePaise;
    const grossProfitPaise = netTaxableRevenuePaise - totalRecipeCogsPaise;
    const grossMarginPercent =
      netTaxableRevenuePaise > 0
        ? Number(((grossProfitPaise / netTaxableRevenuePaise) * 100).toFixed(1))
        : 0;
    const netOperatingProfitPaise = grossProfitPaise - wastageCostPaise;
    const netOperatingMarginPercent =
      netTaxableRevenuePaise > 0
        ? Number(((netOperatingProfitPaise / netTaxableRevenuePaise) * 100).toFixed(1))
        : 0;

    const profitLoss: ProfitLossSummary = {
      grossSalesPaise: summary.totalSubtotalPaise,
      discountsPaise: summary.totalDiscountPaise,
      additionalChargesPaise: summary.totalAdditionalChargesPaise,
      netTaxableRevenuePaise,
      gstCollectedPaise: summary.totalGstPaise,
      recipeCogsPaise: totalRecipeCogsPaise,
      wastageCostPaise,
      purchaseSpendPaise,
      grossProfitPaise,
      grossMarginPercent,
      netOperatingProfitPaise,
      netOperatingMarginPercent,
    };

    const payload: ReportsAndGstPayload = {
      summary,
      dailyBreakdown,
      gstSlabs: Array.from(slabMap.values()).sort((a, b) => a.gstRateBps - b.gstRateBps),
      profitLoss,
      itemWiseSales,
      orderTypeBreakdown: Array.from(orderTypeMap.values()),
      invoices,
    };

    res.json({ data: payload });
  });

  // =========================================================================
  // Zomato Partner Integration, Live Order SSE Stream & Menu Sync
  // =========================================================================
  app.get('/api/zomato/stream', requireAuth, requireTenantUser, (req: AuthedRequest, res) => {
    const tenantId = req.authUser!.tenantId;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ tenantId, ts: Date.now() })}\n\n`);

    registerZomatoSseClient(tenantId, res);
    const keepAlive = setInterval(() => {
      try {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      } catch {
        clearInterval(keepAlive);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unregisterZomatoSseClient(tenantId, res);
    });
  });

  const handleOnlineOverview = (req: AuthedRequest, res: Response) => {
    const db = loadDatabase();
    syncExpiredMenuDisables(db);
    syncStoreSchedules(db);
    const tenantId = req.authUser!.tenantId;
    const cfg = getOrCreateZomatoConfig(db, tenantId);
    const channels = getOrCreateOnlineChannels(db, tenantId).map(sanitizeOnlineChannelConfig);
    const orders = db.zomatoOrders
      .filter((o) => o.tenantId === tenantId)
      .sort((a, b) => new Date(b.placedAt).getTime() - new Date(a.placedAt).getTime());
    const mappings = db.zomatoMenuMappings
      .filter((m) => m.tenantId === tenantId)
      .sort((a, b) => a.zomatoItemName.localeCompare(b.zomatoItemName));
    const syncLogs = db.zomatoSyncLogs
      .filter((l) => l.tenantId === tenantId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 60);
    const reconciliation = computeChannelReconciliation(db, tenantId);

    res.json({
      data: {
        config: sanitizeZomatoConfig(cfg),
        channels,
        orders,
        mappings,
        syncLogs,
        reconciliation,
        webhookEndpointPath: `/api/webhooks/zomato/${tenantId}`,
        webhookPaths: {
          zomato: `/api/webhooks/online-order/zomato/${tenantId}`,
          swiggy: `/api/webhooks/online-order/swiggy/${tenantId}`,
          ondc: `/api/webhooks/online-order/ondc/${tenantId}`,
          direct: `/api/webhooks/online-order/direct/${tenantId}`,
        },
      },
    });
  };

  app.get('/api/zomato/overview', requireAuth, requireTenantUser, handleOnlineOverview);
  app.get('/api/online-orders/overview', requireAuth, requireTenantUser, handleOnlineOverview);

  app.put(
    '/api/zomato/config',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const cfg = getOrCreateZomatoConfig(db, tenantId);
      const body = req.body ?? {};

      const apiCallbackUrl =
        typeof body.apiCallbackUrl === 'string' ? body.apiCallbackUrl.trim().slice(0, 300) : cfg.apiCallbackUrl;
      if (apiCallbackUrl && !isSafeOutboundWebhookUrl(apiCallbackUrl)) {
        res.status(422).json({
          message: 'Callback URL must be a valid public HTTPS/HTTP endpoint.',
        });
        return;
      }

      if (typeof body.isEnabled === 'boolean') cfg.isEnabled = body.isEnabled;
      if (typeof body.outletOnline === 'boolean') cfg.outletOnline = body.outletOnline;
      if (typeof body.zomatoRestaurantId === 'string' && body.zomatoRestaurantId.trim()) {
        cfg.zomatoRestaurantId = body.zomatoRestaurantId.trim().slice(0, 60);
      }
      if (typeof body.zomatoOutletName === 'string' && body.zomatoOutletName.trim()) {
        cfg.zomatoOutletName = body.zomatoOutletName.trim().slice(0, 100);
      }
      cfg.apiCallbackUrl = apiCallbackUrl;
      if (typeof body.autoAcceptOrders === 'boolean') cfg.autoAcceptOrders = body.autoAcceptOrders;
      if (typeof body.defaultPrepTimeMinutes === 'number' && Number.isFinite(body.defaultPrepTimeMinutes)) {
        cfg.defaultPrepTimeMinutes = Math.max(5, Math.min(90, Math.trunc(body.defaultPrepTimeMinutes)));
      }
      if (typeof body.autoCreateKot === 'boolean') cfg.autoCreateKot = body.autoCreateKot;
      if (typeof body.autoCreateInvoice === 'boolean') cfg.autoCreateInvoice = body.autoCreateInvoice;
      cfg.updatedAt = new Date().toISOString();
      cfg.lastSyncAt = cfg.updatedAt;

      appendZomatoSyncLog(
        db,
        tenantId,
        'outbound_sync',
        'outlet.config_updated',
        'success',
        `Updated Zomato outlet settings (${cfg.outletOnline ? 'Online' : 'Offline'}, ID: ${cfg.zomatoRestaurantId})`,
        {
          isEnabled: cfg.isEnabled,
          outletOnline: cfg.outletOnline,
          autoAcceptOrders: cfg.autoAcceptOrders,
        }
      );
      dispatchOutboundZomatoCallback(cfg, 'outlet.status_updated', {
        outletOnline: cfg.outletOnline,
      });

      saveDatabase(db);
      const sanitized = sanitizeZomatoConfig(cfg);
      const zChannel = getOrCreateOnlineChannel(db, tenantId, 'zomato');
      zChannel.isEnabled = cfg.isEnabled;
      zChannel.outletOnline = cfg.outletOnline;
      zChannel.externalStoreId = cfg.zomatoRestaurantId;
      zChannel.outletName = cfg.zomatoOutletName;
      zChannel.apiCallbackUrl = cfg.apiCallbackUrl;
      zChannel.autoAcceptOrders = cfg.autoAcceptOrders;
      zChannel.defaultPrepTimeMinutes = cfg.defaultPrepTimeMinutes;
      zChannel.autoCreateKot = cfg.autoCreateKot;
      zChannel.autoCreateInvoice = cfg.autoCreateInvoice;
      zChannel.updatedAt = cfg.updatedAt;
      saveDatabase(db);

      broadcastZomatoEvent(tenantId, 'zomato:config_updated', sanitized);
      recordAudit(
        req.authUser!,
        'zomato.config_updated',
        'zomato_config',
        cfg.id,
        `Updated Zomato integration config (enabled=${cfg.isEnabled}, online=${cfg.outletOnline})`
      );
      res.json({ data: sanitized });
    }
  );

  // --- Multi-Aggregator Channel Controls, Store Timings, Bulk Menu Push & Reconciliation ---
  app.put(
    '/api/online-orders/channels/:channel',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const chParam = req.params.channel as AggregatorChannel;
      if (chParam !== 'zomato' && chParam !== 'swiggy' && chParam !== 'ondc' && chParam !== 'direct') {
        res.status(404).json({ message: 'Online aggregator channel not found.' });
        return;
      }

      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const chCfg = getOrCreateOnlineChannel(db, tenantId, chParam);
      const body = req.body ?? {};

      const apiCallbackUrl =
        typeof body.apiCallbackUrl === 'string'
          ? body.apiCallbackUrl.trim().slice(0, 300)
          : chCfg.apiCallbackUrl;
      if (apiCallbackUrl && !isSafeOutboundWebhookUrl(apiCallbackUrl)) {
        res.status(422).json({
          message: 'Callback URL must be a valid public HTTPS/HTTP endpoint.',
        });
        return;
      }

      if (typeof body.isEnabled === 'boolean') chCfg.isEnabled = body.isEnabled;
      if (typeof body.outletOnline === 'boolean') chCfg.outletOnline = body.outletOnline;
      if (typeof body.externalStoreId === 'string' && body.externalStoreId.trim()) {
        chCfg.externalStoreId = body.externalStoreId.trim().slice(0, 60);
      }
      if (typeof body.outletName === 'string' && body.outletName.trim()) {
        chCfg.outletName = body.outletName.trim().slice(0, 100);
      }
      if (typeof body.openTime === 'string' && /^\d{1,2}:\d{2}$/.test(body.openTime.trim())) {
        chCfg.openTime = body.openTime.trim();
      }
      if (typeof body.closeTime === 'string' && /^\d{1,2}:\d{2}$/.test(body.closeTime.trim())) {
        chCfg.closeTime = body.closeTime.trim();
      }
      if (typeof body.enforceSchedule === 'boolean') chCfg.enforceSchedule = body.enforceSchedule;
      if (typeof body.defaultPrepTimeMinutes === 'number' && Number.isFinite(body.defaultPrepTimeMinutes)) {
        chCfg.defaultPrepTimeMinutes = Math.max(5, Math.min(90, Math.trunc(body.defaultPrepTimeMinutes)));
      }
      if (typeof body.commissionBps === 'number' && Number.isFinite(body.commissionBps)) {
        chCfg.commissionBps = Math.max(0, Math.min(5000, Math.trunc(body.commissionBps)));
      }
      if (typeof body.packagingChargePaise === 'number' && Number.isFinite(body.packagingChargePaise)) {
        chCfg.packagingChargePaise = Math.max(0, Math.min(50000, Math.trunc(body.packagingChargePaise)));
      }
      if (typeof body.priceMarkupPercent === 'number' && Number.isFinite(body.priceMarkupPercent)) {
        chCfg.priceMarkupPercent = Math.max(-50, Math.min(100, Number(body.priceMarkupPercent)));
      }
      if (typeof body.autoAcceptOrders === 'boolean') chCfg.autoAcceptOrders = body.autoAcceptOrders;
      if (typeof body.autoCreateKot === 'boolean') chCfg.autoCreateKot = body.autoCreateKot;
      if (typeof body.autoCreateInvoice === 'boolean') chCfg.autoCreateInvoice = body.autoCreateInvoice;
      if (typeof body.autoStockOutSync === 'boolean') chCfg.autoStockOutSync = body.autoStockOutSync;
      chCfg.apiCallbackUrl = apiCallbackUrl;

      const now = new Date().toISOString();
      chCfg.updatedAt = now;
      chCfg.lastSyncAt = now;

      if (chParam === 'zomato') {
        const zCfg = getOrCreateZomatoConfig(db, tenantId);
        zCfg.isEnabled = chCfg.isEnabled;
        zCfg.outletOnline = chCfg.outletOnline;
        zCfg.zomatoRestaurantId = chCfg.externalStoreId;
        zCfg.zomatoOutletName = chCfg.outletName;
        zCfg.apiCallbackUrl = chCfg.apiCallbackUrl;
        zCfg.autoAcceptOrders = chCfg.autoAcceptOrders;
        zCfg.defaultPrepTimeMinutes = chCfg.defaultPrepTimeMinutes;
        zCfg.autoCreateKot = chCfg.autoCreateKot;
        zCfg.autoCreateInvoice = chCfg.autoCreateInvoice;
        zCfg.updatedAt = now;
        zCfg.lastSyncAt = now;
      }

      appendZomatoSyncLog(
        db,
        tenantId,
        'outbound_sync',
        'outlet.channel_updated',
        'success',
        `Updated ${chCfg.label} settings (${chCfg.outletOnline ? 'Online' : 'Offline'}, ${chCfg.openTime}–${chCfg.closeTime})`,
        {
          channel: chParam,
          isEnabled: chCfg.isEnabled,
          outletOnline: chCfg.outletOnline,
          commissionBps: chCfg.commissionBps,
        },
        chParam
      );
      dispatchOutboundZomatoCallback(chCfg, 'outlet.status_updated', {
        channel: chParam,
        outletOnline: chCfg.outletOnline,
      });

      saveDatabase(db);
      const sanitized = sanitizeOnlineChannelConfig(chCfg);
      broadcastZomatoEvent(tenantId, 'zomato:config_updated', sanitized);
      recordAudit(
        req.authUser!,
        `online_channel.${chParam}_updated`,
        'online_channel',
        chCfg.id,
        `Updated ${chCfg.label} channel settings (online=${chCfg.outletOnline})`
      );
      res.json({ data: sanitized });
    }
  );

  app.post(
    '/api/online-orders/channels/:channel/rotate-secret',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const chParam = req.params.channel as AggregatorChannel;
      if (chParam !== 'zomato' && chParam !== 'swiggy' && chParam !== 'ondc' && chParam !== 'direct') {
        res.status(404).json({ message: 'Online aggregator channel not found.' });
        return;
      }
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const chCfg = getOrCreateOnlineChannel(db, tenantId, chParam);
      const newSecret = `${chParam.slice(0, 3)}_wh_${crypto.randomBytes(18).toString('hex')}`;
      chCfg.webhookSecret = newSecret;
      chCfg.updatedAt = new Date().toISOString();

      if (chParam === 'zomato') {
        const zCfg = getOrCreateZomatoConfig(db, tenantId);
        zCfg.webhookSecret = newSecret;
        zCfg.updatedAt = chCfg.updatedAt;
      }
      saveDatabase(db);
      res.json({
        data: {
          channel: sanitizeOnlineChannelConfig(chCfg),
          newWebhookSecret: newSecret,
        },
      });
    }
  );

  app.post(
    '/api/online-orders/menu/bulk-push',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const rawChannels = Array.isArray(req.body?.channels) ? req.body.channels : [];
      const validChannels = rawChannels.filter(
        (c: unknown): c is AggregatorChannel =>
          c === 'zomato' || c === 'swiggy' || c === 'ondc' || c === 'direct'
      );
      const result = bulkPushOnlineMenu(db, tenantId, {
        channels: validChannels,
        priceMarkupPercent:
          typeof req.body?.priceMarkupPercent === 'number' ? req.body.priceMarkupPercent : undefined,
        syncAvailability: req.body?.syncAvailability !== false,
      });
      recordAudit(
        req.authUser!,
        'online_menu.bulk_pushed',
        'online_menu',
        tenantId,
        `Bulk pushed ${result.updatedCount} item(s) to ${result.channels.join(', ')}`
      );
      res.json({ data: result });
    }
  );

  app.post(
    '/api/online-orders/inventory-sync',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const result = syncInventoryDepletionToOnlineChannels(db, tenantId);
      res.json({ data: result });
    }
  );

  app.post(
    '/api/online-orders/orders/:id/reconcile',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const order = db.zomatoOrders.find(
        (o) => o.id === req.params.id && o.tenantId === tenantId
      );
      if (!order) {
        res.status(404).json({ message: 'Online order not found.' });
        return;
      }
      const settledAmountPaise = Number(req.body?.settledAmountPaise);
      if (!Number.isFinite(settledAmountPaise) || settledAmountPaise < 0) {
        res.status(422).json({ message: 'Settled payout amount must be a valid non-negative number.' });
        return;
      }
      const updated = reconcileOnlineOrder(db, tenantId, order, {
        settledAmountPaise,
        settlementReference:
          typeof req.body?.settlementReference === 'string' ? req.body.settlementReference : undefined,
      });
      res.json({ data: updated });
    }
  );

  app.post(
    '/api/online-orders/menu/bulk-availability',
    requireAuth,
    requireTenantUser,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const available = Boolean(req.body?.available);
      let disabledUntil: string | null = null;
      if (!available && typeof req.body?.disabledUntil === 'string' && req.body.disabledUntil.trim()) {
        const parsed = new Date(req.body.disabledUntil);
        if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
          res.status(422).json({ message: 'Timed pause end time must be in the future.' });
          return;
        }
        disabledUntil = parsed.toISOString();
      }
      const categoryId = typeof req.body?.categoryId === 'string' ? req.body.categoryId.trim() : undefined;
      const categoryName =
        typeof req.body?.categoryName === 'string' ? req.body.categoryName.trim() : undefined;
      const itemIds = Array.isArray(req.body?.itemIds)
        ? req.body.itemIds.filter((id: unknown): id is string => typeof id === 'string').slice(0, 200)
        : undefined;

      if (!categoryId && !categoryName && (!itemIds || itemIds.length === 0)) {
        res.status(422).json({ message: 'Select at least one category or dish to update.' });
        return;
      }

      const result = bulkToggleOnlineMenuAvailability(db, tenantId, {
        available,
        categoryId,
        categoryName,
        itemIds,
        disabledUntil,
        reason: typeof req.body?.reason === 'string' ? req.body.reason : null,
      });

      recordAudit(
        req.authUser!,
        'online_menu.bulk_availability',
        'online_menu',
        categoryId || categoryName || tenantId,
        `${available ? 'Enabled' : 'Paused'} ${result.updatedCount} menu item(s) across POS & online channels`
      );
      res.json({ data: result });
    }
  );

  app.post(
    '/api/online-orders/reconcile/import',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rawRows.length === 0 || rawRows.length > 500) {
        res.status(422).json({ message: 'Provide between 1 and 500 payout rows to import.' });
        return;
      }

      const parsedRows: PayoutImportRowInput[] = rawRows.map((r: Record<string, unknown>) => {
        const ch = r?.channel;
        const validChannel: AggregatorChannel | undefined =
          ch === 'zomato' || ch === 'swiggy' || ch === 'ondc' || ch === 'direct' ? ch : undefined;
        return {
          orderRef: String(r?.orderRef ?? '').trim().slice(0, 100),
          channel: validChannel,
          settledAmountPaise: Math.max(0, Math.trunc(Number(r?.settledAmountPaise) || 0)),
          externalStatus: typeof r?.externalStatus === 'string' ? r.externalStatus.trim().slice(0, 60) : undefined,
          settlementReference:
            typeof r?.settlementReference === 'string' ? r.settlementReference.trim().slice(0, 80) : undefined,
        };
      });

      const summary = importAggregatorPayoutRows(db, tenantId, parsedRows);
      recordAudit(
        req.authUser!,
        'online_reconciliation.csv_imported',
        'reconciliation',
        tenantId,
        `Imported ${summary.totalRows} payout row(s): ${summary.matchedCount} matched, ${summary.discrepancyCount} variance, ${summary.statusMismatchCount} status mismatch`
      );
      res.json({ data: summary });
    }
  );

  app.post(
    '/api/online-orders/orders/:id/rider',
    requireAuth,
    requireTenantUser,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const order = db.zomatoOrders.find(
        (o) => o.id === req.params.id && o.tenantId === tenantId
      );
      if (!order) {
        res.status(404).json({ message: 'Online order not found.' });
        return;
      }
      const nextRiderStatus = req.body?.riderStatus as RiderStatus;
      const allowedRiderStatuses: RiderStatus[] = [
        'searching',
        'assigned',
        'arrived_at_outlet',
        'picked_up',
        'delivered',
      ];
      if (!allowedRiderStatuses.includes(nextRiderStatus)) {
        res.status(422).json({ message: 'Invalid rider status.' });
        return;
      }

      const updated = updateOrderRiderStatus(db, tenantId, order, {
        riderStatus: nextRiderStatus,
        riderName: typeof req.body?.riderName === 'string' ? req.body.riderName : undefined,
        riderPhone: typeof req.body?.riderPhone === 'string' ? req.body.riderPhone : undefined,
      });

      recordAudit(
        req.authUser!,
        'zomato_order.rider_updated',
        'zomato_order',
        order.id,
        `Updated rider status for ${order.displayOrderNumber} to ${nextRiderStatus}`
      );
      res.json({ data: updated });
    }
  );

  app.post(
    '/api/zomato/config/rotate-secret',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const cfg = getOrCreateZomatoConfig(db, tenantId);
      const newSecret = `zom_wh_${crypto.randomBytes(18).toString('hex')}`;
      cfg.webhookSecret = newSecret;
      cfg.updatedAt = new Date().toISOString();
      saveDatabase(db);
      recordAudit(
        req.authUser!,
        'zomato.secret_rotated',
        'zomato_config',
        cfg.id,
        'Rotated Zomato webhook signing secret'
      );
      res.json({
        data: {
          config: sanitizeZomatoConfig(cfg),
          newWebhookSecret: newSecret,
        },
      });
    }
  );

  app.post(
    '/api/zomato/mappings/auto-map',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const cfg = getOrCreateZomatoConfig(db, tenantId);
      const now = new Date().toISOString();
      const catMap = new Map(
        db.categories.filter((c) => c.tenantId === tenantId).map((c) => [c.id, c.name])
      );
      const tenantItems = db.menuItems.filter((m) => m.tenantId === tenantId);
      let createdCount = 0;
      let existingSeq = db.zomatoMenuMappings.filter((m) => m.tenantId === tenantId).length;

      for (const item of tenantItems) {
        const existing = db.zomatoMenuMappings.find(
          (m) => m.tenantId === tenantId && m.menuItemId === item.id
        );
        if (!existing) {
          existingSeq += 1;
          db.zomatoMenuMappings.push({
            id: `zmap_${item.id}`,
            tenantId,
            menuItemId: item.id,
            menuItemNameSnapshot: item.name,
            zomatoItemId: `ZOM-MENU-${100 + existingSeq}`,
            zomatoItemName: item.name,
            zomatoCategoryName: catMap.get(item.categoryId) ?? 'Menu',
            zomatoPricePaise: item.pricePaise,
            syncEnabled: true,
            zomatoAvailable: item.isActive && item.isAvailable,
            syncStatus:
              item.isActive && item.isAvailable
                ? 'synced'
                : !item.isAvailable && item.disabledUntil
                  ? 'disabled_timed'
                  : 'disabled_manual',
            disabledUntil: !item.isAvailable ? item.disabledUntil ?? null : null,
            lastSyncedAt: now,
            updatedAt: now,
          });
          createdCount += 1;
        }
      }

      cfg.lastSyncAt = now;
      appendZomatoSyncLog(
        db,
        tenantId,
        'outbound_sync',
        'menu.auto_mapped',
        'success',
        `Auto-mapped ${createdCount} new RestaurantOS menu item(s) to Zomato catalog`,
        { createdCount }
      );
      saveDatabase(db);
      broadcastZomatoEvent(tenantId, 'zomato:menu_synced', { createdCount });

      const mappings = db.zomatoMenuMappings
        .filter((m) => m.tenantId === tenantId)
        .sort((a, b) => a.zomatoItemName.localeCompare(b.zomatoItemName));
      res.json({ data: { createdCount, mappings } });
    }
  );

  app.post(
    '/api/zomato/mappings',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const cfg = getOrCreateZomatoConfig(db, tenantId);
      const now = new Date().toISOString();

      const menuItemId =
        typeof req.body?.menuItemId === 'string' && req.body.menuItemId.trim()
          ? req.body.menuItemId.trim()
          : null;
      const zomatoItemId =
        typeof req.body?.zomatoItemId === 'string' ? req.body.zomatoItemId.trim() : '';
      const zomatoItemName =
        typeof req.body?.zomatoItemName === 'string' ? req.body.zomatoItemName.trim() : '';
      const zomatoCategoryName =
        typeof req.body?.zomatoCategoryName === 'string' && req.body.zomatoCategoryName.trim()
          ? req.body.zomatoCategoryName.trim()
          : 'Menu';
      const zomatoPricePaise = Math.max(0, Math.trunc(Number(req.body?.zomatoPricePaise) || 0));
      const syncEnabled = req.body?.syncEnabled !== false;

      if (!zomatoItemId || !zomatoItemName) {
        res.status(422).json({ message: 'Zomato Item ID and Dish Name are required.' });
        return;
      }

      let linkedItem: MenuItem | undefined;
      if (menuItemId) {
        linkedItem = db.menuItems.find((m) => m.id === menuItemId && m.tenantId === tenantId);
        if (!linkedItem) {
          res.status(422).json({ message: 'Selected OS menu item was not found.' });
          return;
        }
      }

      const mapping: ZomatoMenuMapping = {
        id: `zmap_${crypto.randomUUID()}`,
        tenantId,
        menuItemId: linkedItem?.id ?? null,
        menuItemNameSnapshot: linkedItem?.name ?? 'Unlinked',
        zomatoItemId,
        zomatoItemName,
        zomatoCategoryName,
        zomatoPricePaise: zomatoPricePaise || linkedItem?.pricePaise || 0,
        syncEnabled,
        zomatoAvailable: linkedItem ? linkedItem.isActive && linkedItem.isAvailable : true,
        syncStatus: linkedItem
          ? linkedItem.isActive && linkedItem.isAvailable
            ? 'synced'
            : !linkedItem.isAvailable && linkedItem.disabledUntil
              ? 'disabled_timed'
              : 'disabled_manual'
          : 'synced',
        disabledUntil: linkedItem && !linkedItem.isAvailable ? linkedItem.disabledUntil ?? null : null,
        lastSyncedAt: now,
        updatedAt: now,
      };

      db.zomatoMenuMappings.push(mapping);
      cfg.lastSyncAt = now;
      appendZomatoSyncLog(
        db,
        tenantId,
        'outbound_sync',
        'menu.mapping_created',
        'success',
        `Mapped Zomato item "${zomatoItemName}" (${zomatoItemId}) -> ${linkedItem ? linkedItem.name : 'Unlinked'}`,
        mapping
      );
      saveDatabase(db);
      broadcastZomatoEvent(tenantId, 'zomato:menu_synced', { mapping });
      res.status(201).json({ data: mapping });
    }
  );

  app.put(
    '/api/zomato/mappings/:id',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const mapping = db.zomatoMenuMappings.find(
        (m) => m.id === req.params.id && m.tenantId === tenantId
      );
      if (!mapping) {
        res.status(404).json({ message: 'Zomato menu mapping not found.' });
        return;
      }

      const menuItemId =
        req.body?.menuItemId === null
          ? null
          : typeof req.body?.menuItemId === 'string' && req.body.menuItemId.trim()
            ? req.body.menuItemId.trim()
            : mapping.menuItemId;

      let linkedItem: MenuItem | undefined;
      if (menuItemId) {
        linkedItem = db.menuItems.find((m) => m.id === menuItemId && m.tenantId === tenantId);
        if (!linkedItem) {
          res.status(422).json({ message: 'Selected OS menu item was not found.' });
          return;
        }
      }

      if (typeof req.body?.zomatoItemId === 'string' && req.body.zomatoItemId.trim()) {
        mapping.zomatoItemId = req.body.zomatoItemId.trim().slice(0, 60);
      }
      if (typeof req.body?.zomatoItemName === 'string' && req.body.zomatoItemName.trim()) {
        mapping.zomatoItemName = req.body.zomatoItemName.trim().slice(0, 120);
      }
      if (typeof req.body?.zomatoCategoryName === 'string' && req.body.zomatoCategoryName.trim()) {
        mapping.zomatoCategoryName = req.body.zomatoCategoryName.trim().slice(0, 80);
      }
      if (typeof req.body?.zomatoPricePaise === 'number' && Number.isFinite(req.body.zomatoPricePaise)) {
        mapping.zomatoPricePaise = Math.max(0, Math.trunc(req.body.zomatoPricePaise));
      }
      if (typeof req.body?.syncEnabled === 'boolean') {
        mapping.syncEnabled = req.body.syncEnabled;
      }

      const now = new Date().toISOString();
      mapping.menuItemId = linkedItem?.id ?? null;
      mapping.menuItemNameSnapshot = linkedItem?.name ?? 'Unlinked';
      if (linkedItem) {
        mapping.zomatoAvailable = linkedItem.isActive && linkedItem.isAvailable;
        mapping.disabledUntil = !linkedItem.isAvailable ? linkedItem.disabledUntil ?? null : null;
        mapping.syncStatus =
          linkedItem.isActive && linkedItem.isAvailable
            ? 'synced'
            : !linkedItem.isAvailable && linkedItem.disabledUntil
              ? 'disabled_timed'
              : 'disabled_manual';
      }
      mapping.lastSyncedAt = now;
      mapping.updatedAt = now;

      appendZomatoSyncLog(
        db,
        tenantId,
        'outbound_sync',
        'menu.mapping_updated',
        'success',
        `Updated Zomato mapping for "${mapping.zomatoItemName}" (${mapping.zomatoItemId})`,
        mapping
      );
      saveDatabase(db);
      broadcastZomatoEvent(tenantId, 'zomato:menu_synced', { mapping });
      res.json({ data: mapping });
    }
  );

  app.delete(
    '/api/zomato/mappings/:id',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const idx = db.zomatoMenuMappings.findIndex(
        (m) => m.id === req.params.id && m.tenantId === tenantId
      );
      if (idx === -1) {
        res.status(404).json({ message: 'Zomato menu mapping not found.' });
        return;
      }
      const [removed] = db.zomatoMenuMappings.splice(idx, 1);
      appendZomatoSyncLog(
        db,
        tenantId,
        'outbound_sync',
        'menu.mapping_deleted',
        'success',
        `Unmapped "${removed.zomatoItemName}" (${removed.zomatoItemId}) from Zomato sync`,
        removed
      );
      saveDatabase(db);
      broadcastZomatoEvent(tenantId, 'zomato:menu_synced', { removedId: removed.id });
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/zomato/mappings/:id/sync-availability',
    requireAuth,
    requireTenantUser,
    requireTenantAdmin,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const mapping = db.zomatoMenuMappings.find(
        (m) => m.id === req.params.id && m.tenantId === tenantId
      );
      if (!mapping) {
        res.status(404).json({ message: 'Zomato menu mapping not found.' });
        return;
      }

      const available = Boolean(req.body?.available);
      let disabledUntil: string | null = null;
      if (!available && typeof req.body?.disabledUntil === 'string' && req.body.disabledUntil.trim()) {
        const parsed = new Date(req.body.disabledUntil);
        if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
          res.status(422).json({ message: 'Timed disable end time must be in the future.' });
          return;
        }
        disabledUntil = parsed.toISOString();
      }
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim().slice(0, 120)
          : null;

      const linkedItem = mapping.menuItemId
        ? db.menuItems.find((m) => m.id === mapping.menuItemId && m.tenantId === tenantId)
        : undefined;

      if (linkedItem) {
        linkedItem.isAvailable = available;
        linkedItem.disabledUntil = available ? null : disabledUntil;
        linkedItem.disabledReason = available ? null : reason;
        linkedItem.updatedAt = new Date().toISOString();
        saveDatabase(db);
        syncMenuItemToZomato(db, tenantId, linkedItem, 'status');
      } else {
        const now = new Date().toISOString();
        mapping.zomatoAvailable = available;
        mapping.disabledUntil = available ? null : disabledUntil;
        mapping.syncStatus = available ? 'synced' : disabledUntil ? 'disabled_timed' : 'disabled_manual';
        mapping.lastSyncedAt = now;
        mapping.updatedAt = now;
        appendZomatoSyncLog(
          db,
          tenantId,
          'outbound_sync',
          'menu.availability_updated',
          'success',
          `${available ? 'Enabled' : 'Disabled'} "${mapping.zomatoItemName}" on Zomato${
            disabledUntil ? ` until ${new Date(disabledUntil).toLocaleString('en-IN')}` : ''
          }`,
          mapping
        );
        saveDatabase(db);
        broadcastZomatoEvent(tenantId, 'zomato:menu_synced', { mapping });
      }

      res.json({ data: mapping });
    }
  );

  app.post(
    '/api/zomato/orders/:id/status',
    requireAuth,
    requireTenantUser,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const order = db.zomatoOrders.find(
        (o) => o.id === req.params.id && o.tenantId === tenantId
      );
      if (!order) {
        res.status(404).json({ message: 'Zomato order not found.' });
        return;
      }

      const nextStatus = req.body?.status as ZomatoOrderStatus;
      const allowed: ZomatoOrderStatus[] = [
        'accepted',
        'preparing',
        'ready_for_pickup',
        'picked_up',
        'delivered',
        'rejected',
        'cancelled',
      ];
      if (!allowed.includes(nextStatus)) {
        res.status(422).json({ message: 'Invalid Zomato order status transition.' });
        return;
      }

      const result = transitionZomatoOrderStatus(db, tenantId, order, nextStatus, {
        prepTimeMinutes:
          typeof req.body?.prepTimeMinutes === 'number' ? req.body.prepTimeMinutes : undefined,
        rejectionReason:
          typeof req.body?.rejectionReason === 'string' ? req.body.rejectionReason : undefined,
        actorUserId: req.authUser!.id,
        actorName: req.authUser!.name,
      });

      recordAudit(
        req.authUser!,
        `zomato_order.${nextStatus}`,
        'zomato_order',
        order.id,
        `Updated Zomato order ${order.displayOrderNumber} to ${nextStatus.toUpperCase()}`
      );
      res.json({ data: result });
    }
  );

  app.post(
    '/api/zomato/orders/simulate',
    requireAuth,
    requireTenantUser,
    requireActiveSubscription,
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const tenantId = req.authUser!.tenantId;
      const body = req.body as Partial<IncomingZomatoOrderPayload>;

      const activeMapped = db.zomatoMenuMappings.filter(
        (m) => m.tenantId === tenantId && m.zomatoAvailable && m.syncStatus === 'synced'
      );
      const fallbackMenu = db.menuItems.filter(
        (m) => m.tenantId === tenantId && m.isActive && m.isAvailable
      );

      let items = Array.isArray(body.items) && body.items.length > 0 ? body.items : [];
      if (items.length === 0) {
        const pick = activeMapped.slice(0, 2);
        if (pick.length > 0) {
          items = pick.map((m, idx) => ({
            zomatoItemId: m.zomatoItemId,
            name: m.zomatoItemName,
            quantity: idx === 0 ? 2 : 1,
            unitPricePaise: m.zomatoPricePaise,
          }));
        } else if (fallbackMenu.length > 0) {
          items = fallbackMenu.slice(0, 2).map((m, idx) => ({
            name: m.name,
            quantity: idx === 0 ? 2 : 1,
            unitPricePaise: m.pricePaise,
          }));
        } else {
          res.status(422).json({
            message: 'No available menu items to place a Zomato test order.',
          });
          return;
        }
      }

      const sampleCustomers = [
        { name: 'Riya Kapoor', phone: '9845012890', addr: '12th Main, Indiranagar, Bengaluru' },
        { name: 'Karan Malhotra', phone: '9916204411', addr: '704, Brigade Crescent, Koramangala' },
        { name: 'Sneha Iyer', phone: '9740993312', addr: '22, Domlur Layout, Near Flyover' },
      ];
      const guest = sampleCustomers[crypto.randomInt(0, sampleCustomers.length)];

      const requestedChannel: AggregatorChannel =
        body.channel === 'swiggy' || body.channel === 'ondc' || body.channel === 'direct'
          ? body.channel
          : 'zomato';
      const ingested = ingestZomatoOrder(db, tenantId, {
        channel: requestedChannel,
        customerName: body.customerName || guest.name,
        customerMobile: body.customerMobile || guest.phone,
        deliveryAddress: body.deliveryAddress || guest.addr,
        paymentType: body.paymentType === 'cod' ? 'cod' : 'prepaid',
        specialInstructions:
          body.specialInstructions || 'Send disposable cutlery & extra green chutney.',
        items,
      });

      res.status(201).json({ data: ingested.order });
    }
  );

  // Public Partner Webhook Receivers (Zomato + Multi-Aggregator HMAC-SHA256 or Timing-Safe Secret verified)
  const handleChannelWebhook = (channel: AggregatorChannel, req: Request, res: Response) => {
    const db = loadDatabase();
    const tenantId = req.params.tenantId;
    const restaurant = db.restaurants.find((r) => r.id === tenantId && r.isActive);
    if (!restaurant) {
      res.status(404).json({ message: 'Restaurant tenant not found.' });
      return;
    }

    const chCfg = getOrCreateOnlineChannel(db, tenantId, channel);
    if (!chCfg.isEnabled) {
      res.status(403).json({ message: `${chCfg.label} integration is not enabled for this outlet.` });
      return;
    }

    const providedSecret =
      typeof req.headers['x-webhook-secret'] === 'string'
        ? req.headers['x-webhook-secret'].trim()
        : typeof req.headers['x-zomato-secret'] === 'string'
          ? req.headers['x-zomato-secret'].trim()
          : '';
    const providedSig =
      typeof req.headers['x-webhook-signature'] === 'string'
        ? req.headers['x-webhook-signature'].trim()
        : typeof req.headers['x-zomato-signature'] === 'string'
          ? req.headers['x-zomato-signature'].trim()
          : '';
    const envFallback = process.env.ZOMATO_WEBHOOK_SECRET?.trim() || '';

    let authenticated = false;
    if (providedSecret) {
      if (
        (chCfg.webhookSecret && timingSafeSecretMatch(providedSecret, chCfg.webhookSecret)) ||
        (envFallback && timingSafeSecretMatch(providedSecret, envFallback))
      ) {
        authenticated = true;
      }
    } else if (providedSig) {
      const rawBuf = (req as Request & { rawBody?: Buffer }).rawBody;
      const bodyStr = rawBuf ? rawBuf.toString('utf8') : JSON.stringify(req.body ?? {});
      const normalizedSig = providedSig.toLowerCase().startsWith('sha256=')
        ? providedSig.slice(7).trim().toLowerCase()
        : providedSig.toLowerCase();
      const expected = crypto
        .createHmac('sha256', chCfg.webhookSecret || envFallback)
        .update(bodyStr)
        .digest('hex')
        .toLowerCase();
      if (timingSafeSecretMatch(normalizedSig, expected)) {
        authenticated = true;
      }
    }

    if (!authenticated) {
      res.status(401).json({ message: `Invalid ${chCfg.label} webhook signature or secret.` });
      return;
    }

    const body = req.body as Partial<IncomingZomatoOrderPayload>;
    if (!Array.isArray(body?.items) || body.items.length === 0) {
      res.status(422).json({ message: 'Webhook payload must include at least one order item.' });
      return;
    }

    const { order, deduplicated } = ingestZomatoOrder(db, tenantId, {
      channel,
      zomatoOrderId: body.zomatoOrderId,
      customerName: body.customerName,
      customerMobile: body.customerMobile,
      deliveryAddress: body.deliveryAddress,
      riderName: body.riderName,
      riderPhone: body.riderPhone,
      paymentType: body.paymentType,
      specialInstructions: body.specialInstructions,
      packagingChargePaise: body.packagingChargePaise,
      discountPaise: body.discountPaise,
      items: body.items,
    });

    res.status(deduplicated ? 200 : 201).json({ data: order, deduplicated });
  };

  app.post('/api/webhooks/zomato/:tenantId', (req, res) => handleChannelWebhook('zomato', req, res));
  app.post('/api/webhooks/online-order/:channel/:tenantId', (req, res) => {
    const ch = req.params.channel as AggregatorChannel;
    if (ch !== 'zomato' && ch !== 'swiggy' && ch !== 'ondc' && ch !== 'direct') {
      res.status(404).json({ message: 'Unsupported online aggregator channel.' });
      return;
    }
    handleChannelWebhook(ch, req, res);
  });

  // --- Vite Middleware / Static Serving ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RestaurantOS server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start RestaurantOS server:', err);
  process.exit(1);
});
