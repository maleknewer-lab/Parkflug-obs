# Test & security plan (QA)

Agreed with Fawaz on 2026-12-03. Goal: the system is reliable and safe before go-live and after every larger change.
Three stages, worked through **by priority (risk to money and customer data first), not strictly one after the other**:

1. **Logic & input validation** — wrong or illogical input (dates in the past or in the wrong order, over capacity, missing
   data, forged fields) is refused; pricing and availability rules are exact.
2. **End-to-end journeys** — every real path from start to end: choose the rate, enter data, move between steps incl. the
   **Back button** (data kept / lost / duplicated?), payment succeeds / fails / is abandoned, change or cancel afterwards,
   no double use of a space, invoice and confirmation e-mail.
3. **Security** — no manipulation of prices or invoices, privacy of customer data, permissions, payment and integration
   endpoints protected against misuse.

Each automated check lives in the repo and runs again after every change (regression). Manual checks are listed here with
a result line; a finding gets an id (S… for security, B… for bugs) and a status.

---

## 1. Where tests run

| Environment | What runs there | Rules |
|---|---|---|
| **Local** (developer / Claude session) | unit tests (`npm test`), Playwright E2E (`npm run e2e`) against `npm run dev` + local Postgres with the fake seed | anything goes; the E2E setup clears the rate-limit table and gives the test brand a fake company (prefix `TE`) if it has none |
| **Staging** (Render) | the same Playwright suite with `E2E_BASE_URL`, plus the manual checks (Stripe test mode, e-mails in test mode, phones) | fake data only: e-mails `@example.test`, last names `TEST…`; Stripe test cards; never `MESSAGES_ALLOW_LIVE` |
| **Production** (paid Hetzner server, Phase 9) | **the full security test again** (§4) before customers are let in, then the read-only checks after each deploy | no test bookings with real money; test data removed before go-live |

**Run the E2E suite**

```bash
# local: Postgres running, .env with DATABASE_URL / AUTH_SECRET / SEED_PASSWORD, seed loaded (README)
npm run dev                                   # terminal 1
npm run e2e                                   # terminal 2 (desktop; add --project=phone for the phone run)
npm run e2e:report                            # HTML report of the last run

# staging: logins of dedicated TEST staff accounts, set only in your shell (never committed, never in chats)
E2E_BASE_URL=https://<staging host> \
E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… E2E_DISPO_EMAIL=… E2E_DISPO_PASSWORD=… \
E2E_FAHRER_EMAIL=… E2E_FAHRER_PASSWORD=… npm run e2e
```

P2 on staging needs the test brand's company with an invoice prefix (Firmen) and an outdoor rate named like `E2E_RATE_NAME` (default "Shuttle Außenparkplatz"; brand name `E2E_BRAND_NAME`, register `E2E_COMPANY_NAME`). The P2 tests create staff bookings with past dates (TEST data), collect test cash and close the day's register of that company: run them on staging only.

`e2e/limits.spec.ts` (P3) writes TEST rows straight into the database (blocked day, lot capacity 1, coupons, an extra) and restores them afterwards, so it runs **locally only** (skipped when `E2E_BASE_URL` points elsewhere). The database race test runs with `npm run test:db` against the local database.

Staging limits: the app allows 20 website bookings per hour per address; one full run creates about 6. Tests that
would lock real logins (`zz-login-limit`) run locally only.

---

## 2. Priorities and status

Status: ✅ done · 🟡 in progress · ⬜ open. "Auto" = Playwright/unit test in the repo, "Manual" = by hand on staging.

### P1 — Money and security (first)

