import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Order } from '../types';
import { resolveAcademicYear } from './academicYear';
import { resolveItemUnit } from './formatUnit';
import { findMatchingOrderLine } from './orderItemMatch';
import { buildOrderReceiveUrl } from './orderQrToken';
import { getQrMatrix } from './qrCode';
import { checkPrintBridge, sendPdfToPrintBridge } from './printBridge';

const formatRupiah = (angka: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
  }).format(angka);

const terbilang = (angka: number): string => {
  const huruf = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  let hasil = '';
  if (angka < 12) {
    hasil = huruf[angka];
  } else if (angka < 20) {
    hasil = `${terbilang(angka - 10)} Belas`;
  } else if (angka < 100) {
    hasil = `${terbilang(Math.floor(angka / 10))} Puluh ${terbilang(angka % 10)}`;
  } else if (angka < 200) {
    hasil = `Seratus ${terbilang(angka - 100)}`;
  } else if (angka < 1000) {
    hasil = `${terbilang(Math.floor(angka / 100))} Ratus ${terbilang(angka % 100)}`;
  } else if (angka < 2000) {
    hasil = `Seribu ${terbilang(angka - 1000)}`;
  } else if (angka < 1000000) {
    hasil = `${terbilang(Math.floor(angka / 1000))} Ribu ${terbilang(angka % 1000)}`;
  } else if (angka < 1000000000) {
    hasil = `${terbilang(Math.floor(angka / 1000000))} Juta ${terbilang(angka % 1000000)}`;
  } else if (angka < 1000000000000) {
    hasil = `${terbilang(Math.floor(angka / 1000000000))} Milyar ${terbilang(angka % 1000000000)}`;
  }
  return hasil.trim();
};

interface PrintableLine {
  type: string;
  name: string;
  size?: string;
  unit?: string;
  priceStudent: number;
  renderQty: number;
}

function splitOrderItems(order: Order) {
  const shippedItems = order.shippingInfo?.shippedItems || [];
  const kopkarItems: PrintableLine[] = [];
  const vendorItems: PrintableLine[] = [];
  let totalKopkar = 0;
  let totalVendor = 0;

  if (shippedItems.length > 0) {
    order.items.forEach((it) => {
      const si = findMatchingOrderLine(shippedItems, it);
      if (!si) return;
      if (si.kopkarQty && si.kopkarQty > 0) {
        kopkarItems.push({ ...it, renderQty: si.kopkarQty });
        totalKopkar += (it.priceStudent || 0) * si.kopkarQty;
      }
      if (si.vendorQty && si.vendorQty > 0) {
        vendorItems.push({ ...it, renderQty: si.vendorQty });
        totalVendor += (it.priceStudent || 0) * si.vendorQty;
      }
    });
  } else {
    const isVendor = order.shippingInfo?.source === 'vendor';
    order.items.forEach((it) => {
      if (it.quantity > 0) {
        if (isVendor) {
          vendorItems.push({ ...it, renderQty: it.quantity });
          totalVendor += (it.priceStudent || 0) * it.quantity;
        } else {
          kopkarItems.push({ ...it, renderQty: it.quantity });
          totalKopkar += (it.priceStudent || 0) * it.quantity;
        }
      }
    });
  }

  return {
    kopkarItems,
    vendorItems,
    totalKopkar,
    totalVendor,
    isMixed: kopkarItems.length > 0 && vendorItems.length > 0,
    grandTotal: totalKopkar + totalVendor,
  };
}

/**
 * Mengonversi logo menjadi hitam-putih biner 1-bit dengan penebalan garis 1px (dilation)
 * agar detail halus logo tetap jelas dan pekat saat diketuk jarum 9-pin Epson LX-310.
 */
