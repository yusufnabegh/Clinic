-- =============================================================================
-- New sign-ups wait for the owner's approval
--
-- * Every account gets a short personal code (profiles.access_code), e.g. K7P4QX.
-- * Signing up or asking to join a clinic creates an access request. The person
--   has NO access to that clinic until the owner approves it.
-- * The owner sees everyone waiting (name, code, phone, email), picks their role
--   (patient, doctor, nurse, ...) and approves, or declines.
-- * Patients can no longer add themselves to a clinic directly.
-- =============================================================================

-- Personal codes ---------------------------------------------------------------
alter table public.profiles add column access_code text unique;

create or replace function private.new_access_code()
returns text language plpgsql volatile set search_path = '' as $$
declare
  -- No 0/O or 1/I/L, so the code is easy to read out loud.
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  code text;
begin
  loop
    code := '';
    for i in 1..6 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.profiles where access_code = code);
  end loop;
  return code;
end $$;

update public.profiles set access_code = private.new_access_code() where access_code is null;
alter table public.profiles alter column access_code set not null;
alter table public.profiles alter column access_code set default private.new_access_code();

-- Nobody can change their own code (column privileges: only these can be updated).
revoke update on public.profiles from authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

-- Access requests --------------------------------------------------------------
create type public.request_status as enum ('pending', 'approved', 'declined');

create table public.access_requests (
  id           uuid primary key default gen_random_uuid(),
  clinic_id    uuid not null references public.clinics (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  full_name    text not null,
  phone        text,
  status       public.request_status not null default 'pending',
  role         public.app_role,          -- the role given on approval
  decided_by   uuid references auth.users (id),
  decided_at   timestamptz,
  created_at   timestamptz not null default now(),
  unique (clinic_id, user_id)
);
create index on public.access_requests (clinic_id, status);

alter table public.access_requests enable row level security;

create policy "people read their own requests" on public.access_requests
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owners read their clinic's requests" on public.access_requests
  for select to authenticated using (private.has_role(clinic_id, array['owner']::public.app_role[]));
-- All changes go through the functions below.
revoke insert, update, delete on public.access_requests from anon, authenticated;

-- The owner may see the profile (name, phone, code) of anyone asking to join.
create policy "owners read profiles of people waiting" on public.profiles
  for select to authenticated using (
    exists (
      select 1 from public.access_requests r
      where r.user_id = profiles.id and r.status = 'pending'
        and private.has_role(r.clinic_id, array['owner']::public.app_role[])
    )
  );

create trigger audit_access_requests after insert or update or delete on public.access_requests
  for each row execute function private.write_audit();

-- Ask to join a clinic. Safe to call again: it just updates the name/phone.
create or replace function public.request_clinic_access(p_clinic_slug text, p_full_name text, p_phone text default null)
returns public.request_status language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_clinic uuid;
  v_status public.request_status;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if coalesce(trim(p_full_name), '') = '' then raise exception 'Full name is required'; end if;
  select id into v_clinic from public.clinics where slug = p_clinic_slug;
  if v_clinic is null then raise exception 'Clinic not found'; end if;
  if exists (select 1 from public.clinic_members where clinic_id = v_clinic and user_id = v_uid) then
    return 'approved';
  end if;

  insert into public.access_requests (clinic_id, user_id, full_name, phone)
  values (v_clinic, v_uid, trim(p_full_name), nullif(trim(p_phone), ''))
  on conflict (clinic_id, user_id) do update
    set full_name = excluded.full_name, phone = excluded.phone,
        -- Someone who was declined can ask again.
        status = case when public.access_requests.status = 'declined' then 'pending'::public.request_status else public.access_requests.status end,
        decided_by = case when public.access_requests.status = 'declined' then null else public.access_requests.decided_by end,
        decided_at = case when public.access_requests.status = 'declined' then null else public.access_requests.decided_at end
  returning status into v_status;

  update public.profiles set full_name = coalesce(full_name, trim(p_full_name)), phone = coalesce(phone, nullif(trim(p_phone), ''))
  where id = v_uid;
  return v_status;
end $$;

-- Owner approves a request with a role, or declines it.
create or replace function public.decide_access_request(p_request uuid, p_approve boolean, p_role public.app_role default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.access_requests;
begin
  select * into r from public.access_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if not private.has_role(r.clinic_id, array['owner']::public.app_role[]) then
    raise exception 'Only the clinic owner can approve new people';
  end if;
  if r.status <> 'pending' then raise exception 'This request was already handled'; end if;

  if not p_approve then
    update public.access_requests set status = 'declined', decided_by = auth.uid(), decided_at = now() where id = r.id;
    return;
  end if;
  if p_role is null then raise exception 'Choose a role first'; end if;

  insert into public.clinic_members (clinic_id, user_id, role)
  values (r.clinic_id, r.user_id, p_role)
  on conflict (clinic_id, user_id) do update set role = excluded.role;

  if p_role = 'patient' then
    insert into public.patients (clinic_id, user_id, full_name, phone)
    values (r.clinic_id, r.user_id, r.full_name, r.phone)
    on conflict (clinic_id, user_id) do nothing;
  elsif p_role = 'doctor' then
    perform private.ensure_doctor_profile(r.clinic_id, r.user_id);
  end if;

  update public.access_requests
  set status = 'approved', role = p_role, decided_by = auth.uid(), decided_at = now()
  where id = r.id;
end $$;

revoke execute on function public.request_clinic_access(text, text, text) from public, anon;
revoke execute on function public.decide_access_request(uuid, boolean, public.app_role) from public, anon;
grant execute on function public.request_clinic_access(text, text, text) to authenticated;
grant execute on function public.decide_access_request(uuid, boolean, public.app_role) to authenticated;

-- The old "join as a patient straight away" door is closed.
drop function public.join_clinic_as_patient(text, text, text);
