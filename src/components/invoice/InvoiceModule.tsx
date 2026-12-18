import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { InvoiceData, InvoiceDraftRecord, InvoiceItem } from '../../types/invoice.ts';
import type { CompanySettings, Customer, LetterData } from '../../types/index.ts';
import type { PurchaseOrderData } from '../../types/po.ts';
import {
  getAllInvoices,
  saveInvoice,
  deleteInvoice,
  generateNomorInvoiceBaru,
  getAllInvoiceDrafts,
  getLocalDraftsSync,
  deleteInvoiceDraft,
  flushPendingInvoiceDrafts,
} from '../../services/invoiceDb.ts';
import { getAllPurchaseOrders } from '../../services/poDb.ts';
import {
  subscribeInvoices,
  subscribePurchaseOrders,
  subscribeInvoiceDrafts,
} from '../../services/cloudSync.ts';
import { DaftarInvoice } from './DaftarInvoice.tsx';
import { FormInvoice } from './FormInvoice.tsx';
import { InvoicePreviewModal } from './InvoicePreviewModal.tsx';
import { formatInvoiceDate } from '../../services/invoicePdfGenerator.ts';
import { formatNumberIndo } from '../../services/pdfGenerator.ts';
import { mergeSnapshotWithPending, clearSessionKey } from '../../utils/pendingSync.ts';
import {
  calculateInvoiceTotals,
  normalizeInvoiceData,
  resolveReferensiPesanan,
} from '../../utils/invoiceCalculations.ts';

const INVOICE_VIEW_KEY = 'MTA_INVOICE_VIEW';
const INVOICE_EDIT_ID_KEY = 'MTA_INVOICE_EDIT_ID';
const INVOICE_ACTIVE_DRAFT_ID_KEY = 'MTA_INVOICE_ACTIVE_DRAFT_ID';

interface InvoiceModuleProps {
  settings: CompanySettings;
  customers: Customer[];
  letters: LetterData[];
  initialEditingInvoice?: InvoiceData | null;
  onClearInitialInvoice?: () => void;
  initialDraft?: InvoiceDraftRecord | null;
  onClearInitialDraft?: () => void;
  forceNewNonce?: number;
  onRegisterLeaveGuard?: (guard: ((proceed: () => void) => void) | null) => void;
  onDraftsUpdated?: (drafts: InvoiceDraftRecord[]) => void;
  onToast: (msg: string) => void;
}

