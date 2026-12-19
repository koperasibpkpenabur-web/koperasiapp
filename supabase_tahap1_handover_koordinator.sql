-- ==============================================================================
-- AKSARA & KANVAS PENABUR: MIGRASI DATABASE TAHAP 1 (SIAP TAHAP 2 & TAHAP 3)
-- Jalankan skrip ini 1x di Supabase SQL Editor (aman dijalankan ulang / IF NOT EXISTS)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. KOLOM ANTI-MANIPULASI SERAH TERIMA, INVOICE, & PIN 4 DIGIT DI parent_orders
-- ------------------------------------------------------------------------------
ALTER TABLE public.parent_orders
  ADD COLUMN IF NOT EXISTS pickup_pin text,
  ADD COLUMN IF NOT EXISTS invoice_number text,
  ADD COLUMN IF NOT EXISTS invoice_printed_at timestamptz,
  ADD COLUMN IF NOT EXISTS invoice_printed_by text,
  ADD COLUMN IF NOT EXISTS handover_mode text,
  ADD COLUMN IF NOT EXISTS handover_recipient_name text,
  ADD COLUMN IF NOT EXISTS handover_recipient_relation text,
  ADD COLUMN IF NOT EXISTS handover_override_reason text,
  ADD COLUMN IF NOT EXISTS needs_audit boolean DEFAULT false;

-- Backfill pickup_pin (4 digit acak 1000-9999) & invoice_number untuk pesanan lama yang belum punya
UPDATE public.parent_orders
SET
  pickup_pin = COALESCE(pickup_pin, LPAD((FLOOR(RANDOM() * 9000) + 1000)::int::text, 4, '0')),
  invoice_number = COALESCE(invoice_number, 'INV-' || id)
WHERE pickup_pin IS NULL OR invoice_number IS NULL;

-- ------------------------------------------------------------------------------
-- 2. TABEL TERPISAH TANDA TANGAN DIGITAL (VEKTOR SVG — LAZY LOAD HEMAT BANDWIDTH)
--    Disimpan terpisah dari parent_orders agar 0 KB bandwidth saat buka daftar pesanan!
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.parent_order_signatures (
  parent_order_id text PRIMARY KEY REFERENCES public.parent_orders(id) ON DELETE CASCADE,
  signature_svg text NOT NULL,
  signer_name text,
  signer_relation text,
  signed_at timestamptz DEFAULT now(),
  signed_by_staff text
);

ALTER TABLE public.parent_order_signatures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "parent_order_signatures_select_all" ON public.parent_order_signatures;
CREATE POLICY "parent_order_signatures_select_all" ON public.parent_order_signatures
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "parent_order_signatures_insert_all" ON public.parent_order_signatures;
CREATE POLICY "parent_order_signatures_insert_all" ON public.parent_order_signatures
  FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "parent_order_signatures_update_all" ON public.parent_order_signatures;
CREATE POLICY "parent_order_signatures_update_all" ON public.parent_order_signatures
  FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "parent_order_signatures_delete_all" ON public.parent_order_signatures;
CREATE POLICY "parent_order_signatures_delete_all" ON public.parent_order_signatures
  FOR DELETE TO anon, authenticated USING (true);

-- ------------------------------------------------------------------------------
-- 3. PERSIAPAN TAHAP 2 & 3: TABEL MUTASI ANTAR SEKOLAH SE-JENJANG
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.school_stock_mutations (
  id text PRIMARY KEY,
  academic_year text,
  school_level text,
  from_school_name text NOT NULL,
  to_school_name text NOT NULL,
  requested_by text,
  requested_by_role text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'shipped', 'received', 'rejected', 'cancelled')),
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  approved_by text,
  approved_at timestamptz,
  shipped_by text,
  shipped_at timestamptz,
  received_by text,
  received_at timestamptz,
  rejected_reason text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.school_stock_mutations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "school_stock_mutations_all" ON public.school_stock_mutations;
CREATE POLICY "school_stock_mutations_all" ON public.school_stock_mutations
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 4. PERSIAPAN TAHAP 2 & 3: KOLOM KOORDINATOR JENJANG & KATEGORI RETUR STOK AKHIR
-- ------------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS coordinator_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS coordinator_verified_by text,
  ADD COLUMN IF NOT EXISTS coordinator_notes text;

ALTER TABLE public.returns
  ADD COLUMN IF NOT EXISTS return_category text DEFAULT 'reguler';

-- Izinkan role 'koordinator_jenjang' jika tabel app_users memiliki check constraint pada kolom role
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.app_users'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.app_users DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'app_users') THEN
    ALTER TABLE public.app_users
      ADD CONSTRAINT app_users_role_check
      CHECK (role IN ('admin', 'kopkar', 'sekolah', 'pengurus', 'guru_ots', 'koordinator_jenjang'));
  END IF;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;
