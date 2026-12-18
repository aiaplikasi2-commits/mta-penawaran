import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { CompanySettings, Customer, LetterData } from './types/index.ts';
import {
  getCompanySettings,
  saveCompanySettings,
  getAllLetters,
  saveLetter,
  deleteLetter,
  getAllCustomers,
  saveCustomer,
  saveBatchCustomers,
  deleteCustomer,
  clearDraftLetter,
  DEFAULT_SETTINGS,
} from './services/db.ts';
import { downloadLetterPDF } from './services/pdfGenerator.ts';
import { Header, type AppMode } from './components/Header.tsx';
import { SidebarDrawer } from './components/SidebarDrawer.tsx';
import { FormTambahSurat } from './components/FormTambahSurat.tsx';
import { RekapSurat } from './components/RekapSurat.tsx';
import { DataPelanggan } from './components/DataPelanggan.tsx';
import { Pengaturan } from './components/Pengaturan.tsx';
import { PDFPreviewModal } from './components/PDFPreviewModal.tsx';
import { ShareModal } from './components/ShareModal.tsx';
import { SalaryModule } from './components/salary/SalaryModule.tsx';
import { BastModule } from './components/bast/BastModule.tsx';
import { InvoiceModule } from './components/invoice/InvoiceModule.tsx';
import { DashboardBeranda } from './components/dashboard/DashboardBeranda.tsx';
import { PoTrackerModal } from './components/dashboard/PoTrackerModal.tsx';
import { UploadPoModule } from './components/po/UploadPoModule.tsx';
import { PanduanAplikasi } from './components/PanduanAplikasi.tsx';
import type { BastData, BastItem } from './types/bast.ts';
import type { InvoiceData, InvoiceDraftRecord, InvoiceItem } from './types/invoice.ts';
import type { PurchaseOrderData } from './types/po.ts';
import {
  getAllBasts,
  generateNomorBastBaru,
  generateHariTerbilang,
} from './services/bastDb.ts';
import {
  getAllInvoices,
  generateNomorInvoiceBaru,
  getAllInvoiceDrafts,
  getLocalDraftsSync,
  deleteInvoiceDraft,
  flushPendingInvoiceDrafts,
} from './services/invoiceDb.ts';
import {
  initializeAndMigrateToCloud,
  subscribeSettings,
  subscribeLetters,
  subscribeCustomers,
  subscribeBasts,
  subscribeInvoices,
  subscribeInvoiceDrafts,
} from './services/cloudSync.ts';
import { BottomNav } from './components/BottomNav.tsx';
import { PWAUpdatePrompt } from './components/PWAUpdatePrompt.tsx';
import { CheckCircle2, FileClock, Play, Plus, Trash2, X } from 'lucide-react';
import {
  mergeSnapshotWithPending,
  clearSessionKey,
} from './utils/pendingSync.ts';
import { normalizeInvoiceData, calculateInvoiceTotals } from './utils/invoiceCalculations.ts';
import { formatNumberIndo } from './services/pdfGenerator.ts';

export type NavTab = 'tambah' | 'rekap' | 'pelanggan' | 'pengaturan';

const LETTER_SESSION_KEY = 'MTA_ACTIVE_LETTER_SESSION';
const LETTER_EDIT_ID_KEY = 'MTA_ACTIVE_LETTER_EDIT_ID';
const PENAWARAN_TAB_KEY = 'MTA_PENAWARAN_TAB';

