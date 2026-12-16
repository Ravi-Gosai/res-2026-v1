import { useCallback, useEffect, useState } from 'react';
import { isFirebaseConfigured } from '../lib/firebase.ts';
import {
  createRecord,
  deleteRecord,
  readRecords,
  subscribeToCollection,
  updateRecord,
  type RealtimeRecord,
} from '../services/realtimeDb.ts';

export interface UseRealtimeCollectionOptions {
  enabled?: boolean;
}

export function useRealtimeCollection<T extends Record<string, unknown>>(
  collectionPath: string | null,
  options: UseRealtimeCollectionOptions = {}
) {
  const enabled = options.enabled ?? true;
  const [items, setItems] = useState<Array<RealtimeRecord<T>>>([]);
  const [loading, setLoading] = useState<boolean>(Boolean(collectionPath && enabled));
  const [mutating, setMutating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!collectionPath || !enabled || !isFirebaseConfigured) {
      setLoading(false);
      if (!collectionPath || !enabled) {
        setItems([]);
      }
      return;
    }

    setLoading(true);
    setError(null);

    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = subscribeToCollection<T>(
        collectionPath,
        (nextItems) => {
          setItems(nextItems);
          setLoading(false);
          setError(null);
        },
        (err) => {
          setError(err.message);
          setLoading(false);
        }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to attach real-time listener.');
      setLoading(false);
    }

    return () => {
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, [collectionPath, enabled]);

  const refresh = useCallback(async () => {
    if (!collectionPath || !enabled || !isFirebaseConfigured) return;
    setLoading(true);
    setError(null);
    try {
      const nextItems = await readRecords<T>(collectionPath);
      setItems(nextItems);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load records.');
    } finally {
      setLoading(false);
    }
  }, [collectionPath, enabled]);

  const createItem = useCallback(
    async (data: T): Promise<RealtimeRecord<T> | null> => {
      if (!collectionPath) {
        setError('Workspace path is not ready.');
        return null;
      }
      setMutating(true);
      setError(null);
      try {
        return await createRecord<T>(collectionPath, data);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create record.';
        setError(msg);
        throw err;
      } finally {
        setMutating(false);
      }
    },
    [collectionPath]
  );

  const updateItem = useCallback(
    async (id: string, updates: Partial<T>): Promise<void> => {
      if (!collectionPath) {
        setError('Workspace path is not ready.');
        return;
      }
      setMutating(true);
      setError(null);
      try {
        await updateRecord<T>(`${collectionPath}/${id}`, updates);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update record.';
        setError(msg);
        throw err;
      } finally {
        setMutating(false);
      }
    },
    [collectionPath]
  );

  const deleteItem = useCallback(
    async (id: string): Promise<void> => {
      if (!collectionPath) {
        setError('Workspace path is not ready.');
        return;
      }
      setMutating(true);
      setError(null);
      try {
        await deleteRecord(`${collectionPath}/${id}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete record.';
        setError(msg);
        throw err;
      } finally {
        setMutating(false);
      }
    },
    [collectionPath]
  );

  const clearError = useCallback(() => setError(null), []);

  return {
    items,
    loading,
    mutating,
    error,
    clearError,
    refresh,
    createItem,
    updateItem,
    deleteItem,
  };
}
