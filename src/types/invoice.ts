export type InvoiceItemCategory = 'A' | 'B';
export type InvoiceDiscountType = 'percent' | 'nominal';

export interface InvoiceItem {
  id: string;
  category?: InvoiceItemCategory; // 'A' (Barang / Material) | 'B' (Jasa / Pekerjaan). Legacy defaults to 'A'
  description: string;
  qty: number;
  satuan: string;
  price: number;
  total: number;
}

export interface InvoiceTradeInItem {
  id: string;
  name: string; // Deskripsi
  qty?: number; // Jumlah
  satuan?: string; // Satuan
  price?: number; // Harga
  value: number; // Total (qty * price)
  brand?: string;
  model?: string;
  condition?: string;
  serialNumber?: string;
  notes?: string;
}

export interface InvoiceData {
  id: string;
  invoiceNumber: string;
  invoiceDate: string; // YYYY-MM-DD
  nomorPo: string; // Sesuai dengan Nomor PO ...
  referensiPesanan?: string; // Teks manual untuk kolom Referensi Pesanan
  companyName: string; // Kepada: Nama Perusahaan Klien
  recipientName: string; // Kepada: Nama Kontak / PIC
  address: string; // Kepada: Alamat Klien
  items: InvoiceItem[];
  subtotalA?: number;
  subtotalB?: number;
  tradeInActive: boolean;
  tradeInName?: string;
  tradeInValue?: number;
  tradeInItems?: InvoiceTradeInItem[];
  totalTradeIn?: number;
  discountActive: boolean;
  discountType?: InvoiceDiscountType;
  discountValue?: number; // Input value (% or nominal Rp)
  discountAmount?: number; // Calculated nominal Rp deducted
  afterDiscount?: number; // Subtotal - discountAmount
  dpActive?: boolean;
  dpType?: InvoiceDiscountType;
  dpValue?: number; // Input value (% or nominal Rp)
  dpAmount?: number; // Calculated nominal Rp deducted as Down Payment
  ppnActive: boolean;
  ppnPercent?: number;
  subtotal: number; // subtotalA + subtotalB
  total: number; // Grand Total / Sisa Pembayaran
  terbilang: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  signatoryName: string;
  status: 'Lunas' | 'Belum Lunas' | 'Draft';
  draftId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceDraftRecord {
  draftId: string;
  editingInvoiceId: string | null;
  data: InvoiceData;
  syncStatus?: 'synced' | 'pending';
  createdAt: string;
  updatedAt: string;
}
