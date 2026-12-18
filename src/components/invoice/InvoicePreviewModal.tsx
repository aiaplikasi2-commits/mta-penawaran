import React, { useState, useEffect } from 'react';
import {
  Printer,
  Download,
  Share2,
  Trash2,
  Copy,
  Check,
  X,
} from 'lucide-react';
import type { InvoiceData } from '../../types/invoice.ts';
import type { CompanySettings } from '../../types/index.ts';
import { formatInvoiceDate, downloadInvoicePDF } from '../../services/invoicePdfGenerator.ts';
import { formatNumberIndo } from '../../services/pdfGenerator.ts';
import { calculateInvoiceTotals, resolveReferensiPesanan } from '../../utils/invoiceCalculations.ts';
import { formatSentenceCase } from '../../utils/textFormat.ts';

interface InvoicePreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoice: InvoiceData | null;
  settings: CompanySettings;
  onDelete?: (id: string) => void;
  onUpdateReferensi?: (invoice: InvoiceData, manualText: string) => void;
  onToast: (msg: string) => void;
}

export const InvoicePreviewModal: React.FC<InvoicePreviewModalProps> = ({
  isOpen,
  onClose,
  invoice,
  settings,
  onDelete,
  onUpdateReferensi,
  onToast,
}) => {
  const [isCopied, setIsCopied] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [manualReferensi, setManualReferensi] = useState('');

  useEffect(() => {
    if (invoice) {
      setManualReferensi(resolveReferensiPesanan(invoice));
    }
  }, [invoice?.id, invoice?.referensiPesanan, invoice?.nomorPo]);

  if (!isOpen || !invoice) return null;

  const commitReferensi = (rawVal = manualReferensi): InvoiceData => {
    const trimmed = rawVal.trim();
    const defaultFromPo = resolveReferensiPesanan({ ...invoice, referensiPesanan: '' });
    const nextReferensi = trimmed === defaultFromPo ? '' : trimmed;
    const updatedInvoice: InvoiceData = {
      ...invoice,
      referensiPesanan: nextReferensi,
    };
    const resolvedDisplay = resolveReferensiPesanan(updatedInvoice);
    setManualReferensi(resolvedDisplay);
    if ((invoice.referensiPesanan || '') !== nextReferensi) {
      onUpdateReferensi?.(updatedInvoice, nextReferensi);
    }
    return updatedInvoice;
  };

  const calc = calculateInvoiceTotals(invoice);
  const pdfFileName = `${invoice.invoiceNumber.replace(/[/\\?%*:|"<>]/g, '_')}_${(invoice.companyName || 'INVOICE').replace(/[^a-zA-Z0-9]/g, '_')}.pdf`;

  const hasBothCategories = calc.validItemsA.length > 0 && calc.validItemsB.length > 0;
  const singleCategoryItems = calc.validItemsA.length > 0 ? calc.validItemsA : calc.validItemsB;

  const handleCopyText = async () => {
    const linesA = calc.validItemsA
      .map(
        (it, idx) =>
          `  ${idx + 1}. ${formatSentenceCase(it.description)} | ${it.qty} ${formatSentenceCase(it.satuan || 'Unit')} x Rp ${formatNumberIndo(it.price)} = Rp ${formatNumberIndo(it.total)}`
      )
      .join('\n');
    const linesB = calc.validItemsB
      .map(
        (it, idx) =>
          `  ${idx + 1}. ${formatSentenceCase(it.description)} | ${it.qty} ${formatSentenceCase(it.satuan || 'Unit')} x Rp ${formatNumberIndo(it.price)} = Rp ${formatNumberIndo(it.total)}`
      )
      .join('\n');
    const singleLines = singleCategoryItems
      .map(
        (it, idx) =>
          `${idx + 1}. ${formatSentenceCase(it.description)} | ${it.qty} ${formatSentenceCase(it.satuan || 'Unit')} x Rp ${formatNumberIndo(it.price)} = Rp ${formatNumberIndo(it.total)}`
      )
      .join('\n');
    const tradeInLines = calc.tradeInItems
      .map(
        (ti, idx) =>
          `  ${idx + 1}. ${formatSentenceCase(ti.name || '-')} | ${ti.qty ?? 1} ${formatSentenceCase(ti.satuan || 'Unit')} x Rp ${formatNumberIndo(ti.price ?? ti.value)} = -Rp ${formatNumberIndo(ti.value)}`
      )
      .join('\n');

    const itemsText = hasBothCategories
      ? `*A. Kategori A:*\n${linesA}\nSubtotal Kategori A: Rp ${formatNumberIndo(calc.subtotalA)}\n\n*B. Kategori B:*\n${linesB}\nSubtotal Kategori B: Rp ${formatNumberIndo(calc.subtotalB)}\n\nSubtotal Keseluruhan : Rp ${formatNumberIndo(calc.subtotal)}`
      : `*Rincian:*\n${singleLines}\n\nSubtotal : Rp ${formatNumberIndo(calc.subtotal)}`;

    const currentInv = commitReferensi();
    const refLine = resolveReferensiPesanan(currentInv) || currentInv.nomorPo || '-';

    const text = `*INVOICE*
No : ${currentInv.invoiceNumber}
Tanggal : ${formatInvoiceDate(currentInv.invoiceDate)}
Referensi : ${refLine}
----------------------------------------
Dari: ${settings.companyName || 'CV. MULIA TEKHNIK ABADI'}
Kepada: ${currentInv.companyName} (${currentInv.recipientName || '-'})
Alamat: ${currentInv.address || '-'}

${itemsText}
${calc.discountActive && calc.discountAmount > 0 ? `Diskon ${calc.discountType === 'percent' ? `(${calc.discountValue}%)` : ''} : -Rp ${formatNumberIndo(calc.discountAmount)}\nTotal Setelah Diskon : Rp ${formatNumberIndo(calc.afterDiscount)}\n` : ''}${calc.tradeInItems.length > 0 ? `\n*Trade In (${calc.tradeInItems.length} barang):*\n${tradeInLines}\nTotal Trade In : -Rp ${formatNumberIndo(calc.totalTradeIn)}\n` : ''}${calc.dpActive && calc.dpAmount > 0 ? `Down Payment (DP) ${calc.dpType === 'percent' ? `(${calc.dpValue}%)` : ''} : -Rp ${formatNumberIndo(calc.dpAmount)}\n` : ''}
*${calc.totalTradeIn > 0 || (calc.dpActive && calc.dpAmount > 0) ? 'SISA PEMBAYARAN' : 'GRAND TOTAL'} : Rp ${formatNumberIndo(calc.grandTotal)}*
Terbilang : "${calc.terbilang}"

Pembayaran Transfer:
Bank : ${currentInv.bankName || settings.bankName || 'Mandiri'}
A/N : ${currentInv.bankAccountName || settings.bankAccountName || 'CV. MULIA TEKHNIK ABADI'}
No. Rek : ${currentInv.bankAccountNumber || settings.bankAccountNumber || '167-00-0529426-8'}`;

    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
      onToast('Teks Invoice disalin');
      setTimeout(() => setIsCopied(false), 2000);
    } catch {
      onToast('Gagal menyalin teks');
    }
  };

  const handleShareWA = () => {
    const currentInv = commitReferensi();
    const refLine = resolveReferensiPesanan(currentInv) || currentInv.nomorPo || '-';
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

    const text = `*INVOICE - ${settings.companyName || 'CV. MULIA TEKHNIK ABADI'}*
No: *${currentInv.invoiceNumber}*
Tanggal: *${formatInvoiceDate(currentInv.invoiceDate)}*
Referensi: *${refLine}*

Kepada Yth:
*${currentInv.companyName}*
Subtotal: Rp ${formatNumberIndo(calc.subtotal)}${discountPart}${tradeInPart}${dpPart}
*${calc.totalTradeIn > 0 || (calc.dpActive && calc.dpAmount > 0) ? 'Sisa Pembayaran' : 'Grand Total'}: Rp ${formatNumberIndo(calc.grandTotal)}*
("${calc.terbilang}")

Pembayaran Transfer:
${currentInv.bankName || settings.bankName || 'Mandiri'} - ${currentInv.bankAccountNumber || settings.bankAccountNumber || '167-00-0529426-8'}
A/N ${currentInv.bankAccountName || settings.bankAccountName || 'CV. MULIA TEKHNIK ABADI'}`;

    const encoded = encodeURIComponent(text);
    window.open(`https://api.whatsapp.com/send?text=${encoded}`, '_blank');
  };

  const handleDownload = async () => {
    try {
      setIsDownloading(true);
      const currentInv = commitReferensi();
      await downloadInvoicePDF(currentInv, settings);
      onToast(`File ${pdfFileName} diunduh (A4 Portrait)`);
    } catch (err: any) {
      onToast('Gagal unduh PDF: ' + (err.message || ''));
    } finally {
      setIsDownloading(false);
    }
  };

  const handleCloseModal = () => {
    commitReferensi();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-5xl bg-slate-100 rounded-2xl shadow-2xl overflow-hidden flex flex-col my-auto max-h-[96vh]">
        {/* COMPACT ACTION BAR */}
        <div className="bg-[#0b223d] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 sticky top-0 z-10">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => {
                commitReferensi();
                setTimeout(() => window.print(), 20);
              }}
              className="flex items-center gap-1 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs px-2.5 py-1.5 rounded-lg border border-slate-700 active:scale-95"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak</span>
            </button>

            <button
              type="button"
              disabled={isDownloading}
              onClick={handleDownload}
              className="flex items-center gap-1 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-3 py-1.5 rounded-lg active:scale-95 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isDownloading ? 'Membuat PDF...' : 'PDF Portrait'}</span>
            </button>

            <button
              type="button"
              onClick={handleShareWA}
              className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-2.5 py-1.5 rounded-lg active:scale-95"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>WA</span>
            </button>

            {onDelete && (
              <button
                type="button"
                onClick={() => {
                  if (confirm(`Hapus invoice ${invoice.invoiceNumber}?`)) {
                    onDelete(invoice.id);
                    onClose();
                  }
                }}
                className="p-1.5 text-rose-300 hover:text-white hover:bg-rose-600/80 rounded-lg border border-rose-500/30"
                title="Hapus"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyText}
              className="flex items-center gap-1 bg-white hover:bg-slate-100 text-slate-800 font-semibold text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 active:scale-95"
            >
              {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-600" />}
              <span>{isCopied ? 'Disalin' : 'Salin'}</span>
            </button>
            <button
              type="button"
              onClick={handleCloseModal}
              className="p-1 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* PORTRAIT PRINTABLE PREVIEW */}
        <div className="flex-1 overflow-auto p-2 sm:p-5 bg-slate-200/80">
          <div
            id="invoice-printable"
            className="w-full min-w-[660px] max-w-[794px] mx-auto bg-white text-black p-5 sm:p-7 shadow-2xl font-sans text-xs leading-normal border border-slate-300 print:p-0 print:border-none print:shadow-none print:min-w-0"
          >
            {/* 1. TOP HEADER */}
            <div className="flex justify-between items-start gap-4 mb-5">
              <div className="w-[46%] border-2 border-black font-sans">
                <div className="py-1.5 text-center border-b-2 border-black">
                  <span className="text-xl font-black tracking-widest text-[#1a4b91]">
                    INVOICE
                  </span>
                </div>
                <div className="flex border-b border-black text-xs font-bold">
                  <span className="w-24 px-2.5 py-1 border-r border-black font-semibold text-slate-700">No :</span>
                  <span className="px-2.5 py-1 flex-1 font-mono uppercase">{invoice.invoiceNumber}</span>
                </div>
                <div className="flex text-xs">
                  <span className="w-24 px-2.5 py-1 border-r border-black font-semibold text-slate-700">Tanggal :</span>
                  <span className="px-2.5 py-1 flex-1 font-medium">{formatInvoiceDate(invoice.invoiceDate)}</span>
                </div>
              </div>

              <div className="w-[40%] flex flex-col items-center justify-center text-center">
                <img
                  src={settings.logoImage || '/default-logo.png'}
                  alt="Logo MTA"
                  className="max-h-16 w-auto object-contain mb-1"
                />
                <span className="font-bold italic text-xs tracking-tight text-slate-900">
                  {settings.companyName || 'CV. MULIA TEKHNIK ABADI'}
                </span>
              </div>
            </div>

            {/* 2. DARI & KEPADA */}
            <div className="grid grid-cols-2 gap-6 text-xs mb-4">
              <div>
                <p className="text-slate-500 text-[11px] mb-0.5">Dari:</p>
                <p className="font-bold text-sm text-slate-900">{settings.companyName || 'CV. MULIA TEKHNIK ABADI'}</p>
                <p className="text-slate-700 text-[11px] mt-0.5 whitespace-pre-line">
                  {settings.address || 'KP. Nagrak RT 05/03 Desa Nagrak Kec. Gunung Putri Bogor'}
                </p>
                <p className="text-slate-700 text-[11px]">
                  Telp: {settings.phone || '0812 1085 2489'} | Email: {settings.email || 'cvmuliatekhnikabadi@gmail.com'}
                </p>
              </div>

              <div>
                <p className="text-slate-500 text-[11px] mb-0.5">Kepada:</p>
                <p className="font-bold text-sm text-slate-900 uppercase">{invoice.companyName || '-'}</p>
                {invoice.recipientName && (
                  <p className="font-bold text-xs text-slate-800">{invoice.recipientName}</p>
                )}
                {invoice.address && (
                  <p className="text-slate-700 text-[11px] mt-0.5 whitespace-pre-line">{invoice.address}</p>
                )}
              </div>
            </div>

            {/* 3. REFERENSI PESANAN BOX (BISA DIISI MANUAL) */}
            <div
              className={`border border-black px-3 py-1.5 flex justify-between items-center text-xs mb-3 font-sans gap-3 ${
                !manualReferensi.trim() ? 'print:hidden' : ''
              }`}
            >
              <span className="text-slate-600 font-medium shrink-0">Referensi Pesanan:</span>
              <span className="font-bold text-slate-900 flex-1 text-right">
                <input
                  type="text"
                  value={manualReferensi}
                  onChange={(e) => setManualReferensi(e.target.value)}
                  onBlur={() => commitReferensi()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="Isi referensi pesanan manual..."
                  aria-label="Referensi Pesanan"
                  className="w-full text-right font-bold text-slate-900 bg-transparent border-b border-dashed border-slate-300 hover:border-blue-400 focus:border-blue-600 focus:outline-none py-0.5 transition-colors placeholder:font-normal placeholder:text-slate-400 print:border-none"
                />
              </span>
            </div>

            {/* 4. ITEMS TABLE (SESUAI REFERENSI GAMBAR) */}
            <div className="border-2 border-black mb-4 overflow-hidden">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b-2 border-black bg-slate-100 font-bold text-slate-900">
                    <th className="p-2 border-r border-black w-14 text-center">NOMOR</th>
                    <th className="p-2 border-r border-black text-center">DESKRIPSI</th>
                    <th className="p-2 border-r border-black w-14 text-center">QTY</th>
                    <th className="p-2 border-r border-black w-20 text-center">SATUAN</th>
                    <th className="p-2 border-r border-black w-32 text-center">HARGA</th>
                    <th className="p-2 w-32 text-center">TOTAL</th>
                  </tr>
                </thead>
                <tbody>
                  {calc.validItemsA.length === 0 && calc.validItemsB.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-4 text-center text-slate-400 italic">
                        Belum ada rincian barang/jasa
                      </td>
                    </tr>
                  ) : !hasBothCategories ? (
                    singleCategoryItems.map((it, idx) => (
                      <tr key={it.id || `s-${idx}`} className="border-b border-black last:border-b-0">
                        <td className="p-2 border-r border-black text-center align-top font-bold">
                          {idx + 1}
                        </td>
                        <td className="p-2 border-r border-black align-top font-medium whitespace-pre-line">
                          {formatSentenceCase(it.description)}
                        </td>
                        <td className="p-2 border-r border-black text-center align-top font-bold">
                          {it.qty}
                        </td>
                        <td className="p-2 border-r border-black text-center align-top">
                          {formatSentenceCase(it.satuan || 'Unit')}
                        </td>
                        <td className="p-2 border-r border-black text-right align-top font-mono">
                          Rp {formatNumberIndo(it.price)}
                        </td>
                        <td className="p-2 text-right align-top font-bold font-mono">
                          Rp {formatNumberIndo(it.total)}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <>
                      {/* KATEGORI A */}
                      <tr className="border-b border-black bg-slate-100 font-bold text-slate-900">
                        <td className="p-2 border-r border-black text-center text-[#1a4b91]">A</td>
                        <td colSpan={5} className="p-2"></td>
                      </tr>
                      {calc.validItemsA.map((it, idx) => (
                        <tr key={it.id || `a-${idx}`} className="border-b border-black">
                          <td className="p-2 border-r border-black text-center align-top font-bold">
                            {idx + 1}
                          </td>
                          <td className="p-2 border-r border-black align-top font-medium whitespace-pre-line">
                            {formatSentenceCase(it.description)}
                          </td>
                          <td className="p-2 border-r border-black text-center align-top font-bold">
                            {it.qty}
                          </td>
                          <td className="p-2 border-r border-black text-center align-top">
                            {formatSentenceCase(it.satuan || 'Unit')}
                          </td>
                          <td className="p-2 border-r border-black text-right align-top font-mono">
                            Rp {formatNumberIndo(it.price)}
                          </td>
                          <td className="p-2 text-right align-top font-bold font-mono">
                            Rp {formatNumberIndo(it.total)}
                          </td>
                        </tr>
                      ))}
                      <tr className="border-b border-black bg-slate-50 font-bold">
                        <td colSpan={5} className="px-3 py-1.5 border-r border-black text-right text-slate-700">
                          Subtotal Kategori A
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-slate-900">
                          Rp {formatNumberIndo(calc.subtotalA)}
                        </td>
                      </tr>

                      {/* KATEGORI B */}
                      <tr className="border-b border-black bg-slate-100 font-bold text-slate-900">
                        <td className="p-2 border-r border-black text-center text-[#1a4b91]">B</td>
                        <td colSpan={5} className="p-2"></td>
                      </tr>
                      {calc.validItemsB.map((it, idx) => (
                        <tr key={it.id || `b-${idx}`} className="border-b border-black">
                          <td className="p-2 border-r border-black text-center align-top font-bold">
                            {idx + 1}
                          </td>
                          <td className="p-2 border-r border-black align-top font-medium whitespace-pre-line">
                            {formatSentenceCase(it.description)}
                          </td>
                          <td className="p-2 border-r border-black text-center align-top font-bold">
                            {it.qty}
                          </td>
                          <td className="p-2 border-r border-black text-center align-top">
                            {formatSentenceCase(it.satuan || 'Unit')}
                          </td>
                          <td className="p-2 border-r border-black text-right align-top font-mono">
                            Rp {formatNumberIndo(it.price)}
                          </td>
                          <td className="p-2 text-right align-top font-bold font-mono">
                            Rp {formatNumberIndo(it.total)}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-bold">
                        <td colSpan={5} className="px-3 py-1.5 border-r border-black text-right text-slate-700">
                          Subtotal Kategori B
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-slate-900">
                          Rp {formatNumberIndo(calc.subtotalB)}
                        </td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>

            {/* 4B. RINCIAN TRADE IN TABLE */}
            {calc.tradeInItems.length > 0 && (
              <div className="mb-4">
                <p className="font-extrabold text-[11px] uppercase tracking-wide text-rose-800 mb-1">
                  RINCIAN TRADE IN ({calc.tradeInItems.length} ITEM)
                </p>
                <div className="border border-black overflow-hidden">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-rose-50 border-b border-black font-bold text-rose-950">
                        <th className="p-2 border-r border-black w-14 text-center">NO</th>
                        <th className="p-2 border-r border-black text-center">DESKRIPSI</th>
                        <th className="p-2 border-r border-black w-14 text-center">QTY</th>
                        <th className="p-2 border-r border-black w-20 text-center">SATUAN</th>
                        <th className="p-2 border-r border-black w-32 text-center">HARGA</th>
                        <th className="p-2 w-32 text-center">TOTAL</th>
                      </tr>
                    </thead>
                    <tbody>
                      {calc.tradeInItems.map((ti, idx) => (
                        <tr key={ti.id || idx} className="border-b border-black">
                          <td className="p-2 border-r border-black text-center font-bold">{idx + 1}</td>
                          <td className="p-2 border-r border-black font-medium whitespace-pre-line">
                            {formatSentenceCase(ti.name || '-')}
                          </td>
                          <td className="p-2 border-r border-black text-center font-bold">
                            {ti.qty ?? 1}
                          </td>
                          <td className="p-2 border-r border-black text-center">
                            {formatSentenceCase(ti.satuan || 'Unit')}
                          </td>
                          <td className="p-2 border-r border-black text-right font-mono">
                            Rp {formatNumberIndo(ti.price ?? ti.value ?? 0)}
                          </td>
                          <td className="p-2 text-right font-mono font-bold text-rose-700">
                            -Rp {formatNumberIndo(ti.value)}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-rose-50/70 font-bold text-rose-800">
                        <td colSpan={5} className="px-3 py-1.5 border-r border-black text-right">
                          Total Trade In
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono">
                          -Rp {formatNumberIndo(calc.totalTradeIn)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 5. BOTTOM SECTION: BANK & TERBILANG VS SUMMARY & SIGNATURE */}
            <div className="grid grid-cols-2 gap-6 text-xs items-start">
              {/* Left Column: Bank & Terbilang */}
              <div className="space-y-3">
                <div className="border border-black p-3">
                  <p className="font-bold text-xs uppercase mb-1">PEMBAYARAN TRANSFER MELALUI</p>
                  <p className="text-[11px]">
                    Nama Bank: <strong>{invoice.bankName || settings.bankName || 'Mandiri'}</strong>
                  </p>
                  <p className="text-[11px]">
                    Atas Nama: <strong>{invoice.bankAccountName || settings.bankAccountName || 'CV. MULIA TEKHNIK ABADI'}</strong>
                  </p>
                  <p className="text-[11px]">
                    No. Rekening: <strong>{invoice.bankAccountNumber || settings.bankAccountNumber || '167-00-0529426-8'}</strong>
                  </p>
                </div>

                <div className="border border-black p-3">
                  <p className="font-bold text-[10px] text-slate-500 uppercase">TERBILANG :</p>
                  <p className="font-bold italic text-xs mt-0.5">"{calc.terbilang}"</p>
                </div>
              </div>

              {/* Right Column: Summary & Signature */}
              <div className="space-y-2">
                <div className="border border-black p-3 space-y-1">
                  {hasBothCategories ? (
                    <>
                      <div className="flex justify-between text-slate-700">
                        <span>Subtotal Kategori A</span>
                        <span className="font-mono">Rp {formatNumberIndo(calc.subtotalA)}</span>
                      </div>
                      <div className="flex justify-between text-slate-700">
                        <span>Subtotal Kategori B</span>
                        <span className="font-mono">Rp {formatNumberIndo(calc.subtotalB)}</span>
                      </div>
                      <div className="flex justify-between font-bold border-t border-slate-300 pt-1">
                        <span>Subtotal Keseluruhan</span>
                        <span className="font-mono">Rp {formatNumberIndo(calc.subtotal)}</span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between font-bold">
                      <span>Subtotal</span>
                      <span className="font-mono">Rp {formatNumberIndo(calc.subtotal)}</span>
                    </div>
                  )}

                  {calc.discountActive && calc.discountAmount > 0 && (
                    <>
                      <div className="flex justify-between font-semibold text-rose-700">
                        <span>
                          Diskon {calc.discountType === 'percent' ? `(${calc.discountValue}%)` : '(Nominal)'}
                        </span>
                        <span className="font-mono">-Rp {formatNumberIndo(calc.discountAmount)}</span>
                      </div>
                      <div className="flex justify-between font-bold text-slate-900">
                        <span>Total Setelah Diskon</span>
                        <span className="font-mono">Rp {formatNumberIndo(calc.afterDiscount)}</span>
                      </div>
                    </>
                  )}

                  {calc.ppnActive && calc.ppnAmount > 0 && (
                    <div className="flex justify-between">
                      <span>+ PPN ({calc.ppnPercent}%)</span>
                      <span className="font-mono">Rp {formatNumberIndo(calc.ppnAmount)}</span>
                    </div>
                  )}

                  {calc.totalTradeIn > 0 && (
                    <div className="flex justify-between font-semibold text-rose-700">
                      <span>Total Trade In ({calc.tradeInItems.length} barang)</span>
                      <span className="font-mono">-Rp {formatNumberIndo(calc.totalTradeIn)}</span>
                    </div>
                  )}

                  {calc.dpActive && calc.dpAmount > 0 && (
                    <div className="flex justify-between font-semibold text-rose-700">
                      <span>
                        Down Payment / DP {calc.dpType === 'percent' ? `(${calc.dpValue}%)` : ''}
                      </span>
                      <span className="font-mono">-Rp {formatNumberIndo(calc.dpAmount)}</span>
                    </div>
                  )}
                </div>

                {/* GRAND TOTAL / SISA PEMBAYARAN BANNER */}
                <div className="bg-black text-white p-3 flex justify-between items-center font-bold">
                  <span className="text-xs uppercase tracking-wide">
                    {calc.totalTradeIn > 0 || (calc.dpActive && calc.dpAmount > 0)
                      ? 'SISA PEMBAYARAN'
                      : 'GRAND TOTAL'}
                  </span>
                  <span className="text-base font-extrabold font-mono">
                    Rp {formatNumberIndo(calc.grandTotal)}
                  </span>
                </div>

                {/* Signature Box */}
                <div className="text-right pt-2">
                  <p className="font-semibold text-xs mb-1">Hormat Kami,</p>
                  <div className="h-12 flex justify-end items-center my-1" />
                  <p className="text-slate-400 text-[10px]">....................</p>
                  <div className="border-t border-black w-44 ml-auto my-0.5" />
                  <p className="font-bold text-xs uppercase text-slate-900">
                    {invoice.signatoryName || settings.signatoryName || 'MUHAMAD RIDHO'}
                  </p>
                  <p className="text-[10px] text-slate-600">{settings.companyName || 'CV. MULIA TEKHNIK ABADI'}</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* BOTTOM MODAL FOOTER */}
        <div className="bg-white px-3 py-2 flex items-center justify-between border-t border-slate-200 text-xs">
          <span className="text-slate-500 font-mono text-[11px] truncate max-w-[260px]">
            {pdfFileName} • A4 Portrait
          </span>
          <button
            type="button"
            onClick={handleCloseModal}
            className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-lg border border-slate-200 text-xs"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
