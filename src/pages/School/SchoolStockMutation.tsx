import { useState, useEffect, useMemo, useCallback, type FormEvent } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useProducts } from '../../context/ProductContext';
import { useReturns } from '../../context/ReturnContext';
import { useSettings } from '../../context/SettingsContext';
import { supabase } from '../../lib/supabase';
import { cleanSchoolName, isSchoolMatch } from '../../utils/schoolMatcher';
import { buildAcademicYearOptions } from '../../utils/academicYear';
import { getWibDateString } from '../../utils/dateWib';
import {
  fetchSchoolStockSnapshot,
  computeSingleSchoolStock,
  getLevelGroupForCoordinator,
  isLevelMatchForCoordinator,
  normalizeSize,
  type SchoolStockSnapshot,
} from '../../utils/schoolStockLedger';
import type { SchoolStockMutation, SchoolStockMutationItem, ReturnItem } from '../../types';
import * as XLSX from 'xlsx';
import './schoolKanvasOrders.css';

export default function SchoolStockMutationPage() {
  const { user } = useAuth();
  const { products } = useProducts();
  const { returns, createReturn } = useReturns();
  const { activeAcademicYear, academicYears } = useSettings();

  const [activeTab, setActiveTab] = useState<'ledger' | 'mutations' | 'closing'>('ledger');
  const [yearFilter, setYearFilter] = useState<string>(activeAcademicYear);
  const [snapshot, setSnapshot] = useState<SchoolStockSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal Pengajuan Mutasi Baru
  const [showMutationForm, setShowMutationForm] = useState<boolean>(false);
  const [mutationDirection, setMutationDirection] = useState<'request_in' | 'send_out'>('request_in');
  const [partnerSchool, setPartnerSchool] = useState<string>('');
  const [mutationNotes, setMutationNotes] = useState<string>('');
  const [draftItems, setDraftItems] = useState<SchoolStockMutationItem[]>([]);
  const [selectedItemKey, setSelectedItemKey] = useState<string>('');
  const [selectedItemQty, setSelectedItemQty] = useState<number>(1);
  const [isSubmittingMutation, setIsSubmittingMutation] = useState<boolean>(false);
  const [actionMutationId, setActionMutationId] = useState<string | null>(null);
  const [printingMutation, setPrintingMutation] = useState<SchoolStockMutation | null>(null);

  // State Pengembalian Stok Akhir
  const [closingNotes, setClosingNotes] = useState<string>('Pengembalian seluruh sisa stok akhir periode ke gudang Koperasi agar stok sekolah kembali 0.');
  const [isSubmittingClosing, setIsSubmittingClosing] = useState<boolean>(false);

  const mySchoolName = cleanSchoolName(user?.schoolName || user?.name || '');
  const myLevelGroup = getLevelGroupForCoordinator(user?.schoolLevel || '');

  useEffect(() => {
    if (activeAcademicYear) {
      setYearFilter(activeAcademicYear);
    }
  }, [activeAcademicYear]);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const snap = await fetchSchoolStockSnapshot(yearFilter);
      setSnapshot(snap);
    } catch (err) {
      console.error('Gagal memuat data buku stok sekolah:', err);
    } finally {
      setIsLoading(false);
    }
  }, [yearFilter]);

  useEffect(() => {
    loadData();
  }, [loadData, returns.length]);

  const yearOptions = useMemo(
    () => buildAcademicYearOptions(academicYears, [activeAcademicYear], activeAcademicYear),
    [academicYears, activeAcademicYear]
  );

  // Hitung Kartu Stok Read-Only untuk sekolah ini
  const myStock = useMemo(() => {
    if (!snapshot || !mySchoolName) return null;
    return computeSingleSchoolStock(snapshot, mySchoolName, user?.schoolLevel || '');
  }, [snapshot, mySchoolName, user?.schoolLevel]);

  const filteredStockItems = useMemo(() => {
    if (!myStock) return [];
    const q = searchQuery.toLowerCase().trim();
    if (!q) return myStock.items;
    return myStock.items.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        it.size.toLowerCase().includes(q) ||
        (it.code || '').toLowerCase().includes(q)
    );
  }, [myStock, searchQuery]);

  // Daftar sekolah mitra satu jenjang (selain sekolah sendiri)
  const sameLevelPartnerSchools = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.schools
      .filter((s) => {
        if (isSchoolMatch(s.schoolName, mySchoolName)) return false;
        if (!myLevelGroup) return true;
        return isLevelMatchForCoordinator(myLevelGroup, s.schoolLevel);
      })
      .sort((a, b) => a.schoolName.localeCompare(b.schoolName));
  }, [snapshot, mySchoolName, myLevelGroup]);

  // Hitung stok milik sekolah mitra (saat arah = request_in agar kita tahu stok yg tersedia di sekolah asal)
  const partnerStock = useMemo(() => {
    if (!snapshot || !partnerSchool || mutationDirection !== 'request_in') return null;
    return computeSingleSchoolStock(snapshot, partnerSchool, user?.schoolLevel || '');
  }, [snapshot, partnerSchool, mutationDirection, user?.schoolLevel]);

  // Pilihan barang untuk form mutasi
  const selectableMutationItems = useMemo(() => {
    if (mutationDirection === 'send_out') {
      // Kirim sisa barang dari sekolah sendiri -> hanya barang yang availableBalance > 0
      return (myStock?.items || [])
        .filter((it) => it.availableBalance > 0)
        .map((it) => ({
          key: it.key,
          productId: it.productId,
          code: it.code,
          name: it.name,
          size: it.size,
          maxQty: it.availableBalance,
          priceKopkar: it.priceKopkar,
          feeSchool: it.feeSchool,
          priceStudent: it.priceStudent,
          label: `${it.name} (Ukuran: ${it.size}) — Sisa Tersedia: ${it.availableBalance} pcs`,
        }));
    }

    // Minta dari sekolah lain -> tampilkan stok tersedia sekolah mitra; jika kosong, tampilkan produk jenjang
    const partnerAvailable = (partnerStock?.items || []).filter((it) => it.availableBalance > 0);
    if (partnerAvailable.length > 0) {
      return partnerAvailable.map((it) => ({
        key: it.key,
        productId: it.productId,
        code: it.code,
        name: it.name,
        size: it.size,
        maxQty: it.availableBalance,
        priceKopkar: it.priceKopkar,
        feeSchool: it.feeSchool,
        priceStudent: it.priceStudent,
        label: `${it.name} (Ukuran: ${it.size}) — Tersedia di ${cleanSchoolName(partnerSchool)}: ${it.availableBalance} pcs`,
      }));
    }

    return products
      .filter((p) => !myLevelGroup || isLevelMatchForCoordinator(myLevelGroup, p.level) || p.level === 'SEMUA')
      .map((p) => ({
        key: `${p.id}||${normalizeSize(p.size)}`,
        productId: p.id,
        code: p.code,
        name: p.name,
        size: normalizeSize(p.size),
        maxQty: 999,
        priceKopkar: p.priceKopkar,
        feeSchool: p.feeSchool,
        priceStudent: p.priceStudent,
        label: `${p.name} (Ukuran: ${normalizeSize(p.size)})`,
      }));
  }, [mutationDirection, myStock, partnerStock, partnerSchool, products, myLevelGroup]);

  // Daftar mutasi milik sekolah ini (baik sebagai sekolah asal maupun tujuan)
  const myMutations = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.mutations.filter(
      (m) => isSchoolMatch(m.fromSchoolName, mySchoolName) || isSchoolMatch(m.toSchoolName, mySchoolName)
    );
  }, [snapshot, mySchoolName]);

  // Item sisa stok untuk pengembalian akhir periode
  const closingEligibleItems = useMemo(() => {
    return (myStock?.items || []).filter((it) => it.availableBalance > 0);
  }, [myStock]);

  // Riwayat retur stok akhir sekolah ini
  const myClosingReturns = useMemo(() => {
    return returns.filter(
      (r) =>
        isSchoolMatch(r.schoolName, mySchoolName) &&
        (r.returnCategory === 'stok_akhir' || r.reasonCategory === 'Pengembalian Stok Akhir')
    );
  }, [returns, mySchoolName]);

  const handleAddDraftItem = () => {
    const found = selectableMutationItems.find((i) => i.key === selectedItemKey);
    if (!found) return;
    const qty = Math.max(1, Math.floor(selectedItemQty || 1));
    if (qty > found.maxQty) {
      alert(`Jumlah melebihi sisa stok tersedia (${found.maxQty} pcs).`);
      return;
    }

    setDraftItems((prev) => {
      const idx = prev.findIndex((p) => p.name === found.name && (p.size || 'STANDAR') === found.size);
      if (idx >= 0) {
        const nextQty = prev[idx].quantity + qty;
        if (nextQty > found.maxQty) {
          alert(`Total jumlah untuk barang ini melebihi batas stok tersedia (${found.maxQty} pcs).`);
          return prev;
        }
        const clone = [...prev];
        clone[idx] = { ...clone[idx], quantity: nextQty };
        return clone;
      }
      return [
        ...prev,
        {
          productId: found.productId,
          code: found.code,
          name: found.name,
          size: found.size,
          quantity: qty,
          priceKopkar: found.priceKopkar,
          feeSchool: found.feeSchool,
          priceStudent: found.priceStudent,
        },
      ];
    });
    setSelectedItemQty(1);
  };

  const handleSubmitMutation = async (e: FormEvent) => {
    e.preventDefault();
    if (!partnerSchool) {
      alert('Pilih sekolah mitra satu jenjang terlebih dahulu.');
      return;
    }
    if (draftItems.length === 0) {
      alert('Tambahkan minimal 1 item seragam untuk dimutasikan.');
      return;
    }

    const fromSchool = mutationDirection === 'send_out' ? mySchoolName : cleanSchoolName(partnerSchool);
    const toSchool = mutationDirection === 'send_out' ? cleanSchoolName(partnerSchool) : mySchoolName;

    setIsSubmittingMutation(true);
    setStatusMessage(null);
    try {
      const dateCode = getWibDateString().replace(/-/g, '');
      const randSeq = String(Math.floor(100 + Math.random() * 900));
      const mutId = `MUT-${dateCode}-${randSeq}`;

      const { error } = await supabase.from('school_stock_mutations').insert([
        {
          id: mutId,
          academic_year: yearFilter === 'ALL' ? activeAcademicYear : yearFilter,
          school_level: user?.schoolLevel || myLevelGroup || 'SEMUA',
          from_school_name: fromSchool,
          to_school_name: toSchool,
          requested_by: user?.name || mySchoolName,
          requested_by_role: 'sekolah',
          status: 'pending',
          items: draftItems,
          notes: mutationNotes.trim() || null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ]);

      if (error) {
        alert(
          `Gagal mengajukan mutasi: ${error.message}\n\n` +
          `Pastikan skrip SQL "supabase_tahap1_handover_koordinator.sql" sudah dijalankan di Supabase SQL Editor.`
        );
        return;
      }

      setShowMutationForm(false);
      setDraftItems([]);
      setPartnerSchool('');
      setMutationNotes('');
      setStatusMessage({
        type: 'success',
        text: `Pengajuan Mutasi ${mutId} berhasil dikirim! Menunggu persetujuan Koordinator Jenjang.`,
      });
      await loadData();
    } catch (err: any) {
      alert('Terjadi kesalahan saat mengajukan mutasi: ' + (err?.message || 'Unknown error'));
    } finally {
      setIsSubmittingMutation(false);
    }
  };

  const handleUpdateMutationStatus = async (
    mut: SchoolStockMutation,
    nextStatus: 'shipped' | 'received' | 'cancelled'
  ) => {
    const confirmLabel =
      nextStatus === 'shipped'
        ? `Kirim barang mutasi ${mut.id} ke ${mut.toSchoolName}?\nStok akan berstatus "Dalam Perjalanan (Dikunci)" hingga diterima oleh ${mut.toSchoolName}.`
        : nextStatus === 'received'
          ? `Konfirmasi fisik barang mutasi ${mut.id} dari ${mut.fromSchoolName} telah diterima lengkap?\n\nStok ${mut.fromSchoolName} akan otomatis berkurang (−) dan stok ${mut.toSchoolName} otomatis bertambah (+).`
          : `Batalkan pengajuan mutasi ${mut.id}?`;

    if (!window.confirm(confirmLabel)) return;

    setActionMutationId(mut.id);
    try {
      const now = new Date().toISOString();
      const staff = user?.name || mySchoolName || 'Petugas Sekolah';
      const updates: any = { status: nextStatus, updated_at: now };
      if (nextStatus === 'shipped') {
        updates.shipped_by = staff;
        updates.shipped_at = now;
      } else if (nextStatus === 'received') {
        updates.received_by = staff;
        updates.received_at = now;
      }

      const { error } = await supabase
        .from('school_stock_mutations')
        .update(updates)
        .eq('id', mut.id);

      if (error) {
        alert(`Gagal memperbarui status mutasi: ${error.message}`);
        return;
      }

      setStatusMessage({
        type: 'success',
        text:
          nextStatus === 'shipped'
            ? `Mutasi ${mut.id} ditandai SEDANG DIKIRIM ke ${mut.toSchoolName}.`
            : nextStatus === 'received'
              ? `Mutasi ${mut.id} DITERIMA! Kartu stok sekolah pengirim dan penerima otomatis diperbarui.`
              : `Pengajuan mutasi ${mut.id} dibatalkan.`,
      });
      await loadData();
    } finally {
      setActionMutationId(null);
    }
  };

  const handlePrintMutationSlip = (mut: SchoolStockMutation) => {
    setPrintingMutation(mut);
    setTimeout(() => {
      window.print();
    }, 120);
  };

  const handleSubmitClosingReturn = async () => {
    if (!user?.id || closingEligibleItems.length === 0) return;

    const totalPcs = closingEligibleItems.reduce((sum, it) => sum + it.availableBalance, 0);
    const ok = window.confirm(
      `Ajukan Pengembalian Stok Akhir ke Koperasi untuk ${closingEligibleItems.length} jenis barang (${totalPcs} pcs)?\n\n` +
      `Setelah Koperasi mengonfirmasi penerimaan fisik di gudang, sisa stok sekolah Anda akan otomatis menjadi 0 (CLEAR).`
    );
    if (!ok) return;

    setIsSubmittingClosing(true);
    setStatusMessage(null);
    try {
      const returnItems: ReturnItem[] = closingEligibleItems.map((it) => ({
        productId: it.productId,
        productCode: it.code,
        productName: `${it.name} (Size: ${it.size})`,
        size: it.size,
        quantity: it.availableBalance,
        itemReason: 'Pengembalian Sisa Stok Akhir Periode',
      }));

      const res = await createReturn({
        schoolUserId: user.id,
        schoolName: user.schoolName || mySchoolName,
        schoolLevel: user.schoolLevel,
        academicYear: yearFilter === 'ALL' ? activeAcademicYear : yearFilter,
        returnCategory: 'stok_akhir',
        reasonCategory: 'Pengembalian Stok Akhir',
        reason: closingNotes.trim() || 'Pengembalian sisa stok akhir periode ke Koperasi.',
        items: returnItems,
      });

      if (!res.success) {
        setStatusMessage({ type: 'error', text: res.error || 'Gagal membuat pengajuan pengembalian stok akhir.' });
        return;
      }

      setStatusMessage({
        type: 'success',
        text: `Pengajuan Pengembalian Stok Akhir (${res.id}) berhasil dikirim ke Koperasi! Silakan lanjutkan pengiriman fisik melalui menu Retur Barang.`,
      });
      await loadData();
    } finally {
      setIsSubmittingClosing(false);
    }
  };

  const handleExportStockExcel = () => {
    if (!myStock || myStock.items.length === 0) {
      alert('Belum ada data stok sekolah untuk diekspor.');
      return;
    }
    const rows = myStock.items.map((it, idx) => ({
      No: idx + 1,
      'Kode Barang': it.code || '-',
      'Nama Seragam': it.name,
      Ukuran: it.size,
      'Masuk Koperasi (Fisik)': it.inKopkar,
      'Mutasi Masuk (+)': it.inMutation,
      'Keluar Kanvas (Ber-Invoice & TTD)': it.outKanvas,
      'Mutasi Keluar (-)': it.outMutation,
      'Retur Diterima Koperasi (-)': it.outReturn,
      'Dikunci (Mutasi/Retur Berjalan)': it.reservedOut + it.pendingReturnOut,
      'Sisa Fisik Wajib Ada': it.physicalBalance,
      'Sisa Bebas Tersedia': it.availableBalance,
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 5 },
      { wch: 15 },
      { wch: 32 },
      { wch: 10 },
      { wch: 18 },
      { wch: 16 },
      { wch: 24 },
      { wch: 16 },
      { wch: 22 },
      { wch: 24 },
      { wch: 18 },
      { wch: 18 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Kartu Stok Sekolah');
    const safeName = mySchoolName.replace(/[^a-zA-Z0-9_-]/g, '_') || 'Sekolah';
    XLSX.writeFile(wb, `Kartu_Stok_${safeName}_${yearFilter}.xlsx`);
  };

  const renderMutationStatusBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return <span className="status-pill status-submitted">⏳ Menunggu Koordinator</span>;
      case 'approved':
        return <span className="status-pill status-processing">✅ Disetujui (Siap Kirim)</span>;
      case 'shipped':
        return <span className="status-pill status-ready_for_pickup">🚚 Dalam Perjalanan</span>;
      case 'received':
        return <span className="status-pill status-completed">🏁 Selesai Diterima</span>;
      case 'rejected':
        return <span className="status-pill status-cancelled">❌ Ditolak</span>;
      default:
        return <span className="status-pill status-cancelled">🚫 Dibatalkan</span>;
    }
  };

  return (
    <div className="kanvas-orders-page">
      {/* =====================================================================
          AREA CETAK SURAT MUTASI ANTAR SEKOLAH (Hanya tampil saat print)
      ====================================================================== */}
      <div className="kanvas-print-section">
        {printingMutation && (
          <div>
            <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: '10px', marginBottom: '16px' }}>
              <h2 style={{ margin: '0 0 4px 0', fontSize: '1.2rem', fontWeight: 800 }}>BPK PENABUR - KOPERASI SISWA</h2>
              <h3 style={{ margin: '0 0 4px 0', fontSize: '1.05rem', fontWeight: 700 }}>SURAT MUTASI SERAGAM ANTAR SEKOLAH</h3>
              <div style={{ fontSize: '0.85rem' }}>
                No. Mutasi: <strong>{printingMutation.id}</strong> &nbsp;|&nbsp; Jenjang: <strong>{printingMutation.schoolLevel}</strong> &nbsp;|&nbsp; T.A: <strong>{printingMutation.academicYear}</strong>
              </div>
            </div>

            <table style={{ width: '100%', marginBottom: '16px', fontSize: '0.85rem' }}>
              <tbody>
                <tr>
                  <td style={{ width: '140px', fontWeight: 700 }}>Sekolah Pengirim:</td>
                  <td>{printingMutation.fromSchoolName}</td>
                  <td style={{ width: '140px', fontWeight: 700 }}>Sekolah Penerima:</td>
                  <td>{printingMutation.toSchoolName}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 700 }}>Disetujui Koordinator:</td>
                  <td>{printingMutation.approvedBy || '-'}</td>
                  <td style={{ fontWeight: 700 }}>Tanggal Cetak:</td>
                  <td>{new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</td>
                </tr>
              </tbody>
            </table>

            <table className="print-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', marginBottom: '20px' }}>
              <thead>
                <tr style={{ background: '#f1f5f9' }}>
                  <th style={{ border: '1px solid #000', padding: '6px', width: '40px', textAlign: 'center' }}>No</th>
                  <th style={{ border: '1px solid #000', padding: '6px', textAlign: 'left' }}>Nama Seragam</th>
                  <th style={{ border: '1px solid #000', padding: '6px', width: '80px', textAlign: 'center' }}>Ukuran</th>
                  <th style={{ border: '1px solid #000', padding: '6px', width: '70px', textAlign: 'center' }}>Jumlah</th>
                </tr>
              </thead>
              <tbody>
                {printingMutation.items.map((it, idx) => (
                  <tr key={idx}>
                    <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'center' }}>{idx + 1}</td>
                    <td style={{ border: '1px solid #000', padding: '6px' }}>{it.name}</td>
                    <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'center', fontWeight: 700 }}>{it.size || 'STANDAR'}</td>
                    <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'center', fontWeight: 700 }}>{it.quantity} pcs</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {printingMutation.notes && (
              <div style={{ fontSize: '0.82rem', marginBottom: '20px' }}>
                <strong>Catatan:</strong> {printingMutation.notes}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '30px', fontSize: '0.82rem' }}>
              <div style={{ textAlign: 'center', width: '190px' }}>
                <div>Menyetujui,</div>
                <div>Koordinator Jenjang</div>
                <div style={{ marginTop: '54px', borderBottom: '1px solid #000', fontWeight: 700 }}>
                  {printingMutation.approvedBy || '___________________'}
                </div>
              </div>
              <div style={{ textAlign: 'center', width: '190px' }}>
                <div>Diserahkan Oleh,</div>
                <div>{printingMutation.fromSchoolName}</div>
                <div style={{ marginTop: '54px', borderBottom: '1px solid #000', fontWeight: 700 }}>
                  {printingMutation.shippedBy || '___________________'}
                </div>
              </div>
              <div style={{ textAlign: 'center', width: '190px' }}>
                <div>Diterima Oleh,</div>
                <div>{printingMutation.toSchoolName}</div>
                <div style={{ marginTop: '54px', borderBottom: '1px solid #000', fontWeight: 700 }}>
                  {printingMutation.receivedBy || '___________________'}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* =====================================================================
          SCREEN UTAMA
      ====================================================================== */}
      <div className="kanvas-orders-screen-content no-print">
        <div className="kanvas-orders-header">
          <div>
            <h2>📦 Stok &amp; Mutasi Seragam Sekolah</h2>
            <p className="kanvas-orders-subtitle">
              Buku stok otomatis (Read-Only), mutasi antar sekolah se-jenjang, dan pengembalian stok akhir ke Koperasi.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span className="kanvas-school-badge">
              🏫 {mySchoolName} {user?.schoolLevel ? `(${user.schoolLevel})` : ''}
            </span>
            <select
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem', fontWeight: 700 }}
            >
              {yearOptions.map((yr) => (
                <option key={yr} value={yr}>
                  📅 TA {yr} {yr === activeAcademicYear ? '(Aktif)' : ''}
                </option>
              ))}
              <option value="ALL">🌐 Semua TA</option>
            </select>
            <button onClick={loadData} disabled={isLoading} className="btn-action-sm btn-verify">
              {isLoading ? '⏳ Memuat...' : '🔄 Segarkan'}
            </button>
          </div>
        </div>

        {/* Status Alert */}
        {statusMessage && (
          <div
            style={{
              padding: '12px 16px',
              borderRadius: '12px',
              marginBottom: '16px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: statusMessage.type === 'success' ? '#ecfdf5' : '#fef2f2',
              border: `1px solid ${statusMessage.type === 'success' ? '#a7f3d0' : '#fecaca'}`,
              color: statusMessage.type === 'success' ? '#065f46' : '#991b1b',
              fontSize: '0.84rem',
              fontWeight: 700,
            }}
          >
            <span>{statusMessage.text}</span>
            <button
              onClick={() => setStatusMessage(null)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 800 }}
            >
              ✕
            </button>
          </div>
        )}

        {/* Navigation Tabs */}
        <div style={{ display: 'flex', gap: '8px', borderBottom: '2px solid #e2e8f0', marginBottom: '18px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setActiveTab('ledger')}
            style={{
              padding: '10px 16px',
              border: 'none',
              borderBottom: activeTab === 'ledger' ? '3px solid #0F2C59' : '3px solid transparent',
              background: activeTab === 'ledger' ? '#f8fafc' : 'transparent',
              color: activeTab === 'ledger' ? '#0F2C59' : '#64748b',
              fontWeight: activeTab === 'ledger' ? 800 : 600,
              fontSize: '0.88rem',
              cursor: 'pointer',
              borderRadius: '8px 8px 0 0',
            }}
          >
            📊 Kartu Stok Sekolah (Read-Only)
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('mutations')}
            style={{
              padding: '10px 16px',
              border: 'none',
              borderBottom: activeTab === 'mutations' ? '3px solid #0284c7' : '3px solid transparent',
              background: activeTab === 'mutations' ? '#f0f9ff' : 'transparent',
              color: activeTab === 'mutations' ? '#0369a1' : '#64748b',
              fontWeight: activeTab === 'mutations' ? 800 : 600,
              fontSize: '0.88rem',
              cursor: 'pointer',
              borderRadius: '8px 8px 0 0',
            }}
          >
            🔄 Mutasi Antar Sekolah ({myMutations.length})
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('closing')}
            style={{
              padding: '10px 16px',
              border: 'none',
              borderBottom: activeTab === 'closing' ? '3px solid #059669' : '3px solid transparent',
              background: activeTab === 'closing' ? '#ecfdf5' : 'transparent',
              color: activeTab === 'closing' ? '#065f46' : '#64748b',
              fontWeight: activeTab === 'closing' ? 800 : 600,
              fontSize: '0.88rem',
              cursor: 'pointer',
              borderRadius: '8px 8px 0 0',
            }}
          >
            🏁 Pengembalian Stok Akhir ({myStock?.availableBalanceTotal || 0} pcs)
          </button>
        </div>

        {/* =================================================================
            TAB 1: KARTU STOK SEKOLAH (READ-ONLY)
        ================================================================== */}
        {activeTab === 'ledger' && (
          <div>
            <div style={{ padding: '12px 14px', borderRadius: '12px', background: '#eff6ff', border: '1px solid #bfdbfe', fontSize: '0.8rem', color: '#1e3a8a', marginBottom: '16px' }}>
              🔒 <strong>Buku Stok Otomatis (Anti-Manipulasi):</strong> Angka stok tidak dapat diedit manual. Stok awal dimulai dari <strong>0</strong>, bertambah otomatis saat barang fisik dari Koperasi/Mutasi dikonfirmasi diterima, dan berkurang otomatis hanya setelah serah terima <strong>ber-Invoice + TTD</strong> di Kanvas, Mutasi Keluar selesai, atau Retur diterima Koperasi.
            </div>

            {/* KPI Cards */}
            <div className="kanvas-stat-grid">
              <div className="kanvas-stat-card">
                <div>
                  <div className="kanvas-stat-label">Masuk Koperasi</div>
                  <div className="kanvas-stat-val">{myStock?.inKopkarTotal || 0}</div>
                </div>
                <span style={{ fontSize: '1.35rem' }}>📥</span>
              </div>
              <div className="kanvas-stat-card">
                <div>
                  <div className="kanvas-stat-label" style={{ color: '#0284c7' }}>Mutasi (+ / −)</div>
                  <div className="kanvas-stat-val" style={{ color: '#0284c7', fontSize: '1.15rem' }}>
                    +{myStock?.inMutationTotal || 0} / −{myStock?.outMutationTotal || 0}
                  </div>
                </div>
                <span style={{ fontSize: '1.35rem' }}>🔄</span>
              </div>
              <div className="kanvas-stat-card">
                <div>
                  <div className="kanvas-stat-label" style={{ color: '#059669' }}>Keluar Kanvas (Sah)</div>
                  <div className="kanvas-stat-val" style={{ color: '#059669' }}>{myStock?.outKanvasTotal || 0}</div>
                </div>
                <span style={{ fontSize: '1.35rem' }}>🎒</span>
              </div>
              <div className="kanvas-stat-card">
                <div>
                  <div className="kanvas-stat-label" style={{ color: '#64748b' }}>Retur Diterima Koperasi</div>
                  <div className="kanvas-stat-val" style={{ color: '#475569' }}>{myStock?.outReturnTotal || 0}</div>
                </div>
                <span style={{ fontSize: '1.35rem' }}>↩️</span>
              </div>
              <div className="kanvas-stat-card" style={{ borderColor: (myStock?.physicalBalanceTotal || 0) === 0 ? '#34d399' : '#f59e0b' }}>
                <div>
                  <div className="kanvas-stat-label" style={{ color: (myStock?.physicalBalanceTotal || 0) === 0 ? '#059669' : '#b45309' }}>
                    Sisa Stok Wajib Ada
                  </div>
                  <div className="kanvas-stat-val" style={{ color: (myStock?.physicalBalanceTotal || 0) === 0 ? '#059669' : '#b45309' }}>
                    {myStock?.physicalBalanceTotal || 0} pcs
                  </div>
                </div>
                <span style={{ fontSize: '1.35rem' }}>{(myStock?.physicalBalanceTotal || 0) === 0 ? '✅' : '📦'}</span>
              </div>
            </div>

            {/* Toolbar */}
            <div className="kanvas-toolbar">
              <div className="kanvas-search-box">
                <span className="kanvas-search-icon">🔍</span>
                <input
                  type="text"
                  className="kanvas-search-input"
                  placeholder="Cari nama seragam, ukuran, atau kode barang..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <button onClick={handleExportStockExcel} className="btn-action-sm btn-ready">
                📥 Export Kartu Stok (.xlsx)
              </button>
            </div>

            {/* Table */}
            <div className="kanvas-table-wrap">
              <table className="kanvas-table">
                <thead>
                  <tr>
                    <th>Seragam &amp; Ukuran</th>
                    <th style={{ textAlign: 'center' }}>Masuk Koperasi</th>
                    <th style={{ textAlign: 'center' }}>Mutasi (+)</th>
                    <th style={{ textAlign: 'center' }}>Keluar Kanvas</th>
                    <th style={{ textAlign: 'center' }}>Mutasi (−)</th>
                    <th style={{ textAlign: 'center' }}>Retur Koperasi</th>
                    <th style={{ textAlign: 'center' }}>Dikunci (Proses)</th>
                    <th style={{ textAlign: 'center' }}>Sisa Fisik Wajib Ada</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
                        ⏳ Menghitung buku stok sekolah...
                      </td>
                    </tr>
                  ) : filteredStockItems.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '44px', color: '#64748b' }}>
                        📭 Belum ada pergerakan barang masuk/keluar pada Tahun Ajaran ini (Stok Awal = 0).
                      </td>
                    </tr>
                  ) : (
                    filteredStockItems.map((it) => (
                      <tr key={it.key}>
                        <td>
                          <div style={{ fontWeight: 700, color: '#0F2C59' }}>{it.name}</div>
                          <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '2px' }}>
                            Ukuran:{' '}
                            <span style={{ background: '#fef3c7', color: '#92400e', padding: '1px 6px', borderRadius: '4px', fontWeight: 700 }}>
                              {it.size}
                            </span>
                            {it.code ? ` • ${it.code}` : ''}
                          </div>
                        </td>
                        <td style={{ textAlign: 'center', fontWeight: 700, color: '#0F2C59' }}>{it.inKopkar}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700, color: '#0284c7' }}>+{it.inMutation}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700, color: '#059669' }}>−{it.outKanvas}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700, color: '#d97706' }}>−{it.outMutation}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700, color: '#475569' }}>−{it.outReturn}</td>
                        <td style={{ textAlign: 'center', fontSize: '0.78rem', color: '#7c3aed', fontWeight: 700 }}>
                          {it.reservedOut + it.pendingReturnOut > 0 ? `${it.reservedOut + it.pendingReturnOut} pcs` : '-'}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <span
                            style={{
                              padding: '4px 10px',
                              borderRadius: '999px',
                              fontWeight: 800,
                              fontSize: '0.82rem',
                              background: it.physicalBalance < 0 ? '#fee2e2' : it.physicalBalance === 0 ? '#dcfce7' : '#fef3c7',
                              color: it.physicalBalance < 0 ? '#b91c1c' : it.physicalBalance === 0 ? '#166534' : '#92400e',
                            }}
                          >
                            {it.physicalBalance} pcs
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* =================================================================
            TAB 2: MUTASI ANTAR SEKOLAH SE-JENJANG
        ================================================================== */}
        {activeTab === 'mutations' && (
          <div>
            {!snapshot?.mutationsTableReady && (
              <div style={{ padding: '12px 14px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.82rem', marginBottom: '14px', fontWeight: 600 }}>
                ⚠️ Tabel <code>school_stock_mutations</code> belum dibuat di Supabase. Silakan jalankan file <strong>supabase_tahap1_handover_koordinator.sql</strong> di Supabase SQL Editor.
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
              <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                Alur resmi: <strong>Ajukan Mutasi</strong> → <strong>Persetujuan Koordinator Jenjang</strong> → <strong>Sekolah Asal Kirim (Stok Dikunci)</strong> → <strong>Sekolah Tujuan Terima (Stok Pindah Otomatis)</strong>.
              </div>
              <button
                type="button"
                onClick={() => {
                  setDraftItems([]);
                  setSelectedItemKey('');
                  setSelectedItemQty(1);
                  setShowMutationForm(true);
                }}
                className="btn-action-sm btn-complete"
              >
                + Ajukan Mutasi Antar Sekolah
              </button>
            </div>

            <div className="kanvas-table-wrap">
              <table className="kanvas-table">
                <thead>
                  <tr>
                    <th>No. Mutasi &amp; Tanggal</th>
                    <th>Sekolah Asal → Tujuan</th>
                    <th>Rincian Barang</th>
                    <th>Status &amp; Jejak</th>
                    <th style={{ textAlign: 'center' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {myMutations.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', padding: '44px', color: '#64748b' }}>
                        📭 Belum ada pengajuan mutasi antar sekolah pada Tahun Ajaran ini.
                      </td>
                    </tr>
                  ) : (
                    myMutations.map((mut) => {
                      const isOrigin = isSchoolMatch(mut.fromSchoolName, mySchoolName);
                      const isDest = isSchoolMatch(mut.toSchoolName, mySchoolName);
                      return (
                        <tr key={mut.id}>
                          <td>
                            <div style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0F2C59' }}>{mut.id}</div>
                            <div style={{ fontSize: '0.73rem', color: '#64748b' }}>
                              {new Date(mut.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                            </div>
                          </td>
                          <td>
                            <div style={{ fontWeight: 700, color: isOrigin ? '#b45309' : '#0f172a' }}>
                              Dari: {mut.fromSchoolName} {isOrigin && '(Sekolah Anda)'}
                            </div>
                            <div style={{ fontWeight: 700, color: isDest ? '#059669' : '#0f172a', marginTop: '2px' }}>
                              Ke: {mut.toSchoolName} {isDest && '(Sekolah Anda)'}
                            </div>
                            {mut.notes && <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '2px' }}>Catatan: {mut.notes}</div>}
                          </td>
                          <td>
                            <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '0.78rem' }}>
                              {mut.items.map((it, idx) => (
                                <li key={idx}>
                                  <strong>{it.name}</strong> ({it.size || 'STANDAR'}) × <strong>{it.quantity}</strong>
                                </li>
                              ))}
                            </ul>
                          </td>
                          <td>
                            <div>{renderMutationStatusBadge(mut.status)}</div>
                            {mut.approvedBy && (
                              <div style={{ fontSize: '0.71rem', color: '#475569', marginTop: '4px' }}>
                                Koordinator: {mut.approvedBy}
                              </div>
                            )}
                            {mut.rejectedReason && (
                              <div style={{ fontSize: '0.71rem', color: '#b91c1c', marginTop: '4px' }}>
                                Alasan tolak: {mut.rejectedReason}
                              </div>
                            )}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <div style={{ display: 'inline-flex', flexDirection: 'column', gap: '6px' }}>
                              {isOrigin && mut.status === 'approved' && (
                                <button
                                  type="button"
                                  disabled={actionMutationId === mut.id}
                                  onClick={() => handleUpdateMutationStatus(mut, 'shipped')}
                                  className="btn-action-sm btn-verify"
                                >
                                  🚚 Kirim Barang Mutasi
                                </button>
                              )}

                              {isDest && mut.status === 'shipped' && (
                                <button
                                  type="button"
                                  disabled={actionMutationId === mut.id}
                                  onClick={() => handleUpdateMutationStatus(mut, 'received')}
                                  className="btn-action-sm btn-ready"
                                >
                                  ✅ Konfirmasi Terima Barang
                                </button>
                              )}

                              {(mut.status === 'approved' || mut.status === 'shipped' || mut.status === 'received') && (
                                <button
                                  type="button"
                                  onClick={() => handlePrintMutationSlip(mut)}
                                  className="btn-action-sm"
                                  style={{ background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1' }}
                                >
                                  🖨️ Cetak Surat Mutasi
                                </button>
                              )}

                              {mut.status === 'pending' && (
                                <button
                                  type="button"
                                  disabled={actionMutationId === mut.id}
                                  onClick={() => handleUpdateMutationStatus(mut, 'cancelled')}
                                  className="btn-action-sm btn-delete-admin"
                                >
                                  Batalkan
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* =================================================================
            TAB 3: PENGEMBALIAN STOK AKHIR KE KOPERASI (TUTUP PERIODE -> 0)
        ================================================================== */}
        {activeTab === 'closing' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {closingEligibleItems.length === 0 ? (
              <div style={{ padding: '28px', borderRadius: '16px', background: '#ecfdf5', border: '1.5px solid #34d399', textAlign: 'center' }}>
                <div style={{ fontSize: '2.4rem', marginBottom: '6px' }}>✅</div>
                <h3 style={{ margin: '0 0 6px 0', color: '#065f46' }}>
                  {(myStock?.pendingReturnOutTotal || 0) > 0
                    ? 'Seluruh Sisa Stok Sedang Dalam Proses Pengembalian ke Koperasi'
                    : 'CLEAR! Sisa Stok Akhir Sekolah = 0 pcs'}
                </h3>
                <p style={{ margin: 0, fontSize: '0.85rem', color: '#047857' }}>
                  {(myStock?.pendingReturnOutTotal || 0) > 0
                    ? `Masih ada ${myStock?.pendingReturnOutTotal} pcs yang menunggu konfirmasi penerimaan fisik di gudang Koperasi.`
                    : 'Tidak ada sisa seragam yang tersimpan di sekolah untuk Tahun Ajaran ini.'}
                </p>
              </div>
            ) : (
              <div style={{ background: '#ffffff', border: '1.5px solid #fde68a', borderRadius: '16px', padding: '20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
                  <div>
                    <h3 style={{ margin: '0 0 4px 0', color: '#92400e', fontSize: '1.05rem' }}>
                      🏁 Daftar Sisa Stok Akhir Wajib Dikembalikan ke Koperasi
                    </h3>
                    <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b' }}>
                      Cocokkan jumlah fisik di ruang TU dengan daftar sistem di bawah ini sebelum klik ajukan pengembalian.
                    </p>
                  </div>
                  <div style={{ padding: '6px 14px', borderRadius: '999px', background: '#fef3c7', color: '#92400e', fontWeight: 800, fontSize: '0.86rem' }}>
                    Total Sisa: {closingEligibleItems.reduce((s, i) => s + i.availableBalance, 0)} pcs ({closingEligibleItems.length} item)
                  </div>
                </div>

                <div className="kanvas-table-wrap" style={{ marginBottom: '16px' }}>
                  <table className="kanvas-table">
                    <thead>
                      <tr>
                        <th>No</th>
                        <th>Nama Seragam</th>
                        <th style={{ textAlign: 'center' }}>Ukuran</th>
                        <th style={{ textAlign: 'center' }}>Sisa Wajib Dikembalikan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {closingEligibleItems.map((it, idx) => (
                        <tr key={it.key}>
                          <td>{idx + 1}</td>
                          <td style={{ fontWeight: 700, color: '#0F2C59' }}>{it.name}</td>
                          <td style={{ textAlign: 'center', fontWeight: 700 }}>{it.size}</td>
                          <td style={{ textAlign: 'center', fontWeight: 800, color: '#b45309' }}>{it.availableBalance} pcs</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Catatan Pengembalian Stok Akhir:
                  </label>
                  <input
                    type="text"
                    value={closingNotes}
                    onChange={(e) => setClosingNotes(e.target.value)}
                    style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem', boxSizing: 'border-box' }}
                  />
                </div>

                <button
                  type="button"
                  onClick={handleSubmitClosingReturn}
                  disabled={isSubmittingClosing}
                  className="btn-action-sm btn-ready"
                  style={{ padding: '10px 18px', fontSize: '0.88rem' }}
                >
                  {isSubmittingClosing
                    ? '⏳ Mengirim Pengajuan...'
                    : '🏁 Ajukan Pengembalian Seluruh Sisa Stok Akhir ke Koperasi (Target 0)'}
                </button>
              </div>
            )}

            {/* Riwayat Pengajuan Pengembalian Stok Akhir */}
            {myClosingReturns.length > 0 && (
              <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '18px' }}>
                <h4 style={{ margin: '0 0 10px 0', color: '#0F2C59' }}>📋 Riwayat Pengembalian Stok Akhir Sekolah Anda</h4>
                <table className="kanvas-table">
                  <thead>
                    <tr>
                      <th>No. Retur</th>
                      <th>Tanggal</th>
                      <th>Total Pcs</th>
                      <th>Status Koperasi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {myClosingReturns.map((ret) => (
                      <tr key={ret.id}>
                        <td style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0F2C59' }}>{ret.id}</td>
                        <td>{new Date(ret.createdAt).toLocaleDateString('id-ID')}</td>
                        <td style={{ fontWeight: 700 }}>{ret.items.reduce((s, i) => s + i.quantity, 0)} pcs</td>
                        <td>
                          <span className={`status-pill ${ret.status === 'koperasi_diterima' ? 'status-completed' : 'status-submitted'}`}>
                            {ret.status === 'koperasi_diterima'
                              ? '✅ Diterima Koperasi (Restocked)'
                              : ret.status === 'sekolah_dikirim'
                                ? '🚚 Sedang Dikirim ke Koperasi'
                                : ret.status === 'koperasi_confirmed'
                                  ? '✔️ Disetujui (Siap Kirim Fisik)'
                                  : ret.status === 'rejected'
                                    ? '❌ Ditolak'
                                    : '⏳ Menunggu Konfirmasi Koperasi'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* =====================================================================
          MODAL PENGAJUAN MUTASI ANTAR SEKOLAH
      ====================================================================== */}
      {showMutationForm && (
        <div className="kanvas-modal-overlay no-print" onClick={() => !isSubmittingMutation && setShowMutationForm(false)}>
          <div className="kanvas-modal-box" style={{ maxWidth: '680px' }} onClick={(e) => e.stopPropagation()}>
            <div className="kanvas-modal-header">
              <div>
                <span style={{ fontSize: '0.73rem', fontWeight: 700, color: '#0284c7', textTransform: 'uppercase' }}>
                  Mutasi Seragam Se-Jenjang ({myLevelGroup || 'BPK PENABUR'})
                </span>
                <h3 className="kanvas-modal-title">Ajukan Mutasi Antar Sekolah</h3>
              </div>
              <button className="kanvas-modal-close" onClick={() => setShowMutationForm(false)}>
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmitMutation} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setMutationDirection('request_in');
                    setDraftItems([]);
                    setSelectedItemKey('');
                  }}
                  style={{
                    flex: 1,
                    padding: '9px',
                    borderRadius: '8px',
                    border: mutationDirection === 'request_in' ? '2px solid #0284c7' : '1px solid #cbd5e1',
                    background: mutationDirection === 'request_in' ? '#e0f2fe' : '#fff',
                    color: mutationDirection === 'request_in' ? '#0369a1' : '#475569',
                    fontWeight: 700,
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                  }}
                >
                  📥 Minta Seragam dari Sekolah Lain
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMutationDirection('send_out');
                    setDraftItems([]);
                    setSelectedItemKey('');
                  }}
                  style={{
                    flex: 1,
                    padding: '9px',
                    borderRadius: '8px',
                    border: mutationDirection === 'send_out' ? '2px solid #059669' : '1px solid #cbd5e1',
                    background: mutationDirection === 'send_out' ? '#ecfdf5' : '#fff',
                    color: mutationDirection === 'send_out' ? '#065f46' : '#475569',
                    fontWeight: 700,
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                  }}
                >
                  📤 Kirim Sisa Stok ke Sekolah Lain
                </button>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  {mutationDirection === 'request_in' ? 'Pilih Sekolah Asal (Pengirim): *' : 'Pilih Sekolah Tujuan (Penerima): *'}
                </label>
                <select
                  value={partnerSchool}
                  onChange={(e) => {
                    setPartnerSchool(e.target.value);
                    setDraftItems([]);
                    setSelectedItemKey('');
                  }}
                  required
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem' }}
                >
                  <option value="">-- Pilih Sekolah Satu Jenjang ({sameLevelPartnerSchools.length} unit) --</option>
                  {sameLevelPartnerSchools.map((s) => (
                    <option key={s.id} value={s.schoolName}>
                      🏫 {s.schoolName} ({s.schoolLevel})
                    </option>
                  ))}
                </select>
              </div>

              {/* Tambah Item */}
              <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0F2C59', marginBottom: '8px' }}>
                  Pilih Seragam &amp; Jumlah yang Dimutasikan:
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <select
                    value={selectedItemKey}
                    onChange={(e) => setSelectedItemKey(e.target.value)}
                    style={{ flex: '1 1 260px', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
                  >
                    <option value="">-- Pilih Seragam &amp; Ukuran --</option>
                    {selectableMutationItems.map((it) => (
                      <option key={it.key} value={it.key}>
                        {it.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={selectedItemQty}
                    onChange={(e) => setSelectedItemQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    style={{ width: '80px', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem', textAlign: 'center' }}
                  />
                  <button
                    type="button"
                    onClick={handleAddDraftItem}
                    disabled={!selectedItemKey}
                    className="btn-action-sm btn-verify"
                  >
                    + Tambah
                  </button>
                </div>

                {draftItems.length > 0 && (
                  <div style={{ marginTop: '10px', borderTop: '1px solid #e2e8f0', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {draftItems.map((it, idx) => (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', background: '#fff', padding: '6px 10px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                        <span>
                          <strong>{it.name}</strong> (Ukuran: {it.size}) — <strong>{it.quantity} pcs</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setDraftItems((prev) => prev.filter((_, i) => i !== idx))}
                          style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontWeight: 700 }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Catatan / Alasan Mutasi (Opsional):
                </label>
                <input
                  type="text"
                  placeholder="Contoh: Kekurangan 5 pcs Kemeja M untuk siswa baru"
                  value={mutationNotes}
                  onChange={(e) => setMutationNotes(e.target.value)}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem', boxSizing: 'border-box' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowMutationForm(false)}
                  className="btn-action-sm"
                  style={{ background: '#e2e8f0', color: '#475569' }}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingMutation || draftItems.length === 0 || !partnerSchool}
                  className="btn-action-sm btn-complete"
                >
                  {isSubmittingMutation ? '⏳ Mengirim...' : '📤 Kirim Pengajuan ke Koordinator Jenjang'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