async function loadThickBlackWhiteLogo(url: string): Promise<string | null> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const imgUrl = URL.createObjectURL(blob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imgUrl;
      });

      const w = 180;
      const h = 180;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const imageData = ctx.getImageData(0, 0, w, h);
      const src = imageData.data;

      // 1. Threshold biner awal
      const isBlack = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) {
        const idx = i * 4;
        const lum = 0.299 * src[idx] + 0.587 * src[idx + 1] + 0.114 * src[idx + 2];
        if (lum < 200) {
          isBlack[i] = 1;
        }
      }

      // 2. Penebalan garis tipis 1px (4-neighborhood dilation) supaya tidak putus di dot-matrix 9-pin
      const dilated = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const pos = y * w + x;
          if (
            isBlack[pos] ||
            (x > 0 && isBlack[pos - 1]) ||
            (x < w - 1 && isBlack[pos + 1]) ||
            (y > 0 && isBlack[pos - w]) ||
            (y < h - 1 && isBlack[pos + w])
          ) {
            dilated[pos] = 1;
          }
        }
      }

      for (let i = 0; i < w * h; i++) {
        const idx = i * 4;
        const val = dilated[i] ? 0 : 255;
        src[idx] = val;
        src[idx + 1] = val;
        src[idx + 2] = val;
        src[idx + 3] = 255;
      }

      ctx.putImageData(imageData, 0, 0);
      return canvas.toDataURL('image/png');
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  } catch {
    return null;
  }
}

/**
 * Menggambar QR Code sebagai vektor murni kotak hitam absolut RGB(0,0,0).
 */
function drawVectorQr(doc: jsPDF, url: string, x: number, y: number, sizeMm: number) {
  const matrix = getQrMatrix(url);
  if (!matrix) return;

  const quiet = 2;
  const totalModules = matrix.count + quiet * 2;
  const modSize = sizeMm / totalModules;

  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, sizeMm, sizeMm, 'F');

  doc.setFillColor(0, 0, 0);
  for (let r = 0; r < matrix.count; r++) {
    for (let c = 0; c < matrix.count; c++) {
      if (matrix.modules[r][c]) {
        doc.rect(
          x + (c + quiet) * modSize,
          y + (r + quiet) * modSize,
          modSize + 0.02,
          modSize + 0.02,
          'F'
        );
      }
    }
  }
}

function buildTableBody(items: PrintableLine[], totalLabel: string, totalAmount: number) {
  const rows = items.map((item, idx) => {
    const harga = item.priceStudent || 0;
    const jumlah = harga * item.renderQty;
    const unit = resolveItemUnit(item, item.renderQty);
    return [
      String(idx + 1),
      `[${item.type}] ${item.name}`,
      item.size || '-',
      String(item.renderQty),
      unit,
      formatRupiah(harga),
      formatRupiah(jumlah),
    ];
  });

  rows.push([
    {
      content: totalLabel,
      colSpan: 6,
      styles: { halign: 'right', fontStyle: 'bold' },
    } as any,
    {
      content: formatRupiah(totalAmount),
      styles: { halign: 'right', fontStyle: 'bold' },
    } as any,
  ]);

  return rows;
}

export interface SuratJalanPdfResult {
  mode: 'bridge' | 'browser' | 'download';
  printerName?: string;
}

/**
 * Menghasilkan PDF Vektor Murni untuk Continuous Form 24 x 14 cm (240 x 140 mm)
 * - Margin kiri & kanan 15 mm (aman dari lubang continuous form 1,4 cm)
 * - Font Times 9.5 pt ramping & jelas di Epson LX-310
 * - Logo Koperasi 1-bit tebal di pojok kiri atas
 * - QR Code 24 x 24 mm di pojok kanan bawah dengan auto-pagination
 */
