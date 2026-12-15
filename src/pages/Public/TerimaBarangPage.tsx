import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { verifyOrderQrToken, getSchoolDefaultPin } from '../../utils/orderQrToken';
import { resolveAcademicYear } from '../../utils/academicYear';
import { resolveItemUnit } from '../../utils/formatUnit';
import { findMatchingOrderLine, getOrderLineKey } from '../../utils/orderItemMatch';

interface QrOrderItem {
  productId?: string;
  name: string;
  type: string;
  size?: string;
  quantity: number;
}

interface QrShippedItem {
  productId?: string;
  name: string;
  type: string;
  size?: string;
  shippedQty: number;
  kopkarQty?: number;
  vendorQty?: number;
}

interface QrReceivedItem {
  productId?: string;
  name: string;
  type: string;
  size?: string;
  receivedQty: number;
  missingQty?: number;
}

interface OrderQrSummary {
  id: string;
  school_name: string;
  academic_year: string;
  status: string;
  total_items: number;
  created_at?: string;
  items?: QrOrderItem[];
  shipping_info?: {
    shippedAtDate?: string;
    shippedAtTime?: string;
    courierNotes?: string;
    shippedBy?: string;
    source?: string;
    shippedItems?: QrShippedItem[];
  };
  receive_info?: {
    receivedAt: string;
    receivedBy: string;
    notes?: string | null;
    receivedVia?: string;
    isChecked?: boolean;
    isPartial?: boolean;
    receivedItems?: QrReceivedItem[];
  };
  has_custom_pin?: boolean;
}

interface ChecklistRow {
  key: string;
  productId?: string;
  name: string;
  type: string;
  size?: string;
  expectedQty: number;
  previousReceivedQty: number;
  remainingQty: number;
  unit: string;
}

