export type UserRole = 'admin' | 'kopkar' | 'sekolah' | 'pengurus' | 'guru_ots' | 'koordinator_jenjang';

export type SchoolLevel = 'TK' | 'SD' | 'SMP' | 'SMA' | 'SPK' | 'SPK-SD' | 'SPK-SMP' | 'SPK-SMA' | 'SEMUA';

export interface User {
  id: string;
  username: string;
  password: string;
  name: string;
  role: UserRole;
  schoolName?: string; // Hanya untuk role 'sekolah'
  schoolLevel?: SchoolLevel; // Jenjang: TK, SD, SMP, SMA, SPK-SD, SPK-SMP, SPK-SMA
  createdAt: string;
}

export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
}

// --- Master Produk & Harga ---

export type OrderItemType = 'seragam' | 'buku' | 'kaos kaki' | 'perlengkapan' | 'topi' | string;

export interface ProductItem {
  id: string;
  code: string;            // Contoh: A-SRG-001, B-KAK-001, C-PLK-001, D-TP-001, E-BK-001
  type?: string;           // SRG / KAK / PLK / TP / BK
  name: string;            // Nama barang
  category: OrderItemType; // Seragam / Kaos Kaki / Perlengkapan / Topi / Buku
  level: SchoolLevel;      // TK / SD / SMP / SMA / SPK-SD / SPK-SMP / SPK-SMA / SEMUA
  priceKopkar: number;     // Harga Koperasi (HPP/Modal)
  feeSchool: number;       // Fee Sekolah (Margin Hak Sekolah)
  priceStudent: number;    // Harga Siswa = priceKopkar + feeSchool
  stock: number;           // Jumlah stok fisik di gudang koperasi (stock_gudang)
  stockRusak?: number;     // Stok barang rusak hasil retur
  stockVendor?: number;    // Jumlah stok fisik di tempat vendor (stock_vendor)
  minStock?: number;       // Batas minimum stok
  size?: string;           // Ukuran
  unit?: string;           // Satuan barang (pcs, pack, psg)
  storageLocation?: string; // Lokasi Penyimpanan
  supplierName?: string;   // Nama Supplier (penjahit, penerbit, dll)
  schoolName?: string;     // Nama Sekolah spesifik (jika khusus untuk 1 sekolah)
  imageUrl?: string;       // URL foto produk untuk storefront Kanvas PENABUR
  description?: string;    // Deskripsi & catatan bahan untuk orang tua
  variantGroup?: string;   // Kunci grouping varian ukuran di Kanvas (default fallback ke code/name)
  isKanvasActive?: boolean; // Apakah produk aktif ditampilkan di Kanvas PENABUR
}

// --- Order System ---

export type OrderStatus =
  | 'pending'                  // Menunggu persetujuan Koperasi
  | 'approved'                 // Disetujui Koperasi (siap dikirim)
  | 'shipped'                  // Barang sedang dikirim oleh Koperasi
  | 'received'                 // Barang telah diterima & dicek oleh Sekolah
  | 'cancellation_requested'   // Sekolah mengajukan pembatalan (menunggu approval Koperasi)
  | 'cancelled'                // Pesanan dibatalkan (oleh Koperasi atau disetujui dari permohonan Sekolah)
  | 'rejected';                // Ditolak awal oleh Koperasi

// Status Keuangan & Pelunasan
export type PaymentStatus = 'unpaid' | 'paid'; // Pelunasan pembayaran dari sekolah ke koperasi
export type FeeStatus = 'locked' | 'ready' | 'disbursed'; // Status pencairan fee sekolah

export interface OrderItem {
  productId?: string;
  code?: string;
  name: string;
  type: OrderItemType;
  quantity: number;
  size?: string;           // Added size field
  unit?: string;           // Satuan (pcs, pc, pack, psg)
  priceKopkar: number;     // Harga Koperasi satuan
  feeSchool: number;       // Fee Sekolah satuan
  priceStudent: number;    // Harga Siswa satuan (Kopkar + Fee)
}

export interface ShippingHistoryEntry {
  shippedAtDate: string;
  shippedAtTime: string;
  courierNotes?: string;
  shippedBy: string;
  shippedItems?: { productId?: string; name: string; type: string; shippedQty: number; kopkarQty?: number; vendorQty?: number; size?: string; }[];
  source?: 'gudang' | 'vendor';
  sourceKopkarNotes?: string;
  sourceVendorNotes?: string;
  isSusulan?: boolean;
}

