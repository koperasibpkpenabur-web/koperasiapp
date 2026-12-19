import { useState, useEffect, useMemo, useCallback, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useSettings } from '../../context/SettingsContext';
import { supabase } from '../../lib/supabase';
import { buildAcademicYearOptions } from '../../utils/academicYear';
import { cleanSchoolName, isSchoolMatch } from '../../utils/schoolMatcher';
import { getWibDateString } from '../../utils/dateWib';
import {
  fetchSchoolStockSnapshot,
  computeAllSchoolsStockSummaries,
  computeSingleSchoolStock,
  isLevelMatchForCoordinator,
  makeStockItemKey,
  type SchoolStockSnapshot,
  type RawOrderForLedger,
  type RawParentOrderForLedger,
} from '../../utils/schoolStockLedger';
import type { SchoolStockMutation, SchoolStockMutationItem } from '../../types';
import * as XLSX from 'xlsx';
import '../School/schoolKanvasOrders.css';

export type KoordinatorSection = 'dashboard' | 'rekonsiliasi' | 'mutasi' | 'stok' | 'audit';

interface Props {
  section: KoordinatorSection;
}

interface LazySignature {
  parent_order_id: string;
  signature_svg: string;
  signer_name?: string;
  signer_relation?: string;
  signed_at?: string;
  signed_by_staff?: string;
}

