-- Platform upgrade: owner role, global settings, subscriptions, pricing history, subscription payments,
-- clinic payment settings, consultation services and payments, announcements, push subscriptions.
-- Backward-compatible: nothing is dropped or rewritten. Existing clinics receive a trial so they keep working.
ALTER TABLE users ADD COLUMN IF NOT EXISTS platform_role text CHECK (platform_role IS NULL OR platform_role = 'owner');
ALTER TABLE queue_events ADD COLUMN IF NOT EXISTS reason text;

CREATE TABLE platform_settings (
  grp text PRIMARY KEY, value jsonb NOT NULL, version int NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE platform_settings_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), grp text NOT NULL, version int NOT NULL,
  old_value jsonb, new_value jsonb NOT NULL, changed_by uuid REFERENCES users(id) ON DELETE SET NULL, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX settings_history_idx ON platform_settings_history(grp, changed_at DESC);

CREATE TABLE clinic_subscriptions (
  clinic_id uuid PRIMARY KEY REFERENCES clinics(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','expired','suspended','cancelled')),
  trial_started_at timestamptz NOT NULL DEFAULT now(), trial_ends_at timestamptz NOT NULL,
  current_period_start timestamptz, current_period_end timestamptz, suspended_reason text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE clinic_price_history ( -- price_paise NULL means "return to the global price" from effective_from
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  price_paise int CHECK (price_paise IS NULL OR price_paise BETWEEN 0 AND 100000000), effective_from timestamptz NOT NULL,
  changed_by uuid REFERENCES users(id) ON DELETE SET NULL, changed_at timestamptz NOT NULL DEFAULT now(), note text
);
CREATE INDEX price_history_idx ON clinic_price_history(clinic_id, effective_from DESC, changed_at DESC);

CREATE TABLE subscription_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  amount_paise int NOT NULL CHECK (amount_paise >= 0), currency text NOT NULL DEFAULT 'INR',
  duration_days int NOT NULL CHECK (duration_days BETWEEN 1 AND 3660), reference text NOT NULL CHECK (length(reference) BETWEEN 6 AND 40),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  submitted_by uuid REFERENCES users(id) ON DELETE SET NULL, submitted_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL, decided_at timestamptz, reject_reason text,
  period_start timestamptz, period_end timestamptz
);
CREATE UNIQUE INDEX subpay_ref_uq ON subscription_payments (lower(reference)) WHERE status <> 'rejected';
CREATE UNIQUE INDEX subpay_one_pending ON subscription_payments (clinic_id) WHERE status = 'pending';
CREATE INDEX subpay_status_idx ON subscription_payments (status, submitted_at DESC);

CREATE TABLE clinic_payment_settings ( -- the CLINIC's own UPI for patient payments; never the platform owner's
  clinic_id uuid PRIMARY KEY REFERENCES clinics(id) ON DELETE CASCADE,
  upi_id text CHECK (upi_id IS NULL OR upi_id ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,32}$'), qr_image text,
  instructions text CHECK (instructions IS NULL OR length(instructions) <= 500),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE consultation_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  doctor_id uuid REFERENCES doctors(id) ON DELETE CASCADE, -- NULL = offered by every doctor
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 80), description text CHECK (description IS NULL OR length(description) <= 300),
  fee_paise int NOT NULL CHECK (fee_paise BETWEEN 0 AND 10000000), is_followup boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX services_name_uq ON consultation_services (clinic_id, COALESCE(doctor_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
CREATE TABLE consultation_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  patient_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT, doctor_id uuid NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
  service_id uuid NOT NULL REFERENCES consultation_services(id) ON DELETE RESTRICT, service_name text NOT NULL,
  amount_paise int NOT NULL CHECK (amount_paise >= 0), currency text NOT NULL DEFAULT 'INR', reference text CHECK (reference IS NULL OR length(reference) BETWEEN 6 AND 40),
  status text NOT NULL DEFAULT 'awaiting' CHECK (status IN ('awaiting','pending','verified','rejected','cancelled','refund_pending','refunded')),
  token_id uuid REFERENCES tokens(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now(), submitted_at timestamptz,
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL, decided_at timestamptz, reject_reason text
);
CREATE UNIQUE INDEX conpay_ref_uq ON consultation_payments (clinic_id, lower(reference)) WHERE reference IS NOT NULL AND status IN ('pending','verified');
CREATE UNIQUE INDEX conpay_one_open ON consultation_payments (patient_user_id, doctor_id) WHERE status IN ('awaiting','pending');
CREATE INDEX conpay_clinic_idx ON consultation_payments (clinic_id, status, created_at DESC);
CREATE INDEX conpay_patient_idx ON consultation_payments (patient_user_id, created_at DESC);

CREATE TABLE platform_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120), body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  audience text NOT NULL CHECK (audience IN ('all','clinics','patients')), created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(), active boolean NOT NULL DEFAULT true, expires_at timestamptz
);
CREATE TABLE push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE, p256dh text NOT NULL, auth text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_user_idx ON push_subscriptions(user_id);

-- Existing clinics get a 30-day trial starting at deployment, so nobody is locked out by the upgrade.
INSERT INTO clinic_subscriptions(clinic_id, trial_started_at, trial_ends_at) SELECT id, now(), now() + interval '30 days' FROM clinics ON CONFLICT DO NOTHING;
