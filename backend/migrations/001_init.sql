-- IHA TMS (Transport Management) — PostgreSQL schema
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$ LANGUAGE plpgsql;

CREATE TABLE companies (
  id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL,
  address text, phone text, email text, currency text NOT NULL DEFAULT 'PKR', doc_prefix text NOT NULL DEFAULT 'IHA',
  tax_rate numeric(6,3) NOT NULL DEFAULT 0,
  alloc_tractor_pct numeric(5,2) NOT NULL DEFAULT 70,      -- tractor/trailer revenue split for vehicle-wise profit
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE users (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id),
  username text NOT NULL, full_name text NOT NULL, password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'DISPATCHER' CHECK (role IN ('ADMIN','MANAGER','DISPATCHER','ACCOUNTS','VIEWER')),
  is_super_admin boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true,
  failed_logins int NOT NULL DEFAULT 0, locked_until timestamptz, token_version int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_uq ON users (lower(username));
CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY, company_id bigint, user_id bigint, action text NOT NULL, entity text NOT NULL, entity_id text,
  before jsonb, after jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_company_idx ON audit_logs (company_id, created_at DESC);
CREATE TABLE doc_sequences (company_id bigint NOT NULL, doc_type text NOT NULL, period text NOT NULL DEFAULT '', last_no int NOT NULL DEFAULT 0, PRIMARY KEY (company_id, doc_type, period));

CREATE TABLE customers (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), code text NOT NULL,
  customer_type text NOT NULL DEFAULT 'CREDIT' CHECK (customer_type IN ('CASH','CREDIT')),
  name text NOT NULL, contact_person text, address text, phone text, email text, tax_no text,
  opening_balance numeric(18,2) NOT NULL DEFAULT 0, credit_limit numeric(18,2) NOT NULL DEFAULT 0, payment_terms_days int NOT NULL DEFAULT 0,
  is_walkin_default boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true, is_deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (company_id, code)
);
CREATE TABLE transporters (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), code text NOT NULL,
  name text NOT NULL, contact_person text, address text, phone text, email text,
  opening_balance numeric(18,2) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true, is_deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (company_id, code)
);
CREATE TABLE drivers (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), code text NOT NULL, name text NOT NULL,
  cnic text, phone text, address text, licence_no text, licence_expiry date,
  employment_type text NOT NULL DEFAULT 'PERMANENT' CHECK (employment_type IN ('PERMANENT','TEMPORARY','CONTRACT')),
  salary numeric(18,2) NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true, is_deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (company_id, code)
);
CREATE TABLE vehicles (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), code text NOT NULL, reg_no text NOT NULL,
  vehicle_class text NOT NULL DEFAULT 'TRACTOR_HEAD' CHECK (vehicle_class IN ('TRACTOR_HEAD','TRAILER','TRUCK')),
  trailer_size text CHECK (trailer_size IN ('20FT','40FT','OTHER')),
  make text, model text, mfg_year int, chassis_no text, engine_no text,
  ownership text NOT NULL DEFAULT 'OWN' CHECK (ownership IN ('OWN','RENTED')),
  transporter_id bigint REFERENCES transporters(id), odometer numeric(12,1) NOT NULL DEFAULT 0, capacity_kg numeric(12,1),
  registration_expiry date, fitness_expiry date, insurance_expiry date, permit_expiry date,
  status text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','ON_TRIP','MAINTENANCE','INACTIVE')),
  notes text, is_deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, reg_no), UNIQUE (company_id, code),
  CHECK (ownership = 'OWN' OR transporter_id IS NOT NULL)
);