export async function generateSuratJalanPdf(
  order: Order,
  action: 'print' | 'download' = 'print'
): Promise<SuratJalanPdfResult> {
  // Continuous Form 24 x 14 cm (240 mm lebar x 140 mm tinggi)
  const pageW = 240;
  const pageH = 140;
  const marginX = 15; // 1.5 cm kiri & kanan agar aman dari lubang continuous form 1.4 cm
  const marginTop = 5;
  const marginBottom = 5;
  const contentW = pageW - marginX * 2; // 210 mm

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [pageW, pageH],
  });

  const today = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  // 1. Logo Koperasi (1-bit B&W tebal 14 x 14 mm di pojok kiri atas)
  const logoData = await loadThickBlackWhiteLogo(`${import.meta.env.BASE_URL}logo_koperasi_mono.png`);
  let textStartX = marginX;
  if (logoData) {
    doc.addImage(logoData, 'PNG', marginX, marginTop, 14, 14);
    textStartX = marginX + 16.5;
  }

  // 2. Header Kiri: Kop Koperasi & Kepada Yth
  doc.setTextColor(0, 0, 0);
  doc.setDrawColor(0, 0, 0);
  doc.setFont('times', 'bold');
  doc.setFontSize(10.5);
  doc.text('KOPERASI KONSUMEN KARYAWAN BPK PENABUR JAKARTA', textStartX, marginTop + 3.8);

  doc.setFont('times', 'normal');
  doc.setFontSize(9.5);
  doc.text('Kepada Yth,', textStartX, marginTop + 8);
  const kepadaPrefix = 'Bapak/Ibu ';
  doc.text(kepadaPrefix, textStartX, marginTop + 11.7);
  const prefixW = doc.getTextWidth(kepadaPrefix);
  doc.setFont('times', 'bold');
  doc.text(order.schoolName || '-', textStartX + prefixW, marginTop + 11.7);
  doc.setFont('times', 'normal');
  doc.text('di Tempat', textStartX, marginTop + 15.4);

  // 3. Header Kanan: Tanggal & Tahun Ajaran
  const rightX = pageW - marginX;
  doc.setFont('times', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Tanggal: ${today}`, rightX, marginTop + 3.8, { align: 'right' });

  const taPrefix = 'Tahun Ajaran: ';
  const taValue = resolveAcademicYear(order.academicYear);
  doc.setFont('times', 'bold');
  const taValW = doc.getTextWidth(taValue);
  doc.text(taValue, rightX, marginTop + 8, { align: 'right' });
  doc.setFont('times', 'normal');
  doc.text(taPrefix, rightX - taValW, marginTop + 8, { align: 'right' });

  // 4. Judul Surat Jalan & No. Pesanan
  const titleY = marginTop + 20.5;
  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.text('Surat Jalan', pageW / 2, titleY, { align: 'center' });
  const titleW = doc.getTextWidth('Surat Jalan');
  doc.setLineWidth(0.35);
  doc.line(pageW / 2 - titleW / 2, titleY + 0.7, pageW / 2 + titleW / 2, titleY + 0.7);

  doc.setFont('times', 'bold');
  doc.setFontSize(9.5);
  doc.text(`No. Pesanan: ${order.id}`, pageW / 2, titleY + 4.2, { align: 'center' });

  // 5. Tabel Barang (7 Kolom Asli, Font Times 9.5 pt, Total Lebar = 210 mm)
  const { kopkarItems, vendorItems, totalKopkar, totalVendor, isMixed, grandTotal } = splitOrderItems(order);

  const tableHead = [['No', 'Nama Barang', 'Size', 'Qty', 'Satuan', 'Harga', 'Jumlah']];
  const baseTableConfig = {
    theme: 'grid' as const,
    margin: { left: marginX, right: marginX, top: marginTop, bottom: marginBottom },
    styles: {
      font: 'times',
      fontSize: 9.5,
      textColor: [0, 0, 0] as [number, number, number],
      fillColor: [255, 255, 255] as [number, number, number],
      lineColor: [0, 0, 0] as [number, number, number],
      lineWidth: 0.35,
      cellPadding: { top: 1.0, right: 1.6, bottom: 1.0, left: 1.6 },
      valign: 'middle' as const,
      overflow: 'linebreak' as const,
    },
    headStyles: {
      font: 'times',
      fontSize: 9.5,
      fillColor: [255, 255, 255] as [number, number, number],
      textColor: [0, 0, 0] as [number, number, number],
      fontStyle: 'bold' as const,
      halign: 'center' as const,
      lineColor: [0, 0, 0] as [number, number, number],
      lineWidth: 0.35,
    },
    columnStyles: {
      0: { halign: 'center' as const, cellWidth: 10 },
      1: { halign: 'left' as const, cellWidth: 92 },
      2: { halign: 'center' as const, cellWidth: 19 },
      3: { halign: 'center' as const, cellWidth: 12, fontStyle: 'bold' as const },
      4: { halign: 'center' as const, cellWidth: 16 },
      5: { halign: 'right' as const, cellWidth: 29 },
      6: { halign: 'right' as const, cellWidth: 32, fontStyle: 'bold' as const },
    },
  };

  let cursorY = titleY + 6.5;

  if (!isMixed) {
    const activeItems = kopkarItems.length > 0 ? kopkarItems : vendorItems;
    autoTable(doc, {
      ...baseTableConfig,
      startY: cursorY,
      head: tableHead,
      body: buildTableBody(activeItems, 'Total Keseluruhan', grandTotal),
    });
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 20) + 3.5;
  } else {
    doc.setFont('times', 'bold');
    doc.setFontSize(9.5);
    doc.text('A. DIKIRIM DARI GUDANG KOPERASI', marginX, cursorY);
    autoTable(doc, {
      ...baseTableConfig,
      startY: cursorY + 1.5,
      head: tableHead,
      body: buildTableBody(kopkarItems, 'Sub-Total Koperasi', totalKopkar),
    });
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 20) + 3.5;

    if (cursorY > pageH - 28) {
      doc.addPage([pageW, pageH], 'landscape');
      cursorY = marginTop + 2;
    }

    doc.setFont('times', 'bold');
    doc.setFontSize(9.5);
    doc.text('B. DIKIRIM LANGSUNG DARI VENDOR PENJAHIT/PENERBIT', marginX, cursorY);
    autoTable(doc, {
      ...baseTableConfig,
      startY: cursorY + 1.5,
      head: tableHead,
      body: buildTableBody(vendorItems, 'Sub-Total Vendor', totalVendor),
    });
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 20) + 3;

    if (cursorY > pageH - 16) {
      doc.addPage([pageW, pageH], 'landscape');
      cursorY = marginTop + 2;
    }

    doc.setLineWidth(0.35);
    doc.rect(marginX, cursorY, contentW, 6);
    doc.setFont('times', 'bold');
    doc.setFontSize(9.5);
    doc.text(`TOTAL KESELURUHAN (A + B): ${formatRupiah(grandTotal)}`, rightX - 2, cursorY + 4.2, {
      align: 'right',
    });
    cursorY += 8.5;
  }

  // 6. Auto-Pagination untuk Footer (Terbilang + Catatan + Tanda Tangan + QR Besar di Pojok Kanan Bawah)
  const qrSize = 24; // 2.4 cm agar kotak QR besar & sangat mudah di-scan dari hasil cetak LX-310
  const qrBoxPad = 1.2;
  const qrBoxW = qrSize + qrBoxPad * 2; // 26.4 mm
  const qrBoxH = qrSize + qrBoxPad * 2 + 3.8; // 30.2 mm (termasuk caption)

  const leftAreaW = contentW - qrBoxW - 6;
  const terbilangLines = doc.splitTextToSize(`Terbilang: ${terbilang(grandTotal)} Rupiah`, leftAreaW);
  const noteLines: string[] = [
    '1. Mohon lembar 1(Putih) dikembalikan ke Koperasi',
    '2. Rek BCA 0760256757 a/n Koperasi Konsumen Karyawan BPK Penabur',
  ];
  if (order.shippingInfo?.source === 'vendor' && !order.shippingInfo?.shippedItems) {
    noteLines.push('3. Catatan: Pesanan ini dikirim langsung dari Gudang Vendor Penjahit/Penerbit.');
  }

  const leftTextHeight = terbilangLines.length * 4 + 2.5 + 3.8 + noteLines.length * 3.8 + 16;
  const footerBlockHeight = Math.max(leftTextHeight, qrBoxH);

  if (cursorY + footerBlockHeight > pageH - marginBottom) {
    doc.addPage([pageW, pageH], 'landscape');
    cursorY = marginTop + 4;
  }

  const footerTopY = cursorY;

  // Kolom Kiri-Tengah: Terbilang, Catatan, dan 2 Tanda Tangan
  doc.setFont('times', 'bolditalic');
  doc.setFontSize(9.5);
  doc.text(terbilangLines, marginX, cursorY);
  cursorY += terbilangLines.length * 4 + 2;

  doc.setFont('times', 'bold');
  doc.setFontSize(9);
  doc.text('Catatan:', marginX, cursorY);
  cursorY += 3.6;

  doc.setFont('times', 'normal');
  noteLines.forEach((line) => {
    doc.text(line, marginX + 4, cursorY);
    cursorY += 3.6;
  });

  const sigY = cursorY + 3.5;
  doc.setFont('times', 'normal');
  doc.setFontSize(9.5);

  const leftSigCenter = marginX + 24;
  doc.text('Diterima oleh,', leftSigCenter, sigY, { align: 'center' });
  doc.setLineWidth(0.35);
  doc.line(leftSigCenter - 20, sigY + 10.5, leftSigCenter + 20, sigY + 10.5);

  const midSigCenter = marginX + leftAreaW - 26;
  doc.text('Pengirim,', midSigCenter, sigY, { align: 'center' });
  doc.line(midSigCenter - 20, sigY + 10.5, midSigCenter + 20, sigY + 10.5);
  doc.setFont('times', 'bold');
  doc.text('Sri Mulyani', midSigCenter, sigY + 14.2, { align: 'center' });

  // Kolom Pojok Kanan Bawah: QR Code Besar (24 x 24 mm)
  const qrBoxX = rightX - qrBoxW;
  const qrBoxY = footerTopY;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.35);
  doc.rect(qrBoxX, qrBoxY, qrBoxW, qrBoxH);
  drawVectorQr(doc, buildOrderReceiveUrl(order.id), qrBoxX + qrBoxPad, qrBoxY + qrBoxPad, qrSize);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('SCAN TERIMA BARANG', qrBoxX + qrBoxW / 2, qrBoxY + qrSize + qrBoxPad + 2.6, { align: 'center' });

  // 7. Output: Print via SumatraPDF Bridge (jika aktif) -> fallback Browser Print / Download PDF
  const cleanId = order.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanSchool = (order.schoolName || 'Sekolah').replace(/\s+/g, '_');
  const fileName = `Surat_Jalan_${cleanId}_${cleanSchool}.pdf`;

  if (action === 'download') {
    doc.save(fileName);
    return { mode: 'download' };
  }

  // Cek apakah Print Bridge SumatraPDF aktif di laptop ini
  const bridge = await checkPrintBridge();
  if (bridge.online && bridge.sumatraFound) {
    const dataUri = doc.output('datauristring');
    const base64 = dataUri.split(',')[1] || '';
    if (base64) {
      const bridgeRes = await sendPdfToPrintBridge(base64, fileName);
      if (bridgeRes.success) {
        return { mode: 'bridge', printerName: bridgeRes.printerName };
      }
      console.warn('Print Bridge gagal, fallback ke PDF browser:', bridgeRes.error);
    }
  }

  // Fallback jika bridge tidak aktif di laptop user
  doc.autoPrint();
  const blobUrl = doc.output('bloburl');
  const win = window.open(blobUrl, '_blank');
  if (!win) {
    doc.save(fileName);
    alert('Popup print diblokir browser. File PDF Surat Jalan telah otomatis di-download agar bisa langsung dicetak.');
  }
  return { mode: 'browser' };
}
