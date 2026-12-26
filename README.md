# IHA TMS - Transport Management

Transport-only cut of the IHA TMS blueprint: bookings, trips and dispatch, trip costs,
invoices and payments, and profit reports. Several companies can share one install; each sees only its own data.

## Run it

Needs Node 20+ and PostgreSQL 16 (already installed and running). Nothing in the database is pre-filled: you create your own company.

```bash
cd backend
copy .env.example .env        # Windows (use cp on Mac/Linux). Set JWT_SECRET to a long random string
npm install
npm run setup                 # creates the database, the tables and YOUR company + admin login
npm start                     # API on :4000

cd ../frontend
npm install
npm run dev                   # web app on http://localhost:5173
```

`npm run setup` asks for the PostgreSQL admin password you chose when installing PostgreSQL, then for your company name and the administrator username and password.

Other commands (in `backend`): `npm run init` adds another company, `npm run reset` erases everything and starts clean, `npm run seed` loads optional demo data (login `admin / Admin@12345`), `npm test` runs the tests (uses database `iha_tms_test`, which it wipes).
Vehicle types (crane, lifter, anything you define) are managed under Vehicle Types.

## Use it on a phone

- **Same Wi-Fi, quick try:** build the frontend (`npm run build` in `frontend`), run `npm start` in `backend`, and open the "Phones on the same Wi-Fi" address it prints. The site can be added to the home screen.
- **Android app, from any network:** see `DEPLOY.md` (put the server on the internet with HTTPS, then build the APK from the `mobile` folder).

## What is in it

- **Core operations:** customers, vehicles, drivers, transporters, routes, rates, detention rules; bookings; trips (assign, dispatch, in transit, deliver, close).
- **Trip costs:** diesel, labour, toll and other expenses; detention; driver advance and settlement; rented-vehicle bill and payments.
- **Invoices and payments:** invoice from a delivered trip, credit notes, receipts allocated to the oldest invoice first, PDF, customer aging.
- **Profit reports:** by trip, vehicle, route, customer and driver, own vs rented, plus registers. Each report exports to Excel and PDF.
- **Roles:** Admin, Manager, Dispatcher, Accounts, Viewer.

## Rules worth knowing

- A vehicle or driver cannot be on two trips at overlapping times. The database enforces this, so two users clicking at once cannot double-book.
- Dispatch is blocked for expired vehicle documents, an expired licence, or a credit-limit breach. A Manager or Admin can override with a written reason.
- To change a rate, use **Change rate** on the Route Rates screen: the old rate ends the day before the date you choose and the new one starts that day. Old rates stay in the list as history, and existing bookings and invoices keep the rate they were made with.
- Rates are picked by best match: customer, then container size, then vehicle type and ownership, then the latest effective date.
- Detention = time waiting minus free hours (plus grace), rounded up to days or hours. 72 h waited with 24 h free at 5,000/day is 10,000.
- Revenue for profit is the invoiced amount (less discounts and credit notes) when invoiced, otherwise the booked amount.
- Tractor and trailer share trip revenue and shared costs 70/30 (change it in Settings). Costs tagged to one vehicle go to that vehicle. Repairs count as indirect cost.
- A trip can only be closed when it is delivered, detention approved, driver advance settled, the invoice fully received and, for rented trips, the transporter fully paid.

## Differences from the blueprint

- **SQL migrations with `pg`, not Prisma/Drizzle.** The Prisma engine could not be downloaded where this was built.
- **Left out on purpose:** full double-entry accounting and financial statements, vouchers, cash and bank books, purchases, inventory, maintenance, multi-branch. The dashboard therefore has no cash-in-hand or bank-balance figures.
- Seed rates, routes and rules are samples; edit or replace them.
