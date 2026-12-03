-- =============================================================================
-- Clinic SaaS foundation
--
-- One shared database serves many clinics ("tenants"). Every clinic-owned row
-- carries a clinic_id, and Row Level Security (RLS) makes sure a signed-in
-- user can only ever see rows from clinics they belong to, with what they can
-- do depending on their role in that clinic.
-- =============================================================================

create extension if not exists btree_gist with schema extensions;

-- Helper functions live in a schema the public API does not expose.
create schema if not exists private;
grant usage on schema private to authenticated, anon;

-- -----------------------------------------------------------------------------
-- Types
-- -----------------------------------------------------------------------------
create type public.app_role as enum (
  'owner', 'doctor', 'receptionist', 'nurse', 'accountant', 'patient'
);

create type public.appointment_status as enum (
  'booked', 'confirmed', 'checked_in', 'completed', 'cancelled', 'no_show'
);

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------

-- A clinic (tenant). branding and settings are the "customization through
-- config" part: each clinic gets its own name, colour, logo, hours and rules
-- without any code change.
create table public.clinics (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name        text not null,
  branding    jsonb not null default '{}'::jsonb,   -- { "primary_color": "#0f766e", "logo_url": "..." }
  settings    jsonb not null default '{}'::jsonb,   -- { "timezone": "Africa/Cairo", "slot_minutes": 30 }
  created_at  timestamptz not null default now()
);

-- One row per signed-up person (linked 1:1 to Supabase Auth's auth.users).
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text,
  phone       text,
  created_at  timestamptz not null default now()
);

