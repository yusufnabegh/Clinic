# Clinic

A web app for clinics: patients book appointments online, and the clinic team
(owner, doctors, receptionists, nurses, accountants) manage the day's schedule.
One installation serves many clinics. Each clinic gets its own branded pages
(name, colour, logo) and can never see another clinic's data.

| Patient view | Reception view |
| --- | --- |
| ![Patient](docs/screenshots/patient.png) | ![Reception](docs/screenshots/reception.png) |

![Owner settings](docs/screenshots/settings.png)

## What's inside

| Part | What it is | Where |
| --- | --- | --- |
| Website | [Next.js](https://nextjs.org) 16 (React, TypeScript, Tailwind CSS) | `src/` |
| Database, sign-in | [Supabase](https://supabase.com) (PostgreSQL + Auth) | `supabase/` |
| Demo data | Two clinics with a login for every role | `scripts/seed.mjs` |
| Security checks | Proves each role and clinic only sees its own data | `scripts/test-security.mjs` |

## Run it on your laptop

You need to install three free programs once:

1. **Node.js** version 22 (LTS) or newer: <https://nodejs.org>
2. **Docker Desktop**: <https://www.docker.com/products/docker-desktop> (it runs the database on your laptop). Open it and leave it running.
3. **Git**: <https://git-scm.com/downloads>

Then open a terminal (on Windows: "PowerShell"; on Mac: "Terminal") and run these commands one at a time.

```bash
# 1. Download the code and go into its folder
git clone https://github.com/yusufnabegh/Clinic.git
cd Clinic

# 2. Install the app's building blocks (takes a minute or two)
npm install

# 3. Start the local database (the first time downloads ~2 GB, so be patient)
npm run db:start
```

```bash
# 4. Create your settings file (.env.local) with the database's address and keys
npm run setup:env
```

<details>
<summary>Prefer to do step 4 by hand?</summary>

Copy `.env.example` to a new file called `.env.local`
(Command Prompt: `copy .env.example .env.local`, Mac: `cp .env.example .env.local`).
Run `npm run db:status` and copy its `PUBLISHABLE_KEY` into
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and its `SECRET_KEY` into `SUPABASE_SECRET_KEY`.
</details>

```bash
# 5. Add the demo clinics, staff, patients and appointments
npm run seed

# 6. Start the website
npm run dev
```

Open <http://localhost:3000> in your browser. 🎉

### Demo logins

Every demo account uses the password **`Password123!`**

| Role | Demo Clinic (`/c/demo`) | Sunrise Clinic (`/c/sunrise`) |
| --- | --- | --- |
| Owner | `owner@demo.test` | `owner@sunrise.test` |
| Doctor | `doctor@demo.test` | `doctor@sunrise.test` |
| Receptionist | `receptionist@demo.test` | `receptionist@sunrise.test` |
| Nurse | `nurse@demo.test` | `nurse@sunrise.test` |
| Accountant | `accountant@demo.test` | `accountant@sunrise.test` |
| Patient | `patient@demo.test` | `patient@sunrise.test` |

Things to try:

- Sign in as the **patient**, book an appointment, then cancel it.
- Sign in as the **receptionist**, book for a walk-in patient, then check them in.
- Sign in as the **doctor** to see "My schedule", or switch to the whole clinic.
- Sign in as the **doctor**, open **Patients** → *Demo Clinic Patient*: read the history, add a visit note and a prescription, and print it.
- Sign in as the **accountant**, open **Billing**: create an invoice, issue it, record a part payment and print it.
- Sign in as the **patient** again to see your prescriptions and invoices.
- Sign in as the **owner** and open **Team** to give someone a role.
- As the **owner**, open **Settings**: change the clinic's name, colour and logo, add a doctor, or change a doctor's working hours.
- Click **Security** (top right) and turn on **two-factor sign-in** with an authenticator app on your phone. Sign out and in again: you'll be asked for the 6-digit code.
- With 2FA on as owner, tick **Require two-factor sign-in for all staff** in Settings. Then sign in as the receptionist: you'll be asked to set up 2FA first. Patients are not affected.
- Sign in as **owner@sunrise.test** and notice you can't see anything from Demo Clinic.
- Create a brand new account on a clinic's page: you get a personal code and a **waiting** screen. Sign in as the owner, open **Team and access**, find the code, pick a role and approve. Refresh the new account's page and it's in.
- `waiting@demo.test` is a demo account that is already waiting for approval.

### Everyday commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the website at <http://localhost:3000> (stop it with Ctrl + C) |
| `npm run db:start` / `npm run db:stop` | Start or stop the local database |
| `npm run db:migrate` | Apply new database changes (after pulling new code) without wiping your data |
| `npm run db:reset` | Wipe the local database and rebuild it from `supabase/migrations` (then run `npm run seed` again) |
| `npm run setup:env` | Write `.env.local` with the local database's keys |
| `npm run seed` | Add the demo data again (safe to repeat) |
| `npm run test:security` | Run the 99 security checks against your local database |
| `npm run lint` / `npm run typecheck` | Check the code for mistakes |

Supabase also runs a local email inbox at <http://127.0.0.1:54324>, where you
can read any emails the app would have sent.

### Getting new versions of the code

After you pull new code in GitHub Desktop, run:

```bash
npm install          # in case new building blocks were added
npm run db:stop      # restart the database so new settings take effect
npm run db:start
npm run db:migrate   # apply new database changes, keeping your data
```

### If something goes wrong

- **`'next' is not recognized`**: `npm install` didn't finish. Delete the `node_modules` folder, run `npm install` again, and check that its last lines say `found 0 vulnerabilities` (one "deprecated" warning about eslint is fine).
- **`next-swc...node is not a valid Win32 application`** (Windows): the website's compiler file is damaged or doesn't match your Node.js. Run `node -p "process.arch"`. If it prints `ia32`, uninstall Node.js and install the **64-bit** version from <https://nodejs.org>. If it prints `x64` or `arm64`, delete the `node_modules` folder and run `npm install` again (the file is about 115 MB, so a slow or interrupted download, or antivirus software, can damage it).
- **`npm run db:start` says it can't connect to Docker**: open Docker Desktop and wait until it says it's running, then try again.
- **"port is already allocated"**: another copy is running. Run `npm run db:stop`, then `npm run db:start`.
- **The website says "No clinics yet"**: run `npm run seed`.
- **"Wrong email or password" with a demo login**: run `npm run seed` (it creates the demo accounts; it should list both clinics and end with "Done"). The password is `Password123!`, with a capital P and an exclamation mark.
- **"Your project's URL and Key are required"**, **"Invalid API key"** or sign-in fails: `.env.local` is missing or out of date. With the database running, run `npm run setup:env`, then stop `npm run dev` (Ctrl + C) and start it again.

## How it works (in plain words)

### Many clinics, one database

Every row that belongs to a clinic (doctors, patients, appointments...) has a
`clinic_id`. The database itself enforces the rules using **Row Level Security
(RLS)**: before returning any row, PostgreSQL checks who is asking and whether
they are a member of that row's clinic with the right role. So even if the
website had a bug, one clinic still could not read another clinic's data.
`npm run test:security` proves this with real logins.

### New accounts need the owner's approval

Anyone can create an account, but it can't see anything in a clinic until the
owner approves it:

1. The person signs up on the clinic's page and gets a **personal code** (like `K7P4QX`). They see a waiting screen with that code.
2. The owner sees everyone waiting on **Team and access** (the dashboard shows how many), with their name, phone and code. The owner can search by code to make sure it's the right person.
3. The owner picks a role (patient, doctor, nurse, receptionist, accountant or owner) and approves, or declines.

Approving someone as a patient creates their patient record; approving a doctor
makes them bookable with default hours. The owner can also add someone directly
by email on the same page.

### Roles

A person can belong to several clinics, with one role in each
(table `clinic_members`).

| Role | Can do |
| --- | --- |
| Owner | Everything in their clinic: team, settings, records, billing and the audit log |
| Doctor | Own schedule, patient records and prescriptions, follow-up bookings, own working hours |
| Receptionist | Schedule, patients, bookings, invoices and payments (no medical records) |
| Nurse | Schedule, patients, bookings, medical history and visit notes (no prescriptions or billing) |
| Accountant | See the schedule, manage invoices, payments and the price list |
| Patient | See and cancel only their own appointments, book for themself |

### Booking

Each doctor has weekly working hours (`doctor_availability`) and a slot length.
The database function `available_slots` lists free times, and `book_appointment`
checks the time is still free and that the person is allowed to book for that
patient. A database rule (`no_double_booking`) makes double-booking a doctor
impossible, even if two people click at the same moment.

### Customizing a clinic

The owner changes these on the **Settings** page; no code changes are needed per clinic.
They are stored in two fields on the clinic's row:

- `branding`: `{ "primary_color": "#0f766e", "logo_url": "https://..." }`
- `settings`: `{ "timezone": "Africa/Cairo", "require_staff_2fa": false }`

When the owner gives someone the **Doctor** role on the Team page, they get a doctor
profile straight away, with hours of Sunday to Thursday, 9:00 to 17:00, so patients can book them.
Each doctor's visit length and weekly hours can be changed on the doctor's page under
Settings. Doctors can also change their own hours (**My working hours**).

### Two-factor sign-in (2FA)

Anyone can turn on 2FA from **Security**: signing in then needs the password
**and** a 6-digit code from an authenticator app (Google Authenticator,
Microsoft Authenticator, Authy). The owner can also require it for all staff
in **Settings**.

This is enforced by the database itself, not only by the pages: a session that
hasn't entered the code yet can't read or change any clinic data, even through
the API. Details are in `supabase/migrations/20261203120000_two_factor.sql`.

If someone loses their phone, remove their authenticator in the Supabase
dashboard (Authentication → Users → the user → remove MFA factor), and they
can set it up again.

### Patient records

Doctors, nurses and the owner open a patient from **Patients** (or by clicking a
name in the schedule) to see and write:

- **Medical history**: allergies (shown as a red warning), long-term conditions, regular medicines and more
- **Visit notes**: complaint, findings, diagnosis and plan. Notes can't be edited or deleted; a correction is a new note, as medical records should work.
- **Prescriptions**: only doctors and the owner can write them. Each one has a printable page.

Receptionists and accountants can't see any of this. Patients see their own prescriptions on their home page.

Doctors see their own schedule and patients. They don't book appointments for the
clinic, but can book a **follow-up** from a patient's page.

### Billing

The owner, accountant and receptionist use **Billing**:

- A **price list** (owner and accountant can change it)
- **Invoices**: pick services from the price list or type extra lines, then issue. Issuing gives the invoice its number and locks it. A mistake is fixed by voiding it (only possible before any payment) and creating a new one.
- **Payments** by cash, card, bank transfer, mobile wallet or insurance. Part payments are fine; paying more than is owed is refused.
- This month's billed and collected totals, and what is still owed.

Patients see their own issued invoices. The currency is set in **Settings**.

### Audit log

Every change to appointments, patients, doctors, team members, medical records, invoices and payments is recorded
automatically in `audit_log` (who, what, when, before and after). Only the
clinic owner can read it.

## Project layout

```
src/
  app/
    page.tsx                 Home: choose a clinic
    login/, signup/          Sign in and create account
    dashboard/               "My clinics" after sign-in
    c/[slug]/                One clinic's branded pages
      page.tsx               Public front page / register as patient
      dashboard/             Role-based home (patient or staff view)
      book/                  Booking flow
      team/                  Owner: team and roles
      settings/              Owner: branding, rules, doctors and working hours
      patients/              Patient list and each patient's file (history, notes, prescriptions)
      prescriptions/[id]/    Printable prescription
      billing/               Invoices, payments and the price list
    mfa/                     Enter your 6-digit code when signing in
    account/security/        Turn two-factor sign-in on or off
      actions.ts             Server Actions (booking, status changes, team)
  lib/                       Supabase client, clinic/role helpers, time zone helpers
  proxy.ts                   Keeps the sign-in session fresh on every request
supabase/
  migrations/                The database: tables, security rules, functions
  config.jsonc               Local Supabase settings
scripts/
  seed.mjs                   Demo data
  test-security.mjs          Security checks
```

## Environments: demo, training and production

The plan is three separate Supabase projects (each with its own database) and
three deployments of this same code, each with its own `.env` values:

- **Demo**: filled with `npm run seed`-style fake data, for showing clinics what the app does.
- **Training**: a copy where a clinic's staff can practise without touching real patients.
- **Production**: real clinics and real patient data. Never run the seed script here (it refuses unless you add `--allow-remote`).

To put the database on a hosted Supabase project: create the project at
<https://supabase.com/dashboard>, then run `npx supabase link` and
`npx supabase db push` to apply everything in `supabase/migrations`.

## What's next

This is the foundation. Planned next steps:

- Logo upload (instead of a link)
- Attachments on patient files (X-rays, lab results)
- Daily and monthly reports for the owner
- SMS/WhatsApp appointment reminders
- Arabic language and right-to-left layout
- Each clinic on its own web address (e.g. `demo.yourapp.com`)
