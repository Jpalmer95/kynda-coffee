-- Migration 059: Next-Gen Kynda Platform & Multi-Vendor Dropship Studio
-- 1. Phase 9.2: Per-item completion timestamps on shift checklists
-- 2. Persistent DB-backed QR Tables (replaces localStorage-only admin page)
-- 3. Custom Dropship Quotes audit table + `custom-print-files` Storage bucket

-- 1) Shift Checklist Per-Item Timestamps
ALTER TABLE IF EXISTS public.checklist_completions
  ADD COLUMN IF NOT EXISTS completed_item_ts JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2) Persistent QR Tables for Café / Patio / Bar Table Ordering
CREATE TABLE IF NOT EXISTS public.qr_tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'Main Floor',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.qr_tables ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "qr_tables_team_read" ON public.qr_tables;
CREATE POLICY "qr_tables_team_read"
  ON public.qr_tables
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(coalesce(p.role, '')) IN ('owner', 'admin', 'manager', 'lead', 'team_lead', 'staff', 'employee', 'team', 'barista')
    )
  );

DROP POLICY IF EXISTS "qr_tables_manager_write" ON public.qr_tables;
CREATE POLICY "qr_tables_manager_write"
  ON public.qr_tables
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(coalesce(p.role, '')) IN ('owner', 'admin', 'manager', 'lead', 'team_lead')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(coalesce(p.role, '')) IN ('owner', 'admin', 'manager', 'lead', 'team_lead')
    )
  );

-- 3) Verified Custom Dropship Quotes Audit Table (Owner-only visibility)
CREATE TABLE IF NOT EXISTS public.custom_order_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT,
  quantity INTEGER NOT NULL DEFAULT 1,
  quote_source TEXT NOT NULL,
  vendor_total_cost_cents INTEGER NOT NULL,
  retail_total_cents INTEGER NOT NULL,
  stripe_fee_cents INTEGER NOT NULL,
  kynda_net_profit_cents INTEGER NOT NULL,
  realized_margin_pct NUMERIC(6,4) NOT NULL,
  placements JSONB NOT NULL DEFAULT '[]'::jsonb,
  customization_3d JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.custom_order_quotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "custom_order_quotes_owner_only" ON public.custom_order_quotes;
CREATE POLICY "custom_order_quotes_owner_only"
  ON public.custom_order_quotes
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(coalesce(p.role, '')) IN ('owner', 'admin')
    )
  );

-- 4) Supabase Storage Bucket for 300-DPI Composited Custom Print Files
-- Public read so fulfillment partners (Printful / Printify / Gelato / Slant 3D)
-- can fetch print-ready PNGs directly during order manufacturing.
INSERT INTO storage.buckets (id, name, public)
VALUES ('custom-print-files', 'custom-print-files', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "custom_print_files_public_read" ON storage.objects;
CREATE POLICY "custom_print_files_public_read"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'custom-print-files');