CREATE TABLE routes (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), code text NOT NULL, name text NOT NULL,
  origin text NOT NULL, destination text NOT NULL, distance_km numeric(10,1) NOT NULL DEFAULT 0, est_hours numeric(6,1),
  category text NOT NULL DEFAULT 'LOCAL' CHECK (category IN ('LOCAL','INTERCITY','LONG_DISTANCE')),
  is_active boolean NOT NULL DEFAULT true, is_deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (company_id, code)
);
CREATE TABLE route_rates (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), route_id bigint NOT NULL REFERENCES routes(id),
  customer_id bigint REFERENCES customers(id), vehicle_type text, container_size text CHECK (container_size IN ('20FT','40FT')),
  ownership text CHECK (ownership IN ('OWN','RENTED')), trip_type text NOT NULL DEFAULT 'ONE_WAY' CHECK (trip_type IN ('ONE_WAY','RETURN')),
  freight_rate numeric(18,2) NOT NULL DEFAULT 0, toll numeric(18,2) NOT NULL DEFAULT 0, loading_charge numeric(18,2) NOT NULL DEFAULT 0,
  unloading_charge numeric(18,2) NOT NULL DEFAULT 0, other_charges numeric(18,2) NOT NULL DEFAULT 0,
  effective_from date NOT NULL, effective_to date, is_active boolean NOT NULL DEFAULT true, is_deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE TABLE detention_rules (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), route_id bigint REFERENCES routes(id),
  customer_id bigint REFERENCES customers(id), transporter_id bigint REFERENCES transporters(id),
  direction text NOT NULL DEFAULT 'INCOME' CHECK (direction IN ('INCOME','EXPENSE')),
  free_hours numeric(8,2) NOT NULL DEFAULT 24, grace_minutes int NOT NULL DEFAULT 0, rate numeric(18,2) NOT NULL DEFAULT 0,
  rate_unit text NOT NULL DEFAULT 'DAY' CHECK (rate_unit IN ('HOUR','DAY')),
  effective_from date NOT NULL DEFAULT current_date, effective_to date,
  is_active boolean NOT NULL DEFAULT true, is_deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bookings (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), booking_no text NOT NULL,
  booking_date date NOT NULL DEFAULT current_date, customer_id bigint NOT NULL REFERENCES customers(id),
  walkin_name text, walkin_phone text, category text NOT NULL DEFAULT 'CREDIT' CHECK (category IN ('CASH','CREDIT')),
  route_id bigint REFERENCES routes(id), origin text NOT NULL, destination text NOT NULL,
  vehicle_type text, container_size text CHECK (container_size IN ('20FT','40FT')), ownership_pref text CHECK (ownership_pref IN ('OWN','RENTED')),
  trip_type text NOT NULL DEFAULT 'ONE_WAY' CHECK (trip_type IN ('ONE_WAY','RETURN')),
  container_no text, seal_no text, goods_description text, weight_kg numeric(14,2),
  freight_rate numeric(18,2) NOT NULL DEFAULT 0, pickup_date date, expected_delivery date, instructions text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','CONFIRMED','ASSIGNED','DISPATCHED','IN_TRANSIT','DELIVERED','INVOICED','CLOSED','CANCELLED')),
  cancel_reason text, created_by bigint, is_deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (company_id, booking_no)
);
CREATE INDEX bookings_idx ON bookings (company_id, status);
CREATE TABLE booking_charges (
  id bigserial PRIMARY KEY, booking_id bigint NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  charge_type text NOT NULL DEFAULT 'OTHER', description text, amount numeric(18,2) NOT NULL CHECK (amount >= 0), invoice_item_id bigint
);
CREATE TABLE booking_status_history (
  id bigserial PRIMARY KEY, booking_id bigint NOT NULL REFERENCES bookings(id), from_status text, to_status text NOT NULL, reason text, user_id bigint, at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE trips (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), trip_no text NOT NULL,
  booking_id bigint NOT NULL REFERENCES bookings(id), customer_id bigint NOT NULL REFERENCES customers(id), route_id bigint REFERENCES routes(id),
  tractor_id bigint REFERENCES vehicles(id), trailer_id bigint REFERENCES vehicles(id), driver_id bigint REFERENCES drivers(id),
  ownership text NOT NULL DEFAULT 'OWN' CHECK (ownership IN ('OWN','RENTED')), transporter_id bigint REFERENCES transporters(id),
  rented_vehicle_no text, agreed_rate numeric(18,2), container_no text, seal_no text,
  planned_start timestamptz NOT NULL, planned_end timestamptz NOT NULL, period tstzrange NOT NULL,
  dispatch_at timestamptz, delivered_at timestamptz, start_odometer numeric(12,1), end_odometer numeric(12,1),
  received_by text, challan_no text, delivery_remarks text,
  status text NOT NULL DEFAULT 'ASSIGNED' CHECK (status IN ('ASSIGNED','DISPATCHED','IN_TRANSIT','DELIVERED','CLOSED','CANCELLED')),
  override_by bigint, override_reason text, cancel_reason text, notes text, created_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (company_id, trip_no),
  CHECK (planned_end > planned_start), CHECK (ownership = 'OWN' OR transporter_id IS NOT NULL),
  CHECK (end_odometer IS NULL OR start_odometer IS NULL OR end_odometer >= start_odometer),
  EXCLUDE USING gist (driver_id WITH =, period WITH &&) WHERE (driver_id IS NOT NULL AND status IN ('ASSIGNED','DISPATCHED','IN_TRANSIT'))
);
CREATE UNIQUE INDEX trips_one_live_per_booking ON trips (booking_id) WHERE status <> 'CANCELLED';
CREATE TABLE trip_status_history (id bigserial PRIMARY KEY, trip_id bigint NOT NULL REFERENCES trips(id), from_status text, to_status text NOT NULL, remarks text, user_id bigint, at timestamptz NOT NULL DEFAULT now());
-- hard database guarantee: a tractor head / trailer can never be on two live trips at once
CREATE TABLE vehicle_assignments (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), vehicle_id bigint NOT NULL REFERENCES vehicles(id),
  trip_id bigint NOT NULL REFERENCES trips(id), role text NOT NULL CHECK (role IN ('TRACTOR','TRAILER')), period tstzrange NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','RELEASED','CANCELLED')),
  EXCLUDE USING gist (vehicle_id WITH =, period WITH &&) WHERE (status = 'ACTIVE')
);