-- Who belongs to which clinic, and in what role. A person can belong to
-- several clinics (e.g. a doctor working in two places).
create table public.clinic_members (
  id          uuid primary key default gen_random_uuid(),
  clinic_id   uuid not null references public.clinics (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        public.app_role not null,
  created_at  timestamptz not null default now(),
  unique (clinic_id, user_id)
);
create index on public.clinic_members (user_id);

create table public.doctors (
  id            uuid primary key default gen_random_uuid(),
  clinic_id     uuid not null references public.clinics (id) on delete cascade,
  user_id       uuid references auth.users (id) on delete set null,
  display_name  text not null,
  specialty     text,
  slot_minutes  int  not null default 30 check (slot_minutes between 5 and 240),
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
create index on public.doctors (clinic_id);

-- Weekly working hours for each doctor, in the clinic's local time.
-- weekday: 0 = Sunday ... 6 = Saturday.
create table public.doctor_availability (
  id          uuid primary key default gen_random_uuid(),
  clinic_id   uuid not null references public.clinics (id) on delete cascade,
  doctor_id   uuid not null references public.doctors (id) on delete cascade,
  weekday     smallint not null check (weekday between 0 and 6),
  start_time  time not null,
  end_time    time not null,
  check (end_time > start_time)
);
create index on public.doctor_availability (doctor_id, weekday);

create table public.patients (
  id             uuid primary key default gen_random_uuid(),
  clinic_id      uuid not null references public.clinics (id) on delete cascade,
  user_id        uuid references auth.users (id) on delete set null,  -- set when the patient has a login
  full_name      text not null,
  phone          text,
  date_of_birth  date,
  created_at     timestamptz not null default now(),
  unique (clinic_id, user_id)
);
create index on public.patients (clinic_id);

create table public.appointments (
  id          uuid primary key default gen_random_uuid(),
  clinic_id   uuid not null references public.clinics (id) on delete cascade,
  doctor_id   uuid not null references public.doctors (id) on delete restrict,
  patient_id  uuid not null references public.patients (id) on delete restrict,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  status      public.appointment_status not null default 'booked',
  reason      text,
  created_by  uuid references auth.users (id) default auth.uid(),
  created_at  timestamptz not null default now(),
  check (ends_at > starts_at),
  -- The database itself refuses double-booking a doctor.
  constraint no_double_booking exclude using gist (
    doctor_id with =,
    tstzrange(starts_at, ends_at) with &&
  ) where (status not in ('cancelled', 'no_show'))
);
create index on public.appointments (clinic_id, starts_at);
create index on public.appointments (patient_id);

-- Who changed what, and when. Written only by triggers.
create table public.audit_log (
  id          bigint generated always as identity primary key,
  clinic_id   uuid,
  actor_id    uuid,
  table_name  text not null,
  record_id   uuid,
  action      text not null,
  old_data    jsonb,
  new_data    jsonb,
  at          timestamptz not null default now()
);
create index on public.audit_log (clinic_id, at desc);

-- -----------------------------------------------------------------------------
-- Same-clinic integrity: a row can only point at doctors/patients of its own
-- clinic, so one tenant's data can never be stitched to another's.
-- -----------------------------------------------------------------------------
create or replace function private.check_same_clinic()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'appointments' then
    if not exists (select 1 from public.doctors d where d.id = new.doctor_id and d.clinic_id = new.clinic_id)
       or not exists (select 1 from public.patients p where p.id = new.patient_id and p.clinic_id = new.clinic_id) then
      raise exception 'Doctor and patient must belong to the same clinic as the appointment';
    end if;
  elsif tg_table_name = 'doctor_availability' then
    if not exists (select 1 from public.doctors d where d.id = new.doctor_id and d.clinic_id = new.clinic_id) then
      raise exception 'Doctor must belong to the same clinic';
    end if;
  end if;
  return new;
end $$;

create trigger appointments_same_clinic before insert or update on public.appointments
  for each row execute function private.check_same_clinic();
create trigger availability_same_clinic before insert or update on public.doctor_availability
  for each row execute function private.check_same_clinic();

-- A row can never be moved to another clinic after it is created.
create or replace function private.prevent_clinic_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.clinic_id is distinct from old.clinic_id then
    raise exception 'clinic_id cannot be changed';
  end if;
  return new;
end $$;

create trigger patients_keep_clinic before update on public.patients
  for each row execute function private.prevent_clinic_change();
create trigger appointments_keep_clinic before update on public.appointments
  for each row execute function private.prevent_clinic_change();
create trigger doctors_keep_clinic before update on public.doctors
  for each row execute function private.prevent_clinic_change();
create trigger availability_keep_clinic before update on public.doctor_availability
  for each row execute function private.prevent_clinic_change();
create trigger members_keep_clinic before update on public.clinic_members
  for each row execute function private.prevent_clinic_change();

-- -----------------------------------------------------------------------------
-- Role helpers used by the RLS policies.
-- SECURITY DEFINER lets them read clinic_members without tripping over
-- clinic_members' own policies (which would otherwise recurse).
-- -----------------------------------------------------------------------------
create or replace function private.has_role(p_clinic uuid, p_roles public.app_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.clinic_members m
    where m.clinic_id = p_clinic
      and m.user_id = (select auth.uid())
      and m.role = any (p_roles)
  );
$$;

create or replace function private.is_member(p_clinic uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.clinic_members m
    where m.clinic_id = p_clinic and m.user_id = (select auth.uid())
  );
$$;

-- Any role except patient.
create or replace function private.is_staff(p_clinic uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_role(p_clinic, array['owner','doctor','receptionist','nurse','accountant']::public.app_role[]);
$$;

-- Staff who manage the schedule and patient records.
create or replace function private.is_front_desk(p_clinic uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_role(p_clinic, array['owner','doctor','receptionist','nurse']::public.app_role[]);
$$;

create or replace function private.is_own_patient(p_patient uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.patients p
    where p.id = p_patient and p.user_id = (select auth.uid())
  );
$$;

grant execute on all functions in schema private to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.clinics             enable row level security;
alter table public.profiles            enable row level security;
alter table public.clinic_members      enable row level security;
alter table public.doctors             enable row level security;
alter table public.doctor_availability enable row level security;
alter table public.patients            enable row level security;
alter table public.appointments        enable row level security;
alter table public.audit_log           enable row level security;

-- clinics: name and branding are public (needed to show a clinic's branded
-- sign-in page). Only the owner can change them.
create policy "clinics are publicly readable" on public.clinics
  for select to anon, authenticated using (true);
create policy "owners update their clinic" on public.clinics
  for update to authenticated
  using (private.has_role(id, array['owner']::public.app_role[]))
  with check (private.has_role(id, array['owner']::public.app_role[]));

-- profiles: you see and edit your own; staff see profiles of people in their clinic.
create policy "read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "staff read profiles of their clinic" on public.profiles
  for select to authenticated using (
    exists (
      select 1 from public.clinic_members m
      where m.user_id = profiles.id and private.is_staff(m.clinic_id)
    )
  );
create policy "update own profile" on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- clinic_members: you see your own memberships; staff see the clinic's
-- members; only owners add, change or remove members.
create policy "read own memberships" on public.clinic_members
  for select to authenticated using (user_id = (select auth.uid()));
create policy "staff read clinic members" on public.clinic_members
  for select to authenticated using (private.is_staff(clinic_id));
create policy "owners manage members" on public.clinic_members
  for all to authenticated
  using (private.has_role(clinic_id, array['owner']::public.app_role[]))
  with check (private.has_role(clinic_id, array['owner']::public.app_role[]));

-- doctors: every member (patients too) sees the clinic's doctors, to book.
create policy "members read doctors" on public.doctors
  for select to authenticated using (private.is_member(clinic_id));
create policy "owners manage doctors" on public.doctors
  for all to authenticated
  using (private.has_role(clinic_id, array['owner']::public.app_role[]))
  with check (private.has_role(clinic_id, array['owner']::public.app_role[]));

create policy "members read availability" on public.doctor_availability
  for select to authenticated using (private.is_member(clinic_id));
create policy "owners manage availability" on public.doctor_availability
  for all to authenticated
  using (private.has_role(clinic_id, array['owner']::public.app_role[]))
  with check (private.has_role(clinic_id, array['owner']::public.app_role[]));
create policy "doctors manage own availability" on public.doctor_availability
  for all to authenticated
  using (exists (select 1 from public.doctors d where d.id = doctor_id and d.user_id = (select auth.uid())))
  with check (exists (select 1 from public.doctors d where d.id = doctor_id and d.user_id = (select auth.uid())));

-- patients: staff see the clinic's patients; a patient sees only themself.
create policy "staff read patients" on public.patients
  for select to authenticated using (private.is_staff(clinic_id));
create policy "patients read own record" on public.patients
  for select to authenticated using (user_id = (select auth.uid()));
create policy "front desk adds patients" on public.patients
  for insert to authenticated with check (private.is_front_desk(clinic_id));
create policy "front desk updates patients" on public.patients
  for update to authenticated
  using (private.is_front_desk(clinic_id)) with check (private.is_front_desk(clinic_id));
create policy "patients update own record" on public.patients
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- appointments: staff see the whole clinic schedule; patients see their own.
create policy "staff read appointments" on public.appointments
  for select to authenticated using (private.is_staff(clinic_id));
create policy "patients read own appointments" on public.appointments
  for select to authenticated using (private.is_own_patient(patient_id));
create policy "front desk books appointments" on public.appointments
  for insert to authenticated with check (private.is_front_desk(clinic_id));
-- Patients book through public.book_appointment(), which checks the slot is free.
create policy "front desk updates appointments" on public.appointments
  for update to authenticated
  using (private.is_front_desk(clinic_id)) with check (private.is_front_desk(clinic_id));
-- Patients cancel through public.set_appointment_status(), not direct updates.

-- audit_log: owners can read their clinic's log. Nobody writes it directly.
create policy "owners read audit log" on public.audit_log
  for select to authenticated using (private.has_role(clinic_id, array['owner']::public.app_role[]));

-- Table privileges for the API roles (RLS still applies on top of these).
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;

-- -----------------------------------------------------------------------------
-- Audit trail
-- -----------------------------------------------------------------------------
create or replace function private.write_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb := to_jsonb(coalesce(new, old));
begin
  insert into public.audit_log (clinic_id, actor_id, table_name, record_id, action, old_data, new_data)
  values (
    (rec ->> 'clinic_id')::uuid,
    auth.uid(),
    tg_table_name,
    (rec ->> 'id')::uuid,
    lower(tg_op),
    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end
  );
  return coalesce(new, old);
end $$;

create trigger audit_appointments after insert or update or delete on public.appointments
  for each row execute function private.write_audit();
create trigger audit_patients after insert or update or delete on public.patients
  for each row execute function private.write_audit();
create trigger audit_clinic_members after insert or update or delete on public.clinic_members
  for each row execute function private.write_audit();
create trigger audit_doctors after insert or update or delete on public.doctors
  for each row execute function private.write_audit();

-- -----------------------------------------------------------------------------
-- New sign-ups get a profile row automatically.
-- -----------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (new.id, new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'phone')
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- -----------------------------------------------------------------------------
-- API functions (called from the app with supabase.rpc(...))
-- -----------------------------------------------------------------------------

-- A signed-in user joins a clinic as a patient.
create or replace function public.join_clinic_as_patient(p_clinic_slug text, p_full_name text, p_phone text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_clinic uuid;
  v_patient uuid;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if coalesce(trim(p_full_name), '') = '' then raise exception 'Full name is required'; end if;

  select id into v_clinic from public.clinics where slug = p_clinic_slug;
  if v_clinic is null then raise exception 'Clinic not found'; end if;

  insert into public.clinic_members (clinic_id, user_id, role)
  values (v_clinic, v_uid, 'patient')
  on conflict (clinic_id, user_id) do nothing;

  insert into public.patients (clinic_id, user_id, full_name, phone)
  values (v_clinic, v_uid, trim(p_full_name), nullif(trim(p_phone), ''))
  on conflict (clinic_id, user_id) do update set full_name = excluded.full_name
  returning id into v_patient;

  return v_patient;
end $$;

-- Free start times for one doctor on one day. Runs as definer so patients can
-- see which times are taken without seeing who took them.
create or replace function public.available_slots(p_doctor uuid, p_day date)
returns table (starts_at timestamptz) language plpgsql stable security definer set search_path = '' as $$
declare
  v_clinic uuid;
  v_tz     text;
  v_len    interval;
begin
  select d.clinic_id, coalesce(c.settings ->> 'timezone', 'Africa/Cairo'), make_interval(mins => d.slot_minutes)
    into v_clinic, v_tz, v_len
  from public.doctors d join public.clinics c on c.id = d.clinic_id
  where d.id = p_doctor and d.active;

  if v_clinic is null or not private.is_member(v_clinic) then
    return;  -- unknown doctor, or not your clinic: nothing to show
  end if;

  return query
  select s.slot
  from public.doctor_availability a,
       lateral generate_series(
         (p_day + a.start_time) at time zone v_tz,
         (p_day + a.end_time)   at time zone v_tz - v_len,
         v_len
       ) as s(slot)
  where a.doctor_id = p_doctor
    and a.weekday = extract(dow from p_day)
    and s.slot > now()
    and not exists (
      select 1 from public.appointments ap
      where ap.doctor_id = p_doctor
        and ap.status not in ('cancelled', 'no_show')
        and tstzrange(ap.starts_at, ap.ends_at) && tstzrange(s.slot, s.slot + v_len)
    )
  order by 1;
end $$;

-- Book an appointment in a free slot. Front-desk staff can book for any
-- patient of their clinic; a patient can book only for themself.
create or replace function public.book_appointment(p_doctor uuid, p_patient uuid, p_starts_at timestamptz, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_clinic uuid;
  v_len    interval;
  v_id     uuid;
begin
  select d.clinic_id, make_interval(mins => d.slot_minutes) into v_clinic, v_len
  from public.doctors d where d.id = p_doctor and d.active;
  if v_clinic is null then raise exception 'Doctor not found'; end if;

  if not exists (select 1 from public.patients p where p.id = p_patient and p.clinic_id = v_clinic) then
    raise exception 'Patient not found in this clinic';
  end if;
  if not (private.is_front_desk(v_clinic)
          or (private.is_own_patient(p_patient)
              and private.has_role(v_clinic, array['patient']::public.app_role[]))) then
    raise exception 'Not allowed to book for this patient';
  end if;

  if not exists (select 1 from public.available_slots(p_doctor, (p_starts_at at time zone
      coalesce((select settings ->> 'timezone' from public.clinics where id = v_clinic), 'Africa/Cairo'))::date) s
      where s.starts_at = p_starts_at) then
    raise exception 'That time is no longer available';
  end if;

  insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at, reason)
  values (v_clinic, p_doctor, p_patient, p_starts_at, p_starts_at + v_len, nullif(trim(p_reason), ''))
  returning id into v_id;
  return v_id;
end $$;

-- Change an appointment's status. Front-desk staff may set any status;
-- a patient may only cancel their own future appointment.
create or replace function public.set_appointment_status(p_appointment uuid, p_status public.appointment_status)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.appointments;
begin
  select * into a from public.appointments where id = p_appointment;
  if a.id is null then raise exception 'Appointment not found'; end if;

  if private.is_front_desk(a.clinic_id) then
    null;  -- allowed
  elsif private.is_own_patient(a.patient_id) and p_status = 'cancelled' and a.starts_at > now()
        and a.status in ('booked', 'confirmed') then
    null;  -- a patient cancelling their own upcoming visit
  else
    raise exception 'Not allowed';
  end if;

  update public.appointments set status = p_status where id = p_appointment;
end $$;

-- Owner adds an existing user (by email) to their clinic with a staff role.
create or replace function public.add_clinic_member(p_clinic uuid, p_email text, p_role public.app_role)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  if not private.has_role(p_clinic, array['owner']::public.app_role[]) then
    raise exception 'Only the clinic owner can add team members';
  end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then raise exception 'No account with that email. Ask them to sign up first.'; end if;

  insert into public.clinic_members (clinic_id, user_id, role)
  values (p_clinic, v_user, p_role)
  on conflict (clinic_id, user_id) do update set role = excluded.role;
end $$;

revoke execute on function public.join_clinic_as_patient(text, text, text) from public, anon;
revoke execute on function public.available_slots(uuid, date)              from public, anon;
revoke execute on function public.book_appointment(uuid, uuid, timestamptz, text) from public, anon;
revoke execute on function public.set_appointment_status(uuid, public.appointment_status) from public, anon;
revoke execute on function public.add_clinic_member(uuid, text, public.app_role) from public, anon;
grant execute on function public.join_clinic_as_patient(text, text, text) to authenticated;
grant execute on function public.available_slots(uuid, date)              to authenticated;
grant execute on function public.book_appointment(uuid, uuid, timestamptz, text) to authenticated;
grant execute on function public.set_appointment_status(uuid, public.appointment_status) to authenticated;
grant execute on function public.add_clinic_member(uuid, text, public.app_role) to authenticated;
