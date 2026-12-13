-- ============ DELTA #11 — overnight payments fixes (2026-12-12) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- -> SQL Editor -> paste this whole file -> Run. Run it in that project
-- only, after the earlier deltas. Do NOT run from the app, and do not run
-- it in any other project.
--
-- WHAT IT DOES:
--   1. payment_links.method check gains 'easypaisa' (the pay page and the
--      seller Payments tab already offer Easypaisa; the table check did
--      not, so creating an Easypaisa link failed at the database).
--   2. invoices gains link_id (the payment link an invoice came from) and
--      label (human-readable invoice label), plus a unique partial index
--      on link_id so one payment link can never produce two invoices.
--
-- IDEMPOTENT: safe to re-run. The constraint is dropped if it exists and
-- recreated with the same definition; columns are added only if missing;
-- the index is created only if missing. Running it twice changes nothing
-- the second time and deletes no data.
--
-- NOTE: this file is the delta to run live. The coordinator mirrors it
-- into schema.sql separately.

-- ---------- 1) payment_links: allow 'easypaisa' ----------
alter table public.payment_links
  drop constraint if exists payment_links_method_check;
alter table public.payment_links
  add constraint payment_links_method_check
  check (method in ('jazzcash', 'easypaisa', 'bank', 'cash', 'card'));

-- ---------- 2) invoices: link_id + label ----------
alter table public.invoices
  add column if not exists link_id uuid
    references public.payment_links (id) on delete set null;
alter table public.invoices
  add column if not exists label text;

-- One invoice per payment link (rows without a link are unaffected).
create unique index if not exists invoices_link_id_unique
  on public.invoices (link_id)
  where link_id is not null;