-- One cost ledger for everything a trip / vehicle costs (fuel, toll, labour, detention, rented vehicle...).
CREATE TABLE trip_expenses (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id),
  trip_id bigint NOT NULL REFERENCES trips(id), vehicle_id bigint REFERENCES vehicles(id),
  category text NOT NULL CHECK (category IN ('DIESEL','DRIVER_ALLOWANCE','TOLL','PARKING','LABOUR','DETENTION','RENTED_VEHICLE','REPAIR','FOOD','ROAD','OTHER')),
  expense_date date NOT NULL DEFAULT current_date, amount numeric(18,2) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL DEFAULT 'CASH' CHECK (payment_method IN ('CASH','BANK','CREDIT','DRIVER_ADVANCE')),
  vendor text, description text,
  litres numeric(12,2), rate_per_litre numeric(12,2), odometer numeric(12,1), full_tank boolean,   -- fuel
  headcount int, labour_service text, charge_to_customer boolean NOT NULL DEFAULT false, customer_amount numeric(18,2) NOT NULL DEFAULT 0, invoice_item_id bigint, -- labour
  source text NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL','DETENTION','SETTLEMENT')), source_id bigint,
  is_void boolean NOT NULL DEFAULT false, created_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (category <> 'DIESEL' OR (litres > 0 AND rate_per_litre > 0))
);
CREATE INDEX trip_expenses_trip_idx ON trip_expenses (trip_id) WHERE NOT is_void;
CREATE UNIQUE INDEX trip_expenses_source_uq ON trip_expenses (company_id, source, source_id) WHERE source <> 'MANUAL' AND NOT is_void;

CREATE TABLE trip_detention (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), trip_id bigint NOT NULL REFERENCES trips(id),
  direction text NOT NULL CHECK (direction IN ('INCOME','EXPENSE')), location text,
  start_at timestamptz NOT NULL, end_at timestamptz NOT NULL, actual_hours numeric(10,2) NOT NULL, free_hours numeric(10,2) NOT NULL,
  grace_minutes int NOT NULL DEFAULT 0, chargeable_hours numeric(10,2) NOT NULL, rate numeric(18,2) NOT NULL,
  rate_unit text NOT NULL CHECK (rate_unit IN ('HOUR','DAY')), amount numeric(18,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')), approved_by bigint,
  invoice_item_id bigint, remarks text, created_by bigint, created_at timestamptz NOT NULL DEFAULT now(), CHECK (end_at > start_at)
);
CREATE TABLE driver_advances (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), driver_id bigint NOT NULL REFERENCES drivers(id),
  trip_id bigint NOT NULL REFERENCES trips(id), advance_date date NOT NULL DEFAULT current_date, amount numeric(18,2) NOT NULL CHECK (amount > 0),
  created_by bigint, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE driver_settlements (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), trip_id bigint NOT NULL UNIQUE REFERENCES trips(id),
  driver_id bigint NOT NULL REFERENCES drivers(id), settlement_date date NOT NULL DEFAULT current_date,
  advance_total numeric(18,2) NOT NULL, spent_total numeric(18,2) NOT NULL,
  balance numeric(18,2) NOT NULL,   -- >0 driver returns cash; <0 company pays driver
  created_by bigint, created_at timestamptz NOT NULL DEFAULT now()
);