export interface ShippingInfo {
  shippedAtDate: string;  // Contoh: '2026-09-17'
  shippedAtTime: string;  // Contoh: '10:30'
  courierNotes?: string;  // Contoh: 'Mobil Box Koperasi Plat B 1234 CD - Sopir Pak Joko'
  shippedBy: string;      // Nama staf Koperasi yang menginput kirim
  shippedItems?: { productId?: string; name: string; type: string; shippedQty: number; kopkarQty?: number; vendorQty?: number; size?: string; }[]; // Track partial shipments
  shippingHistory?: ShippingHistoryEntry[]; // Riwayat seluruh tahap pengiriman (tidak tertimpa saat kirim kekurangan)
  source?: 'gudang' | 'vendor'; // Menandakan apakah ini kirim dari gudang atau drop-ship
  sourceKopkarNotes?: string; // Catatan Gudang Koperasi
  sourceVendorNotes?: string; // Catatan Gudang Penjahit
}

export interface ReceiveInfo {
  receivedAt: string;     // ISO timestamp penerimaan
  receivedBy: string;     // Nama petugas sekolah yang menerima
  isChecked: boolean;     // Checklist verifikasi kondisi & kuantiti fisik
  notes?: string;         // Catatan saat penerimaan barang
  isPartial?: boolean;
  isSusulan?: boolean;
  receivedItems?: { productId?: string; name: string; type: string; size?: string; receivedQty: number; missingQty?: number }[];
}

export interface CancellationInfo {
  cancelledByRole: 'sekolah' | 'kopkar';
  cancelledByName: string;
  reason: string;
  cancelledAt: string;    // ISO timestamp pembatalan resmi
  requestedAt?: string;   // ISO timestamp jika diawali permohonan sekolah
}

export interface Order {
  id: string;
  schoolUserId: string;   // ID of the school user who created this order
  schoolName: string;      // Name of the school
  schoolLevel?: SchoolLevel; // Jenjang sekolah pemesan (TK/SD/SMP/SMA/SPK-SD/SPK-SMP/SPK-SMA)
  orderPhase?: 'Tahap 1' | 'Tambahan Tahap 1' | 'Tahap 2' | 'Tambahan Tahap 2' | 'Tambahan Mingguan' | 'On The Spot';
  academicYear?: string;   // Klasifikasi Tahun Ajaran eksplisit (misal: '2026/2027', '2027/2028')
  items: OrderItem[];
  status: OrderStatus;
  notes: string;           // Notes from school
  createdAt: string;

  // Financial Breakdown
  totalPriceKopkar: number;  // Total Modal Koperasi (Rp)
  totalFeeSchool: number;    // Total Fee Sekolah (Rp)
  totalPriceStudent: number; // Total Tagihan Siswa (Rp)

  // Status Pelunasan Pembayaran Sekolah -> Koperasi
  paymentStatus: PaymentStatus;
  paidAt?: string;
  paidNotes?: string;
  paymentReceiptUrl?: string;

  // Status Pencairan Fee Sekolah Koperasi -> Sekolah
  feeStatus: FeeStatus;
  feeDisbursedAt?: string;
  feeDisbursedBy?: string;
  feeDisbursedNotes?: string;

  // Approval/Rejection info
  processedBy?: string;
  processedAt?: string;
  rejectionReason?: string;

  // Shipping info
  shippingInfo?: ShippingInfo;

  // Receive info
  receiveInfo?: ReceiveInfo;
  receiveHistory?: ReceiveInfo[];

  // Cancellation info
  cancellationInfo?: CancellationInfo;

  // Verifikasi Koordinator Jenjang (Opsi A - Rekonsiliasi selisih kirim vs terima)
  coordinatorVerifiedAt?: string;
  coordinatorVerifiedBy?: string;
  coordinatorNotes?: string;
}

// --- Retur Barang System ---

export type ReturnStatus = 'pending' | 'koperasi_confirmed' | 'sekolah_dikirim' | 'koperasi_diterima' | 'rejected';

export interface ReturnItem {
  productId?: string;
  productCode?: string;
  productName: string;
  size?: string;
  quantity: number;
  itemReason?: string;
}

export type ReturnCategory = 'reguler' | 'stok_akhir';

