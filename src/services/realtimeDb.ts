import {
  get,
  onValue,
  push,
  ref,
  remove,
  serverTimestamp,
  set,
  update,
  type Database,
  type DataSnapshot,
  type Unsubscribe,
} from 'firebase/database';
import { getRealtimeDb } from '../lib/firebase.ts';

export type RealtimeRecord<T> = { id: string } & T;

export class RealtimeDbError extends Error {
  code: string;

  constructor(message: string, code = 'RTDB_ERROR') {
    super(message);
    this.name = 'RealtimeDbError';
    this.code = code;
  }
}

function assertSafePath(path: string): string {
  const normalized = path.trim().replace(/^\/+|\/+$/g, '');
  if (!normalized) {
    throw new RealtimeDbError('Database path cannot be empty.', 'INVALID_PATH');
  }
  const segments = normalized.split('/');
  for (const segment of segments) {
    if (!segment || /[.#$\[\]]/.test(segment)) {
      throw new RealtimeDbError(
        `Invalid database path segment "${segment}". Segments cannot be empty or contain . # $ [ ]`,
        'INVALID_PATH'
      );
    }
  }
  return normalized;
}

function normalizeDbError(err: unknown, fallbackMessage: string): RealtimeDbError {
  if (err instanceof RealtimeDbError) return err;
  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
      ? err.code
      : 'RTDB_ERROR';
  const rawMessage = err instanceof Error ? err.message : fallbackMessage;
  if (rawMessage.toLowerCase().includes('permission_denied')) {
    return new RealtimeDbError(
      'Permission denied by Firebase Realtime Database security rules. Ensure you are signed in and authorized for this workspace.',
      'PERMISSION_DENIED'
    );
  }
  return new RealtimeDbError(rawMessage || fallbackMessage, rawCode);
}

function snapshotToArray<T>(snapshot: DataSnapshot): Array<RealtimeRecord<T>> {
  if (!snapshot.exists()) return [];
  const items: Array<RealtimeRecord<T>> = [];
  snapshot.forEach((child) => {
    if (!child.key) return;
    const val = child.val();
    if (val && typeof val === 'object') {
      items.push({ id: child.key, ...(val as T) });
    }
  });
  return items;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

/**
 * Create a new record under a collection path using push() + set().
 */
export async function createRecord<T extends Record<string, unknown>>(
  collectionPath: string,
  data: T,
  db: Database = getRealtimeDb()
): Promise<RealtimeRecord<T>> {
  try {
    const cleanPath = assertSafePath(collectionPath);
    const listRef = ref(db, cleanPath);
    const newRef = push(listRef);
    if (!newRef.key) {
      throw new RealtimeDbError('Failed to generate a new record key.', 'KEY_GENERATION_FAILED');
    }
    const payload = {
      ...stripUndefined(data),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await set(newRef, payload);
    return {
      id: newRef.key,
      ...data,
    };
  } catch (err) {
    throw normalizeDbError(err, 'Failed to create record in Firebase Realtime Database.');
  }
}

/**
 * Create or overwrite a record at an exact path using set().
 */
export async function setRecord<T extends Record<string, unknown>>(
  recordPath: string,
  data: T,
  db: Database = getRealtimeDb()
): Promise<void> {
  try {
    const cleanPath = assertSafePath(recordPath);
    await set(ref(db, cleanPath), {
      ...stripUndefined(data),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    throw normalizeDbError(err, 'Failed to save record in Firebase Realtime Database.');
  }
}

/**
 * Read a single record by path using get().
 */
export async function readRecord<T>(
  recordPath: string,
  db: Database = getRealtimeDb()
): Promise<T | null> {
  try {
    const cleanPath = assertSafePath(recordPath);
    const snapshot = await get(ref(db, cleanPath));
    if (!snapshot.exists()) return null;
    return snapshot.val() as T;
  } catch (err) {
    throw normalizeDbError(err, 'Failed to read record from Firebase Realtime Database.');
  }
}

/**
 * Read all records under a collection path using get().
 */
export async function readRecords<T>(
  collectionPath: string,
  db: Database = getRealtimeDb()
): Promise<Array<RealtimeRecord<T>>> {
  try {
    const cleanPath = assertSafePath(collectionPath);
    const snapshot = await get(ref(db, cleanPath));
    return snapshotToArray<T>(snapshot);
  } catch (err) {
    throw normalizeDbError(err, 'Failed to read records from Firebase Realtime Database.');
  }
}

/**
 * Partially update an existing record by path using update().
 */
export async function updateRecord<T extends Record<string, unknown>>(
  recordPath: string,
  updates: Partial<T>,
  db: Database = getRealtimeDb()
): Promise<void> {
  try {
    const cleanPath = assertSafePath(recordPath);
    await update(ref(db, cleanPath), {
      ...stripUndefined(updates as Record<string, unknown>),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    throw normalizeDbError(err, 'Failed to update record in Firebase Realtime Database.');
  }
}

/**
 * Delete a record by path using remove().
 */
export async function deleteRecord(
  recordPath: string,
  db: Database = getRealtimeDb()
): Promise<void> {
  try {
    const cleanPath = assertSafePath(recordPath);
    await remove(ref(db, cleanPath));
  } catch (err) {
    throw normalizeDbError(err, 'Failed to delete record from Firebase Realtime Database.');
  }
}

/**
 * Listen to real-time changes on a collection path using onValue().
 */
export function subscribeToCollection<T>(
  collectionPath: string,
  onData: (items: Array<RealtimeRecord<T>>) => void,
  onError?: (error: RealtimeDbError) => void,
  db: Database = getRealtimeDb()
): Unsubscribe {
  const cleanPath = assertSafePath(collectionPath);
  const targetRef = ref(db, cleanPath);

  return onValue(
    targetRef,
    (snapshot) => {
      onData(snapshotToArray<T>(snapshot));
    },
    (err) => {
      if (onError) {
        onError(normalizeDbError(err, 'Real-time collection listener failed.'));
      }
    }
  );
}

/**
 * Listen to real-time changes on a single record path using onValue().
 */
export function subscribeToRecord<T>(
  recordPath: string,
  onData: (item: T | null) => void,
  onError?: (error: RealtimeDbError) => void,
  db: Database = getRealtimeDb()
): Unsubscribe {
  const cleanPath = assertSafePath(recordPath);
  const targetRef = ref(db, cleanPath);

  return onValue(
    targetRef,
    (snapshot) => {
      onData(snapshot.exists() ? (snapshot.val() as T) : null);
    },
    (err) => {
      if (onError) {
        onError(normalizeDbError(err, 'Real-time record listener failed.'));
      }
    }
  );
}
