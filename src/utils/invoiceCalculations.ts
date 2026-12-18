import type {
  InvoiceData,
  InvoiceDiscountType,
  InvoiceItem,
  InvoiceItemCategory,
  InvoiceTradeInItem,
} from '../types/invoice.ts';
import { formatSentenceCase } from './textFormat.ts';

/**
 * Indonesian Numbers to Words (Terbilang)
 */
export function angkaKeTerbilang(nilai: number): string {
  const bilangan = Math.floor(Math.abs(Number.isFinite(nilai) ? nilai : 0));
  if (bilangan === 0) return 'Nol Rupiah';

  const kata = [
    '',
    'Satu',
    'Dua',
    'Tiga',
    'Empat',
    'Lima',
    'Enam',
    'Tujuh',
    'Delapan',
    'Sembilan',
    'Sepuluh',
    'Sebelas',
  ];

  function konversi(n: number): string {
    if (n < 12) {
      return kata[n];
    } else if (n < 20) {
      return konversi(n - 10) + ' Belas';
    } else if (n < 100) {
      return konversi(Math.floor(n / 10)) + ' Puluh ' + konversi(n % 10);
    } else if (n < 200) {
      return 'Seratus ' + konversi(n - 100);
    } else if (n < 1000) {
      return konversi(Math.floor(n / 100)) + ' Ratus ' + konversi(n % 100);
    } else if (n < 2000) {
      return 'Seribu ' + konversi(n - 1000);
    } else if (n < 1000000) {
      return konversi(Math.floor(n / 1000)) + ' Ribu ' + konversi(n % 1000);
    } else if (n < 1000000000) {
      return konversi(Math.floor(n / 1000000)) + ' Juta ' + konversi(n % 1000000);
    } else if (n < 1000000000000) {
      return konversi(Math.floor(n / 1000000000)) + ' Milyar ' + konversi(n % 1000000000);
    } else {
      return konversi(Math.floor(n / 1000000000000)) + ' Triliun ' + konversi(n % 1000000000000);
    }
  }

  const hasil = konversi(bilangan).replace(/\s+/g, ' ').trim();
  return `${hasil} Rupiah`;
}

export function sanitizePositiveNumber(val: unknown, allowFloat = false): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return allowFloat ? num : Math.round(num);
}

export function sanitizeCategory(cat?: string): InvoiceItemCategory {
  return cat === 'B' ? 'B' : 'A';
}

