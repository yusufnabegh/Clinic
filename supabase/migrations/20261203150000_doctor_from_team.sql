-- =============================================================================
-- Giving someone the Doctor role now makes them bookable straight away.
--
-- Before: the owner had to (1) add the person as Doctor on Team, (2) add a
-- doctor profile in Settings and link the login, (3) set working hours.
-- Now step 1 also creates the doctor profile with default hours
-- (Sunday to Thursday, 09:00-17:00), which the owner can change.
-- =============================================================================

-- Creates the doctor profile and default hours for a doctor login, if missing.
-- Returns the doctor's id.
create or replace function private.ensure_doctor_profile(p_clinic uuid, p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_doctor uuid;
  v_name text;
begin
  select id into v_doctor from public.doctors where clinic_id = p_clinic and user_id = p_user;
  if v_doctor is not null then return v_doctor; end if;

  select coalesce(nullif(trim(p.full_name), ''), split_part(u.email, '@', 1)) into v_name
  from auth.users u left join public.profiles p on p.id = u.id
  where u.id = p_user;

  insert into public.doctors (clinic_id, user_id, display_name)
  values (p_clinic, p_user, case when v_name ilike 'dr%' then v_name else 'Dr. ' || v_name end)
  returning id into v_doctor;

  insert into public.doctor_availability (clinic_id, doctor_id, weekday, start_time, end_time)
  select p_clinic, v_doctor, d, '09:00', '17:00' from generate_series(0, 4) d;

  return v_doctor;
end $$;

drop function public.add_clinic_member(uuid, text, public.app_role);

-- Owner adds an existing user (by email) to their clinic with a staff role.
-- For the Doctor role it also sets up their doctor profile, and returns its id.
create function public.add_clinic_member(p_clinic uuid, p_email text, p_role public.app_role)
returns uuid language plpgsql security definer set search_path = '' as $$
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

  if p_role = 'doctor' then
    return private.ensure_doctor_profile(p_clinic, v_user);
  end if;
  return null;
end $$;

revoke execute on function public.add_clinic_member(uuid, text, public.app_role) from public, anon;
grant execute on function public.add_clinic_member(uuid, text, public.app_role) to authenticated;

-- Fix up anyone who was already given the Doctor role without a profile.
select private.ensure_doctor_profile(m.clinic_id, m.user_id)
from public.clinic_members m
where m.role = 'doctor'
  and not exists (select 1 from public.doctors d where d.clinic_id = m.clinic_id and d.user_id = m.user_id);
