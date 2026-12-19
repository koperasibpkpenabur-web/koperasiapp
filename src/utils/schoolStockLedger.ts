import { supabase } from '../lib/supabase';
import { cleanSchoolName, isSchoolMatch } from './schoolMatcher';
import { resolveAcademicYear } from './academicYear';
import type { SchoolStockMutation, SchoolStockMutationItem } from '../types';

export interface SchoolDirectoryEntry {
  id: string;
  name: string;
  schoolName: string;
  schoolLevel: string;
}

export interface RawOrderForLedger {
  id: string;
  school_user_id?: string;
  school_name: string;
  school_level?: string;
  academic_year?: string;
  status: string;
  receive_info?: {
    receivedAt?: string;
    receivedBy?: string;
    notes?: string;
    receivedItems?: {
      productId?: string;
      name: string;
      type?: string;
      size?: string;
      receivedQty?: number;
      missingQty?: number;
    }[];
  } | null;
  shipping_info?: {
    shippedItems?: {
      productId?: string;
      name: string;
      type?: string;
      size?: string;
      shippedQty?: number;
    }[];
  } | null;
  order_items?: {
    product_id?: string;
    code?: string;
    name: string;
    type?: string;
    size?: string;
    quantity: number;
    price_kopkar?: number;
    fee_school?: number;
    price_student?: number;
  }[];
  coordinator_verified_at?: string | null;
  coordinator_verified_by?: string | null;
  coordinator_notes?: string | null;
  created_at?: string;
}

export interface RawParentOrderForLedger {
  id: string;
  school_name: string;
  school_level?: string;
  academic_year?: string;
  status: string;
  student_name?: string;
  student_class?: string;
  parent_name?: string;
  total_amount?: number;
  invoice_number?: string;
  handover_mode?: string;
  handover_recipient_name?: string;
  handover_recipient_relation?: string;
  handover_override_reason?: string;
  needs_audit?: boolean;
  completed_at?: string;
  completed_by?: string;
  created_at?: string;
  items: {
    product_id?: string;
    product_name: string;
    size?: string;
    quantity: number;
    price_student?: number;
    subtotal?: number;
  }[];
}

export interface RawReturnForLedger {
  id: string;
  school_user_id?: string;
  school_name: string;
  school_level?: string;
  academic_year?: string;
  return_category?: string;
  reason_category?: string;
  status: string;
  items: {
    productId?: string;
    productCode?: string;
    productName: string;
    size?: string;
    quantity: number;
  }[];
  created_at?: string;
}

export interface SchoolStockSnapshot {
  schools: SchoolDirectoryEntry[];
  orders: RawOrderForLedger[];
  parentOrders: RawParentOrderForLedger[];
  mutations: SchoolStockMutation[];
  returns: RawReturnForLedger[];
  mutationsTableReady: boolean;
}

export interface SchoolStockItemRow {
  key: string;
  productId?: string;
  code?: string;
  name: string;
  size: string;
  priceKopkar: number;
  feeSchool: number;
  priceStudent: number;
  inKopkar: number;
  inMutation: number;
  outKanvas: number;
  outMutation: number;
  outReturn: number;
  reservedOut: number;       // Dikunci karena mutasi keluar approved/shipped
  pendingReturnOut: number;  // Sedang dalam proses retur (pending/confirmed/dikirim)
  physicalBalance: number;   // inKopkar + inMutation - outKanvas - outMutation - outReturn
  availableBalance: number;  // physicalBalance - reservedOut - pendingReturnOut
}

export interface SchoolStockSummary {
  schoolName: string;
  schoolLevel: string;
  inKopkarTotal: number;
  inMutationTotal: number;
  outKanvasTotal: number;
  outMutationTotal: number;
  outReturnTotal: number;
  reservedOutTotal: number;
  pendingReturnOutTotal: number;
  physicalBalanceTotal: number;
  availableBalanceTotal: number;
  items: SchoolStockItemRow[];
}

export function normalizeSize(size?: string | null): string {
  const s = String(size || '').trim().toUpperCase();
  if (!s || s === '-' || s === 'ALL' || s === 'ALL SIZE') return 'STANDAR';
  return s;
}

