# SilaiBook Blueprint (source of truth)

Mobile-first SaaS for tailors and boutiques in Surat, India. "SilaiBook" is a working name.
UI languages: English, Hindi, Gujarati.

## Roles
- owner: everything, including money, staff and settings.
- staff: orders and status updates. No payments, amounts or customer phone numbers.
- customer: no login. Uses a long random token link.

## Modules and rules
- Orders: garment type, cloth and design photos, measurements, voice note, due date, total, advance. Measurements are stored per customer and reusable.
- Design confirmation: customer taps "Confirm" or "Request change" (with note). Save a snapshot and timestamp. After any design change, confirm again.
- Status: created > confirmed > cutting > stitching > trial > ready > delivered. Trial can go back to stitching for alterations. Cutting needs a confirmed design. Keep history.
- Messages: wa.me prefilled links for design link, trial, ready and reminders. No WhatsApp API in v1.
- Payments: UPI deep link and QR to the boutique's own UPI ID. Owner marks "received" manually. No automatic confirmation.
- Workload: calendar of work per day; warn when over the boutique's daily capacity.
- Appointments: measurement, trial, pickup, consultation. Public page shows free slots; customer gives name, phone, optional photo. Booking is "pending" until the owner accepts, rejects or reschedules. Customer can reschedule or cancel from their own link. Settings: working hours, holidays, slot length, capacity per slot, advance booking days. Rate limit and CAPTCHA. No overbooking.
- Reports (owner only): pending payments, late orders, monthly income.

## Routes
| Route | Content |
| --- | --- |
| / | Landing: benefits, demo, pricing, FAQ |
| /login, /onboarding | Google login (phone OTP later), shop details |
| /app | Today's deliveries, trials, bookings, pending money (owner only) |
| /app/orders | Search, filter, status board |
| /app/orders/new | 4-step form with photo and voice |
| /app/orders/[id] | Timeline, payments, share link |
| /app/customers, /app/customers/[id] | Measurements and history |
| /app/calendar | Workload and appointments |
| /app/appointments | Accept, reject, reschedule |
| /app/reports | Income, dues, late orders |
| /app/settings | Profile, UPI ID, timings, staff, plan |
| /o/[token] | Customer: design, confirm, status, pay |
| /b/[slug] | Public booking |
| /a/[token] | Manage booking |
| /privacy, /terms, 404 | Legal and error |

## Tables
- boutiques: id, name, slug, upi_id, timings, holidays, slot_minutes, slot_capacity, booking_days, daily_capacity, plan
- members: user_id, boutique_id, role
- customers: id, boutique_id, name, phone
- measurements: id, boutique_id, customer_id, garment_type, values (jsonb), created_at
- orders: id, boutique_id, customer_id, garment_type, status, due_date, token
- order_amounts: order_id, boutique_id, total (owner only)
- order_media: id, boutique_id, order_id, type, file_path
- confirmations: id, boutique_id, order_id, snapshot, response, note, created_at
- status_history: id, boutique_id, order_id, status, changed_by, created_at
- payments: id, boutique_id, order_id, amount, method, received_at (owner only)
- appointments: id, boutique_id, service, name, phone, photo_path, starts_at, status, token

## Actions
createOrder, updateStatus, respondToDesign, recordPayment, getSlots, bookSlot, rescheduleBooking.
Public actions validate the token and are rate limited. bookSlot and rescheduleBooking run in a database transaction.

## Security and privacy
- RLS on every table by boutique_id. RLS is row level, so hide phone numbers from staff with a restricted view or a separate owner-only table.
- Private storage with signed URLs. Service key only on the server.
- Consent on forms, data deletion option, privacy policy and terms.

## Design
- Colors: wine #7A1F45, cream #FFF8F1, gold #C9952B, text #24181D. Radius 12px.
- Fonts: Fraunces headings, Noto Sans body (with Gujarati and Devanagari variants).
- Large touch targets. Motion animations 150-300ms; respect reduced motion.
- Every page has loading, empty and error states.
- New order should take under 2 minutes. Only photo, name, due date and amount are required.

## Not in v1
AI design, marketplace, selling cloth online, native app, online subscription billing.

## Phases
1. Setup, design tokens, migrations, RLS, auth
2. Onboarding, customers, measurements
3. Orders, uploads, customer link, confirmation
4. Status timeline, payments, workload calendar
5. Appointments
6. Dashboard, reports, settings, landing, legal
7. Tests, performance, accessibility, deploy guide
