import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Plus,
  Trash2,
  Save,
  Eye,
  ArrowLeft,
  Sparkles,
  Pencil,
  Check,
  X,
  Cloud,
  CloudOff,
  Loader2,
  AlertTriangle,
  Percent,
  Banknote,
  RefreshCw,
} from 'lucide-react';
import type {
  InvoiceData,
  InvoiceDiscountType,
  InvoiceDraftRecord,
  InvoiceItem,
  InvoiceItemCategory,
  InvoiceTradeInItem,
} from '../../types/invoice.ts';
import type { CompanySettings, Customer, LetterData } from '../../types/index.ts';
import type { PurchaseOrderData } from '../../types/po.ts';
import {
  generateNomorInvoiceBaru,
  saveInvoiceDraft,
  saveInvoiceDraftSyncLocal,
  deleteInvoiceDraft,
  flushPendingInvoiceDrafts,
  isDuplicateInvoiceNumber,
} from '../../services/invoiceDb.ts';
import { formatNumberIndo } from '../../services/pdfGenerator.ts';
import { getAllPurchaseOrders } from '../../services/poDb.ts';
import {
  calculateInvoiceTotals,
  normalizeInvoiceItems,
  normalizeTradeInItems,
  sanitizePositiveNumber,
  hasMeaningfulInvoiceDraftContent,
} from '../../utils/invoiceCalculations.ts';
import { formatSentenceCase } from '../../utils/textFormat.ts';

type DraftSaveState = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

interface FormInvoiceProps {
  initialInvoice?: InvoiceData | null;
  initialDraft?: InvoiceDraftRecord | null;
  existingInvoices?: InvoiceData[];
  settings: CompanySettings;
  customers: Customer[];
  letters: LetterData[];
  onSave: (invoice: InvoiceData, associatedDraftId?: string) => Promise<void>;
  onPreview: (invoice: InvoiceData) => void;
  onBack: () => void;
  onDraftChanged?: () => void;
  onRegisterLeaveGuard?: (guard: ((proceed: () => void) => void) | null) => void;
  onRegisterReferensiSync?: (updater: ((val: string) => void) | null) => void;
  onToast: (msg: string) => void;
}

const createEmptyItem = (category: InvoiceItemCategory): InvoiceItem => ({
  id: `item-${category}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  category,
  description: '',
  qty: 1,
  satuan: category === 'A' ? 'unit' : 'paket',
  price: 0,
  total: 0,
});

const createEmptyTradeIn = (): InvoiceTradeInItem => ({
  id: `ti-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  name: '',
  qty: 1,
  satuan: 'unit',
  price: 0,
  value: 0,
});

