-- ============ DELTA #17 — structured booking datetime (wave 6) ============
-- Run AFTER delta16b_cross_tenant.sql. Idempotent; safe to re-run.
-- (Parent: mirror into schema.sql; this file deliberately does not
-- edit schema.sql.)
--
-- Gap: bookings stored only the visitor's free-text appointment
-- ("tomorrow at 4 pm"). The Calendar tab sorted that text
-- alphabetically and could only offer .ics / Google Calendar export
-- when the text happened to carry an explicit year — a relative
-- phrase cannot be re-read later, because "tomorrow" meant tomorrow
-- on the day it was said.
--
-- Fix: two nullable columns. At collection time the app parses the
-- visitor's words deterministically (lib/bookings
-- parseAppointmentDateTime: relative today/tomorrow/weekday, explicit
-- month-name and unambiguous numeric dates, one unambiguous clock
-- time, read in the agent's timezone) and stores the start instant
-- plus the timezone it was read in. Ambiguous words ("tomorrow
-- evening", "04/05/2026") store NULLs and keep the free text exactly
-- as said — never a guessed instant.
--
-- Legacy rows are deliberately NOT backfilled: their relative phrases
-- referred to the day they were collected, and free text cannot be
-- parsed reliably in SQL. They keep appointment_at NULL and the
-- Calendar shows their words honestly (explicit-year legacy text can
-- still be exported, read in the agent's timezone).
--
-- Security: no policy changes. Row-level policies already cover the
-- new columns — bookings_own (seller/admin), bookings_public_insert
-- (anon, active agent of that seller+client, delta14 seller_is_live
-- gate), and the delta15 guard_client_ownership trigger all judge
-- the row as a whole, new columns included. An anon visitor could
-- already write arbitrary appointment text for an active agent; the
-- structured columns add no new reach, and the checks below bound
-- them to sane values. No data is deleted or rewritten.

alter table public.bookings
  add column if not exists appointment_at timestamptz;
alter table public.bookings
  add column if not exists appointment_timezone text;

comment on column public.bookings.appointment_at is
  'Structured appointment start instant (UTC), parsed at collection time from the visitor''s words. NULL = no unambiguous date/time was given; see appointment free text.';
comment on column public.bookings.appointment_timezone is
  'IANA timezone the visitor''s date/time was read in (the agent''s timezone). Set exactly when appointment_at is set.';

-- Constraints (added once; re-runs skip existing ones). Existing rows
-- have NULLs in both columns, so they satisfy every check.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bookings_appointment_pair_check'
      and conrelid = 'public.bookings'::regclass
  ) then
    alter table public.bookings
      add constraint bookings_appointment_pair_check
      check ((appointment_at is null) = (appointment_timezone is null));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'bookings_appointment_timezone_check'
      and conrelid = 'public.bookings'::regclass
  ) then
    alter table public.bookings
      add constraint bookings_appointment_timezone_check
      check (
        appointment_timezone is null
        or appointment_timezone ~ '^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$'
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'bookings_appointment_at_range_check'
      and conrelid = 'public.bookings'::regclass
  ) then
    alter table public.bookings
      add constraint bookings_appointment_at_range_check
      check (
        appointment_at is null
        or (appointment_at >= '2000-01-01'::timestamptz
            and appointment_at < '2100-01-01'::timestamptz)
      );
  end if;
end $$;

-- Calendar reads: a seller's bookings by real appointment instant.
create index if not exists bookings_seller_appointment_at_idx
  on public.bookings (seller_id, appointment_at)
  where appointment_at is not null;