export interface ReturnRequest {
  id: string;
  schoolUserId: string;
  schoolName: string;
  schoolLevel?: SchoolLevel;
  academicYear?: string;      // Tahun Ajaran Asal Barang retur
  returnCategory?: ReturnCategory | string; // 'reguler' | 'stok_akhir'
  items: ReturnItem[];
  reasonCategory?: string;    // Kategori alasan: Rusak, Cacat Jahitan, Salah Ukuran, Kelebihan, dll
  reason: string;             // Alasan retur detail
  departureDate: string;      // Tanggal keberangkatan barang (YYYY-MM-DD)
  departureTime: string;      // Jam keberangkatan barang (HH:mm)
  shippingNote?: string;      // Catatan pengiriman/armada/sopir
  status: ReturnStatus;
  createdAt: string;          // ISO timestamp pengajuan
  
  // Filled when koperasi confirmed
  confirmedAt?: string;
  confirmedByName?: string;
  
  // Filled when sekolah dikirim
  sekolahDikirimAt?: string;
  sekolahDikirimNotes?: string;
  
  // Filled when koperasi diterima
  koperasiDiterimaAt?: string;
  koperasiDiterimaByName?: string;
  koperasiDiterimaNotes?: string;
  isRestocked?: boolean;      // Apakah barang dimasukkan kembali ke stok fisik

  // Filled when rejected
  rejectedAt?: string;
  rejectedByName?: string;
  rejectionReason?: string;
}

// --- Vendor Payables (Hutang Koperasi ke Vendor) ---
export interface VendorPayable {
  id: string;
  vendorName: string;
  orderId: string;
  schoolName: string;
  academicYear?: string;
  totalAmount: number;
  status: 'pending' | 'paid';
  createdAt: string;
  paidAt?: string;
}

// --- Kanvas PENABUR (Pesanan Orang Tua / Siswa -> Sekolah -> Invoice/Kwitansi) ---
export type ParentOrderStatus = 'submitted' | 'confirmed' | 'ready_pickup' | 'completed' | 'cancelled';
export type ParentPaymentStatus = 'unpaid' | 'pending_verification' | 'paid';

export interface ParentOrderItem {
  id?: string;
  parentOrderId: string;
  productId?: string;
  productCode?: string;
  productName: string;
  category: OrderItemType;
  size?: string;
  unit: string;
  quantity: number;
  priceKopkar: number;
  feeSchool: number;
  priceStudent: number;
  subtotal: number;
}

export interface ParentOrder {
  id: string;
  parentAuthUserId?: string;
  schoolUserId?: string;
  schoolName: string;
  schoolLevel?: SchoolLevel;
  studentName: string;
  studentClass?: string;
  parentName: string;
  parentPhone?: string;
  parentEmail?: string;
  orderPhase?: string;
  academicYear?: string;
  totalKopkar: number;
  totalFeeSchool: number;
  totalAmount: number;
  paymentMethod?: string;
  paymentStatus: ParentPaymentStatus;
  paymentReceiptUrl?: string;
  paidAt?: string;
  status: ParentOrderStatus;
  linkedAksaraOrderId?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
  items: ParentOrderItem[];
}

// --- Ledger Mutasi Stok Sentral ---
export interface StockMutation {
  id: string;
  createdAt: string;
  productId: string;
  vendorId?: string;
  mutationSource: 'gudang' | 'vendor' | 'rusak';
  delta: number;
  balanceAfter: number;
  refType: string;
  refId?: string;
  actorUserId?: string;
  actorName?: string;
  notes?: string;
}

// --- Mutasi Stok Antar Sekolah Se-Jenjang (Disetujui Koordinator Jenjang) ---
export type SchoolStockMutationStatus =
  | 'pending'
  | 'approved'
  | 'shipped'
  | 'received'
  | 'rejected'
  | 'cancelled';

export interface SchoolStockMutationItem {
  productId?: string;
  code?: string;
  name: string;
  size?: string;
  quantity: number;
  priceKopkar?: number;
  feeSchool?: number;
  priceStudent?: number;
}

export interface SchoolStockMutation {
  id: string;
  academicYear: string;
  schoolLevel: string;
  fromSchoolName: string;
  toSchoolName: string;
  requestedBy?: string;
  requestedByRole?: string;
  status: SchoolStockMutationStatus;
  items: SchoolStockMutationItem[];
  notes?: string;
  approvedBy?: string;
  approvedAt?: string;
  shippedBy?: string;
  shippedAt?: string;
  receivedBy?: string;
  receivedAt?: string;
  rejectedReason?: string;
  createdAt: string;
  updatedAt?: string;
}
