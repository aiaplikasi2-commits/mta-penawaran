export function readPendingIds(storageKey: string): Set<string> {
  try {
    if (typeof window === 'undefined') return new Set();
    const raw = localStorage.getItem(storageKey);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function writePendingIds(storageKey: string, ids: Set<string>): void {
  try {
    if (typeof window === 'undefined') return;
    if (ids.size === 0) {
      localStorage.removeItem(storageKey);
    } else {
      localStorage.setItem(storageKey, JSON.stringify(Array.from(ids)));
    }
  } catch {}
}

/**
 * Merge cloud snapshot list with any locally saved items whose sync is still pending,
 * so a cloud snapshot never temporarily hides offline/queued items.
 */
export function mergeSnapshotWithPending<T extends { id: string }>(
  cloudList: T[],
  currentList: T[],
  pendingKey: string
): T[] {
  const pendingIds = readPendingIds(pendingKey);
  if (pendingIds.size === 0) return cloudList;

  const cloudIds = new Set(cloudList.map((item) => item.id));
  const pendingExtras: T[] = [];
  let changed = false;

  for (const id of Array.from(pendingIds)) {
    if (cloudIds.has(id)) {
      pendingIds.delete(id);
      changed = true;
    } else {
      const localItem = currentList.find((item) => item.id === id);
      if (localItem) {
        pendingExtras.push(localItem);
      }
    }
  }

  if (changed) {
    writePendingIds(pendingKey, pendingIds);
  }

  if (pendingExtras.length === 0) return cloudList;
  return [...pendingExtras, ...cloudList];
}

export function saveSessionJson(key: string, value: unknown): void {
  try {
    if (typeof window === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export function loadSessionJson<T>(key: string): T | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function clearSessionKey(key: string): void {
  try {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(key);
  } catch {}
}