| # | Check | How | Status |
|---|---|---|---|
| 1.1 | Code security review of public, payment and staff paths (two independent reviews) | review | ✅ 2026-12-03 → findings §5 |
| 1.2 | Cash booking end to end; confirmation page shows code + the quoted price and **no personal data** | Auto `public-booking.spec` | ✅ |
| 1.3 | Double click on "Buchen" → exactly one booking (checked in the admin list) | Auto | ✅ |
| 1.4 | Back after booking → fresh form with a new checkout key; Forward → the same booking | Auto | ✅ |
| 1.5 | Server refuses: no AGB consent, invalid plate, missing phone, dates in the past / wrong order (browser checks removed) | Auto | ✅ |
| 1.6 | Forged hidden fields (price, paid, status, source, payment method, commission) are ignored; switched-off payment method, rate of another brand, negative counts refused | Auto `security.spec` | ✅ |
| 1.7 | Manage page: unknown code → 404; cancel with a wrong e-mail refused, with the right one cancelled | Auto | ✅ |
| 1.8 | Cron endpoints without / with a wrong secret → 401; Stripe and WhatsApp webhooks without a valid signature refused; invoice PDF/export need a login | Auto | ✅ |
| 1.9 | Visitor → login; Fahrer and Büro cannot open admin-only pages or the invoice export | Auto | ✅ |
| 1.10 | **Online payment on staging** (Stripe test mode): card `4242…` → confirmed only after the webhook; declined card `4000 0000 0000 0002` → stays unconfirmed, no booking confirmed; payment abandoned → expires after `unpaidHoldMinutes`; Back from the Stripe step; free cancellation → refund visible in Stripe; staff cancel of a paid booking → refund | Auto (staging only, needs Stripe test keys) + Manual | ⬜ |
| 1.11 | Fix the open findings S1–S5 (§5), each with a test | code | 🟡 S1–S3 fixed 2026-12-03; S4 (decision Fawaz), S5 open |
| 1.12 | Live checks on staging: **right after the S2 deploy** open `/api/security/client-address` as admin → "detected" = your own address; again with forged `X-Forwarded-For` / `X-Real-IP` / `CF-Connecting-IP` → unchanged (else set `TRUSTED_PROXY_HOPS` / `CLIENT_IP_HEADER`); encoded admin paths (`/admin/%72ates`) → login / 404; Büro sees no invoice numbers in the booking history | Manual (curl) | ⬜ |

### P2 — Daily operations journeys

| # | Check | How | Status |
|---|---|---|---|
| 2.1 | Admin: new booking, edit (dates / persons / rate) → Preisprüfung shows the difference, apply; history old → new | Auto `operations.spec` | ✅ local |
| 2.2 | Driver app: check-in with space, km, signature, cash → Tageskasse shows it; steps; check-out; overdue car → late fee → storno + new invoice | Auto `operations.spec` (incl. check-in refused without signature, check-out refused without "Betrag erhalten") | ✅ local |
| 2.3 | Tageskasse: handover never above the cash held; day closing cannot be edited; Büro only today | Auto: handover above the held cash refused, handover saved, Fahrer has no closing form, Büro closes with difference 0 | ✅ local (Büro on another day: manual) |
| 2.4 | Invoices: created on payment / check-in / check-out; numbers gap-free; storno on free cancellation; PDF opens; monthly ZIP + CSV totals = KPI | Auto: invoice at check-in, storno + new invoice after the late fee (amount = booking total), storno on free cancellation, numbers gap-free per prefix, PDF and ZIP download | ✅ local; Manual: read the PDF / CSV in Excel |
| 2.5 | E-mails in test mode: confirmation with QR, invoice, cancellation, handover protocol; not-listed address → "übersprungen"; not in spam (Gmail / Outlook) | Manual | ⬜ |
| 2.6 | X-Park import with the fake sample (new / changed / cancelled / unmapped product) | unit tests exist; Manual on staging with the real key | ⬜ |

### P3 — Logic edge cases

| # | Check | How | Status |
|---|---|---|---|
| 3.1 | Daylight saving change (29.03 / 25.10), stays over New Year, arrival 23:59 / 00:00, season boundary 31.03 / 01.04 | unit tests `tests/boundaries.test.ts` (16) | ✅ (found: coupon "bookable until" ended at 23:59:00 → fixed, now 23:59:59.999) |
| 3.2 | Two bookings at the same moment for the last free space / last coupon use (S6, S7) | `npm run test:db` (6 parallel transactions, local Postgres) + E2E "S6" (two browsers press Buchen together) | ✅ race reproduced (6 of 6 saved without the lock), fixed: 1 of 6 |
| 3.3 | Blocked day (arrival / pickup), full lot, lead time, 365-day maximum, persons / seats limits, extras 0–9 | `e2e/limits.spec.ts` (local only: sets up blocked days / capacity in the DB) | ✅ |
| 3.4 | Coupon: outside travel period, expired, used up, wrong brand → reason shown, booking still possible without it | `e2e/limits.spec.ts` (+ inactive, unknown, valid 10 % stored on the booking) | ✅ |

