import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Order } from '../types';
import { resolveAcademicYear } from './academicYear';
import { resolveItemUnit } from './formatUnit';
import { findMatchingOrderLine } from './orderItemMatch';
import { buildOrderReceiveUrl } from './orderQrToken';
import { getQrMatrix } from './qrCode';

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

function drawVectorQr(doc: jsPDF, url: string, x: number, y: number, sizeMm: number) {
  const matrix = getQrMatrix(url);
  if (!matrix) return;

  const quiet = 2;
  const totalModules = matrix.count + quiet * 2;
  const modSize = sizeMm / totalModules;

  // White background box
  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, sizeMm, sizeMm, 'F');

  // Crisp pure-black vector QR modules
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

function buildAutoTableBody(items: PrintableLine[], totalLabel: string, totalAmount: number) {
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
      '[   ]',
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
    {
      content: '',
      styles: { halign: 'center' },
    } as any,
  ]);

  return rows;
}

export async function generateSuratJalanPdf(
  order: Order,
  action: 'print' | 'download' = 'print'
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2; // 186mm

  const today = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  // 1. Logo Koperasi
  let hasLogo = false;
  try {
    const logoUrl = `${import.meta.env.BASE_URL}logo_koperasi_mono.png`;
    const resp = await fetch(logoUrl);
    if (resp.ok) {
      const blob = await resp.blob();
      const base64Logo = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.readAsDataURL(blob);
      });
      doc.addImage(base64Logo, 'PNG', marginX, 11, 14, 14);
      hasLogo = true;
    }
  } catch {
    // Abaikan jika logo gagal dimuat
  }

  const textStartX = hasLogo ? marginX + 17 : marginX;

  // 2. Header / Kop Surat
  doc.setTextColor(0, 0, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('KOPERASI KONSUMEN KARYAWAN BPK PENABUR JAKARTA', textStartX, 15.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Kepada Yth,', textStartX, 21);
  doc.setFont('helvetica', 'bold');
  doc.text(`Bapak/Ibu ${order.schoolName}`, textStartX, 25.5);
  doc.setFont('helvetica', 'normal');
  doc.text('di Tempat', textStartX, 30);

  // Info kanan header
  doc.setFontSize(9.5);
  doc.text(`Tanggal: ${today}`, pageWidth - marginX, 15.5, { align: 'right' });
  doc.setFont('helvetica', 'bold');
  doc.text(`Tahun Ajaran: ${resolveAcademicYear(order.academicYear)}`, pageWidth - marginX, 21, { align: 'right' });
  if (order.shippingInfo?.shippedAtDate) {
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Tgl Kirim: ${order.shippingInfo.shippedAtDate}${order.shippingInfo.shippedAtTime ? ` (${order.shippingInfo.shippedAtTime})` : ''}`,
      pageWidth - marginX,
      26,
      { align: 'right' }
    );
  }

  // Garis pemisah header tebal
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.5);
  doc.line(marginX, 33, pageWidth - marginX, 33);

  // 3. Judul Surat Jalan
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('SURAT JALAN', pageWidth / 2, 40, { align: 'center' });
  const titleW = doc.getTextWidth('SURAT JALAN');
  doc.setLineWidth(0.4);
  doc.line(pageWidth / 2 - titleW / 2, 41, pageWidth / 2 + titleW / 2, 41);

  doc.setFontSize(10);
  doc.text(`No. Pesanan: ${order.id}`, pageWidth / 2, 45.5, { align: 'center' });

  // 4. Tabel Barang (Vektor Tebal & Hitam Pekat)
  const { kopkarItems, vendorItems, totalKopkar, totalVendor, isMixed, grandTotal } = splitOrderItems(order);

  const tableHeader = [['No', 'Nama Barang', 'Size', 'Qty', 'Satuan', 'Harga', 'Jumlah', 'Cek']];
  const commonTableOpts = {
    theme: 'grid' as const,
    margin: { left: marginX, right: marginX },
    styles: {
      font: 'helvetica',
      fontSize: 9,
      textColor: [0, 0, 0] as [number, number, number],
      lineColor: [0, 0, 0] as [number, number, number],
      lineWidth: 0.35,
      cellPadding: { top: 2, right: 2.2, bottom: 2, left: 2.2 },
      valign: 'middle' as const,
    },
    headStyles: {
      fillColor: [241, 245, 249] as [number, number, number],
      textColor: [0, 0, 0] as [number, number, number],
      fontStyle: 'bold' as const,
      halign: 'center' as const,
      lineColor: [0, 0, 0] as [number, number, number],
      lineWidth: 0.4,
    },
    columnStyles: {
      0: { halign: 'center' as const, cellWidth: 9 },
      1: { halign: 'left' as const, cellWidth: 66 },
      2: { halign: 'center' as const, cellWidth: 16 },
      3: { halign: 'center' as const, cellWidth: 12, fontStyle: 'bold' as const },
      4: { halign: 'center' as const, cellWidth: 15 },
      5: { halign: 'right' as const, cellWidth: 26 },
      6: { halign: 'right' as const, cellWidth: 30, fontStyle: 'bold' as const },
      7: { halign: 'center' as const, cellWidth: 12 },
    },
  };

  let cursorY = 50;

  if (!isMixed) {
    const activeItems = kopkarItems.length > 0 ? kopkarItems : vendorItems;
    autoTable(doc, {
      ...commonTableOpts,
      startY: cursorY,
      head: tableHeader,
      body: buildAutoTableBody(activeItems, 'Total Keseluruhan', grandTotal),
    });
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 30) + 5;
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('A. DIKIRIM DARI GUDANG KOPERASI', marginX, cursorY);
    autoTable(doc, {
      ...commonTableOpts,
      startY: cursorY + 2,
      head: tableHeader,
      body: buildAutoTableBody(kopkarItems, 'Sub-Total Koperasi', totalKopkar),
    });
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 25) + 5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('B. DIKIRIM LANGSUNG DARI VENDOR PENJAHIT/PENERBIT', marginX, cursorY);
    autoTable(doc, {
      ...commonTableOpts,
      startY: cursorY + 2,
      head: tableHeader,
      body: buildAutoTableBody(vendorItems, 'Sub-Total Vendor', totalVendor),
    });
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 25) + 4;

    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.4);
    doc.rect(marginX, cursorY, contentWidth, 7.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(`TOTAL KESELURUHAN (A + B): ${formatRupiah(grandTotal)}`, pageWidth - marginX - 3, cursorY + 5, {
      align: 'right',
    });
    cursorY += 11;
  }

  // Cek sisa halaman agar terbilang + catatan + tanda tangan + QR tidak terpotong jelek
  if (cursorY > 215) {
    doc.addPage();
    cursorY = 16;
  }

  // 5. Terbilang
  doc.setFont('helvetica', 'bolditalic');
  doc.setFontSize(9.5);
  const terbilangLines = doc.splitTextToSize(`Terbilang: ${terbilang(grandTotal)} Rupiah`, contentWidth);
  doc.text(terbilangLines, marginX, cursorY);
  cursorY += terbilangLines.length * 4.5 + 3;

  // 6. Catatan
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Catatan:', marginX, cursorY);
  cursorY += 4.2;

  doc.setFont('helvetica', 'normal');
  const noteItems = [
    '1. Mohon lembar 1 (Putih) dikembalikan ke Koperasi.',
    '2. Rek BCA 0760256757 a/n Koperasi Konsumen Karyawan BPK Penabur.',
  ];
  if (order.shippingInfo?.source === 'vendor' && !order.shippingInfo?.shippedItems) {
    noteItems.push('3. Pesanan ini dikirim langsung dari Gudang Vendor Penjahit/Penerbit.');
  }
  if (order.shippingInfo?.courierNotes) {
    noteItems.push(`${noteItems.length + 1}. Ekspedisi/Kurir: ${order.shippingInfo.courierNotes}`);
  }
  noteItems.forEach((line) => {
    const wrapped = doc.splitTextToSize(line, contentWidth - 4);
    doc.text(wrapped, marginX + 2, cursorY);
    cursorY += wrapped.length * 4;
  });

  // 7. Blok Tanda Tangan + QR Code Bukti Terima
  const footerY = Math.max(cursorY + 6, 226);
  const adjustedFooterY = footerY > 245 ? (() => { doc.addPage(); return 20; })() : footerY;

  // Kolom Kiri: Diterima oleh
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Diterima oleh,', marginX + 24, adjustedFooterY, { align: 'center' });
  doc.setLineWidth(0.35);
  doc.line(marginX + 4, adjustedFooterY + 22, marginX + 44, adjustedFooterY + 22);
  doc.setFontSize(8);
  doc.text('( Nama Jelas & Cap Sekolah )', marginX + 24, adjustedFooterY + 26, { align: 'center' });

  // Kolom Tengah: Pengirim
  doc.setFontSize(9.5);
  doc.text('Pengirim,', marginX + 84, adjustedFooterY, { align: 'center' });
  doc.line(marginX + 64, adjustedFooterY + 22, marginX + 104, adjustedFooterY + 22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Sri Mulyani', marginX + 84, adjustedFooterY + 26.5, { align: 'center' });

  // Kolom Kanan: Kotak QR Code Scan Terima Barang
  const qrBoxX = pageWidth - marginX - 58;
  const qrBoxY = adjustedFooterY - 3;
  const qrBoxW = 58;
  const qrBoxH = 34;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(qrBoxX, qrBoxY, qrBoxW, qrBoxH);

  const receiveUrl = buildOrderReceiveUrl(order.id);
  const qrSize = 26;
  drawVectorQr(doc, receiveUrl, qrBoxX + 2.5, qrBoxY + 4, qrSize);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('SCAN QR TERIMA', qrBoxX + 31, qrBoxY + 9);
  doc.text('BARANG', qrBoxX + 31, qrBoxY + 12.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  const qrHintLines = doc.splitTextToSize('Scan kamera HP / QR app untuk ceklis & konfirmasi barang', 25);
  doc.text(qrHintLines, qrBoxX + 31, qrBoxY + 17);

  // 8. Output: Auto-Print PDF atau Download PDF
  const cleanId = order.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanSchool = (order.schoolName || 'Sekolah').replace(/\s+/g, '_');
  const fileName = `Surat_Jalan_${cleanId}_${cleanSchool}.pdf`;

  if (action === 'print') {
    doc.autoPrint();
    const blobUrl = doc.output('bloburl');
    const win = window.open(blobUrl, '_blank');
    if (!win) {
      // Fallback jika popup diblokir browser
      doc.save(fileName);
      alert('Popup print diblokir oleh browser. File PDF Surat Jalan telah otomatis di-download agar bisa langsung dicetak.');
    }
  } else {
    doc.save(fileName);
  }
}
