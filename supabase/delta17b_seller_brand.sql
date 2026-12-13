-- ============ DELTA #17b (Wave 6: per-seller white-label brand) ============
-- Gap: sellers set branding (name / logo / accent in seller_branding),
-- but every client-facing surface still showed the platform brand —
-- the client signup link (#/join/<sellerId>), the client portal and
-- its sign-in (#/portal/<clientId>), the public pay page
-- (#/pay/<token>), the public test link and the embed chat. The
-- branding table is seller-own-only under RLS (branding_own) and anon
-- has no grant on it, so a signed-out client could never read the
-- brand of the seller whose link they opened.
--
-- Fix: ONE narrow SECURITY DEFINER read, get_seller_brand, callable by
-- anon + authenticated. It resolves the seller from exactly one of
-- (seller id, client id, payment-link token) — the identifier the
-- surface's own URL already carries — and returns ONLY the public
-- brand fields: brand name, logo URL, accent colour, plus the
-- seller's display name. No email, no payment details, no domain /
-- WhatsApp / calendar fields, no keys. A seller who is suspended,
-- expired or unknown returns NO row (the UI then shows the honest
-- platform fallback), reusing delta14's seller_is_live so "live"
-- means exactly the same thing everywhere.
--
-- Writes are untouched: branding stays seller-editable only through
-- the existing branding_own policy and the delta14 status guard
-- (verified/connected remain owner/server-set). This delta adds no
-- table, no column and no policy.
--
-- Idempotent (create or replace + revoke/grant). Run AFTER delta14
-- (needs public.seller_is_live) — in the normal sequence that means
-- after delta16b, alongside the other wave-6 deltas. Until it runs,
-- the UI's brand lookup fails soft and every surface keeps showing
-- the platform brand exactly as before; nothing breaks.

create or replace function public.get_seller_brand(
  p_seller_id uuid default null,
  p_client_id uuid default null,
  p_pay_token text default null
)
returns table (
  brand_name text,
  logo_url text,
  accent_color text,
  seller_name text
)
language sql
stable
security definer
set search_path = public
as $$
  with resolved as (
    select case
      when p_seller_id is not null then p_seller_id
      when p_client_id is not null then
        (select c.seller_id from public.clients c where c.id = p_client_id)
      when nullif(btrim(coalesce(p_pay_token, '')), '') is not null then
        (select l.seller_id from public.payment_links l
          where l.token = btrim(p_pay_token))
    end as seller_id,
    -- Exactly one identifier: zero or several is a caller bug, and
    -- guessing which seller was meant could brand a surface with the
    -- wrong seller. No row is the safe answer.
    (
      (p_seller_id is not null)::int
      + (p_client_id is not null)::int
      + (nullif(btrim(coalesce(p_pay_token, '')), '') is not null)::int
    ) as id_count
  )
  select
    nullif(btrim(coalesce(b.brand_name, '')), ''),
    -- A logo is rendered as <img src> on public pages. Cap the size
    -- here so a huge data URL is never shipped to every visitor; the
    -- UI additionally allow-lists the URL scheme before rendering.
    case when b.logo_url is not null and length(b.logo_url) <= 2000000
         then b.logo_url end,
    -- Only the three monochrome shades the dashboard offers; the
    -- legacy column default (#1d6fe0) and anything else read as the
    -- default shade, same rule as the seller dashboard itself.
    case when lower(coalesce(b.accent_color, '')) in ('#111111', '#3f3f46', '#6b7280')
         then lower(b.accent_color) else '#111111' end,
    nullif(btrim(coalesce(s.name, '')), '')
  from resolved r
  join public.sellers s on s.id = r.seller_id
  left join public.seller_branding b on b.seller_id = s.id
  where r.id_count = 1
    and public.seller_is_live(s.id);
$$;

revoke execute on function public.get_seller_brand(uuid, uuid, text) from public;
grant execute on function public.get_seller_brand(uuid, uuid, text) to anon, authenticated;
