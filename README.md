# Travel Desk Management System

Travel booking, approval and expense system.

- **Backend:** Node.js + Express, MS SQL Server (plain parameterized SQL, no ORM)
- **Frontend:** React (Vite) + Bootstrap
- **Realtime:** Socket.IO notifications, browser (Web Push) notifications, emails

## Project layout

```
backend/
  server.js        entry point (REST API + Socket.IO + reminder jobs)
  config/          database connection
  controllers/     request handlers (masterData/ = Main Admin masters)
  routes/          API routes, mounted under /api
  middleware/      auth (JWT) and file upload
  utils/           shared business logic (workflow, policy, mail, files, ...)
  jobs/            daily flight reminder, approval reminder
  scripts/         setAdminPassword.js
  uploads/         uploaded files (not in git)
frontend/
  src/pages/       screens
  src/components/  shared UI
  src/utils/       shared helpers
database/
  00_run_all.sql   runs schema/ and seed/ in order
  schema/          one CREATE TABLE file per table
  seed/            sample data
  scripts/         numbered migrations (002 - 031)
```

## 1. Requirements

- Node.js 18 or newer
- MS SQL Server (Express is fine)
- An SMTP account. Account emails (new login, password reset code) need it.

## 2. Environment files

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

### backend/.env

| Variable | Notes |
|---|---|
| `DB_SERVER`, `DB_NAME`, `DB_PORT` | e.g. `localhost\SQLEXPRESS`, `travel_desk_db`, `1433` |
| `DB_USER`, `DB_PASS` | SQL login. Leave both blank for Windows authentication. |
| `DB_ENCRYPT` | `true` only if the server requires it (e.g. Azure SQL) |
| `PORT` | Backend port, default `5002` |
| `APP_URL` | Address people open Travel Desk at (server LAN IP or domain, not `localhost`). Used for every link in emails. `FRONTEND_URL` is used if this is blank. |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Employee sessions. Use a long random secret. |
| `VENDOR_JWT_SECRET`, `VENDOR_LINK_EXPIRES_IN`, `VENDOR_SESSION_EXPIRES_IN` | Vendor link tokens. Use a different secret. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Email. `SMTP_SECURE=true` for port 465, `false` for 587. |
| `MAIL_DEV_LOG` | `true` prints every email to the server log instead of sending it. Local testing only. |
| `REMINDER_LEAD_HOURS_MIN`, `REMINDER_LEAD_HOURS_MAX`, `REMINDER_CRON_SCHEDULE` | Flight reminder window (default 24-48 h) and schedule (default 08:00 daily) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Browser notifications. Leave blank on first run; the server creates `backend/.vapid-keys.json`. Copy those values here for production and never change them. |
| `EXPENSE_MODULE_ENABLED` | `false` = trip ends at "Trip Completed" |

### frontend/.env

| Variable | Notes |
|---|---|
| `VITE_API_BASE_URL` | e.g. `http://<server>:5002/api` |
| `VITE_EXPENSE_MODULE_ENABLED` | Must match `EXPENSE_MODULE_ENABLED` above |

## 3. Database

**Take a backup before running any script on a live database.**

### New install

```bash
cd database
sqlcmd -S <server> -i 00_run_all.sql
```

Then run **every** file in `database/scripts/` in number order
(`002` up to `031`). Every script checks before it changes anything, so it
is safe to run it again.

**Skip `024_reset_data_keep_policies_and_admin.sql`.** It deletes all data
except the policies and one admin. Run it only when you want to clear a
test database.

### Upgrade an existing database

Run the scripts in `database/scripts/` that are newer than your database,
in number order. Running an older one again does no harm.

## 4. First Main Admin login

The seed creates a Main Admin (`EMP105`, `admin@ddcoders.com`) without a
usable password. Set one from the server:

```bash
cd backend
node scripts/setAdminPassword.js admin@ddcoders.com
```

You type the password twice (it is hidden), and it must meet the
password rules below.

The Main Admin creates every other employee in **Employee Master**. The
login ID and a temporary password are emailed to the employee. If that
email fails, the employee is not created. There is no self-registration.

## 5. Run

```bash
cd backend
npm install
npm start            # http://localhost:5002

cd frontend
npm install
npm run dev          # development: http://localhost:5175
npm run build        # production build in frontend/dist
```

## 6. Roles

| Role | Does |
|---|---|
| Employee | Books travel. Also approves as a Reporting Manager when someone reports to them. |
| BusinessHead | Approves the Business Head step and policy deviations |
| HRAdmin (Admin / HR) | Books the tickets / hotels mapped to them, sends vendor quotations |
| Finance | Verifies and settles expense claims (when the expense module is on) |
| MainAdmin | Masters, approval workflows, sees everything |
| Vendor | No login. Uses a signed link emailed for one request. |

## 7. How a request flows

1. **Book Travel:** Car, Train, Flight (domestic / international), hotels,
   add-on cars, for self or a group.
2. **Approval workflow:** the steps come from **Admin > Approval Workflow**
   for each request type.
   - **Steps:** Reporting Manager, Business Head, Admin / HR, or a Specific Approver.
   - **Who approves:** the Manager is the travelers' senior-most common
     manager, never above the Business Head. For a group where a Business
     Head is travelling, the requester picks the approving Business Head.
   - **Skipped steps:** a person who already approved an earlier step is skipped.
3. **Admin / HR step:** each Admin / HR mapped to a service (Train / Flight /
   Car / Hotel) books their part. They enter a ticket or a finalized vendor
   quotation, with the amount including GST, then approve. The step closes
   when every mapped person has approved.
4. **Policy check:** the booked amounts are checked against Travel Policy
   and Hotel Budget Policy.
   - **Within policy:** the remaining approval steps continue.
   - **Above policy:** the remaining steps are replaced by the
     **Deviation workflow** (or go to the Main Admin if no deviation
     workflow is set up).
5. **Fully approved:** the status becomes "Ticket Uploaded" and the traveler
   can see the tickets.
6. **After the trip:** the traveler marks the trip completed. With the
   expense module on, the claim goes Manager → Finance (verify) →
   Finance (pay) → Settled.

**Admin / HR & Finance mapping** (Main Admin): assigns each service and
profit center to a person. An **alternate user** with From / To dates
takes over everything mapped to that person in that period (e.g. leave).

**Approvers** get a pop-up after login listing requests and over-policy
bookings waiting for them. They also get in-app, browser and email
notifications.

## 8. Login and passwords

- Every new account must set its own password at first sign-in.
- **Rules:** at least 11 characters; upper case, lower case, a number and
  a special character; no spaces; must not contain the person's name or
  email; must not be the current password or one of the last 3.
- **Forgot password** emails a 6-digit code. It is valid for 10 minutes,
  for one use only, with 5 tries.
- Changing the password, an admin reset, or deactivating the employee
  ends all of that person's sessions.

## 9. Good to know

- Uploaded files are stored in `backend/uploads/` and are not in git.
  Back up that folder together with the database.
- Never commit `backend/.env` or `backend/.vapid-keys.json`.
- Editing a Draft request only updates the main trip fields. To change
  legs, hotels or attachments, delete the draft and create a new one.
- The flight reminder is sent once per ticket, for the first leg found
  inside the reminder window.
