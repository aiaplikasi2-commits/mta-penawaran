import { openDB, type IDBPDatabase } from 'idb';
import type { InvoiceData, InvoiceDraftRecord } from '../types/invoice.ts';
import {
  angkaKeTerbilang,
  normalizeInvoiceData,
  hasMeaningfulInvoiceDraftContent,
} from '../utils/invoiceCalculations.ts';

export { angkaKeTerbilang };

const DB_NAME = 'SP_MTA_INVOICE_DB';
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase> | null = null;

// Initial seed invoice
export const SEED_INVOICE: InvoiceData = {
  id: 'inv-seed-001',
  invoiceNumber: 'W4TSTGFS',
  invoiceDate: '2026-11-03',
  nomorPo: 'fsfsdfsfvsf',
  companyName: 'FSDSFSDF',
  recipientName: 'SFSFSF',
  address: 'SFSFSFS',
  items: [
    {
      id: 'inv-item-1',
      category: 'A',
      description: 'SFSFSFSF',
      qty: 1,
      satuan: 'unit',
      price: 5555555,
      total: 5555555,
    },
  ],
  subtotalA: 5555555,
  subtotalB: 0,
  tradeInActive: true,
  tradeInName: 'Trade In Barang Bekas',
  tradeInValue: 5555,
  tradeInItems: [
    {
      id: 'ti-seed-1',
      name: 'Trade In Barang Bekas',
      qty: 1,
      satuan: 'unit',
      price: 5555,
      value: 5555,
    },
  ],
  totalTradeIn: 5555,
  discountActive: false,
  discountType: 'nominal',
  discountValue: 0,
  discountAmount: 0,
  afterDiscount: 5555555,
  ppnActive: false,
  ppnPercent: 11,
  subtotal: 5555555,
  total: 5550000,
  terbilang: 'Lima Juta Lima Ratus Lima Puluh Ribu Rupiah',
  bankName: 'Mandiri',
  bankAccountName: 'CV. MULIA TEKHNIK ABADI',
  bankAccountNumber: '167-00-0529426-8',
  signatoryName: 'MUHAMAD RIDHO',
  status: 'Belum Lunas',
  createdAt: '2026-11-03T00:00:00.000Z',
  updatedAt: '2026-11-03T00:00:00.000Z',
};

export function getInvoiceDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('invoices')) {
          const store = db.createObjectStore('invoices', { keyPath: 'id' });
          store.createIndex('invoiceNumber', 'invoiceNumber', { unique: false });
          store.createIndex('invoiceDate', 'invoiceDate', { unique: false });
          store.createIndex('companyName', 'companyName', { unique: false });
        }
        if (!db.objectStoreNames.contains('invoice_drafts')) {
          const draftStore = db.createObjectStore('invoice_drafts', { keyPath: 'draftId' });
          draftStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      },
    });
  }
  return dbPromise;
}

const PENDING_INVOICES_KEY = 'MTA_PENDING_INVOICES';
const PENDING_DRAFTS_KEY = 'MTA_PENDING_INVOICE_DRAFTS';
const DELETED_DRAFTS_KEY = 'MTA_DELETED_INVOICE_DRAFTS';
const DRAFTS_LOCAL_MAP_KEY = 'MTA_INVOICE_DRAFTS_MAP';