export const FormInvoice: React.FC<FormInvoiceProps> = ({
  initialInvoice,
  initialDraft,
  existingInvoices = [],
  settings,
  customers,
  letters,
  onSave,
  onPreview,
  onBack,
  onDraftChanged,
  onRegisterLeaveGuard,
  onRegisterReferensiSync,
  onToast,
}) => {
  const todayStr = new Date().toISOString().slice(0, 10);

  // Determine whether editing an existing persisted invoice
  const editingInvoiceId = useMemo(() => {
    if (initialDraft?.editingInvoiceId) return initialDraft.editingInvoiceId;
    if (initialInvoice && existingInvoices.some((inv) => inv.id === initialInvoice.id)) {
      return initialInvoice.id;
    }
    return null;
  }, [initialDraft?.editingInvoiceId, initialInvoice, existingInvoices]);

  const isEditingExisting = Boolean(editingInvoiceId);

  // Stable unique draft ID (strictly ^[a-zA-Z0-9_-]+$)
  const draftIdRef = useRef<string>(
    initialDraft?.draftId ||
      (editingInvoiceId
        ? `draft_edit_${editingInvoiceId.replace(/[^a-zA-Z0-9_-]/g, '_')}`
        : `draft_inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
  );

  // Stable final invoice ID when saving
  const invoiceIdRef = useRef<string>(
    editingInvoiceId ||
      initialDraft?.data?.id ||
      initialInvoice?.id ||
      `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  );

  const seed: Partial<InvoiceData> | null = initialDraft?.data || initialInvoice || null;
  const isPreloadedConversion = Boolean(
    !initialDraft && initialInvoice && !existingInvoices.some((i) => i.id === initialInvoice.id)
  );

  // Form States
  const [invoiceNumber, setInvoiceNumber] = useState(
    seed?.invoiceNumber || generateNomorInvoiceBaru(existingInvoices)
  );
  const [invoiceDate, setInvoiceDate] = useState(seed?.invoiceDate || todayStr);
  const [nomorPo, setNomorPo] = useState(seed?.nomorPo || '');
  const [referensiPesanan, setReferensiPesanan] = useState(seed?.referensiPesanan || '');

  // Kepada (Klien)
  const [companyName, setCompanyName] = useState(seed?.companyName || '');
  const [recipientName, setRecipientName] = useState(seed?.recipientName || '');
  const [address, setAddress] = useState(seed?.address || '');

  // Items (Normalized into Kategori A & B)
  const [items, setItems] = useState<InvoiceItem[]>(() => {
    const normalized = normalizeInvoiceItems(seed?.items);
    if (normalized.length > 0) return normalized;
    return [createEmptyItem('A')];
  });

  // Item Edit Modal State (optional focused modal for editing item comfortably)
  const [editingModalItem, setEditingModalItem] = useState<InvoiceItem | null>(null);

  // Discount State
  const [discountActive, setDiscountActive] = useState<boolean>(
    Boolean(seed?.discountActive && ((seed?.discountValue || 0) > 0 || (seed?.discountAmount || 0) > 0))
  );
  const [discountType, setDiscountType] = useState<InvoiceDiscountType>(
    seed?.discountType === 'percent' ? 'percent' : 'nominal'
  );
  const [discountValue, setDiscountValue] = useState<number>(
    sanitizePositiveNumber(seed?.discountValue, seed?.discountType === 'percent')
  );

  // Multiple Trade In State
  const [tradeInItems, setTradeInItems] = useState<InvoiceTradeInItem[]>(() =>
    seed ? normalizeTradeInItems(seed) : []
  );

  // Down Payment (DP) State
  const [dpActive, setDpActive] = useState<boolean>(
    Boolean(seed?.dpActive && ((seed?.dpValue || 0) > 0 || (seed?.dpAmount || 0) > 0))
  );
  const [dpType, setDpType] = useState<InvoiceDiscountType>(
    seed?.dpType === 'percent' ? 'percent' : 'nominal'
  );
  const [dpValue, setDpValue] = useState<number>(
    sanitizePositiveNumber(seed?.dpValue, seed?.dpType === 'percent')
  );

  // Status
  const [status, setStatus] = useState<'Belum Lunas' | 'Lunas' | 'Draft'>(
    seed?.status || 'Belum Lunas'
  );

  const [isSaving, setIsSaving] = useState(false);
  const [savedPos, setSavedPos] = useState<PurchaseOrderData[]>([]);

  // Autosave & Leave Guard States
  const [draftSaveState, setDraftSaveState] = useState<DraftSaveState>(() => {
    if (initialDraft) {
      return initialDraft.syncStatus === 'pending' || !navigator.onLine ? 'offline' : 'saved';
    }
    return 'idle';
  });
  const [draftLastSavedAt, setDraftLastSavedAt] = useState<string | null>(
    initialDraft?.updatedAt || null
  );
  const [draftErrorMsg, setDraftErrorMsg] = useState<string>('');
  const [isDirty, setIsDirty] = useState<boolean>(Boolean(initialDraft || isPreloadedConversion));
  const [pendingLeaveAction, setPendingLeaveAction] = useState<(() => void) | null>(null);
  const [isSavingDraftAndLeaving, setIsSavingDraftAndLeaving] = useState(false);

  const isDoneRef = useRef(false);
  const hasUserModifiedRef = useRef<boolean>(Boolean(initialDraft || isPreloadedConversion));
  const isDirtyRef = useRef<boolean>(isDirty);
  isDirtyRef.current = isDirty;

  // Load saved POs
  useEffect(() => {
    getAllPurchaseOrders().then((list) => {
      if (list && list.length > 0) setSavedPos(list);
    });
  }, []);

  // Derived Totals via Single Source of Truth
  const calc = useMemo(
    () =>
      calculateInvoiceTotals({
        items,
        discountActive,
        discountType,
        discountValue,
        dpActive,
        dpType,
        dpValue,
        tradeInItems,
        tradeInActive: tradeInItems.length > 0,
        ppnActive: false,
        ppnPercent: 11,
      }),
    [items, discountActive, discountType, discountValue, dpActive, dpType, dpValue, tradeInItems]
  );

  const itemsA = calc.itemsA;
  const itemsB = calc.itemsB;

  const isDuplicateNum = useMemo(
    () => isDuplicateInvoiceNumber(invoiceNumber, existingInvoices, editingInvoiceId || undefined),
    [invoiceNumber, existingInvoices, editingInvoiceId]
  );

  const markModified = useCallback(() => {
    hasUserModifiedRef.current = true;
    setIsDirty(true);
  }, []);

  useEffect(() => {
    onRegisterReferensiSync?.((val: string) => {
      hasUserModifiedRef.current = true;
      setIsDirty(true);
      setReferensiPesanan(val);
    });
    return () => {
      onRegisterReferensiSync?.(null);
    };
  }, [onRegisterReferensiSync]);

  // Build normalized InvoiceData object
  const buildCurrentInvoiceObject = useCallback(
    (forDraft = false): InvoiceData => {
      const filteredItems = forDraft
        ? items
        : items.filter((it) => it.description.trim().length > 0);
      const filteredTradeIns = forDraft
        ? tradeInItems
        : tradeInItems.filter(
            (ti) => ti.name.trim().length > 0 || ti.value > 0 || (ti.price || 0) > 0
          );

      const finalCalc = calculateInvoiceTotals({
        items: filteredItems,
        discountActive,
        discountType,
        discountValue,
        dpActive,
        dpType,
        dpValue,
        tradeInItems: filteredTradeIns,
        tradeInActive: filteredTradeIns.length > 0,
        ppnActive: false,
        ppnPercent: 11,
      });

      const firstTradeInName =
        finalCalc.tradeInItems.length === 1
          ? finalCalc.tradeInItems[0].name || 'Trade In Barang Bekas'
          : finalCalc.tradeInItems.length > 1
          ? `Trade In (${finalCalc.tradeInItems.length} barang)`
          : '';

      return {
        id: invoiceIdRef.current,
        invoiceNumber: forDraft ? invoiceNumber : invoiceNumber.trim(),
        invoiceDate,
        nomorPo: forDraft ? nomorPo : nomorPo.trim(),
        referensiPesanan: forDraft ? referensiPesanan : referensiPesanan.trim(),
        companyName: forDraft ? companyName : companyName.trim(),
        recipientName: forDraft ? recipientName : recipientName.trim(),
        address: forDraft ? address : address.trim(),
        items: [...finalCalc.itemsA, ...finalCalc.itemsB],
        subtotalA: finalCalc.subtotalA,
        subtotalB: finalCalc.subtotalB,
        subtotal: finalCalc.subtotal,
        discountActive: finalCalc.discountActive,
        discountType: finalCalc.discountType,
        discountValue: finalCalc.discountValue,
        discountAmount: finalCalc.discountAmount,
        afterDiscount: finalCalc.afterDiscount,
        dpActive: finalCalc.dpActive,
        dpType: finalCalc.dpType,
        dpValue: finalCalc.dpValue,
        dpAmount: finalCalc.dpAmount,
        tradeInActive: finalCalc.tradeInItems.length > 0 && finalCalc.totalTradeIn > 0,
        tradeInName: firstTradeInName,
        tradeInValue: finalCalc.totalTradeIn,
        tradeInItems: finalCalc.tradeInItems,
        totalTradeIn: finalCalc.totalTradeIn,
        ppnActive: false,
        ppnPercent: 11,
        total: finalCalc.grandTotal,
        terbilang: finalCalc.terbilang,
        bankName: (settings.bankName || initialInvoice?.bankName || 'Mandiri').trim(),
        bankAccountName: (
          settings.bankAccountName ||
          initialInvoice?.bankAccountName ||
          'CV. MULIA TEKHNIK ABADI'
        ).trim(),
        bankAccountNumber: (
          settings.bankAccountNumber ||
          initialInvoice?.bankAccountNumber ||
          '167-00-0529426-8'
        ).trim(),
        signatoryName: settings.signatoryName || 'MUHAMAD RIDHO',
        status,
        draftId: draftIdRef.current,
        createdAt:
          initialInvoice?.createdAt ||
          initialDraft?.createdAt ||
          new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    },
    [
      items,
      tradeInItems,
      discountActive,
      discountType,
      discountValue,
      dpActive,
      dpType,
      dpValue,
      invoiceNumber,
      invoiceDate,
      nomorPo,
      referensiPesanan,
      companyName,
      recipientName,
      address,
      settings,
      initialInvoice,
      initialDraft?.createdAt,
      status,
    ]
  );

  const buildCurrentDraftRecord = useCallback((): InvoiceDraftRecord => {
    const nowIso = new Date().toISOString();
    return {
      draftId: draftIdRef.current,
      editingInvoiceId: editingInvoiceId,
      data: buildCurrentInvoiceObject(true),
      createdAt: initialDraft?.createdAt || nowIso,
      updatedAt: nowIso,
    };
  }, [buildCurrentInvoiceObject, editingInvoiceId, initialDraft?.createdAt]);

  const draftRecordRef = useRef(buildCurrentDraftRecord);
  draftRecordRef.current = buildCurrentDraftRecord;

  const persistDraftNow = useCallback(async (showOfflineToast = false): Promise<boolean> => {
    if (isDoneRef.current) return true;
    const record = draftRecordRef.current();
    if (!hasMeaningfulInvoiceDraftContent(record.data)) {
      return true;
    }

    setDraftSaveState('saving');
    setDraftErrorMsg('');
    try {
      const res = await saveInvoiceDraft(record);
      setDraftLastSavedAt(record.updatedAt);
      if (res.syncedOnline) {
        setDraftSaveState('saved');
      } else if (res.error && navigator.onLine) {
        setDraftSaveState('error');
        setDraftErrorMsg(res.error);
      } else {
        setDraftSaveState('offline');
        if (showOfflineToast) {
          onToast('Offline - Draft tersimpan aman di perangkat');
        }
      }
      onDraftChanged?.();
      return true;
    } catch (err: any) {
      setDraftSaveState('error');
      setDraftErrorMsg(err?.message || 'Gagal menyimpan draft');
      return false;
    }
  }, [onDraftChanged, onToast]);

  // Debounced Autosave on any form change
  useEffect(() => {
    if (isDoneRef.current) return;
    if (!hasUserModifiedRef.current) return;

    const record = draftRecordRef.current();
    if (!hasMeaningfulInvoiceDraftContent(record.data)) {
      return;
    }

    // Immediate synchronous local protection so tab close / crash never loses keystrokes
    saveInvoiceDraftSyncLocal({
      ...record,
      syncStatus: navigator.onLine ? 'synced' : 'pending',
    });

    setDraftSaveState(navigator.onLine ? 'saving' : 'offline');

    const timer = setTimeout(() => {
      persistDraftNow(false);
    }, 650);

    return () => clearTimeout(timer);
  }, [
    invoiceNumber,
    invoiceDate,
    nomorPo,
    referensiPesanan,
    companyName,
    recipientName,
    address,
    items,
    discountActive,
    discountType,
    discountValue,
    dpActive,
    dpType,
    dpValue,
    tradeInItems,
    status,
    persistDraftNow,
  ]);

  // Browser crash / background / offline-online recovery listeners
  useEffect(() => {
    const syncBackupOnly = () => {
      if (isDoneRef.current || !hasUserModifiedRef.current) return;
      const rec = draftRecordRef.current();
      if (hasMeaningfulInvoiceDraftContent(rec.data)) {
        saveInvoiceDraftSyncLocal({
          ...rec,
          syncStatus: navigator.onLine ? 'synced' : 'pending',
        });
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      syncBackupOnly();
      if (!isDoneRef.current && isDirtyRef.current && hasMeaningfulInvoiceDraftContent(draftRecordRef.current().data)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        syncBackupOnly();
        if (!isDoneRef.current && hasUserModifiedRef.current) {
          persistDraftNow(false);
        }
      }
    };

    const handleOnline = async () => {
      if (isDoneRef.current) return;
      const flushed = await flushPendingInvoiceDrafts();
      if (hasUserModifiedRef.current) {
        await persistDraftNow(false);
      } else if (flushed > 0) {
        setDraftSaveState('saved');
        onDraftChanged?.();
      }
    };

    const handleOffline = () => {
      if (hasUserModifiedRef.current) {
        syncBackupOnly();
        setDraftSaveState('offline');
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', syncBackupOnly);
    window.addEventListener('blur', syncBackupOnly);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', syncBackupOnly);
      window.removeEventListener('blur', syncBackupOnly);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [persistDraftNow, onDraftChanged]);

  // Register navigation leave guard with InvoiceModule & App
  const requestLeaveWithGuard = useCallback(
    (proceed: () => void) => {
      if (
        isDoneRef.current ||
        !isDirtyRef.current ||
        !hasMeaningfulInvoiceDraftContent(draftRecordRef.current().data)
      ) {
        proceed();
        return;
      }
      setPendingLeaveAction(() => proceed);
    },
    []
  );

  useEffect(() => {
    onRegisterLeaveGuard?.(requestLeaveWithGuard);
    return () => {
      onRegisterLeaveGuard?.(null);
    };
  }, [onRegisterLeaveGuard, requestLeaveWithGuard]);

  // Leave Dialog Actions
  const handleStayOnPage = () => {
    setPendingLeaveAction(null);
  };

  const handleSaveDraftAndExit = async () => {
    setIsSavingDraftAndLeaving(true);
    await persistDraftNow(true);
    setIsSavingDraftAndLeaving(false);
    isDoneRef.current = true;
    const action = pendingLeaveAction;
    setPendingLeaveAction(null);
    onToast('Draft invoice berhasil disimpan dan dapat dilanjutkan kapan saja');
    action?.();
  };

  const handleExitWithoutSaving = async () => {
    isDoneRef.current = true;
    // Only discard the draft created in this unsaved session when user explicitly chooses "Keluar Tanpa Menyimpan"
    if (!initialDraft) {
      await deleteInvoiceDraft(draftIdRef.current).catch(() => {});
      onDraftChanged?.();
    }
    const action = pendingLeaveAction;
    setPendingLeaveAction(null);
    action?.();
  };

  // ==================== ITEM HANDLERS (KATEGORI A & B) ====================
  const handleAddItemCategory = (category: InvoiceItemCategory) => {
    markModified();
    const nextItem = createEmptyItem(category);
    setItems((prev) => normalizeInvoiceItems([...prev, nextItem]));
  };

  const handleItemChange = (
    id: string,
    field: 'description' | 'qty' | 'satuan' | 'price',
    rawVal: string | number
  ) => {
    markModified();
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const updated = { ...it };
        if (field === 'description') {
          updated.description = String(rawVal);
        } else if (field === 'satuan') {
          updated.satuan = String(rawVal);
        } else if (field === 'qty') {
          updated.qty = sanitizePositiveNumber(rawVal, true);
        } else if (field === 'price') {
          updated.price = sanitizePositiveNumber(rawVal, false);
        }
        updated.total = Math.round((Number(updated.qty) || 0) * (Number(updated.price) || 0));
        return updated;
      })
    );
  };

  const handleRemoveItem = (id: string) => {
    markModified();
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleApplyModalItemEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingModalItem) return;
    markModified();
    const qty = sanitizePositiveNumber(editingModalItem.qty, true);
    const price = sanitizePositiveNumber(editingModalItem.price, false);
    const cleaned: InvoiceItem = {
      ...editingModalItem,
      description: formatSentenceCase(editingModalItem.description),
      satuan: formatSentenceCase(editingModalItem.satuan || 'Unit') || 'Unit',
      qty,
      price,
      total: Math.round(qty * price),
    };
    setItems((prev) => prev.map((it) => (it.id === cleaned.id ? cleaned : it)));
    setEditingModalItem(null);
  };

  // ==================== TRADE IN HANDLERS (MULTIPLE) ====================
  const handleAddTradeIn = () => {
    markModified();
    const newItem = createEmptyTradeIn();
    setTradeInItems((prev) => [...prev, newItem]);
  };

  const handleTradeInChange = (
    id: string,
    field: 'name' | 'qty' | 'satuan' | 'price',
    rawVal: string | number
  ) => {
    markModified();
    setTradeInItems((prev) =>
      prev.map((ti) => {
        if (ti.id !== id) return ti;
        const updated: InvoiceTradeInItem = { ...ti };
        if (field === 'name') {
          updated.name = String(rawVal);
        } else if (field === 'satuan') {
          updated.satuan = String(rawVal);
        } else if (field === 'qty') {
          updated.qty = sanitizePositiveNumber(rawVal, true);
        } else if (field === 'price') {
          updated.price = sanitizePositiveNumber(rawVal, false);
        }
        updated.value = Math.round((Number(updated.qty ?? 1) || 0) * (Number(updated.price ?? 0) || 0));
        return updated;
      })
    );
  };

  const handleRemoveTradeIn = (id: string) => {
    markModified();
    setTradeInItems((prev) => prev.filter((ti) => ti.id !== id));
  };

  // ==================== IMPORT HANDLERS ====================
  const applyPoToInvoice = (po: PurchaseOrderData, overwriteExisting = true) => {
    markModified();
    setNomorPo(po.nomorPo || '');
    if (po.buyerCompany && (overwriteExisting || !companyName)) {
      setCompanyName(po.buyerCompany);
    }
    if ((po.buyerAddress || po.deliveryAddress) && (overwriteExisting || !address)) {
      setAddress(po.buyerAddress || po.deliveryAddress || '');
    }
    if (po.picName && (overwriteExisting || !recipientName)) {
      setRecipientName(po.picName);
    }
    if (po.items && po.items.length > 0) {
      const hasOnlyEmptyRow =
        items.length <= 1 && !(items[0]?.description || '').trim() && (items[0]?.price || 0) === 0;
      if (overwriteExisting || hasOnlyEmptyRow) {
        setItems(
          po.items.map((it, idx) => {
            const name = (it.itemName || '').trim();
            const spec = (it.itemSpec || '').trim();
            const description =
              spec && name && !name.toLowerCase().includes(spec.toLowerCase())
                ? `${name} ${spec}`
                : name || spec;
            const qty = sanitizePositiveNumber(it.qty || 1, true);
            const price = sanitizePositiveNumber(it.unitPrice || 0, false);
            return {
              id: `inv-po-${Date.now()}-${idx}`,
              category: 'A',
              description,
              qty,
              satuan: it.satuan || 'unit',
              price,
              total: Math.round(qty * price),
            };
          })
        );
      }
    }
  };

  const handleSelectPo = (poNum: string) => {
    markModified();
    setNomorPo(poNum);
    const matchedPo = savedPos.find(
      (p) => (p.nomorPo || '').toLowerCase() === poNum.trim().toLowerCase()
    );
    if (matchedPo) {
      applyPoToInvoice(matchedPo, false);
      onToast(`Data & tabel item PO ${matchedPo.nomorPo} dimuat`);
    }
  };

  const handleImportFromPoSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const poId = e.target.value;
    if (!poId) return;
    const matchedPo = savedPos.find((p) => p.id === poId);
    if (matchedPo) {
      applyPoToInvoice(matchedPo, true);
      onToast(`Data PO ${matchedPo.nomorPo} ditarik ke Invoice`);
    }
    e.target.value = '';
  };

  const handleSelectCustomer = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const custId = e.target.value;
    if (!custId) return;
    const cust = customers.find((c) => c.id === custId);
    if (cust) {
      markModified();
      const displayTarget = cust.companyName?.trim() || cust.recipientName?.trim() || '';
      setCompanyName(displayTarget);
      setRecipientName(cust.recipientName || '');
      setAddress(cust.address || '');
      onToast(`Data ${displayTarget} disalin`);
    }
    e.target.value = '';
  };

  const handleImportFromLetter = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const letterId = e.target.value;
    if (!letterId) return;
    const letter = letters.find((l) => l.id === letterId);
    if (letter) {
      markModified();
      setCompanyName(letter.companyName?.trim() || letter.recipientName?.trim() || '');
      setRecipientName(letter.recipientName || '');
      setAddress(letter.address || '');
      if (letter.subject && !nomorPo) {
        setNomorPo(letter.subject);
      }
      if (letter.items && letter.items.length > 0) {
        setItems(
          letter.items.map((it, idx) => {
            const qty = sanitizePositiveNumber(it.qty, true);
            const price = sanitizePositiveNumber(it.price, false);
            return {
              id: `inv-imp-${Date.now()}-${idx}`,
              category: 'A',
              description: it.description,
              qty,
              satuan: it.satuan || 'unit',
              price,
              total: Math.round(qty * price),
            };
          })
        );
      }
      if (letter.tradeInActive && letter.tradeIn) {
        const tiQty = sanitizePositiveNumber(letter.tradeIn.qty || 1, true) || 1;
        const tiPrice = sanitizePositiveNumber(
          letter.tradeIn.unitValue || letter.tradeIn.totalValue || 0,
          false
        );
        const tiTotal =
          sanitizePositiveNumber(letter.tradeIn.totalValue || 0, false) ||
          Math.round(tiQty * tiPrice);
        setTradeInItems([
          {
            id: `ti-imp-${Date.now()}`,
            name: letter.tradeIn.name || letter.tradeIn.description || 'Trade In Barang Bekas',
            qty: tiQty,
            satuan: 'unit',
            price: tiPrice || tiTotal,
            value: tiTotal,
          },
        ]);
      }
      onToast(`Data dari ${letter.letterNumber} disalin`);
    }
    e.target.value = '';
  };

  // ==================== FINAL SAVE HANDLER ====================
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceNumber.trim()) {
      onToast('Nomor invoice wajib diisi');
      return;
    }
    if (isDuplicateNum) {
      onToast(`Nomor invoice "${invoiceNumber.trim()}" sudah dipakai invoice lain!`);
      return;
    }
    if (!companyName.trim()) {
      onToast('Nama PT klien wajib diisi');
      return;
    }
    const validCount = calc.validItemsA.length + calc.validItemsB.length;
    if (validCount === 0) {
      onToast('Masukkan minimal 1 item barang/jasa dengan deskripsi yang jelas');
      return;
    }

    try {
      setIsSaving(true);
      const toSave = buildCurrentInvoiceObject(false);
      isDoneRef.current = true;
      await onSave(toSave, draftIdRef.current);
      setIsDirty(false);
    } catch (err: any) {
      isDoneRef.current = false;
      onToast('Gagal menyimpan invoice: ' + (err?.message || ''));
    } finally {
      setIsSaving(false);
    }
  };

  const hasBothCategories = itemsA.length > 0 && itemsB.length > 0;

  // Render editable rows matching reference image structure
  const renderEditableItemRows = (groupItems: InvoiceItem[], categoryHint: InvoiceItemCategory) =>
    groupItems.map((item, idx) => (
      <tr key={item.id} className="border-b border-slate-200 hover:bg-blue-50/20 transition">
        <td className="p-2 border-r border-slate-200 text-center align-middle font-extrabold text-slate-700 w-14">
          {idx + 1}
        </td>
        <td className="p-1.5 border-r border-slate-200 align-top min-w-[220px]">
          <textarea
            rows={2}
            value={item.description}
            onChange={(e) => handleItemChange(item.id, 'description', e.target.value)}
            onBlur={(e) =>
              handleItemChange(item.id, 'description', formatSentenceCase(e.target.value))
            }
            placeholder={
              categoryHint === 'A'
                ? 'Nama barang / material (Contoh: AC Split Daikin 1 PK)'
                : 'Nama jasa / pekerjaan (Contoh: Jasa Pemasangan & Instalasi)'
            }
            className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-medium text-xs focus:outline-none focus:ring-2 focus:ring-blue-600 resize-y min-h-[38px]"
          />
        </td>
        <td className="p-1.5 border-r border-slate-200 align-top w-20">
          <input
            type="number"
            min={0}
            step="any"
            value={item.qty}
            onChange={(e) => handleItemChange(item.id, 'qty', e.target.value)}
            className="w-full px-1.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-center focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </td>
        <td className="p-1.5 border-r border-slate-200 align-top w-24">
          <input
            type="text"
            value={item.satuan}
            onChange={(e) => handleItemChange(item.id, 'satuan', e.target.value)}
            onBlur={(e) =>
              handleItemChange(item.id, 'satuan', formatSentenceCase(e.target.value || 'Unit'))
            }
            placeholder="Unit"
            className="w-full px-1.5 py-1.5 rounded-lg border border-slate-300 bg-white text-center focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </td>
        <td className="p-1.5 border-r border-slate-200 align-top w-32">
          <input
            type="number"
            min={0}
            value={item.price}
            onChange={(e) => handleItemChange(item.id, 'price', e.target.value)}
            className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-right focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </td>
        <td className="p-2 border-r border-slate-200 align-middle text-right font-mono font-bold text-slate-900 w-32 whitespace-nowrap">
          Rp {formatNumberIndo(item.total)}
        </td>
        <td className="p-1.5 align-middle text-center w-20">
          <div className="flex items-center justify-center gap-1">
            <button
              type="button"
              onClick={() => setEditingModalItem({ ...item })}
              className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg border border-blue-200 transition"
              title="Edit Item"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleRemoveItem(item.id)}
              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg border border-rose-200 transition"
              title="Hapus Item"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </td>
      </tr>
    ));

  const renderCategorySection = (
    category: InvoiceItemCategory,
    title: string,
    groupItems: InvoiceItem[],
    subtotalVal: number
  ) => (
    <>
      <tr className="border-b border-slate-300 bg-slate-100 font-extrabold text-slate-900">
        <td className="p-2.5 border-r border-slate-300 text-center text-[#0b223d] text-sm">
          {category}
        </td>
        <td colSpan={5} className="p-2.5 border-r border-slate-300"></td>
        <td className="p-2 text-center">
          <button
            type="button"
            onClick={() => handleAddItemCategory(category)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-bold text-[10px]"
            title={`Tambah Item ${category}`}
          >
            <Plus className="w-3 h-3" />
            <span>{category}</span>
          </button>
        </td>
      </tr>
      {renderEditableItemRows(groupItems, category)}
      <tr className="border-b-2 border-slate-300 bg-slate-50">
        <td colSpan={4} className="p-2 border-r border-slate-200">
          <button
            type="button"
            onClick={() => handleAddItemCategory(category)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold text-xs shadow-2xs transition active:scale-95 ${
              category === 'A'
                ? 'bg-blue-600 hover:bg-blue-700 text-white'
                : 'bg-[#0b223d] hover:bg-blue-900 text-white'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah Item {category}</span>
          </button>
        </td>
        <td className="p-2 border-r border-slate-200 text-right font-bold text-slate-700 whitespace-nowrap">
          Subtotal {title}:
        </td>
        <td className="p-2 border-r border-slate-200 text-right font-mono font-extrabold text-blue-950 whitespace-nowrap">
          Rp {formatNumberIndo(subtotalVal)}
        </td>
        <td className="p-2 text-center text-[10px] text-slate-400 font-semibold">
          {groupItems.length} item
        </td>
      </tr>
    </>
  );

  return (
    <div className="w-full max-w-5xl mx-auto px-2.5 sm:px-4 py-3.5 pb-28 space-y-3">
      {/* TOP HEADER BAR WITH REAL AUTOSAVE STATUS */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-xl p-3 shadow-xs border border-slate-200 sticky top-12 sm:top-13 z-20">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => requestLeaveWithGuard(onBack)}
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition shrink-0"
            title="Kembali"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-[#0b223d] truncate">
              {isEditingExisting
                ? `Edit Invoice: ${initialInvoice?.invoiceNumber || invoiceNumber}`
                : initialDraft
                ? 'Lanjutkan Draft Invoice'
                : 'Buat Invoice Baru'}
            </h2>
            <div className="flex items-center gap-1.5 text-[11px] mt-0.5">
              {draftSaveState === 'saving' && (
                <span className="inline-flex items-center gap-1 text-blue-700 font-semibold">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Menyimpan...
                </span>
              )}
              {draftSaveState === 'saved' && (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                  <Cloud className="w-3 h-3" />
                  Tersimpan Otomatis
                  {draftLastSavedAt &&
                    ` (${new Date(draftLastSavedAt).toLocaleTimeString('id-ID', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })})`}
                </span>
              )}
              {draftSaveState === 'offline' && (
                <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                  <CloudOff className="w-3 h-3" />
                  Offline - Draft Tersimpan di Perangkat
                </span>
              )}
              {draftSaveState === 'error' && (
                <button
                  type="button"
                  onClick={() => persistDraftNow(true)}
                  className="inline-flex items-center gap-1 text-rose-700 font-bold underline hover:text-rose-900"
                  title={draftErrorMsg}
                >
                  <RefreshCw className="w-3 h-3" />
                  Gagal Menyimpan - Coba Lagi
                </button>
              )}
              {draftSaveState === 'idle' && (
                <span className="text-slate-400 font-medium">
                  Proteksi Autosave Aktif
                </span>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onPreview(buildCurrentInvoiceObject(false))}
          className="flex items-center gap-1 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-lg active:scale-95 shrink-0"
        >
          <Eye className="w-3.5 h-3.5 text-sky-400" />
          <span>Preview</span>
        </button>
      </div>

      <form onSubmit={handleSave} className="space-y-3 text-xs">
        {/* FAST IMPORT BAR */}
        <div className="bg-gradient-to-r from-blue-900 to-sky-900 text-white rounded-xl p-2.5 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
            <h4 className="font-bold text-xs">Impor Cepat</h4>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {savedPos.length > 0 && (
              <select
                onChange={handleImportFromPoSelect}
                className="w-full sm:w-auto px-2.5 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-300/40 text-white text-xs font-semibold focus:outline-none cursor-pointer"
                defaultValue=""
              >
                <option value="" disabled className="text-slate-900">
                  Dari Upload PO...
                </option>
                {savedPos.map((po) => (
                  <option key={po.id} value={po.id} className="text-slate-900">
                    {po.nomorPo} — {po.buyerCompany} ({po.items?.length || 0} item)
                  </option>
                ))}
              </select>
            )}

            {letters.length > 0 && (
              <select
                onChange={handleImportFromLetter}
                className="w-full sm:w-auto px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold focus:outline-none cursor-pointer"
                defaultValue=""
              >
                <option value="" disabled className="text-slate-900">
                  Dari Surat Penawaran...
                </option>
                {letters.map((l) => (
                  <option key={l.id} value={l.id} className="text-slate-900">
                    {l.letterNumber} — {l.companyName?.trim() || l.recipientName?.trim() || '-'}
                  </option>
                ))}
              </select>
            )}

            {customers.length > 0 && (
              <select
                onChange={handleSelectCustomer}
                className="w-full sm:w-auto px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold focus:outline-none cursor-pointer"
                defaultValue=""
              >
                <option value="" disabled className="text-slate-900">
                  Dari Pelanggan...
                </option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id} className="text-slate-900">
                    {c.companyName?.trim() || c.recipientName?.trim() || '-'}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* SECTION 1: IDENTITAS INVOICE */}
        <div className="bg-white rounded-xl p-3 sm:p-4 shadow-xs border border-slate-200 space-y-2.5">
          <h3 className="text-xs font-bold text-[#0b223d] uppercase tracking-wider flex items-center gap-1.5">
            <span className="w-1.5 h-3 rounded-full bg-blue-600"></span>
            Identitas Invoice
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Nomor Invoice <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={invoiceNumber}
                onChange={(e) => {
                  markModified();
                  setInvoiceNumber(e.target.value);
                }}
                placeholder="INV/001/XI/2026"
                className={`w-full px-2.5 py-1.5 rounded-lg border font-bold font-mono ${
                  isDuplicateNum
                    ? 'border-rose-500 bg-rose-50 text-rose-900'
                    : 'border-blue-300 bg-blue-50/30 text-blue-950'
                }`}
              />
              {isDuplicateNum && (
                <p className="text-[10px] text-rose-600 font-bold mt-1 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  Nomor invoice sudah terdaftar! Gunakan nomor lain.
                </p>
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Tanggal <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                required
                value={invoiceDate}
                onChange={(e) => {
                  markModified();
                  setInvoiceDate(e.target.value);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50/50 font-medium"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-semibold text-slate-700">
                  Nomor PO (Referensi Pesanan)
                </label>
                {savedPos.length > 0 && (
                  <span className="text-[10px] text-blue-600 font-medium">
                    {savedPos.length} PO di Cloud
                  </span>
                )}
              </div>
              <input
                type="text"
                list="saved-po-list-invoice"
                value={nomorPo}
                onChange={(e) => handleSelectPo(e.target.value)}
                placeholder="Pilih atau ketik Nomor PO..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50/50 font-bold font-mono text-xs md:text-sm"
              />
              <datalist id="saved-po-list-invoice">
                {savedPos.map((p) => (
                  <option
                    key={p.id}
                    value={p.nomorPo}
                    label={`${p.buyerCompany} (${new Intl.NumberFormat('id-ID', {
                      style: 'currency',
                      currency: 'IDR',
                      maximumFractionDigits: 0,
                    }).format(p.grandTotal || 0)})`}
                  />
                ))}
              </datalist>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Teks Referensi Pesanan{' '}
              <span className="text-[10px] font-normal text-slate-500">
                (Opsional — bisa diisi manual atau di Preview)
              </span>
            </label>
            <input
              type="text"
              value={referensiPesanan}
              onChange={(e) => {
                markModified();
                setReferensiPesanan(e.target.value);
              }}
              placeholder={
                nomorPo.trim() && nomorPo.trim() !== '-'
                  ? `Otomatis: Sesuai dengan Nomor PO ${nomorPo.trim()} (ketik di sini untuk ubah manual)`
                  : 'Contoh: Sesuai dengan Nomor PO ... / SPK No. ...'
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50/50 font-semibold text-slate-900"
            />
          </div>
        </div>

        {/* SECTION 2: KEPADA (KLIEN) */}
        <div className="bg-white rounded-xl p-3 sm:p-4 shadow-xs border border-slate-200 space-y-2.5">
          <h3 className="text-xs font-bold text-[#0b223d] uppercase tracking-wider flex items-center gap-1.5">
            <span className="w-1.5 h-3 rounded-full bg-blue-600"></span>
            Kepada (Klien)
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Nama Perusahaan Klien <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => {
                  markModified();
                  setCompanyName(e.target.value);
                }}
                placeholder="PT. CONTOH PERUSAHAAN"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50/50 font-bold uppercase"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Nama Kontak / PIC
              </label>
              <input
                type="text"
                value={recipientName}
                onChange={(e) => {
                  markModified();
                  setRecipientName(e.target.value);
                }}
                placeholder="Bpk/Ibu ..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50/50 font-semibold"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Alamat Klien
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => {
                  markModified();
                  setAddress(e.target.value);
                }}
                placeholder="Alamat lengkap klien..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50/50"
              />
            </div>
          </div>
        </div>

        {/* SECTION 3: TABEL RINCIAN INVOICE (SESUAI REFERENSI GAMBAR) */}
        <div className="bg-white rounded-xl p-3 sm:p-4 shadow-xs border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-[#0b223d] uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-1.5 h-3 rounded-full bg-blue-600"></span>
                Rincian Barang / Jasa
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {hasBothCategories
                  ? 'Menampilkan Kategori A dan Kategori B secara terpisah (nomor dimulai dari 1 tiap kategori)'
                  : 'Menampilkan daftar langsung 1, 2, 3... (penanda A/B muncul otomatis jika kedua kategori dipakai)'}
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleAddItemCategory('A')}
                className="inline-flex items-center gap-1 bg-blue-600 hover:bg-blue-700 text-white font-bold px-2.5 py-1.5 rounded-lg shadow-2xs transition active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Item A</span>
              </button>
              <button
                type="button"
                onClick={() => handleAddItemCategory('B')}
                className="inline-flex items-center gap-1 bg-[#0b223d] hover:bg-blue-900 text-white font-bold px-2.5 py-1.5 rounded-lg shadow-2xs transition active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Item B</span>
              </button>
            </div>
          </div>

          {calc.emptyItemWithPriceCount > 0 && (
            <div className="p-2 bg-amber-50 border border-amber-300 rounded-lg text-[11px] text-amber-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Ada {calc.emptyItemWithPriceCount} baris item dengan deskripsi kosong — baris kosong tidak dihitung ke dalam total dan tidak akan ikut tersimpan.
              </span>
            </div>
          )}

          <div className="overflow-x-auto border-2 border-slate-300 rounded-xl">
            <table className="w-full min-w-[760px] border-collapse text-xs">
              <thead>
                <tr className="bg-[#0b223d] text-white font-bold">
                  <th className="p-2.5 border-r border-slate-700 w-14 text-center">NOMOR</th>
                  <th className="p-2.5 border-r border-slate-700 text-center">DESKRIPSI</th>
                  <th className="p-2.5 border-r border-slate-700 w-20 text-center">QTY</th>
                  <th className="p-2.5 border-r border-slate-700 w-24 text-center">SATUAN</th>
                  <th className="p-2.5 border-r border-slate-700 w-32 text-center">HARGA</th>
                  <th className="p-2.5 border-r border-slate-700 w-32 text-center">TOTAL</th>
                  <th className="p-2.5 w-20 text-center">AKSI</th>
                </tr>
              </thead>
              <tbody>
                {itemsA.length === 0 && itemsB.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-4 text-center text-slate-400 italic">
                      Belum ada item. Klik <strong>+ Tambah Item A</strong> atau{' '}
                      <strong>+ Tambah Item B</strong> untuk menambah rincian.
                    </td>
                  </tr>
                ) : !hasBothCategories ? (
                  renderEditableItemRows(
                    itemsA.length > 0 ? itemsA : itemsB,
                    itemsA.length > 0 ? 'A' : 'B'
                  )
                ) : (
                  <>
                    {renderCategorySection('A', 'Kategori A', itemsA, calc.subtotalA)}
                    {renderCategorySection('B', 'Kategori B', itemsB, calc.subtotalB)}
                  </>
                )}
              </tbody>
              <tfoot>
                {!hasBothCategories && (
                  <tr className="border-t border-slate-200 bg-slate-100">
                    <td colSpan={7} className="p-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleAddItemCategory('A')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Tambah Item A</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddItemCategory('B')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0b223d] hover:bg-blue-900 text-white font-bold text-xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Tambah Item B</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
                <tr className="bg-blue-950 text-white font-extrabold">
                  <td colSpan={5} className="p-2.5 border-r border-blue-900 text-right uppercase tracking-wide">
                    {hasBothCategories
                      ? 'Subtotal Keseluruhan (Kategori A + Kategori B)'
                      : 'Subtotal'}
                  </td>
                  <td className="p-2.5 border-r border-blue-900 text-right font-mono text-sm whitespace-nowrap">
                    Rp {formatNumberIndo(calc.subtotal)}
                  </td>
                  <td className="p-2.5"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* SECTION 4: FITUR DISKON */}
        <div className="bg-white rounded-xl p-3 sm:p-4 shadow-xs border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="discountToggle"
                checked={discountActive}
                onChange={(e) => {
                  markModified();
                  setDiscountActive(e.target.checked);
                }}
                className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
              />
              <label htmlFor="discountToggle" className="font-bold text-slate-800 text-xs cursor-pointer select-none">
                Terapkan Diskon Invoice
              </label>
            </div>

            {discountActive && calc.discountAmount > 0 && (
              <span className="text-xs font-bold text-rose-600 font-mono">
                Potongan: -Rp {formatNumberIndo(calc.discountAmount)}
              </span>
            )}
          </div>

          {discountActive && (
            <div className="p-3 bg-blue-50/50 rounded-xl border border-blue-200 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Jenis Diskon
                  </label>
                  <div className="grid grid-cols-2 gap-1 bg-slate-200/80 p-1 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        markModified();
                        setDiscountType('percent');
                        if (discountValue > 100) setDiscountValue(0);
                      }}
                      className={`flex items-center justify-center gap-1 py-1.5 rounded-md font-bold text-xs transition ${
                        discountType === 'percent'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      <Percent className="w-3.5 h-3.5" />
                      <span>Persen (%)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        markModified();
                        setDiscountType('nominal');
                      }}
                      className={`flex items-center justify-center gap-1 py-1.5 rounded-md font-bold text-xs transition ${
                        discountType === 'nominal'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      <span>Rupiah (Rp)</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {discountType === 'percent' ? 'Persentase Diskon (0 - 100%)' : 'Nominal Diskon (Rp)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={discountType === 'percent' ? 100 : undefined}
                    step={discountType === 'percent' ? 'any' : 1}
                    value={discountValue}
                    onChange={(e) => {
                      markModified();
                      const raw = sanitizePositiveNumber(e.target.value, discountType === 'percent');
                      setDiscountValue(discountType === 'percent' ? Math.min(100, raw) : raw);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-blue-300 bg-white font-mono font-bold text-right focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="bg-white rounded-lg border border-blue-200 px-3 py-1.5 flex items-center justify-between">
                  <span className="text-[11px] text-slate-600 font-semibold">Nilai Potongan:</span>
                  <span className="font-mono font-extrabold text-rose-600">
                    -Rp {formatNumberIndo(calc.discountAmount)}
                  </span>
                </div>
              </div>

              {calc.discountExceeded && (
                <p className="text-[11px] text-amber-700 font-semibold flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Nilai diskon dibatasi agar tidak melebihi total subtotal invoice.
                </p>
              )}
            </div>
          )}
        </div>

        {/* SECTION 5: MULTIPLE TRADE IN (DESKRIPSI, JUMLAH, SATUAN, HARGA, TOTAL) */}
        <div className="bg-white rounded-xl p-3 sm:p-4 shadow-xs border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-[#0b223d] uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-1.5 h-3 rounded-full bg-rose-600"></span>
                Trade In Barang Bekas ({tradeInItems.length} Item)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Isi rincian Trade In: Deskripsi, Jumlah, Satuan, Harga, dan Total otomatis
              </p>
            </div>

            <button
              type="button"
              onClick={handleAddTradeIn}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-extrabold text-xs rounded-lg shadow-xs transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>TAMBAH TRADE IN</span>
            </button>
          </div>

          {tradeInItems.length === 0 ? (
            <div className="p-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 text-center text-slate-500">
              Belum ada barang Trade In. Klik <strong>+ TAMBAH TRADE IN</strong> jika ada barang bekas sebagai pengurang tagihan.
            </div>
          ) : (
            <div className="overflow-x-auto border-2 border-rose-200 rounded-xl">
              <table className="w-full min-w-[740px] border-collapse text-xs">
                <thead>
                  <tr className="bg-rose-700 text-white font-bold">
                    <th className="p-2.5 border-r border-rose-600 w-14 text-center">NO</th>
                    <th className="p-2.5 border-r border-rose-600 text-center">DESKRIPSI</th>
                    <th className="p-2.5 border-r border-rose-600 w-20 text-center">QTY</th>
                    <th className="p-2.5 border-r border-rose-600 w-24 text-center">SATUAN</th>
                    <th className="p-2.5 border-r border-rose-600 w-32 text-center">HARGA</th>
                    <th className="p-2.5 border-r border-rose-600 w-32 text-center">TOTAL</th>
                    <th className="p-2.5 w-16 text-center">AKSI</th>
                  </tr>
                </thead>
                <tbody>
                  {tradeInItems.map((ti, idx) => (
                    <tr key={ti.id} className="border-b border-rose-200 bg-rose-50/20 hover:bg-rose-50/50 transition">
                      <td className="p-2 border-r border-rose-200 text-center align-middle font-extrabold text-rose-800">
                        {idx + 1}
                      </td>
                      <td className="p-1.5 border-r border-rose-200 align-top min-w-[220px]">
                        <textarea
                          rows={2}
                          value={ti.name}
                          onChange={(e) => handleTradeInChange(ti.id, 'name', e.target.value)}
                          onBlur={(e) =>
                            handleTradeInChange(ti.id, 'name', formatSentenceCase(e.target.value))
                          }
                          placeholder="Deskripsi barang Trade In (Contoh: AC Split 1 PK Bekas)"
                          className="w-full px-2 py-1.5 rounded-lg border border-rose-300 bg-white font-medium text-xs focus:outline-none focus:ring-2 focus:ring-rose-500 resize-y min-h-[38px]"
                        />
                      </td>
                      <td className="p-1.5 border-r border-rose-200 align-top w-20">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={ti.qty ?? 1}
                          onChange={(e) => handleTradeInChange(ti.id, 'qty', e.target.value)}
                          className="w-full px-1.5 py-1.5 rounded-lg border border-rose-300 bg-white font-bold text-center focus:outline-none focus:ring-2 focus:ring-rose-500"
                        />
                      </td>
                      <td className="p-1.5 border-r border-rose-200 align-top w-24">
                        <input
                          type="text"
                          value={ti.satuan ?? 'Unit'}
                          onChange={(e) => handleTradeInChange(ti.id, 'satuan', e.target.value)}
                          onBlur={(e) =>
                            handleTradeInChange(
                              ti.id,
                              'satuan',
                              formatSentenceCase(e.target.value || 'Unit')
                            )
                          }
                          placeholder="Unit"
                          className="w-full px-1.5 py-1.5 rounded-lg border border-rose-300 bg-white text-center focus:outline-none focus:ring-2 focus:ring-rose-500"
                        />
                      </td>
                      <td className="p-1.5 border-r border-rose-200 align-top w-32">
                        <input
                          type="number"
                          min={0}
                          value={ti.price ?? ti.value ?? 0}
                          onChange={(e) => handleTradeInChange(ti.id, 'price', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-lg border border-rose-300 bg-white font-mono text-right focus:outline-none focus:ring-2 focus:ring-rose-500"
                        />
                      </td>
                      <td className="p-2 border-r border-rose-200 align-middle text-right font-mono font-bold text-rose-700 w-32 whitespace-nowrap">
                        -Rp {formatNumberIndo(ti.value)}
                      </td>
                      <td className="p-1.5 align-middle text-center w-16">
                        <button
                          type="button"
                          onClick={() => handleRemoveTradeIn(ti.id)}
                          className="p-1.5 text-rose-600 hover:bg-rose-100 rounded-lg border border-rose-200 bg-white"
                          title="Hapus Trade In"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-rose-100/90 text-rose-950 font-extrabold">
                    <td colSpan={5} className="p-2.5 border-r border-rose-200 text-right uppercase tracking-wide">
                      Total Trade In ({tradeInItems.length} Item)
                    </td>
                    <td className="p-2.5 border-r border-rose-200 text-right font-mono text-sm text-rose-700 whitespace-nowrap">
                      -Rp {formatNumberIndo(calc.totalTradeIn)}
                    </td>
                    <td className="p-2.5"></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>

        {/* SECTION 5B: DOWN PAYMENT (DP) */}
        <div className="bg-white rounded-xl p-3 sm:p-4 shadow-xs border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="dpToggle"
                checked={dpActive}
                onChange={(e) => {
                  markModified();
                  setDpActive(e.target.checked);
                }}
                className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
              />
              <label htmlFor="dpToggle" className="font-bold text-slate-800 text-xs cursor-pointer select-none">
                Terapkan Down Payment (DP)
              </label>
            </div>

            {dpActive && calc.dpAmount > 0 && (
              <span className="text-xs font-bold text-rose-600 font-mono">
                DP Dibayar: -Rp {formatNumberIndo(calc.dpAmount)}
              </span>
            )}
          </div>

          {dpActive && (
            <div className="p-3 bg-emerald-50/50 rounded-xl border border-emerald-200 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Jenis Down Payment (DP)
                  </label>
                  <div className="grid grid-cols-2 gap-1 bg-slate-200/80 p-1 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        markModified();
                        setDpType('percent');
                        if (dpValue > 100) setDpValue(0);
                      }}
                      className={`flex items-center justify-center gap-1 py-1.5 rounded-md font-bold text-xs transition ${
                        dpType === 'percent'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      <Percent className="w-3.5 h-3.5" />
                      <span>Persen (%)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        markModified();
                        setDpType('nominal');
                      }}
                      className={`flex items-center justify-center gap-1 py-1.5 rounded-md font-bold text-xs transition ${
                        dpType === 'nominal'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      <span>Rupiah (Rp)</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {dpType === 'percent' ? 'Persentase DP (0 - 100%)' : 'Nominal Down Payment (Rp)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={dpType === 'percent' ? 100 : undefined}
                    step={dpType === 'percent' ? 'any' : 1}
                    value={dpValue}
                    onChange={(e) => {
                      markModified();
                      const raw = sanitizePositiveNumber(e.target.value, dpType === 'percent');
                      setDpValue(dpType === 'percent' ? Math.min(100, raw) : raw);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white font-mono font-bold text-right focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="bg-white rounded-lg border border-emerald-200 px-3 py-1.5 flex items-center justify-between">
                  <span className="text-[11px] text-slate-600 font-semibold">Nilai DP:</span>
                  <span className="font-mono font-extrabold text-rose-600">
                    -Rp {formatNumberIndo(calc.dpAmount)}
                  </span>
                </div>
              </div>

              {calc.dpExceeded && (
                <p className="text-[11px] text-amber-700 font-semibold flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Nilai DP dibatasi agar tidak melebihi total tagihan invoice.
                </p>
              )}
            </div>
          )}
        </div>

        {/* SECTION 6: RINGKASAN PERHITUNGAN LENGKAP & TERBILANG */}
        <div className="bg-slate-900 text-white rounded-xl p-4 space-y-2 shadow-md">
          {hasBothCategories ? (
            <>
              <div className="flex justify-between items-center text-xs text-slate-300">
                <span>Subtotal Kategori A</span>
                <span className="font-mono font-semibold">Rp {formatNumberIndo(calc.subtotalA)}</span>
              </div>
              <div className="flex justify-between items-center text-xs text-slate-300">
                <span>Subtotal Kategori B</span>
                <span className="font-mono font-semibold">Rp {formatNumberIndo(calc.subtotalB)}</span>
              </div>
              <div className="flex justify-between items-center text-xs border-t border-slate-700 pt-1.5 font-bold">
                <span className="text-slate-100">Subtotal Keseluruhan</span>
                <span className="font-mono">Rp {formatNumberIndo(calc.subtotal)}</span>
              </div>
            </>
          ) : (
            <div className="flex justify-between items-center text-xs font-bold">
              <span className="text-slate-100">Subtotal</span>
              <span className="font-mono">Rp {formatNumberIndo(calc.subtotal)}</span>
            </div>
          )}

          {calc.discountActive && calc.discountAmount > 0 && (
            <>
              <div className="flex justify-between items-center text-xs text-rose-300">
                <span>
                  Diskon {calc.discountType === 'percent' ? `(${calc.discountValue}%)` : '(Nominal)'}
                </span>
                <span className="font-mono font-bold">-Rp {formatNumberIndo(calc.discountAmount)}</span>
              </div>
              <div className="flex justify-between items-center text-xs text-sky-200 font-bold">
                <span>Total Setelah Diskon</span>
                <span className="font-mono">Rp {formatNumberIndo(calc.afterDiscount)}</span>
              </div>
            </>
          )}

          {calc.totalTradeIn > 0 && (
            <div className="flex justify-between items-center text-xs text-rose-300">
              <span>Total Trade In ({calc.tradeInItems.length} barang)</span>
              <span className="font-mono font-bold">-Rp {formatNumberIndo(calc.totalTradeIn)}</span>
            </div>
          )}

          {calc.dpActive && calc.dpAmount > 0 && (
            <div className="flex justify-between items-center text-xs text-emerald-300">
              <span>
                Down Payment / DP {calc.dpType === 'percent' ? `(${calc.dpValue}%)` : '(Nominal)'}
              </span>
              <span className="font-mono font-bold">-Rp {formatNumberIndo(calc.dpAmount)}</span>
            </div>
          )}

          <div className="border-t border-slate-600 pt-2.5 flex justify-between items-center">
            <span className="text-xs sm:text-sm uppercase tracking-wider font-extrabold text-sky-400">
              {calc.totalTradeIn > 0 || (calc.dpActive && calc.dpAmount > 0) ? 'SISA PEMBAYARAN' : 'GRAND TOTAL'}
            </span>
            <span className="text-lg sm:text-xl font-black font-mono text-white">
              Rp {formatNumberIndo(calc.grandTotal)}
            </span>
          </div>

          <div className="text-[11px] text-slate-300 italic pt-1.5 border-t border-slate-800">
            Terbilang: "{calc.terbilang}"
          </div>
        </div>

        {/* SECTION 7: STATUS PEMBAYARAN */}
        <div className="bg-white rounded-xl p-3 sm:p-4 shadow-xs border border-slate-200 space-y-2.5">
          <h3 className="text-xs font-bold text-[#0b223d] uppercase tracking-wider flex items-center gap-1.5">
            <span className="w-1.5 h-3 rounded-full bg-blue-600"></span>
            Status Pembayaran
          </h3>

          <div>
            <select
              value={status}
              onChange={(e) => {
                markModified();
                setStatus(e.target.value as 'Belum Lunas' | 'Lunas' | 'Draft');
              }}
              className="w-full sm:max-w-xs px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold"
            >
              <option value="Belum Lunas">Belum Lunas</option>
              <option value="Lunas">Lunas</option>
              <option value="Draft">Draft</option>
            </select>
          </div>
        </div>

        {/* BOTTOM ACTIONS */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => requestLeaveWithGuard(onBack)}
            className="px-4 py-2 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50"
          >
            Batal
          </button>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => persistDraftNow(true)}
              className="px-3 py-2 rounded-xl border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-900 font-bold transition flex items-center gap-1"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Simpan Draft</span>
            </button>

            <button
              type="button"
              onClick={() => onPreview(buildCurrentInvoiceObject(false))}
              className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold transition flex items-center gap-1"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Preview</span>
            </button>

            <button
              type="submit"
              disabled={isSaving || isDuplicateNum}
              className="flex items-center gap-1 px-5 py-2 bg-[#0b223d] hover:bg-blue-900 active:scale-95 text-white font-bold text-xs rounded-xl shadow-md transition disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5 text-sky-400" />
              <span>{isSaving ? 'Menyimpan...' : 'Simpan Invoice'}</span>
            </button>
          </div>
        </div>
      </form>

      {/* MODAL EDIT ITEM */}
      {editingModalItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3">
          <form
            onSubmit={handleApplyModalItemEdit}
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200 text-xs"
          >
            <div className="bg-[#0b223d] text-white px-4 py-3 flex items-center justify-between">
              <h3 className="font-bold text-sm">
                Edit Item Kategori {editingModalItem.category || 'A'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingModalItem(null)}
                className="p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Deskripsi Barang / Jasa
                </label>
                <textarea
                  rows={3}
                  value={editingModalItem.description}
                  onChange={(e) =>
                    setEditingModalItem({ ...editingModalItem, description: e.target.value })
                  }
                  onBlur={(e) =>
                    setEditingModalItem({
                      ...editingModalItem,
                      description: formatSentenceCase(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Jumlah</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={editingModalItem.qty}
                    onChange={(e) =>
                      setEditingModalItem({
                        ...editingModalItem,
                        qty: sanitizePositiveNumber(e.target.value, true),
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-center font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Satuan</label>
                  <input
                    type="text"
                    value={editingModalItem.satuan}
                    onChange={(e) =>
                      setEditingModalItem({ ...editingModalItem, satuan: e.target.value })
                    }
                    onBlur={(e) =>
                      setEditingModalItem({
                        ...editingModalItem,
                        satuan: formatSentenceCase(e.target.value || 'Unit'),
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-center"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Harga Satuan</label>
                  <input
                    type="number"
                    min={0}
                    value={editingModalItem.price}
                    onChange={(e) =>
                      setEditingModalItem({
                        ...editingModalItem,
                        price: sanitizePositiveNumber(e.target.value, false),
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-right font-mono"
                  />
                </div>
              </div>
              <div className="bg-slate-100 rounded-lg px-3 py-2 flex justify-between font-bold text-slate-800">
                <span>Total Item:</span>
                <span className="font-mono">
                  Rp {formatNumberIndo(Math.round(editingModalItem.qty * editingModalItem.price))}
                </span>
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingModalItem(null)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg bg-[#0b223d] text-white font-bold"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Terapkan</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL KONFIRMASI MENINGGALKAN HALAMAN */}
      {pendingLeaveAction && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="bg-amber-50 border-b border-amber-200 px-4 py-3 flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-extrabold text-sm text-slate-900">
                  Konfirmasi Meninggalkan Halaman
                </h3>
                <p className="text-[11px] text-amber-800 font-medium">
                  Perubahan invoice belum disimpan final
                </p>
              </div>
            </div>

            <div className="p-4 text-xs text-slate-700 leading-relaxed">
              <p className="font-semibold text-slate-900">
                Data invoice Anda belum selesai disimpan. Apakah Anda yakin ingin meninggalkan halaman ini?
              </p>
            </div>

            <div className="px-4 pb-4 space-y-2 text-xs">
              <button
                type="button"
                onClick={handleStayOnPage}
                className="w-full py-2.5 px-3 rounded-xl bg-[#0b223d] hover:bg-blue-900 text-white font-bold transition"
              >
                Tetap di Halaman Ini
              </button>

              <button
                type="button"
                disabled={isSavingDraftAndLeaving}
                onClick={handleSaveDraftAndExit}
                className="w-full py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold transition disabled:opacity-60"
              >
                {isSavingDraftAndLeaving ? 'Menyimpan Draft...' : 'Simpan Draft dan Keluar'}
              </button>

              <button
                type="button"
                onClick={handleExitWithoutSaving}
                className="w-full py-2.5 px-3 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 font-bold transition"
              >
                Keluar Tanpa Menyimpan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