-- Rented vehicles: what we owe the transporter
CREATE TABLE transporter_bills (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), bill_no text NOT NULL, bill_date date NOT NULL DEFAULT current_date,
  transporter_id bigint NOT NULL REFERENCES transporters(id), trip_id bigint NOT NULL UNIQUE REFERENCES trips(id),
  agreed_amount numeric(18,2) NOT NULL, deductions numeric(18,2) NOT NULL DEFAULT 0, payable numeric(18,2) NOT NULL,
  paid_amount numeric(18,2) NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','VOID')),
  created_by bigint, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (company_id, bill_no),
  CHECK (paid_amount >= 0 AND paid_amount <= payable)
);
CREATE TABLE transporter_payments (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), payment_no text NOT NULL, payment_date date NOT NULL DEFAULT current_date,
  transporter_id bigint NOT NULL REFERENCES transporters(id), trip_id bigint REFERENCES trips(id), bill_id bigint REFERENCES transporter_bills(id),
  kind text NOT NULL CHECK (kind IN ('ADVANCE','SETTLEMENT')), amount numeric(18,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL DEFAULT 'CASH' CHECK (method IN ('CASH','BANK','CHEQUE')), reference text, is_void boolean NOT NULL DEFAULT false,
  created_by bigint, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (company_id, payment_no)
);

-- Customer billing
CREATE TABLE invoices (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), invoice_no text NOT NULL,
  doc_type text NOT NULL DEFAULT 'INVOICE' CHECK (doc_type IN ('INVOICE','CREDIT_NOTE')), invoice_date date NOT NULL DEFAULT current_date, due_date date,
  customer_id bigint NOT NULL REFERENCES customers(id), walkin_name text, booking_id bigint REFERENCES bookings(id), trip_id bigint REFERENCES trips(id),
  original_invoice_id bigint REFERENCES invoices(id), category text NOT NULL DEFAULT 'CREDIT' CHECK (category IN ('CASH','CREDIT')),
  subtotal numeric(18,2) NOT NULL DEFAULT 0, discount numeric(18,2) NOT NULL DEFAULT 0, tax_rate numeric(6,3) NOT NULL DEFAULT 0, tax_amount numeric(18,2) NOT NULL DEFAULT 0,
  total numeric(18,2) NOT NULL DEFAULT 0, received_amount numeric(18,2) NOT NULL DEFAULT 0, credited_amount numeric(18,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED','VOID')), notes text, created_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (company_id, invoice_no),
  CHECK (received_amount >= 0 AND credited_amount >= 0 AND received_amount + credited_amount <= total)
);
CREATE TABLE invoice_items (
  id bigserial PRIMARY KEY, invoice_id bigint NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (item_type IN ('FREIGHT','DETENTION','LABOUR','ADDITIONAL','OTHER')), description text NOT NULL, trip_id bigint REFERENCES trips(id),
  amount numeric(18,2) NOT NULL, discount_amount numeric(18,2) NOT NULL DEFAULT 0
);
CREATE INDEX invoice_items_trip_idx ON invoice_items (trip_id);
CREATE TABLE receipts (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id), receipt_no text NOT NULL, receipt_date date NOT NULL DEFAULT current_date,
  customer_id bigint NOT NULL REFERENCES customers(id), amount numeric(18,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL DEFAULT 'CASH' CHECK (method IN ('CASH','BANK','CHEQUE')), reference text,
  status text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED','VOID')), created_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (company_id, receipt_no)
);
CREATE TABLE receipt_allocations (id bigserial PRIMARY KEY, receipt_id bigint NOT NULL REFERENCES receipts(id), invoice_id bigint NOT NULL REFERENCES invoices(id), amount numeric(18,2) NOT NULL CHECK (amount > 0));

DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='updated_at' LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', 'upd_'||t, t);
  END LOOP; END $$;