### P4 — Devices, operations, acceptance

| # | Check | How | Status |
|---|---|---|---|
| 4.1 | Phones: iPhone (Safari) + Android (Chrome), booking page and driver app, light + dark | Auto (`--project=phone`) + Manual on real phones | 🟡 |
| 4.2 | Light load: 20 parallel visitors on the booking page, cron runs while booking | script | ⬜ |
| 4.3 | Backup and **restore** of the database on the production server | Manual (Phase 9) | ⬜ |
| 4.4 | Acceptance by Fawaz: one full working day on staging (office + driver + Tageskasse) | Manual | ⬜ |
| 4.5 | 2 weeks parallel run with WhatsApp (Phase 9) | Manual | ⬜ |

---

## 3. Rules

- A bug or finding gets an id, severity (critical / high / medium / low), the steps to reproduce and a status here
  (or as a GitHub issue that links here). No real customer data in reports or screenshots.
- Every fix comes with a test that fails before and passes after the fix. An open finding that can be shown in the
  browser may get a test marked `test.fail()` (describes the wanted behaviour); when the fix lands, Playwright reports it
  as "passed unexpectedly" → remove the `test.fail()` line.
- **Exit criteria for go-live:** no open critical / high finding, all P1 and P2 checks ✅, the production security test
  (§4) passed, backup restore tested, Fawaz's acceptance day done.

---

## 4. Security test again on the production server (required, Fawaz 2026-12-03)

The staging results do not carry over: the proxy, headers, environment variables and database access are different on
the paid server. Before customers are let in (Phase 9), and again after any change to server, proxy or domain:

1. Run `security.spec.ts` against production (`E2E_BASE_URL`, test staff logins created for this, removed after).
2. Client address behind the real proxy: a forged `X-Forwarded-For` / `X-Real-IP` / `CF-Connecting-IP` must **not** change
   the rate-limit bucket (S2); the login limit (S1) works.
3. HTTPS only, HSTS, no `PUBLIC_DEBUG`; `PUBLIC_APP_URL` and `AUTH_URL` set (S5); `MESSAGES_ALLOW_LIVE` only there.
4. Database and object storage not reachable from the internet; firewall: only 80 / 443 (+ SSH with keys only).
5. Stripe **live** keys + webhook secret per account; webhook signature refused with a wrong secret; cron secret ≥ 32 chars.
6. `npm audit --omit=dev` without high / critical; dependencies current.
7. Admin logins: 2FA decision, strong passwords, test logins removed; staging seed users (`*@example.test`) not present.
8. Optional but recommended before real money: an external penetration test (short, black-box).

Record the result (date, who, findings) in §6.

---

## 5. Security findings (code review 2026-12-03)

No critical finding. Prices, discounts, status, paid flag, source, rates of other brands, staff-only rates and switched-off
payment methods cannot be forged from outside (confirmed by `security.spec.ts`).

