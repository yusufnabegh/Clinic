-- =============================================================================
-- Patient records and billing
--
-- Medical records (history, visit notes, prescriptions)
--   * Doctors, nurses and the owner can read them. Receptionists and
--     accountants cannot.
--   * Doctors, nurses and the owner write history and visit notes.
--     Only doctors and the owner write prescriptions.
--   * Visit notes and prescriptions are never edited or deleted: a mistake is
--     corrected by adding a new note, which is how medical records should work.
--   * Patients can read their own history and prescriptions.
--
-- Billing (price list, invoices, payments)
--   * Owner, accountant and receptionist manage invoices and take payments.
--   * Patients can see their own issued invoices.
--   * Issued invoices are locked; a wrong one is voided and re-issued.
--
-- Every change is written to the audit log.
-- =============================================================================

create or replace function private.is_clinical(p_clinic uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_role(p_clinic, array['owner','doctor','nurse']::public.app_role[]);
$$;

create or replace function private.can_prescribe(p_clinic uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_role(p_clinic, array['owner','doctor']::public.app_role[]);
$$;

create or replace function private.is_billing(p_clinic uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_role(p_clinic, array['owner','accountant','receptionist']::public.app_role[]);
$$;

grant execute on all functions in schema private to authenticated;

-- -----------------------------------------------------------------------------
-- Medical records
-- -----------------------------------------------------------------------------

-- One summary per patient: allergies, long-term conditions, regular medicines.
create table public.medical_histories (
  patient_id          uuid primary key references public.patients (id) on delete cascade,
  clinic_id           uuid not null references public.clinics (id) on delete cascade,
  allergies           text,
  chronic_conditions  text,
  current_medications text,
  past_surgeries      text,
  family_history      text,
  notes               text,
  updated_by          uuid references auth.users (id) default auth.uid(),
  updated_at          timestamptz not null default now()
);

create table public.visit_notes (
  id              uuid primary key default gen_random_uuid(),
  clinic_id       uuid not null references public.clinics (id) on delete cascade,
  patient_id      uuid not null references public.patients (id) on delete restrict,
  appointment_id  uuid references public.appointments (id) on delete set null,
  author_id       uuid not null references auth.users (id) default auth.uid(),
  complaint       text,   -- why the patient came
  findings        text,   -- examination / observations
  diagnosis       text,
  plan            text,   -- treatment and follow-up
  created_at      timestamptz not null default now(),
  check (coalesce(complaint, findings, diagnosis, plan) is not null)
);
create index on public.visit_notes (patient_id, created_at desc);

create table public.prescriptions (
  id              uuid primary key default gen_random_uuid(),
  clinic_id       uuid not null references public.clinics (id) on delete cascade,
  patient_id      uuid not null references public.patients (id) on delete restrict,
  visit_note_id   uuid references public.visit_notes (id) on delete set null,
  prescribed_by   uuid not null references auth.users (id) default auth.uid(),
  medication      text not null check (length(trim(medication)) > 0),
  dosage          text,   -- e.g. 500 mg
  frequency       text,   -- e.g. twice a day
  duration        text,   -- e.g. 5 days
  instructions    text,   -- e.g. after meals
  created_at      timestamptz not null default now()
);
create index on public.prescriptions (patient_id, created_at desc);

-- Keep the records tied to one clinic, like the rest of the schema.
create or replace function private.check_record_clinic()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.patients p where p.id = new.patient_id and p.clinic_id = new.clinic_id) then
    raise exception 'Patient must belong to the same clinic';
  end if;
  -- (Each table's own columns are only read inside its own branch.)
  if tg_table_name = 'visit_notes' then
    if new.appointment_id is not null
       and not exists (select 1 from public.appointments a where a.id = new.appointment_id and a.patient_id = new.patient_id) then
      raise exception 'Appointment must belong to the same patient';
    end if;
  elsif tg_table_name = 'prescriptions' then
    if new.visit_note_id is not null
       and not exists (select 1 from public.visit_notes v where v.id = new.visit_note_id and v.patient_id = new.patient_id) then
      raise exception 'Visit note must belong to the same patient';
    end if;
  elsif tg_table_name = 'medical_histories' then
    new.updated_at := now();
    new.updated_by := auth.uid();
  end if;
  return new;
end $$;

create trigger medical_histories_check before insert or update on public.medical_histories
  for each row execute function private.check_record_clinic();
create trigger visit_notes_check before insert on public.visit_notes
  for each row execute function private.check_record_clinic();
create trigger prescriptions_check before insert on public.prescriptions
  for each row execute function private.check_record_clinic();
create trigger medical_histories_keep_clinic before update on public.medical_histories
  for each row execute function private.prevent_clinic_change();

alter table public.medical_histories enable row level security;
alter table public.visit_notes       enable row level security;
alter table public.prescriptions     enable row level security;

create policy "clinical staff read histories" on public.medical_histories
  for select to authenticated using (private.is_clinical(clinic_id));
create policy "patients read own history" on public.medical_histories
  for select to authenticated using (private.is_own_patient(patient_id));
create policy "clinical staff add histories" on public.medical_histories
  for insert to authenticated with check (private.is_clinical(clinic_id));
create policy "clinical staff update histories" on public.medical_histories
  for update to authenticated using (private.is_clinical(clinic_id)) with check (private.is_clinical(clinic_id));

create policy "clinical staff read visit notes" on public.visit_notes
  for select to authenticated using (private.is_clinical(clinic_id));
create policy "clinical staff add visit notes" on public.visit_notes
  for insert to authenticated with check (private.is_clinical(clinic_id) and author_id = (select auth.uid()));

create policy "clinical staff read prescriptions" on public.prescriptions
  for select to authenticated using (private.is_clinical(clinic_id));
create policy "patients read own prescriptions" on public.prescriptions
  for select to authenticated using (private.is_own_patient(patient_id));
create policy "doctors add prescriptions" on public.prescriptions
  for insert to authenticated with check (private.can_prescribe(clinic_id) and prescribed_by = (select auth.uid()));

-- Append-only: no update or delete for anyone through the API.
revoke update, delete on public.visit_notes, public.prescriptions from anon, authenticated;
revoke delete on public.medical_histories from anon, authenticated;

create trigger audit_medical_histories after insert or update or delete on public.medical_histories
  for each row execute function private.write_audit();
create trigger audit_visit_notes after insert or update or delete on public.visit_notes
  for each row execute function private.write_audit();
create trigger audit_prescriptions after insert or update or delete on public.prescriptions
  for each row execute function private.write_audit();

-- -----------------------------------------------------------------------------
-- Billing
-- -----------------------------------------------------------------------------

-- The clinic's price list.
create table public.services (
  id          uuid primary key default gen_random_uuid(),
  clinic_id   uuid not null references public.clinics (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  price       numeric(12,2) not null check (price >= 0),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create index on public.services (clinic_id);

create type public.invoice_status as enum ('draft', 'issued', 'void');
create type public.payment_method as enum ('cash', 'card', 'bank_transfer', 'mobile_wallet', 'insurance');

create table public.invoices (
  id              uuid primary key default gen_random_uuid(),
  clinic_id       uuid not null references public.clinics (id) on delete cascade,
  patient_id      uuid not null references public.patients (id) on delete restrict,
  appointment_id  uuid references public.appointments (id) on delete set null,
  number          int,     -- 1, 2, 3... per clinic, given when the invoice is issued
  status          public.invoice_status not null default 'draft',
  currency        text not null default 'EGP' check (currency ~ '^[A-Z]{3}$'),
  notes           text,
  created_by      uuid references auth.users (id) default auth.uid(),
  created_at      timestamptz not null default now(),
  issued_at       timestamptz,
  unique (clinic_id, number)
);
create index on public.invoices (clinic_id, created_at desc);
create index on public.invoices (patient_id);

create table public.invoice_items (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null references public.invoices (id) on delete cascade,
  clinic_id    uuid not null references public.clinics (id) on delete cascade,
  service_id   uuid references public.services (id) on delete set null,
  description  text not null check (length(trim(description)) > 0),
  quantity     int not null default 1 check (quantity > 0),
  unit_price   numeric(12,2) not null check (unit_price >= 0)
);
create index on public.invoice_items (invoice_id);

create table public.payments (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null references public.invoices (id) on delete restrict,
  clinic_id    uuid not null references public.clinics (id) on delete cascade,
  amount       numeric(12,2) not null check (amount > 0),
  method       public.payment_method not null default 'cash',
  reference    text,
  received_by  uuid references auth.users (id) default auth.uid(),
  paid_at      timestamptz not null default now()
);
create index on public.payments (invoice_id);

-- Totals per invoice. security_invoker makes the view obey the tables' RLS.
create view public.invoice_totals with (security_invoker = true) as
select
  i.id as invoice_id,
  i.clinic_id,
  coalesce((select sum(it.quantity * it.unit_price) from public.invoice_items it where it.invoice_id = i.id), 0)::numeric(12,2) as total,
  coalesce((select sum(p.amount) from public.payments p where p.invoice_id = i.id), 0)::numeric(12,2) as paid
from public.invoices i;

create table private.invoice_counters (
  clinic_id  uuid primary key references public.clinics (id) on delete cascade,
  last       int not null default 0
);

-- Invoice rules: same clinic, numbers on issue, locked once issued.
create or replace function private.invoice_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.patients p where p.id = new.patient_id and p.clinic_id = new.clinic_id) then
    raise exception 'Patient must belong to the same clinic';
  end if;
  if new.appointment_id is not null
     and not exists (select 1 from public.appointments a where a.id = new.appointment_id and a.patient_id = new.patient_id) then
    raise exception 'Appointment must belong to the same patient';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'New invoices start as drafts'; end if;
    new.number := null;
    new.issued_at := null;
    return new;
  end if;

  if new.clinic_id <> old.clinic_id or new.patient_id <> old.patient_id then
    raise exception 'An invoice cannot be moved to another patient';
  end if;
  if old.status = 'void' then raise exception 'This invoice is void and cannot be changed'; end if;
  if old.status = 'issued' then
    if new.status <> 'void' then raise exception 'Issued invoices are locked. Void it and create a new one.'; end if;
    if exists (select 1 from public.payments p where p.invoice_id = old.id) then
      raise exception 'This invoice has payments, so it cannot be voided.';
    end if;
    -- Only the status may change when voiding.
    new.number := old.number; new.issued_at := old.issued_at; new.currency := old.currency;
    new.notes := old.notes; new.appointment_id := old.appointment_id;
    return new;
  end if;

  -- old.status = 'draft'
  if new.status = 'issued' then
    if not exists (select 1 from public.invoice_items it where it.invoice_id = new.id) then
      raise exception 'Add at least one item before issuing';
    end if;
    insert into private.invoice_counters (clinic_id, last) values (new.clinic_id, 1)
    on conflict (clinic_id) do update set last = private.invoice_counters.last + 1
    returning last into new.number;
    new.issued_at := now();
  elsif new.status = 'void' then
    new.number := null;
  else
    new.number := null;
    new.issued_at := null;
  end if;
  return new;
end $$;

create trigger invoices_rules before insert or update on public.invoices
  for each row execute function private.invoice_rules();

create or replace function private.invoice_item_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  inv public.invoices;
begin
  select * into inv from public.invoices where id = coalesce(new.invoice_id, old.invoice_id);
  if inv.status <> 'draft' then raise exception 'Items can only be changed while the invoice is a draft'; end if;
  if tg_op <> 'DELETE' then
    if new.clinic_id <> inv.clinic_id then raise exception 'Item must belong to the invoice''s clinic'; end if;
    if new.service_id is not null and not exists (select 1 from public.services s where s.id = new.service_id and s.clinic_id = inv.clinic_id) then
      raise exception 'Service must belong to the same clinic';
    end if;
    return new;
  end if;
  return old;
end $$;

create trigger invoice_items_rules before insert or update or delete on public.invoice_items
  for each row execute function private.invoice_item_rules();

create or replace function private.payment_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  inv public.invoices;
  v_total numeric;
  v_paid numeric;
begin
  select * into inv from public.invoices where id = new.invoice_id for update;
  if inv.clinic_id <> new.clinic_id then raise exception 'Payment must belong to the invoice''s clinic'; end if;
  if inv.status <> 'issued' then raise exception 'Payments can only be taken on issued invoices'; end if;
  select coalesce(sum(quantity * unit_price), 0) into v_total from public.invoice_items where invoice_id = inv.id;
  select coalesce(sum(amount), 0) into v_paid from public.payments where invoice_id = inv.id;
  if v_paid + new.amount > v_total then
    raise exception 'That is more than the amount still owed (%)', v_total - v_paid;
  end if;
  return new;
end $$;

create trigger payments_rules before insert on public.payments
  for each row execute function private.payment_rules();

create trigger services_keep_clinic before update on public.services
  for each row execute function private.prevent_clinic_change();

alter table public.services      enable row level security;
alter table public.invoices      enable row level security;
alter table public.invoice_items enable row level security;
alter table public.payments      enable row level security;

create policy "members read services" on public.services
  for select to authenticated using (private.is_member(clinic_id));
create policy "owner and accountant manage services" on public.services
  for all to authenticated
  using (private.has_role(clinic_id, array['owner','accountant']::public.app_role[]))
  with check (private.has_role(clinic_id, array['owner','accountant']::public.app_role[]));

create policy "billing staff read invoices" on public.invoices
  for select to authenticated using (private.is_billing(clinic_id));
create policy "patients read own issued invoices" on public.invoices
  for select to authenticated using (status <> 'draft' and private.is_own_patient(patient_id));
create policy "billing staff create invoices" on public.invoices
  for insert to authenticated with check (private.is_billing(clinic_id));
create policy "billing staff update invoices" on public.invoices
  for update to authenticated using (private.is_billing(clinic_id)) with check (private.is_billing(clinic_id));

create policy "billing staff read items" on public.invoice_items
  for select to authenticated using (private.is_billing(clinic_id));
create policy "patients read own items" on public.invoice_items
  for select to authenticated using (exists (
    select 1 from public.invoices i where i.id = invoice_id and i.status <> 'draft' and private.is_own_patient(i.patient_id)));
create policy "billing staff manage items" on public.invoice_items
  for all to authenticated using (private.is_billing(clinic_id)) with check (private.is_billing(clinic_id));

create policy "billing staff read payments" on public.payments
  for select to authenticated using (private.is_billing(clinic_id));
create policy "patients read own payments" on public.payments
  for select to authenticated using (exists (
    select 1 from public.invoices i where i.id = invoice_id and private.is_own_patient(i.patient_id)));
create policy "billing staff take payments" on public.payments
  for insert to authenticated with check (private.is_billing(clinic_id) and received_by = (select auth.uid()));

-- Invoices are never deleted (void them instead); payments are never changed.
revoke delete on public.invoices from anon, authenticated;
revoke update, delete on public.payments from anon, authenticated;
grant select on public.invoice_totals to authenticated;

create trigger audit_services after insert or update or delete on public.services
  for each row execute function private.write_audit();
create trigger audit_invoices after insert or update or delete on public.invoices
  for each row execute function private.write_audit();
create trigger audit_invoice_items after insert or update or delete on public.invoice_items
  for each row execute function private.write_audit();
create trigger audit_payments after insert or update or delete on public.payments
  for each row execute function private.write_audit();

-- Let server-side scripts (like the demo seed) pass through the same checks.
grant usage on schema private to service_role;
grant execute on all functions in schema private to service_role;
