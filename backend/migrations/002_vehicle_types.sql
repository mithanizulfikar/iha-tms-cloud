-- Company-defined vehicle types (crane, lifter, forklift, ...). kind decides how the type behaves on a trip:
--   POWERED = a self-propelled vehicle that can be the main vehicle of a trip; TRAILER = towed, needs a powered vehicle.
CREATE TABLE vehicle_types (
  id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies(id),
  code text NOT NULL, name text NOT NULL, kind text NOT NULL DEFAULT 'POWERED' CHECK (kind IN ('POWERED','TRAILER')),
  is_deleted boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code)
);
INSERT INTO vehicle_types (company_id, code, name, kind)
  SELECT c.id, v.code, v.name, v.kind FROM companies c,
  (VALUES ('TRACTOR_HEAD','Tractor head','POWERED'), ('TRUCK','Truck','POWERED'), ('TRAILER','Trailer','TRAILER'), ('CRANE','Crane','POWERED'), ('LIFTER','Lifter / forklift','POWERED')) AS v(code,name,kind);
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_vehicle_class_check;
