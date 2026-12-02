import { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { useSettings, type KanvasAppMode } from '../../context/SettingsContext';
import { isSchoolMatch, cleanSchoolName } from '../../utils/schoolMatcher';

interface ParentOrderItemRow {
  id: string;
  parent_order_id: string;
  product_name: string;
  size?: string;
  quantity: number;
  price_student?: number;
  subtotal?: number;
}

interface ParentOrderRow {
  id: string;
  created_at: string;
  school_name: string;
  school_level?: string;
  student_name: string;
  student_class?: string;
  parent_name?: string;
  parent_phone?: string;
  parent_email?: string;
  total_amount: number;
  payment_status?: string;
  status: string;
  academic_year?: string;
  items?: ParentOrderItemRow[];
}

export default function KanvasTestingControlTab() {
  const {
    kanvasAppMode,
    updateKanvasAppMode,
    phase1Open,
    phase2Open,
    tambahanOpen,
    activeAcademicYear,
    academicYears,
  } = useSettings();

  const [orders, setOrders] = useState<ParentOrderRow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSavingMode, setIsSavingMode] = useState<boolean>(false);
  const [isResetting, setIsResetting] = useState<boolean>(false);
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null);

  // Filter reset
  const [resetYearScope, setResetYearScope] = useState<string>('ALL');
  const [resetTarget, setResetTarget] = useState<string>('ALL');

  // Filter tabel monitoring
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [schoolFilter, setSchoolFilter] = useState<string>('all');

  const fetchOrders = useCallback(async () => {
    setIsLoading(true);
    try {
      const { data: ordersData, error: ordersErr } = await supabase
        .from('parent_orders')
        .select('*')
        .order('created_at', { ascending: false });

      if (ordersErr) {
        console.error('Gagal mengambil parent_orders:', ordersErr);
        setIsLoading(false);
        return;
      }

      if (!ordersData || ordersData.length === 0) {
        setOrders([]);
        setIsLoading(false);
        return;
      }

      const orderIds = ordersData.map((o) => o.id);
      const { data: itemsData } = await supabase
        .from('parent_order_items')
        .select('*')
        .in('parent_order_id', orderIds);

      const itemsMap = new Map<string, ParentOrderItemRow[]>();
      if (itemsData) {
        itemsData.forEach((it) => {
          const list = itemsMap.get(it.parent_order_id) || [];
          list.push(it);
          itemsMap.set(it.parent_order_id, list);
        });
      }

      const combined: ParentOrderRow[] = ordersData.map((o) => ({
        ...o,
        items: itemsMap.get(o.id) || [],
      }));

      setOrders(combined);
    } catch (err) {
      console.error('Exception fetching parent_orders:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();

    const channel = supabase
      .channel('realtime_admin_kanvas_orders')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'parent_orders' },
        () => {
          fetchOrders();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchOrders]);

  // Daftar unik sekolah dari pesanan masuk (dibersihkan agar tidak duplikat format kurung)
  const schoolOptions = useMemo(() => {
    const map = new Map<string, string>();
    orders.forEach((o) => {
      const cleaned = cleanSchoolName(o.school_name);
      if (cleaned) {
        const key = cleaned.toLowerCase();
        if (!map.has(key)) map.set(key, cleaned);
      }
    });
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [orders]);

  // Opsi tahun ajaran untuk reset
  const yearOptions = useMemo(() => {
    const set = new Set<string>([...academicYears, activeAcademicYear]);
    orders.forEach((o) => {
      if (o.academic_year) set.add(o.academic_year);
    });
    return Array.from(set).sort().reverse();
  }, [academicYears, activeAcademicYear, orders]);

  // Ringkasan status
  const stats = useMemo(() => {
    const c = { total: orders.length, submitted: 0, processing: 0, ready: 0, completed: 0 };
    orders.forEach((o) => {
      if (o.status === 'submitted') c.submitted++;
      else if (o.status === 'processing') c.processing++;
      else if (o.status === 'ready_for_pickup') c.ready++;
      else if (o.status === 'completed') c.completed++;
    });
    return c;
  }, [orders]);

  // Filter tabel monitoring
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (schoolFilter !== 'all' && !isSchoolMatch(o.school_name, schoolFilter)) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        return (
          (o.id || '').toLowerCase().includes(q) ||
          (o.student_name || '').toLowerCase().includes(q) ||
          (o.student_class || '').toLowerCase().includes(q) ||
          (o.school_name || '').toLowerCase().includes(q) ||
          (o.parent_name || '').toLowerCase().includes(q) ||
          (o.parent_email || '').toLowerCase().includes(q) ||
          (o.parent_phone || '').includes(q)
        );
      }
      return true;
    });
  }, [orders, schoolFilter, searchQuery]);

  // Ganti Mode Operasional
  const handleSelectMode = async (targetMode: KanvasAppMode) => {
    if (targetMode === kanvasAppMode || isSavingMode) return;

    let confirmMsg = '';
    if (targetMode === 'testing') {
      confirmMsg =
        'Aktifkan MODE UJI COBA / SIMULASI?\n\n' +
        'Banner "⚠️ MODE UJI COBA / SIMULASI" akan tampil di Kanvas. Alur pemesanan Kanvas & Aksara berjalan penuh untuk pengujian.';
    } else if (targetMode === 'live') {
      confirmMsg =
        'Aktifkan MODE RESMI (LIVE)?\n\n' +
        'Banner uji coba akan dihilangkan dari Kanvas. Pastikan Anda sudah membersihkan pesanan uji coba sebelumnya jika siap Go-Live.';
    } else {
      confirmMsg =
        'Aktifkan TUTUP PEMESANAN SEMENTARA (KHUSUS AKSARA)?\n\n' +
        'Fase pemesanan sekolah ke koperasi di Aksara (Tahap 1, Tahap 2, dan Tambahan) akan otomatis DITUTUP sementara.\n' +
        'Pemesanan di Kanvas TETAP TERBUKA normal.';
    }

    if (!window.confirm(confirmMsg)) return;

    setIsSavingMode(true);
    try {
      await updateKanvasAppMode(targetMode);
    } catch (err: any) {
      alert('Gagal mengubah mode operasional: ' + (err?.message || 'Terjadi kesalahan'));
    } finally {
      setIsSavingMode(false);
    }
  };

  // Helper chunk delete
  const deleteParentOrderIdsInChunks = async (ids: string[]) => {
    if (ids.length === 0) return;
    const chunkSize = 50;
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const { error: itemErr } = await supabase
        .from('parent_order_items')
        .delete()
        .in('parent_order_id', chunk);
      if (itemErr) {
        console.warn('Catatan hapus parent_order_items:', itemErr.message);
      }
      const { error: ordErr } = await supabase
        .from('parent_orders')
        .delete()
        .in('id', chunk);
      if (ordErr) {
        throw new Error(ordErr.message);
      }
    }
  };

  // Hitung target order yang akan di-reset
  const targetResetOrders = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    return orders.filter((o) => {
      if (resetYearScope !== 'ALL' && (o.academic_year || '') !== resetYearScope) {
        return false;
      }
      if (resetTarget === 'ALL') return true;
      if (resetTarget === 'TODAY') {
        const created = o.created_at ? new Date(o.created_at) : null;
        return created ? created >= todayStart : false;
      }
      return isSchoolMatch(o.school_name, resetTarget);
    });
  }, [orders, resetYearScope, resetTarget]);

  // Reset massal khusus pesanan Kanvas (terpisah total dari transaksi Aksara)
  const handleResetKanvasOrders = async () => {
    if (targetResetOrders.length === 0) {
      alert('Tidak ada pesanan Kanvas yang cocok dengan filter yang dipilih.');
      return;
    }

    const scopeLabel =
      resetTarget === 'ALL'
        ? 'SEMUA SEKOLAH (Persiapan Go-Live)'
        : resetTarget === 'TODAY'
          ? 'PESANAN KANVAS HARI INI SAJA'
          : `SEKOLAH "${resetTarget}"`;
    const yearLabel = resetYearScope === 'ALL' ? 'Semua Tahun Ajaran' : `TA ${resetYearScope}`;

    const confirm1 = window.confirm(
      `[RESET KHUSUS PESANAN KANVAS]\n\n` +
      `Anda akan menghapus PERMANEN ${targetResetOrders.length} pesanan Kanvas:\n` +
      `• Target: ${scopeLabel}\n` +
      `• Tahun Ajaran: ${yearLabel}\n\n` +
      `Data ini akan terhapus di Kanvas (termasuk riwayat HP penguji) maupun di Aksara (Role Sekolah).\n` +
      `Akun siswa/Gmail, katalog & stok gudang, serta transaksi sekolah ke koperasi di Aksara TETAP 100% AMAN.\n\n` +
      `Lanjutkan?`
    );
    if (!confirm1) return;

    const confirmText = window.prompt(
      `Ketik "RESET-KANVAS" (huruf besar) untuk mengonfirmasi penghapusan ${targetResetOrders.length} pesanan Kanvas:`
    );
    if (confirmText !== 'RESET-KANVAS') {
      alert('Konfirmasi dibatalkan. Data pesanan Kanvas tidak diubah.');
      return;
    }

    setIsResetting(true);
    try {
      const idsToDelete = targetResetOrders.map((o) => o.id);
      await deleteParentOrderIdsInChunks(idsToDelete);
      await fetchOrders();
      alert(
        `BERHASIL! ${idsToDelete.length} pesanan Kanvas telah dibersihkan.\n\n` +
        `• Layar Pesanan Kanvas & Rekap di Role Sekolah otomatis bersih.\n` +
        `• Riwayat Pesanan Saya di Kanvas otomatis ikut bersih.\n` +
        `• Akun siswa, stok barang, dan transaksi internal Aksara tetap 100% aman.`
      );
    } catch (err: any) {
      alert('Gagal mereset pesanan Kanvas: ' + (err?.message || 'Terjadi kesalahan'));
    } finally {
      setIsResetting(false);
    }
  };

  // Hapus satuan pesanan Kanvas (Selective Delete untuk tes ulang akun Gmail asli)
  const handleDeleteSingleOrder = async (ord: ParentOrderRow) => {
    const ok = window.confirm(
      `Hapus pesanan Kanvas #${ord.id} milik "${ord.student_name}" (${ord.school_name})?\n\n` +
      `Pesanan ini akan hilang dari Aksara (Role Sekolah) dan otomatis bersih dari tab Pesanan Saya di Kanvas sehingga penguji dapat mengulang tes checkout dengan Gmail yang sama.`
    );
    if (!ok) return;

    setDeletingOrderId(ord.id);
    try {
      await deleteParentOrderIdsInChunks([ord.id]);
      setOrders((prev) => prev.filter((o) => o.id !== ord.id));
    } catch (err: any) {
      alert('Gagal menghapus pesanan: ' + (err?.message || 'Terjadi kesalahan'));
    } finally {
      setDeletingOrderId(null);
    }
  };

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'completed':
        return <span style={{ padding: '3px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700, background: '#f1f5f9', color: '#475569' }}>✅ Selesai</span>;
      case 'ready_for_pickup':
        return <span style={{ padding: '3px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700, background: '#dcfce7', color: '#166534' }}>🎒 Siap Diambil</span>;
      case 'processing':
        return <span style={{ padding: '3px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700, background: '#e0f2fe', color: '#075985' }}>⚙️ Disiapkan</span>;
      case 'cancelled':
        return <span style={{ padding: '3px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700, background: '#ffe4e6', color: '#9f1239' }}>❌ Dibatalkan</span>;
      default:
        return <span style={{ padding: '3px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700, background: '#fef3c7', color: '#92400e' }}>⏳ Verifikasi</span>;
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* ====================================================================
          SECTION 1: SAKELAR 3 MODE OPERASIONAL
      ===================================================================== */}
      <div
        style={{
          background: '#ffffff',
          border: '1.5px solid #d5deef',
          borderRadius: '16px',
          padding: '20px 22px',
          boxShadow: '0 2px 8px rgba(15, 44, 89, 0.05)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
          <div>
            <h3 style={{ margin: '0 0 4px 0', fontSize: '1.08rem', fontWeight: 800, color: '#0F2C59' }}>
              🎛️ Mode Operasional Uji Coba & Peluncuran
            </h3>
            <p style={{ margin: 0, fontSize: '0.84rem', color: '#64748b' }}>
              Atur status sistem untuk pengujian sebelum Go-Live. Perubahan langsung tersinkronisasi ke Kanvas & Aksara.
            </p>
          </div>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, padding: '6px 12px', borderRadius: '999px', background: kanvasAppMode === 'testing' ? '#fef3c7' : kanvasAppMode === 'aksara_closed' ? '#ffe4e6' : '#dcfce7', color: kanvasAppMode === 'testing' ? '#92400e' : kanvasAppMode === 'aksara_closed' ? '#9f1239' : '#166534' }}>
            Aktif:{' '}
            {kanvasAppMode === 'testing'
              ? '⚠️ MODE UJI COBA / SIMULASI'
              : kanvasAppMode === 'aksara_closed'
                ? '🔴 TUTUP PEMESANAN SEMENTARA (AKSARA)'
                : '🟢 MODE RESMI (LIVE)'}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
          {/* Mode 1: Uji Coba */}
          <div
            onClick={() => handleSelectMode('testing')}
            style={{
              cursor: isSavingMode ? 'wait' : 'pointer',
              padding: '16px',
              borderRadius: '12px',
              border: kanvasAppMode === 'testing' ? '2px solid #d97706' : '1.5px solid #e2e8f0',
              background: kanvasAppMode === 'testing' ? '#fffbeb' : '#f8fafc',
              transition: 'all 0.15s',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontWeight: 800, fontSize: '0.92rem', color: '#92400e' }}>🟡 Mode Uji Coba / Simulasi</span>
              {kanvasAppMode === 'testing' && (
                <span style={{ fontSize: '0.7rem', fontWeight: 800, background: '#f59e0b', color: '#fff', padding: '2px 8px', borderRadius: '999px' }}>AKTIF</span>
              )}
            </div>
            <p style={{ margin: 0, fontSize: '0.8rem', color: '#475569', lineHeight: 1.45 }}>
              Menampilkan banner <strong>"⚠️ MODE UJI COBA / SIMULASI"</strong> di Kanvas. Semua fitur Kanvas & Aksara berjalan penuh untuk tes alur kerja & rekap.
            </p>
          </div>

          {/* Mode 2: Live */}
          <div
            onClick={() => handleSelectMode('live')}
            style={{
              cursor: isSavingMode ? 'wait' : 'pointer',
              padding: '16px',
              borderRadius: '12px',
              border: kanvasAppMode === 'live' ? '2px solid #059669' : '1.5px solid #e2e8f0',
              background: kanvasAppMode === 'live' ? '#ecfdf5' : '#f8fafc',
              transition: 'all 0.15s',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontWeight: 800, fontSize: '0.92rem', color: '#065f46' }}>🟢 Mode Resmi (Live)</span>
              {kanvasAppMode === 'live' && (
                <span style={{ fontSize: '0.7rem', fontWeight: 800, background: '#059669', color: '#fff', padding: '2px 8px', borderRadius: '999px' }}>AKTIF</span>
              )}
            </div>
            <p style={{ margin: 0, fontSize: '0.8rem', color: '#475569', lineHeight: 1.45 }}>
              Banner uji coba disembunyikan. Sistem berjalan dalam mode peluncuran resmi bagi orang tua siswa dan seluruh sekolah.
            </p>
          </div>

          {/* Mode 3: Tutup Pemesanan Sementara (Khusus Aksara) */}
          <div
            onClick={() => handleSelectMode('aksara_closed')}
            style={{
              cursor: isSavingMode ? 'wait' : 'pointer',
              padding: '16px',
              borderRadius: '12px',
              border: kanvasAppMode === 'aksara_closed' ? '2px solid #dc2626' : '1.5px solid #e2e8f0',
              background: kanvasAppMode === 'aksara_closed' ? '#fff1f2' : '#f8fafc',
              transition: 'all 0.15s',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontWeight: 800, fontSize: '0.92rem', color: '#9f1239' }}>🔴 Tutup Pemesanan Sementara (Aksara)</span>
              {kanvasAppMode === 'aksara_closed' && (
                <span style={{ fontSize: '0.7rem', fontWeight: 800, background: '#dc2626', color: '#fff', padding: '2px 8px', borderRadius: '999px' }}>AKTIF</span>
              )}
            </div>
            <p style={{ margin: 0, fontSize: '0.8rem', color: '#475569', lineHeight: 1.45 }}>
              Menutup sementara pemesanan sekolah ke koperasi di <strong>Aksara</strong> (Tahap 1, Tahap 2, Tambahan). <strong>Kanvas tetap terbuka</strong>.
            </p>
          </div>
        </div>

        {/* Status Fase Pemesanan Aksara Saat Ini */}
        <div style={{ marginTop: '12px', padding: '10px 14px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'center', fontSize: '0.8rem', color: '#475569' }}>
          <span style={{ fontWeight: 700, color: '#0F2C59' }}>Status Fase Pemesanan Aksara:</span>
          <span>Tahap 1: <strong style={{ color: phase1Open ? '#059669' : '#dc2626' }}>{phase1Open ? 'DIBUKA' : 'DITUTUP'}</strong></span>
          <span>Tahap 2: <strong style={{ color: phase2Open ? '#059669' : '#dc2626' }}>{phase2Open ? 'DIBUKA' : 'DITUTUP'}</strong></span>
          <span>Tambahan: <strong style={{ color: tambahanOpen ? '#059669' : '#dc2626' }}>{tambahanOpen ? 'DIBUKA' : 'DITUTUP'}</strong></span>
          <span style={{ marginLeft: 'auto', fontSize: '0.76rem', color: '#64748b' }}>
            (Untuk membuka kembali tiap fase Aksara secara spesifik, atur di menu Dashboard Admin)
          </span>
        </div>
      </div>

      {/* ====================================================================
          SECTION 2: RESET KHUSUS PESANAN KANVAS (TERPISAH DARI AKSARA)
      ===================================================================== */}
      <div
        style={{
          background: '#fff5f5',
          border: '1.5px solid #fecaca',
          borderRadius: '16px',
          padding: '20px 22px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '14px' }}>
          <div>
            <h3 style={{ margin: '0 0 4px 0', fontSize: '1.08rem', fontWeight: 800, color: '#991b1b' }}>
              🧹 Pembersihan & Reset Pesanan Uji Coba Kanvas (Persiapan Go-Live)
            </h3>
            <p style={{ margin: 0, fontSize: '0.83rem', color: '#7f1d1d', lineHeight: 1.45 }}>
              Menghapus pesanan dari Kanvas hingga Role Sekolah secara bersamaan. <strong>Akun siswa/Gmail, stok & master seragam, serta transaksi internal Aksara tetap 100% aman.</strong>
            </p>
          </div>
        </div>

        {/* Statistik Ringkas Pesanan Kanvas */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px', marginBottom: '16px' }}>
          <div style={{ background: '#fff', border: '1px solid #fecdd3', borderRadius: '10px', padding: '10px 14px' }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Total Pesanan</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#0F2C59' }}>{stats.total}</div>
          </div>
          <div style={{ background: '#fff', border: '1px solid #fde68a', borderRadius: '10px', padding: '10px 14px' }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#b45309', textTransform: 'uppercase' }}>Perlu Verifikasi</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#d97706' }}>{stats.submitted}</div>
          </div>
          <div style={{ background: '#fff', border: '1px solid #bae6fd', borderRadius: '10px', padding: '10px 14px' }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#0369a1', textTransform: 'uppercase' }}>Disiapkan</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#0284c7' }}>{stats.processing}</div>
          </div>
          <div style={{ background: '#fff', border: '1px solid #bbf7d0', borderRadius: '10px', padding: '10px 14px' }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#15803d', textTransform: 'uppercase' }}>Siap Diambil</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#059669' }}>{stats.ready}</div>
          </div>
          <div style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '10px 14px' }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Selesai</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#334155' }}>{stats.completed}</div>
          </div>
        </div>

        {/* Kontrol Filter & Tombol Reset */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end', background: '#ffffff', padding: '14px', borderRadius: '12px', border: '1px solid #fecdd3' }}>
          <div style={{ flex: '0 1 200px' }}>
            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#475569', marginBottom: '5px' }}>
              Filter Tahun Ajaran:
            </label>
            <select
              value={resetYearScope}
              onChange={(e) => setResetYearScope(e.target.value)}
              disabled={isResetting}
              style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.84rem', fontWeight: 600 }}
            >
              <option value="ALL">🌐 Semua Tahun Ajaran</option>
              {yearOptions.map((yr) => (
                <option key={yr} value={yr}>
                  📅 TA {yr} {yr === activeAcademicYear ? '(Aktif)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div style={{ flex: '1 1 280px' }}>
            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#475569', marginBottom: '5px' }}>
              Target Pesanan Kanvas yang Dihapus:
            </label>
            <select
              value={resetTarget}
              onChange={(e) => setResetTarget(e.target.value)}
              disabled={isResetting}
              style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.84rem', fontWeight: 600 }}
            >
              <option value="ALL">💥 SEMUA SEKOLAH — Bersihkan Total Persiapan Go-Live</option>
              <option value="TODAY">📅 HANYA PESANAN KANVAS HARI INI</option>
              {schoolOptions.length > 0 && (
                <optgroup label="Hapus Per Unit Sekolah">
                  {schoolOptions.map((sch) => (
                    <option key={sch} value={sch}>
                      🏫 {sch}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <div>
            <button
              type="button"
              onClick={handleResetKanvasOrders}
              disabled={isResetting || targetResetOrders.length === 0}
              style={{
                padding: '10px 18px',
                backgroundColor: isResetting || targetResetOrders.length === 0 ? '#94a3b8' : '#dc2626',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: isResetting || targetResetOrders.length === 0 ? 'not-allowed' : 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {isResetting ? '⏳ Menghapus...' : `🧹 Reset ${targetResetOrders.length} Pesanan Kanvas`}
            </button>
          </div>
        </div>

        <div style={{ marginTop: '10px', fontSize: '0.78rem', color: '#7f1d1d' }}>
          ℹ️ <strong>Catatan Bukti Transfer Google Drive:</strong> Foto bukti bayar uji coba yang terlanjur diunggah ke Google Drive sekolah dapat dihapus manual di folder Drive sekolah sebelum hari peluncuran.
        </div>
      </div>

      {/* ====================================================================
          SECTION 3: MONITORING GLOBAL & HAPUS SATUAN (SELECTIVE DELETE)
      ===================================================================== */}
      <div
        style={{
          background: '#ffffff',
          border: '1.5px solid #d5deef',
          borderRadius: '16px',
          padding: '20px 22px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
          <div>
            <h3 style={{ margin: '0 0 4px 0', fontSize: '1.05rem', fontWeight: 800, color: '#0F2C59' }}>
              📋 Monitoring & Hapus Satuan Pesanan Kanvas
            </h3>
            <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b' }}>
              Gunakan tombol hapus satuan jika penguji ingin mengulang tes checkout dari awal memakai akun Gmail asli yang sama.
            </p>
          </div>
          <button
            type="button"
            onClick={fetchOrders}
            disabled={isLoading}
            style={{
              padding: '7px 14px',
              background: '#0F2C59',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              fontWeight: 700,
              fontSize: '0.8rem',
              cursor: 'pointer',
            }}
          >
            {isLoading ? '⏳ Memuat...' : '🔄 Segarkan'}
          </button>
        </div>

        {/* Filter Bar */}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
          <input
            type="text"
            className="search-input"
            placeholder="Cari No. Order, Nama Siswa, Sekolah, Email, atau WA..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ flex: '1 1 260px' }}
          />
          <select
            className="filter-select"
            value={schoolFilter}
            onChange={(e) => setSchoolFilter(e.target.value)}
          >
            <option value="all">Semua Sekolah ({schoolOptions.length})</option>
            {schoolOptions.map((sch) => (
              <option key={sch} value={sch}>{sch}</option>
            ))}
          </select>
        </div>

        {/* Tabel */}
        <div className="user-table-container" style={{ overflowX: 'auto' }}>
          {isLoading ? (
            <div style={{ padding: '32px', textAlign: 'center', color: '#64748b' }}>
              ⏳ Memuat daftar pesanan Kanvas...
            </div>
          ) : filteredOrders.length === 0 ? (
            <div style={{ padding: '36px', textAlign: 'center', color: '#64748b' }}>
              <div style={{ fontSize: '2rem', marginBottom: '6px' }}>✨</div>
              <div style={{ fontWeight: 700, color: '#334155' }}>Tidak Ada Pesanan Kanvas</div>
              <div style={{ fontSize: '0.82rem', marginTop: '4px' }}>
                Database pesanan Kanvas bersih atau tidak ada yang cocok dengan pencarian Anda.
              </div>
            </div>
          ) : (
            <table className="user-table" style={{ width: '100%', fontSize: '0.83rem' }}>
              <thead>
                <tr>
                  <th>No. Order & Waktu</th>
                  <th>Siswa & Unit Sekolah</th>
                  <th>Akun Gmail / Wali</th>
                  <th>Seragam</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'center' }}>Aksi Admin</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map((ord) => (
                  <tr key={ord.id}>
                    <td>
                      <div style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0F2C59' }}>{ord.id}</div>
                      <div style={{ fontSize: '0.73rem', color: '#64748b' }}>
                        {ord.created_at
                          ? new Date(ord.created_at).toLocaleDateString('id-ID', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '-'}
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 700, color: '#0f172a' }}>{ord.student_name}</div>
                      <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                        {ord.student_class || '-'} • <strong style={{ color: '#0369a1' }}>{ord.school_name}</strong>
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{ord.parent_name || '-'}</div>
                      <div style={{ fontSize: '0.74rem', color: '#475569' }}>{ord.parent_email || '-'}</div>
                    </td>
                    <td>
                      {ord.items && ord.items.length > 0 ? (
                        <div style={{ fontSize: '0.76rem', color: '#334155' }}>
                          {ord.items.slice(0, 2).map((it, idx) => (
                            <div key={idx}>• {it.product_name} ({it.size || '-'}) x{it.quantity}</div>
                          ))}
                          {ord.items.length > 2 && (
                            <div style={{ color: '#64748b', fontStyle: 'italic' }}>
                              +{ord.items.length - 2} item lainnya
                            </div>
                          )}
                        </div>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td style={{ fontWeight: 800, color: '#0F2C59', whiteSpace: 'nowrap' }}>
                      Rp{(ord.total_amount || 0).toLocaleString('id-ID')}
                    </td>
                    <td>{renderStatusBadge(ord.status)}</td>
                    <td style={{ textAlign: 'center' }}>
                      <button
                        type="button"
                        onClick={() => handleDeleteSingleOrder(ord)}
                        disabled={deletingOrderId === ord.id || isResetting}
                        style={{
                          padding: '5px 10px',
                          background: '#fee2e2',
                          color: '#b91c1c',
                          border: '1px solid #fecaca',
                          borderRadius: '6px',
                          fontWeight: 700,
                          fontSize: '0.76rem',
                          cursor: 'pointer',
                        }}
                      >
                        {deletingOrderId === ord.id ? '⏳...' : '🗑️ Hapus'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