| Id | Sev. | Finding | Where | Fix idea | Status |
|---|---|---|---|---|---|
| S1 | **high** | Staff login has no rate limit / lockout → passwords can be guessed without limit | `auth.ts` authorize, `app/actions/auth.ts` | failed logins limited: 10 / 15 min per e-mail, 20 / 15 min per client; while locked even the right password is refused ("Zu viele fehlgeschlagene Anmeldungen") | **fixed 2026-12-03** (`e2e/zz-login-limit.spec.ts`) |
| S2 | medium | Rate limits take the client address from headers a client can set (`x-real-ip`, left-most `x-forwarded-for`, `cf-connecting-ip` without Cloudflare) → every per-client limit can be bypassed; without any header all visitors share one bucket | `lib/security/rate-limit-rules.ts` `clientAddress` | only the right-most `X-Forwarded-For` entry (`TRUSTED_PROXY_HOPS`) or the ONE header named in `CLIENT_IP_HEADER`; admin check `/api/security/client-address` | **fixed 2026-12-03** (unit tests) — confirm on each server (1.12, §4) |
| S3 | medium | An admin (or a stolen admin session) can make a channel send ANY server secret (e.g. `AUTH_SECRET`, `STRIPE_SECRET_KEY`) as Bearer token to any https host | `lib/channels/index.ts` `parseEnvName`, channel API URL | key variable must start with `XPARK_API_KEY_` / `CHANNEL_API_KEY_`; API host pinned per kind (`CHANNEL_API_HOSTS`, X-Park: x-parkairport.de); checked on save AND before every call | **fixed 2026-12-03** (unit + `security.spec`) |
| S4 | medium | A script can fill the lot online with fake "Bar vor Ort" bookings (confirmed at once, count toward capacity) and send branded e-mails to any address | `app/actions/public-booking.ts` | bot protection (e.g. Turnstile), cap open bookings per e-mail / phone, office sees new website bookings | open — decision Fawaz |
| S5 | low/med | E-mail links take their host from the request when `PUBLIC_APP_URL` and `AUTH_URL` are both unset (forged `X-Forwarded-Host`) | `lib/app-url.ts` | require `PUBLIC_APP_URL` in production | open (config check in §4) |
| S6 | low | Lot-full / shuttle check and insert are not atomic → two parallel bookings can take the last space | `public-booking.ts` | lock per location inside the transaction | **fixed 2026-12-03** (`lockAndRecheckLimits`; shuttle windows are off and stay unlocked) |
| S7 | low | Coupon `maxUses` can be exceeded in parallel; unpaid online bookings use it up for 30 min | `lib/booking/server.ts` | lock the coupon row; count confirmed bookings only | **parallel use fixed 2026-12-03** (lock per coupon, website + staff). Kept on purpose: an unpaid online booking holds its coupon use until it expires (`unpaidHoldMinutes`), like it holds its space |
| S8 | low | A visitor booking with someone else's e-mail fills that customer's empty phone (and SMS opt-in) | `public-booking.ts` | keep the typed phone on the booking only | open |
| S9 | low | An online booking can stay `unconfirmed` forever when the cancel webhook arrives after a failed local expiry (holds capacity) | Stripe webhook + `expire-unpaid` | cancel such bookings on `payment_intent.canceled` | open |
| S10 | low | Admin actions (rates, occupancy, marketing, customers, companies) do not check a brand-limited admin's brands | `app/actions/*` | brand check like `adminWithBrand`; needed before brand-limited admins exist | open |
| S11 | low | A password change does not end existing sessions (JWT 12 h) | `auth.ts`, `lib/session.ts` | session version on the user, compared on each request | open |
| S12 | low | Invoice logo: the server fetches any admin-entered https address | `lib/invoices/logo.ts` | allow app files / fixed hosts only | open |
| S13 | low | `returnBrand` unchecked in one redirect (only adds query text, no open redirect) | `app/actions/rates.ts` `deleteSeasonAction` | use `listFor(fd)` | open |
| S14 | low | Failed e-mail sends log the full error (may contain the recipient address) | `lib/notifications/server.ts` | log the message / code only | open |
| S15 | low | Reused checkout key with another brand redirects under the wrong brand slug (no money impact) | `public-booking.ts` | reject the submit | open |

Solid (checked): webhook HMAC with constant-time compare + 5-min window and amount/currency match; refunds claimed
atomically, never more than paid, through the payment's own account; cron and WhatsApp secrets compared in constant time;
invite / unsubscribe tokens; every staff action re-reads the user and checks its role; booking / driver pages 404 for other
brands; e-mail templates escape all values; CSV formula injection blocked; raw SQL only with tagged templates.

---

## 6. Results log

| Date | Where | What | Result |
|---|---|---|---|
| 2026-12-03 | local (dev + Postgres 16, fake seed) | Playwright P1: 23 tests desktop + 1 phone; known issue S1 confirmed | all pass; S1 reproduced (13th wrong login still gets the normal answer) |
| 2026-12-03 | code | two independent security reviews (public/money, staff/access) | 15 findings, none critical (§5) |
| 2026-12-03 | local | S1–S3 fixed; 497 unit tests, Playwright 26 desktop + 1 phone | all pass |
| 2026-12-03 | local | P2 operations (2.1–2.4): 5 new tests; whole suite 31 desktop + 1 phone, P2 run twice | all pass. One test bug found and fixed (the invoice-gap check read whole cells); the invoice numbers in the database were gap-free |
| 2026-12-03 | local | P3: date boundaries (16 unit tests), race test against Postgres, `e2e/limits.spec.ts` (14 tests) | all pass after two fixes: S6/S7 race (reproduced: 6 of 6 parallel bookings got the last space) and the coupon end-of-day (23:59:00 → 23:59:59.999) |