export function extractNameAndSize(rawName: string, rawSize?: string | null): { name: string; size: string } {
  const trimmedName = String(rawName || '').trim();
  if (rawSize && String(rawSize).trim() && String(rawSize).trim() !== '-') {
    return { name: trimmedName, size: normalizeSize(rawSize) };
  }
  // Cek pola "Nama Seragam (Size: M)" atau "Nama Seragam - Ukuran M"
  const matchParen = trimmedName.match(/^(.*?)\s*\((?:size|ukuran)\s*[:\-]?\s*([^)]+)\)\s*$/i);
  if (matchParen) {
    return { name: matchParen[1].trim(), size: normalizeSize(matchParen[2]) };
  }
  return { name: trimmedName, size: 'STANDAR' };
}

export function makeStockItemKey(name: string, size?: string | null): string {
  const normName = String(name || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const normSize = normalizeSize(size);
  return `${normName}||${normSize}`;
}

export function getLevelGroupForCoordinator(level?: string | null): string {
  const up = String(level || '').trim().toUpperCase();
  if (up === 'SPK' || up.startsWith('SPK-')) return 'SPK';
  return up;
}

export function isLevelMatchForCoordinator(coordinatorLevel?: string | null, targetLevel?: string | null): boolean {
  const coord = String(coordinatorLevel || '').trim().toUpperCase();
  const target = String(targetLevel || '').trim().toUpperCase();
  if (!coord || coord === 'SEMUA') return true;
  if (!target) return false;
  if (coord === 'SPK') {
    return target === 'SPK' || target.startsWith('SPK-');
  }
  return coord === target;
}

export function mapMutationRow(row: any): SchoolStockMutation {
  return {
    id: row.id,
    academicYear: resolveAcademicYear(row.academic_year),
    schoolLevel: row.school_level || '',
    fromSchoolName: row.from_school_name || '',
    toSchoolName: row.to_school_name || '',
    requestedBy: row.requested_by || '',
    requestedByRole: row.requested_by_role || '',
    status: row.status || 'pending',
    items: Array.isArray(row.items) ? (row.items as SchoolStockMutationItem[]) : [],
    notes: row.notes || '',
    approvedBy: row.approved_by || '',
    approvedAt: row.approved_at || undefined,
    shippedBy: row.shipped_by || '',
    shippedAt: row.shipped_at || undefined,
    receivedBy: row.received_by || '',
    receivedAt: row.received_at || undefined,
    rejectedReason: row.rejected_reason || '',
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || undefined,
  };
}

export async function fetchSchoolStockSnapshot(academicYearFilter: string): Promise<SchoolStockSnapshot> {
  // 1. Ambil daftar sekolah aktif dari app_users
  const usersPromise = supabase
    .from('app_users')
    .select('id, name, school_name, school_level, role')
    .eq('role', 'sekolah');

  // 2. Ambil orders + order_items (barang dari Koperasi ke Sekolah, termasuk kolom verifikasi Koordinator)
  const ordersPromise = supabase
    .from('orders')
    .select(
      'id, school_user_id, school_name, school_level, academic_year, status, receive_info, shipping_info, coordinator_verified_at, coordinator_verified_by, coordinator_notes, created_at, order_items(product_id, code, name, type, size, quantity, price_kopkar, fee_school, price_student)'
    )
    .in('status', ['approved', 'shipped', 'received'])
    .order('created_at', { ascending: false });

  // 3. Ambil parent_orders (tanpa pickup_pin) + parent_order_items
  const parentOrdersPromise = supabase
    .from('parent_orders')
    .select('id, school_name, school_level, academic_year, status, student_name, student_class, parent_name, total_amount, invoice_number, handover_mode, handover_recipient_name, handover_recipient_relation, handover_override_reason, needs_audit, completed_at, completed_by, created_at')
    .order('created_at', { ascending: false });

  // 4. Ambil school_stock_mutations
  const mutationsPromise = supabase
    .from('school_stock_mutations')
    .select('*')
    .order('created_at', { ascending: false });

  // 5. Ambil returns
  const returnsPromise = supabase
    .from('returns')
    .select('id, school_user_id, school_name, school_level, academic_year, reason_category, status, items, created_at')
    .order('created_at', { ascending: false });

  const [usersRes, ordersRes, parentOrdersRes, mutationsRes, returnsRes] = await Promise.all([
    usersPromise,
    ordersPromise,
    parentOrdersPromise,
    mutationsPromise,
    returnsPromise,
  ]);

  // Fallback aman jika kolom coordinator_* belum dimigrasi di orders
  let ordersRaw: any[] = ordersRes.data || [];
  if (ordersRes.error) {
    const fbOrd = await supabase
      .from('orders')
      .select(
        'id, school_user_id, school_name, school_level, academic_year, status, receive_info, shipping_info, created_at, order_items(product_id, code, name, type, size, quantity, price_kopkar, fee_school, price_student)'
      )
      .in('status', ['approved', 'shipped', 'received'])
      .order('created_at', { ascending: false });
    ordersRaw = fbOrd.data || [];
  }

  // Fallback jika kolom handover_mode / needs_audit belum dimigrasi di parent_orders
  let parentOrdersRaw: any[] = parentOrdersRes.data || [];
  if (parentOrdersRes.error) {
    const fb = await supabase
      .from('parent_orders')
      .select('id, school_name, school_level, academic_year, status, student_name, student_class, parent_name, total_amount, completed_at, completed_by, created_at')
      .order('created_at', { ascending: false });
    parentOrdersRaw = fb.data || [];
  }

  // Ambil parent_order_items untuk parent_orders yang ada
  const parentOrderIds = parentOrdersRaw.map((p) => p.id);
  const parentItemsMap = new Map<string, any[]>();
  if (parentOrderIds.length > 0) {
    // Chunk per 100 id agar query .in() tidak melebihi batas URL
    for (let i = 0; i < parentOrderIds.length; i += 100) {
      const chunk = parentOrderIds.slice(i, i + 100);
      const { data: itemsChunk } = await supabase
        .from('parent_order_items')
        .select('parent_order_id, product_id, product_name, size, quantity, price_student, subtotal')
        .in('parent_order_id', chunk);
      (itemsChunk || []).forEach((it: any) => {
        const list = parentItemsMap.get(it.parent_order_id) || [];
        list.push(it);
        parentItemsMap.set(it.parent_order_id, list);
      });
    }
  }

  const schools: SchoolDirectoryEntry[] = [];
  const seenSchoolNames = new Set<string>();
  (usersRes.data || []).forEach((u: any) => {
    const sName = cleanSchoolName(u.school_name || u.name || '');
    if (!sName) return;
    const key = sName.toLowerCase();
    if (seenSchoolNames.has(key)) return;
    seenSchoolNames.add(key);
    schools.push({
      id: u.id,
      name: u.name || sName,
      schoolName: u.school_name || sName,
      schoolLevel: u.school_level || '',
    });
  });

  const matchYear = (yr?: string | null) => {
    if (!academicYearFilter || academicYearFilter === 'ALL') return true;
    return resolveAcademicYear(yr) === academicYearFilter;
  };

  const orders: RawOrderForLedger[] = ordersRaw.filter((o) =>
    matchYear(o.academic_year)
  );

  const parentOrders: RawParentOrderForLedger[] = parentOrdersRaw
    .filter((p) => matchYear(p.academic_year))
    .map((p) => ({
      ...p,
      items: parentItemsMap.get(p.id) || [],
    }));

  const mutationsTableReady = !mutationsRes.error;
  const mutations: SchoolStockMutation[] = mutationsTableReady
    ? ((mutationsRes.data as any[]) || [])
        .map(mapMutationRow)
        .filter((m) => matchYear(m.academicYear))
    : [];

  const returns: RawReturnForLedger[] = ((returnsRes.data as any[]) || []).filter((r) =>
    matchYear(r.academic_year)
  );

  return {
    schools,
    orders,
    parentOrders,
    mutations,
    returns,
    mutationsTableReady,
  };
}

export function computeSingleSchoolStock(
  snapshot: SchoolStockSnapshot,
  schoolName: string,
  schoolLevel = ''
): SchoolStockSummary {
  const itemMap = new Map<string, SchoolStockItemRow>();

  const getOrCreate = (
    rawName: string,
    rawSize?: string | null,
    meta?: { productId?: string; code?: string; priceKopkar?: number; feeSchool?: number; priceStudent?: number }
  ): SchoolStockItemRow => {
    const { name, size } = extractNameAndSize(rawName, rawSize);
    const key = makeStockItemKey(name, size);
    const existing = itemMap.get(key);
    if (existing) {
      if (!existing.productId && meta?.productId) existing.productId = meta.productId;
      if (!existing.code && meta?.code) existing.code = meta.code;
      if (!existing.priceKopkar && meta?.priceKopkar) existing.priceKopkar = meta.priceKopkar;
      if (!existing.feeSchool && meta?.feeSchool) existing.feeSchool = meta.feeSchool;
      if (!existing.priceStudent && meta?.priceStudent) existing.priceStudent = meta.priceStudent;
      return existing;
    }
    const row: SchoolStockItemRow = {
      key,
      productId: meta?.productId,
      code: meta?.code,
      name,
      size,
      priceKopkar: meta?.priceKopkar || 0,
      feeSchool: meta?.feeSchool || 0,
      priceStudent: meta?.priceStudent || 0,
      inKopkar: 0,
      inMutation: 0,
      outKanvas: 0,
      outMutation: 0,
      outReturn: 0,
      reservedOut: 0,
      pendingReturnOut: 0,
      physicalBalance: 0,
      availableBalance: 0,
    };
    itemMap.set(key, row);
    return row;
  };

  // 1. MASUK DARI KOPERASI (Berdasarkan qty fisik yang benar-benar diterima sekolah)
  snapshot.orders
    .filter((o) => isSchoolMatch(o.school_name, schoolName))
    .forEach((o) => {
      const orderItems = o.order_items || [];
      const receivedItems = o.receive_info?.receivedItems;

      if (Array.isArray(receivedItems) && receivedItems.length > 0) {
        // Prioritas Opsi A: pakai angka fisik receivedQty per item hasil verifikasi sekolah
        receivedItems.forEach((ri) => {
          const qty = Number(ri.receivedQty) || 0;
          if (qty <= 0) return;
          const matchedOrderItem = orderItems.find(
            (oi) => makeStockItemKey(oi.name, oi.size) === makeStockItemKey(ri.name, ri.size)
          );
          const entry = getOrCreate(ri.name, ri.size, {
            productId: ri.productId || matchedOrderItem?.product_id,
            code: matchedOrderItem?.code,
            priceKopkar: Number(matchedOrderItem?.price_kopkar) || 0,
            feeSchool: Number(matchedOrderItem?.fee_school) || 0,
            priceStudent: Number(matchedOrderItem?.price_student) || 0,
          });
          entry.inKopkar += qty;
        });
      } else if (o.status === 'received') {
        // Jika status received tanpa rincian partial (misal diterima penuh via QR Surat Jalan)
        orderItems.forEach((oi) => {
          const qty = Number(oi.quantity) || 0;
          if (qty <= 0) return;
          const entry = getOrCreate(oi.name, oi.size, {
            productId: oi.product_id,
            code: oi.code,
            priceKopkar: Number(oi.price_kopkar) || 0,
            feeSchool: Number(oi.fee_school) || 0,
            priceStudent: Number(oi.price_student) || 0,
          });
          entry.inKopkar += qty;
        });
      }
    });

  // 2. KELUAR KE SISWA (PESANAN KANVAS YANG SUDAH COMPLETED / BER-INVOICE + TTD)
  snapshot.parentOrders
    .filter((po) => po.status === 'completed' && isSchoolMatch(po.school_name, schoolName))
    .forEach((po) => {
      (po.items || []).forEach((it) => {
        const qty = Number(it.quantity) || 0;
        if (qty <= 0) return;
        const entry = getOrCreate(it.product_name, it.size, {
          productId: it.product_id,
          priceStudent: Number(it.price_student) || 0,
        });
        entry.outKanvas += qty;
      });
    });

  // 3. MUTASI ANTAR SEKOLAH SE-JENJANG
  snapshot.mutations.forEach((mut) => {
    const isFrom = isSchoolMatch(mut.fromSchoolName, schoolName);
    const isTo = isSchoolMatch(mut.toSchoolName, schoolName);
    if (!isFrom && !isTo) return;

    (mut.items || []).forEach((it) => {
      const qty = Number(it.quantity) || 0;
      if (qty <= 0) return;
      const entry = getOrCreate(it.name, it.size, {
        productId: it.productId,
        code: it.code,
        priceKopkar: Number(it.priceKopkar) || 0,
        feeSchool: Number(it.feeSchool) || 0,
        priceStudent: Number(it.priceStudent) || 0,
      });

      if (isTo && mut.status === 'received') {
        entry.inMutation += qty;
      }
      if (isFrom && mut.status === 'received') {
        entry.outMutation += qty;
      }
      if (isFrom && (mut.status === 'approved' || mut.status === 'shipped')) {
        entry.reservedOut += qty;
      }
    });
  });

  // 4. RETUR KE KOPERASI (Reguler & Pengembalian Stok Akhir)
  snapshot.returns
    .filter((ret) => isSchoolMatch(ret.school_name, schoolName) && ret.status !== 'rejected')
    .forEach((ret) => {
      (ret.items || []).forEach((it) => {
        const qty = Number(it.quantity) || 0;
        if (qty <= 0) return;
        const entry = getOrCreate(it.productName, it.size, {
          productId: it.productId,
          code: it.productCode,
        });
        if (ret.status === 'koperasi_diterima') {
          entry.outReturn += qty;
        } else {
          // pending, koperasi_confirmed, sekolah_dikirim -> terkunci dalam proses retur
          entry.pendingReturnOut += qty;
        }
      });
    });

  const items = Array.from(itemMap.values())
    .map((row) => {
      const physicalBalance = row.inKopkar + row.inMutation - row.outKanvas - row.outMutation - row.outReturn;
      const availableBalance = Math.max(0, physicalBalance - row.reservedOut - row.pendingReturnOut);
      return {
        ...row,
        physicalBalance,
        availableBalance,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.size.localeCompare(b.size));

  const totals = items.reduce(
    (acc, it) => {
      acc.inKopkarTotal += it.inKopkar;
      acc.inMutationTotal += it.inMutation;
      acc.outKanvasTotal += it.outKanvas;
      acc.outMutationTotal += it.outMutation;
      acc.outReturnTotal += it.outReturn;
      acc.reservedOutTotal += it.reservedOut;
      acc.pendingReturnOutTotal += it.pendingReturnOut;
      acc.physicalBalanceTotal += it.physicalBalance;
      acc.availableBalanceTotal += it.availableBalance;
      return acc;
    },
    {
      inKopkarTotal: 0,
      inMutationTotal: 0,
      outKanvasTotal: 0,
      outMutationTotal: 0,
      outReturnTotal: 0,
      reservedOutTotal: 0,
      pendingReturnOutTotal: 0,
      physicalBalanceTotal: 0,
      availableBalanceTotal: 0,
    }
  );

  return {
    schoolName: cleanSchoolName(schoolName) || schoolName,
    schoolLevel,
    ...totals,
    items,
  };
}

export function computeAllSchoolsStockSummaries(
  snapshot: SchoolStockSnapshot,
  levelFilter = 'ALL'
): SchoolStockSummary[] {
  // Kumpulkan seluruh sekolah unik dari direktori + orders + parentOrders + mutations + returns
  const schoolMap = new Map<string, { schoolName: string; schoolLevel: string }>();

  const registerSchool = (rawName?: string, rawLevel?: string) => {
    const cleaned = cleanSchoolName(rawName);
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    const existing = schoolMap.get(key);
    if (!existing) {
      schoolMap.set(key, { schoolName: cleaned, schoolLevel: rawLevel || '' });
    } else if (!existing.schoolLevel && rawLevel) {
      existing.schoolLevel = rawLevel;
    }
  };

  snapshot.schools.forEach((s) => registerSchool(s.schoolName, s.schoolLevel));
  snapshot.orders.forEach((o) => registerSchool(o.school_name, o.school_level));
  snapshot.parentOrders.forEach((p) => registerSchool(p.school_name, p.school_level));
  snapshot.mutations.forEach((m) => {
    registerSchool(m.fromSchoolName, m.schoolLevel);
    registerSchool(m.toSchoolName, m.schoolLevel);
  });
  snapshot.returns.forEach((r) => registerSchool(r.school_name, r.school_level));

  const summaries: SchoolStockSummary[] = [];
  schoolMap.forEach((entry) => {
    if (levelFilter !== 'ALL' && !isLevelMatchForCoordinator(levelFilter, entry.schoolLevel)) {
      return;
    }
    const summary = computeSingleSchoolStock(snapshot, entry.schoolName, entry.schoolLevel);
    // Tampilkan semua sekolah pada direktori jenjang terkait
    summaries.push(summary);
  });

  return summaries.sort(
    (a, b) => b.physicalBalanceTotal - a.physicalBalanceTotal || a.schoolName.localeCompare(b.schoolName)
  );
}
