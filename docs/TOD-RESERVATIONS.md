# TOD — Reservation, membership and administration (first cut, 24 December 2026)

For management review. Nothing here has been deployed or published.

## Audit and plan

| Brief item | What already existed | What was done |
|---|---|---|
| $20 payment, Lungi, "VIP Login" | None of the three existed in the code | Removed the remaining payment traces: payment flag, Payments/Refunds screens, Stripe entry, "awaiting payment" choice, payment line on reservations |
| Customer accounts | Member email/password login | Reused. Added mobile number, customer code, sign-in straight to booking |
| Corporate accounts | Accounts, packages, coins | Extended the same table with code, type, logo, priority, segments, validity, verification |
| Reservations | Admin-entered, seat-based overbooking guard | Same table and same guard, now shared with online booking |
| Guests, staff, roles, audit log | Present | Reused. Added the Membership Manager role |
| Booking segments, cards, activation, slot waiting list, numbering, import | Not present | New tables (`server/migrations/009_tod.sql`, additive only) |

Manual recording of corporate invoices and payments (under Corporate accounts) is an existing back-office record and was left in place. Nothing charges anyone.

## Customer journeys

- `/` — Create Account, Login, Members Login.
- General public: create account → `/book` → choose experience, date, guests, time → confirmation code. Full times offer the waiting list.
- Members: `/members` → card code → details → activation → `/book`. Members sign in afterwards with email and password; a card code alone never signs anyone in.

## Setting it up (Control Room, `/admin`)

1. **Booking setup** — add booking segments. None are pre-loaded, because no times or capacities are confirmed.
2. **Website control** — switch on public, VIP and corporate booking. They are off until you do.
3. **Organizations** — create each company or institution (code, logo, priority, verification).
4. **Membership cards** — generate, register pre-printed serials, or allocate a range.
5. **Membership cards → Activations** — approve requests.
6. **Live board** — reservations and waiting list.
7. **Excel import & export** — template, preview, error report.

Also check **Availability**: its venue-wide seats (placeholder 20 public, 20 member) cap every segment.

## For management to confirm (all editable, none is policy)

Times, days, slot length, seats, tables, guests per booking, days bookable ahead (60), minimum notice (0), cancellation cut-off (0), priority values (0), one waiting-list offer per opening, limit per person (none), numbering formats, and which verification each organization uses.

## Limitations

- **No email or SMS is sent.** Waiting-list offers show on the customer's account page and as a staff alert; staff must contact the guest.
- **Email addresses are not verified**, for the same reason. Corporate email verification is therefore not offered. "Approved list" checks that the card code, email and employee ID match, not that the person owns the mailbox. Use "Administrator approves" where that matters.
- A waiting-list offer does not hold the seat, and stays open until booked, left or removed.
- Forgotten passwords need staff help.
- Editing an online booking's date or time under All reservations checks venue seats, not the segment's own limits.
- Netlify static hosting has no server, so sign-up, login and booking do not work there. See `DEPLOY.md`.

## Tests

`server/tod.test.js` covers both journeys, full slots, invalid codes, duplicate activation, unauthorised access, numbering and Excel import. Run all tests with `vitest run`.
