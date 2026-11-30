import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { isSchoolMatch, cleanSchoolName } from '../../utils/schoolMatcher';
import * as XLSX from 'xlsx';
import './schoolKanvasOrders.css';

export interface ParentOrderItem {
  id: string;
  parent_order_id: string;
  product_name: string;
  category?: string;
  size?: string;
  quantity: number;
  price_student: number;
  subtotal: number;
}

export interface ParentOrder {
  id: string;
  created_at: string;
  school_name: string;
  school_level?: string;
  student_name: string;
  student_class?: string;
  student_nisn?: string;
  parent_name: string;
  parent_phone: string;
  parent_email?: string;
  total_amount: number;
  payment_method?: string;
  payment_status?: string;
  payment_receipt_url?: string;
  delivery_method?: string;
  shipping_address?: string;
  status: 'submitted' | 'processing' | 'ready_for_pickup' | 'completed' | 'cancelled' | string;
  academic_year?: string;
  verified_at?: string;
  verified_by?: string;
  ready_at?: string;
  ready_by?: string;
  completed_at?: string;
  completed_by?: string;
  pickup_notes?: string;
  school_notes?: string;
  items?: ParentOrderItem[];
}

export default function SchoolKanvasOrders() {
  const { user } = useAuth();
  const [orders, setOrders] = useState<ParentOrder[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedOrder, setSelectedOrder] = useState<ParentOrder | null>(null);
  const [isUpdating, setIsUpdating] = useState<boolean>(false);

  // Modal Rekap Matriks & Lembar Checklist
  const [showMatrixModal, setShowMatrixModal] = useState<boolean>(false);
  const [showChecklistModal, setShowChecklistModal] = useState<boolean>(false);
  const [checklistClassFilter, setChecklistClassFilter] = useState<string>('all');
  const [matrixSearchQuery, setMatrixSearchQuery] = useState<string>('');

  const userSchoolName = user?.schoolName || '';

  // Fetch orders from Supabase parent_orders
  const fetchOrders = useCallback(async () => {
    setIsLoading(true);
    try {
      const { data: ordersData, error: ordersErr } = await supabase
        .from('parent_orders')
        .select('*')
        .order('created_at', { ascending: false });

      if (ordersErr) {
        console.error('Error fetching parent_orders:', ordersErr);
        setIsLoading(false);
        return;
      }

      if (!ordersData || ordersData.length === 0) {
        setOrders([]);
        setIsLoading(false);
        return;
      }

      // Fetch items for all orders
      const orderIds = ordersData.map((o) => o.id);
      const { data: itemsData } = await supabase
        .from('parent_order_items')
        .select('*')
        .in('parent_order_id', orderIds);

      const itemsMap = new Map<string, ParentOrderItem[]>();
      if (itemsData) {
        itemsData.forEach((it) => {
          const list = itemsMap.get(it.parent_order_id) || [];
          list.push(it);
          itemsMap.set(it.parent_order_id, list);
        });
      }

      const fullOrders: ParentOrder[] = ordersData.map((o) => ({
        ...o,
        items: itemsMap.get(o.id) || [],
      }));

      setOrders(fullOrders);
    } catch (err) {
      console.error('Exception fetching parent_orders:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();

    // Listen to realtime changes in parent_orders (sinkronisasi live saat ada order masuk dari Kanvas)
    const channel = supabase
      .channel('realtime_parent_orders_school')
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

  // Filter orders by current user's school and search query
  const schoolOrders = useMemo(() => {
    return orders.filter((o) => {
      if (!userSchoolName) return true;
      return isSchoolMatch(o.school_name, userSchoolName);
    });
  }, [orders, userSchoolName]);

  const filteredOrders = useMemo(() => {
    return schoolOrders.filter((o) => {
      // 1. Status filter
      if (statusFilter !== 'all' && o.status !== statusFilter) {
        return false;
      }

      // 2. Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchId = (o.id || '').toLowerCase().includes(q);
        const matchStudent = (o.student_name || '').toLowerCase().includes(q);
        const matchClass = (o.student_class || '').toLowerCase().includes(q);
        const matchNisn = (o.student_nisn || '').toLowerCase().includes(q);
        const matchParent = (o.parent_name || '').toLowerCase().includes(q);
        const matchPhone = (o.parent_phone || '').includes(q);
        return matchId || matchStudent || matchClass || matchNisn || matchParent || matchPhone;
      }

      return true;
    });
  }, [schoolOrders, statusFilter, searchQuery]);

  // Counts by status
  const statusCounts = useMemo(() => {
    const c = { all: schoolOrders.length, submitted: 0, processing: 0, ready_for_pickup: 0, completed: 0, cancelled: 0 };
    schoolOrders.forEach((o) => {
      if (o.status in c) {
        (c as any)[o.status]++;
      }
    });
    return c;
  }, [schoolOrders]);

  // Unique class list for checklist filter & grouping
  const classList = useMemo(() => {
    const set = new Set<string>();
    schoolOrders.forEach((o) => {
      if (o.student_class && o.student_class.trim()) {
        set.add(o.student_class.trim());
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  }, [schoolOrders]);

  // Matriks Kebutuhan Seragam (Agregasi kuantiti per barang & per ukuran)
  const matrixData = useMemo(() => {
    // Agregasi dari pesanan yang aktif (submitted, processing, ready_for_pickup) atau seluruh pesanan sekolah
    const activeOrders = schoolOrders.filter((o) => o.status !== 'cancelled');

    const productMap = new Map<string, {
      productName: string;
      category?: string;
      sizes: Record<string, number>;
      totalQty: number;
    }>();

    activeOrders.forEach((ord) => {
      ord.items?.forEach((it) => {
        const prodName = it.product_name || 'Seragam Tanpa Nama';
        const sizeKey = it.size && it.size.trim() ? it.size.trim().toUpperCase() : 'ALL';
        const qty = it.quantity || 1;

        if (!productMap.has(prodName)) {
          productMap.set(prodName, {
            productName: prodName,
            category: it.category,
            sizes: {},
            totalQty: 0,
          });
        }

        const entry = productMap.get(prodName)!;
        entry.sizes[sizeKey] = (entry.sizes[sizeKey] || 0) + qty;
        entry.totalQty += qty;
      });
    });

    let result = Array.from(productMap.values()).sort((a, b) => a.productName.localeCompare(b.productName));

    if (matrixSearchQuery.trim()) {
      const q = matrixSearchQuery.toLowerCase();
      result = result.filter((r) => r.productName.toLowerCase().includes(q));
    }

    return result;
  }, [schoolOrders, matrixSearchQuery]);

  const totalMatrixPieces = useMemo(() => {
    return matrixData.reduce((acc, curr) => acc + curr.totalQty, 0);
  }, [matrixData]);

  // Action: Update Order Status
  const handleUpdateStatus = async (
    order: ParentOrder,
    newStatus: 'processing' | 'ready_for_pickup' | 'completed' | 'cancelled',
    actionDesc: string
  ) => {
    if (!window.confirm(`Konfirmasi: Apakah Anda yakin ingin memproses pesanan #${order.id} ke status "${actionDesc}"?`)) {
      return;
    }

    setIsUpdating(true);
    try {
      const now = new Date().toISOString();
      const staffName = user?.name || user?.username || 'Petugas Sekolah';

      const updates: any = {
        status: newStatus,
      };

      if (newStatus === 'processing') {
        updates.verified_at = now;
        updates.verified_by = staffName;
        updates.payment_status = 'paid';
      } else if (newStatus === 'ready_for_pickup') {
        updates.ready_at = now;
        updates.ready_by = staffName;
      } else if (newStatus === 'completed') {
        updates.completed_at = now;
        updates.completed_by = staffName;
      }

      const { error } = await supabase
        .from('parent_orders')
        .update(updates)
        .eq('id', order.id);

      if (error) {
        if (error.message.includes('parent_orders_status_check')) {
          alert(
            `Gagal memperbarui status: Aturan database Supabase belum diizinkan untuk status "${newStatus}".\n\n` +
            `Solusi: Buka Supabase SQL Editor dan jalankan skrip migrasi "supabase_fix_parent_orders_rls.sql" untuk memperbarui constraint status.`
          );
        } else {
          alert(`Gagal memperbarui status: ${error.message}`);
        }
        return;
      }

      // Update local state
      setOrders((prev) =>
        prev.map((o) => (o.id === order.id ? { ...o, ...updates } : o))
      );

      if (selectedOrder && selectedOrder.id === order.id) {
        setSelectedOrder((prev) => (prev ? { ...prev, ...updates } : null));
      }

      alert(`Pesanan #${order.id} berhasil diperbarui menjadi "${actionDesc}"!`);
    } catch (err) {
      console.error('Error updating parent order:', err);
      alert('Terjadi kesalahan sistem saat memperbarui status.');
    } finally {
      setIsUpdating(false);
    }
  };

  // Action: Export Data Pesanan ke Excel (.xlsx)
  const handleExportOrdersExcel = () => {
    if (filteredOrders.length === 0) {
      alert('Tidak ada data pesanan untuk diekspor pada filter ini.');
      return;
    }

    try {
      const rows = filteredOrders.map((ord, idx) => {
        const itemSummary = ord.items && ord.items.length > 0
          ? ord.items.map((it) => `${it.product_name} (${it.size || '-'}) x${it.quantity}`).join('; ')
          : '-';

        let statusText = 'Menunggu Verifikasi';
        if (ord.status === 'processing') statusText = 'Sedang Disiapkan';
        else if (ord.status === 'ready_for_pickup') statusText = 'Siap Diambil di Sekolah';
        else if (ord.status === 'completed') statusText = 'Selesai Diserahkan';
        else if (ord.status === 'cancelled') statusText = 'Dibatalkan';

        return {
          'No': idx + 1,
          'No. Order': ord.id,
          'Tanggal Order': ord.created_at ? new Date(ord.created_at).toLocaleDateString('id-ID') : '-',
          'Nama Siswa': ord.student_name,
          'NISN': ord.student_nisn || '-',
          'Kelas': ord.student_class || '-',
          'Sekolah': ord.school_name,
          'Tahun Ajaran': ord.academic_year || '-',
          'Wali Murid': ord.parent_name || '-',
          'No. WhatsApp': ord.parent_phone || '-',
          'Email': ord.parent_email || '-',
          'Rincian Seragam & Ukuran': itemSummary,
          'Total Tagihan (Rp)': ord.total_amount || 0,
          'Metode Ambil': ord.delivery_method === 'rumah' ? 'Kirim ke Rumah' : 'Ambil di Sekolah',
          'Status Pembayaran': ord.payment_status === 'paid' ? 'LUNAS' : (ord.payment_status || 'Menunggu'),
          'Status Pesanan': statusText,
          'Diverifikasi Oleh': ord.verified_by || '-',
          'Tgl Verifikasi': ord.verified_at ? new Date(ord.verified_at).toLocaleString('id-ID') : '-',
          'Siap Diambil Oleh': ord.ready_by || '-',
          'Tgl Siap': ord.ready_at ? new Date(ord.ready_at).toLocaleString('id-ID') : '-',
          'Diserahkan Oleh': ord.completed_by || '-',
          'Tgl Selesai': ord.completed_at ? new Date(ord.completed_at).toLocaleString('id-ID') : '-',
        };
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      // Auto column widths
      ws['!cols'] = [
        { wch: 5 },  // No
        { wch: 18 }, // No. Order
        { wch: 14 }, // Tgl Order
        { wch: 24 }, // Siswa
        { wch: 14 }, // NISN
        { wch: 10 }, // Kelas
        { wch: 24 }, // Sekolah
        { wch: 12 }, // TA
        { wch: 22 }, // Wali
        { wch: 16 }, // WA
        { wch: 24 }, // Email
        { wch: 45 }, // Rincian
        { wch: 18 }, // Total
        { wch: 16 }, // Ambil
        { wch: 16 }, // Bayar
        { wch: 22 }, // Status
        { wch: 18 }, // Verif By
        { wch: 20 }, // Verif At
        { wch: 18 }, // Ready By
        { wch: 20 }, // Ready At
        { wch: 18 }, // Done By
        { wch: 20 }, // Done At
      ];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Pesanan Kanvas');

      const safeSchoolName = cleanSchoolName(userSchoolName).replace(/[^a-zA-Z0-9_-]/g, '_') || 'Sekolah';
      const dateStr = new Date().toISOString().split('T')[0];
      XLSX.writeFile(wb, `Rekap_Pesanan_Kanvas_${safeSchoolName}_${dateStr}.xlsx`);
    } catch (err) {
      console.error('Error exporting orders Excel:', err);
      alert('Gagal mengekspor data ke Excel.');
    }
  };

  // Action: Export Matriks Kebutuhan Seragam ke Excel
  const handleExportMatrixExcel = () => {
    if (matrixData.length === 0) {
      alert('Tidak ada data matriks kebutuhan seragam untuk diekspor.');
      return;
    }

    try {
      const rows = matrixData.map((item, idx) => {
        const sizeSummary = Object.entries(item.sizes)
          .map(([size, qty]) => `${size}: ${qty}`)
          .join(', ');

        return {
          'No': idx + 1,
          'Nama Produk Seragam': item.productName,
          'Rincian Ukuran & Jumlah': sizeSummary,
          'Total Pcs': item.totalQty,
        };
      });

      // Tambahkan baris total di akhir
      rows.push({
        'No': rows.length + 1,
        'Nama Produk Seragam': 'TOTAL KESELURUHAN SERAGAM',
        'Rincian Ukuran & Jumlah': '-',
        'Total Pcs': totalMatrixPieces,
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = [
        { wch: 6 },
        { wch: 35 },
        { wch: 45 },
        { wch: 15 },
      ];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Matriks Kebutuhan');

      const safeSchoolName = cleanSchoolName(userSchoolName).replace(/[^a-zA-Z0-9_-]/g, '_') || 'Sekolah';
      const dateStr = new Date().toISOString().split('T')[0];
      XLSX.writeFile(wb, `Matriks_Kebutuhan_Seragam_${safeSchoolName}_${dateStr}.xlsx`);
    } catch (err) {
      console.error('Error exporting matrix Excel:', err);
      alert('Gagal mengekspor matriks seragam.');
    }
  };

  const getCleanPhone = (phone?: string) => {
    if (!phone) return '';
    let p = phone.replace(/[^0-9]/g, '');
    if (p.startsWith('0')) p = '62' + p.slice(1);
    return p;
  };

  // Filtered orders for checklist printing
  const checklistOrders = useMemo(() => {
    return schoolOrders.filter((ord) => {
      if (ord.status === 'cancelled') return false;
      if (checklistClassFilter !== 'all') {
        const ordClass = (ord.student_class || '').trim();
        return ordClass.toLowerCase() === checklistClassFilter.toLowerCase();
      }
      return true;
    });
  }, [schoolOrders, checklistClassFilter]);

  // Group checklist orders by class
  const checklistGroupedByClass = useMemo(() => {
    const map = new Map<string, ParentOrder[]>();
    checklistOrders.forEach((o) => {
      const cls = (o.student_class || 'Tanpa Kelas').trim();
      const list = map.get(cls) || [];
      list.push(o);
      map.set(cls, list);
    });

    // Sort classes
    const keys = Array.from(map.keys()).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );

    return keys.map((key) => ({
      className: key,
      orders: map.get(key)!,
    }));
  }, [checklistOrders]);

  return (
    <div className="kanvas-orders-page">
      {/* =========================================================================
          AREA KHUSUS CETAK PRINT (Hanya Muncul Saat Window Print Aktif)
      ========================================================================== */}
      <div className="kanvas-print-section">
        {/* Cetak Lembar Checklist Serah Terima per Kelas */}
        {showChecklistModal && (
          <div className="print-checklist-wrapper">
            <div className="print-header">
              <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: '10px', marginBottom: '14px' }}>
                <h2 style={{ margin: '0 0 4px 0', fontSize: '1.25rem', fontWeight: 800, textTransform: 'uppercase' }}>
                  BPK PENABUR - KOPERASI SISWA
                </h2>
                <h3 style={{ margin: '0 0 6px 0', fontSize: '1.1rem', fontWeight: 700 }}>
                  LEMBAR CHECKLIST SERAH TERIMA SERAGAM SISWA
                </h3>
                <div style={{ fontSize: '0.85rem' }}>
                  <strong>Unit Sekolah:</strong> {cleanSchoolName(userSchoolName) || 'Semua Unit'} &nbsp;|&nbsp;
                  <strong>Tahun Ajaran:</strong> {schoolOrders[0]?.academic_year || '2026/2027'} &nbsp;|&nbsp;
                  <strong>Tanggal Cetak:</strong> {new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}
                </div>
              </div>
            </div>

            {checklistGroupedByClass.length === 0 ? (
              <p style={{ textAlign: 'center', padding: '20px' }}>Tidak ada data pesanan untuk checklist ini.</p>
            ) : (
              checklistGroupedByClass.map((group, grpIdx) => (
                <div key={grpIdx} className="print-class-block" style={{ marginBottom: '24px', pageBreakInside: 'avoid' }}>
                  <div style={{ background: '#f1f5f9', padding: '6px 10px', fontWeight: 800, fontSize: '0.9rem', border: '1px solid #cbd5e1', borderBottom: 'none' }}>
                    🏫 KELAS: {group.className} ({group.orders.length} Siswa)
                  </div>
                  <table className="print-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                    <thead>
                      <tr style={{ background: '#e2e8f0', textAlign: 'left' }}>
                        <th style={{ border: '1px solid #000', padding: '6px', width: '30px', textAlign: 'center' }}>No</th>
                        <th style={{ border: '1px solid #000', padding: '6px', width: '90px' }}>No. Order</th>
                        <th style={{ border: '1px solid #000', padding: '6px', width: '140px' }}>Nama Siswa & NISN</th>
                        <th style={{ border: '1px solid #000', padding: '6px' }}>Rincian Seragam & Ukuran</th>
                        <th style={{ border: '1px solid #000', padding: '6px', width: '80px', textAlign: 'center' }}>Status</th>
                        <th style={{ border: '1px solid #000', padding: '6px', width: '110px', textAlign: 'center' }}>Tanda Tangan Penerima</th>
                        <th style={{ border: '1px solid #000', padding: '6px', width: '70px', textAlign: 'center' }}>Tgl Ambil</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.orders.map((ord, oIdx) => (
                        <tr key={ord.id}>
                          <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'center' }}>{oIdx + 1}</td>
                          <td style={{ border: '1px solid #000', padding: '6px', fontFamily: 'monospace', fontWeight: 700 }}>{ord.id}</td>
                          <td style={{ border: '1px solid #000', padding: '6px' }}>
                            <div style={{ fontWeight: 700 }}>{ord.student_name}</div>
                            {ord.student_nisn && <div style={{ fontSize: '0.72rem', color: '#555' }}>NISN: {ord.student_nisn}</div>}
                          </td>
                          <td style={{ border: '1px solid #000', padding: '6px' }}>
                            {ord.items && ord.items.length > 0 ? (
                              <ul style={{ margin: 0, paddingLeft: '16px' }}>
                                {ord.items.map((it, itIdx) => (
                                  <li key={itIdx}>
                                    <strong>{it.product_name}</strong> - Ukuran: <u>{it.size || '-'}</u> (x{it.quantity})
                                  </li>
                                ))}
                              </ul>
                            ) : '-'}
                          </td>
                          <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'center', fontSize: '0.75rem' }}>
                            {ord.payment_status === 'paid' ? 'LUNAS' : 'Transfer'}
                          </td>
                          <td style={{ border: '1px solid #000', padding: '6px', height: '40px', verticalAlign: 'bottom', textAlign: 'center', fontSize: '0.7rem', color: '#888' }}>
                            ( .................... )
                          </td>
                          <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'center', fontSize: '0.72rem' }}>
                            {ord.completed_at ? new Date(ord.completed_at).toLocaleDateString('id-ID') : '..... / .....'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))
            )}

            <div style={{ marginTop: '30px', display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', pageBreakInside: 'avoid' }}>
              <div style={{ textAlign: 'center', width: '220px' }}>
                <div>Mengetahui,</div>
                <div>Kepala Sekolah / Koordinator</div>
                <div style={{ marginTop: '60px', borderBottom: '1px solid #000', fontWeight: 700 }}>&nbsp;</div>
                <div style={{ fontSize: '0.75rem', marginTop: '4px' }}>NIP: </div>
              </div>

              <div style={{ textAlign: 'center', width: '220px' }}>
                <div>Penanggung Jawab Seragam,</div>
                <div>Petugas Tata Usaha / Koperasi</div>
                <div style={{ marginTop: '60px', borderBottom: '1px solid #000', fontWeight: 700 }}>
                  {user?.name || user?.username || 'Petugas Sekolah'}
                </div>
                <div style={{ fontSize: '0.75rem', marginTop: '4px' }}>Unit: {cleanSchoolName(userSchoolName)}</div>
              </div>
            </div>
          </div>
        )}

        {/* Cetak Bukti Satuan (Single Order) */}
        {selectedOrder && !showChecklistModal && !showMatrixModal && (
          <div className="print-single-order-wrapper">
            <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: '10px', marginBottom: '14px' }}>
              <h2 style={{ margin: '0 0 4px 0', fontSize: '1.2rem', fontWeight: 800 }}>BPK PENABUR - KOPERASI SISWA</h2>
              <h3 style={{ margin: '0 0 4px 0', fontSize: '1.05rem', fontWeight: 700 }}>BUKTI SERAH TERIMA SERAGAM</h3>
              <div style={{ fontSize: '0.85rem' }}>No. Order: <strong>#{selectedOrder.id}</strong></div>
            </div>

            <table style={{ width: '100%', marginBottom: '14px', fontSize: '0.85rem' }}>
              <tbody>
                <tr>
                  <td style={{ width: '120px', fontWeight: 700 }}>Nama Siswa:</td>
                  <td>{selectedOrder.student_name}</td>
                  <td style={{ width: '120px', fontWeight: 700 }}>Unit Sekolah:</td>
                  <td>{selectedOrder.school_name}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 700 }}>Kelas:</td>
                  <td>{selectedOrder.student_class || '-'} {selectedOrder.student_nisn ? `(NISN: ${selectedOrder.student_nisn})` : ''}</td>
                  <td style={{ fontWeight: 700 }}>Tahun Ajaran:</td>
                  <td>{selectedOrder.academic_year || '2026/2027'}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 700 }}>Wali Murid:</td>
                  <td>{selectedOrder.parent_name} ({selectedOrder.parent_phone})</td>
                  <td style={{ fontWeight: 700 }}>Status Pembayaran:</td>
                  <td>{selectedOrder.payment_status === 'paid' ? 'LUNAS' : selectedOrder.payment_status}</td>
                </tr>
              </tbody>
            </table>

            <table className="print-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', marginBottom: '16px' }}>
              <thead>
                <tr style={{ background: '#f1f5f9' }}>
                  <th style={{ border: '1px solid #000', padding: '6px', textAlign: 'center', width: '35px' }}>No</th>
                  <th style={{ border: '1px solid #000', padding: '6px', textAlign: 'left' }}>Nama Seragam</th>
                  <th style={{ border: '1px solid #000', padding: '6px', textAlign: 'center', width: '70px' }}>Ukuran</th>
                  <th style={{ border: '1px solid #000', padding: '6px', textAlign: 'center', width: '50px' }}>Qty</th>
                  <th style={{ border: '1px solid #000', padding: '6px', textAlign: 'right', width: '90px' }}>Harga</th>
                  <th style={{ border: '1px solid #000', padding: '6px', textAlign: 'right', width: '100px' }}>Subtotal</th>
                </tr>
              </thead>
              <tbody>
                {selectedOrder.items?.map((it, idx) => (
                  <tr key={idx}>
                    <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'center' }}>{idx + 1}</td>
                    <td style={{ border: '1px solid #000', padding: '6px' }}>{it.product_name}</td>
                    <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'center', fontWeight: 700 }}>{it.size || '-'}</td>
                    <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'center' }}>{it.quantity}</td>
                    <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'right' }}>Rp{(it.price_student || 0).toLocaleString('id-ID')}</td>
                    <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'right', fontWeight: 700 }}>Rp{(it.subtotal || (it.price_student * it.quantity)).toLocaleString('id-ID')}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={5} style={{ border: '1px solid #000', padding: '6px', textAlign: 'right', fontWeight: 700 }}>Total Pembayaran:</td>
                  <td style={{ border: '1px solid #000', padding: '6px', textAlign: 'right', fontWeight: 800 }}>
                    Rp{(selectedOrder.total_amount || 0).toLocaleString('id-ID')}
                  </td>
                </tr>
              </tbody>
            </table>

            <div style={{ marginTop: '24px', display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
              <div style={{ textAlign: 'center', width: '200px' }}>
                <div>Diserahkan Oleh:</div>
                <div style={{ marginTop: '50px', borderBottom: '1px solid #000', fontWeight: 700 }}>
                  {selectedOrder.completed_by || user?.name || user?.username || 'Petugas Sekolah'}
                </div>
                <div style={{ fontSize: '0.75rem', marginTop: '2px' }}>Staf Tata Usaha / Sekolah</div>
              </div>

              <div style={{ textAlign: 'center', width: '200px' }}>
                <div>Diterima Oleh:</div>
                <div style={{ marginTop: '50px', borderBottom: '1px solid #000', fontWeight: 700 }}>
                  ( {selectedOrder.student_name} / Wali )
                </div>
                <div style={{ fontSize: '0.75rem', marginTop: '2px' }}>Siswa / Orang Tua Murid</div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* =========================================================================
          AREA SCREEN UTAMA (Tampilan Layar Staf Sekolah di Aksara)
      ========================================================================== */}
      <div className="kanvas-orders-screen-content no-print">
        {/* Header */}
        <div className="kanvas-orders-header">
          <div>
            <h2>Pesanan Siswa (Kanvas PENABUR)</h2>
            <p className="kanvas-orders-subtitle">
              Pusat kelola pesanan seragam masuk dari wali murid, verifikasi bayar, dan serah terima seragam di sekolah.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span className="kanvas-school-badge">
              🏫 {cleanSchoolName(userSchoolName) || 'Unit Sekolah'}
            </span>

            {/* Tombol Aksi Cepat: Matriks Kebutuhan */}
            <button
              onClick={() => setShowMatrixModal(true)}
              className="btn-action-sm"
              style={{ background: '#4338ca', color: '#ffffff' }}
              title="Lihat total kebutuhan seragam per ukuran untuk persiapan stok"
            >
              📊 Matriks Ukuran Seragam
            </button>

            {/* Tombol Aksi Cepat: Cetak Checklist Serah Terima per Kelas */}
            <button
              onClick={() => setShowChecklistModal(true)}
              className="btn-action-sm"
              style={{ background: '#0284c7', color: '#ffffff' }}
              title="Buka dan cetak lembar checklist pengambilan seragam per kelas"
            >
              🖨️ Cetak Checklist Kelas
            </button>

            {/* Tombol Aksi Cepat: Export Excel */}
            <button
              onClick={handleExportOrdersExcel}
              className="btn-action-sm"
              style={{ background: '#059669', color: '#ffffff' }}
              title="Unduh seluruh data pesanan ini ke format Excel"
            >
              📥 Export Excel (.xlsx)
            </button>

            {/* Tombol Segarkan */}
            <button
              onClick={() => fetchOrders()}
              disabled={isLoading}
              className="btn-action-sm btn-verify"
              title="Segarkan data pesanan dari Supabase"
            >
              {isLoading ? '⏳ Memuat...' : '🔄 Segarkan'}
            </button>
          </div>
        </div>

        {/* Stat Cards / Tab Filter */}
        <div className="kanvas-stat-grid">
          <div
            className={`kanvas-stat-card ${statusFilter === 'all' ? 'active' : ''}`}
            onClick={() => setStatusFilter('all')}
          >
            <div>
              <div className="kanvas-stat-label">Semua Pesanan</div>
              <div className="kanvas-stat-val">{statusCounts.all}</div>
            </div>
            <span style={{ fontSize: '1.4rem' }}>📦</span>
          </div>

          <div
            className={`kanvas-stat-card ${statusFilter === 'submitted' ? 'active' : ''}`}
            onClick={() => setStatusFilter('submitted')}
          >
            <div>
              <div className="kanvas-stat-label" style={{ color: '#d97706' }}>Menunggu Verifikasi</div>
              <div className="kanvas-stat-val" style={{ color: '#d97706' }}>{statusCounts.submitted}</div>
            </div>
            <span style={{ fontSize: '1.4rem' }}>⏳</span>
          </div>

          <div
            className={`kanvas-stat-card ${statusFilter === 'processing' ? 'active' : ''}`}
            onClick={() => setStatusFilter('processing')}
          >
            <div>
              <div className="kanvas-stat-label" style={{ color: '#0284c7' }}>Sedang Disiapkan</div>
              <div className="kanvas-stat-val" style={{ color: '#0284c7' }}>{statusCounts.processing}</div>
            </div>
            <span style={{ fontSize: '1.4rem' }}>⚙️</span>
          </div>

          <div
            className={`kanvas-stat-card ${statusFilter === 'ready_for_pickup' ? 'active' : ''}`}
            onClick={() => setStatusFilter('ready_for_pickup')}
          >
            <div>
              <div className="kanvas-stat-label" style={{ color: '#059669' }}>Siap Diambil</div>
              <div className="kanvas-stat-val" style={{ color: '#059669' }}>{statusCounts.ready_for_pickup}</div>
            </div>
            <span style={{ fontSize: '1.4rem' }}>🎒</span>
          </div>

          <div
            className={`kanvas-stat-card ${statusFilter === 'completed' ? 'active' : ''}`}
            onClick={() => setStatusFilter('completed')}
          >
            <div>
              <div className="kanvas-stat-label" style={{ color: '#475569' }}>Selesai Diserahkan</div>
              <div className="kanvas-stat-val" style={{ color: '#475569' }}>{statusCounts.completed}</div>
            </div>
            <span style={{ fontSize: '1.4rem' }}>✅</span>
          </div>
        </div>

        {/* Toolbar & Search */}
        <div className="kanvas-toolbar">
          <div className="kanvas-search-box">
            <span className="kanvas-search-icon">🔍</span>
            <input
              type="text"
              className="kanvas-search-input"
              placeholder="Cari No. Order, Nama Siswa, NISN, Kelas, atau No. WhatsApp..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={{ fontSize: '0.82rem', color: '#64748b' }}>
              Menampilkan <strong>{filteredOrders.length}</strong> dari <strong>{schoolOrders.length}</strong> pesanan di {cleanSchoolName(userSchoolName)}
            </span>
          </div>
        </div>

        {/* Orders Table */}
        <div className="kanvas-table-wrap">
          <table className="kanvas-table">
            <thead>
              <tr>
                <th>No. Order & Tanggal</th>
                <th>Data Siswa & Sekolah</th>
                <th>Wali Murid / Kontak</th>
                <th>Rincian Seragam</th>
                <th>Total & Pengambilan</th>
                <th>Status Pesanan</th>
                <th style={{ textAlign: 'center' }}>Aksi / Serah Terima</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
                    ⏳ Memuat data pesanan Kanvas...
                  </td>
                </tr>
              ) : filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '50px 20px' }}>
                    <div style={{ fontSize: '2.5rem', marginBottom: '8px' }}>📭</div>
                    <h4 style={{ margin: '0 0 4px 0', color: '#334155', fontWeight: 700 }}>
                      Tidak Ada Pesanan Ditemukan
                    </h4>
                    <p style={{ margin: 0, fontSize: '0.82rem', color: '#94a3b8' }}>
                      {searchQuery
                        ? 'Coba ganti kata kunci pencarian Anda.'
                        : 'Belum ada pesanan seragam masuk dari wali murid untuk filter ini.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredOrders.map((ord) => {
                  const itemsCount = ord.items?.length || 0;
                  const isHouseDelivery = ord.delivery_method === 'rumah';

                  return (
                    <tr key={ord.id}>
                      {/* No. Order & Tanggal */}
                      <td>
                        <div style={{ fontWeight: 800, color: '#0F2C59', fontFamily: 'monospace', fontSize: '0.9rem' }}>
                          {ord.id}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '2px' }}>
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

                      {/* Siswa & Sekolah */}
                      <td>
                        <div style={{ fontWeight: 700, color: '#0f172a' }}>{ord.student_name}</div>
                        <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '2px' }}>
                          {ord.student_class ? `Kelas: ${ord.student_class}` : 'Kelas -'}
                          {ord.student_nisn && ` | NISN: ${ord.student_nisn}`}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: '#0369a1', fontWeight: 600 }}>
                          {ord.school_name}
                        </div>
                      </td>

                      {/* Wali Murid */}
                      <td>
                        <div style={{ fontWeight: 600, color: '#1e293b' }}>{ord.parent_name || '-'}</div>
                        {ord.parent_phone && (
                          <div style={{ marginTop: '2px' }}>
                            <a
                              href={`https://wa.me/${getCleanPhone(ord.parent_phone)}?text=Halo%20Bapak%2FIbu%20${encodeURIComponent(ord.parent_name || '')}%2C%20mengenai%20pesanan%20seragam%20PENABUR%20no%20${encodeURIComponent(ord.id)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                fontSize: '0.75rem',
                                color: '#059669',
                                textDecoration: 'none',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontWeight: 700,
                              }}
                            >
                              💬 {ord.parent_phone}
                            </a>
                          </div>
                        )}
                      </td>

                      {/* Rincian Seragam */}
                      <td>
                        <button
                          onClick={() => setSelectedOrder(ord)}
                          style={{
                            background: '#f8fafc',
                            border: '1px solid #cbd5e1',
                            padding: '4px 10px',
                            borderRadius: '8px',
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            color: '#0F2C59',
                          }}
                        >
                          📋 {itemsCount} Jenis Seragam
                        </button>
                      </td>

                      {/* Total & Pengambilan */}
                      <td>
                        <div style={{ fontWeight: 800, color: '#0F2C59', fontSize: '0.92rem' }}>
                          Rp{(ord.total_amount || 0).toLocaleString('id-ID')}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: isHouseDelivery ? '#d97706' : '#166534', fontWeight: 700, marginTop: '2px' }}>
                          {isHouseDelivery ? '🏠 Kirim ke Rumah' : '🏫 Ambil di Sekolah'}
                        </div>
                        {ord.payment_receipt_url && (
                          <div style={{ marginTop: '3px' }}>
                            <button
                              onClick={() => setSelectedOrder(ord)}
                              style={{ fontSize: '0.7rem', color: '#0284c7', background: 'none', border: 'none', padding: 0, textDecoration: 'underline', cursor: 'pointer', fontWeight: 600 }}
                            >
                              Bukti Transfer
                            </button>
                          </div>
                        )}
                      </td>

                      {/* Status Badge */}
                      <td>
                        {ord.status === 'completed' && (
                          <span className="status-pill status-completed">
                            ✅ Selesai
                          </span>
                        )}
                        {ord.status === 'ready_for_pickup' && (
                          <span className="status-pill status-ready_for_pickup">
                            🎒 Siap Diambil
                          </span>
                        )}
                        {ord.status === 'processing' && (
                          <span className="status-pill status-processing">
                            ⚙️ Disiapkan
                          </span>
                        )}
                        {ord.status === 'submitted' && (
                          <span className="status-pill status-submitted">
                            ⏳ Perlu Verifikasi
                          </span>
                        )}
                        {ord.status === 'cancelled' && (
                          <span className="status-pill status-cancelled">
                            ❌ Dibatalkan
                          </span>
                        )}
                      </td>

                      {/* Aksi Bertahap */}
                      <td style={{ textAlign: 'center' }}>
                        <div style={{ display: 'inline-flex', flexDirection: 'column', gap: '6px' }}>
                          {ord.status === 'submitted' && (
                            <button
                              onClick={() => handleUpdateStatus(ord, 'processing', 'Verifikasi Pembayaran & Siapkan')}
                              disabled={isUpdating}
                              className="btn-action-sm btn-verify"
                              title="Konfirmasi bahwa bukti bayar valid dan seragam siap dikemas"
                            >
                              ✔️ Verifikasi Bayar
                            </button>
                          )}

                          {ord.status === 'processing' && (
                            <button
                              onClick={() => handleUpdateStatus(ord, 'ready_for_pickup', 'Seragam Siap Diambil')}
                              disabled={isUpdating}
                              className="btn-action-sm btn-ready"
                              title="Seragam sudah selesai dikemas dan siap di meja TU"
                            >
                              🎒 Seragam Ready
                            </button>
                          )}

                          {ord.status === 'ready_for_pickup' && (
                            <button
                              onClick={() => handleUpdateStatus(ord, 'completed', 'Selesai / Serahkan Seragam')}
                              disabled={isUpdating}
                              className="btn-action-sm btn-complete"
                              title="Serahkan seragam ke siswa/wali murid dan selesaikan pesanan"
                            >
                              🤝 Serahkan (Selesai)
                            </button>
                          )}

                          {ord.status === 'completed' && (
                            <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600 }}>
                              Diserahkan {ord.completed_by ? `oleh ${ord.completed_by}` : ''}
                            </span>
                          )}

                          <button
                            onClick={() => setSelectedOrder(ord)}
                            style={{
                              background: 'none',
                              border: 'none',
                              color: '#64748b',
                              fontSize: '0.72rem',
                              cursor: 'pointer',
                              textDecoration: 'underline',
                            }}
                          >
                            Detail & Cetak
                          </button>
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

      {/* =========================================================================
          MODAL 1: DETAIL PESANAN & CETAK SATUAN
      ========================================================================== */}
      {selectedOrder && (
        <div className="kanvas-modal-overlay no-print" onClick={() => setSelectedOrder(null)}>
          <div className="kanvas-modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="kanvas-modal-header">
              <div>
                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0369a1', textTransform: 'uppercase' }}>
                  Detail Pesanan Kanvas PENABUR
                </span>
                <h3 className="kanvas-modal-title">#{selectedOrder.id}</h3>
              </div>
              <button className="kanvas-modal-close" onClick={() => setSelectedOrder(null)}>
                ✕
              </button>
            </div>

            {/* Info Siswa & Sekolah */}
            <div style={{ background: '#f8fafc', padding: '14px', borderRadius: '12px', marginBottom: '16px', fontSize: '0.85rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <div style={{ color: '#64748b', fontSize: '0.75rem', fontWeight: 600 }}>Nama Siswa:</div>
                  <div style={{ fontWeight: 800, color: '#0f172a' }}>{selectedOrder.student_name}</div>
                  <div style={{ fontSize: '0.75rem', color: '#475569' }}>
                    Kelas: {selectedOrder.student_class || '-'}
                    {selectedOrder.student_nisn && ` | NISN: ${selectedOrder.student_nisn}`}
                  </div>
                </div>
                <div>
                  <div style={{ color: '#64748b', fontSize: '0.75rem', fontWeight: 600 }}>Sekolah Tujuan:</div>
                  <div style={{ fontWeight: 700, color: '#0F2C59' }}>{selectedOrder.school_name}</div>
                  <div style={{ fontSize: '0.75rem', color: '#475569' }}>T.A: {selectedOrder.academic_year || '2026/2027'}</div>
                </div>
              </div>

              <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <span style={{ color: '#64748b', fontSize: '0.75rem' }}>Wali Murid: </span>
                  <strong style={{ color: '#1e293b' }}>{selectedOrder.parent_name}</strong> ({selectedOrder.parent_phone})
                </div>
                {selectedOrder.parent_phone && (
                  <a
                    href={`https://wa.me/${getCleanPhone(selectedOrder.parent_phone)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-action-sm btn-ready"
                    style={{ textDecoration: 'none' }}
                  >
                    💬 Chat WA
                  </a>
                )}
              </div>
            </div>

            {/* Bukti Transfer */}
            {selectedOrder.payment_receipt_url && (
              <div style={{ marginBottom: '16px', padding: '12px', background: '#e0f2fe', borderRadius: '12px', fontSize: '0.82rem' }}>
                <div style={{ fontWeight: 700, color: '#0369a1', marginBottom: '4px' }}>Bukti Transfer Pembayaran:</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ color: '#475569', wordBreak: 'break-all' }}>{selectedOrder.payment_receipt_url}</span>
                  <a
                    href={selectedOrder.payment_receipt_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ padding: '4px 10px', background: '#0284c7', color: '#ffffff', borderRadius: '6px', textDecoration: 'none', fontWeight: 700, fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                  >
                    Buka Bukti ↗
                  </a>
                </div>
              </div>
            )}

            {/* Rincian Barang Seragam */}
            <div style={{ marginBottom: '16px' }}>
              <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '0.88rem', marginBottom: '8px' }}>
                Daftar Seragam Dipesan ({selectedOrder.items?.length || 0} item):
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                    <th style={{ padding: '8px', textAlign: 'left' }}>Nama Seragam</th>
                    <th style={{ padding: '8px', textAlign: 'center' }}>Ukuran</th>
                    <th style={{ padding: '8px', textAlign: 'center' }}>Qty</th>
                    <th style={{ padding: '8px', textAlign: 'right' }}>Harga</th>
                    <th style={{ padding: '8px', textAlign: 'right' }}>Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedOrder.items?.map((it, itemIdx) => (
                    <tr key={itemIdx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '8px', fontWeight: 600 }}>{it.product_name}</td>
                      <td style={{ padding: '8px', textAlign: 'center' }}>
                        <span style={{ background: '#fef3c7', padding: '2px 6px', borderRadius: '4px', fontWeight: 700 }}>
                          {it.size || '-'}
                        </span>
                      </td>
                      <td style={{ padding: '8px', textAlign: 'center', fontWeight: 700 }}>{it.quantity}</td>
                      <td style={{ padding: '8px', textAlign: 'right' }}>
                        Rp{(it.price_student || 0).toLocaleString('id-ID')}
                      </td>
                      <td style={{ padding: '8px', textAlign: 'right', fontWeight: 700 }}>
                        Rp{(it.subtotal || (it.price_student * it.quantity) || 0).toLocaleString('id-ID')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', paddingTop: '10px', borderTop: '2px dashed #e2e8f0' }}>
                <span style={{ fontWeight: 700, color: '#64748b' }}>Total Tagihan Pesanan:</span>
                <span style={{ fontSize: '1.2rem', fontWeight: 800, color: '#0F2C59' }}>
                  Rp{(selectedOrder.total_amount || 0).toLocaleString('id-ID')}
                </span>
              </div>
            </div>

            {/* Riwayat Timeline Status */}
            <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '12px', marginBottom: '16px', fontSize: '0.78rem', color: '#64748b' }}>
              <div style={{ fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Riwayat Status:</div>
              <div>📅 Dibuat: {selectedOrder.created_at ? new Date(selectedOrder.created_at).toLocaleString('id-ID') : '-'}</div>
              {selectedOrder.verified_at && (
                <div>✔️ Diverifikasi: {new Date(selectedOrder.verified_at).toLocaleString('id-ID')} {selectedOrder.verified_by ? `(oleh ${selectedOrder.verified_by})` : ''}</div>
              )}
              {selectedOrder.ready_at && (
                <div>🎒 Siap Diambil: {new Date(selectedOrder.ready_at).toLocaleString('id-ID')} {selectedOrder.ready_by ? `(oleh ${selectedOrder.ready_by})` : ''}</div>
              )}
              {selectedOrder.completed_at && (
                <div>🤝 Selesai: {new Date(selectedOrder.completed_at).toLocaleString('id-ID')} {selectedOrder.completed_by ? `(oleh ${selectedOrder.completed_by})` : ''}</div>
              )}
            </div>

            {/* Action Buttons in Modal */}
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                onClick={() => window.print()}
                className="btn-action-sm"
                style={{ background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1' }}
                title="Cetak lembar bukti serah terima seragam siswa ini"
              >
                🖨️ Cetak Lembar Serah Terima
              </button>

              {selectedOrder.status === 'submitted' && (
                <button
                  onClick={() => handleUpdateStatus(selectedOrder, 'processing', 'Verifikasi Pembayaran & Siapkan')}
                  disabled={isUpdating}
                  className="btn-action-sm btn-verify"
                >
                  ✔️ Verifikasi Bayar
                </button>
              )}

              {selectedOrder.status === 'processing' && (
                <button
                  onClick={() => handleUpdateStatus(selectedOrder, 'ready_for_pickup', 'Seragam Siap Diambil')}
                  disabled={isUpdating}
                  className="btn-action-sm btn-ready"
                >
                  🎒 Tandai Siap Diambil
                </button>
              )}

              {selectedOrder.status === 'ready_for_pickup' && (
                <button
                  onClick={() => handleUpdateStatus(selectedOrder, 'completed', 'Selesai / Serahkan Seragam')}
                  disabled={isUpdating}
                  className="btn-action-sm btn-complete"
                >
                  🤝 Serahkan ke Siswa (Selesai)
                </button>
              )}

              <button
                onClick={() => setSelectedOrder(null)}
                className="btn-action-sm"
                style={{ background: '#e2e8f0', color: '#475569' }}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 2: CETAK LEMBAR CHECKLIST SERAH TERIMA PER KELAS
      ========================================================================== */}
      {showChecklistModal && (
        <div className="kanvas-modal-overlay no-print" onClick={() => setShowChecklistModal(false)}>
          <div className="kanvas-modal-box" style={{ maxWidth: '800px' }} onClick={(e) => e.stopPropagation()}>
            <div className="kanvas-modal-header">
              <div>
                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0369a1', textTransform: 'uppercase' }}>
                  Format Cetak Serah Terima
                </span>
                <h3 className="kanvas-modal-title">Lembar Checklist Pengambilan Seragam per Kelas</h3>
              </div>
              <button className="kanvas-modal-close" onClick={() => setShowChecklistModal(false)}>
                ✕
              </button>
            </div>

            <p style={{ fontSize: '0.82rem', color: '#64748b', margin: '0 0 16px 0' }}>
              Gunakan lembar checklist ini di meja Tata Usaha / Koperasi untuk mencatat serah terima fisik seragam ke orang tua/siswa lengkap dengan kolom tanda tangan.
            </p>

            {/* Filter Kelas */}
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginBottom: '16px', background: '#f8fafc', padding: '12px', borderRadius: '10px' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#334155' }}>Pilih Kelas:</span>
              <select
                value={checklistClassFilter}
                onChange={(e) => setChecklistClassFilter(e.target.value)}
                style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.85rem', flex: 1 }}
              >
                <option value="all">Semua Kelas ({checklistOrders.length} Pesanan)</option>
                {classList.map((cls) => (
                  <option key={cls} value={cls}>Kelas {cls}</option>
                ))}
              </select>
            </div>

            {/* Pratinjau Singkat */}
            <div style={{ maxHeight: '350px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px', marginBottom: '20px' }}>
              <div style={{ fontWeight: 700, color: '#0F2C59', marginBottom: '8px', fontSize: '0.85rem' }}>
                Pratinjau Data ({checklistOrders.length} Pesanan Ditemukan):
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                    <th style={{ padding: '6px', textAlign: 'left' }}>Siswa</th>
                    <th style={{ padding: '6px', textAlign: 'left' }}>Kelas</th>
                    <th style={{ padding: '6px', textAlign: 'left' }}>Item Seragam</th>
                    <th style={{ padding: '6px', textAlign: 'center' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {checklistOrders.slice(0, 15).map((o) => (
                    <tr key={o.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '6px', fontWeight: 600 }}>{o.student_name}</td>
                      <td style={{ padding: '6px' }}>{o.student_class || '-'}</td>
                      <td style={{ padding: '6px' }}>
                        {o.items?.map((it) => `${it.product_name} (${it.size || '-'})`).join(', ')}
                      </td>
                      <td style={{ padding: '6px', textAlign: 'center' }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 700, color: o.status === 'ready_for_pickup' ? '#059669' : '#0284c7' }}>
                          {o.status === 'ready_for_pickup' ? 'Ready' : o.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {checklistOrders.length > 15 && (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', padding: '8px', color: '#64748b', fontSize: '0.75rem' }}>
                        ... dan {checklistOrders.length - 15} pesanan lainnya akan otomatis tercetak di lembar cetak
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={() => setShowChecklistModal(false)}
                className="btn-action-sm"
                style={{ background: '#e2e8f0', color: '#475569' }}
              >
                Batal
              </button>
              <button
                onClick={() => window.print()}
                className="btn-action-sm btn-ready"
                style={{ fontSize: '0.85rem', padding: '8px 16px' }}
              >
                🖨️ Mulai Cetak Lembar Checklist (Print)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 3: REKAP KEBUTUHAN SERAGAM / MATRIKS UKURAN (PACKING MATRIX)
      ========================================================================== */}
      {showMatrixModal && (
        <div className="kanvas-modal-overlay no-print" onClick={() => setShowMatrixModal(false)}>
          <div className="kanvas-modal-box" style={{ maxWidth: '850px' }} onClick={(e) => e.stopPropagation()}>
            <div className="kanvas-modal-header">
              <div>
                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#4338ca', textTransform: 'uppercase' }}>
                  Rekap Agregasi Kebutuhan Stok
                </span>
                <h3 className="kanvas-modal-title">Matriks Ukuran Seragam Siswa</h3>
              </div>
              <button className="kanvas-modal-close" onClick={() => setShowMatrixModal(false)}>
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
              <p style={{ fontSize: '0.82rem', color: '#64748b', margin: 0 }}>
                Total kebutuhan seragam yang harus disiapkan untuk unit <strong>{cleanSchoolName(userSchoolName)}</strong>:
              </p>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  onClick={handleExportMatrixExcel}
                  className="btn-action-sm"
                  style={{ background: '#059669', color: '#ffffff' }}
                >
                  📥 Export Excel Matriks
                </button>
                <button
                  onClick={() => window.print()}
                  className="btn-action-sm"
                  style={{ background: '#4338ca', color: '#ffffff' }}
                >
                  🖨️ Cetak Matriks
                </button>
              </div>
            </div>

            {/* Pencarian Barang di Matriks */}
            <div style={{ marginBottom: '12px' }}>
              <input
                type="text"
                placeholder="Cari nama seragam..."
                value={matrixSearchQuery}
                onChange={(e) => setMatrixSearchQuery(e.target.value)}
                style={{ width: '100%', padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}
              />
            </div>

            {/* Tabel Matriks */}
            <div style={{ maxHeight: '400px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '12px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '1px solid #cbd5e1', position: 'sticky', top: 0, zIndex: 1 }}>
                    <th style={{ padding: '8px 10px', textAlign: 'center', width: '35px' }}>No</th>
                    <th style={{ padding: '8px 10px', textAlign: 'left' }}>Nama Produk Seragam</th>
                    <th style={{ padding: '8px 10px', textAlign: 'left' }}>Rincian Kuantiti per Ukuran</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', width: '100px' }}>Total Pcs</th>
                  </tr>
                </thead>
                <tbody>
                  {matrixData.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', padding: '30px', color: '#64748b' }}>
                        Tidak ada data kebutuhan seragam ditemukan.
                      </td>
                    </tr>
                  ) : (
                    matrixData.map((item, idx) => (
                      <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '8px 10px', textAlign: 'center', color: '#64748b' }}>{idx + 1}</td>
                        <td style={{ padding: '8px 10px', fontWeight: 700, color: '#0F2C59' }}>{item.productName}</td>
                        <td style={{ padding: '8px 10px' }}>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {Object.entries(item.sizes).map(([sz, qty]) => (
                              <span
                                key={sz}
                                style={{
                                  background: '#f1f5f9',
                                  border: '1px solid #cbd5e1',
                                  padding: '2px 8px',
                                  borderRadius: '6px',
                                  fontSize: '0.75rem',
                                  fontWeight: 700,
                                }}
                              >
                                {sz}: <span style={{ color: '#0284c7' }}>{qty}</span>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#0f172a', fontSize: '0.9rem' }}>
                          {item.totalQty} pcs
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Total Footer */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '16px', padding: '12px 16px', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
              <span style={{ fontWeight: 700, color: '#475569' }}>Total Keseluruhan Pcs Seragam yang Harus Disiapkan:</span>
              <span style={{ fontSize: '1.25rem', fontWeight: 800, color: '#4338ca' }}>
                {totalMatrixPieces} pcs
              </span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '14px' }}>
              <button
                onClick={() => setShowMatrixModal(false)}
                className="btn-action-sm"
                style={{ background: '#e2e8f0', color: '#475569' }}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
