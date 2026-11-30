# CLAUDE.md — Parking Operations System (ParkFlug · DUS Valet)

> This file is the single source of truth for this project. Read it fully before doing anything.
> Every new decision, rule or change of plan **must be added here** (see "Decision log" at the end) in the same pull request as the code that implements it.

---

## 1. What this project is

We are building our **own booking and operations system for our own airport parking business at Düsseldorf Airport (DUS)** — comparable to ParkStar (parkstar.de), but built by us, for us.

It runs **several brands** of the same company from one system (multi-brand from day one). Today two brands, **1–2 more will be added later** — adding a brand must be a matter of configuration in the admin, not new code:

| Brand | Service | Domain | Status |
|---|---|---|---|
| **ParkFlug** | Shuttle parking (customer parks at our lot, shuttle bus to the terminal) | parkflug.de | Starting; bookings currently via WhatsApp |
| **DUS Valet** | Valet parking (driver takes the car at the terminal) | dus-valet.de | Running |

**Goal:** replace WhatsApp/manual work with one system that handles online booking, payment, the daily transfer list, driver check-in/check-out on the phone, cash, invoices and reporting — as automated as possible.

### What this project is NOT
- It is **not** the X-Park marketplace (x-parkairport.de). X-Park is a separate Next.js platform (comparison marketplace with external providers, 20 % commission, provider payouts). It stays a separate system.
- There are **no external providers, no commission and no provider payouts** in this system.
- Later (Phase 8) X-Park will send its bookings for our lots into this system like any other booking channel.

### People
- **Fawaz** — owner/operator, product decisions. Communicate with him in **Arabic** (Levantine dialect is fine). He does not code.
- **Fawaz's brother** — developer. Builds and maintains the system together with Claude.
- Company / legal entity: the same company as DUS Valet (registered in the name of Mohammed Bahein). Impressum data = DUS Valet's.

---

## 2. Reference material (put these in `/docs`)
- `docs/spec.pdf` — full functional specification (Arabic), based on a walkthrough of the ParkStar demo: all admin screens, booking form, rates, partners, notifications, data model.
- `docs/ui-html/` — the approved static HTML/CSS screens (v2, 2026-11-21, incl. adults/children/seats). `styles/tokens.css` + `styles/app.css` are copied from it unchanged; port screens to React keeping the class names.
- `docs/prototype.html` — clickable prototype ("X-Park-Demo-v2.html"). **This is the UI/UX reference** for layout, screens and flows. Open it in Chrome. Data in it is fake.

When the spec and this file disagree, **this file wins** (it is newer).

---

## 3. Business rules (decided)

### Multi-brand
- One system, one database, several **brands** (ParkFlug, DUS Valet, more later). Each brand has its own: name, logo/colours, domain or booking page, email sender, terms (AGB), invoice sender data, lots, rates, extras and rules.
- **All prices, surcharges, cancellation rules and fees are data, configured per brand/rate in the admin — never hard-coded.** The values below are ParkFlug's current settings and serve as the default/seed.
- Admin users can see all brands or be limited to some; reports can be filtered by brand.

### Prices & surcharges (ParkFlug)
- Prices per booking length (1–30 days + price per extra day), per rate. Same price level as DUS Valet.
- **Seasonal price lists:** every rate has a **base price list** (valid all year) plus optional **season price lists** (e.g. Sommersaison, Wintersaison, Herbstsaison). Seasons are defined once (name, colour, active on/off, one or more date ranges, editable every year) and each rate has its own price table per season. The season is chosen by the **arrival date**; if seasons overlap, the higher one in the list wins (order = priority); if none matches, the base list applies. Admin can create a season table by copying the base list + X %, adjust all prices by %, and sees a 12-month season calendar. Dynamic occupancy pricing is applied on top of the chosen list.
- Booking length counts calendar days, arrival day and departure day included.
- **Persons & child seats:** a booking has **adults**, **children (up to 12 years)** and **child seats** (Babyschale 0–15 months, Kindersitz 1–4 years, Sitzerhöhung 4–12 years). Persons = adults + children. Up to 3 persons included in the shuttle; **+10 € per additional person**. Whether children count as persons (`kidsCountAsPerson`, default yes) and the price per seat (`seatPrice`, default 0 €) are **settings per brand/rate**, seats can be switched off (`seatsEnabled`). The transfer list shows how many seats must be prepared; the invoice has a line for seats if they are charged.
- **Oversize vehicles** (e.g. vans, > 5 m): **+25 %** on the parking price.
- **Late pickup / overstay:** **15 € per extra day (outdoor lot)**, **20 € per extra day (parking garage)**. Charged on site or online (see open questions).
- Optional extras (e.g. car wash) as add-ons with fixed prices.
- Coupons: fixed € or % discount, with validity dates.
- **Discounts:** a coupon or the returning-customer discount applies to the **full subtotal** (parking + oversize + extra persons + seats + extras). They are **never stacked**: the larger one wins. The oversize surcharge is calculated on the parking price only.
- Dynamic pricing (later phase): surcharge by occupancy thresholds (e.g. ≥70 % +5 %, ≥85 % +10 %, ≥95 % +20 %), configurable per lot.

### Admin screens (decided layout)
- **Buchungen** (`/admin/bookings`): header with "+ Neue Buchung", search + scope, status tabs (Alle / Bestätigt / Unbestätigt / Storniert), one table (Nr., Kunde with tap-to-call and note chips, Fahrzeug, Zeitraum, Tarif · Quelle, Status, Preis). **Neue Buchung**: pick the rate cards, then numbered steps. **Booking page**: header with status chips, cards for Kunde, Reise & Fahrzeug, Preis, Preisprüfung, Notizen, edit, cancel, Verlauf. **Kunden**: search + table (Telefon, Kennzeichen, Buchungen with "Stammkunde", Werbung chips).
- **Tarife & Preise**: header, brand switch (`?brand=`), "Personen & Kindersitze" + "Regeln & Zuschläge", one card per rate with its 1–30 day price grid and "Jeder weitere", extras, legal links, payment & sender. Every form sends `returnBrand` so saving stays on the same brand. Seasons and occupancy pricing: Phase 7.
- **Zahlungskonten**: per account the three key variables (✅/❌), test/live mode, brands using it, "Online-Zahlung bereit".

### Cancellation
- **Free cancellation up to 24 hours before arrival.**
- **Less than 24 hours before arrival: full price, no refund.**
- Online payments are refunded automatically via Stripe when the cancellation is free.
- **Staff cancellation (admin):** same 24 h rule from the brand setting; staff can waive it ("Kulanz"); not possible once the car has arrived at the lot; a refunded booking is set to unpaid. Online payments are refunded automatically through Stripe (since PR 4); if Stripe fails, the booking stays "paid", the history shows `refund_failed` and staff refund by hand in Stripe. Cancelling an unconfirmed online booking also cancels its open payment intent.
- **Customer cancellation (manage page `/book/<slug>/manage/<code>`, short link `/manage/<code>`):** the code alone shows the booking without personal data (like the confirmation page); cancelling also needs the booking's e-mail address. The customer can cancel online only inside the free window and only website/phone bookings that are not paid on site; late cancellations, partner/X-Park bookings, bookings paid in cash/EC beforehand and bookings whose online payment is still open are refused with a hint to contact us (or to the partner). Rules: `lib/booking/customer-cancel.ts`.
- **Refunds** (`lib/payments/refund.ts`): newest online payment first, never more than what is left on a payment, always through the payment's own account, Stripe idempotency key per payment; the cancellation is claimed atomically first, so a double click can never refund twice.