function readIdSet(key: string): Set<string> {
  try {
    if (typeof window === 'undefined') return new Set();
    const raw = localStorage.getItem(key);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function writeIdSet(key: string, set: Set<string>): void {
  try {
    if (typeof window === 'undefined') return;
    if (set.size === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {}
}

function readPendingInvoices(): Set<string> {
  return readIdSet(PENDING_INVOICES_KEY);
}

function writePendingInvoices(set: Set<string>): void {
  writeIdSet(PENDING_INVOICES_KEY, set);
}

export function readLocalDraftsMap(): Record<string, InvoiceDraftRecord> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = localStorage.getItem(DRAFTS_LOCAL_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalDraftsMap(map: Record<string, InvoiceDraftRecord>): void {
  try {
    if (typeof window === 'undefined') return;
    const keys = Object.keys(map);
    if (keys.length === 0) {
      localStorage.removeItem(DRAFTS_LOCAL_MAP_KEY);
    } else {
      localStorage.setItem(DRAFTS_LOCAL_MAP_KEY, JSON.stringify(map));
    }
  } catch {}
}

export function getLocalDraftsSync(): InvoiceDraftRecord[] {
  const map = readLocalDraftsMap();
  const deleted = readIdSet(DELETED_DRAFTS_KEY);
  return Object.values(map)
    .filter((d) => d && d.draftId && !deleted.has(d.draftId) && hasMeaningfulInvoiceDraftContent(d.data))
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export function saveInvoiceDraftSyncLocal(draft: InvoiceDraftRecord): void {
  if (!draft?.draftId) return;
  const deleted = readIdSet(DELETED_DRAFTS_KEY);
  if (deleted.has(draft.draftId)) {
    deleted.delete(draft.draftId);
    writeIdSet(DELETED_DRAFTS_KEY, deleted);
  }
  const map = readLocalDraftsMap();
  map[draft.draftId] = draft;
  writeLocalDraftsMap(map);
}

export async function saveInvoiceDraft(
  draft: InvoiceDraftRecord
): Promise<{ syncedOnline: boolean; error?: string }> {
  const normalizedDraft: InvoiceDraftRecord = {
    ...draft,
    data: normalizeInvoiceData(draft.data),
    updatedAt: draft.updatedAt || new Date().toISOString(),
    createdAt: draft.createdAt || new Date().toISOString(),
  };

  // 1. Immediate synchronous localStorage protection
  saveInvoiceDraftSyncLocal({
    ...normalizedDraft,
    syncStatus: navigator.onLine ? 'synced' : 'pending',
  });

  // 2. IndexedDB persistent draft store
  try {
    const db = await getInvoiceDb();
    await db.put('invoice_drafts', normalizedDraft);
  } catch (err) {
    console.warn('IndexedDB draft save warning:', err);
  }

  // Track pending sync until confirmed online
  const pending = readIdSet(PENDING_DRAFTS_KEY);
  pending.add(normalizedDraft.draftId);
  writeIdSet(PENDING_DRAFTS_KEY, pending);

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { syncedOnline: false };
  }

  // 3. Push to Firestore cloud
  try {
    const { saveInvoiceDraftOnline } = await import('./cloudSync.ts');
    await saveInvoiceDraftOnline(normalizedDraft);
    const updatedPending = readIdSet(PENDING_DRAFTS_KEY);
    updatedPending.delete(normalizedDraft.draftId);
    writeIdSet(PENDING_DRAFTS_KEY, updatedPending);

    // Update local syncStatus badge cleanly
    saveInvoiceDraftSyncLocal({ ...normalizedDraft, syncStatus: 'synced' });
    return { syncedOnline: true };
  } catch (err: any) {
    console.warn('Online sync queued for invoice draft:', err);
    return { syncedOnline: false, error: err?.message || 'Gagal menyinkronkan ke server' };
  }
}

export async function getAllInvoiceDrafts(): Promise<InvoiceDraftRecord[]> {
  const deleted = readIdSet(DELETED_DRAFTS_KEY);
  const byId = new Map<string, InvoiceDraftRecord>();

  const upsertNewer = (rec: InvoiceDraftRecord | undefined | null) => {
    if (!rec || !rec.draftId || deleted.has(rec.draftId)) return;
    if (!hasMeaningfulInvoiceDraftContent(rec.data)) return;
    const prev = byId.get(rec.draftId);
    if (!prev || (rec.updatedAt || '') >= (prev.updatedAt || '')) {
      byId.set(rec.draftId, {
        ...rec,
        data: normalizeInvoiceData(rec.data),
      });
    }
  };

  // 1. Synchronous localStorage snapshot
  Object.values(readLocalDraftsMap()).forEach(upsertNewer);

  // 2. IndexedDB drafts
  try {
    const db = await getInvoiceDb();
    const idbDrafts = (await db.getAll('invoice_drafts')) as InvoiceDraftRecord[];
    idbDrafts.forEach(upsertNewer);
  } catch (err) {
    console.warn('IDB getAllInvoiceDrafts warning:', err);
  }

  // 3. Firestore cloud drafts (when online)
  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const { getAllInvoiceDraftsOnline, deleteInvoiceDraftOnline } = await import('./cloudSync.ts');
      const cloudDrafts = await getAllInvoiceDraftsOnline();
      cloudDrafts.forEach((cd) => {
        if (deleted.has(cd.draftId)) {
          deleteInvoiceDraftOnline(cd.draftId).catch(() => {});
          return;
        }
        upsertNewer(cd);
      });
    } catch (err) {
      console.warn('Cloud getAllInvoiceDrafts warning:', err);
    }
  }

  const merged = Array.from(byId.values()).sort((a, b) =>
    (b.updatedAt || '').localeCompare(a.updatedAt || '')
  );

  // Keep localStorage map aligned with merged drafts
  const mapObj: Record<string, InvoiceDraftRecord> = {};
  merged.forEach((d) => {
    mapObj[d.draftId] = d;
  });
  writeLocalDraftsMap(mapObj);

  return merged;
}

export async function deleteInvoiceDraft(draftId: string): Promise<void> {
  if (!draftId) return;

  const deleted = readIdSet(DELETED_DRAFTS_KEY);
  deleted.add(draftId);
  writeIdSet(DELETED_DRAFTS_KEY, deleted);

  const pending = readIdSet(PENDING_DRAFTS_KEY);
  pending.delete(draftId);
  writeIdSet(PENDING_DRAFTS_KEY, pending);

  const map = readLocalDraftsMap();
  delete map[draftId];
  writeLocalDraftsMap(map);

  try {
    const db = await getInvoiceDb();
    await db.delete('invoice_drafts', draftId);
  } catch (err) {
    console.warn('Failed to delete draft from IDB:', err);
  }

  try {
    const { deleteInvoiceDraftOnline } = await import('./cloudSync.ts');
    await deleteInvoiceDraftOnline(draftId);
    const updatedDeleted = readIdSet(DELETED_DRAFTS_KEY);
    updatedDeleted.delete(draftId);
    writeIdSet(DELETED_DRAFTS_KEY, updatedDeleted);
  } catch (err) {
    console.warn('Online draft delete queued:', err);
  }
}

export async function flushPendingInvoiceDrafts(): Promise<number> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
  const pendingIds = readIdSet(PENDING_DRAFTS_KEY);
  const deletedIds = readIdSet(DELETED_DRAFTS_KEY);

  const { saveInvoiceDraftOnline, deleteInvoiceDraftOnline } = await import('./cloudSync.ts');

  for (const delId of Array.from(deletedIds)) {
    try {
      await deleteInvoiceDraftOnline(delId);
      deletedIds.delete(delId);
    } catch {}
  }
  writeIdSet(DELETED_DRAFTS_KEY, deletedIds);

  if (pendingIds.size === 0) return 0;
  const all = await getAllInvoiceDrafts();
  let flushed = 0;

  for (const id of Array.from(pendingIds)) {
    const draft = all.find((d) => d.draftId === id);
    if (!draft) {
      pendingIds.delete(id);
      continue;
    }
    try {
      await saveInvoiceDraftOnline(draft);
      pendingIds.delete(id);
      saveInvoiceDraftSyncLocal({ ...draft, syncStatus: 'synced' });
      flushed++;
    } catch {}
  }
  writeIdSet(PENDING_DRAFTS_KEY, pendingIds);
  return flushed;
}

export async function getAllInvoices(): Promise<InvoiceData[]> {
  try {
    const { collection, getDocs } = await import('firebase/firestore');
    const { db } = await import('./firebase.ts');
    const snap = await getDocs(collection(db, 'invoices'));
    const idbDb = await getInvoiceDb();

    const pendingIds = readPendingInvoices();
    const localBefore = await idbDb.getAll('invoices');
    const cloudList = snap.empty
      ? []
      : snap.docs.map((d) => normalizeInvoiceData(d.data() as InvoiceData));
    const cloudIds = new Set(cloudList.map((inv) => inv.id));

    const pendingExtras: InvoiceData[] = [];
    for (const loc of localBefore) {
      const normalizedLoc = normalizeInvoiceData(loc);
      if (pendingIds.has(normalizedLoc.id) && !cloudIds.has(normalizedLoc.id)) {
        pendingExtras.push(normalizedLoc);
      } else if (pendingIds.has(normalizedLoc.id) && cloudIds.has(normalizedLoc.id)) {
        pendingIds.delete(normalizedLoc.id);
      }
    }
    writePendingInvoices(pendingIds);

    if (pendingExtras.length > 0) {
      import('./cloudSync.ts')
        .then(({ saveInvoiceOnline }) => {
          pendingExtras.forEach((item) => {
            saveInvoiceOnline(item)
              .then(() => {
                const s = readPendingInvoices();
                s.delete(item.id);
                writePendingInvoices(s);
              })
              .catch(() => {});
          });
        })
        .catch(() => {});
    }

    const merged = [...cloudList, ...pendingExtras].sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );

    const tx = idbDb.transaction('invoices', 'readwrite');
    await tx.store.clear();
    for (const inv of merged) {
      await tx.store.put(inv);
    }
    await tx.done;

    if (typeof window !== 'undefined') {
      localStorage.setItem('MTA_INVOICE_INIT', 'true');
    }
    return merged;
  } catch (e) {
    console.warn('Fallback to local Invoice cache:', e);
  }

  const db = await getInvoiceDb();
  const list = await db.getAll('invoices');

  // Only inject seed invoice on the absolute first launch if never initialized
  if ((!list || list.length === 0) && typeof window !== 'undefined' && !localStorage.getItem('MTA_INVOICE_INIT')) {
    localStorage.setItem('MTA_INVOICE_INIT', 'true');
    await db.put('invoices', SEED_INVOICE);
    return [SEED_INVOICE];
  }

  return (list || [])
    .map((inv) => normalizeInvoiceData(inv as InvoiceData))
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

export async function getInvoiceById(id: string): Promise<InvoiceData | undefined> {
  try {
    const { doc, getDoc } = await import('firebase/firestore');
    const { db } = await import('./firebase.ts');
    const snap = await getDoc(doc(db, 'invoices', id));
    if (snap.exists()) {
      return normalizeInvoiceData(snap.data() as InvoiceData);
    }
  } catch {}
  const db = await getInvoiceDb();
  const found = await db.get('invoices', id);
  return found ? normalizeInvoiceData(found as InvoiceData) : undefined;
}

export async function saveInvoice(invoice: InvoiceData): Promise<void> {
  const normalized = normalizeInvoiceData(
    {
      ...invoice,
      updatedAt: new Date().toISOString(),
      createdAt: invoice.createdAt || new Date().toISOString(),
    },
    { filterEmptyItems: true, filterEmptyTradeIns: true }
  );

  const db = await getInvoiceDb();
  await db.put('invoices', normalized);

  const pending = readPendingInvoices();
  pending.add(normalized.id);
  writePendingInvoices(pending);

  try {
    const { saveInvoiceOnline } = await import('./cloudSync.ts');
    await saveInvoiceOnline(normalized);
    const updatedPending = readPendingInvoices();
    updatedPending.delete(normalized.id);
    writePendingInvoices(updatedPending);
  } catch (err) {
    console.warn('Online sync queued for Invoice:', err);
  }
}

export async function deleteInvoice(id: string): Promise<void> {
  const pending = readPendingInvoices();
  pending.delete(id);
  writePendingInvoices(pending);

  const db = await getInvoiceDb();
  await db.delete('invoices', id);

  try {
    const { deleteInvoiceOnline } = await import('./cloudSync.ts');
    await deleteInvoiceOnline(id);
  } catch (err) {
    console.warn('Online delete queued for Invoice:', err);
  }
}

export function isDuplicateInvoiceNumber(
  invoiceNumber: string,
  existingInvoices: InvoiceData[],
  excludeId?: string
): boolean {
  const needle = (invoiceNumber || '').trim().toLowerCase();
  if (!needle) return false;
  return existingInvoices.some(
    (inv) =>
      inv.id !== excludeId &&
      (inv.invoiceNumber || '').trim().toLowerCase() === needle
  );
}

// Generate new unique invoice number
export function generateNomorInvoiceBaru(seqOrExisting: number | InvoiceData[] = 1): string {
  const romawi = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  const now = new Date();
  const bulanRomawi = romawi[now.getMonth()] || 'XI';
  const tahun = now.getFullYear();

  if (Array.isArray(seqOrExisting)) {
    const existingSet = new Set(
      seqOrExisting.map((inv) => (inv.invoiceNumber || '').trim().toLowerCase())
    );
    let seq = 1;
    while (seq <= 9999) {
      const candidate = `INV/${String(seq).padStart(3, '0')}/${bulanRomawi}/${tahun}`;
      if (!existingSet.has(candidate.toLowerCase())) {
        return candidate;
      }
      seq++;
    }
    return `INV/${String(Date.now()).slice(-3)}/${bulanRomawi}/${tahun}`;
  }

  const padded = String(seqOrExisting).padStart(3, '0');
  return `INV/${padded}/${bulanRomawi}/${tahun}`;
}
