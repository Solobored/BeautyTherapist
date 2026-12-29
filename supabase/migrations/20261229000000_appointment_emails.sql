-- Datos para la invitación y control de correos enviados
ALTER TABLE services
  ADD COLUMN IF NOT EXISTS arrive_before_min INTEGER NOT NULL DEFAULT 10 CHECK (arrive_before_min BETWEEN 0 AND 120),
  ADD COLUMN IF NOT EXISTS preparation TEXT NOT NULL DEFAULT '';

ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS buyer_email_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS seller_email_sent_at TIMESTAMPTZ;