### Payment
- **Cash on site** and **online via Stripe** (card, PayPal, Apple Pay … via Stripe). Customer chooses in the booking form.
- Payments go through **payment accounts** (table `PaymentAccount`): one row = one Stripe account; a brand points to one (`Brand.paymentAccountId`). Several brands may share an account (today ParkFlug + DUS Valet → "Park Gruppe"). A brand without an account offers cash only.
- **Secrets stay in environment variables only**, never in the database or in code. The database stores only the key NAME (`PaymentAccount.envKey`): `DEFAULT` → `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`; `ACME` → `STRIPE_SECRET_KEY_ACME`, `STRIPE_WEBHOOK_SECRET_ACME`, `STRIPE_PUBLISHABLE_KEY_ACME`. Admin page `/admin/payment-accounts` shows yes/no which variables exist (never the values). Other server secrets: `CRON_SECRET`.
- What the customer sees on the card statement (`Brand.statementDescriptor`) and the sender of e-mails/SMS (`emailFromName`, `emailFromAddress`, `emailReplyTo`, `smsSenderName`) are **brand settings**; nothing about an account or sender is hard-coded. SMTP/SMS credentials stay in the environment.
- Every `Payment` stores the account that took it (`paymentAccountId`); refunds always go back to that account.
- **Online flow:** the payment intent is created first, then the booking (`unconfirmed`) with a `PENDING` payment. The booking becomes `confirmed` + paid **only** when the signed webhook `payment_intent.succeeded` arrives and amount + currency match (otherwise it is flagged in the activity log, not confirmed). Webhooks are idempotent. Webhook URL is per ACCOUNT: `/api/stripe/webhook/<account slug>` (events `payment_intent.succeeded`, `payment_intent.canceled`).
- **Unpaid online bookings expire:** cron `GET|POST /api/cron/expire-unpaid` with `Authorization: Bearer <CRON_SECRET>` cancels them after `Brand.unpaidHoldMinutes` (default 30). It cancels the payment intent first; if the customer paid in the meantime the booking is confirmed instead.
- **Future (not built):** when the system is offered to other operators, each company connects its own Stripe account (Stripe Connect, direct charges, optional application fee) so customer money never passes through our account (collecting other companies' money would need a BaFin licence). The code already reads the account from `PaymentAccount`, so this only adds fields there.
- Cash is collected by the driver; every cash payment is logged per driver (daily cash register).

### Invoices (Germany)
- Invoices must follow German rules (**GoBD**): sequential numbers without gaps (e.g. `2026-000001`), never deleted, corrections only via **cancellation invoice (Stornorechnung)**.
- Invoice PDF is generated automatically and emailed after payment (online) or after check-out (cash).
- **Invoice is created automatically when the booking is paid**: online payment → at booking; cash → when the driver confirms cash at check-in/check-out; otherwise at the latest at check-out. Staff can also create it manually ("Rechnung jetzt erstellen").
- **On every booking page** there is an invoice section: invoice number, date, amount, status (paid/open, sent), buttons **view/download PDF**, **send by email**, **cancel (storno)**. A cancelled invoice gets a Stornorechnung (negative amounts, own number, reference to the original); then a new invoice can be created (e.g. after an address change).
- **Business customers:** billing fields on the booking — company name, billing address, VAT ID (USt-IdNr.); printed on the invoice ("z. Hd." contact name).
- Invoice content: seller data per brand (company, address, tax number, VAT ID, bank), invoice number/date, booking code, service period and plate, line items (parking, extra persons, extras), net / VAT / gross, payment note.
- **Invoices page** (menu "Rechnungen"): list of all invoices and cancellation invoices with search and filter (paid / open / storno), monthly totals incl. VAT, view and send buttons, monthly export.
- Monthly export for the tax advisor: ZIP of invoice PDFs (paid / open / cancelled) + Excel/CSV summary.
- VAT: parking 19 %. Whether the transfer part is shown separately at 7 % → **open question for the tax advisor**, do not implement until confirmed.
- **Legal entities:** a brand belongs to a Company (legal entity: name, address, tax number, VAT ID, bank; table `Company`, `Brand.companyId` optional until the data is entered). Invoice numbering (GoBD sequence) and Tageskasse/day closing are **per company**, not global. Today: two brands share one company, a third brand is a separate company; later every brand may become its own company. `Invoice` and `CashClosing` get their `companyId` when Phases 4/5 are built.
- Prices on customer pages show "inkl. MwSt." (no rate shown).
- **Built (PR 5.1, rules in `lib/invoices`, issuing in `lib/invoices/server.ts`):** admin → **Firmen** (`/admin/companies`, admin only): companies with name, address, tax number, VAT ID, e-mail, phone, bank/IBAN/BIC, invoice footer and an **invoice prefix** (2–5 capitals, unique, locked once the company has invoices); brands are assigned to a company there. Number = `<prefix>-<year>-<6 digits>` (e.g. `PG-2026-000001`), gap-free per company and Berlin calendar year (`InvoiceCounter` per company + year, incremented in the same transaction as the insert; the booking row is locked so a booking is never invoiced twice). VAT rate per brand (`Brand.vatRateBp`, Tarife & Preise → Regeln, default 19 %); prices are gross, net/VAT are derived from the total. Every invoice stores snapshots of seller (brand name on top + company data), buyer (billing company / "z. Hd." / address / VAT ID, else the customer) and service (code, plate, period, rate). Lines = the booking's price lines (a manual price = one line; late-pickup fee = own line; any rest = "Preisanpassung"), always adding up to `Booking.priceCents`. **Automatic:** online payment confirmed → invoice (paid); cash/EC at check-in → invoice (paid); check-out → invoice if none yet, a changed amount (late fee) → storno + new invoice, an open invoice is marked paid; **free cancellation (staff or customer) → existing invoice gets a Stornorechnung automatically**; a late cancellation keeps its invoice (staff can create one by hand). An invoice that cannot be created (brand without company/prefix) never blocks the action; the booking history shows `invoice_failed`. Booking page (admin only): section "Rechnung" with all invoices and stornos, "Rechnung jetzt erstellen", "Stornieren" with a required reason (one storno per invoice, enforced in the database).
- **Built (PR 5.2):** invoice **PDF** (`lib/invoices/pdf.ts`, pdf-lib, A4, Helvetica) generated on demand from the stored snapshots at `GET /api/invoices/<id>/pdf` (admin only; `?download=1` saves it). Not stored as a file: an invoice never changes, so the PDF is the same every time (only the "bezahlt am" note follows `paidAt`); the archive copies for the tax advisor come with the monthly ZIP (5.3). Layout: brand name on top, seller line, number/date/booking (storno: "Zu Rechnung"), recipient, Leistung/Leistungszeitraum/Kennzeichen, lines, Netto / MwSt. / Gesamt, payment note, footer with company data, tax number/VAT ID and bank on every page. **Rechnungen page** `/admin/invoices` (admin only, like `docs/ui-html/rechnungen.html`): month (Berlin, default current month, or all), company filter, search (number, booking code, plate, name, e-mail, billing company), tabs Alle / Bezahlt / Offen / Storniert / Stornorechnungen, KPIs for the period (Umsatz brutto = invoices + stornos, MwSt., Offen, Stornorechnungen), 50 per page, buttons Ansehen / PDF. Invoice numbers are taken under a per-company advisory lock and the issue time is read after it, so dates always follow the number order.
- **Built (PR 5.3):** monthly export for the tax advisor — button "Monatsexport für Steuerberater (ZIP)" on Rechnungen (uses the selected month and company) → `GET /api/invoices/export?month=YYYY-MM[&company=<id>]` (admin only). ZIP = `<prefix>/bezahlt|offen|storniert|stornorechnungen/<number>.pdf` + `rechnungen.csv` + `LIESMICH.txt`. CSV (`lib/invoices/export.ts`): semicolon, decimal comma, UTF-8 with BOM, CRLF (opens in German Excel); one row per document (number, type, date, status, paid on, company, brand, booking, recipient + VAT ID, service period, net, VAT rate, VAT, gross, payment method, original number, reason) and a totals line; text cells starting with = + - @ are prefixed with ' (no formula injection). Status = state at export time. Every export is logged (`ActivityLog` entity `InvoiceExport`). Excel (.xlsx) or DATEV format only if the tax advisor asks for it.

### Bookings
- Booking code: 9 characters = 5 letters + 4 digits (e.g. `KTOYG1199`), unique, used in the QR code. Generated codes skip look-alike characters (I, O, 0); validation stays loose (any 9 letters/digits).
- Booking statuses: `unconfirmed`, `confirmed`, `cancelled`.
- Transfer statuses (in order): `expected` → `arrived_at_lot` → `taken_to_airport` → `waiting_for_pickup` → `back_at_lot` → `departed`.
- Minimum lead time for online booking: 2 hours (`Brand.minLeadHours`). Bookings created by staff in the admin are not limited by it.
- **Public booking (website):** one page `/book/<brand slug>` with six steps (Reise, Tarif, Ihre Daten, Hinweis, Extras, Zahlung) and a live summary, as in `docs/prototype.html`. The live price comes from the server (`quotePublicAction` → `lib/pricing`); the booking recalculates it again. Price, rate, lead time and every system field (status, source, payment, paid) are decided by the server; the form only passes an allow-list of fields (`lib/booking/public-form.ts`). Phone is required. A double click returns the same booking (`Booking.checkoutKey`). A visitor never overwrites an existing customer (same e-mail = same customer; only an empty phone is filled).
- **The customer chooses the payment method first** (step 6): Karte (Visa, Mastercard, Amex, Apple Pay, Google Pay), PayPal, or Bar vor Ort. For an online choice the Stripe payment intent is created for exactly that method (`payment_method_types` = `["card"]` or `["paypal"]`). PayPal is offered only when the payment account has `paypalEnabled` (tick it only after PayPal is activated in the Stripe dashboard). Rules: `lib/payments/methods.ts`. Online methods appear only when the brand has an active payment account and all three key variables exist (admin → Zahlungskonten shows ✅/❌ per variable). The coupon field sits in the booking summary.
- **Consent in the booking form:** AGB + Datenschutz must be ticked (stored as `Booking.termsAcceptedAt` + `termsVersion`, `TERMS_VERSION` in `lib/booking/consent.ts`); the SMS/WhatsApp opt-in box is never pre-ticked and is stored on the customer (`smsOptInAt`, `smsOptInSource`) **only if the customer's phone number is the number typed in the form**; the e-mail objection notice (UWG §7(3)) is shown in the form. **Wording is provisional until a lawyer has checked it.**
- Public pages have the topbar (brand logo + name, light/dark switch). Logged-in staff additionally get the ☰ menu there and, while testing, see why "Online" is missing; visitors never see this.
- **Rate limiting** (table `RateLimit`, `lib/security/rate-limit*.ts`): fixed windows per client (client address stored only as a salted hash, rows deleted by the expire-unpaid cron): manage page 30 / 10 min, booked + pay pages 60 / 10 min, cancel attempts 10 / h per client and 5 / h per booking code, price checks with a coupon code 30 / 10 min, booking submits 20 / h. Fails open (a database error never locks customers out).
- Cash bookings from the website are `confirmed` at once (not paid, payment cash). Online bookings stay `unconfirmed` until the webhook confirms the payment. The confirmation page `/book/<slug>/booked/<code>` shows no personal data.
- Unpaid online bookings (payment not completed) are cancelled automatically after 30 minutes and the capacity is released (configurable per brand: `Brand.unpaidHoldMinutes`).
- Footer of the booking pages links to the brand's Impressum, Datenschutz and AGB on its WordPress site (URLs are per-brand settings in admin → Tarife & Preise → "Rechtliche Links & Online-Buchung"; only `https://` URLs accepted).
- Shuttle capacity per time window (e.g. max persons per 30 min); if full, suggest other times.
- Every booking has **two separate notes**:
  - **Customer note** — written by the customer in the booking form ("What are you bringing?", quick chips: stroller, bulky luggage, ski, golf bag, wheelchair, dog box, child seat).
  - **Internal note** — written by staff/drivers, never shown to the customer.
  Both notes are shown on the dashboard ("Hinweise heute"), the transfer list and in the driver app.
- **Editing a booking (admin):** staff can change every field — customer name, phone, email, plate, vehicle, arrival/return date and time, flight numbers, persons, rate, extras, price, payment method, status, parking space, notes. When dates/rate/persons/extras change, the system recalculates the price and shows the difference (extra payment or refund); staff decide whether to apply it. Every change is written to the booking history (old → new value, who, when). After saving, staff can send an **updated booking confirmation** to the customer with one click.
- **Rebook (returning customers):** from any existing booking (e.g. after check-out) staff click "Erneut buchen": customer, contact, vehicle and internal note are copied; staff enter only new dates/flights/persons/rate; price is calculated; optional returning-customer discount (configurable, e.g. 5 % / 10 %); the new booking gets its own code, links to the old one in the history, and the confirmation can be sent with one click. Returning customers are flagged ("Stammkunde · N bookings").
- Booking source is stored on every booking: website, phone/WhatsApp, partner portal (Parkos, Holiday Extras, …), X-Park. For portals we also store their booking number and their commission (for reporting only).

### Marketing / offers to customers ("Angebote senden")
- Admin page to send discount campaigns to existing customers by **email or SMS**: choose channel, audience (all, returning customers, not booked for X months), discount %, validity; the system creates the coupon code automatically, shows a preview and the number of recipients, and logs every campaign.
- **Legal (Germany, UWG §7 + DSGVO) — must be built in:**
  - **Email** to existing customers without separate consent only under the existing-customer exception (§7(3) UWG): email collected during a booking, offer for our own similar services (parking), customer has not objected, and a clear notice of the right to object at collection (booking form) **and in every email** (unsubscribe link). Unsubscribed customers are excluded automatically.
  - **SMS/WhatsApp** advertising only with **explicit opt-in** (unchecked checkbox in the booking form). Store consent with timestamp and source; every SMS includes an opt-out.
  - Opt-outs are permanent until the customer opts in again. Have the texts checked by a lawyer before go-live.
- Coupons are data (code, %, valid until, source campaign); used in the booking form.

### Driver app
- Phone-first (PWA). Today's list split into **arrivals** and **pickups**, with time, flight status, plate, persons, payment.
- **Phone number is a tap-to-call button** everywhere in check-in/check-out.
- Check-in: scan QR / enter code → parking space, mileage, 4 photos, customer signature, internal note, cash received → handover protocol emailed to the customer.
- Check-out: confirm cash if unpaid, set status `departed`.
- **Built (PR 4.1):** rules in `lib/transfers` (pure, unit-tested), loader `lib/transfers/server.ts`, actions `app/actions/transfers.ts`. A day = Berlin calendar day; only `confirmed` bookings appear; an open row is "late" 30 min after its time; cars from earlier pickup days still on the lot appear today as "überfällig". Check-in: parking space typed (a `ParkingSpace` row is created per lot and label), mileage, internal note (appended to the booking's internal note), customer signature required (PNG stored in `HandoverProtocol.signatureUrl`), optional payment Bar/EC. Steps between check-in and check-out: Zum Flughafen gebracht → Wartet auf Rückkehr → Zurück am Parkplatz (optional). Check-out: open amount + late fee (brand fee per lot type × Berlin days after the departure day, ticked by default, can be unticked) must be confirmed "Betrag erhalten" with Bar/EC. Every collection = a `Payment` (PAID, `receivedById`) + a `CashEntry` of the employee; a partner/online booking keeps its payment method. Check-in/out are guarded updates (two phones cannot do it twice) and logged (`check_in`, `transfer_step`, `check_out`). QR scanning comes with the QR codes (Phase 6); today the driver types the code.

### Staff, roles & attendance
- Every employee has **their own login (email + password)**; invited by the admin by email, sets own password. ~5 employees at the start. Admin can deactivate a login (blocks sign-in, ends an open shift).
- Roles and what they see:
  - **Admin** (owner): everything, incl. total revenue, revenue chart, invoices, prices/seasons, marketing, staff & permissions, Tageskasse of any date + closing history.
  - **Büro / Disposition**: dashboard (without total revenue), transfer list, driver app, bookings, customers, occupancy, create booking, Tageskasse **today only**.
  - **Fahrer**: transfer list, driver app, **own** cash of today only.
- Enforce permissions **on the server** (route + API), not only by hiding menu items. Forbidden route → redirect to the role's home page.
- **Shifts / attendance**: a shift starts automatically at login; "end shift & log out" ends it; "switch user" keeps it running. Admin sees who is on duty now, who worked today, who did not come, check-ins/outs and cash per employee today, a 7-day attendance grid and hours.
- Every check-in, check-out and cash payment stores the employee who did it.
- **Built (PR 4.4, rules in `lib/attendance`):** "Benutzer wechseln" in the menu signs out without ending the shift. `/admin/staff` (admin only): Jetzt im Dienst / Heute gearbeitet / Heute nicht da (active logins without a shift today) / hours over 7 days; per employee role (changeable, not your own; logged `role_change`), today's shift, check-ins/outs today (from the history), cash today (Bar + EC), hours 7 days, password reset and lock/unlock; 7-day attendance grid (first start – last end or "jetzt", hours; a shift over midnight counts on each day); "Wer darf was?" is generated from `lib/permissions` (the same rules the server enforces). **Staff invitation by e-mail moves to Phase 6** (decided 2026-11-29): until then the admin creates the login and hands over a one-time password.
- **Dashboard (PR 4.4, `/admin`, admin + Büro):** greeting, Umsatz Anreisen heute (admin only), arrivals / pickups today (done, persons, child seats), Auf dem Platz (cars checked in, not left) / capacity (sum of `Location.capacity`), Bar offen heute, "Als Nächstes" (5 open cars, late ones first, same rows as the transfer list), "Hinweise heute". Revenue chart: Phase 5; live landings: Phase 6; hourly and 14-day occupancy charts: Phase 7. The header badge "Flugdaten live" was removed until flight data exist (Phase 6).

### Daily cash register (Tageskasse)
- Per day: totals by **Bar** (cash), **EC card** (terminal), **Online (Stripe)** (by payment date), **Partner** (by arrival date, minus commission, settled monthly).
- Bar & EC per employee. Driver chooses Bar or EC when collecting payment.
- **Day closing**: expected cash = opening float (Wechselgeld, default 150 €, configurable) + cash received; staff enters counted amount; difference stored; closing cannot be edited afterwards (GoBD), corrections as new entry. History of closings for the admin.
- Drivers record "cash handed over to office" with timestamp.
- **Built (PR 4.3, `/admin/cash`, rules in `lib/cash`):** one register per company (`Brand.companyId`; brands without a company share the register "Ohne Firma"; a register switch appears only when there are several). Bar/EC = the employees' collections (`CashEntry`, with `companyId`), Online = Stripe payments by `paidAt` (refunds shown as "davon erstattet"), Partner = confirmed bookings from portals/X-Park or with payment Partner, by arrival day, with commission, grouped by source (the portal name is not stored yet: Phase 8). Per employee: payments, Bar, EC, handed over, still holding. Handover = `CashEntry` kind HANDOVER (never more than the employee holds today; it is not income). Day closing (admin any day up to today, Büro today): expected = Wechselgeld (pre-filled from the brand's `openingFloatCents`, editable, stored) + the day's cash; counted typed; difference, cash and note stored; never edited — a correction is a new closing; logged `cash_close`. Fahrer see only their own cash today.

### Transfer list filters
- Every rate has a **service** (Shuttle / Valet) and a **lot type** (Parkhaus / Außenparkplatz). Valet cars are parked on the Außenparkplatz.
- Transfer list shows two filter rows with counts for the selected day: Alle / Shuttle / Valet and Alle / Parkhaus / Außenparkplatz (each tile: total, arrivals, pickups). Counts in one row respect the filter of the other row. Driver app has the same lot filter.

### Revenue chart (admin only)
- Stock-exchange style: daily revenue history, ranges 1W / 1M / 3M / 6M / 1J, line + area with 7-day average, or candlesticks (daily for ≤1M, weekly above, based on the 7-day average). Shows total for the range and % change vs. the previous period (green up / red down), last-value marker on the right axis, crosshair tooltip. Shown on the admin dashboard and in Auswertung. Data source: paid bookings / payments.

- **Built (PR 5.4, rules in `lib/reports/revenue.ts`, SQL in `lib/reports/server.ts`, chart `components/revenue-chart.tsx`):** revenue = money received by **payment date** (Fawaz 2026-11-30): Bar/EC/Online = `Payment` rows (PAID/REFUNDED) by `paidAt` (Berlin day), Online minus `refundedCents`; Partner = confirmed bookings with payment method Partner by arrival day, gross, commission separate. Partner-source bookings paid on site count as Bar/EC (no double counting). A booking only ticked "bezahlt" in the admin without a collection (no `Payment` row) is not counted. Chart on the admin dashboard and in **Auswertung** (`/admin/reports`, admin only): 1W/1M/3M/6M/1J, line + area + dashed 7-day average or candles (daily ≤1M, weekly above, on the 7-day average), total + change vs. previous period (green/red), last-value marker, crosshair tooltip, "Werte als Tabelle"; drawn in real container pixels (readable on phones). Auswertung: period (default current month) + brand filter, KPIs Umsatz brutto / Provision Partner / Netto nach Provision, bars by payment method, source and brand.

### Flights
- Customer enters outbound and return flight numbers. The system shows live status (landed / delayed +X min / on time) via a flight-data API (provider: see open questions). Delays move the pickup in the transfer list.

---

## 4. Tech stack (decided)

Same stack as the X-Park platform, so one person can maintain both.

- **Next.js (App Router) + TypeScript** — customer booking pages, admin, driver PWA and API routes in one app.
- **PostgreSQL + Prisma** (migrations in the repo).
- **Auth.js** (v5, credentials, JWT) with roles `admin`, `dispo`, `fahrer` (same names as in the data model).
- **Stripe** (Payment Intents, refunds, webhooks) through its REST API with `fetch` (no SDK), API version pinned in `lib/stripe/client.ts`; our own HMAC webhook-signature check (unit-tested). Stripe.js is loaded from js.stripe.com in the browser for the payment form.
- Email via SMTP (company mailbox), PDF generation server-side.
- Scheduled jobs (cron/queue) for reminders, SMS, flight-status polling, invoice exports.
- UI language: **German** (customer pages later also English). Code, comments, commits: **English**.
- Hosting: **Hetzner, EU** (GDPR/DSGVO). Separate **staging** and **production**.
- Design: modern (2026), calm, mobile-first, hamburger menu on all screen sizes, light/dark mode — as in `docs/prototype.html`. Admin colour themes (decided): **light = "Mist grey"** (bg `#eef0f3`, cards `#f8f9fa`, text `#1f2733`, primary `#2f4a7d`, success `#3d8b6a`) and **dark = "Graphite"** (bg `#17191d`, cards `#202328`, text `#e4e6ea`, primary `#8ea3d6`, success `#6fbf96`). No pure white, no saturated/neon colours, flat cards with fine borders. Brand colours per brand (ParkFlug: black/orange; DUS Valet: its own) — the prototype uses X-Park blue/green only for the demo.

### Proposed code structure
```
/app
  /book/[brand]               customer booking: price page, /checkout, /pay/[code], /booked/[code]  (NO parentheses in folder names, see §6)
  /book/[brand]/manage/[code] customer: view / cancel booking (Phase 3, PR 4)
  /manage/[code]              short link → /book/<slug>/manage/<code>
  /(admin)/admin/...          dashboard, transfers, bookings, customers, occupancy, reports, rates, settings
  /(driver)/driver/...        driver PWA
  /api/...                    route handlers (stripe webhook, cron endpoints, partner import)
/lib
  /pricing                    pure price calculation (unit-tested)
  /booking                    booking rules, statuses, capacity checks
  /invoices                   numbering, PDF, storno
  /payments                   payment rules, account loader, webhook→booking confirmation
  /stripe                     REST client, env key names, signature check
  /brand                      sender identity (e-mail / SMS) from brand settings
  /notifications              email / SMS templates
  /flights                    flight-status adapter
/prisma                       schema.prisma, migrations, seed
/docs                         spec.pdf, prototype.html, decisions
/tests
```
Business logic (pricing, cancellation, capacity, invoice numbering) lives in `/lib` as pure functions **with unit tests**. No business rules hidden in UI components.

### Core data model (start here)
`Location` (lot) · `Company` (legal entity) · `PaymentAccount` (Stripe account, non-secret settings) · `Brand` · `Rate` · `PriceTable` (days 1–30 + extra day, validity) · `Extra` · `Coupon` · `Customer` · `Booking` (code, status, transferStatus, arrival, departure, flights, adults, kids, seatBaby, seatKind, seatBoost, plate, vehicle, rateId, source, price, paid, paymentMethod, customerNote, internalNote, spaceId, drivers) · `BookingExtra` · `Payment` · `ParkingSpace` · `HandoverProtocol` (photos, signature, mileage) · `Invoice` · `CashEntry` · `Message` (email/SMS log) · `User` (email, role: admin / dispo / fahrer, active) · `Shift` (user, start, end) · `CashClosing` (date, expected, counted, difference, user) · `ActivityLog`.

---

## 5. Build plan (phases)

Each phase ends with something usable on **staging**, shown to Fawaz, before the next starts.

| # | Phase | Goal | Done when | Status |
|---|---|---|---|---|
| 0 | Spec & prototype | Agree on what we build | Spec PDF + clickable prototype approved | ✅ Done |
| 1 | Foundation | Repo, stack, DB, auth, deploy | Next.js app on staging, Prisma schema for core model, email login with 3 roles (admin / Büro / Fahrer) and server-side permissions, CI (lint, typecheck, tests) | ✅ Done — running on Render, 3 logins (admin / Büro / Fahrer) created |
| 2 | Bookings & admin core | Staff can create and manage bookings | Rates & price tables in admin, price calculation with tests, create/edit/cancel booking in admin, bookings list with search & filters, customers list, both notes | 🟡 Code complete (2026-11-24) — awaiting test on staging and review by Fawaz. Done: schema, seed, `lib/pricing`, `lib/booking`, price admin, booking create / edit / cancel with history and price re-check, bookings list and customers list |
| 3 | Online booking + payment | Customers book themselves | Public booking form per brand, Stripe payment + webhooks, cash option, customer cancel page with 24 h rule + automatic refund (confirmation e-mail with QR moved to Phase 6, decided 2026-11-29) | 🟡 Almost done (2026-11-29). Deployed on Render: PR 1 price page, PR 2a checkout + cash booking + company model + legal links, PR 2b online payment (payment accounts, Stripe, webhook, expiry cron), consent in the form (AGB, objection notice, SMS opt-in — wording provisional). **Online payment with a Stripe test card confirmed end-to-end on staging (2026-11-29).** Cash booking test: record the result here. PR 4 (manage page, customer cancel, automatic refund, rate limiting) code complete 2026-11-29 — test on staging with a Stripe test refund |
| 4 | Daily operations | Replace WhatsApp in daily work | Dashboard, transfer list (arrivals/pickups, overdue, notes), driver PWA with check-in/out, photos, signature, handover protocol (e-mail to the customer: Phase 6), Tageskasse (Bar/EC/Online/Partner, per employee, day closing), shifts & attendance, transfer filters Shuttle/Valet + Parkhaus/Außenparkplatz, tap-to-call | 🟡 Started 2026-11-29. Split into PRs: **4.1** transfer list + driver app + check-in/check-out with cash/EC and late fee (merged 2026-11-29, PR #3) · **4.2** car photos at check-in (needs the storage decision, §8) · **4.3** Tageskasse + day closing (merged 2026-11-29, PR #4) · **4.4** dashboard + shifts & attendance + staff page (merged 2026-11-29, PR #5; e-mail invitation → Phase 6). **All of Phase 4 except 4.2 is on `main`; awaiting the staging test and daily use.** |
| 5 | Invoices & reports | Clean books for the tax advisor | GoBD invoices + storno, automatic invoice emails, monthly ZIP/Excel export, revenue reports by source and payment method, stock-style revenue chart (admin) | 🟡 Started 2026-11-30. PRs: **5.1** companies admin + GoBD numbering per company + invoice/storno + automatic invoices (code complete 2026-11-30) · **5.2** invoice PDF + invoices page (code complete 2026-11-30) · **5.3** monthly ZIP/CSV export (code complete 2026-11-30) · **5.4** reports + revenue chart (code complete 2026-11-30). **All of Phase 5 merged into `main` (PR #6, 2026-11-30)**; awaiting the staging test; invoice e-mails → Phase 6 (SMTP) |
| 6 | Notifications & flights | Fewer calls, on-time pickups | Booking confirmation e-mail with QR + booking code (moved from Phase 3), updated-confirmation e-mail after admin edits, SMS/email before arrival, SMS after landing, flight-status integration, thank-you/review email (Trustpilot link) | ⬜ |
| 7 | Capacity, pricing & marketing | More revenue | Shuttle time-window capacity, parking-space allocation, lot blocking dates, seasonal price lists, dynamic pricing by occupancy, coupons, email/SMS campaigns with consent handling | ⬜ |
| 8 | Channels | All bookings in one place | Import from portals (Parkos etc.) and from X-Park via API, per-source commission reporting | ⬜ |
| 9 | Go-live | Production | Production server, backups, monitoring, DSGVO pages, 2 weeks parallel run with WhatsApp, then switch | ⬜ |

Priority rule: **Phase 1 → 4 is the MVP.** Do not start Phase 6+ features before Phase 4 is in daily use.

### Current state (end of 2026-11-30) — read this first in a new session
- **PR #6 (all of Phase 5) merged into `main` on 2026-11-30, CI green, 293 unit tests.** Fawaz + brother now deploy it once with `--accept-data-loss` in the Render **Build Command** (then remove it) and run the real tests on staging (list below, PR 5.1–5.4). Record the results here.
- **Next session starts with Phase 6 (notifications & flights)** — Fawaz, 2026-11-30. Before coding, ask Fawaz for the Phase 6 inputs (§8): SMTP account details are in the Render environment (names only in `.env.example`; which variable names); sender addresses per brand and whether SPF/DKIM is set for each brand domain; SMS provider (e.g. seven.io) and flight-data API (e.g. AeroDataBox) — accounts in the company's name; which messages first. Suggested PR split: 6.1 e-mail sending (SMTP, `Message` log, brand sender) + booking confirmation with QR + invoice e-mail ("Senden" button) · 6.2 updated confirmation after admin edits + handover protocol e-mail + staff invitation e-mail · 6.3 SMS (provider, opt-in/opt-out) before arrival / after landing · 6.4 flight status (adapter, polling cron, delays in the transfer list) · 6.5 thank-you / review e-mail.
- **Setup script of the cloud environment** (fails with `cd: park-operations: No such file or directory`, the script does not run in the repo root): fix in the environment settings → Setup script: `cd /home/user/Parkflug-obs/park-operations && npm install && npx prisma generate`.

### State during 2026-11-30
- **Phase 5 started (2026-11-30).** Fawaz's answers: company data is entered by the admin (no real data in chats); ParkFlug + DUS Valet = one company, the third brand = its own company; the **brand name appears at the top** of the invoice; VAT 19 % as a configurable placeholder until the tax advisor answers; invoice numbers get a company prefix (`PG-2026-000001`).
- **PR 5.1 code complete (2026-11-30)**, branch `ccr-28232961-kz32bk`: `/admin/companies` (Firmen), invoice numbering + invoices + storno, automatic invoices, invoice section on the booking page, VAT field in Tarife & Preise. 264 unit tests; invoice SQL tested against a local Postgres (10 parallel triggers → 1 invoice, numbers gap-free). **Deploy note:** this deploy's `db push` warns about three new unique constraints (`Company.invoicePrefix`, `Invoice.originalInvoiceId`, `Invoice[companyId,year,seq]`) — harmless (new/empty columns): add `--accept-data-loss` for THIS ONE deploy, then remove it. **Test on staging:** Firmen → create the company (prefix e.g. PG) and assign ParkFlug + DUS Valet; book with a Stripe test card → the booking page shows invoice `PG-2026-000001` "bezahlt"; cash booking → check-in with cash → invoice; overdue check-out with late fee → storno + new invoice; free cancellation → Stornorechnung; manual storno with reason → "Rechnung jetzt erstellen" works again.
- **PR 5.1 is PR #6.** Fawaz confirmed 2026-11-30: a free cancellation stornos the invoice automatically.
- **PR 5.2 code complete (2026-11-30)**, same branch / PR #6: invoice PDF + `/admin/invoices`. 274 unit tests. New dependency `pdf-lib` (no schema change). **Test on staging:** open Rechnungen, switch month/tabs, search a booking code, "Ansehen" opens the PDF, "PDF" downloads it; check the PDF of a storno and of a business customer (Firma + z. Hd. + USt-IdNr.).
- **PR 5.3 code complete (2026-11-30)**, same branch / PR #6: monthly ZIP export (PDFs per status + CSV). 282 unit tests. New dependency `fflate`. **Test on staging:** Rechnungen → choose a month → "Monatsexport für Steuerberater (ZIP)" → open `rechnungen.csv` in Excel (umlauts and amounts correct, totals = KPI "Umsatz brutto").
- **Render build command for the deploy of PR #6 (once):** `npm install && npx prisma generate && npx prisma db push --accept-data-loss && npx prisma db execute --file prisma/partial-index.sql --schema prisma/schema.prisma && npm run build` — in the **Build Command** (not the Start Command); afterwards remove `--accept-data-loss` again.
- **PR 5.4 code complete (2026-11-30)**, same branch / PR #6: Auswertung `/admin/reports` + revenue chart on the dashboard. 293 unit tests; SQL checked against Postgres with a year of test data (Berlin day boundary, brand filter). No schema change. **Test on staging:** Übersicht as Admin shows the chart (Büro does not), switch 1W–1J and Linie/Kerzen, hover; Auswertung: change the period and brand, compare Bar/EC of one day with the Tageskasse.
- **Plan (Fawaz 2026-11-30):** merge PR #6 (all of Phase 5) → deploy once with `--accept-data-loss` in the Build Command → real tests on the staging site.

### State at the end of 2026-11-29
- **Session summary 2026-11-29 (all merged into `main`, CI green):** PR #2 = Phase 3 PR 4 (manage page, customer cancel with code + e-mail, automatic Stripe refunds, rate limiting) · PR #3 = Phase 4 PR 4.1 (transfer list, driver app, check-in/out, cash/EC, late fee) · PR #4 = PR 4.3 (Tageskasse, handover, day closing) · PR #5 = PR 4.4 (dashboard, staff attendance, role change, "Benutzer wechseln"). 236 unit tests. Decisions of the day are in the Decision log (2026-11-29).
- **Next session starts with Phase 5 (invoices & reports)** — Fawaz, 2026-11-29. Before coding, ask Fawaz for the Phase 5 inputs (§8): company data per legal entity (name, address, tax number, VAT ID, bank) and which brand belongs to which company; invoice sender data per brand; the VAT question (19 % only, or transfer part 7 %?) — until the tax advisor answers, build with 19 % and keep VAT configurable. Plan Phase 5 as PRs like Phase 4 (e.g. 5.1 GoBD numbering per company + invoice model + storno, 5.2 PDF + invoice section on the booking page + invoices page, 5.3 monthly ZIP/CSV export, 5.4 reports + revenue chart). Invoice e-mails need SMTP → with Phase 6 unless Fawaz decides otherwise.
- **Still open from earlier:** the cloud environment's setup script fails at line 5 (`syntax error near unexpected token '('`, probably an unquoted path with parentheses) — the brother fixes it in the environment settings (Setup script); suggested script: `cd park-operations && npm install && npx prisma generate`. Cash booking test on staging: result not yet recorded.
- **Live on Render:** Phases 1–2, and Phase 3 PR 1 / 2a / 2b. **Stripe online payment tested end-to-end on staging (2026-11-29): the booking became `confirmed` + paid through the webhook.** The public pages work (`/book/<slug>`; the slug is shown in admin → Tarife & Preise).
- **Diagnostics built in:** the public price page, the checkout action and the confirmation page catch unexpected errors, show a friendly German message and log the real cause with the tags `[public-quote]`, `[public-booking]`, `[booked-page]` (Render → Logs). `app/book/error.tsx` shows an error code (digest). Environment variable `PUBLIC_DEBUG=1` additionally prints the error text on the page — **staging only, remove it before the pages are public.**
- **Before the pages go public:** deactivate the seed rates and extra whose names start with `[PLACEHOLDER]` (Tarife & Preise), remove `PUBLIC_DEBUG`.
- **To do before Phase 3 can be called tested** (Fawaz + brother, on staging, test mode only):
  1. Admin → Zahlungskonten: create "Park Gruppe" (slug `park-gruppe`, env key `DEFAULT`) and assign it to the brands in Tarife & Preise → "Zahlung & Absender"; fill statement text and sender fields.
  2. Render environment: `STRIPE_WEBHOOK_SECRET` (from the Stripe webhook endpoint `<domain>/api/stripe/webhook/park-gruppe`, events `payment_intent.succeeded` + `payment_intent.canceled`) and `CRON_SECRET` (long random text). Check ✅ on the Zahlungskonten page.
  3. Test booking with cash, and with a Stripe test card (`4242 4242 4242 4242`): the booking must show `confirmed` + paid only after the webhook. Test the double click on the submit button. Use e-mails `@example.test` and last names starting with `TEST`.
  4. A scheduler must call `/api/cron/expire-unpaid` every ~5 minutes (Render Cron Job, or an external service that can send the `Authorization` header).
- **PR 4 is code-complete (2026-11-29):** manage page + customer cancel + automatic Stripe refund + rate limiting. **Test on staging:** (a) book with a Stripe test card, open "Buchung verwalten / stornieren" on the confirmation page, cancel with the booking's e-mail → the Stripe dashboard shows the refund, the booking is `Storniert` + unpaid, history shows `customer_cancel` + `refund`; (b) cash booking → cancel → no refund; (c) wrong e-mail → refused; (d) staff cancel of a paid online booking in the admin → automatic refund. The deploy adds the table `RateLimit` (`db push`, no data-loss warning expected).
- **Phase 4 PR 4.1 is code-complete (2026-11-29):** `/admin/transfers` (all roles) and `/driver` + `/driver/<code>` (check-in / steps / check-out). **Test on staging** with test bookings for today: check-in with space, km, signature, optional cash/EC; "Weiter" steps; check-out with "Betrag erhalten"; an overdue car shows the late fee. No schema change.
- **Phase 4 PR 4.3 is code-complete (2026-11-29):** `/admin/cash`. **Test on staging:** collect cash at a check-in, open Tageskasse as Fahrer (own cash, "Bargeld an das Büro übergeben"), as Büro (today, Kassenabschluss) and as Admin (any day, history). The deploy adds nullable columns `CashEntry.companyId`, `CashClosing.companyId`, `CashClosing.cashCents`, `CashClosing.note` (`db push`, no data-loss warning expected).
- **Phase 4 PR 4.4 is code-complete (2026-11-29):** `/admin` Übersicht and `/admin/staff` Mitarbeiter & Rechte; "Benutzer wechseln" in the menu. **Test on staging:** log in as Admin and Büro (Büro sees no revenue), use "Benutzer wechseln" (the shift keeps running), check the attendance grid and change a role. Set each lot's capacity (Location.capacity, today only in the database/seed) for the occupancy figure. No schema change.
- **Next steps in order:** staging test of PR 4, 4.1, 4.3 and 4.4 → Phase 4 in daily use → Phase 5 (invoices, reports, revenue chart). PR 4.2 (photos on Hetzner Object Storage) when the Hetzner bucket exists. The consent part (old "PR 5") is already in the booking form; only the lawyer check of the wording is open. **E-mails and SMS are postponed to Phase 6 (decided 2026-11-29):** until then the customer gets no confirmation e-mail, so the confirmation page `/book/<slug>/booked/<code>` must show the booking code clearly and tell the customer to save it; staff send confirmations by hand (WhatsApp) if needed. **The public pages must not be linked from any website before PR 4 and the lawyer check of the consent wording.**
- Known limits: no capacity check yet (Phase 7); no invoices yet (Phase 5); a refund that Stripe rejects later (after accepting it as pending) is not tracked yet (no `charge.refund.updated` webhook) — check the Stripe dashboard; `db push` is used instead of migrations (staging only, see §6).

---

## 6. How we work together

- **GitHub:** private repository under the company's **GitHub Organization**. Fawaz and his brother each use their **own** GitHub account (no shared logins). Fawaz = Owner of the Organization.
- **Branches:** `main` is protected and always deployable. Work happens on branches (`feat/...`, `fix/...`). Every change goes in via a **pull request** with a clear description:
  - What changed and why (1–3 sentences, plain language Fawaz can understand)
  - How it was tested
  - Screenshots for UI changes
  - Design check (rule 7): which prototype screen it matches
  - Whether CLAUDE.md was updated
- **Commits:** small, English, descriptive (`feat: add 24h cancellation rule`).
- **Staging first:** every change is tested on staging before production. Nobody edits production directly.
- **Tests:** pricing, cancellation, capacity and invoice numbering always have unit tests; CI must pass before merge.
- **Claude** writes code, proposes PRs and explains changes; the brother reviews, tests and deploys. Claude never deploys to production on its own.
- **Render build command (staging):** `npm install && npx prisma generate && npx prisma db push && npx prisma db execute --file prisma/partial-index.sql --schema prisma/schema.prisma && npm run build`. `prisma migrate deploy` does NOT work here (no migration files). If `db push` stops with a data-loss warning, read it first; for a harmless one (e.g. a new unique constraint on a new nullable column) add `--accept-data-loss` for ONE deploy and remove it again. Real migrations are introduced before production (Phase 9).
- **Uploads from a tablet:** the GitHub upload once dropped the parentheses of a route-group folder (`(public)` became `public` and the pages returned 404). Rules: no NEW folders with parentheses; after every upload check the folder names and paths in GitHub (`park-operations/app/...`). Existing groups `(admin)` and `(staff)` stay as they are.
- **Stray files:** an empty file named `rules` (no extension) once sat next to `lib/booking/rules.ts`; the production bundle imported the empty file and the price page failed with `checkLeadTime is not a function` while the type check and the build passed. After every upload, look for files without extension or with a 1-byte size next to real modules, and delete them. Also check that folder names are spelled right (`api/corn` instead of `api/cron` once broke the expiry cron). The CI workflow lives in the repo root `.github/workflows/`, not inside `park-operations/`. When a runtime error says "X is not a function" for code that exists, suspect a shadowing file first.

---

## 7. Rules (non-negotiable)

1. **No passwords, API keys or tokens in the code, in commits, in PR texts, in chats or in emails.** Secrets live only in `.env` (never committed) and in the server's environment. Commit a `.env.example` with variable **names only**.
2. Use a password manager (e.g. Bitwarden) to share access. Every person has their own account on every service (GitHub, Hetzner, Stripe, …), with 2FA on.
3. Customer data is personal data (DSGVO): never paste real customer data into chats or test fixtures; use fake seed data. Test bookings on staging use customer e-mails `@example.test` and last names starting with `TEST`; they are purged before go-live (Phase 9).
4. **Every new decision goes into this file** (section 3/4/5 and the Decision log) in the same PR.
5. When something is unclear, **ask Fawaz** instead of guessing — especially prices, legal and money topics.
6. Do not copy ParkStar's code, texts or design. We copy features and workflows only.
7. **Every page follows the approved design** (`docs/prototype.html`, clickable demo "X-Park Buchungssystem Demo"; and the static screens in `docs/ui-html/`). A page is not finished until it has been compared with the matching prototype screen (layout, header, controls, chips, spacing, light + dark mode, phone width). How:
   - **Admin/staff pages** live in `app/(admin)/admin/` (the layout there gives them the header and menu) and use the shared UI kit `app/(admin)/admin/admin-ui.css` (`ui-*` classes: `ui-ph` page header, `card pad`, `ui-tbl` tables, `ui-seg` tabs, `ui-chip`, `ui-steps`/`ui-step-h` numbered forms, `ui-kv`, `ui-details` …) and the form pieces in `app/(admin)/admin/rates/ui.tsx` (`Field`, `Check`, `TriSelect`, `Message`). Pages under `app/(staff)/` get the same header from their layout.
   - **Public pages** use `app/book/public.css` (`pub-*` classes) and the public header.
   - No ad-hoc inline styles for layout or colours and no new one-off CSS per page; if the kit lacks something, add it to the kit once. Page-specific logic stays in the page, looks stay in the kit.
   - Every PR that adds or changes a page says in its description which prototype screen it matches and shows a screenshot (phone + desktop, light + dark).

---

## 8. Open questions (not blocking now)
These do **not** block Phases 1–4. Build everything configurable and use clearly marked placeholder/seed values. Ask Fawaz when the phase in brackets is reached:
- DUS Valet (and future brands): prices, included persons, surcharges, cancellation rule — entered in the admin when the brand is set up. [Phase 9]
- VAT split for the transfer part (19 % vs 7 %) — tax advisor. Keep VAT rates configurable. [Phase 5]
- Late-pickup fee: built as a fee added at check-out and collected on site (PR 4.1). Charging it online automatically is not built.
- **Car photos at check-in (PR 4.2):** decided 2026-11-29: Hetzner Object Storage (S3-compatible). Built later (Render is only staging); needs a Hetzner storage bucket in the company's name, keys only in the environment. [PR 4.2, after 4.3/4.4]
- SMS provider (e.g. seven.io) and flight-data API provider (e.g. AeroDataBox) — choose and create accounts in the company's name. [Phase 6]
- Domain for the admin/driver app (e.g. `app.<company-domain>`) and Hetzner project for staging/production. [Phase 1 staging can use a temporary domain]
- Which partner portals first (Parkos, Holiday Extras, …) and whether they provide an API. [Phase 8]
- Invoice sender data per brand (company name, address, tax number). [Phase 5]
- Persons/seats: do children count as persons for the surcharge, and are child seats free? Built as settings (`kidsCountAsPerson`, `seatPrice`); Phase 2 runs with the defaults yes / 0 € (decided 2026-11-22), change in the admin if the business decides otherwise.
- Brand design for each brand's booking page (logo, colours). Decided for now: neutral theme (2026-11-24); brand colours/logo come later.
- Stripe: account in the company's name (Fawaz's own login, 2FA on) — created, test mode. Keys live only in the server environment; variable names (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `CRON_SECRET`, and the suffixed names for extra accounts) go into `.env.example` (names only). Switch to live keys only at go-live. [Phase 9]
- Company e-mail account (SMTP) for confirmation e-mails: ready (2026-11-24). Its credentials go into the environment (names only in `.env.example`). [Phase 6]
- Sender domains: the SMTP provider must be allowed to send from each brand's domain (SPF/DKIM), otherwise mails land in spam. [Phase 6]
- Company data for each legal entity (name, address, tax number, VAT ID, bank) and which brand belongs to which company. [Phase 5]
- **The third brand is a separate legal entity:** may it take its online payments on the "Park Gruppe" Stripe account? Collecting money for another legal entity may raise the BaFin question. Ask the tax advisor/lawyer BEFORE that brand takes online payments; until then give it its own payment account or cash only. [before that brand goes live online]
- Which scheduler calls the expire-unpaid endpoint every ~5 minutes (Render Cron Job, or a free external service such as cron-job.org)? [Phase 3 testing]
- Customer cancellation after the free window: today refused online ("please contact us"). Should the customer be able to cancel late online (full price stays due, no refund)? [Phase 4]

---

## 9. Decision log
| Date | Decision |
|---|---|
| 2026-11-17 | Build our own operations system modelled on ParkStar's features; spec written from the ParkStar demo. |
| 2026-11-17 | Clickable prototype first, shown to partners before coding. |
| 2026-11-18 | Prototype redesigned: modern UI, hamburger menu, customer note + internal note, tap-to-call, flight status. |
| 2026-11-18 | Tech stack: Next.js + TypeScript, PostgreSQL + Prisma, Stripe — same as X-Park (not Laravel). |
| 2026-11-20 | Scope: our own lots only (ParkFlug + DUS Valet). No providers/commission/payouts; X-Park stays separate and connects later as a booking channel. |
| 2026-11-20 | Payment in v1: cash on site + online via Stripe. |
| 2026-11-21 | Invoices visible on each booking (PDF, email, storno + re-issue), billing address for companies, invoices page. |
| 2026-11-21 | Marketing campaigns by email/SMS with legal consent handling (email: existing-customer exception + unsubscribe; SMS: explicit opt-in). |
| 2026-11-20 | Seasonal price lists per rate (base + seasons with date ranges, by arrival date, priority order). |
| 2026-11-20 | "Erneut buchen": rebook a returning customer from an old booking with new dates (data copied, optional discount). |
| 2026-11-20 | Admin can edit all booking fields; price recalculated with difference shown; change history; "send updated confirmation" after save. |
| 2026-11-20 | Admin themes: light "Mist grey" + dark "Graphite"; calm, modern, no pure white. |
| 2026-11-20 | Multi-brand from day one (ParkFlug, DUS Valet, 1–2 more later). All prices/rules are admin configuration, not code. Open business questions do not block Phases 1–4. |
| 2026-11-20 | Code in a private repo under a company GitHub Organization; each person uses their own account; every change via PR; secrets only in `.env`; every decision recorded in CLAUDE.md. |
| 2026-11-21 | Staff accounts with own email login; roles Admin / Büro / Fahrer; only the admin sees totals, revenue chart, invoices, prices, marketing and staff. Shift starts at login; admin sees attendance. |
| 2026-11-21 | Tageskasse per day: Bar, EC, Online, Partner; cash per employee; day closing with counted amount and difference. |
| 2026-11-21 | Transfer list + driver app filters: Shuttle / Valet and Parkhaus / Außenparkplatz with today's counts. Valet = Außenparkplatz. |
| 2026-11-21 | Revenue chart in stock-exchange style (line/candles, 1W–1J, change vs. previous period), admin only. |
| 2026-11-21 | Partner/portal integration stays in Phase 8 (after the MVP). Reference: X-Park admin has a read-only "Partner-API" (per-provider API keys `xpk_…`, `GET /api/partner/bookings?changed_since=&limit=`, polled every 5 min by ParkingPro, request log with IP/status) and an outgoing webhook page ("Integrationen"). Our system will need both directions: receive bookings (API key per channel or pull from X-Park's feed) and later publish prices/availability. From Phase 1 every booking stores source, external booking number and commission. |
| 2026-11-22 | Persons split into adults + children + child seats (Babyschale / Kindersitz / Sitzerhöhung); settings per brand/rate; shown on transfer list, driver app, invoice. UI v2 is the reference. |
| 2026-11-22 | Role names are `admin`, `dispo`, `fahrer` everywhere (stack section said owner/dispatcher/driver — corrected). |
| 2026-11-22 | Phase 1 permissions: one rule table in `lib/permissions.ts` (deny by default, unknown `/admin/*` = admin only), enforced in middleware **and** in every page/API via `requirePath/requireRole/requireApiRole`; user re-read from DB each request so deactivation is immediate. Cash page open to all roles with scope any-day / today / own-today. |
| 2026-11-22 | Fonts self-hosted via `next/font` (no Google Fonts request from visitors, DSGVO). Money stored as integer cents. |
| 2026-11-22 | Staff invitation by e-mail (set own password) is built with the staff page in Phase 4; Phase 1 uses seeded users. (Changed 2026-11-29: moved to Phase 6.) |
| 2026-11-22 | Until the staff page exists (Phase 4), logins are created with `npm run user:create` (prisma/create-user.ts): random password printed once or `--password`, `--reset`, `--deactivate`. Seed users (`*@example.test`) must be deactivated/removed before real data goes in. |
| 2026-11-22 | Because staff work from tablets (no shell on Render free), a minimal admin page `/admin/staff` (admin only, server-checked) creates logins, resets passwords (shown once) and locks/unlocks users; deactivating ends the open shift. E-mail invitation + attendance view stay in Phase 4. `npm run user:create` remains as CLI fallback. |
| 2026-11-22 | Phase 2 starts with the default settings `kidsCountAsPerson = yes`, `seatPrice = 0 €` (Fawaz: start with defaults; still configurable per brand/rate). |
| 2026-11-23 | Schema is applied on Render by `prisma db push` in the build command (no migration files; the unused Phase 2 migration folder was deleted). The rule "one base price table per rate" is a partial unique index that Prisma cannot express, so it lives in `prisma/partial-index.sql` and runs after every `db push`. |
| 2026-11-23 | Phase 2 schema additions: per-rate overrides (`kidsCountAsPerson`, `seatsEnabled`, `oversizeSurchargePct`), `Brand.returningDiscountPct`, `Booking.discountCents` / `priceBreakdown` / `cancelledAt` / `cancelFree`, indexes on `Customer.phone` and `ActivityLog.bookingId`. Seed prices are placeholders (names start with `[PLACEHOLDER]`). |
| 2026-11-23 | Pricing (`lib/pricing`, pure, unit-tested): days = calendar days in Europe/Berlin, arrival and departure day included; day prices 1–30 + price per extra day; oversize % on parking only; +10 € per person above 3 (children count by default); seats free by default; one discount only (coupon or returning customer, the larger), applied to the full subtotal; price differences on edit are shown as extra payment / refund. |
| 2026-11-23 | Booking rules (`lib/booking`, pure, unit-tested): code = 5 letters + 4 digits without I/O/0; min lead time and free-cancel window come from the brand (defaults 2 h / 24 h; exactly 24 h before arrival is still free); late cancellation = no refund and the full price stays due; history stored as `{field: {from, to}}` in `ActivityLog.changes`. |
| 2026-11-23 | The public "manage booking" page (Phase 3) must be rate-limited, because it is reached with the booking code alone. |
| 2026-11-23 | Price admin (`/admin/rates`, admin only): brand rules, rates, base price table (1–30 days + extra day, all 30 prices required and > 0), extras. New rates start inactive and cannot be activated before a price table is saved. Extras are deactivated, never deleted. Prices are typed in euro (German comma accepted) and stored as cents. Every change is written to `ActivityLog` (old → new). |
| 2026-11-23 | Booking create (`/admin/bookings/new`, admin + dispo): date/time fields are Berlin wall-clock time, converted on the server; the price is always calculated on the server (an optional manual price is stored next to the calculated one in `priceBreakdown`); same e-mail (case-insensitive) = same customer; staff are not limited by the online minimum lead time. Staff can choose source phone/partner portal/X-Park and payment cash/EC/partner (online only comes from Stripe). "Paid" is a flag for now; cash register entries come in Phase 4. Brand access follows `User.allBrands` / `User.brands`. |
| 2026-11-23 | Test data convention: customer e-mails `@example.test`, last names starting with `TEST`; purged before go-live (Phase 9). |
| 2026-11-23 | Working mode for now: files are uploaded straight to `main` through the GitHub web interface from a tablet and deployed to Render by auto-deploy (temporary exception to §6 branches + PR, until the brother reviews). Return to branch + PR when he joins. To be confirmed by Fawaz. |
| 2026-11-24 | Booking edit (`/admin/bookings/[id]`): every field is editable and every change is logged (old → new). The price is NOT changed automatically: a "Preisprüfung" card re-prices with today's price list (extras keep their booked price, a used coupon is judged at the booking's creation date) and shows the difference (extra payment / refund); staff apply it with one click. Only a typed manual price applies immediately. Changing customer data on a booking changes the customer record. Payment "Online" and source "Website" can never be set by hand. |
| 2026-11-24 | Staff cancellation: free until `freeCancelHours` before arrival (brand setting), otherwise the full price stays due and nothing is refunded; staff can waive the rule ("Kulanz"); not possible after the car has arrived; a refunded booking becomes unpaid (revenue reports use the paid flag); Stripe refunds stay manual until Phase 3. |
| 2026-11-24 | Bookings list (`/admin/bookings`): default view "anstehend" (departure from today, Berlin time, soonest first); searching, a customer filter or a date range searches all bookings. Every search word must match code, plate, external number or customer name/e-mail/phone/company. Filters: brand, status, paid, arrival/departure date range; 25 per page. Users limited to some brands only see those brands. Customers list: search + "Stammkunde" flag from 2 non-cancelled bookings. Known limitation: plate and phone search is plain text (must match the stored format); normalised search comes with the driver check-in (Phase 4). |
| 2026-11-24 | Phase 2 is code-complete; it counts as done after Fawaz has tested it on staging. Phase 3 starts only after that and after the Stripe test account exists. |
| 2026-11-24 | Phase 3, PR 1: public page `/book/[brand]` (German, neutral theme scoped to `.pub`, light/dark by system setting) is step 1 of 2: a GET form for trip data that shows the price. The price always comes from the server via `computeBookingPrice` → `lib/pricing`; the rate must belong to the brand, be active and have a base price table; `brand.minLeadHours` is checked. No personal data in the URL. |
| 2026-11-24 | Company (legal entity) model: brands belong to a company; invoice numbering and Tageskasse per company. "inkl. MwSt." without rate. Unpaid online bookings auto-cancel after 30 min. Legal links per brand point to the WordPress sites. Selling the system to other operators: keep in mind, do not build now. |
| 2026-11-24 | PR 2a: `Company` table; `Brand.companyId` optional until the company data is entered (Phase 5); `Invoice`/`CashClosing` get `companyId` in Phases 4/5. New brand fields `impressumUrl`, `privacyUrl`, `unpaidHoldMinutes`; `Booking.checkoutKey` (unique) for double-click protection. Public checkout reuses the admin parser behind an allow-list; phone required; a visitor never overwrites an existing customer. |
| 2026-11-24 | Payment accounts in the database (`PaymentAccount`: name, slug, env key name, active); brands point to one; secrets only in environment variables. **Replaces "one Stripe account, no Connect".** Webhook per account (not per brand). Statement descriptor and e-mail/SMS sender per brand. Stripe Connect (direct charges, application fee) for selling the system: later, not built; money of other companies must not pass through our account (BaFin). |
| 2026-11-24 | PR 2b online payment: Stripe REST via fetch (no SDK), API version pinned `2024-06-20`; own HMAC signature check with tests; booking confirmed only by the webhook (amount/currency must match, else flagged); expiry cron cancels the intent first; a booking that expired while its payment arrived is re-confirmed (`payment_reconfirmed`); a rejected statement descriptor is retried without it; online payment needs ≥ 0,50 €. |
| 2026-11-24 | Render build command uses `prisma db push` + `partial-index.sql` (not `migrate deploy`); `--accept-data-loss` only once for a harmless warning, then removed. |
| 2026-11-25 | Public pages moved from `app/(public)/` to `app/book/` (no parentheses) because the tablet upload stripped the parentheses and the booking pages returned 404. Rule: no new folders with parentheses; check paths in GitHub after each upload. Footer imports use the alias `@/app/book/_components/legal-footer`. |
| 2026-11-26 | Public pages catch unexpected errors, log the cause with a tag and show a friendly message; the price result is shown above the form so it is visible after the page reloads; `app/book/error.tsx` shows a digest code; `PUBLIC_DEBUG=1` (staging only) prints the error text on the page. |
| 2026-11-26 | Incident: a stray empty file `lib/booking/rules` shadowed `rules.ts` in the production bundle (price page crashed). Deleted. Rule added in §6: check for stray files after every upload. |
| 2026-11-26 | Public booking page redesigned to the prototype: one page, six steps, live summary via a server action; the old two-step checkout route redirects to it. Consent (AGB, SMS opt-in, objection notice) built in with provisional wording; terms version stored on the booking; SMS opt-in stored only for the owner of the typed phone number. |
| 2026-11-26 | Header missing on admin pages: the Phase 2 pages sit in `app/(admin)/admin/` which had no layout. Added `app/(admin)/admin/layout.tsx` (same shell as `(staff)`). Public pages get their own topbar through `app/book/[brand]/layout.tsx`; staff see the ☰ menu there. |
| 2026-11-26 | Payment method is chosen first on the booking form (Karte / PayPal / Bar); the Stripe intent is restricted to the chosen method; `PaymentAccount.paypalEnabled` switches PayPal on per account. Replaces the single "Online" choice with automatic payment methods. |
| 2026-11-27 | **Design rule (§7 rule 7):** every page must follow the approved prototype design; shared UI kit `app/(admin)/admin/admin-ui.css` (`ui-*`) for admin pages, `app/book/public.css` (`pub-*`) for public pages; no one-off page styles; PRs state which prototype screen they match. Bookings list, new booking, booking page, customers, Tarife & Preise, rate page and Zahlungskonten rebuilt on the kit. |
| 2026-11-29 | Fixes before the Phase 3 test: the cron folder was uploaded as `app/api/corn/` (so `/api/cron/expire-unpaid` did not exist and unpaid bookings never expired) → renamed to `app/api/cron/`. Five test files (`payments`, `payment-methods`, `public-booking`, `booking-quote`, `consent-status`) used `node:test` and were never run by Vitest → switched to Vitest (182 tests pass). The CI workflow sat in `park-operations/.github/` where GitHub does not read it → moved to the repo root `.github/workflows/ci.yml` with `working-directory: park-operations`. After every upload also check that folder names are spelled right. |
| 2026-11-29 | Root `CLAUDE.md` imports `park-operations/CLAUDE.md`, so every Claude session loads the project file automatically (no separate handoff file needed). The old `CLAUDE_md_additions*.md` drafts were removed; their content is already in this file. Rule: decisions go straight into this file, not into separate draft files. |
| 2026-11-29 | Stripe online payment (test card) confirmed end-to-end on staging: booking `confirmed` + paid only after the webhook. Fawaz: postpone e-mail and SMS. The confirmation e-mail with QR (old Phase 3 PR 3) moves to Phase 6 together with all other notifications; Phase 3 finishes with PR 4 (manage page, cancel, automatic refund, rate limiting), then Phase 4 starts. Until Phase 6 the confirmation page is the customer's only record of the booking code. |
| 2026-11-29 | PR 4: manage page `/book/<slug>/manage/<code>` (+ short link `/manage/<code>`, "Buchung verwalten" lookup, link on the confirmation page). Viewing needs the code only and shows no personal data; **cancelling needs the booking's e-mail as a second factor** (the code appears in QR codes and forwarded mails). Customers cancel online only inside the free window; partner, paid-on-site and payment-pending bookings are refused with a hint. Free cancellations refund online payments automatically through the payment's own Stripe account (also for staff cancellations; replaces the manual refund); a failed refund keeps the booking "paid" and logs `refund_failed`. Rate limiting in table `RateLimit` (hashed client address, fixed windows, fails open) for manage/booked/pay pages, cancel attempts, coupon checks and booking submits; old rows deleted by the expire-unpaid cron. Public button text colour fixed in `public.css` (`.pub a`/`.pub button` overrode `.pub-btn`). |
| 2026-11-29 | Fawaz confirmed: cancelling on the manage page needs booking code + e-mail. Phase 4 starts, split into PRs 4.1–4.4. PR 4.1: transfer list + driver app + check-in/check-out (rules in `lib/transfers`). Signature stored as PNG in the database (small); photos wait for the storage decision. Late-pickup fee is added at check-out (brand fee per lot type, can be unticked) and collected on site. Every on-site payment is a `Payment` + `CashEntry` of the employee (feeds the Tageskasse in PR 4.3). Kit additions for these screens in `styles/overrides.css` (links styled as `.seg`/`.ctile`, radio choices as `.seg`). |
| 2026-11-29 | Car photos will be stored in Hetzner Object Storage (Fawaz). PR 4.2 is postponed until after 4.3/4.4; Render stays a test environment. |
| 2026-11-29 | PR 4.1 merged (PR #3). PR 4.3 Tageskasse: one register per company (brands without a company share one), Bar/EC from the employees' collections, Online by payment date, Partner by arrival date with commission; cash handover to the office per employee; day closing with editable Wechselgeld (pre-filled from the brand), stored expected/counted/difference, never edited. Scope per role as in §3. Schema: `CashEntry.companyId`, `CashClosing.companyId/cashCents/note`. |
| 2026-11-29 | PR 4.3 merged (PR #4). PR 4.4: dashboard, staff page with attendance (7-day grid, hours, on duty / worked / absent), role change, "Benutzer wechseln" keeps the shift. Fawaz: staff invitation by e-mail moves to Phase 6 with all e-mails; until then the admin hands over a one-time password. Revenue chart stays in Phase 5. |
| 2026-11-29 | End of day: PR 4.4 merged (PR #5); all of Phase 4 except car photos (4.2) is on `main`. Next session starts with **Phase 5 (invoices & reports)**; ask Fawaz for company/invoice data and the VAT question first. |
| 2026-11-30 | Phase 5 inputs (Fawaz): company data is typed in the admin (new page Firmen), not sent in chats; ParkFlug + DUS Valet share one company, the third brand is its own company; brand name on top of the invoice; VAT 19 % configurable (placeholder until the tax advisor answers); invoice number with a company prefix `PG-2026-000001`, gap-free per company and year. |
| 2026-11-30 | PR 5.1: invoices are issued automatically (online paid, cash/EC at check-in, at the latest at check-out); a changed amount at check-out (late fee) = storno + new invoice; **a free cancellation automatically stornos an existing invoice**; a late cancellation keeps it. Invoices are snapshots (seller/buyer/service/lines), never edited or deleted; one storno per invoice (unique in the DB); the prefix is locked once a company has invoices. A missing company never blocks payment/check-in/out (logged `invoice_failed`). Invoices are admin only (booking-page section hidden for Büro). Brand VAT rate editable in Tarife & Preise. `Brand.invoiceSender` (JSON) stays unused — the company is the seller. |
| 2026-11-30 | Fawaz confirmed the automatic storno on free cancellation and asked to continue with 5.2 on the same PR. PR 5.2: invoice PDFs are rendered on demand from the snapshots with `pdf-lib` (pure JS, no system fonts; WinAnsi characters only, others replaced) instead of storing files; Rechnungen page per month with KPIs. "Senden" (e-mail) waits for Phase 6. |
| 2026-11-30 | Fawaz: the monthly export summary is CSV for now; Excel/DATEV only if the tax advisor needs it. PR 5.3: ZIP with PDFs per company/status + CSV + read-me, built on request (not stored), logged. |
| 2026-11-30 | PR #6 (Phase 5.1–5.4) merged into `main` on Fawaz's request after CI passed. Next: one deploy with `--accept-data-loss`, real tests on staging; the next session starts with Phase 6. |
| 2026-11-30 | Fawaz: revenue in reports and the chart counts by payment date (like the Tageskasse). PR 5.4: partner revenue = bookings with payment method Partner by arrival day (partner-source bookings paid on site count as Bar/EC); chart drawn without a chart library (SVG, `.trade-*` styles of the approved UI). After 5.4: merge Phase 5, deploy once with `--accept-data-loss`, then real tests on staging. |