export const InvoiceModule: React.FC<InvoiceModuleProps> = ({
  settings,
  customers,
  letters,
  initialEditingInvoice,
  onClearInitialInvoice,
  initialDraft,
  onClearInitialDraft,
  forceNewNonce = 0,
  onRegisterLeaveGuard,
  onDraftsUpdated,
  onToast,
}) => {
  const [invoices, setInvoices] = useState<InvoiceData[]>([]);
  const [drafts, setDrafts] = useState<InvoiceDraftRecord[]>(() => getLocalDraftsSync());
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderData[]>([]);
  const [activeView, setActiveViewState] = useState<'daftar' | 'form'>(() => {
    return (localStorage.getItem(INVOICE_VIEW_KEY) as 'daftar' | 'form') || 'daftar';
  });
  const setActiveView = useCallback((view: 'daftar' | 'form') => {
    setActiveViewState(view);
    localStorage.setItem(INVOICE_VIEW_KEY, view);
  }, []);

  const [editingInvoice, setEditingInvoice] = useState<InvoiceData | null>(null);
  const [activeDraft, setActiveDraft] = useState<InvoiceDraftRecord | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [previewInvoice, setPreviewInvoice] = useState<InvoiceData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const formReferensiUpdaterRef = useRef<((val: string) => void) | null>(null);

  const handleRegisterReferensiSync = useCallback(
    (updater: ((val: string) => void) | null) => {
      formReferensiUpdaterRef.current = updater;
    },
    []
  );

  const handleUpdatePreviewReferensi = useCallback(
    async (updatedInv: InvoiceData, manualText: string) => {
      const normalized = normalizeInvoiceData({
        ...updatedInv,
        referensiPesanan: manualText,
      });
      setPreviewInvoice(normalized);
      if (activeView === 'form') {
        formReferensiUpdaterRef.current?.(manualText);
      } else {
        await saveInvoice(normalized);
        setInvoices((prev) => [normalized, ...prev.filter((i) => i.id !== normalized.id)]);
        onToast('Referensi pesanan diperbarui');
      }
    },
    [activeView, onToast]
  );

  const refreshDrafts = useCallback(async () => {
    try {
      const merged = await getAllInvoiceDrafts();
      setDrafts(merged);
      onDraftsUpdated?.(merged);
      return merged;
    } catch {
      const localOnly = getLocalDraftsSync();
      setDrafts(localOnly);
      onDraftsUpdated?.(localOnly);
      return localOnly;
    }
  }, [onDraftsUpdated]);

  useEffect(() => {
    if (initialEditingInvoice) {
      clearSessionKey(INVOICE_ACTIVE_DRAFT_ID_KEY);
      localStorage.setItem(INVOICE_EDIT_ID_KEY, initialEditingInvoice.id);
      setActiveDraft(null);
      setEditingInvoice(normalizeInvoiceData(initialEditingInvoice));
      setFormKey((k) => k + 1);
      setActiveView('form');
      onClearInitialInvoice?.();
    }
  }, [initialEditingInvoice, onClearInitialInvoice, setActiveView]);

  useEffect(() => {
    if (initialDraft) {
      clearSessionKey(INVOICE_EDIT_ID_KEY);
      localStorage.setItem(INVOICE_ACTIVE_DRAFT_ID_KEY, initialDraft.draftId);
      setEditingInvoice(null);
      setActiveDraft(initialDraft);
      setFormKey((k) => k + 1);
      setActiveView('form');
      onClearInitialDraft?.();
    }
  }, [initialDraft, onClearInitialDraft, setActiveView]);

  useEffect(() => {
    if (forceNewNonce > 0) {
      clearSessionKey(INVOICE_EDIT_ID_KEY);
      clearSessionKey(INVOICE_ACTIVE_DRAFT_ID_KEY);
      setEditingInvoice(null);
      setActiveDraft(null);
      setFormKey((k) => k + 1);
      setActiveView('form');
    }
  }, [forceNewNonce, setActiveView]);

  const loadData = useCallback(async () => {
    try {
      const [list, loadedDrafts] = await Promise.all([
        getAllInvoices(),
        getAllInvoiceDrafts(),
      ]);
      setInvoices(list);
      setDrafts(loadedDrafts);
      onDraftsUpdated?.(loadedDrafts);

      const savedDraftId = localStorage.getItem(INVOICE_ACTIVE_DRAFT_ID_KEY);
      const savedEditId = localStorage.getItem(INVOICE_EDIT_ID_KEY);

      if (savedDraftId) {
        const foundDraft = loadedDrafts.find((d) => d.draftId === savedDraftId);
        if (foundDraft) {
          setActiveDraft(foundDraft);
        }
      } else if (savedEditId) {
        const found = list.find((inv) => inv.id === savedEditId);
        if (found) {
          setEditingInvoice(found);
        }
      }
    } catch (e) {
      console.error('Error loading Invoice data:', e);
    } finally {
      setIsLoading(false);
    }
  }, [onDraftsUpdated]);

  useEffect(() => {
    loadData();
    getAllPurchaseOrders().then((list) => {
      if (list && list.length > 0) setPurchaseOrders(list);
    });

    let isMounted = true;
    const unsub = subscribeInvoices((newList) => {
      if (isMounted) {
        const normalized = newList.map((inv) => normalizeInvoiceData(inv));
        setInvoices((prev) => mergeSnapshotWithPending(normalized, prev, 'MTA_PENDING_INVOICES'));
        setIsLoading(false);
      }
    });
    const unsubPos = subscribePurchaseOrders((newPos) => {
      if (isMounted) {
        setPurchaseOrders((prev) => mergeSnapshotWithPending(newPos, prev, 'MTA_PENDING_POS'));
      }
    });
    const unsubDrafts = subscribeInvoiceDrafts(() => {
      if (isMounted) {
        refreshDrafts();
      }
    });

    const handleOnline = async () => {
      await flushPendingInvoiceDrafts().catch(() => 0);
      if (isMounted) {
        refreshDrafts();
      }
    };
    window.addEventListener('online', handleOnline);

    return () => {
      isMounted = false;
      unsub();
      unsubPos();
      unsubDrafts();
      window.removeEventListener('online', handleOnline);
    };
  }, [loadData, refreshDrafts]);

  const handleCreateNew = () => {
    clearSessionKey(INVOICE_EDIT_ID_KEY);
    clearSessionKey(INVOICE_ACTIVE_DRAFT_ID_KEY);
    setEditingInvoice(null);
    setActiveDraft(null);
    setFormKey((k) => k + 1);
    setActiveView('form');
  };

  const handleEdit = (inv: InvoiceData) => {
    clearSessionKey(INVOICE_ACTIVE_DRAFT_ID_KEY);
    const normalized = normalizeInvoiceData(inv);
    // Check if there is an existing draft for editing this specific invoice
    const existingEditDraft = drafts.find((d) => d.editingInvoiceId === inv.id);
    if (existingEditDraft) {
      localStorage.setItem(INVOICE_ACTIVE_DRAFT_ID_KEY, existingEditDraft.draftId);
      setActiveDraft(existingEditDraft);
      setEditingInvoice(normalized);
      onToast('Memuat draft perubahan terakhir untuk invoice ini');
    } else {
      localStorage.setItem(INVOICE_EDIT_ID_KEY, inv.id);
      setActiveDraft(null);
      setEditingInvoice(normalized);
    }
    setFormKey((k) => k + 1);
    setActiveView('form');
  };

  const handleResumeDraft = (draft: InvoiceDraftRecord) => {
    clearSessionKey(INVOICE_EDIT_ID_KEY);
    localStorage.setItem(INVOICE_ACTIVE_DRAFT_ID_KEY, draft.draftId);
    const orig = draft.editingInvoiceId
      ? invoices.find((i) => i.id === draft.editingInvoiceId) || null
      : null;
    setEditingInvoice(orig);
    setActiveDraft(draft);
    setFormKey((k) => k + 1);
    setActiveView('form');
    onToast('Draft invoice dipulihkan');
  };

  const handleDeleteDraft = async (draftId: string) => {
    await deleteInvoiceDraft(draftId);
    if (activeDraft?.draftId === draftId) {
      clearSessionKey(INVOICE_ACTIVE_DRAFT_ID_KEY);
      setActiveDraft(null);
    }
    await refreshDrafts();
  };

  const handleDuplicate = async (inv: InvoiceData) => {
    const normalized = normalizeInvoiceData(inv);
    const duplicated = normalizeInvoiceData({
      ...normalized,
      id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      invoiceNumber: generateNomorInvoiceBaru(invoices),
      invoiceDate: new Date().toISOString().slice(0, 10),
      status: 'Draft',
      draftId: undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await saveInvoice(duplicated);
    setInvoices((prev) => [duplicated, ...prev.filter((i) => i.id !== duplicated.id)]);
    onToast(`Duplikasi #${duplicated.invoiceNumber} berhasil`);
  };

  const handleSaveInvoice = async (inv: InvoiceData, associatedDraftId?: string) => {
    const normalized = normalizeInvoiceData(inv, {
      filterEmptyItems: true,
      filterEmptyTradeIns: true,
    });
    await saveInvoice(normalized);
    if (associatedDraftId) {
      await deleteInvoiceDraft(associatedDraftId).catch(() => {});
    }
    clearSessionKey(INVOICE_EDIT_ID_KEY);
    clearSessionKey(INVOICE_ACTIVE_DRAFT_ID_KEY);
    setInvoices((prev) => [normalized, ...prev.filter((i) => i.id !== normalized.id)]);
    setActiveView('daftar');
    setEditingInvoice(null);
    setActiveDraft(null);
    await refreshDrafts();
    onToast(`Invoice ${normalized.invoiceNumber} disimpan`);
  };

  const handleDeleteInvoice = async (id: string) => {
    setInvoices((prev) => prev.filter((i) => i.id !== id));
    if (editingInvoice?.id === id) {
      setEditingInvoice(null);
      setActiveView('daftar');
    }
    if (previewInvoice?.id === id) {
      setPreviewInvoice(null);
    }

    try {
      await deleteInvoice(id);
      onToast('Invoice berhasil dihapus permanen');
    } catch (err) {
      console.error('Delete invoice error:', err);
      onToast('Gagal menghapus Invoice');
    }
  };

  const handleShare = (inv: InvoiceData) => {
    const calc = calculateInvoiceTotals(inv);
    const discountPart =
      calc.discountActive && calc.discountAmount > 0
        ? `\nDiskon: *-Rp ${formatNumberIndo(calc.discountAmount)}*`
        : '';
    const tradeInPart =
      calc.totalTradeIn > 0
        ? `\nTotal Trade In (${calc.tradeInItems.length} item): *-Rp ${formatNumberIndo(calc.totalTradeIn)}*`
        : '';
    const dpPart =
      calc.dpActive && calc.dpAmount > 0
        ? `\nDown Payment (DP): *-Rp ${formatNumberIndo(calc.dpAmount)}*`
        : '';

    const refLine = resolveReferensiPesanan(inv) || inv.nomorPo || '-';
    const text = `*INVOICE - ${settings.companyName || 'CV. MULIA TEKHNIK ABADI'}*
No: *${inv.invoiceNumber}*
Tanggal: *${formatInvoiceDate(inv.invoiceDate)}*
Referensi: *${refLine}*

Kepada Yth:
*${inv.companyName}*
Subtotal: Rp ${formatNumberIndo(calc.subtotal)}${discountPart}${tradeInPart}${dpPart}
*${calc.totalTradeIn > 0 || (calc.dpActive && calc.dpAmount > 0) ? 'Sisa Pembayaran' : 'Grand Total'}: Rp ${formatNumberIndo(calc.grandTotal)}*
("${calc.terbilang}")

Pembayaran Transfer:
${inv.bankName || settings.bankName || 'Mandiri'} - ${inv.bankAccountNumber || settings.bankAccountNumber || '167-00-0529426-8'}
A/N ${inv.bankAccountName || settings.bankAccountName || 'CV. MULIA TEKHNIK ABADI'}`;

    const encoded = encodeURIComponent(text);
    window.open(`https://api.whatsapp.com/send?text=${encoded}`, '_blank');
  };

  const handleSelectLetterForInvoice = (letter: LetterData) => {
    const invNumber = generateNomorInvoiceBaru(invoices);
    const today = new Date().toISOString().slice(0, 10);

    const mappedItems: InvoiceItem[] = (letter.items || []).map((it, idx) => {
      const qty = Number(it.qty) || 1;
      const price = Number(it.price) || 0;
      return {
        id: `inv-item-${Date.now()}-${idx}`,
        category: 'A',
        description: it.description,
        qty,
        satuan: it.satuan || 'unit',
        price,
        total: Math.round(qty * price),
      };
    });

    const tradeInVal =
      letter.tradeInActive && letter.tradeIn
        ? Number(letter.tradeIn.totalValue) ||
          (Number(letter.tradeIn.qty) || 1) * (Number(letter.tradeIn.unitValue) || 0)
        : 0;

    const converted = normalizeInvoiceData({
      id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      invoiceNumber: invNumber,
      invoiceDate: today,
      nomorPo: letter.subject || '',
      companyName: letter.companyName?.trim() || letter.recipientName?.trim() || '',
      recipientName: letter.recipientName || '',
      address: letter.address || '',
      items: mappedItems,
      tradeInActive: letter.tradeInActive || false,
      tradeInName: letter.tradeIn?.name || 'Trade In Barang Bekas',
      tradeInValue: tradeInVal,
      tradeInItems:
        letter.tradeInActive && tradeInVal > 0
          ? [
              {
                id: `ti-ltr-${Date.now()}`,
                name: letter.tradeIn?.name || letter.tradeIn?.description || 'Trade In Barang Bekas',
                qty: Number(letter.tradeIn?.qty) || 1,
                satuan: 'unit',
                price: Number(letter.tradeIn?.unitValue) || tradeInVal,
                value: tradeInVal,
              },
            ]
          : [],
      discountActive: false,
      discountType: 'nominal',
      discountValue: 0,
      ppnActive: false,
      ppnPercent: 11,
      subtotal: 0,
      total: 0,
      terbilang: '',
      bankName: settings.bankName || 'Mandiri',
      bankAccountName: settings.bankAccountName || 'CV. MULIA TEKHNIK ABADI',
      bankAccountNumber: settings.bankAccountNumber || '167-00-0529426-8',
      signatoryName: settings.signatoryName || 'MUHAMAD RIDHO',
      status: 'Belum Lunas',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    clearSessionKey(INVOICE_EDIT_ID_KEY);
    clearSessionKey(INVOICE_ACTIVE_DRAFT_ID_KEY);
    setActiveDraft(null);
    setEditingInvoice(converted);
    setFormKey((k) => k + 1);
    setActiveView('form');
    onToast(`Data dari Surat Penawaran ${letter.letterNumber} berhasil dimuat!`);
  };

  const handleSelectPoForInvoice = (po: PurchaseOrderData) => {
    const invNumber = generateNomorInvoiceBaru(invoices);
    const today = new Date().toISOString().slice(0, 10);

    const mappedItems: InvoiceItem[] = (po.items || []).map((it, idx) => {
      const name = (it.itemName || '').trim();
      const spec = (it.itemSpec || '').trim();
      const description =
        spec && name && !name.toLowerCase().includes(spec.toLowerCase())
          ? `${name} ${spec}`
          : name || spec;
      const qty = Number(it.qty) || 1;
      const price = Number(it.unitPrice) || 0;
      return {
        id: `inv-po-${Date.now()}-${idx}`,
        category: 'A',
        description,
        qty,
        satuan: it.satuan || 'unit',
        price,
        total: Number(it.totalPrice) || Math.round(qty * price),
      };
    });

    const converted = normalizeInvoiceData({
      id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      invoiceNumber: invNumber,
      invoiceDate: today,
      nomorPo: po.nomorPo || '',
      companyName: po.buyerCompany || '',
      recipientName: po.picName || '',
      address: po.buyerAddress || po.deliveryAddress || '',
      items:
        mappedItems.length > 0
          ? mappedItems
          : [
              {
                id: `inv-po-${Date.now()}-1`,
                category: 'A',
                description: '',
                qty: 1,
                satuan: 'unit',
                price: 0,
                total: 0,
              },
            ],
      tradeInActive: false,
      tradeInItems: [],
      discountActive: false,
      discountType: 'nominal',
      discountValue: 0,
      ppnActive: false,
      ppnPercent: 11,
      subtotal: 0,
      total: 0,
      terbilang: '',
      bankName: settings.bankName || 'Mandiri',
      bankAccountName: settings.bankAccountName || 'CV. MULIA TEKHNIK ABADI',
      bankAccountNumber: settings.bankAccountNumber || '167-00-0529426-8',
      signatoryName: settings.signatoryName || 'MUHAMAD RIDHO',
      status: 'Belum Lunas',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    clearSessionKey(INVOICE_EDIT_ID_KEY);
    clearSessionKey(INVOICE_ACTIVE_DRAFT_ID_KEY);
    setActiveDraft(null);
    setEditingInvoice(converted);
    setFormKey((k) => k + 1);
    setActiveView('form');
    onToast(`Data dari PO ${po.nomorPo} berhasil ditarik ke Invoice!`);
  };

  if (isLoading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center text-slate-500">
        <div className="w-8 h-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin mb-2" />
        <p className="text-xs font-semibold">Memuat data Invoice...</p>
      </div>
    );
  }

  return (
    <div className="w-full">
      {activeView === 'daftar' && (
        <DaftarInvoice
          invoices={invoices}
          drafts={drafts}
          settings={settings}
          letters={letters}
          purchaseOrders={purchaseOrders}
          onCreateNew={handleCreateNew}
          onEdit={handleEdit}
          onDuplicate={handleDuplicate}
          onViewPdf={(i) => setPreviewInvoice(normalizeInvoiceData(i))}
          onShare={handleShare}
          onDelete={handleDeleteInvoice}
          onResumeDraft={handleResumeDraft}
          onDeleteDraft={handleDeleteDraft}
          onSelectLetter={handleSelectLetterForInvoice}
          onSelectPo={handleSelectPoForInvoice}
          onToast={onToast}
        />
      )}

      {activeView === 'form' && (
        <FormInvoice
          key={formKey}
          initialInvoice={editingInvoice}
          initialDraft={activeDraft}
          existingInvoices={invoices}
          settings={settings}
          customers={customers}
          letters={letters}
          onSave={handleSaveInvoice}
          onPreview={(i) => setPreviewInvoice(normalizeInvoiceData(i))}
          onBack={() => {
            clearSessionKey(INVOICE_EDIT_ID_KEY);
            clearSessionKey(INVOICE_ACTIVE_DRAFT_ID_KEY);
            setEditingInvoice(null);
            setActiveDraft(null);
            setActiveView('daftar');
            refreshDrafts();
          }}
          onDraftChanged={refreshDrafts}
          onRegisterLeaveGuard={onRegisterLeaveGuard}
          onRegisterReferensiSync={handleRegisterReferensiSync}
          onToast={onToast}
        />
      )}

      {previewInvoice && (
        <InvoicePreviewModal
          isOpen={Boolean(previewInvoice)}
          onClose={() => setPreviewInvoice(null)}
          invoice={previewInvoice}
          settings={settings}
          onDelete={handleDeleteInvoice}
          onUpdateReferensi={handleUpdatePreviewReferensi}
          onToast={onToast}
        />
      )}
    </div>
  );
};