export default function KoordinatorWorkspace({ section }: Props) {
  const { user } = useAuth();
  const { activeAcademicYear, academicYears } = useSettings();

  const isAdminPreview = user?.role === 'admin';
  const [adminLevelOverride, setAdminLevelOverride] = useState<string>('SMP');
  const activeCoordLevel = isAdminPreview ? adminLevelOverride : (user?.schoolLevel || 'SMP');

  const [yearFilter, setYearFilter] = useState<string>(activeAcademicYear);
  const [snapshot, setSnapshot] = useState<SchoolStockSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Rekonsiliasi states
  const [onlyDiscrepancy, setOnlyDiscrepancy] = useState<boolean>(true);
  const [verifyingOrderId, setVerifyingOrderId] = useState<string | null>(null);

  // Mutasi states
  const [mutationFilter, setMutationFilter] = useState<string>('pending');
  const [busyMutationId, setBusyMutationId] = useState<string | null>(null);
  const [showDirectMutationModal, setShowDirectMutationModal] = useState<boolean>(false);
  const [directFromSchool, setDirectFromSchool] = useState<string>('');
  const [directToSchool, setDirectToSchool] = useState<string>('');
  const [directNotes, setDirectNotes] = useState<string>('');
  const [directSelectedItemKey, setDirectSelectedItemKey] = useState<string>('');
  const [directSelectedQty, setDirectSelectedQty] = useState<number>(1);
  const [directDraftItems, setDirectDraftItems] = useState<SchoolStockMutationItem[]>([]);
  const [isCreatingDirectMut, setIsCreatingDirectMut] = useState<boolean>(false);

  // Stok expand state
  const [expandedSchool, setExpandedSchool] = useState<string | null>(null);

  // Audit Kanvas states (Lazy Load SVG signature)
  const [auditFilter, setAuditFilter] = useState<'all' | 'needs_audit' | 'completed' | 'ready_for_pickup'>('needs_audit');
  const [auditSchoolFilter, setAuditSchoolFilter] = useState<string>('all');
  const [inspectingAuditOrder, setInspectingAuditOrder] = useState<RawParentOrderForLedger | null>(null);
  const [auditSignature, setAuditSignature] = useState<LazySignature | null>(null);
  const [isLoadingAuditSig, setIsLoadingAuditSig] = useState<boolean>(false);
  const [auditSigError, setAuditSigError] = useState<string>('');

  useEffect(() => {
    if (activeAcademicYear) setYearFilter(activeAcademicYear);
  }, [activeAcademicYear]);

  const loadSnapshot = useCallback(async () => {
    setIsLoading(true);
    try {
      const snap = await fetchSchoolStockSnapshot(yearFilter);
      setSnapshot(snap);
    } catch (err) {
      console.error('Gagal memuat data Koordinator Jenjang:', err);
    } finally {
      setIsLoading(false);
    }
  }, [yearFilter]);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  const yearOptions = useMemo(
    () => buildAcademicYearOptions(academicYears, [activeAcademicYear], activeAcademicYear),
    [academicYears, activeAcademicYear]
  );

  // Semua sekolah di jenjang binaan Koordinator ini
  const levelSchools = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.schools
      .filter((s) => isLevelMatchForCoordinator(activeCoordLevel, s.schoolLevel))
      .sort((a, b) => a.schoolName.localeCompare(b.schoolName));
  }, [snapshot, activeCoordLevel]);

  const belongsToMyLevel = useCallback(
    (schoolName?: string | null, schoolLevel?: string | null): boolean => {
      if (schoolLevel && isLevelMatchForCoordinator(activeCoordLevel, schoolLevel)) return true;
      if (schoolName && levelSchools.some((s) => isSchoolMatch(s.schoolName, schoolName))) return true;
      return false;
    },
    [activeCoordLevel, levelSchools]
  );

  // Ringkasan stok per sekolah di jenjang ini
  const schoolSummaries = useMemo(() => {
    if (!snapshot) return [];
    return computeAllSchoolsStockSummaries(snapshot, activeCoordLevel);
  }, [snapshot, activeCoordLevel]);

  // Pesanan Koperasi -> Sekolah di jenjang ini
  const levelOrders = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.orders.filter((o) => belongsToMyLevel(o.school_name, o.school_level));
  }, [snapshot, belongsToMyLevel]);

  // Hitung rincian selisih kirim vs terima untuk setiap order jenjang
  const reconciliationOrders = useMemo(() => {
    return levelOrders.map((ord) => {
      const orderItems = ord.order_items || [];
      const shippedItems = ord.shipping_info?.shippedItems || [];
      const receivedItems = ord.receive_info?.receivedItems || [];

      const lines = orderItems.map((oi) => {
        const key = makeStockItemKey(oi.name, oi.size);
        const shipMatch = shippedItems.find((s) => makeStockItemKey(s.name, s.size) === key);
        const recMatch = receivedItems.find((r) => makeStockItemKey(r.name, r.size) === key);
        const orderedQty = Number(oi.quantity) || 0;
        const shippedQty = shipMatch ? Number(shipMatch.shippedQty) || 0 : (ord.status === 'received' || ord.status === 'shipped' ? orderedQty : 0);
        const receivedQty = recMatch ? Number(recMatch.receivedQty) || 0 : (ord.status === 'received' ? shippedQty : 0);
        const diffQty = Math.max(0, shippedQty - receivedQty);
        return {
          name: oi.name,
          size: oi.size || 'STANDAR',
          orderedQty,
          shippedQty,
          receivedQty,
          diffQty,
        };
      });

      const totalOrdered = lines.reduce((s, l) => s + l.orderedQty, 0);
      const totalShipped = lines.reduce((s, l) => s + l.shippedQty, 0);
      const totalReceived = lines.reduce((s, l) => s + l.receivedQty, 0);
      const totalMissing = lines.reduce((s, l) => s + l.diffQty, 0);
      const hasDiscrepancy = totalMissing > 0 || (ord.status === 'shipped' && receivedItems.length > 0 && totalReceived < totalShipped);

      return {
        order: ord,
        lines,
        totalOrdered,
        totalShipped,
        totalReceived,
        totalMissing,
        hasDiscrepancy,
      };
    });
  }, [levelOrders]);

  // Mutasi antar sekolah di jenjang ini
  const levelMutations = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.mutations.filter(
      (m) =>
        isLevelMatchForCoordinator(activeCoordLevel, m.schoolLevel) ||
        belongsToMyLevel(m.fromSchoolName, m.schoolLevel) ||
        belongsToMyLevel(m.toSchoolName, m.schoolLevel)
    );
  }, [snapshot, activeCoordLevel, belongsToMyLevel]);

  // Pesanan Kanvas di jenjang ini (Read-Only monitoring & audit)
  const levelParentOrders = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.parentOrders.filter((po) => belongsToMyLevel(po.school_name, po.school_level));
  }, [snapshot, belongsToMyLevel]);

  // Retur di jenjang ini
  const levelReturns = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.returns.filter((r) => belongsToMyLevel(r.school_name, r.school_level));
  }, [snapshot, belongsToMyLevel]);

  // KPI Jenjang Utama
  const kpi = useMemo(() => {
    const totalOrderedPcs = reconciliationOrders.reduce((s, r) => s + r.totalOrdered, 0);
    const totalReceivedPcs = reconciliationOrders.reduce((s, r) => s + r.totalReceived, 0);
    const discrepancyOrdersCount = reconciliationOrders.filter((r) => r.hasDiscrepancy).length;
    const pendingMutationsCount = levelMutations.filter((m) => m.status === 'pending').length;
    const auditAlertCount = levelParentOrders.filter((p) => p.needs_audit).length;
    const kanvasCompletedCount = levelParentOrders.filter((p) => p.status === 'completed').length;
    const totalRemainingStock = schoolSummaries.reduce((s, sch) => s + sch.physicalBalanceTotal, 0);
    const clearSchoolsCount = schoolSummaries.filter((sch) => sch.physicalBalanceTotal === 0).length;
    const fulfillmentPct = totalOrderedPcs > 0 ? Math.round((totalReceivedPcs / totalOrderedPcs) * 100) : 0;

    return {
      totalOrderedPcs,
      totalReceivedPcs,
      fulfillmentPct,
      discrepancyOrdersCount,
      pendingMutationsCount,
      auditAlertCount,
      kanvasTotalCount: levelParentOrders.length,
      kanvasCompletedCount,
      totalRemainingStock,
      clearSchoolsCount,
      schoolsCount: schoolSummaries.length,
    };
  }, [reconciliationOrders, levelMutations, levelParentOrders, schoolSummaries]);

  // Aksi 1: Verifikasi selisih penerimaan barang (Opsi A) -> tampil badge di KopkarPesanan
  const handleVerifyDiscrepancy = async (ord: RawOrderForLedger) => {
    const defaultNote = ord.coordinator_notes || 'Selisih penerimaan telah diverifikasi Koordinator Jenjang, mohon kirim susulan dari Koperasi.';
    const note = window.prompt(
      `Verifikasi selisih penerimaan untuk pesanan #${ord.id} (${ord.school_name}).\n\nMasukkan catatan untuk Kopkar:`,
      defaultNote
    );
    if (note === null) return;

    setVerifyingOrderId(ord.id);
    setNotice(null);
    try {
      const now = new Date().toISOString();
      const coordName = `${user?.name || 'Koordinator'} (Koordinator ${activeCoordLevel})`;
      const { error } = await supabase
        .from('orders')
        .update({
          coordinator_verified_at: now,
          coordinator_verified_by: coordName,
          coordinator_notes: note.trim() || defaultNote,
        })
        .eq('id', ord.id);

      if (error) {
        setNotice({
          type: 'error',
          text: `Gagal menyimpan verifikasi Koordinator: ${error.message}. Pastikan skrip SQL Tahap 1 sudah dijalankan.`,
        });
        return;
      }

      setNotice({
        type: 'success',
        text: `Pesanan #${ord.id} telah diverifikasi Koordinator Jenjang dan otomatis ditandai di layar Kopkar.`,
      });
      await loadSnapshot();
    } finally {
      setVerifyingOrderId(null);
    }
  };

  // Aksi 2: Setujui / Tolak Mutasi Antar Sekolah
  const handleApproveMutation = async (mut: SchoolStockMutation) => {
    if (!snapshot) return;
    // Validasi ketersediaan stok sekolah asal sebelum menyetujui
    const originStock = computeSingleSchoolStock(snapshot, mut.fromSchoolName, mut.schoolLevel);
    const shortages: string[] = [];
    mut.items.forEach((it) => {
      const key = makeStockItemKey(it.name, it.size);
      const stockRow = originStock.items.find((r) => r.key === key);
      const avail = stockRow ? stockRow.availableBalance : 0;
      if (it.quantity > avail) {
        shortages.push(`${it.name} (${it.size || 'STANDAR'}): diminta ${it.quantity}, tersedia di ${mut.fromSchoolName} hanya ${avail} pcs`);
      }
    });

    if (shortages.length > 0) {
      const force = window.confirm(
        `⚠️ PERINGATAN KETERSEDIAAN STOK:\n${shortages.join('\n')}\n\nApakah Anda tetap ingin menyetujui mutasi ${mut.id}?`
      );
      if (!force) return;
    } else {
      const ok = window.confirm(
        `Setujui Mutasi ${mut.id}?\nDari: ${mut.fromSchoolName}\nKe: ${mut.toSchoolName}\n\nSetelah disetujui, stok di ${mut.fromSchoolName} akan dikunci (reserved) dan sekolah asal dapat mencetak Surat Mutasi & mengirim barang.`
      );
      if (!ok) return;
    }

    setBusyMutationId(mut.id);
    setNotice(null);
    try {
      const now = new Date().toISOString();
      const { error } = await supabase
        .from('school_stock_mutations')
        .update({
          status: 'approved',
          approved_by: `${user?.name || 'Koordinator'} (Koordinator ${activeCoordLevel})`,
          approved_at: now,
          updated_at: now,
        })
        .eq('id', mut.id);

      if (error) {
        setNotice({ type: 'error', text: `Gagal menyetujui mutasi: ${error.message}` });
        return;
      }

      setNotice({ type: 'success', text: `Mutasi ${mut.id} DISETUJUI! ${mut.fromSchoolName} kini dapat mengirim barang ke ${mut.toSchoolName}.` });
      await loadSnapshot();
    } finally {
      setBusyMutationId(null);
    }
  };

  const handleRejectMutation = async (mut: SchoolStockMutation) => {
    const reason = window.prompt(`Masukkan alasan penolakan mutasi ${mut.id}:`);
    if (!reason || !reason.trim()) return;

    setBusyMutationId(mut.id);
    setNotice(null);
    try {
      const now = new Date().toISOString();
      const { error } = await supabase
        .from('school_stock_mutations')
        .update({
          status: 'rejected',
          rejected_reason: reason.trim(),
          approved_by: `${user?.name || 'Koordinator'} (Koordinator ${activeCoordLevel})`,
          updated_at: now,
        })
        .eq('id', mut.id);

      if (error) {
        setNotice({ type: 'error', text: `Gagal menolak mutasi: ${error.message}` });
        return;
      }

      setNotice({ type: 'success', text: `Mutasi ${mut.id} ditolak.` });
      await loadSnapshot();
    } finally {
      setBusyMutationId(null);
    }
  };

  // Aksi 2B: Instruksi Mutasi Langsung oleh Koordinator (langsung status 'approved')
  const directOriginStock = useMemo(() => {
    if (!snapshot || !directFromSchool) return null;
    return computeSingleSchoolStock(snapshot, directFromSchool, activeCoordLevel);
  }, [snapshot, directFromSchool, activeCoordLevel]);

  const directAvailableItems = useMemo(() => {
    return (directOriginStock?.items || []).filter((it) => it.availableBalance > 0);
  }, [directOriginStock]);

  const handleAddDirectItem = () => {
    const found = directAvailableItems.find((i) => i.key === directSelectedItemKey);
    if (!found) return;
    const qty = Math.max(1, Math.floor(directSelectedQty || 1));
    if (qty > found.availableBalance) {
      alert(`Melebihi stok tersedia (${found.availableBalance} pcs).`);
      return;
    }
    setDirectDraftItems((prev) => {
      const idx = prev.findIndex((p) => p.name === found.name && (p.size || 'STANDAR') === found.size);
      if (idx >= 0) {
        const clone = [...prev];
        clone[idx] = { ...clone[idx], quantity: Math.min(found.availableBalance, clone[idx].quantity + qty) };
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
    setDirectSelectedQty(1);
  };

  const handleSubmitDirectMutation = async (e: FormEvent) => {
    e.preventDefault();
    if (!directFromSchool || !directToSchool || isSchoolMatch(directFromSchool, directToSchool)) {
      alert('Pilih Sekolah Asal dan Sekolah Tujuan yang berbeda.');
      return;
    }
    if (directDraftItems.length === 0) {
      alert('Tambahkan minimal 1 item seragam.');
      return;
    }

    setIsCreatingDirectMut(true);
    try {
      const dateCode = getWibDateString().replace(/-/g, '');
      const mutId = `MUT-${dateCode}-${Math.floor(100 + Math.random() * 900)}`;
      const now = new Date().toISOString();
      const coordName = `${user?.name || 'Koordinator'} (Koordinator ${activeCoordLevel})`;

      const { error } = await supabase.from('school_stock_mutations').insert([
        {
          id: mutId,
          academic_year: yearFilter === 'ALL' ? activeAcademicYear : yearFilter,
          school_level: activeCoordLevel,
          from_school_name: cleanSchoolName(directFromSchool),
          to_school_name: cleanSchoolName(directToSchool),
          requested_by: coordName,
          requested_by_role: 'koordinator_jenjang',
          status: 'approved',
          items: directDraftItems,
          notes: directNotes.trim() || 'Instruksi mutasi langsung oleh Koordinator Jenjang',
          approved_by: coordName,
          approved_at: now,
          created_at: now,
          updated_at: now,
        },
      ]);

      if (error) {
        alert(`Gagal membuat instruksi mutasi: ${error.message}`);
        return;
      }

      setShowDirectMutationModal(false);
      setDirectFromSchool('');
      setDirectToSchool('');
      setDirectNotes('');
      setDirectDraftItems([]);
      setNotice({
        type: 'success',
        text: `Instruksi Mutasi ${mutId} diterbitkan (status langsung Disetujui). ${directFromSchool} dapat langsung mengirim barang ke ${directToSchool}.`,
      });
      await loadSnapshot();
    } finally {
      setIsCreatingDirectMut(false);
    }
  };

  // Aksi 3: Lazy Load Tanda Tangan Audit Kanvas (0 KB sampai tombol diklik)
  const handleInspectAuditOrder = (po: RawParentOrderForLedger) => {
    setInspectingAuditOrder(po);
    setAuditSignature(null);
    setAuditSigError('');
  };

  const handleLoadAuditSignature = async (orderId: string) => {
    setIsLoadingAuditSig(true);
    setAuditSigError('');
    try {
      const { data, error } = await supabase
        .from('parent_order_signatures')
        .select('parent_order_id, signature_svg, signer_name, signer_relation, signed_at, signed_by_staff')
        .eq('parent_order_id', orderId)
        .maybeSingle();

      if (error) {
        setAuditSigError('Gagal mengambil tanda tangan dari server.');
      } else if (!data || !data.signature_svg) {
        setAuditSigError('Belum ada tanda tangan digital tersimpan untuk pesanan ini.');
      } else {
        setAuditSignature(data);
      }
    } finally {
      setIsLoadingAuditSig(false);
    }
  };

  // Export Rekap Gabungan 1 Jenjang (.xlsx Multi-Sheet)
  const handleExportJenjangExcel = () => {
    const wb = XLSX.utils.book_new();

    const s1 = schoolSummaries.map((s, idx) => ({
      No: idx + 1,
      'Unit Sekolah': s.schoolName,
      Jenjang: s.schoolLevel || activeCoordLevel,
      'Diterima dari Koperasi': s.inKopkarTotal,
      'Mutasi Masuk (+)': s.inMutationTotal,
      'Keluar Kanvas (-)': s.outKanvasTotal,
      'Mutasi Keluar (-)': s.outMutationTotal,
      'Retur Koperasi (-)': s.outReturnTotal,
      'Sisa Stok di Sekolah': s.physicalBalanceTotal,
      Status: s.physicalBalanceTotal === 0 ? 'CLEAR (0)' : 'MASIH ADA SISA',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s1.length > 0 ? s1 : [{ Info: 'Belum ada data' }]), 'Ringkasan Stok Jenjang');

    const s2 = reconciliationOrders
      .filter((r) => r.hasDiscrepancy)
      .map((r) => ({
        'No. Order': r.order.id,
        Sekolah: r.order.school_name,
        Dipesan: r.totalOrdered,
        Dikirim: r.totalShipped,
        'Diterima Fisik': r.totalReceived,
        'Selisih Kurang': r.totalMissing,
        'Verifikasi Koordinator': r.order.coordinator_verified_by || 'Belum Diverifikasi',
        Catatan: r.order.coordinator_notes || '-',
      }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s2.length > 0 ? s2 : [{ Info: 'Tidak ada selisih kirim' }]), 'Rekonsiliasi Selisih');

    const s3 = levelMutations.map((m) => ({
      'No. Mutasi': m.id,
      'Dari Sekolah': m.fromSchoolName,
      'Ke Sekolah': m.toSchoolName,
      Status: m.status,
      'Disetujui Oleh': m.approvedBy || '-',
      Rincian: m.items.map((it) => `${it.name} (${it.size || 'STANDAR'}) x${it.quantity}`).join('; '),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s3.length > 0 ? s3 : [{ Info: 'Belum ada mutasi' }]), 'Mutasi Antar Sekolah');

    const s4 = levelParentOrders.map((p) => ({
      'No. Order': p.id,
      'No. Invoice': p.invoice_number || `INV-${p.id}`,
      Sekolah: p.school_name,
      Siswa: p.student_name || '-',
      Kelas: p.student_class || '-',
      Status: p.status,
      'Metode Verifikasi': p.handover_mode === 'pin' ? 'PIN 4 Digit' : p.handover_mode === 'override' ? 'TANPA KODE (AUDIT)' : '-',
      Penerima: p.handover_recipient_name || '-',
      'Alasan Tanpa Kode': p.handover_override_reason || '-',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s4.length > 0 ? s4 : [{ Info: 'Belum ada pesanan Kanvas' }]), 'Audit Kanvas');

    XLSX.writeFile(wb, `Rekap_Koordinator_Jenjang_${activeCoordLevel}_${yearFilter}.xlsx`);
  };

  // Filtered lists for active section
  const filteredReconciliation = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return reconciliationOrders.filter((r) => {
      if (onlyDiscrepancy && !r.hasDiscrepancy) return false;
      if (!q) return true;
      return (
        r.order.id.toLowerCase().includes(q) ||
        (r.order.school_name || '').toLowerCase().includes(q) ||
        r.lines.some((l) => l.name.toLowerCase().includes(q))
      );
    });
  }, [reconciliationOrders, onlyDiscrepancy, searchQuery]);

  const filteredMutations = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return levelMutations.filter((m) => {
      if (mutationFilter !== 'all' && m.status !== mutationFilter) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.fromSchoolName.toLowerCase().includes(q) ||
        m.toSchoolName.toLowerCase().includes(q)
      );
    });
  }, [levelMutations, mutationFilter, searchQuery]);

  const filteredAuditOrders = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return levelParentOrders.filter((po) => {
      if (auditFilter === 'needs_audit' && !po.needs_audit) return false;
      if (auditFilter === 'completed' && po.status !== 'completed') return false;
      if (auditFilter === 'ready_for_pickup' && po.status !== 'ready_for_pickup') return false;
      if (auditSchoolFilter !== 'all' && !isSchoolMatch(po.school_name, auditSchoolFilter)) return false;
      if (!q) return true;
      return (
        po.id.toLowerCase().includes(q) ||
        (po.student_name || '').toLowerCase().includes(q) ||
        (po.school_name || '').toLowerCase().includes(q) ||
        (po.handover_recipient_name || '').toLowerCase().includes(q)
      );
    });
  }, [levelParentOrders, auditFilter, auditSchoolFilter, searchQuery]);

  const sectionTitle: Record<KoordinatorSection, { title: string; subtitle: string }> = {
    dashboard: {
      title: `🧭 Dashboard Koordinator Jenjang ${activeCoordLevel}`,
      subtitle: activeCoordLevel === 'SPK'
        ? 'Peta logistik terpadu seluruh unit sekolah SPK (Primary, Lower Sec, Upper Sec).'
        : `Peta logistik terpadu seluruh unit sekolah jenjang ${activeCoordLevel}.`,
    },
    rekonsiliasi: {
      title: `📦 Rekonsiliasi Pengiriman vs Penerimaan (${activeCoordLevel})`,
      subtitle: 'Cocokkan jumlah dikirim Koperasi dengan fisik diterima sekolah (Opsi A) dan verifikasi selisih untuk kirim susulan.',
    },
    mutasi: {
      title: `🔄 Persetujuan Mutasi Antar Sekolah (${activeCoordLevel})`,
      subtitle: 'Setujui atau terbitkan instruksi perpindahan stok seragam antar unit sekolah satu jenjang.',
    },
    stok: {
      title: `🏬 Pantauan Stok & Retur Akhir Jenjang (${activeCoordLevel})`,
      subtitle: 'Kawal sisa stok setiap sekolah menuju target 0 (CLEAR) pada akhir periode.',
    },
    audit: {
      title: `🎒 Monitoring & Audit Serah Terima Kanvas (${activeCoordLevel})`,
      subtitle: 'Pantau progres serah terima siswa dan audit transaksi jalur darurat (Tanpa Kode) beserta bukti TTD.',
    },
  };

  return (
    <div className="kanvas-orders-page">
      {/* Header Utama */}
      <div className="kanvas-orders-header">
        <div>
          <h2>{sectionTitle[section].title}</h2>
          <p className="kanvas-orders-subtitle">{sectionTitle[section].subtitle}</p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {isAdminPreview ? (
            <select
              value={adminLevelOverride}
              onChange={(e) => setAdminLevelOverride(e.target.value)}
              style={{ padding: '7px 12px', borderRadius: '8px', border: '1.5px solid #0284c7', fontSize: '0.82rem', fontWeight: 700, background: '#e0f2fe', color: '#0369a1' }}
            >
              <option value="TK">Preview Jenjang TK</option>
              <option value="SD">Preview Jenjang SD</option>
              <option value="SMP">Preview Jenjang SMP</option>
              <option value="SMA">Preview Jenjang SMA</option>
              <option value="SPK">Preview Jenjang SPK</option>
            </select>
          ) : (
            <span className="kanvas-school-badge">
              🧭 Jenjang {activeCoordLevel} ({levelSchools.length} Sekolah)
            </span>
          )}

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

          <button onClick={handleExportJenjangExcel} className="btn-action-sm btn-ready">
            📥 Export Rekap Jenjang (.xlsx)
          </button>

          <button onClick={loadSnapshot} disabled={isLoading} className="btn-action-sm btn-verify">
            {isLoading ? '⏳...' : '🔄 Segarkan'}
          </button>
        </div>
      </div>

      {/* Notice Alert */}
      {notice && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: '12px',
            marginBottom: '16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background: notice.type === 'success' ? '#ecfdf5' : '#fef2f2',
            border: `1px solid ${notice.type === 'success' ? '#a7f3d0' : '#fecaca'}`,
            color: notice.type === 'success' ? '#065f46' : '#991b1b',
            fontSize: '0.84rem',
            fontWeight: 700,
          }}
        >
          <span>{notice.text}</span>
          <button onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 800 }}>✕</button>
        </div>
      )}

      {/* =====================================================================
          SECTION 1: DASHBOARD JENJANG
      ====================================================================== */}
      {section === 'dashboard' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div className="kanvas-stat-grid">
            <div className="kanvas-stat-card">
              <div>
                <div className="kanvas-stat-label">Pemenuhan Penerimaan</div>
                <div className="kanvas-stat-val">{kpi.fulfillmentPct}%</div>
                <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '3px' }}>
                  {kpi.totalReceivedPcs.toLocaleString('id-ID')} / {kpi.totalOrderedPcs.toLocaleString('id-ID')} pcs
                </div>
              </div>
              <span style={{ fontSize: '1.4rem' }}>📦</span>
            </div>

            <Link to="/koordinator/rekonsiliasi" className="kanvas-stat-card" style={{ textDecoration: 'none', borderColor: kpi.discrepancyOrdersCount > 0 ? '#f87171' : '#e2e8f0' }}>
              <div>
                <div className="kanvas-stat-label" style={{ color: '#dc2626' }}>Alert Selisih Kirim</div>
                <div className="kanvas-stat-val" style={{ color: '#dc2626' }}>{kpi.discrepancyOrdersCount}</div>
                <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '3px' }}>Order kurang terima</div>
              </div>
              <span style={{ fontSize: '1.4rem' }}>⚠️</span>
            </Link>

            <Link to="/koordinator/mutasi" className="kanvas-stat-card" style={{ textDecoration: 'none', borderColor: kpi.pendingMutationsCount > 0 ? '#38bdf8' : '#e2e8f0' }}>
              <div>
                <div className="kanvas-stat-label" style={{ color: '#0284c7' }}>Mutasi Menunggu</div>
                <div className="kanvas-stat-val" style={{ color: '#0284c7' }}>{kpi.pendingMutationsCount}</div>
                <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '3px' }}>Butuh persetujuan Anda</div>
              </div>
              <span style={{ fontSize: '1.4rem' }}>🔄</span>
            </Link>

            <Link to="/koordinator/audit-kanvas" className="kanvas-stat-card" style={{ textDecoration: 'none', borderColor: kpi.auditAlertCount > 0 ? '#fbbf24' : '#e2e8f0' }}>
              <div>
                <div className="kanvas-stat-label" style={{ color: '#d97706' }}>Audit Tanpa Kode</div>
                <div className="kanvas-stat-val" style={{ color: '#d97706' }}>{kpi.auditAlertCount}</div>
                <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '3px' }}>
                  Kanvas selesai: {kpi.kanvasCompletedCount}/{kpi.kanvasTotalCount}
                </div>
              </div>
              <span style={{ fontSize: '1.4rem' }}>🚩</span>
            </Link>

            <Link to="/koordinator/stok" className="kanvas-stat-card" style={{ textDecoration: 'none' }}>
              <div>
                <div className="kanvas-stat-label" style={{ color: '#059669' }}>Sisa Stok Se-Jenjang</div>
                <div className="kanvas-stat-val" style={{ color: '#059669' }}>{kpi.totalRemainingStock.toLocaleString('id-ID')}</div>
                <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '3px' }}>
                  {kpi.clearSchoolsCount}/{kpi.schoolsCount} sekolah Clear (0)
                </div>
              </div>
              <span style={{ fontSize: '1.4rem' }}>🏬</span>
            </Link>
          </div>

          {/* Tabel Pantauan Cepat Semua Sekolah di Jenjang Ini */}
          <div className="kanvas-table-wrap">
            <div style={{ padding: '14px 16px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ color: '#0F2C59', fontSize: '0.95rem' }}>
                🏫 Pantauan Cepat Per Unit Sekolah — Jenjang {activeCoordLevel}
              </strong>
              <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Total {schoolSummaries.length} unit sekolah</span>
            </div>
            <table className="kanvas-table">
              <thead>
                <tr>
                  <th>Unit Sekolah</th>
                  <th style={{ textAlign: 'center' }}>Jenjang</th>
                  <th style={{ textAlign: 'center' }}>Diterima Koperasi</th>
                  <th style={{ textAlign: 'center' }}>Mutasi (+/−)</th>
                  <th style={{ textAlign: 'center' }}>Keluar Kanvas</th>
                  <th style={{ textAlign: 'center' }}>Retur Koperasi</th>
                  <th style={{ textAlign: 'center' }}>Sisa Stok Sekolah</th>
                  <th style={{ textAlign: 'center' }}>Status Akhir</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#64748b' }}>⏳ Memuat data jenjang...</td>
                  </tr>
                ) : schoolSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#64748b' }}>
                      Belum ada unit sekolah terdaftar pada jenjang {activeCoordLevel}.
                    </td>
                  </tr>
                ) : (
                  schoolSummaries.map((s) => (
                    <tr key={s.schoolName}>
                      <td style={{ fontWeight: 700, color: '#0F2C59' }}>{s.schoolName}</td>
                      <td style={{ textAlign: 'center' }}>
                        <span style={{ padding: '2px 8px', borderRadius: '999px', background: '#e0f2fe', color: '#0369a1', fontWeight: 700, fontSize: '0.73rem' }}>
                          {s.schoolLevel || activeCoordLevel}
                        </span>
                      </td>
                      <td style={{ textAlign: 'center', fontWeight: 700 }}>{s.inKopkarTotal}</td>
                      <td style={{ textAlign: 'center', fontWeight: 700, color: '#0284c7' }}>+{s.inMutationTotal} / −{s.outMutationTotal}</td>
                      <td style={{ textAlign: 'center', fontWeight: 700, color: '#059669' }}>−{s.outKanvasTotal}</td>
                      <td style={{ textAlign: 'center', fontWeight: 700, color: '#475569' }}>−{s.outReturnTotal}</td>
                      <td style={{ textAlign: 'center', fontWeight: 800, color: s.physicalBalanceTotal === 0 ? '#059669' : '#b45309' }}>
                        {s.physicalBalanceTotal} pcs
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {s.physicalBalanceTotal === 0 ? (
                          <span className="status-pill status-completed">✅ CLEAR (0)</span>
                        ) : (
                          <span className="status-pill status-submitted">📦 Sisa {s.physicalBalanceTotal} pcs</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          SECTION 2: REKONSILIASI PENGIRIMAN VS PENERIMAAN BARANG (OPSI A)
      ====================================================================== */}
      {section === 'rekonsiliasi' && (
        <div>
          <div className="kanvas-toolbar">
            <div className="kanvas-search-box">
              <span className="kanvas-search-icon">🔍</span>
              <input
                type="text"
                className="kanvas-search-input"
                placeholder="Cari No. Order, nama sekolah, atau nama barang..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem', fontWeight: 700, color: '#0F2C59', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={onlyDiscrepancy}
                onChange={(e) => setOnlyDiscrepancy(e.target.checked)}
              />
              Tampilkan Hanya Pesanan dengan Selisih Kurang Terima
            </label>
          </div>

          <div className="kanvas-table-wrap">
            <table className="kanvas-table">
              <thead>
                <tr>
                  <th>No. Order &amp; Sekolah</th>
                  <th>Rincian Perbandingan (Dipesan / Dikirim / Diterima / Selisih)</th>
                  <th style={{ textAlign: 'center' }}>Ringkasan</th>
                  <th>Verifikasi Koordinator</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td colSpan={4} style={{ textAlign: 'center', padding: '36px', color: '#64748b' }}>⏳ Memuat rekonsiliasi...</td>
                  </tr>
                ) : filteredReconciliation.length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ textAlign: 'center', padding: '44px', color: '#64748b' }}>
                      {onlyDiscrepancy
                        ? '✅ Bagus! Tidak ada selisih kirim vs terima di jenjang ini.'
                        : '📭 Belum ada pesanan Koperasi untuk jenjang ini.'}
                    </td>
                  </tr>
                ) : (
                  filteredReconciliation.map((rec) => (
                    <tr key={rec.order.id}>
                      <td>
                        <div style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0F2C59' }}>{rec.order.id}</div>
                        <div style={{ fontWeight: 700, color: '#0369a1', fontSize: '0.82rem', marginTop: '2px' }}>{rec.order.school_name}</div>
                        <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '2px' }}>
                          Status: <strong>{rec.order.status}</strong>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.78rem' }}>
                          {rec.lines.map((l, idx) => (
                            <div
                              key={idx}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                gap: '10px',
                                padding: '4px 8px',
                                borderRadius: '6px',
                                background: l.diffQty > 0 ? '#fef2f2' : '#f8fafc',
                                border: `1px solid ${l.diffQty > 0 ? '#fecaca' : '#e2e8f0'}`,
                              }}
                            >
                              <span>
                                <strong>{l.name}</strong> ({l.size})
                              </span>
                              <span style={{ whiteSpace: 'nowrap', fontFamily: 'monospace' }}>
                                Pesan:{l.orderedQty} | Kirim:{l.shippedQty} | Terima:{l.receivedQty}{' '}
                                {l.diffQty > 0 ? (
                                  <strong style={{ color: '#dc2626' }}>| Kurang:−{l.diffQty}</strong>
                                ) : (
                                  <strong style={{ color: '#059669' }}>| ✓</strong>
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <div style={{ fontWeight: 800, color: rec.totalMissing > 0 ? '#dc2626' : '#059669' }}>
                          {rec.totalMissing > 0 ? `⚠️ Kurang ${rec.totalMissing} pcs` : '✅ Cocok'}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: '#64748b' }}>
                          Terima {rec.totalReceived}/{rec.totalShipped} pcs
                        </div>
                      </td>
                      <td>
                        {rec.order.coordinator_verified_at ? (
                          <div style={{ fontSize: '0.76rem', background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '8px', borderRadius: '8px', color: '#065f46' }}>
                            <div style={{ fontWeight: 800 }}>✅ Diverifikasi Koordinator</div>
                            <div>Oleh: {rec.order.coordinator_verified_by}</div>
                            {rec.order.coordinator_notes && <div style={{ fontStyle: 'italic', marginTop: '2px' }}>"{rec.order.coordinator_notes}"</div>}
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={verifyingOrderId === rec.order.id}
                            onClick={() => handleVerifyDiscrepancy(rec.order)}
                            className="btn-action-sm btn-verify"
                          >
                            {verifyingOrderId === rec.order.id ? '⏳...' : '✔️ Verifikasi & Kirim Catatan ke Kopkar'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          SECTION 3: PERSETUJUAN MUTASI ANTAR SEKOLAH SE-JENJANG
      ====================================================================== */}
      {section === 'mutasi' && (
        <div>
          <div className="kanvas-toolbar">
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', flex: 1 }}>
              <select
                value={mutationFilter}
                onChange={(e) => setMutationFilter(e.target.value)}
                style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem', fontWeight: 700 }}
              >
                <option value="pending">⏳ Menunggu Persetujuan ({kpi.pendingMutationsCount})</option>
                <option value="approved">✅ Disetujui (Siap Kirim)</option>
                <option value="shipped">🚚 Dalam Perjalanan</option>
                <option value="received">🏁 Selesai Diterima</option>
                <option value="rejected">❌ Ditolak</option>
                <option value="all">🌐 Semua Mutasi ({levelMutations.length})</option>
              </select>
              <div className="kanvas-search-box" style={{ minWidth: '200px' }}>
                <span className="kanvas-search-icon">🔍</span>
                <input
                  type="text"
                  className="kanvas-search-input"
                  placeholder="Cari No. Mutasi atau nama sekolah..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setDirectDraftItems([]);
                setDirectFromSchool('');
                setDirectToSchool('');
                setShowDirectMutationModal(true);
              }}
              className="btn-action-sm btn-complete"
            >
              + Buat Instruksi Mutasi Langsung
            </button>
          </div>

          <div className="kanvas-table-wrap">
            <table className="kanvas-table">
              <thead>
                <tr>
                  <th>No. Mutasi &amp; Waktu</th>
                  <th>Sekolah Pengirim → Penerima</th>
                  <th>Rincian Barang</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'center' }}>Keputusan Koordinator</th>
                </tr>
              </thead>
              <tbody>
                {filteredMutations.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '44px', color: '#64748b' }}>
                      📭 Tidak ada data mutasi untuk filter ini.
                    </td>
                  </tr>
                ) : (
                  filteredMutations.map((mut) => (
                    <tr key={mut.id}>
                      <td>
                        <div style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0F2C59' }}>{mut.id}</div>
                        <div style={{ fontSize: '0.73rem', color: '#64748b' }}>
                          {new Date(mut.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: '#475569' }}>Pengaju: {mut.requestedBy || '-'}</div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 700, color: '#b45309' }}>Dari: {mut.fromSchoolName}</div>
                        <div style={{ fontWeight: 700, color: '#059669', marginTop: '2px' }}>Ke: {mut.toSchoolName}</div>
                        {mut.notes && <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '2px' }}>Catatan: {mut.notes}</div>}
                      </td>
                      <td>
                        <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '0.8rem' }}>
                          {mut.items.map((it, idx) => (
                            <li key={idx}>
                              <strong>{it.name}</strong> ({it.size || 'STANDAR'}) × <strong>{it.quantity} pcs</strong>
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td>
                        <span className={`status-pill ${mut.status === 'received' ? 'status-completed' : mut.status === 'pending' ? 'status-submitted' : mut.status === 'rejected' || mut.status === 'cancelled' ? 'status-cancelled' : 'status-processing'}`}>
                          {mut.status === 'pending'
                            ? '⏳ Menunggu Persetujuan'
                            : mut.status === 'approved'
                              ? '✅ Disetujui (Siap Kirim)'
                              : mut.status === 'shipped'
                                ? '🚚 Dalam Perjalanan'
                                : mut.status === 'received'
                                  ? '🏁 Selesai Diterima'
                                  : mut.status === 'rejected'
                                    ? '❌ Ditolak'
                                    : '🚫 Dibatalkan'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {mut.status === 'pending' ? (
                          <div style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' }}>
                            <button
                              type="button"
                              disabled={busyMutationId === mut.id}
                              onClick={() => handleApproveMutation(mut)}
                              className="btn-action-sm btn-ready"
                            >
                              ✅ Setujui
                            </button>
                            <button
                              type="button"
                              disabled={busyMutationId === mut.id}
                              onClick={() => handleRejectMutation(mut)}
                              className="btn-action-sm btn-delete-admin"
                            >
                              ❌ Tolak
                            </button>
                          </div>
                        ) : (
                          <span style={{ fontSize: '0.74rem', color: '#64748b' }}>
                            {mut.approvedBy || '-'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          SECTION 4: STOK & RETUR AKHIR SE-JENJANG
      ====================================================================== */}
      {section === 'stok' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div className="kanvas-table-wrap">
            <div style={{ padding: '14px 16px', borderBottom: '1px solid #e2e8f0', fontWeight: 800, color: '#0F2C59' }}>
              🏬 Saldo Stok Setiap Unit Sekolah — Target Akhir Periode = 0 (CLEAR)
            </div>
            <table className="kanvas-table">
              <thead>
                <tr>
                  <th>Unit Sekolah</th>
                  <th style={{ textAlign: 'center' }}>Masuk Koperasi</th>
                  <th style={{ textAlign: 'center' }}>Mutasi (+/−)</th>
                  <th style={{ textAlign: 'center' }}>Keluar Kanvas</th>
                  <th style={{ textAlign: 'center' }}>Retur Koperasi</th>
                  <th style={{ textAlign: 'center' }}>Sisa Stok Fisik</th>
                  <th style={{ textAlign: 'center' }}>Detail Ukuran</th>
                </tr>
              </thead>
              <tbody>
                {schoolSummaries.map((s) => {
                  const isExp = expandedSchool === s.schoolName;
                  return (
                    <>
                      <tr key={s.schoolName}>
                        <td style={{ fontWeight: 700, color: '#0F2C59' }}>{s.schoolName}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700 }}>{s.inKopkarTotal}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700, color: '#0284c7' }}>+{s.inMutationTotal} / −{s.outMutationTotal}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700, color: '#059669' }}>−{s.outKanvasTotal}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700, color: '#475569' }}>−{s.outReturnTotal}</td>
                        <td style={{ textAlign: 'center' }}>
                          <span className={`status-pill ${s.physicalBalanceTotal === 0 ? 'status-completed' : 'status-submitted'}`}>
                            {s.physicalBalanceTotal === 0 ? '✅ CLEAR (0)' : `${s.physicalBalanceTotal} pcs`}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            onClick={() => setExpandedSchool(isExp ? null : s.schoolName)}
                            className="btn-action-sm"
                            style={{ background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1' }}
                          >
                            {isExp ? 'Tutup ▲' : `Rincian (${s.items.length}) ▼`}
                          </button>
                        </td>
                      </tr>
                      {isExp && (
                        <tr key={`${s.schoolName}-exp`}>
                          <td colSpan={7} style={{ background: '#f8fafc', padding: '12px 18px' }}>
                            {s.items.length === 0 ? (
                              <span style={{ fontSize: '0.8rem', color: '#64748b' }}>Belum ada pergerakan stok.</span>
                            ) : (
                              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', background: '#fff', border: '1px solid #e2e8f0' }}>
                                <thead>
                                  <tr style={{ background: '#f1f5f9' }}>
                                    <th style={{ padding: '6px 8px', textAlign: 'left' }}>Seragam</th>
                                    <th style={{ padding: '6px 8px', textAlign: 'center' }}>Ukuran</th>
                                    <th style={{ padding: '6px 8px', textAlign: 'center' }}>Masuk</th>
                                    <th style={{ padding: '6px 8px', textAlign: 'center' }}>Mutasi</th>
                                    <th style={{ padding: '6px 8px', textAlign: 'center' }}>Kanvas</th>
                                    <th style={{ padding: '6px 8px', textAlign: 'center' }}>Retur</th>
                                    <th style={{ padding: '6px 8px', textAlign: 'center' }}>Sisa Fisik</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {s.items.map((it) => (
                                    <tr key={it.key} style={{ borderTop: '1px solid #f1f5f9' }}>
                                      <td style={{ padding: '6px 8px', fontWeight: 600 }}>{it.name}</td>
                                      <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 700 }}>{it.size}</td>
                                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>{it.inKopkar}</td>
                                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>+{it.inMutation}/−{it.outMutation}</td>
                                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>−{it.outKanvas}</td>
                                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>−{it.outReturn}</td>
                                      <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 800, color: it.physicalBalance === 0 ? '#059669' : '#b45309' }}>
                                        {it.physicalBalance} pcs
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Daftar Retur & Pengembalian Stok Akhir Jenjang */}
          <div className="kanvas-table-wrap">
            <div style={{ padding: '14px 16px', borderBottom: '1px solid #e2e8f0', fontWeight: 800, color: '#0F2C59' }}>
              ↩️ Pengawalan Retur &amp; Pengembalian Stok Akhir Jenjang {activeCoordLevel} ({levelReturns.length})
            </div>
            <table className="kanvas-table">
              <thead>
                <tr>
                  <th>No. Retur</th>
                  <th>Sekolah</th>
                  <th>Kategori</th>
                  <th style={{ textAlign: 'center' }}>Total Pcs</th>
                  <th>Status Koperasi</th>
                </tr>
              </thead>
              <tbody>
                {levelReturns.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '32px', color: '#64748b' }}>
                      Belum ada pengajuan retur pada jenjang ini.
                    </td>
                  </tr>
                ) : (
                  levelReturns.map((ret) => {
                    const isStokAkhir = ret.return_category === 'stok_akhir' || ret.reason_category === 'Pengembalian Stok Akhir';
                    return (
                      <tr key={ret.id}>
                        <td style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0F2C59' }}>{ret.id}</td>
                        <td style={{ fontWeight: 700 }}>{ret.school_name}</td>
                        <td>
                          {isStokAkhir ? (
                            <span className="status-pill status-submitted">🏁 Retur Stok Akhir</span>
                          ) : (
                            <span className="status-pill status-completed">↩️ {ret.reason_category || 'Reguler'}</span>
                          )}
                        </td>
                        <td style={{ textAlign: 'center', fontWeight: 700 }}>
                          {(ret.items || []).reduce((s, it) => s + (Number(it.quantity) || 0), 0)} pcs
                        </td>
                        <td>
                          <span className={`status-pill ${ret.status === 'koperasi_diterima' ? 'status-completed' : ret.status === 'rejected' ? 'status-cancelled' : 'status-processing'}`}>
                            {ret.status}
                          </span>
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

      {/* =====================================================================
          SECTION 5: MONITORING & AUDIT SERAH TERIMA KANVAS (READ-ONLY + LAZY LOAD TTD)
      ====================================================================== */}
      {section === 'audit' && (
        <div>
          <div className="kanvas-toolbar">
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', flex: 1 }}>
              <select
                value={auditFilter}
                onChange={(e) => setAuditFilter(e.target.value as any)}
                style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem', fontWeight: 700 }}
              >
                <option value="needs_audit">🚩 Perlu Audit — Tanpa Kode ({kpi.auditAlertCount})</option>
                <option value="completed">✅ Semua Selesai Diserahkan ({kpi.kanvasCompletedCount})</option>
                <option value="ready_for_pickup">🎒 Siap Diambil di Sekolah</option>
                <option value="all">🌐 Semua Pesanan Kanvas Jenjang ({kpi.kanvasTotalCount})</option>
              </select>

              <select
                value={auditSchoolFilter}
                onChange={(e) => setAuditSchoolFilter(e.target.value)}
                style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem', fontWeight: 600 }}
              >
                <option value="all">Semua Sekolah ({levelSchools.length})</option>
                {levelSchools.map((s) => (
                  <option key={s.id} value={s.schoolName}>{s.schoolName}</option>
                ))}
              </select>

              <div className="kanvas-search-box" style={{ minWidth: '200px' }}>
                <span className="kanvas-search-icon">🔍</span>
                <input
                  type="text"
                  className="kanvas-search-input"
                  placeholder="Cari No. Order, siswa, sekolah, atau penerima..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="kanvas-table-wrap">
            <table className="kanvas-table">
              <thead>
                <tr>
                  <th>No. Order &amp; Invoice</th>
                  <th>Siswa &amp; Sekolah</th>
                  <th>Verifikasi Serah Terima</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'center' }}>Bukti TTD</th>
                </tr>
              </thead>
              <tbody>
                {filteredAuditOrders.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '44px', color: '#64748b' }}>
                      {auditFilter === 'needs_audit'
                        ? '✅ Tidak ada transaksi bendera kuning (Tanpa Kode) di jenjang ini.'
                        : '📭 Tidak ada pesanan Kanvas yang cocok dengan filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredAuditOrders.map((po) => (
                    <tr key={po.id}>
                      <td>
                        <div style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0F2C59' }}>{po.id}</div>
                        <div style={{ fontSize: '0.73rem', color: '#475569' }}>{po.invoice_number || `INV-${po.id}`}</div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 700 }}>{po.student_name || '-'} ({po.student_class || '-'})</div>
                        <div style={{ fontSize: '0.75rem', color: '#0369a1', fontWeight: 600 }}>{po.school_name}</div>
                      </td>
                      <td>
                        {po.needs_audit ? (
                          <div style={{ fontSize: '0.76rem', color: '#92400e' }}>
                            <span style={{ background: '#fef3c7', border: '1px solid #fcd34d', padding: '2px 7px', borderRadius: '999px', fontWeight: 800 }}>
                              🚩 Tanpa Kode (Perlu Audit)
                            </span>
                            <div style={{ marginTop: '3px' }}>
                              Penerima: <strong>{po.handover_recipient_name || '-'}</strong> ({po.handover_recipient_relation || '-'})
                            </div>
                            {po.handover_override_reason && (
                              <div style={{ fontStyle: 'italic' }}>Alasan: "{po.handover_override_reason}"</div>
                            )}
                          </div>
                        ) : po.handover_mode === 'pin' ? (
                          <div style={{ fontSize: '0.76rem', color: '#065f46' }}>
                            <span style={{ background: '#dcfce7', padding: '2px 7px', borderRadius: '999px', fontWeight: 700 }}>
                              🔐 PIN 4 Digit Terverifikasi
                            </span>
                            <div style={{ marginTop: '3px' }}>Penerima: {po.handover_recipient_name || '-'}</div>
                          </div>
                        ) : (
                          <span style={{ fontSize: '0.76rem', color: '#64748b' }}>Belum diserahterimakan</span>
                        )}
                      </td>
                      <td>
                        <span className={`status-pill ${po.status === 'completed' ? 'status-completed' : po.status === 'ready_for_pickup' ? 'status-ready_for_pickup' : 'status-submitted'}`}>
                          {po.status}
                        </span>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {po.status === 'completed' ? (
                          <button
                            type="button"
                            onClick={() => handleInspectAuditOrder(po)}
                            className="btn-action-sm btn-verify"
                          >
                            ✍️ Periksa Bukti TTD
                          </button>
                        ) : (
                          <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>-</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: PERIKSA BUKTI TANDA TANGAN AUDIT (LAZY LOAD)
      ====================================================================== */}
      {inspectingAuditOrder && (
        <div className="kanvas-modal-overlay" onClick={() => setInspectingAuditOrder(null)}>
          <div className="kanvas-modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="kanvas-modal-header">
              <div>
                <span style={{ fontSize: '0.73rem', fontWeight: 700, color: '#0369a1', textTransform: 'uppercase' }}>
                  Audit Bukti Serah Terima Kanvas
                </span>
                <h3 className="kanvas-modal-title">#{inspectingAuditOrder.id} — {inspectingAuditOrder.student_name}</h3>
              </div>
              <button className="kanvas-modal-close" onClick={() => setInspectingAuditOrder(null)}>✕</button>
            </div>

            <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '10px', fontSize: '0.82rem', marginBottom: '14px', lineHeight: 1.5 }}>
              <div>Sekolah: <strong>{inspectingAuditOrder.school_name}</strong></div>
              <div>No. Invoice: <strong>{inspectingAuditOrder.invoice_number || `INV-${inspectingAuditOrder.id}`}</strong></div>
              <div>Diserahkan Oleh: <strong>{inspectingAuditOrder.completed_by || '-'}</strong></div>
              <div>Penerima: <strong>{inspectingAuditOrder.handover_recipient_name || '-'}</strong> ({inspectingAuditOrder.handover_recipient_relation || '-'})</div>
              {inspectingAuditOrder.needs_audit && (
                <div style={{ color: '#b45309', fontWeight: 700, marginTop: '4px' }}>
                  🚩 Jalur Tanpa Kode — Alasan: "{inspectingAuditOrder.handover_override_reason || '-'}"
                </div>
              )}
            </div>

            <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '14px', borderRadius: '12px', textAlign: 'center', marginBottom: '14px' }}>
              {auditSignature ? (
                <div>
                  <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#065f46', marginBottom: '8px' }}>
                    Tanda Tangan Digital Penerima (Vektor SVG):
                  </div>
                  <div
                    style={{ background: '#fff', border: '1px solid #d1fae5', borderRadius: '8px', padding: '10px', maxWidth: '320px', margin: '0 auto' }}
                    dangerouslySetInnerHTML={{ __html: auditSignature.signature_svg }}
                  />
                  <div style={{ fontSize: '0.74rem', color: '#475569', marginTop: '6px' }}>
                    {auditSignature.signer_name} • {auditSignature.signed_at ? new Date(auditSignature.signed_at).toLocaleString('id-ID') : '-'}
                  </div>
                </div>
              ) : (
                <div>
                  <button
                    type="button"
                    disabled={isLoadingAuditSig}
                    onClick={() => handleLoadAuditSignature(inspectingAuditOrder.id)}
                    className="btn-action-sm btn-ready"
                  >
                    {isLoadingAuditSig ? '⏳ Memuat TTD...' : '✍️ Muat Bukti Tanda Tangan (Lazy Load)'}
                  </button>
                  {auditSigError && <div style={{ marginTop: '8px', fontSize: '0.76rem', color: '#b91c1c' }}>{auditSigError}</div>}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button onClick={() => setInspectingAuditOrder(null)} className="btn-action-sm" style={{ background: '#e2e8f0', color: '#475569' }}>
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: BUAT INSTRUKSI MUTASI LANGSUNG OLEH KOORDINATOR
      ====================================================================== */}
      {showDirectMutationModal && (
        <div className="kanvas-modal-overlay" onClick={() => !isCreatingDirectMut && setShowDirectMutationModal(false)}>
          <div className="kanvas-modal-box" style={{ maxWidth: '680px' }} onClick={(e) => e.stopPropagation()}>
            <div className="kanvas-modal-header">
              <div>
                <span style={{ fontSize: '0.73rem', fontWeight: 700, color: '#0284c7', textTransform: 'uppercase' }}>
                  Instruksi Koordinator Jenjang {activeCoordLevel}
                </span>
                <h3 className="kanvas-modal-title">Buat Instruksi Mutasi Antar Sekolah</h3>
              </div>
              <button className="kanvas-modal-close" onClick={() => setShowDirectMutationModal(false)}>✕</button>
            </div>

            <form onSubmit={handleSubmitDirectMutation} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px' }}>Sekolah Asal (Pengirim): *</label>
                  <select
                    value={directFromSchool}
                    onChange={(e) => {
                      setDirectFromSchool(e.target.value);
                      setDirectDraftItems([]);
                      setDirectSelectedItemKey('');
                    }}
                    required
                    style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.83rem' }}
                  >
                    <option value="">-- Pilih Sekolah Pengirim --</option>
                    {levelSchools.map((s) => (
                      <option key={s.id} value={s.schoolName}>{s.schoolName}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px' }}>Sekolah Tujuan (Penerima): *</label>
                  <select
                    value={directToSchool}
                    onChange={(e) => setDirectToSchool(e.target.value)}
                    required
                    style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.83rem' }}
                  >
                    <option value="">-- Pilih Sekolah Penerima --</option>
                    {levelSchools
                      .filter((s) => !isSchoolMatch(s.schoolName, directFromSchool))
                      .map((s) => (
                        <option key={s.id} value={s.schoolName}>{s.schoolName}</option>
                      ))}
                  </select>
                </div>
              </div>

              <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0F2C59', marginBottom: '8px' }}>
                  Pilih Barang dari Stok Tersedia Sekolah Pengirim:
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <select
                    value={directSelectedItemKey}
                    onChange={(e) => setDirectSelectedItemKey(e.target.value)}
                    disabled={!directFromSchool}
                    style={{ flex: '1 1 250px', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
                  >
                    <option value="">
                      {directFromSchool
                        ? `-- Pilih Seragam (${directAvailableItems.length} item tersedia) --`
                        : '-- Pilih Sekolah Pengirim dahulu --'}
                    </option>
                    {directAvailableItems.map((it) => (
                      <option key={it.key} value={it.key}>
                        {it.name} ({it.size}) — Sisa: {it.availableBalance} pcs
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={directSelectedQty}
                    onChange={(e) => setDirectSelectedQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    style={{ width: '75px', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', textAlign: 'center' }}
                  />
                  <button type="button" onClick={handleAddDirectItem} disabled={!directSelectedItemKey} className="btn-action-sm btn-verify">
                    + Tambah
                  </button>
                </div>

                {directDraftItems.length > 0 && (
                  <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {directDraftItems.map((it, idx) => (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', background: '#fff', padding: '6px 10px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                        <span><strong>{it.name}</strong> ({it.size}) × <strong>{it.quantity} pcs</strong></span>
                        <button type="button" onClick={() => setDirectDraftItems((prev) => prev.filter((_, i) => i !== idx))} style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontWeight: 700 }}>✕</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px' }}>Catatan Instruksi:</label>
                <input
                  type="text"
                  placeholder="Contoh: Pemerataan stok ukuran M"
                  value={directNotes}
                  onChange={(e) => setDirectNotes(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.83rem', boxSizing: 'border-box' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" onClick={() => setShowDirectMutationModal(false)} className="btn-action-sm" style={{ background: '#e2e8f0', color: '#475569' }}>Batal</button>
                <button type="submit" disabled={isCreatingDirectMut || directDraftItems.length === 0} className="btn-action-sm btn-complete">
                  {isCreatingDirectMut ? '⏳ Menyimpan...' : '✅ Terbitkan & Setujui Mutasi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
