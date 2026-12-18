import { jsPDF } from 'jspdf';
import type { InvoiceData, InvoiceItem } from '../types/invoice.ts';
import type { CompanySettings } from '../types/index.ts';
import { formatNumberIndo } from './pdfGenerator.ts';
import { calculateInvoiceTotals, resolveReferensiPesanan } from '../utils/invoiceCalculations.ts';

// Format Indonesian Date (e.g. 3 November 2026)
export function formatInvoiceDate(isoDateStr: string): string {
  if (!isoDateStr) return '-';
  const parts = isoDateStr.split('-');
  if (parts.length < 3) return isoDateStr;
  const year = parts[0];
  const monthIdx = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  const months = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember',
  ];
  return `${day} ${months[monthIdx] || ''} ${year}`;
}

async function loadImageData(url: string): Promise<{ dataUrl: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    if (!url || typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 300;
        canvas.height = img.naturalHeight || 150;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        resolve({
          dataUrl,
          width: canvas.width,
          height: canvas.height,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Generates an A4 Portrait multi-page Invoice PDF with:
 * - Kategori A & B grouped vertically with merged cells
 * - Automatic page breaks with repeated table headers
 * - Dynamic Diskon (% or Rp) & Multiple Trade In detail table
 * - Summary & Signatory kept intact, plus "Halaman X dari Y" footer
 */
export async function generateInvoicePDF(
  invoice: InvoiceData,
  settings: CompanySettings
): Promise<jsPDF> {
  const calc = calculateInvoiceTotals(invoice);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  // A4 Portrait dimensions: 210 x 297 mm
  const pageW = 210;
  const pageH = 297;
  const marginX = 12;
  const contentWidth = pageW - marginX * 2; // 186 mm
  const maxContentY = pageH - 16; // 281 mm (reserves footer at 286-292mm)

  // Main Table Column Widths (sum = 186 mm)
  const colNoW = 13;
  const colDescW = 79;
  const colQtyW = 13;
  const colSatuanW = 19;
  const colPriceW = 31;
  const colTotalW = 31;

  const mainCols = [
    { title: 'NOMOR', w: colNoW, align: 'center' as const },
    { title: 'DESKRIPSI', w: colDescW, align: 'left' as const },
    { title: 'QTY', w: colQtyW, align: 'center' as const },
    { title: 'SATUAN', w: colSatuanW, align: 'center' as const },
    { title: 'HARGA', w: colPriceW, align: 'right' as const },
    { title: 'TOTAL', w: colTotalW, align: 'right' as const },
  ];

  const drawMainTableHeader = (y: number): number => {
    const headerH = 8.5;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.4);
    doc.setFillColor(241, 245, 249);
    doc.rect(marginX, y, contentWidth, headerH, 'FD');

    doc.setFont('times', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);

    let cx = marginX;
    mainCols.forEach((col, idx) => {
      if (idx > 0) {
        doc.line(cx, y, cx, y + headerH);
      }
      const textX =
        col.align === 'center'
          ? cx + col.w / 2
          : col.align === 'right'
          ? cx + col.w - 2.5
          : cx + 2.5;
      doc.text(col.title, textX, y + 5.7, { align: col.align });
      cx += col.w;
    });

    return y + headerH;
  };

  // ==================== PAGE 1 HEADER ====================
  let currentY = 12;

  // Top-Left Info Box (94 x 26 mm)
  const boxW = 94;
  const boxH = 26;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.45);
  doc.rect(marginX, currentY, boxW, boxH);

  doc.setFont('times', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(26, 75, 145);
  doc.text('I N V O I C E', marginX + boxW / 2, currentY + 7.5, { align: 'center' });

  doc.setDrawColor(0, 0, 0);
  doc.line(marginX, currentY + 10.5, marginX + boxW, currentY + 10.5);

  const labelColW = 22;
  doc.line(marginX + labelColW, currentY + 10.5, marginX + labelColW, currentY + boxH);

  doc.setFont('times', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text('No :', marginX + 2.5, currentY + 15.6);
  doc.text(invoice.invoiceNumber || '-', marginX + labelColW + 2.5, currentY + 15.6);

  doc.line(marginX, currentY + 18.2, marginX + boxW, currentY + 18.2);

  doc.setFont('times', 'normal');
  doc.setFontSize(8.5);
  doc.text('Tanggal :', marginX + 2.5, currentY + 23);
  doc.text(formatInvoiceDate(invoice.invoiceDate), marginX + labelColW + 2.5, currentY + 23);

  // Top-Right Logo + Company Name
  const logoW = 48;
  const logoH = 16;
  const logoRightX = marginX + contentWidth - logoW - 6;

  try {
    const logoImg = await loadImageData(settings.logoImage || '/default-logo.png');
    if (logoImg) {
      doc.addImage(logoImg.dataUrl, 'PNG', logoRightX, currentY - 1, logoW, logoH, undefined, 'FAST');
    }
  } catch {
    // ignore missing image
  }

  doc.setFont('times', 'bolditalic');
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text(
    settings.companyName || 'CV. MULIA TEKHNIK ABADI',
    logoRightX + logoW / 2,
    currentY + logoH + 4,
    { align: 'center' }
  );

  currentY += boxH + 5;

  // DARI & KEPADA (Side by side on Portrait width 186mm)
  const colLeftX = marginX;
  const colRightX = marginX + 94;

  doc.setFont('times', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(75, 85, 99);
  doc.text('Dari:', colLeftX, currentY);
  doc.text('Kepada:', colRightX, currentY);

  currentY += 4.3;

  doc.setFont('times', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(0, 0, 0);
  doc.text(settings.companyName || 'CV. MULIA TEKHNIK ABADI', colLeftX, currentY);
  const clientNameLines = doc.splitTextToSize((invoice.companyName || '-').toUpperCase(), 90);
  doc.text(clientNameLines, colRightX, currentY);

  const nameOffsetLeft = 4.2;
  const nameOffsetRight = Math.max(4.2, clientNameLines.length * 4.0);
  doc.setFont('times', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(35, 35, 35);

  const senderAddr = doc.splitTextToSize(
    settings.address || 'KP. Nagrak RT 05/03 Desa Nagrak Kec. Gunung Putri Bogor',
    86
  );
  doc.text(senderAddr, colLeftX, currentY + nameOffsetLeft);

  let rightY = currentY + nameOffsetRight;
  if (invoice.recipientName) {
    doc.setFont('times', 'bold');
    doc.text(invoice.recipientName, colRightX, rightY);
    doc.setFont('times', 'normal');
    rightY += 4;
  }

  const recipientAddrLines = invoice.address
    ? doc.splitTextToSize(invoice.address, 90)
    : [];
  if (recipientAddrLines.length > 0) {
    doc.text(recipientAddrLines, colRightX, rightY);
    rightY += recipientAddrLines.length * 3.8;
  }

  let leftY = currentY + nameOffsetLeft + senderAddr.length * 3.8;
  const contactLines = doc.splitTextToSize(
    `Telp: ${settings.phone || '0812 1085 2489'}   |   Email: ${settings.email || 'cvmuliatekhnikabadi@gmail.com'}`,
    88
  );
  doc.text(contactLines, colLeftX, leftY);
  leftY += contactLines.length * 3.8;

  currentY = Math.max(leftY, rightY) + 3;

  // Referensi Pesanan Box (manual text or PO)
  const refText = resolveReferensiPesanan(invoice);
  if (refText) {
    const refBoxH = 7;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.35);
    doc.rect(marginX, currentY, contentWidth, refBoxH);

    doc.setFont('times', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(70, 70, 70);
    doc.text('Referensi Pesanan:', marginX + 3, currentY + 4.7);

    doc.setFont('times', 'bold');
    doc.setTextColor(0, 0, 0);
    doc.text(refText, marginX + contentWidth - 3, currentY + 4.7, {
      align: 'right',
    });

    currentY += refBoxH + 3.5;
  } else {
    currentY += 1.5;
  }

  // ==================== ITEMS TABLE (SESUAI REFERENSI GAMBAR) ====================
  currentY = drawMainTableHeader(currentY);

  const hasBothCategories = calc.validItemsA.length > 0 && calc.validItemsB.length > 0;

  const drawCategoryHeaderRow = (code: 'A' | 'B') => {
    const h = 7.5;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.32);
    doc.setFillColor(241, 245, 249);
    doc.rect(marginX, currentY, contentWidth, h, 'FD');

    doc.setFont('times', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(26, 75, 145);
    doc.text(code, marginX + colNoW / 2, currentY + 5.1, { align: 'center' });
    doc.line(marginX + colNoW, currentY, marginX + colNoW, currentY + h);

    currentY += h;
  };

  const renderItemRows = (
    rows: InvoiceItem[],
    categoryMarker?: 'A' | 'B'
  ) => {
    if (rows.length === 0) return;

    if (categoryMarker) {
      const firstRowLines = doc.splitTextToSize(rows[0].description || '-', colDescW - 5);
      const firstRowH = Math.max(7.5, firstRowLines.length * 4.0 + 3.0);
      if (currentY + 7.5 + firstRowH > maxContentY) {
        doc.addPage();
        currentY = 14;
        currentY = drawMainTableHeader(currentY);
      }
      drawCategoryHeaderRow(categoryMarker);
    }

    rows.forEach((it, idx) => {
      const descLines = doc.splitTextToSize(it.description || '-', colDescW - 5);
      const rowH = Math.max(7.5, descLines.length * 4.0 + 3.0);

      if (currentY + rowH > maxContentY) {
        doc.addPage();
        currentY = 14;
        currentY = drawMainTableHeader(currentY);
        if (categoryMarker) {
          drawCategoryHeaderRow(categoryMarker);
        }
      }

      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.3);
      doc.rect(marginX, currentY, contentWidth, rowH);

      let rx = marginX;

      // Nomor (1, 2, 3...)
      doc.setFont('times', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(String(idx + 1), rx + colNoW / 2, currentY + 4.8, { align: 'center' });
      rx += colNoW;
      doc.line(rx, currentY, rx, currentY + rowH);

      // Deskripsi
      doc.setFont('times', 'normal');
      doc.text(descLines, rx + 2.5, currentY + 4.8);
      rx += colDescW;
      doc.line(rx, currentY, rx, currentY + rowH);

      // Qty
      doc.setFont('times', 'bold');
      doc.text(String(it.qty ?? 0), rx + colQtyW / 2, currentY + 4.8, { align: 'center' });
      rx += colQtyW;
      doc.line(rx, currentY, rx, currentY + rowH);

      // Satuan
      doc.setFont('times', 'normal');
      doc.text(it.satuan || 'Unit', rx + colSatuanW / 2, currentY + 4.8, { align: 'center' });
      rx += colSatuanW;
      doc.line(rx, currentY, rx, currentY + rowH);

      // Harga
      doc.setFontSize(8);
      doc.text(`Rp ${formatNumberIndo(it.price || 0)}`, rx + colPriceW - 2.5, currentY + 4.8, {
        align: 'right',
      });
      rx += colPriceW;
      doc.line(rx, currentY, rx, currentY + rowH);

      // Total
      const itemTotal = Math.round((Number(it.qty) || 0) * (Number(it.price) || 0));
      doc.setFont('times', 'bold');
      doc.text(`Rp ${formatNumberIndo(itemTotal)}`, rx + colTotalW - 2.5, currentY + 4.8, {
        align: 'right',
      });
      doc.setFontSize(8.5);

      currentY += rowH;
    });
  };

  const drawSubtotalRow = (label: string, amount: number) => {
    const subRowH = 7.5;
    if (currentY + subRowH > maxContentY) {
      doc.addPage();
      currentY = 14;
      currentY = drawMainTableHeader(currentY);
    }

    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.35);
    doc.setFillColor(248, 250, 252);
    doc.rect(marginX, currentY, contentWidth, subRowH, 'FD');

    const totalColX = marginX + contentWidth - colTotalW;
    doc.line(totalColX, currentY, totalColX, currentY + subRowH);

    doc.setFont('times', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(label, totalColX - 3, currentY + 5, { align: 'right' });
    doc.text(`Rp ${formatNumberIndo(amount)}`, marginX + contentWidth - 3, currentY + 5, {
      align: 'right',
    });

    currentY += subRowH;
  };

  if (calc.validItemsA.length === 0 && calc.validItemsB.length === 0) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.3);
    doc.rect(marginX, currentY, contentWidth, 8);
    doc.setFont('times', 'normal');
    doc.setFontSize(8.5);
    doc.text('Belum ada item', marginX + contentWidth / 2, currentY + 5.2, { align: 'center' });
    currentY += 8;
  } else if (!hasBothCategories) {
    const singleItems = calc.validItemsA.length > 0 ? calc.validItemsA : calc.validItemsB;
    renderItemRows(singleItems);
  } else {
    renderItemRows(calc.validItemsA, 'A');
    drawSubtotalRow('Subtotal Kategori A', calc.subtotalA);
    renderItemRows(calc.validItemsB, 'B');
    drawSubtotalRow('Subtotal Kategori B', calc.subtotalB);
  }

  currentY += 4;

  // ==================== RINCIAN TRADE IN TABLE (DESKRIPSI, JUMLAH, SATUAN, HARGA, TOTAL) ====================
  if (calc.tradeInItems.length > 0) {
    const tiCols = [
      { title: 'NO', w: colNoW, align: 'center' as const },
      { title: 'DESKRIPSI', w: colDescW, align: 'left' as const },
      { title: 'QTY', w: colQtyW, align: 'center' as const },
      { title: 'SATUAN', w: colSatuanW, align: 'center' as const },
      { title: 'HARGA', w: colPriceW, align: 'right' as const },
      { title: 'TOTAL', w: colTotalW, align: 'right' as const },
    ];

    const drawTradeInHeader = (y: number): number => {
      let ty = y;
      doc.setFont('times', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(180, 20, 40);
      doc.text('RINCIAN TRADE IN', marginX, ty + 4);
      ty += 6;

      const h = 7.5;
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.35);
      doc.setFillColor(254, 242, 242);
      doc.rect(marginX, ty, contentWidth, h, 'FD');

      doc.setFont('times', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(127, 29, 29);

      let cx = marginX;
      tiCols.forEach((col, i) => {
        if (i > 0) doc.line(cx, ty, cx, ty + h);
        const tx =
          col.align === 'center'
            ? cx + col.w / 2
            : col.align === 'right'
            ? cx + col.w - 3
            : cx + 3;
        doc.text(col.title, tx, ty + 5, { align: col.align });
        cx += col.w;
      });
      return ty + h;
    };

    if (currentY + 22 > maxContentY) {
      doc.addPage();
      currentY = 14;
    }

    currentY = drawTradeInHeader(currentY);

    calc.tradeInItems.forEach((ti, idx) => {
      const descLines = doc.splitTextToSize(ti.name || '-', tiCols[1].w - 5);
      const rowH = Math.max(7.5, descLines.length * 4.0 + 3.0);

      if (currentY + rowH > maxContentY) {
        doc.addPage();
        currentY = 14;
        currentY = drawTradeInHeader(currentY);
      }

      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.3);
      doc.rect(marginX, currentY, contentWidth, rowH);

      doc.setFont('times', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(30, 41, 59);

      let cx = marginX;
      const qtyVal = ti.qty ?? 1;
      const satuanVal = ti.satuan || 'unit';
      const priceVal = ti.price ?? ti.value ?? 0;
      const totalVal = ti.value || Math.round(qtyVal * priceVal);

      const vals = [
        { text: String(idx + 1), align: 'center' as const, bold: true },
        { text: descLines, align: 'left' as const, bold: false },
        { text: String(qtyVal), align: 'center' as const, bold: true },
        { text: satuanVal, align: 'center' as const, bold: false },
        { text: `Rp ${formatNumberIndo(priceVal)}`, align: 'right' as const, bold: false },
        { text: `-Rp ${formatNumberIndo(totalVal)}`, align: 'right' as const, bold: true, red: true },
      ];

      vals.forEach((v, colIdx) => {
        const w = tiCols[colIdx].w;
        if (colIdx > 0) doc.line(cx, currentY, cx, currentY + rowH);
        doc.setFont('times', v.bold ? 'bold' : 'normal');
        doc.setFontSize(colIdx >= 4 ? 8 : 8.5);
        if (v.red) doc.setTextColor(185, 28, 28);
        else doc.setTextColor(30, 41, 59);

        const tx =
          v.align === 'center'
            ? cx + w / 2
            : v.align === 'right'
            ? cx + w - 2.5
            : cx + 2.5;
        doc.text(v.text, tx, currentY + 4.8, { align: v.align });
        cx += w;
      });

      currentY += rowH;
    });

    // Total Trade In Row
    const tiTotH = 7.5;
    if (currentY + tiTotH > maxContentY) {
      doc.addPage();
      currentY = 14;
    }
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.35);
    doc.setFillColor(254, 242, 242);
    doc.rect(marginX, currentY, contentWidth, tiTotH, 'FD');

    const tiValColX = marginX + contentWidth - tiCols[5].w;
    doc.line(tiValColX, currentY, tiValColX, currentY + tiTotH);
    doc.setFont('times', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(185, 28, 28);
    doc.text(`Total Trade In (${calc.tradeInItems.length} item)`, tiValColX - 3, currentY + 5, {
      align: 'right',
    });
    doc.text(`-Rp ${formatNumberIndo(calc.totalTradeIn)}`, marginX + contentWidth - 3, currentY + 5, {
      align: 'right',
    });

    currentY += tiTotH + 4;
  }

  // ==================== BOTTOM SUMMARY, PAYMENT & SIGNATORY ====================
  // Build summary lines consistently
  const summaryLines: { label: string; value: string; color?: [number, number, number]; bold?: boolean }[] =
    hasBothCategories
      ? [
          { label: 'Subtotal Kategori A', value: `Rp ${formatNumberIndo(calc.subtotalA)}` },
          { label: 'Subtotal Kategori B', value: `Rp ${formatNumberIndo(calc.subtotalB)}` },
          { label: 'Subtotal Keseluruhan', value: `Rp ${formatNumberIndo(calc.subtotal)}`, bold: true },
        ]
      : [{ label: 'Subtotal', value: `Rp ${formatNumberIndo(calc.subtotal)}`, bold: true }];

  if (calc.discountActive && calc.discountAmount > 0) {
    const discLabel =
      calc.discountType === 'percent'
        ? `Diskon (${calc.discountValue}%)`
        : 'Diskon (Nominal)';
    summaryLines.push({
      label: discLabel,
      value: `-Rp ${formatNumberIndo(calc.discountAmount)}`,
      color: [185, 28, 28],
    });
    summaryLines.push({
      label: 'Total Setelah Diskon',
      value: `Rp ${formatNumberIndo(calc.afterDiscount)}`,
      bold: true,
    });
  }

  if (calc.ppnActive && calc.ppnAmount > 0) {
    summaryLines.push({
      label: `PPN (${calc.ppnPercent}%)`,
      value: `Rp ${formatNumberIndo(calc.ppnAmount)}`,
    });
  }

  if (calc.totalTradeIn > 0) {
    summaryLines.push({
      label: `Total Trade In (${calc.tradeInItems.length} item)`,
      value: `-Rp ${formatNumberIndo(calc.totalTradeIn)}`,
      color: [185, 28, 28],
    });
  }

  if (calc.dpActive && calc.dpAmount > 0) {
    const dpLabel =
      calc.dpType === 'percent'
        ? `Down Payment / DP (${calc.dpValue}%)`
        : 'Down Payment (DP)';
    summaryLines.push({
      label: dpLabel,
      value: `-Rp ${formatNumberIndo(calc.dpAmount)}`,
      color: [185, 28, 28],
    });
  }

  const leftBoxW = 92;
  const rightBoxW = 88;
  const rightBoxX = marginX + contentWidth - rightBoxW;

  const bankOwnerLines = doc.splitTextToSize(
    `Atas Nama     : ${invoice.bankAccountName || settings.bankAccountName || 'CV. MULIA TEKHNIK ABADI'}`,
    leftBoxW - 6
  );
  const bankBoxH = Math.max(22, 16 + bankOwnerLines.length * 4);
  const splitTerbilang = doc.splitTextToSize(`"${calc.terbilang || 'Nol Rupiah'}"`, leftBoxW - 6);
  const terbilangBoxH = Math.max(14, splitTerbilang.length * 4.2 + 8);
  const leftTotalH = bankBoxH + 3.5 + terbilangBoxH;

  const calcBoxH = Math.max(14, summaryLines.length * 5.4 + 4);
  const totalBannerH = 10;
  const sigBlockH = 34;
  const rightTotalH = calcBoxH + totalBannerH + sigBlockH;

  const neededBottomH = Math.max(leftTotalH, rightTotalH) + 2;

  if (currentY + neededBottomH > maxContentY) {
    doc.addPage();
    currentY = 14;
  }

  const startBottomY = currentY;

  // LEFT COLUMN: BANK & TERBILANG
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(marginX, startBottomY, leftBoxW, bankBoxH);

  doc.setFont('times', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(0, 0, 0);
  doc.text('PEMBAYARAN TRANSFER MELALUI', marginX + 3, startBottomY + 5);

  doc.setFont('times', 'normal');
  doc.setFontSize(8);
  doc.text(
    `Nama Bank     : ${invoice.bankName || settings.bankName || 'Mandiri'}`,
    marginX + 3,
    startBottomY + 9.6
  );
  doc.text(bankOwnerLines, marginX + 3, startBottomY + 13.9);
  doc.text(
    `No. Rekening  : ${invoice.bankAccountNumber || settings.bankAccountNumber || '167-00-0529426-8'}`,
    marginX + 3,
    startBottomY + 13.9 + bankOwnerLines.length * 4
  );

  const terbilangY = startBottomY + bankBoxH + 3.5;
  doc.rect(marginX, terbilangY, leftBoxW, terbilangBoxH);

  doc.setFont('times', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(75, 85, 99);
  doc.text('TERBILANG :', marginX + 3, terbilangY + 4.8);

  doc.setFont('times', 'bolditalic');
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text(splitTerbilang, marginX + 3, terbilangY + 9.5);

  // RIGHT COLUMN: SUMMARY BOX + GRAND TOTAL BANNER + SIGNATURE
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(rightBoxX, startBottomY, rightBoxW, calcBoxH);

  let rowY = startBottomY + 5.5;
  summaryLines.forEach((line) => {
    doc.setFont('times', line.bold ? 'bold' : 'normal');
    doc.setFontSize(8);
    if (line.color) {
      doc.setTextColor(line.color[0], line.color[1], line.color[2]);
    } else {
      doc.setTextColor(15, 23, 42);
    }
    doc.text(line.label, rightBoxX + 3, rowY);
    doc.text(line.value, rightBoxX + rightBoxW - 3, rowY, { align: 'right' });
    rowY += 5.4;
  });

  const bannerY = startBottomY + calcBoxH;
  doc.setFillColor(0, 0, 0);
  doc.rect(rightBoxX, bannerY, rightBoxW, totalBannerH, 'F');

  doc.setFont('times', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  const grandLabel =
    calc.totalTradeIn > 0 || (calc.dpActive && calc.dpAmount > 0)
      ? 'SISA PEMBAYARAN'
      : 'GRAND TOTAL';
  doc.text(grandLabel, rightBoxX + 3, bannerY + 6.4);

  doc.setFontSize(10);
  doc.text(`Rp ${formatNumberIndo(calc.grandTotal)}`, rightBoxX + rightBoxW - 3, bannerY + 6.4, {
    align: 'right',
  });

  // Signature Block (clean space, no stamp/ttd image)
  let sigY = bannerY + totalBannerH + 6.5;
  doc.setFont('times', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text('Hormat Kami,', rightBoxX + rightBoxW - 3, sigY, { align: 'right' });

  sigY += 17;
  doc.setFont('times', 'normal');
  doc.setTextColor(140, 140, 140);
  doc.text('....................', rightBoxX + rightBoxW - 3, sigY - 1, { align: 'right' });

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.line(rightBoxX + 34, sigY + 0.5, rightBoxX + rightBoxW - 3, sigY + 0.5);

  sigY += 4.5;
  doc.setFont('times', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(0, 0, 0);
  doc.text(
    (invoice.signatoryName || settings.signatoryName || 'MUHAMAD RIDHO').toUpperCase(),
    rightBoxX + rightBoxW - 3,
    sigY,
    { align: 'right' }
  );

  sigY += 3.8;
  doc.setFont('times', 'normal');
  doc.setFontSize(8);
  doc.text(
    settings.companyName || 'CV. MULIA TEKHNIK ABADI',
    rightBoxX + rightBoxW - 3,
    sigY,
    { align: 'right' }
  );

  // ==================== PAGE FOOTERS: "Halaman X dari Y" ====================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageH - 11, marginX + contentWidth, pageH - 11);

    doc.setFont('times', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Invoice ${invoice.invoiceNumber || '-'} • ${(invoice.companyName || '').toUpperCase()}`,
      marginX,
      pageH - 6.5
    );
    doc.setFont('times', 'bold');
    doc.text(`Halaman ${p} dari ${totalPages}`, marginX + contentWidth, pageH - 6.5, {
      align: 'right',
    });
  }

  return doc;
}

// Download single Invoice PDF
export async function downloadInvoicePDF(
  invoice: InvoiceData,
  settings: CompanySettings
): Promise<void> {
  const doc = await generateInvoicePDF(invoice, settings);
  const cleanNum = (invoice.invoiceNumber || 'INVOICE').replace(/[/\\?%*:|"<>]/g, '_');
  const cleanPt = (invoice.companyName || 'KLIEN').replace(/[^a-zA-Z0-9]/g, '_');
  doc.save(`${cleanNum}_${cleanPt}.pdf`);
}

// Download Rekap Invoice PDF - Strictly No, Nomor Invoice, Nomor PO, Tanggal, Nama PT, Total
export async function downloadRekapInvoicePDF(
  invoices: InvoiceData[],
  settings: CompanySettings
): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const marginX = 15;
  let startY = 15;

  // Header Title
  doc.setFont('times', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(26, 75, 145);
  doc.text(settings.companyName || 'CV. MULIA TEKHNIK ABADI', 105, startY, { align: 'center' });

  startY += 5;
  doc.setFont('times', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(60, 60, 60);
  doc.text(
    settings.address || 'KP. Nagrak RT 05/03 Desa Nagrak Kec. Gunung Putri Bogor',
    105,
    startY,
    { align: 'center' }
  );

  startY += 6;
  doc.setFont('times', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(0, 0, 0);
  doc.text('REKAPITULASI DOKUMEN INVOICE', 105, startY, { align: 'center' });

  startY += 7;

  // Columns: No(10), Nomor Invoice(38), Nomor PO(32), Tanggal(28), Nama PT(42), Total(30) = 180mm
  const cols = [
    { title: 'No', width: 10 },
    { title: 'Nomor Invoice', width: 38 },
    { title: 'Nomor PO', width: 32 },
    { title: 'Tanggal', width: 28 },
    { title: 'Nama PT (Klien)', width: 42 },
    { title: 'Total Tagihan', width: 30 },
  ];

  const totalTableWidth = 180;

  const drawRekapInvoiceHeader = (y: number): number => {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.3);
    doc.rect(marginX, y, totalTableWidth, 7);

    let currentX = marginX;
    doc.setFont('times', 'bold');
    doc.setFontSize(8.5);
    cols.forEach((col) => {
      doc.text(col.title, currentX + col.width / 2, y + 4.8, { align: 'center' });
      doc.line(currentX, y, currentX, y + 7);
      currentX += col.width;
    });
    doc.line(currentX, y, currentX, y + 7);
    return y + 7;
  };

  startY = drawRekapInvoiceHeader(startY);
  doc.setFont('times', 'normal');
  doc.setFontSize(8);

  invoices.forEach((inv, idx) => {
    const calc = calculateInvoiceTotals(inv);
    const rowH = 7;
    if (startY + rowH > 280) {
      doc.addPage();
      startY = drawRekapInvoiceHeader(14);
      doc.setFont('times', 'normal');
      doc.setFontSize(8);
    }

    doc.rect(marginX, startY, totalTableWidth, rowH);

    let cx = marginX;
    // 1. No
    doc.text(String(idx + 1), cx + cols[0].width / 2, startY + 4.8, { align: 'center' });
    doc.line(cx, startY, cx, startY + rowH);
    cx += cols[0].width;

    // 2. Nomor Invoice
    doc.setFont('times', 'bold');
    doc.text(inv.invoiceNumber || '-', cx + 2.5, startY + 4.8);
    doc.setFont('times', 'normal');
    doc.line(cx, startY, cx, startY + rowH);
    cx += cols[1].width;

    // 3. Nomor PO
    doc.text(inv.nomorPo || '-', cx + cols[2].width / 2, startY + 4.8, { align: 'center' });
    doc.line(cx, startY, cx, startY + rowH);
    cx += cols[2].width;

    // 4. Tanggal
    doc.text(formatInvoiceDate(inv.invoiceDate), cx + cols[3].width / 2, startY + 4.8, { align: 'center' });
    doc.line(cx, startY, cx, startY + rowH);
    cx += cols[3].width;

    // 5. Nama PT
    doc.setFont('times', 'bold');
    const ptShort = doc.splitTextToSize((inv.companyName || '-').toUpperCase(), cols[4].width - 5)[0] || '-';
    doc.text(ptShort, cx + 2.5, startY + 4.8);
    doc.setFont('times', 'normal');
    doc.line(cx, startY, cx, startY + rowH);
    cx += cols[4].width;

    // 6. Total
    doc.setFont('times', 'bold');
    doc.text(`Rp ${formatNumberIndo(calc.grandTotal)}`, cx + cols[5].width - 2, startY + 4.8, { align: 'right' });
    doc.setFont('times', 'normal');
    doc.line(cx, startY, cx, startY + rowH);

    startY += rowH;
  });

  doc.save(`REKAP_INVOICE_MTA_${new Date().toISOString().slice(0, 10)}.pdf`);
}
