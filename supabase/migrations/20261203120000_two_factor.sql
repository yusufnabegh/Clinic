-- =============================================================================
-- Two-factor sign-in (2FA) rules
--
-- Supabase marks each sign-in session with an "assurance level":
--   aal1 = signed in with a password only
--   aal2 = password + a 6-digit code from an authenticator app
--
-- Rules enforced here, inside the database:
--   1. Anyone who has turned on 2FA must finish the code step (aal2) before
--      they can read or change any clinic data. A stolen password alone is
--      not enough.
--   2. A clinic owner can switch on "require 2FA for staff"
--      (clinics.settings.require_staff_2fa). Then that clinic's staff can only
--      reach its data from an aal2 session. Patients are not affected.
--
-- All the role checks used by the security rules (has_role, is_member,
-- is_own_patient) now include these rules, so every policy and every API
-- function picks them up automatically.
-- =============================================================================

-- The assurance level of the current session.
create or replace function private.current_aal()
returns text language sql stable set search_path = '' as $$
  select coalesce((select auth.jwt()) ->> 'aal', 'aal1');
$$;

-- Has the current user set up an authenticator app?
create or replace function private.has_verified_factor()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.mfa_factors f
    where f.user_id = (select auth.uid()) and f.status = 'verified'
  );
$$;

-- Rule 1: if you have 2FA, you must have used it this session.
create or replace function private.session_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.current_aal() = 'aal2' or not private.has_verified_factor();
$$;

-- Rules 1 and 2 for one membership.
create or replace function private.membership_ok(p_role public.app_role, p_settings jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.current_aal() = 'aal2'
      or (
        not private.has_verified_factor()
        and (p_role = 'patient' or not coalesce((p_settings ->> 'require_staff_2fa')::boolean, false))
      );
$$;

create or replace function private.has_role(p_clinic uuid, p_roles public.app_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.clinic_members m
    join public.clinics c on c.id = m.clinic_id
    where m.clinic_id = p_clinic
      and m.user_id = (select auth.uid())
      and m.role = any (p_roles)
      and private.membership_ok(m.role, c.settings)
  );
$$;

create or replace function private.is_member(p_clinic uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.clinic_members m
    join public.clinics c on c.id = m.clinic_id
    where m.clinic_id = p_clinic
      and m.user_id = (select auth.uid())
      and private.membership_ok(m.role, c.settings)
  );
$$;

create or replace function private.is_own_patient(p_patient uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.session_ok() and exists (
    select 1 from public.patients p
    where p.id = p_patient and p.user_id = (select auth.uid())
  );
$$;

grant execute on all functions in schema private to authenticated;

-- Policies that checked "is this my own row?" directly now also need rule 1.
drop policy "patients read own record" on public.patients;
create policy "patients read own record" on public.patients
  for select to authenticated using (user_id = (select auth.uid()) and private.session_ok());

drop policy "patients update own record" on public.patients;
create policy "patients update own record" on public.patients
  for update to authenticated
  using (user_id = (select auth.uid()) and private.session_ok())
  with check (user_id = (select auth.uid()) and private.session_ok());

drop policy "doctors manage own availability" on public.doctor_availability;
create policy "doctors manage own availability" on public.doctor_availability
  for all to authenticated
  using (private.is_member(clinic_id) and exists (select 1 from public.doctors d where d.id = doctor_id and d.user_id = (select auth.uid())))
  with check (private.is_member(clinic_id) and exists (select 1 from public.doctors d where d.id = doctor_id and d.user_id = (select auth.uid())));

-- -----------------------------------------------------------------------------
-- Owner settings
-- -----------------------------------------------------------------------------

-- Owners may change their clinic's name, branding and settings, but not its
-- web address (slug) or id. Column privileges enforce that.
revoke update on public.clinics from authenticated;
grant update (name, branding, settings) on public.clinics to authenticated;

-- An owner can only switch on "require 2FA for staff" from a 2FA session,
-- so they can't lock themselves out by accident.
create or replace function private.check_clinic_settings()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce((new.settings ->> 'require_staff_2fa')::boolean, false)
     and not coalesce((old.settings ->> 'require_staff_2fa')::boolean, false)
     and (select auth.uid()) is not null
     and private.current_aal() <> 'aal2' then
    raise exception 'Turn on two-factor sign-in for your own account first.';
  end if;
  if new.branding ? 'primary_color' and (new.branding ->> 'primary_color') !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'Colour must look like #0f766e';
  end if;
  if coalesce(new.branding ->> 'logo_url', '') <> '' and (new.branding ->> 'logo_url') !~ '^https://' then
    raise exception 'Logo link must start with https://';
  end if;
  if coalesce(trim(new.name), '') = '' then
    raise exception 'Clinic name is required';
  end if;
  return new;
end $$;

create trigger clinics_check_settings before update on public.clinics
  for each row execute function private.check_clinic_settings();

-- Changes to the clinic itself are audited too.
create trigger audit_clinics after update on public.clinics
  for each row execute function private.write_audit();

-- write_audit reads clinic_id from the row; a clinic row's own id is its clinic_id.
create or replace function private.write_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb := to_jsonb(coalesce(new, old));
begin
  insert into public.audit_log (clinic_id, actor_id, table_name, record_id, action, old_data, new_data)
  values (
    coalesce((rec ->> 'clinic_id')::uuid, case when tg_table_name = 'clinics' then (rec ->> 'id')::uuid end),
    auth.uid(),
    tg_table_name,
    (rec ->> 'id')::uuid,
    lower(tg_op),
    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end
  );
  return coalesce(new, old);
end $$;

create trigger audit_availability after insert or update or delete on public.doctor_availability
  for each row execute function private.write_audit();

-- -----------------------------------------------------------------------------
-- Replace a doctor's weekly hours in one step (all or nothing).
-- Runs as the caller, so the security rules decide who may do it
-- (the clinic owner, or the doctor themself).
-- p_hours looks like: [{"weekday": 0, "start": "09:00", "end": "17:00"}, ...]
-- -----------------------------------------------------------------------------
create or replace function public.set_doctor_hours(p_doctor uuid, p_hours jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_clinic uuid;
  h jsonb;
begin
  select clinic_id into v_clinic from public.doctors where id = p_doctor;
  if v_clinic is null then raise exception 'Doctor not found'; end if;

  delete from public.doctor_availability where doctor_id = p_doctor;
  for h in select * from jsonb_array_elements(coalesce(p_hours, '[]'::jsonb)) loop
    if (h ->> 'end')::time <= (h ->> 'start')::time then
      raise exception 'On each open day, the closing time must be after the opening time.';
    end if;
    insert into public.doctor_availability (clinic_id, doctor_id, weekday, start_time, end_time)
    values (v_clinic, p_doctor, (h ->> 'weekday')::smallint, (h ->> 'start')::time, (h ->> 'end')::time);
  end loop;

  -- Row Level Security silently skips rows you may not touch; make that an error instead.
  if (select count(*) from public.doctor_availability where doctor_id = p_doctor) <> jsonb_array_length(coalesce(p_hours, '[]'::jsonb)) then
    raise exception 'Not allowed to change this doctor''s hours';
  end if;
end $$;

revoke execute on function public.set_doctor_hours(uuid, jsonb) from public, anon;
grant execute on function public.set_doctor_hours(uuid, jsonb) to authenticated;

-- One login can be linked to at most one doctor per clinic.
create unique index doctors_one_per_login on public.doctors (clinic_id, user_id) where user_id is not null;
