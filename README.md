# Q-FLOW (upgraded)

One project, three parts:

| Folder | What it is | Where it runs |
|---|---|---|
| `frontend/` | `index.html`, `extra.js`, `owner.js`, `sw.js`, `netlify.toml` | Netlify |
| `backend/` | Node/Express API, Socket.IO, tests, scripts | Render |
| `backend/migrations/` | `001_init.sql`, `002_clinic_location.sql`, `003_platform.sql` | Neon (PostgreSQL) |

Nothing from the old version was removed. Existing clinics, staff, patients and tokens keep working.

## What is new
- **Owner Command Centre** at `https://YOUR-SITE/#owner` (separate owner login, no public owner sign-up, every action checked on the server and written to an audit log).
- **Subscriptions**: 30-day free trial, then ₹499 per 30 days (editable globally and per clinic, with history). Manual UPI payment: the clinic submits a reference, the owner checks it in their own bank and approves. Approval is atomic and can only apply once. States: trial, active, payment pending, expired, suspended, cancelled, enforced on the server.
- **Patient consultation payments** (separate from subscriptions): clinic services and fees, the clinic's own UPI/QR, staff verification, token issued only after verification, refund-pending / refunded tracking. Off by default per clinic.
- **Owner customisation**: colours, name, logo, tagline, menu labels/order, Family and Insights switches, patient text, support info, emergency switches (maintenance, registrations, subscription payments, token requests). Everything is versioned with undo.
- **Broadcast notifications** to clinics, patients or everyone, shown in the app and sent as phone push.
- **India-wide State → City → Clinic search**, clinic location on sign-up.
- **Queue**: Call next, cancel reason recorded, subscription/maintenance checks on every action.
- **Speed**: buttons now react at once ("Please wait…"), rate limits are per signed-in user, polling slows down while the live connection is working.

## Deploy (do these in order)
Use a test copy first. In Neon create a **branch** of your database and use its connection string for the first run.

1. **Back up.** Neon console → Branches → create a branch from main (this is your safety copy and your test database).
2. **Backend code.** Replace your backend repo contents with the `backend/` folder (keep your own `.env`/Render variables). Commit to a **dev branch**, not main.
3. **Install and migrate** (on your computer or Render shell, with `DATABASE_URL` pointing at the Neon *test branch*):
   ```
   cd backend && npm install && npm run migrate
   ```
   This applies `002` and `003` (it skips `001`, already applied). Existing clinics get a 30-day trial automatically.
4. **Phone notification keys (optional but recommended):** `npm run generate-vapid`. Put the two values in Render as `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and set `VAPID_SUBJECT=mailto:your@email`. Keep them forever.
5. **Create the owner account (once):**
   ```
   OWNER_EMAIL=you@example.com OWNER_PASSWORD='a-long-passphrase-12+' OWNER_NAME='Your Name' npm run create-owner
   ```
   Then remove the password from your shell history/env. If you already have a normal account you want to promote, add `PROMOTE=true`.
6. **Deploy the dev branch on Render** (separate test service, or a preview), then run the checks below against it.
7. **Frontend:** replace the Netlify site files with the `frontend/` folder (keep `netlify.toml` pointing at your Render URL). Deploy a **deploy preview/branch deploy** first.
8. **Checks before going live** (see the list below). When all pass: run `npm run migrate` against the **production** Neon database, merge dev → main, and redeploy.
9. **Open `/#owner`**, sign in, then: Pricing (confirm ₹499), Payment details (your UPI ID and QR), Appearance (optional).

## Checks to do on the test deployment
- `https://YOUR-RENDER-URL/api/health` answers. Normal clinic/patient login still works.
- Owner login works at `/#owner`; a **clinic or patient login cannot open owner data** (it is refused).
- Register a test clinic (state, city, PIN). Open its **Subscription** tab: trial days and ₹499 appear.
- Submit a payment reference as the clinic. Confirm it stays *Payment pending* until you approve it as owner. Approve once; try approving again (it must not extend twice).
- Clinic → **Patient payments**: add a UPI ID and one service, turn on *Require payment*. As a patient, pick the clinic, pay, submit a reference; staff verify; the token appears only after verification.
- Owner → Emergency: switch token requests off, confirm patients get a clear message, switch back.
- Owner → Announcements: send to "patients only"; check a patient account sees it (and a phone, if push is set up).
- Owner → Appearance: change a colour, save, reload the app, then use *Undo* from history.
- On a phone: Account → *Enable phone notifications*, then send an announcement.

## Known limits (honest list)
- **iPhone:** web push works only after Share → *Add to Home Screen* and opening Q-FLOW from the Home Screen (iOS 16.4+).
- **Render free tier** sleeps; the daily reminder job only runs while it is awake. First tap after sleep is slow: use a paid instance or an uptime ping.
- Password hashing (Argon2) cost and Render/Neon being in different regions also add delay; keep both in the same region (e.g. Singapore).
- Owner login has no two-factor step. Use a long unique passphrase. Not built: owner 2FA, automatic UPI payment detection, automatic refunds, reassigning a patient to another doctor, a custom "skip optional stage" button.
- `trust proxy` is set to 1 (Render). If rate limits look wrong behind Netlify's proxy, try 2.
- Fees and prices are stored in paise; auto-renewal does not exist (payments are manual by design).
