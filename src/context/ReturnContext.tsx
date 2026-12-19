import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import type { ReturnRequest, ReturnItem, SchoolLevel } from '../types';
import { supabase } from '../lib/supabase';
import { fetchAllSupabasePaged } from '../utils/supabasePagination';
import { getWibDateString } from '../utils/dateWib';
import { resolveAcademicYear } from '../utils/academicYear';

interface CreateReturnInput {
  schoolUserId: string;
  schoolName: string;
  schoolLevel?: SchoolLevel;
  academicYear: string;
  returnCategory?: 'reguler' | 'stok_akhir';
  items: ReturnItem[];
  reasonCategory?: string;
  reason: string;
}

interface AcceptReturnInput {
  acceptedByName: string;
  acceptedAtDate: string;
  acceptedAtTime: string;
  acceptedNotes: string;
  isRestocked?: boolean;
}

interface RejectReturnInput {
  rejectedByName: string;
  rejectionReason: string;
}

interface ReturnContextType {
  returns: ReturnRequest[];
  createReturn: (data: CreateReturnInput) => Promise<{ success: boolean; id?: string; error?: string }>;
  confirmReturn: (returnId: string, data: { confirmedByName: string }) => Promise<{ success: boolean, error?: string }>;
  shipReturn: (returnId: string, data: { departureDate: string; departureTime: string; shippingNote: string }) => Promise<{ success: boolean; error?: string }>;
  receiveReturn: (returnId: string, data: AcceptReturnInput) => Promise<{ success: boolean; error?: string }>;
  rejectReturn: (returnId: string, data: RejectReturnInput) => Promise<{ success: boolean; error?: string }>;
  getReturnsBySchoolId: (schoolUserId: string) => ReturnRequest[];
  pendingCount: number;
}

const ReturnContext = createContext<ReturnContextType | null>(null);