export const TerimaBarangPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const orderId = searchParams.get('id') || searchParams.get('i') || '';
  const token = searchParams.get('token') || searchParams.get('t') || '';

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [order, setOrder] = useState<OrderQrSummary | null>(null);

  // Per-item checklist states: map key -> qty diterima sekarang
  const [receivedQtyMap, setReceivedQtyMap] = useState<Record<string, number>>({});
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});

  // Form states
  const [recipientName, setRecipientName] = useState('');
  const [recipientRole, setRecipientRole] = useState('Staf TU');
  const [schoolPin, setSchoolPin] = useState('');
  const [notes, setNotes] = useState('');
  const [isDeclaredChecked, setIsDeclaredChecked] = useState(true);

  useEffect(() => {
    let active = true;

    const loadOrderData = async () => {
      setLoading(true);
      setErrorMsg('');

      if (!orderId || !token) {
        if (active) {
          setErrorMsg('Link tidak lengkap. Silakan scan ulang QR Code yang tertera pada lembar Surat Jalan fisik.');
          setLoading(false);
        }
        return;
      }

      const isTokenValid = verifyOrderQrToken(orderId, token);
      if (!isTokenValid) {
        if (active) {
          setErrorMsg('Kode token keamanan tidak valid. Pastikan Anda men-scan QR Code langsung dari Surat Jalan resmi Koperasi BPK PENABUR.');
          setLoading(false);
        }
        return;
      }

      try {
        const { data: rpcData, error: rpcErr } = await supabase.rpc('get_order_for_qr_receive', {
          p_order_id: orderId,
          p_token: token,
        });

        if (!active) return;

        if (!rpcErr && rpcData?.success) {
          setOrder(rpcData as OrderQrSummary);
          setLoading(false);
          return;
        }

        // Fallback: query tabel orders langsung (jika user punya session atau RPC belum di-apply)
        const { data: directData, error: directErr } = await supabase
          .from('orders')
          .select('id, school_name, academic_year, status, created_at, shipping_info, receive_info, order_items(product_id, name, type, size, quantity)')
          .eq('id', orderId)
          .maybeSingle();

        if (!active) return;

        if (directErr || !directData) {
          setErrorMsg(rpcErr?.message || directErr?.message || 'Pesanan tidak ditemukan di database AKSARA.');
        } else {
          const mappedItems: QrOrderItem[] = (directData.order_items || []).map((it: any) => ({
            productId: it.product_id,
            name: it.name,
            type: it.type,
            size: it.size,
            quantity: Number(it.quantity) || 0,
          }));
          const totalQty = mappedItems.reduce((sum, it) => sum + it.quantity, 0);

          setOrder({
            id: directData.id,
            school_name: directData.school_name,
            academic_year: directData.academic_year,
            status: directData.status,
            total_items: totalQty,
            created_at: directData.created_at,
            items: mappedItems,
            shipping_info: directData.shipping_info,
            receive_info: directData.receive_info,
            has_custom_pin: false,
          });
        }
      } catch (err: unknown) {
        if (active) {
          const msg = err instanceof Error ? err.message : String(err);
          setErrorMsg('Gagal memuat data surat jalan: ' + msg);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    loadOrderData();
    return () => {
      active = false;
    };
  }, [orderId, token]);

  // Bangun daftar baris item yang dikirim + sisa yang harus diceklis
  const checklistRows: ChecklistRow[] = useMemo(() => {
    if (!order) return [];
    const shippedItems = order.shipping_info?.shippedItems || [];
    const baseItems = order.items || [];
    const prevReceivedList = order.receive_info?.receivedItems || [];

    const sourceRows: { productId?: string; name: string; type: string; size?: string; expectedQty: number }[] = [];

    if (shippedItems.length > 0) {
      shippedItems.forEach((si) => {
        if ((si.shippedQty || 0) > 0) {
          sourceRows.push({
            productId: si.productId,
            name: si.name,
            type: si.type,
            size: si.size,
            expectedQty: Number(si.shippedQty) || 0,
          });
        }
      });
    } else {
      baseItems.forEach((it) => {
        if ((it.quantity || 0) > 0) {
          sourceRows.push({
            productId: it.productId,
            name: it.name,
            type: it.type,
            size: it.size,
            expectedQty: Number(it.quantity) || 0,
          });
        }
      });
    }

    return sourceRows.map((row) => {
      const key = getOrderLineKey(row);
      const prev = findMatchingOrderLine(prevReceivedList, row)?.receivedQty || 0;
      const remaining = Math.max(0, row.expectedQty - prev);
      return {
        key,
        productId: row.productId,
        name: row.name,
        type: row.type,
        size: row.size,
        expectedQty: row.expectedQty,
        previousReceivedQty: prev,
        remainingQty: remaining,
        unit: resolveItemUnit(row, row.expectedQty),
      };
    });
  }, [order]);

  // Inisialisasi ceklis default sesuai qty kirim saat data order masuk
  useEffect(() => {
    if (checklistRows.length === 0) return;
    const initQty: Record<string, number> = {};
    const initChk: Record<string, boolean> = {};
    checklistRows.forEach((r) => {
      initQty[r.key] = r.remainingQty;
      initChk[r.key] = r.remainingQty > 0;
    });
    setReceivedQtyMap(initQty);
    setCheckedMap(initChk);
  }, [checklistRows]);

  const activeRows = useMemo(
    () => checklistRows.filter((r) => r.remainingQty > 0),
    [checklistRows]
  );

  const isPartialResult = useMemo(() => {
    if (activeRows.length === 0) return false;
    return activeRows.some((r) => {
      const currentInput = receivedQtyMap[r.key] ?? r.remainingQty;
      const isRowChecked = checkedMap[r.key] ?? true;
      return !isRowChecked || currentInput < r.remainingQty;
    });
  }, [activeRows, receivedQtyMap, checkedMap]);

  const handleToggleRow = (row: ChecklistRow, checked: boolean) => {
    setCheckedMap((prev) => ({ ...prev, [row.key]: checked }));
    setReceivedQtyMap((prev) => ({
      ...prev,
      [row.key]: checked ? row.remainingQty : 0,
    }));
  };

  const handleChangeRowQty = (row: ChecklistRow, rawVal: string) => {
    const parsed = Math.max(0, Math.min(row.remainingQty, parseInt(rawVal, 10) || 0));
    setReceivedQtyMap((prev) => ({ ...prev, [row.key]: parsed }));
    setCheckedMap((prev) => ({ ...prev, [row.key]: parsed > 0 }));
  };

  const handleCheckAll = () => {
    const nextQty: Record<string, number> = {};
    const nextChk: Record<string, boolean> = {};
    activeRows.forEach((r) => {
      nextQty[r.key] = r.remainingQty;
      nextChk[r.key] = true;
    });
    setReceivedQtyMap((prev) => ({ ...prev, ...nextQty }));
    setCheckedMap((prev) => ({ ...prev, ...nextChk }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;

    if (order.status !== 'shipped') {
      setErrorMsg('Pesanan ini belum berstatus Sedang Dikirim (shipped). Minta Koperasi klik "Konfirmasi Kirim" terlebih dahulu.');
      return;
    }

    const cleanName = recipientName.trim();
    if (!cleanName) {
      setErrorMsg('Nama lengkap penerima wajib diisi.');
      return;
    }

    if (!isDeclaredChecked) {
      setErrorMsg('Mohon centang pernyataan bahwa fisik barang telah diperiksa.');
      return;
    }

    const expectedDefaultPin = getSchoolDefaultPin(order.school_name);
    const cleanPin = schoolPin.trim();

    if (!cleanPin) {
      setErrorMsg('PIN Sekolah (4 digit) wajib diisi untuk verifikasi sah dari pihak sekolah.');
      return;
    }

    if (!order.has_custom_pin && cleanPin !== expectedDefaultPin) {
      setErrorMsg('PIN Sekolah tidak sesuai. Silakan cek PIN Sekolah Anda ke PIC Sekolah / Koperasi.');
      return;
    }

    // Susun data item yang diterima
    const receivedItemsPayload: QrReceivedItem[] = checklistRows.map((row) => {
      const inputNow = row.remainingQty > 0
        ? (checkedMap[row.key] ? (receivedQtyMap[row.key] ?? row.remainingQty) : 0)
        : 0;
      const totalReceived = row.previousReceivedQty + inputNow;
      return {
        productId: row.productId,
        name: row.name,
        type: row.type,
        size: row.size,
        receivedQty: totalReceived,
        missingQty: Math.max(0, row.expectedQty - totalReceived),
      };
    });

    const hasMissing = receivedItemsPayload.some((it) => (it.missingQty || 0) > 0);

    setSubmitting(true);
    setErrorMsg('');

    const fullRecipientTitle = recipientRole ? `${cleanName} (${recipientRole})` : cleanName;

    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('receive_order_via_qr', {
        p_order_id: order.id,
        p_token: token,
        p_recipient_name: fullRecipientTitle,
        p_notes: notes.trim() || null,
        p_school_pin: cleanPin || null,
        p_received_items: receivedItemsPayload,
        p_is_partial: hasMissing,
      });

      if (!rpcErr && rpcRes) {
        if (!rpcRes.success) {
          throw new Error(rpcRes.error || 'Gagal konfirmasi penerimaan barang.');
        }
        setSuccessMsg(
          hasMissing
            ? `Penerimaan SEBAGIAN untuk pesanan ${order.id} telah dicatat. Selisih barang otomatis dilaporkan ke Koperasi.`
            : `Pesanan ${order.id} berhasil dicatat sebagai DITERIMA LENGKAP di sistem AKSARA. Terima kasih!`
        );
        setOrder((prev) =>
          prev
            ? {
                ...prev,
                status: hasMissing ? 'shipped' : 'received',
                receive_info: rpcRes.receive_info,
              }
            : null
        );
        return;
      }

      // Fallback direct update jika RPC belum dijalankan atau signature lama
      const receivePayload = {
        receivedAt: new Date().toISOString(),
        receivedBy: fullRecipientTitle,
        receivedVia: 'qr_scan_surat_jalan',
        isChecked: true,
        isPartial: hasMissing,
        receivedItems: receivedItemsPayload,
        notes: notes.trim() || null,
      };

      const updateFields: Record<string, any> = {
        receive_info: receivePayload,
      };
      if (!hasMissing) {
        updateFields.status = 'received';
      }

      const { error: updateErr } = await supabase
        .from('orders')
        .update(updateFields)
        .eq('id', order.id);

      if (updateErr) {
        throw updateErr;
      }

      setSuccessMsg(
        hasMissing
          ? `Penerimaan SEBAGIAN untuk pesanan ${order.id} telah dicatat. Selisih barang dilaporkan ke Koperasi.`
          : `Pesanan ${order.id} berhasil dicatat sebagai DITERIMA LENGKAP di sistem AKSARA. Terima kasih!`
      );
      setOrder((prev) =>
        prev
          ? {
              ...prev,
              status: hasMissing ? 'shipped' : 'received',
              receive_info: receivePayload,
            }
          : null
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(`Gagal memproses penerimaan: ${msg}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#0f172a',
        color: '#f8fafc',
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '16px 12px 40px 12px',
      }}
    >
      {/* BRANDING HEADER */}
      <div
        style={{
          width: '100%',
          maxWidth: '520px',
          textAlign: 'center',
          marginBottom: '16px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '6px',
        }}
      >
        <div
          style={{
            width: '52px',
            height: '52px',
            borderRadius: '12px',
            background: 'linear-gradient(135deg, #1e3a8a, #0284c7)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '1.6rem',
            boxShadow: '0 4px 12px rgba(2, 132, 199, 0.3)',
          }}
        >
          📦
        </div>
        <h1 style={{ margin: '4px 0 0 0', fontSize: '1.25rem', fontWeight: 800, color: '#f8fafc' }}>
          Ceklis &amp; Tanda Terima Barang
        </h1>
        <p style={{ margin: 0, fontSize: '0.8rem', color: '#94a3b8' }}>
          Koperasi Konsumen Karyawan BPK PENABUR Jakarta
        </p>
      </div>

      <div
        style={{
          width: '100%',
          maxWidth: '520px',
          background: '#1e293b',
          borderRadius: '16px',
          border: '1px solid rgba(71, 85, 105, 0.5)',
          padding: '20px 16px',
          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.4)',
        }}
      >
        {loading && (
          <div style={{ textAlign: 'center', padding: '36px 16px', color: '#94a3b8' }}>
            <div style={{ fontSize: '2rem', marginBottom: '8px' }}>⏳</div>
            <div style={{ fontSize: '0.9rem', fontWeight: 600 }}>Memverifikasi Surat Jalan...</div>
          </div>
        )}

        {!loading && errorMsg && !order && (
          <div
            style={{
              padding: '16px',
              borderRadius: '12px',
              background: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              color: '#fca5a5',
              fontSize: '0.85rem',
              lineHeight: 1.5,
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: '1.8rem', marginBottom: '6px' }}>⚠️</div>
            <strong>Akses Gagal:</strong>
            <p style={{ margin: '6px 0 0 0' }}>{errorMsg}</p>
          </div>
        )}

        {!loading && order && (
          <div>
            {/* KARTU RINGKASAN SURAT JALAN */}
            <div
              style={{
                background: 'rgba(15, 23, 42, 0.65)',
                border: '1px solid rgba(71, 85, 105, 0.4)',
                borderRadius: '12px',
                padding: '14px',
                marginBottom: '16px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  marginBottom: '10px',
                  borderBottom: '1px solid rgba(71, 85, 105, 0.4)',
                  paddingBottom: '8px',
                }}
              >
                <div>
                  <div style={{ fontSize: '0.72rem', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                    No. Pesanan / Surat Jalan
                  </div>
                  <div style={{ fontSize: '1.05rem', fontWeight: 700, color: '#38bdf8' }}>{order.id}</div>
                </div>
                <span
                  style={{
                    padding: '3px 8px',
                    borderRadius: '999px',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    background:
                      order.status === 'received'
                        ? 'rgba(16, 185, 129, 0.2)'
                        : order.status === 'shipped'
                        ? 'rgba(56, 189, 248, 0.2)'
                        : 'rgba(245, 158, 11, 0.2)',
                    color:
                      order.status === 'received'
                        ? '#6ee7b7'
                        : order.status === 'shipped'
                        ? '#7dd3fc'
                        : '#fde68a',
                  }}
                >
                  {order.status === 'received'
                    ? '✅ Selesai Diterima'
                    : order.status === 'shipped'
                    ? '🚚 Dalam Pengiriman'
                    : order.status === 'approved'
                    ? '⏳ Menunggu Konfirmasi Kirim'
                    : order.status}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '6px', fontSize: '0.82rem' }}>
                <div>
                  <span style={{ color: '#94a3b8' }}>Tujuan Sekolah:</span>{' '}
                  <strong style={{ color: '#f8fafc' }}>{order.school_name}</strong>
                </div>
                <div>
                  <span style={{ color: '#94a3b8' }}>Tahun Ajaran:</span>{' '}
                  <strong style={{ color: '#cbd5e1' }}>{resolveAcademicYear(order.academic_year)}</strong>
                </div>
                {order.total_items > 0 && (
                  <div>
                    <span style={{ color: '#94a3b8' }}>Total Muatan:</span>{' '}
                    <strong style={{ color: '#a7f3d0' }}>{order.total_items.toLocaleString('id-ID')} Pcs</strong>
                  </div>
                )}
                {order.shipping_info?.courierNotes && (
                  <div>
                    <span style={{ color: '#94a3b8' }}>Ekspedisi/Kurir:</span>{' '}
                    <span style={{ color: '#e2e8f0' }}>{order.shipping_info.courierNotes}</span>
                  </div>
                )}
              </div>
            </div>

            {/* KONDISI 1: JIKA SUDAH SELESAI DITERIMA */}
            {order.status === 'received' && (
              <div
                style={{
                  background: 'rgba(16, 185, 129, 0.12)',
                  border: '1px solid rgba(16, 185, 129, 0.4)',
                  borderRadius: '12px',
                  padding: '16px',
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: '2.2rem', marginBottom: '6px' }}>🎉</div>
                <h3 style={{ margin: '0 0 6px 0', fontSize: '1.05rem', color: '#6ee7b7' }}>
                  Surat Jalan Sudah Selesai Diterima
                </h3>
                <p style={{ margin: '0 0 12px 0', fontSize: '0.82rem', color: '#cbd5e1', lineHeight: 1.4 }}>
                  Barang telah diterima dan tercatat permanen di sistem AKSARA Koperasi.
                </p>

                {order.receive_info && (
                  <div
                    style={{
                      background: 'rgba(15, 23, 42, 0.6)',
                      borderRadius: '8px',
                      padding: '10px',
                      fontSize: '0.78rem',
                      textAlign: 'left',
                      color: '#94a3b8',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                    }}
                  >
                    <div>
                      Diterima Oleh:{' '}
                      <strong style={{ color: '#f8fafc' }}>{order.receive_info.receivedBy || '-'}</strong>
                    </div>
                    <div>
                      Waktu Terima:{' '}
                      <strong style={{ color: '#f8fafc' }}>
                        {order.receive_info.receivedAt
                          ? new Date(order.receive_info.receivedAt).toLocaleString('id-ID', {
                              dateStyle: 'full',
                              timeStyle: 'short',
                            })
                          : '-'}
                      </strong>
                    </div>
                    {order.receive_info.notes && (
                      <div>
                        Catatan:{' '}
                        <span style={{ color: '#e2e8f0', fontStyle: 'italic' }}>
                          "{order.receive_info.notes}"
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {checklistRows.length > 0 && (
                  <div style={{ marginTop: '12px', textAlign: 'left' }}>
                    <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#a7f3d0', marginBottom: '6px' }}>
                      Rincian Barang Diterima:
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      {checklistRows.map((row) => (
                        <div
                          key={row.key}
                          style={{
                            fontSize: '0.78rem',
                            background: 'rgba(15, 23, 42, 0.5)',
                            padding: '6px 8px',
                            borderRadius: '6px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: '8px',
                          }}
                        >
                          <span>
                            ✅ {row.name} {row.size ? `[${row.size}]` : ''}
                          </span>
                          <strong style={{ color: '#6ee7b7', whiteSpace: 'nowrap' }}>
                            {row.expectedQty} {row.unit}
                          </strong>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* KONDISI 2: CEKLIS BARANG & FORM KONFIRMASI */}
            {order.status !== 'received' && (
              <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {order.status !== 'shipped' && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: 'rgba(245, 158, 11, 0.15)',
                      border: '1px solid rgba(245, 158, 11, 0.35)',
                      color: '#fde68a',
                      fontSize: '0.8rem',
                      lineHeight: 1.4,
                    }}
                  >
                    ⏳ <strong>Belum Dikonfirmasi Kirim:</strong> Surat Jalan sudah dicetak, namun status pesanan masih{' '}
                    <strong>{order.status}</strong>. Minta staf Koperasi klik <em>"Konfirmasi Kirim"</em> agar penerimaan dapat disahkan.
                  </div>
                )}

                {/* DAFTAR BARANG YANG DIPESAN + CEKLISAN */}
                <div
                  style={{
                    background: 'rgba(15, 23, 42, 0.6)',
                    border: '1px solid rgba(71, 85, 105, 0.45)',
                    borderRadius: '12px',
                    padding: '12px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px',
                      marginBottom: '10px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#e2e8f0' }}>
                      📋 Ceklis Barang Diterima ({activeRows.length} item)
                    </div>
                    {activeRows.length > 0 && (
                      <button
                        type="button"
                        onClick={handleCheckAll}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '6px',
                          border: '1px solid rgba(16, 185, 129, 0.5)',
                          background: 'rgba(16, 185, 129, 0.15)',
                          color: '#6ee7b7',
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        ✓ Ceklis Semua Sesuai
                      </button>
                    )}
                  </div>

                  {checklistRows.length === 0 ? (
                    <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                      Rincian item belum tersedia.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {checklistRows.map((row) => {
                        const isDoneEarlier = row.remainingQty === 0;
                        const isRowChecked = checkedMap[row.key] ?? true;
                        const currentVal = receivedQtyMap[row.key] ?? row.remainingQty;
                        const isShort = !isDoneEarlier && (!isRowChecked || currentVal < row.remainingQty);

                        return (
                          <div
                            key={row.key}
                            style={{
                              padding: '10px',
                              borderRadius: '8px',
                              background: isDoneEarlier
                                ? 'rgba(16, 185, 129, 0.08)'
                                : isShort
                                ? 'rgba(245, 158, 11, 0.1)'
                                : 'rgba(30, 41, 59, 0.9)',
                              border: isShort
                                ? '1px solid rgba(245, 158, 11, 0.45)'
                                : '1px solid rgba(71, 85, 105, 0.4)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '8px',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                              <input
                                type="checkbox"
                                checked={isDoneEarlier ? true : isRowChecked}
                                disabled={isDoneEarlier}
                                onChange={(e) => handleToggleRow(row, e.target.checked)}
                                style={{
                                  width: '18px',
                                  height: '18px',
                                  marginTop: '2px',
                                  cursor: isDoneEarlier ? 'default' : 'pointer',
                                  accentColor: '#10b981',
                                }}
                              />
                              <div style={{ flex: 1 }}>
                                <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#f8fafc', lineHeight: 1.35 }}>
                                  <span
                                    style={{
                                      display: 'inline-block',
                                      fontSize: '0.68rem',
                                      padding: '1px 6px',
                                      borderRadius: '4px',
                                      background: 'rgba(56, 189, 248, 0.18)',
                                      color: '#7dd3fc',
                                      marginRight: '6px',
                                      textTransform: 'uppercase',
                                    }}
                                  >
                                    {row.type}
                                  </span>
                                  {row.name}
                                  {row.size ? (
                                    <span style={{ color: '#38bdf8', marginLeft: '6px' }}>[{row.size}]</span>
                                  ) : null}
                                </div>
                                <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '3px' }}>
                                  Dikirim: <strong style={{ color: '#e2e8f0' }}>{row.expectedQty} {row.unit}</strong>
                                  {row.previousReceivedQty > 0 && (
                                    <span style={{ color: '#6ee7b7', marginLeft: '6px' }}>
                                      (Sudah diterima: {row.previousReceivedQty})
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            {!isDoneEarlier ? (
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  paddingLeft: '28px',
                                  gap: '8px',
                                }}
                              >
                                <span style={{ fontSize: '0.75rem', color: isShort ? '#fde68a' : '#a7f3d0', fontWeight: 600 }}>
                                  {isShort
                                    ? `⚠️ Selisih kurang ${row.remainingQty - currentVal} ${row.unit}`
                                    : '✓ Jumlah sesuai'}
                                </span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>Diterima:</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={row.remainingQty}
                                    value={currentVal}
                                    onChange={(e) => handleChangeRowQty(row, e.target.value)}
                                    style={{
                                      width: '64px',
                                      padding: '4px 6px',
                                      borderRadius: '6px',
                                      border: '1px solid rgba(100, 116, 139, 0.7)',
                                      background: '#0f172a',
                                      color: '#f8fafc',
                                      textAlign: 'center',
                                      fontSize: '0.84rem',
                                      fontWeight: 700,
                                    }}
                                  />
                                  <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>{row.unit}</span>
                                </div>
                              </div>
                            ) : (
                              <div style={{ paddingLeft: '28px', fontSize: '0.74rem', color: '#6ee7b7', fontWeight: 600 }}>
                                ✅ Sudah diterima lengkap sebelumnya
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {activeRows.length > 0 && (
                    <div
                      style={{
                        marginTop: '10px',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        fontSize: '0.77rem',
                        fontWeight: 600,
                        background: isPartialResult ? 'rgba(245, 158, 11, 0.14)' : 'rgba(16, 185, 129, 0.14)',
                        border: isPartialResult ? '1px solid rgba(245, 158, 11, 0.4)' : '1px solid rgba(16, 185, 129, 0.4)',
                        color: isPartialResult ? '#fde68a' : '#6ee7b7',
                      }}
                    >
                      {isPartialResult
                        ? '⚠️ Terdapat selisih kurang — akan dicatat sebagai DITERIMA SEBAGIAN agar Koperasi mengirim kekurangannya.'
                        : '✅ Seluruh item terceklis sesuai — pesanan akan langsung disahkan sebagai DITERIMA LENGKAP.'}
                    </div>
                  )}
                </div>

                {errorMsg && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: 'rgba(239, 68, 68, 0.15)',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      color: '#fca5a5',
                      fontSize: '0.8rem',
                    }}
                  >
                    ⚠️ {errorMsg}
                  </div>
                )}

                {successMsg && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: 'rgba(16, 185, 129, 0.2)',
                      border: '1px solid rgba(16, 185, 129, 0.4)',
                      color: '#a7f3d0',
                      fontSize: '0.84rem',
                      textAlign: 'center',
                    }}
                  >
                    ✅ {successMsg}
                  </div>
                )}

                {/* FORM INPUT PENERIMA */}
                <div>
                  <label
                    htmlFor="recipient-name"
                    style={{ display: 'block', fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, marginBottom: '5px' }}
                  >
                    Nama Lengkap Penerima di Sekolah *
                  </label>
                  <input
                    id="recipient-name"
                    type="text"
                    required
                    placeholder="Contoh: Bpk. Budi Santoso"
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    style={{
                      width: '100%',
                      background: 'rgba(15, 23, 42, 0.7)',
                      border: '1px solid rgba(71, 85, 105, 0.6)',
                      borderRadius: '8px',
                      color: '#f8fafc',
                      padding: '10px 12px',
                      fontSize: '0.88rem',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div>
                    <label
                      htmlFor="recipient-role"
                      style={{ display: 'block', fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, marginBottom: '5px' }}
                    >
                      Bagian / Jabatan
                    </label>
                    <select
                      id="recipient-role"
                      value={recipientRole}
                      onChange={(e) => setRecipientRole(e.target.value)}
                      style={{
                        width: '100%',
                        background: '#f8fafc',
                        color: '#0f172a',
                        border: '1px solid #475569',
                        borderRadius: '8px',
                        padding: '10px 8px',
                        fontSize: '0.82rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        boxSizing: 'border-box',
                      }}
                    >
                      <option value="Staf TU">Staf TU / Admin</option>
                      <option value="Satpam">Petugas Satpam</option>
                      <option value="Sarpras">Petugas Sarpras</option>
                      <option value="Guru">Guru / Wali Kelas</option>
                      <option value="PIC Koperasi">PIC Koperasi Sekolah</option>
                      <option value="Lainnya">Lainnya</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="school-pin"
                      style={{ display: 'block', fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, marginBottom: '5px' }}
                    >
                      PIN Sekolah (4 Digit) *
                    </label>
                    <input
                      id="school-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      placeholder="••••"
                      value={schoolPin}
                      onChange={(e) => setSchoolPin(e.target.value)}
                      style={{
                        width: '100%',
                        background: 'rgba(15, 23, 42, 0.7)',
                        border: '1px solid rgba(71, 85, 105, 0.6)',
                        borderRadius: '8px',
                        color: '#38bdf8',
                        padding: '10px 12px',
                        fontSize: '0.9rem',
                        fontWeight: 700,
                        letterSpacing: '3px',
                        textAlign: 'center',
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>
                </div>

                <div style={{ fontSize: '0.74rem', color: '#94a3b8', lineHeight: 1.3 }}>
                  🔒 <strong>Verifikasi Sah:</strong> Masukkan 4-digit PIN Sekolah (hubungi PIC Sekolah / Admin Koperasi jika belum memiliki PIN).
                </div>

                <div>
                  <label
                    htmlFor="receive-notes"
                    style={{ display: 'block', fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, marginBottom: '5px' }}
                  >
                    Catatan Kondisi Barang (Opsional)
                  </label>
                  <textarea
                    id="receive-notes"
                    rows={2}
                    placeholder="Contoh: Diterima dalam kondisi baik di ruang TU"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    style={{
                      width: '100%',
                      background: 'rgba(15, 23, 42, 0.7)',
                      border: '1px solid rgba(71, 85, 105, 0.6)',
                      borderRadius: '8px',
                      color: '#f8fafc',
                      padding: '8px 10px',
                      fontSize: '0.82rem',
                      resize: 'none',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '8px',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    background: 'rgba(15, 23, 42, 0.4)',
                    border: '1px solid rgba(71, 85, 105, 0.3)',
                  }}
                >
                  <input
                    id="chk-verified"
                    type="checkbox"
                    checked={isDeclaredChecked}
                    onChange={(e) => setIsDeclaredChecked(e.target.checked)}
                    style={{ marginTop: '3px', cursor: 'pointer' }}
                  />
                  <label htmlFor="chk-verified" style={{ fontSize: '0.77rem', color: '#cbd5e1', cursor: 'pointer', lineHeight: 1.35 }}>
                    Saya menyatakan fisik barang sesuai hasil ceklis di atas dan Surat Jalan telah diperiksa di sekolah.
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={submitting || order.status !== 'shipped'}
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    borderRadius: '10px',
                    border: 'none',
                    background:
                      submitting || order.status !== 'shipped'
                        ? '#475569'
                        : isPartialResult
                        ? 'linear-gradient(135deg, #d97706, #b45309)'
                        : 'linear-gradient(135deg, #10b981, #059669)',
                    color: '#ffffff',
                    fontSize: '0.92rem',
                    fontWeight: 700,
                    cursor: submitting || order.status !== 'shipped' ? 'not-allowed' : 'pointer',
                    boxShadow:
                      order.status === 'shipped' ? '0 4px 12px rgba(16, 185, 129, 0.35)' : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                  }}
                >
                  {submitting
                    ? 'Menyimpan Konfirmasi...'
                    : isPartialResult
                    ? '⚠️ Simpan Penerimaan Sebagian'
                    : '✅ Konfirmasi Barang Selesai Diterima'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      <div style={{ marginTop: '20px', fontSize: '0.74rem', color: '#64748b', textAlign: 'center' }}>
        Sistem Koperasi Terpadu &bull; AKSARA PENABUR &copy; 2026
      </div>
    </div>
  );
};

export default TerimaBarangPage;