export function normalizeInvoiceItem(item: Partial<InvoiceItem>, fallbackIdPrefix = 'item'): InvoiceItem {
  const qty = sanitizePositiveNumber(item.qty, true);
  const price = sanitizePositiveNumber(item.price, false);
  const rawDesc = typeof item.description === 'string' ? item.description : '';
  const rawSatuan =
    typeof item.satuan === 'string' && item.satuan.length > 0 ? item.satuan : 'Unit';
  return {
    id: item.id || `${fallbackIdPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    category: sanitizeCategory(item.category),
    description: formatSentenceCase(rawDesc),
    qty,
    satuan: formatSentenceCase(rawSatuan) || 'Unit',
    price,
    total: Math.round(qty * price),
  };
}

export function normalizeInvoiceItems(items?: InvoiceItem[]): InvoiceItem[] {
  if (!Array.isArray(items)) return [];
  const normalized = items.map((it, idx) => normalizeInvoiceItem(it, `inv-it-${idx}`));
  const itemsA = normalized.filter((it) => sanitizeCategory(it.category) === 'A');
  const itemsB = normalized.filter((it) => sanitizeCategory(it.category) === 'B');
  return [...itemsA, ...itemsB];
}

export function normalizeTradeInItems(invoice: Partial<InvoiceData>): InvoiceTradeInItem[] {
  if (Array.isArray(invoice.tradeInItems)) {
    return invoice.tradeInItems.map((ti, idx) => {
      const qty = ti.qty !== undefined ? sanitizePositiveNumber(ti.qty, true) : 1;
      const satuan =
        typeof ti.satuan === 'string' && ti.satuan.length > 0
          ? formatSentenceCase(ti.satuan)
          : 'Unit';
      const price =
        ti.price !== undefined
          ? sanitizePositiveNumber(ti.price, false)
          : sanitizePositiveNumber(ti.value, false);
      const total = Math.round(qty * price);
      return {
        id: ti.id || `ti-${Date.now()}-${idx}`,
        name: typeof ti.name === 'string' ? formatSentenceCase(ti.name) : '',
        qty,
        satuan: satuan || 'Unit',
        price,
        value: total,
      };
    });
  }

  // Backward compatibility: convert legacy single trade-in field into 1 item
  const legacyVal = sanitizePositiveNumber(invoice.tradeInValue, false);
  if (invoice.tradeInActive && legacyVal > 0) {
    return [
      {
        id: 'legacy-tradein-1',
        name: formatSentenceCase((invoice.tradeInName || 'Trade in barang bekas').trim()),
        qty: 1,
        satuan: 'Unit',
        price: legacyVal,
        value: legacyVal,
      },
    ];
  }

  return [];
}

export interface CalculatedInvoiceTotals {
  itemsA: InvoiceItem[];
  itemsB: InvoiceItem[];
  allItems: InvoiceItem[];
  validItemsA: InvoiceItem[];
  validItemsB: InvoiceItem[];
  subtotalA: number;
  subtotalB: number;
  subtotal: number;
  discountActive: boolean;
  discountType: InvoiceDiscountType;
  discountValue: number;
  discountAmount: number;
  discountExceeded: boolean;
  afterDiscount: number;
  ppnActive: boolean;
  ppnPercent: number;
  ppnAmount: number;
  tradeInItems: InvoiceTradeInItem[];
  totalTradeIn: number;
  totalBeforeDp: number;
  dpActive: boolean;
  dpType: InvoiceDiscountType;
  dpValue: number;
  dpAmount: number;
  dpExceeded: boolean;
  grandTotal: number;
  terbilang: string;
  emptyItemWithPriceCount: number;
}

/**
 * Single Source of Truth for all Invoice calculations.
 * Used identically across FormInvoice, Database save, InvoicePreviewModal, DaftarInvoice, and PDF generator.
 */
export function calculateInvoiceTotals(invoice: Partial<InvoiceData>): CalculatedInvoiceTotals {
  const allItems = normalizeInvoiceItems(invoice.items);
  const itemsA = allItems.filter((it) => sanitizeCategory(it.category) === 'A');
  const itemsB = allItems.filter((it) => sanitizeCategory(it.category) === 'B');

  // Rule: empty items (blank description) must NOT be counted in totals
  const validItemsA = itemsA.filter((it) => it.description.trim().length > 0);
  const validItemsB = itemsB.filter((it) => it.description.trim().length > 0);

  const emptyItemWithPriceCount = allItems.filter(
    (it) => it.description.trim().length === 0 && it.total > 0
  ).length;

  const subtotalA = validItemsA.reduce((sum, it) => sum + Math.round(it.qty * it.price), 0);
  const subtotalB = validItemsB.reduce((sum, it) => sum + Math.round(it.qty * it.price), 0);
  const subtotal = subtotalA + subtotalB;

  const discountActive = Boolean(invoice.discountActive);
  const discountType: InvoiceDiscountType =
    invoice.discountType === 'percent' ? 'percent' : 'nominal';
  const rawDiscountVal = sanitizePositiveNumber(invoice.discountValue, discountType === 'percent');

  let discountValue = rawDiscountVal;
  let discountAmount = 0;
  let discountExceeded = false;

  if (discountActive) {
    if (discountType === 'percent') {
      if (rawDiscountVal > 100) {
        discountExceeded = true;
        discountValue = 100;
      }
      discountAmount = Math.round((subtotal * discountValue) / 100);
    } else {
      if (rawDiscountVal > subtotal && subtotal > 0) {
        discountExceeded = true;
      }
      discountValue = Math.round(rawDiscountVal);
      discountAmount = Math.min(subtotal, discountValue);
    }
  } else {
    discountValue = rawDiscountVal;
    discountAmount = 0;
  }

  discountAmount = Math.min(subtotal, Math.max(0, discountAmount));
  const afterDiscount = Math.max(0, subtotal - discountAmount);

  const ppnActive = Boolean(invoice.ppnActive);
  const ppnPercent = sanitizePositiveNumber(invoice.ppnPercent ?? 11, true);
  const ppnAmount = ppnActive && ppnPercent > 0 ? Math.round((afterDiscount * ppnPercent) / 100) : 0;

  const tradeInItems = normalizeTradeInItems(invoice);
  const totalTradeIn = tradeInItems.reduce(
    (sum, ti) => sum + sanitizePositiveNumber(ti.value, false),
    0
  );

  const totalBeforeDp = Math.max(0, afterDiscount + ppnAmount - totalTradeIn);

  const dpActive = Boolean(invoice.dpActive);
  const dpType: InvoiceDiscountType =
    invoice.dpType === 'percent' ? 'percent' : 'nominal';
  const rawDpVal = sanitizePositiveNumber(invoice.dpValue, dpType === 'percent');

  let dpValue = rawDpVal;
  let dpAmount = 0;
  let dpExceeded = false;

  if (dpActive) {
    if (dpType === 'percent') {
      if (rawDpVal > 100) {
        dpExceeded = true;
        dpValue = 100;
      }
      dpAmount = Math.round((totalBeforeDp * dpValue) / 100);
    } else {
      if (rawDpVal > totalBeforeDp && totalBeforeDp > 0) {
        dpExceeded = true;
      }
      dpValue = Math.round(rawDpVal);
      dpAmount = Math.min(totalBeforeDp, dpValue);
    }
  } else {
    dpValue = rawDpVal;
    dpAmount = 0;
  }

  dpAmount = Math.min(totalBeforeDp, Math.max(0, dpAmount));
  const grandTotal = Math.max(0, totalBeforeDp - dpAmount);
  const terbilang = angkaKeTerbilang(grandTotal);

  return {
    itemsA,
    itemsB,
    allItems,
    validItemsA,
    validItemsB,
    subtotalA,
    subtotalB,
    subtotal,
    discountActive,
    discountType,
    discountValue,
    discountAmount,
    discountExceeded,
    afterDiscount,
    ppnActive,
    ppnPercent,
    ppnAmount,
    tradeInItems,
    totalTradeIn,
    totalBeforeDp,
    dpActive,
    dpType,
    dpValue,
    dpAmount,
    dpExceeded,
    grandTotal,
    terbilang,
    emptyItemWithPriceCount,
  };
}

/**
 * Normalizes any InvoiceData object (legacy or v2) with consistent subtotals, discount, tradeInItems, and grand total.
 */
export function normalizeInvoiceData(
  invoice: InvoiceData,
  options?: { filterEmptyItems?: boolean; filterEmptyTradeIns?: boolean }
): InvoiceData {
  const calc = calculateInvoiceTotals(invoice);
  const finalItems = options?.filterEmptyItems
    ? [...calc.validItemsA, ...calc.validItemsB]
    : calc.allItems;

  const finalTradeIns = options?.filterEmptyTradeIns
    ? calc.tradeInItems.filter(
        (ti) => ti.name.trim().length > 0 || ti.value > 0 || (ti.price || 0) > 0
      )
    : calc.tradeInItems;

  const firstTradeInName =
    finalTradeIns.length === 1
      ? finalTradeIns[0].name || 'Trade In Barang Bekas'
      : finalTradeIns.length > 1
      ? `Trade In (${finalTradeIns.length} barang)`
      : invoice.tradeInName || '';

  return {
    ...invoice,
    items: finalItems,
    subtotalA: calc.subtotalA,
    subtotalB: calc.subtotalB,
    subtotal: calc.subtotal,
    discountActive: calc.discountActive,
    discountType: calc.discountType,
    discountValue: calc.discountValue,
    discountAmount: calc.discountAmount,
    afterDiscount: calc.afterDiscount,
    dpActive: calc.dpActive,
    dpType: calc.dpType,
    dpValue: calc.dpValue,
    dpAmount: calc.dpAmount,
    tradeInActive: finalTradeIns.length > 0 && calc.totalTradeIn > 0,
    tradeInName: firstTradeInName,
    tradeInValue: calc.totalTradeIn,
    tradeInItems: finalTradeIns,
    totalTradeIn: calc.totalTradeIn,
    total: calc.grandTotal,
    terbilang: calc.terbilang,
  };
}

export function resolveReferensiPesanan(invoice: Partial<InvoiceData> | null | undefined): string {
  if (!invoice) return '';
  const manual = (invoice.referensiPesanan || '').trim();
  if (manual) return manual;
  const po = (invoice.nomorPo || '').trim();
  if (po && po !== '-') return `Sesuai dengan Nomor PO ${po}`;
  return '';
}

export function hasMeaningfulInvoiceDraftContent(data?: Partial<InvoiceData> | null): boolean {
  if (!data) return false;
  if ((data.companyName || '').trim()) return true;
  if ((data.recipientName || '').trim()) return true;
  if ((data.address || '').trim()) return true;
  if ((data.nomorPo || '').trim()) return true;
  if ((data.referensiPesanan || '').trim()) return true;
  if (
    Array.isArray(data.items) &&
    data.items.some((it) => (it.description || '').trim() || (Number(it.price) || 0) > 0)
  ) {
    return true;
  }
  if (
    Array.isArray(data.tradeInItems) &&
    data.tradeInItems.some(
      (ti) =>
        (ti.name || '').trim() ||
        (Number(ti.value) || 0) > 0 ||
        (Number(ti.price) || 0) > 0
    )
  ) {
    return true;
  }
  if (data.discountActive && (Number(data.discountValue) || 0) > 0) return true;
  if (data.dpActive && (Number(data.dpValue) || 0) > 0) return true;
  return false;
}