export function ReturnProvider({ children }: { children: ReactNode }) {
  const [returns, setReturns] = useState<ReturnRequest[]>([]);

  const fetchReturns = useCallback(async () => {
    const { data, error } = await fetchAllSupabasePaged((from, to) =>
      supabase.from('returns').select('*').order('created_at', { ascending: false }).range(from, to)
    );
    if (error) {
      console.error('Error fetching returns:', error);
      return;
    }
    const mapped: ReturnRequest[] = data.map(d => ({
      id: d.id,
      schoolUserId: d.school_user_id,
      schoolName: d.school_name,
      schoolLevel: d.school_level,
      academicYear: resolveAcademicYear(d.academic_year),
      returnCategory:
        d.return_category ||
        (d.reason_category === 'Pengembalian Stok Akhir' ? 'stok_akhir' : 'reguler'),
      items: d.items,
      reasonCategory: d.reason_category,
      reason: d.reason,
      departureDate: d.departure_date,
      departureTime: d.departure_time,
      shippingNote: d.shipping_note,
      status: d.status,
      createdAt: d.created_at,
      
      confirmedAt: d.confirmed_at,
      confirmedByName: d.confirmed_by_name,
      
      sekolahDikirimAt: d.sekolah_dikirim_at,
      sekolahDikirimNotes: d.sekolah_dikirim_notes,
      
      koperasiDiterimaAt: d.koperasi_diterima_at,
      koperasiDiterimaByName: d.koperasi_diterima_by_name,
      koperasiDiterimaNotes: d.koperasi_diterima_notes,
      
      rejectedAt: d.rejected_at,
      rejectedByName: d.rejected_by_name,
      rejectionReason: d.rejection_reason,
      isRestocked: d.is_restocked
    }));
    setReturns(mapped);
  }, []);

  useEffect(() => {
    fetchReturns();

    const handleNewReturn = () => {
      fetchReturns();
    };

    window.addEventListener('new-return-received', handleNewReturn);
    window.addEventListener('focus', handleNewReturn);
    document.addEventListener('visibilitychange', handleNewReturn);

    // Reload daftar retur otomatis saat user berhasil login atau sesi JWT pulih
    const { data: { subscription: authSub } } = supabase.auth.onAuthStateChange((event, session) => {
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') && session) {
        fetchReturns();
      } else if (event === 'SIGNED_OUT') {
        setReturns([]);
      }
    });

    return () => {
      authSub.unsubscribe();
      window.removeEventListener('new-return-received', handleNewReturn);
      window.removeEventListener('focus', handleNewReturn);
      document.removeEventListener('visibilitychange', handleNewReturn);
    };
  }, [fetchReturns]);

  const generateReturnId = useCallback(() => {
    const year = getWibDateString().slice(0, 4);
    const prefix = `RET-${year}-`;
    let maxSeq = 0;
    for (const r of returns) {
      if (r.id && r.id.startsWith(prefix)) {
        const seqPart = parseInt(r.id.slice(prefix.length), 10);
        if (!isNaN(seqPart) && seqPart > maxSeq) maxSeq = seqPart;
      }
    }
    return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
  }, [returns]);

  const createReturn = useCallback(
    async (data: CreateReturnInput): Promise<{ success: boolean; id?: string; error?: string }> => {
      if (!data.schoolUserId || !data.schoolName) {
        return { success: false, error: 'Data sekolah tidak valid.' };
      }
      if (!data.items || data.items.length === 0) {
        return { success: false, error: 'Minimal harus ada 1 barang yang diretur.' };
      }
      if (!data.reason.trim()) {
        return { success: false, error: 'Alasan retur wajib diisi.' };
      }
      if (!data.academicYear || !data.academicYear.trim()) {
        return { success: false, error: 'Tahun Ajaran asal barang wajib dipilih.' };
      }

      let newId = '';
      try {
        const { data: rpcId, error: rpcErr } = await supabase.rpc('generate_return_id');
        if (!rpcErr && rpcId && typeof rpcId === 'string' && rpcId.startsWith('RET-')) {
          newId = rpcId;
        }
      } catch (e) {
        console.warn('RPC generate_return_id fallback to client-side:', e);
      }

      if (!newId) {
        newId = generateReturnId();
      }
      
      const newReturnBase = {
        id: newId,
        school_user_id: data.schoolUserId,
        school_name: data.schoolName,
        school_level: data.schoolLevel,
        academic_year: data.academicYear.trim(),
        items: data.items,
        reason_category: data.reasonCategory || (data.returnCategory === 'stok_akhir' ? 'Pengembalian Stok Akhir' : 'Lainnya'),
        reason: data.reason.trim(),
        departure_date: '-',
        departure_time: '-',
        shipping_note: '-',
        status: 'pending',
        created_at: new Date().toISOString(),
      };

      const newReturn = {
        ...newReturnBase,
        return_category: data.returnCategory || 'reguler',
      };

      let { error } = await supabase.from('returns').insert([newReturn]);
      if (error && error.message && error.message.toLowerCase().includes('return_category')) {
        // Fallback aman jika kolom return_category belum dimigrasi di Supabase
        const fallbackRes = await supabase.from('returns').insert([newReturnBase]);
        error = fallbackRes.error;
      }
      if (error) {
        console.error('Error creating return:', error);
        return { success: false, error: error.message };
      }
      
      // Kirim sinyal broadcast realtime ke role Kopkar agar langsung ada notifikasi suara & refresh
      try {
        const returnChannel = supabase.channel('order_realtime_broadcast');
        returnChannel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            returnChannel.send({
              type: 'broadcast',
              event: 'new_return',
              payload: {
                id: newId,
                school_name: data.schoolName,
                created_at: newReturn.created_at,
              },
            });
          }
        });
      } catch (broadcastErr) {
        console.warn('Realtime broadcast error for return:', broadcastErr);
      }

      await fetchReturns();
      return { success: true, id: newId };
    },
    [generateReturnId, fetchReturns]
  );

  const confirmReturn = useCallback(async (returnId: string, data: { confirmedByName: string }) => {
    const updates = {
      status: 'koperasi_confirmed',
      confirmed_at: new Date().toISOString(),
      confirmed_by_name: data.confirmedByName,
    };
    
    const { error } = await supabase.from('returns').update(updates).eq('id', returnId);
    if (!error) {
      await fetchReturns();
      return { success: true };
    } else {
      console.error('Error confirming return:', error);
      return { success: false, error: error.message };
    }
  }, [fetchReturns]);

  const shipReturn = useCallback(async (returnId: string, data: { departureDate: string; departureTime: string; shippingNote: string }) => {
    const updates = {
      status: 'sekolah_dikirim',
      sekolah_dikirim_at: new Date().toISOString(),
      departure_date: data.departureDate,
      departure_time: data.departureTime,
      shipping_note: data.shippingNote,
    };
    
    const { error } = await supabase.from('returns').update(updates).eq('id', returnId);
    if (!error) {
      await fetchReturns();
      return { success: true };
    } else {
      console.error('Error shipping return:', error);
      return { success: false, error: error.message };
    }
  }, [fetchReturns]);

  const receiveReturn = useCallback(async (returnId: string, data: AcceptReturnInput) => {
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('receive_return_atomic', {
      p_return_id: returnId,
      p_accepted_by_name: data.acceptedByName,
      p_accepted_notes: data.acceptedNotes,
      p_is_restocked: Boolean(data.isRestocked),
    });

    if (!rpcErr) {
      if (!rpcRes?.success) {
        return { success: false, error: rpcRes?.error || 'Gagal menerima barang retur.' };
      }
      await fetchReturns();
      return { success: true };
    }

    if (rpcErr.code !== 'PGRST202') {
      console.error('Error receiving return atomically:', rpcErr);
      return { success: false, error: rpcErr.message };
    }

    // Fallback (sebelum RPC SQL dijalankan)
    const updates = {
      status: 'koperasi_diterima',
      koperasi_diterima_at: new Date().toISOString(),
      koperasi_diterima_by_name: data.acceptedByName,
      koperasi_diterima_notes: data.acceptedNotes,
      is_restocked: Boolean(data.isRestocked),
    };
    
    const { error } = await supabase.from('returns').update(updates).eq('id', returnId);
    if (!error) {
      const currentReturn = returns.find(r => r.id === returnId);
      if (currentReturn) {
        let totalTagihanKredit = 0;
        let totalFeeKredit = 0;

        for (const item of currentReturn.items) {
          if (item.productId) {
            const { data: pData } = await supabase.from('products').select('stock, stock_rusak, price_student, fee_school').eq('id', item.productId).single();
            if (pData) {
              totalTagihanKredit += (Number(pData.price_student) || 0) * item.quantity;
              totalFeeKredit += (Number(pData.fee_school) || 0) * item.quantity;

              if (data.isRestocked) {
                await supabase.from('products').update({ stock: (pData.stock || 0) + item.quantity }).eq('id', item.productId);
              } else if (currentReturn.reasonCategory === 'Rusak') {
                try {
                  await supabase.from('products').update({ stock_rusak: (pData.stock_rusak || 0) + item.quantity }).eq('id', item.productId);
                } catch (e) {
                  console.warn('Kolom stock_rusak belum aktif di Supabase:', e);
                }
              }
            }
          }
        }

        if (totalTagihanKredit > 0 || totalFeeKredit > 0) {
          const { data: schoolData } = await supabase.from('app_users').select('return_balance_tagihan, return_balance_fee').eq('id', currentReturn.schoolUserId).single();
          if (schoolData) {
            await supabase.from('app_users').update({
              return_balance_tagihan: (Number(schoolData.return_balance_tagihan) || 0) + totalTagihanKredit,
              return_balance_fee: (Number(schoolData.return_balance_fee) || 0) + totalFeeKredit
            }).eq('id', currentReturn.schoolUserId);
          }
        }
      }

      await fetchReturns();
      return { success: true };
    } else {
      console.error('Error receiving return:', error);
      return { success: false, error: error.message };
    }
  }, [fetchReturns, returns]);

  const rejectReturn = useCallback(async (returnId: string, data: RejectReturnInput) => {
    const updates = {
      status: 'rejected',
      rejected_by_name: data.rejectedByName,
      rejection_reason: data.rejectionReason,
    };
    
    const { error } = await supabase.from('returns').update(updates).eq('id', returnId);
    if (!error) {
      await fetchReturns();
      return { success: true };
    } else {
      console.error('Error rejecting return:', error);
      return { success: false, error: error.message };
    }
  }, [fetchReturns]);

  const getReturnsBySchoolId = useCallback(
    (schoolUserId: string) => {
      return returns.filter((r) => r.schoolUserId === schoolUserId);
    },
    [returns]
  );

  const pendingCount = returns.filter((r) => r.status === 'pending').length;

  return (
    <ReturnContext.Provider
      value={{
        returns,
        createReturn,
        confirmReturn,
        shipReturn,
        receiveReturn,
        rejectReturn,
        getReturnsBySchoolId,
        pendingCount,
      }}
    >
      {children}
    </ReturnContext.Provider>
  );
}

export function useReturns(): ReturnContextType {
  const ctx = useContext(ReturnContext);
  if (!ctx) {
    throw new Error('useReturns must be used within a ReturnProvider');
  }
  return ctx;
}
