-- =============================================================================
-- MedicOS · eventos de calendario importados (.ics)
--
-- Bloques de tiempo que el médico trae de otro calendario (Google, Outlook,
-- Apple): cirugías, guardias, congresos… Se muestran en la agenda como tiempo
-- ocupado. No son citas: no tienen paciente ni cobro.
-- Reimportar el mismo archivo no duplica: (doctor, origen, UID, inicio) es único.
-- =============================================================================

create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.doctors (id) on delete cascade,
  source text not null default 'ics',
  external_uid text not null,
  title text not null default '',
  location text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  all_day boolean not null default false,
  created_at timestamptz not null default now(),
  check (ends_at >= starts_at),
  unique (doctor_id, source, external_uid, starts_at)
);
create index calendar_events_doctor_starts_idx on public.calendar_events (doctor_id, starts_at);

alter table public.calendar_events enable row level security;

create policy "calendar_events: solo del médico" on public.calendar_events
  for all to authenticated
  using (doctor_id = public.current_doctor_id())
  with check (doctor_id = public.current_doctor_id());