export default function App() {
  const [appMode, setAppMode] = useState<AppMode>(() => {
    return (localStorage.getItem('MTA_APP_MODE') as AppMode) || 'dashboard';
  });
  const [activeTab, setActiveTabState] = useState<NavTab>(() => {
    return (localStorage.getItem(PENAWARAN_TAB_KEY) as NavTab) || 'rekap';
  });
  const setActiveTab = useCallback((tab: NavTab) => {
    setActiveTabState(tab);
    localStorage.setItem(PENAWARAN_TAB_KEY, tab);
  }, []);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [settings, setSettings] = useState<CompanySettings>(DEFAULT_SETTINGS);
  const [letters, setLetters] = useState<LetterData[]>([]);
  const [basts, setBasts] = useState<BastData[]>([]);
  const [invoices, setInvoices] = useState<InvoiceData[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const customersRef = useRef<Customer[]>(customers);
  customersRef.current = customers;
  const [activeLetterForEdit, setActiveLetterForEdit] = useState<LetterData | null>(null);
  const [letterFormKey, setLetterFormKey] = useState(0);
  const [previewModalLetter, setPreviewModalLetter] = useState<LetterData | null>(null);
  const [shareModalLetter, setShareModalLetter] = useState<LetterData | null>(null);
  const [preloadedInvoice, setPreloadedInvoice] = useState<InvoiceData | null>(null);
  const [preloadedInvoiceDraft, setPreloadedInvoiceDraft] = useState<InvoiceDraftRecord | null>(null);
  const [forceNewInvoiceNonce, setForceNewInvoiceNonce] = useState(0);
  const [invoiceDrafts, setInvoiceDrafts] = useState<InvoiceDraftRecord[]>(() =>
    getLocalDraftsSync()
  );
  const [dismissDraftBanner, setDismissDraftBanner] = useState(false);
  const [draftDeleteCandidate, setDraftDeleteCandidate] = useState<string | null>(null);
  const invoiceLeaveGuardRef = useRef<((proceed: () => void) => void) | null>(null);
  const registerInvoiceLeaveGuard = useCallback(
    (guard: ((proceed: () => void) => void) | null) => {
      invoiceLeaveGuardRef.current = guard;
    },
    []
  );
  const [preloadedBast, setPreloadedBast] = useState<BastData | null>(null);
  const [isPoModalOpen, setIsPoModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const executeModeChange = useCallback(
    (mode: AppMode, nextTab?: NavTab) => {
      if (mode !== appMode) {
        window.history.pushState({ mode, tab: nextTab || activeTab }, '', window.location.pathname);
      }
      setAppMode(mode);
      if (nextTab === 'tambah') {
        clearDraftLetter().catch(() => {});
        clearSessionKey(LETTER_SESSION_KEY);
        clearSessionKey(LETTER_EDIT_ID_KEY);
        setActiveLetterForEdit(null);
        setLetterFormKey((k) => k + 1);
      }
      if (nextTab) setActiveTab(nextTab);
      localStorage.setItem('MTA_APP_MODE', mode);
    },
    [appMode, activeTab, setActiveTab]
  );

  // Switch mode handler with history push + Invoice unsaved leave guard
  const handleModeChange = useCallback(
    (mode: AppMode, nextTab?: NavTab) => {
      if (appMode === 'invoice' && mode !== 'invoice' && invoiceLeaveGuardRef.current) {
        invoiceLeaveGuardRef.current(() => executeModeChange(mode, nextTab));
        return;
      }
      executeModeChange(mode, nextTab);
    },
    [appMode, executeModeChange]
  );

  // Thumb-accessible Back handler for Android
  const handleBackNavigation = useCallback(() => {
    if (previewModalLetter) {
      setPreviewModalLetter(null);
      return;
    }
    if (shareModalLetter) {
      setShareModalLetter(null);
      return;
    }
    if (isPoModalOpen) {
      setIsPoModalOpen(false);
      return;
    }
    if (isSidebarOpen) {
      setIsSidebarOpen(false);
      return;
    }

    if (appMode === 'penawaran') {
      if (activeTab !== 'rekap') {
        setActiveTab('rekap');
        return;
      }
    }
    // Return to dashboard (protected by invoice leave guard if active)
    handleModeChange('dashboard');
  }, [
    previewModalLetter,
    shareModalLetter,
    isPoModalOpen,
    isSidebarOpen,
    appMode,
    activeTab,
    setActiveTab,
    handleModeChange,
  ]);

  // Support native Android hardware/gesture back navigation
  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      if (e.state && e.state.formDrafting) {
        setAppMode('penawaran');
        setActiveTab('tambah');
        localStorage.setItem('MTA_APP_MODE', 'penawaran');
        return;
      }
      if (e.state && e.state.mode) {
        setAppMode(e.state.mode);
        localStorage.setItem('MTA_APP_MODE', e.state.mode);
        if (e.state.tab) setActiveTab(e.state.tab);
      } else {
        setAppMode('dashboard');
        localStorage.setItem('MTA_APP_MODE', 'dashboard');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [setActiveTab]);

  // Toast helper
  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  // Load Initial Data from IndexedDB
  const loadAllData = useCallback(async () => {
    try {
      const [loadedSettings, loadedLetters, loadedCustomers, loadedBasts, loadedInvoices] = await Promise.all([
        getCompanySettings(),
        getAllLetters(),
        getAllCustomers(),
        getAllBasts(),
        getAllInvoices(),
      ]);
      setSettings(loadedSettings);
      setLetters(loadedLetters);
      setCustomers(loadedCustomers);
      setBasts(loadedBasts);
      setInvoices(loadedInvoices);

      const savedEditId = localStorage.getItem(LETTER_EDIT_ID_KEY);
      if (savedEditId) {
        const found = loadedLetters.find((l) => l.id === savedEditId);
        if (found) {
          setActiveLetterForEdit(found);
        }
      }
    } catch (err) {
      console.error('Error loading data from IndexedDB:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    // 1. Initial Cloud Sync Check & Seeding
    initializeAndMigrateToCloud().catch((err) => {
      console.warn('Cloud database migration notice:', err);
    });

    // 2. Load Local / Initial Data
    loadAllData();

    // 3. Multi-device Real-time Listeners (Single Source of Truth with pending offline merge)
    const unsubSettings = subscribeSettings((newSettings) => {
      if (isMounted) setSettings(newSettings);
    });

    const unsubLetters = subscribeLetters((newList) => {
      if (isMounted) {
        setLetters((prev) => mergeSnapshotWithPending(newList, prev, 'MTA_PENDING_LETTERS'));
      }
    });

    const unsubCustomers = subscribeCustomers((newList) => {
      if (isMounted) {
        setCustomers((prev) => mergeSnapshotWithPending(newList, prev, 'MTA_PENDING_CUSTOMERS'));
      }
    });

    const unsubBasts = subscribeBasts((newList) => {
      if (isMounted) {
        setBasts((prev) => mergeSnapshotWithPending(newList, prev, 'MTA_PENDING_BASTS'));
      }
    });

    const loadAllDraftsSafely = async () => {
      try {
        const list = await getAllInvoiceDrafts();
        if (isMounted) setInvoiceDrafts(list);
      } catch {}
    };
    loadAllDraftsSafely();

    const unsubInvoices = subscribeInvoices((newList) => {
      if (isMounted) {
        setInvoices((prev) => mergeSnapshotWithPending(newList, prev, 'MTA_PENDING_INVOICES'));
      }
    });

    const unsubInvoiceDrafts = subscribeInvoiceDrafts(() => {
      if (isMounted) {
        loadAllDraftsSafely();
      }
    });

    const handleAppOnline = async () => {
      await flushPendingInvoiceDrafts().catch(() => 0);
      if (isMounted) {
        loadAllDraftsSafely();
      }
    };
    window.addEventListener('online', handleAppOnline);

    return () => {
      isMounted = false;
      unsubSettings();
      unsubLetters();
      unsubCustomers();
      unsubBasts();
      unsubInvoices();
      unsubInvoiceDrafts();
      window.removeEventListener('online', handleAppOnline);
    };
  }, [loadAllData]);

  // Sync Customer automatically from Surat Penawaran (Company or Recipient Name)
  const syncCustomerFromLetter = useCallback(async (letter: LetterData): Promise<boolean> => {
    const rawCompany = (letter.companyName || '').trim();
    const rawRecipient = (letter.recipientName || '').trim();
    if (!rawCompany && !rawRecipient) return false;

    const rawAddress = (letter.address || '').trim();
    const rawCity = (letter.city || '').trim();
    const cleanCity = rawCity && rawCity.toLowerCase() !== 'di tempat' ? rawCity : '';

    const currentList = customersRef.current;
    const existing = rawCompany
      ? currentList.find((c) => (c.companyName || '').trim().toLowerCase() === rawCompany.toLowerCase())
      : currentList.find(
          (c) =>
            !(c.companyName || '').trim() &&
            (c.recipientName || '').trim().toLowerCase() === rawRecipient.toLowerCase()
        );

    if (existing) {
      const nextRecipient = existing.recipientName?.trim() || rawRecipient;
      const nextAddress = existing.address?.trim() || rawAddress;
      const nextCity = existing.city?.trim() || cleanCity;
      const changed =
        nextRecipient !== (existing.recipientName || '') ||
        nextAddress !== (existing.address || '') ||
        nextCity !== (existing.city || '');

      if (changed) {
        const updatedCustomer: Customer = {
          ...existing,
          recipientName: nextRecipient,
          address: nextAddress,
          city: nextCity,
        };
        const updatedList = currentList.map((c) =>
          c.id === updatedCustomer.id ? updatedCustomer : c
        );
        customersRef.current = updatedList;
        setCustomers(updatedList);
        await saveCustomer(updatedCustomer);
      }
      return false;
    }

    const newCustomer: Customer = {
      id: `cust_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      companyName: rawCompany,
      recipientName: rawRecipient,
      address: rawAddress,
      city: cleanCity,
      phone: '',
      email: '',
      createdAt: new Date().toISOString(),
    };

    const updatedList = [...currentList, newCustomer].sort((a, b) =>
      (a.companyName || a.recipientName || '').localeCompare(
        b.companyName || b.recipientName || ''
      )
    );
    customersRef.current = updatedList;
    setCustomers(updatedList);
    await saveCustomer(newCustomer);
    return true;
  }, []);

  // Save Letter Handler
  const handleSaveLetter = async (letter: LetterData) => {
    try {
      const nowIso = new Date().toISOString();
      const savedLetter: LetterData = {
        ...letter,
        createdAt: letter.createdAt || nowIso,
        updatedAt: nowIso,
      };

      // Optimistically upsert in local state immediately so all saved letters stay visible
      setLetters((prev) => {
        const exists = prev.some((l) => l.id === savedLetter.id);
        const next = exists
          ? prev.map((l) => (l.id === savedLetter.id ? savedLetter : l))
          : [savedLetter, ...prev];
        return next.sort(
          (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        );
      });

      await saveLetter(savedLetter);
      await clearDraftLetter();
      clearSessionKey(LETTER_SESSION_KEY);
      localStorage.setItem(LETTER_EDIT_ID_KEY, savedLetter.id);
      const addedNewClient = await syncCustomerFromLetter(savedLetter);

      // Auto-increment sequence number if this was a new letter using current sequence
      const numMatch = (savedLetter.letterNumber || '').match(/\d+/);
      if (numMatch) {
        const usedSeq = parseInt(numMatch[0]);
        if (usedSeq >= (settings.nextSequenceNumber ?? 16)) {
          const updatedSettings = {
            ...settings,
            nextSequenceNumber: usedSeq + 1,
          };
          await saveCompanySettings(updatedSettings);
          setSettings(updatedSettings);
        }
      }

      setActiveLetterForEdit(savedLetter);
      showToast(
        addedNewClient
          ? `Surat ${savedLetter.letterNumber} disimpan & otomatis masuk ke Data Client!`
          : `Surat penawaran ${savedLetter.letterNumber} berhasil disimpan ke perangkat!`
      );
    } catch (err: any) {
      showToast('Gagal menyimpan surat: ' + (err.message || ''));
    }
  };

  // Download PDF Handler
  const handleDownloadPDF = async (letter: LetterData) => {
    try {
      syncCustomerFromLetter(letter).catch(() => {});
      await downloadLetterPDF(letter, settings);
      showToast('File PDF A4 resmi berhasil diunduh!');
    } catch (err: any) {
      showToast('Gagal mengunduh PDF: ' + (err.message || ''));
    }
  };

  // Share Modal for choosing WhatsApp or Email with PDF attached
  const handleSharePDF = (letter: LetterData) => {
    syncCustomerFromLetter(letter).catch(() => {});
    setShareModalLetter(letter);
  };

  // Preview Modal Handler
  const handlePreviewPDF = (letter: LetterData) => {
    syncCustomerFromLetter(letter).catch(() => {});
    setPreviewModalLetter(letter);
  };

  // Delete Letter
  const handleDeleteLetter = async (id: string) => {
    setLetters((prev) => prev.filter((l) => l.id !== id));
    if (activeLetterForEdit?.id === id) {
      setActiveLetterForEdit(null);
    }
    if (previewModalLetter?.id === id) {
      setPreviewModalLetter(null);
    }
    try {
      await deleteLetter(id);
      showToast('Surat penawaran berhasil dihapus permanen');
    } catch (err) {
      console.error('Delete letter error:', err);
      showToast('Gagal menghapus surat');
    }
  };

  // Edit Letter Trigger from Rekap
  const handleEditLetterFromRekap = (letter: LetterData) => {
    clearDraftLetter().catch(() => {});
    clearSessionKey(LETTER_SESSION_KEY);
    localStorage.setItem(LETTER_EDIT_ID_KEY, letter.id);
    setActiveLetterForEdit(letter);
    setLetterFormKey((k) => k + 1);
    setActiveTab('tambah');
  };

  // Convert Letter to Invoice
  const handleConvertToInvoice = useCallback(
    (letter: LetterData) => {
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
        id: `inv_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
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
                  name: letter.tradeIn?.name || 'Trade In Barang Bekas',
                  brand: '',
                  model: '',
                  condition: '',
                  serialNumber: '',
                  notes: '',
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

      setPreloadedInvoice(converted);
      handleModeChange('invoice');
      showToast(`Data penawaran ${letter.letterNumber} dimuat ke Invoice!`);
    },
    [invoices, settings, handleModeChange, showToast]
  );

  // Convert Purchase Order (Upload PO) directly to Invoice
  const handleConvertPoToInvoice = useCallback(
    (po: PurchaseOrderData) => {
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
        const total = Number(it.totalPrice) || Math.round(qty * price);
        return {
          id: `inv-po-item-${Date.now()}-${idx}`,
          category: 'A',
          description,
          qty,
          satuan: it.satuan || 'unit',
          price,
          total,
        };
      });

      const converted = normalizeInvoiceData({
        id: `inv_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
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
                  id: `inv-po-item-${Date.now()}-1`,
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

      setPreloadedInvoice(converted);
      handleModeChange('invoice');
      showToast(`Data PO ${po.nomorPo || ''} berhasil ditarik ke Invoice!`);
    },
    [invoices, settings, handleModeChange, showToast]
  );

  // Convert Purchase Order (Upload PO) directly to BAST
  const handleConvertPoToBast = useCallback(
    (po: PurchaseOrderData) => {
      const today = new Date().toISOString().slice(0, 10);
      const bastNumber = generateNomorBastBaru(basts);

      const mappedItems: BastItem[] = (po.items || []).map((it, idx) => {
        const name = (it.itemName || '').trim();
        const spec = (it.itemSpec || '').trim();
        const fullName =
          spec && name && !name.toLowerCase().includes(spec.toLowerCase())
            ? `${name} ${spec}`
            : name || spec;
        const qtySuffix = it.qty && it.qty > 1 ? ` (${it.qty} ${it.satuan || 'unit'})` : '';
        return {
          id: `bast-po-item-${Date.now()}-${idx}`,
          name: `${fullName}${qtySuffix}`.trim(),
          keterangan: 'Sesuai',
        };
      });

      const converted: BastData = {
        id: `bast_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        nomorBast: bastNumber,
        nomorPo: po.nomorPo || '',
        tanggalBast: today,
        hariTerbilang: generateHariTerbilang(today),
        pihakPertamaNama: po.picName || '',
        pihakPertamaJabatan: '',
        pihakPertamaPerusahaan: po.buyerCompany || '',
        pihakPertamaAlamat: po.buyerAddress || po.deliveryAddress || '',
        pihakKeduaNama: settings.signatoryName || 'MUHAMAD RIDHO',
        pihakKeduaAlamat:
          settings.address ||
          'Jln. Letda Nasir No. 58 Bogor, 16966 Kel. Cikeas Udik Kec. Gunung Putri Bogor',
        items:
          mappedItems.length > 0
            ? mappedItems
            : [
                {
                  id: `bast-po-item-${Date.now()}-1`,
                  name: '',
                  keterangan: 'Sesuai',
                },
              ],
        tanggalMulai: today,
        tanggalSelesai: today,
        kota: settings.city || 'Bogor',
        status: 'Selesai',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      setPreloadedBast(converted);
      handleModeChange('bast');
      showToast(`Data PO ${po.nomorPo || ''} berhasil ditarik ke BAST!`);
    },
    [basts, settings, handleModeChange, showToast]
  );

  // Customer handlers
  const handleSaveCustomer = async (cust: Customer) => {
    await saveCustomer(cust);
    await loadAllData();
  };

  const handleBatchImportCustomers = async (newList: Customer[]) => {
    const count = await saveBatchCustomers(newList);
    await loadAllData();
    return count;
  };

  const handleDeleteCustomer = async (id: string) => {
    setCustomers((prev) => prev.filter((c) => c.id !== id));
    try {
      await deleteCustomer(id);
      showToast('Data client berhasil dihapus');
    } catch (err) {
      console.error('Delete customer error:', err);
      showToast('Gagal menghapus client');
    }
  };

  // Settings handlers
  const handleSaveSettings = async (newSettings: CompanySettings) => {
    await saveCompanySettings(newSettings);
    setSettings(newSettings);
  };

  // Reset to brand new empty letter
  const handleResetToNewLetter = async () => {
    await clearDraftLetter();
    clearSessionKey(LETTER_SESSION_KEY);
    clearSessionKey(LETTER_EDIT_ID_KEY);
    setActiveLetterForEdit(null);
    setLetterFormKey((k) => k + 1);
    setActiveTab('tambah');
    showToast('Formulir surat baru disiapkan');
  };

  // Tab switch handler for Surat Penawaran
  const handleTabChange = async (nextTab: NavTab) => {
    if (nextTab === 'tambah') {
      await clearDraftLetter();
      clearSessionKey(LETTER_SESSION_KEY);
      clearSessionKey(LETTER_EDIT_ID_KEY);
      setActiveLetterForEdit(null);
      setLetterFormKey((k) => k + 1);
    } else {
      clearSessionKey(LETTER_SESSION_KEY);
      clearSessionKey(LETTER_EDIT_ID_KEY);
    }
    setActiveTab(nextTab);
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col items-center justify-center p-4">
        <div className="w-14 h-14 rounded-2xl overflow-hidden p-0.5 bg-blue-900 shadow-xl border border-blue-500/30 flex items-center justify-center animate-pulse">
          <img src="/pwa-192x192.png" alt="Adm MTA" className="w-full h-full object-cover rounded-xl" />
        </div>
        <p className="mt-3 font-bold text-xs text-slate-700 tracking-wide">Memuat Adm MTA...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col font-sans select-none antialiased">
      {/* 1. STICKY TOP HEADER (WHEN NOT IN DASHBOARD) */}
      {appMode !== 'dashboard' && (
        <Header
          appMode={appMode}
          onModeChange={handleModeChange}
          onOpenSidebar={() => setIsSidebarOpen(true)}
          onToast={showToast}
        />
      )}

      {/* 2. MAIN ACTIVE VIEW CONTENT */}
      <main className={`flex-1 w-full ${appMode !== 'dashboard' ? 'pb-24 sm:pb-28' : ''}`}>
        {/* GLOBAL DRAFT INVOICE RECOVERY NOTICE WHEN OUTSIDE INVOICE MODULE */}
        {invoiceDrafts.length > 0 && appMode !== 'invoice' && !dismissDraftBanner && (
          <div className="max-w-5xl mx-auto px-2.5 sm:px-4 pt-3">
            <div className="bg-amber-50 border-2 border-amber-400 rounded-2xl p-3 sm:p-3.5 shadow-md space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                    <FileClock className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-black text-xs sm:text-sm text-amber-950 uppercase tracking-wide">
                      DITEMUKAN DRAFT INVOICE YANG BELUM SELESAI
                    </h3>
                    <p className="text-[11px] text-amber-900">
                      {invoiceDrafts[0].data.invoiceNumber || '(Tanpa Nomor)'} •{' '}
                      <strong className="uppercase">
                        {invoiceDrafts[0].data.companyName ||
                          invoiceDrafts[0].data.recipientName ||
                          'Klien Belum Diisi'}
                      </strong>{' '}
                      • Rp{' '}
                      {formatNumberIndo(
                        calculateInvoiceTotals(invoiceDrafts[0].data).grandTotal
                      )}
                      {invoiceDrafts.length > 1
                        ? ` (+${invoiceDrafts.length - 1} draft lainnya)`
                        : ''}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setDismissDraftBanner(true)}
                  className="p-1 text-amber-700 hover:bg-amber-200/70 rounded-lg"
                  title="Tutup sementara (draft tidak dihapus)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPreloadedInvoiceDraft(invoiceDrafts[0]);
                    handleModeChange('invoice');
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#0b223d] hover:bg-blue-900 text-white font-bold text-xs shadow-xs"
                >
                  <Play className="w-3.5 h-3.5 text-sky-400" />
                  <span>Lanjutkan Draft</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDraftDeleteCandidate(invoiceDrafts[0].draftId)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs border border-rose-300"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus Draft</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPreloadedInvoiceDraft(null);
                    setPreloadedInvoice(null);
                    setForceNewInvoiceNonce((n) => n + 1);
                    handleModeChange('invoice');
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white hover:bg-amber-100 text-amber-950 font-bold text-xs border border-amber-300"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Buat Invoice Baru</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODE: DASHBOARD / BERANDA UTAMA (MOCKUP HVAC MTA) */}
        {appMode === 'dashboard' ? (
          <DashboardBeranda
            settings={settings}
            letters={letters}
            basts={basts}
            invoices={invoices}
            customers={customers}
            onToast={showToast}
            onSelectModule={(mode) => {
              handleModeChange(mode);
              if (mode === 'penawaran') setActiveTab('rekap');
            }}
            onOpenPengaturan={() => {
              handleModeChange('penawaran');
              setActiveTab('pengaturan');
            }}
            onOpenClientData={() => {
              handleModeChange('penawaran');
              setActiveTab('pelanggan');
            }}
            onOpenPoTracker={() => {
              setIsPoModalOpen(true);
            }}
            onOpenPanduan={() => handleModeChange('panduan')}
            onOpenSidebar={() => setIsSidebarOpen(true)}
          />
        ) : appMode === 'bast' ? (
          /* MODE: BAST MTA (BERITA ACARA SERAH TERIMA) */
          <BastModule
            settings={settings}
            customers={customers}
            letters={letters}
            initialEditingBast={preloadedBast}
            onClearInitialBast={() => setPreloadedBast(null)}
            onToast={showToast}
          />
        ) : appMode === 'invoice' ? (
          /* MODE: INVOICE MTA */
          <InvoiceModule
            settings={settings}
            customers={customers}
            letters={letters}
            initialEditingInvoice={preloadedInvoice}
            onClearInitialInvoice={() => setPreloadedInvoice(null)}
            initialDraft={preloadedInvoiceDraft}
            onClearInitialDraft={() => setPreloadedInvoiceDraft(null)}
            forceNewNonce={forceNewInvoiceNonce}
            onRegisterLeaveGuard={registerInvoiceLeaveGuard}
            onDraftsUpdated={setInvoiceDrafts}
            onToast={showToast}
          />
        ) : appMode === 'gaji' ? (
          /* MODE: SLIP GAJI MTA */
          <SalaryModule
            settings={settings}
            onSaveSettings={handleSaveSettings}
            onToast={showToast}
          />
        ) : appMode === 'upload-po' ? (
          /* MODE: UPLOAD PO DENGAN AI OCR & DOKUMEN */
          <div className="max-w-5xl mx-auto px-3 sm:px-4 py-4">
            <UploadPoModule
              onNavigateToInvoice={handleConvertPoToInvoice}
              onNavigateToBast={handleConvertPoToBast}
            />
          </div>
        ) : appMode === 'panduan' ? (
          /* MODE: PANDUAN PENGGUNAAN APLIKASI */
          <PanduanAplikasi
            onNavigate={(mode, tab) => {
              handleModeChange(mode);
              if (tab) handleTabChange(tab as NavTab);
            }}
            onOpenPoTracker={() => setIsPoModalOpen(true)}
          />
        ) : (
          /* MODE: SURAT PENAWARAN HARGA (SP MTA) */
          <div className="w-full">
            {/* SUBNAV UNTUK SURAT PENAWARAN */}
            <div className="bg-[#0b223d]/90 backdrop-blur-md border-b border-blue-900/50 sticky top-12 sm:top-13 z-30 px-2 sm:px-4 py-1.5">
              <div className="max-w-5xl mx-auto flex items-center justify-between overflow-x-auto gap-1.5 scrollbar-none">
                <div className="flex items-center gap-1 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => handleTabChange('tambah')}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                      activeTab === 'tambah'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-sky-200 hover:text-white hover:bg-blue-900/50'
                    }`}
                  >
                    <span>+ Buat Surat</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleTabChange('rekap')}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                      activeTab === 'rekap'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-sky-200 hover:text-white hover:bg-blue-900/50'
                    }`}
                  >
                    <span>Rekap Surat ({letters.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleTabChange('pelanggan')}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                      activeTab === 'pelanggan'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-sky-200 hover:text-white hover:bg-blue-900/50'
                    }`}
                  >
                    <span>Data Client ({customers.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleTabChange('pengaturan')}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                      activeTab === 'pengaturan'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-sky-200 hover:text-white hover:bg-blue-900/50'
                    }`}
                  >
                    <span>Pengaturan</span>
                  </button>
                </div>
              </div>
            </div>

            {activeTab === 'tambah' && (
              <FormTambahSurat
                key={letterFormKey}
                initialLetter={activeLetterForEdit}
                settings={settings}
                customers={customers}
                onSave={handleSaveLetter}
                onDownloadPDF={handleDownloadPDF}
                onSharePDF={handleSharePDF}
                onPreviewPDF={handlePreviewPDF}
                onToast={showToast}
                onResetToNew={handleResetToNewLetter}
              />
            )}

            {activeTab === 'rekap' && (
              <RekapSurat
                letters={letters}
                settings={settings}
                onEditLetter={handleEditLetterFromRekap}
                onPreviewLetter={handlePreviewPDF}
                onDownloadLetter={handleDownloadPDF}
                onShareLetter={handleSharePDF}
                onDeleteLetter={handleDeleteLetter}
                onConvertToInvoice={handleConvertToInvoice}
                onCreateNew={() => handleTabChange('tambah')}
                onToast={showToast}
              />
            )}

            {activeTab === 'pelanggan' && (
              <DataPelanggan
                customers={customers}
                onSaveCustomer={handleSaveCustomer}
                onBatchImport={handleBatchImportCustomers}
                onDeleteCustomer={handleDeleteCustomer}
                onToast={showToast}
              />
            )}

            {activeTab === 'pengaturan' && (
              <Pengaturan
                settings={settings}
                onSaveSettings={handleSaveSettings}
                onRefreshAllData={loadAllData}
                onToast={showToast}
              />
            )}
          </div>
        )}
      </main>

      {/* 2B. ANDROID MOBILE THUMB NAVIGATION BAR */}
      {appMode !== 'dashboard' && (
        <BottomNav
          onGoHome={() => handleModeChange('dashboard')}
          onBack={handleBackNavigation}
          onOpenSidebar={() => setIsSidebarOpen(true)}
        />
      )}

      {/* 3. SIDEBAR DRAWER (GLOBAL) */}
      <SidebarDrawer
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        settings={settings}
        onNavigate={(mode, tab) => {
          handleModeChange(mode, tab as NavTab);
        }}
        onOpenPoTracker={() => {
          if (appMode === 'invoice' && invoiceLeaveGuardRef.current) {
            invoiceLeaveGuardRef.current(() => setIsPoModalOpen(true));
            return;
          }
          setIsPoModalOpen(true);
        }}
      />

      {/* 3B. PO TRACKER MODAL */}
      {isPoModalOpen && (
        <PoTrackerModal
          isOpen={isPoModalOpen}
          onClose={() => setIsPoModalOpen(false)}
          letters={letters}
          basts={basts}
          invoices={invoices}
          onOpenLetter={(letter) => {
            setIsPoModalOpen(false);
            handleEditLetterFromRekap(letter);
          }}
          onOpenBast={(bast) => {
            setIsPoModalOpen(false);
            setPreloadedBast(bast);
            handleModeChange('bast');
          }}
          onOpenInvoice={(inv) => {
            setIsPoModalOpen(false);
            setPreloadedInvoice(inv);
            handleModeChange('invoice');
          }}
        />
      )}

      {/* 4. MODAL PREVIEW DOKUMEN SURAT PENAWARAN */}
      {previewModalLetter && (
        <PDFPreviewModal
          isOpen={Boolean(previewModalLetter)}
          onClose={() => setPreviewModalLetter(null)}
          letter={previewModalLetter}
          settings={settings}
          onToast={showToast}
          onShareClick={(l) => {
            setPreviewModalLetter(null);
            setShareModalLetter(l);
          }}
          onConvertToInvoice={(l) => {
            setPreviewModalLetter(null);
            handleConvertToInvoice(l);
          }}
        />
      )}

      {/* 5. MODAL PILIHAN BAGIKAN (WA / EMAIL DENGAN PDF TERLAMPIR) */}
      {shareModalLetter && (
        <ShareModal
          isOpen={Boolean(shareModalLetter)}
          onClose={() => setShareModalLetter(null)}
          letter={shareModalLetter}
          settings={settings}
          onToast={showToast}
        />
      )}

      {/* 6. TOAST NOTIFICATION BADGE */}
      {toast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 max-w-sm w-[90%] bg-slate-900/95 text-white text-xs font-semibold px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2.5 backdrop-blur-md border border-slate-700 animate-in fade-in slide-in-from-top-4 duration-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="flex-1 leading-snug">{toast}</span>
        </div>
      )}

      {/* 6B. KONFIRMASI HAPUS DRAFT GLOBAL */}
      {draftDeleteCandidate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-xl w-full max-w-xs p-4 shadow-2xl text-slate-800 space-y-3">
            <h3 className="text-center font-bold text-sm text-slate-900">
              Hapus Draft Invoice ini?
            </h3>
            <p className="text-[11px] text-slate-500 text-center">
              Data pada draft ini akan dihapus permanen.
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDraftDeleteCandidate(null)}
                className="flex-1 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = draftDeleteCandidate;
                  setDraftDeleteCandidate(null);
                  await deleteInvoiceDraft(id);
                  const updated = await getAllInvoiceDrafts();
                  setInvoiceDrafts(updated);
                  showToast('Draft invoice dihapus');
                }}
                className="flex-1 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-xs font-bold text-white shadow-xs"
              >
                Hapus Draft
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 7. POP-UP NOTIFIKASI UPDATE APLIKASI (PWA) */}
      <PWAUpdatePrompt />
    </div>
  );
}
