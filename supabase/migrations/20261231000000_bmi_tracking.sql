ALTER TABLE public.bmi_actions ADD COLUMN IF NOT EXISTS done_at TIMESTAMPTZ;
-- ad_budget NULL = presupuesto calculado por el programa.
ALTER TABLE public.bmi_settings ADD COLUMN IF NOT EXISTS ad_budget INTEGER CHECK (ad_budget >= 0);
ALTER TABLE public.bmi_settings ALTER COLUMN ad_budget DROP NOT NULL, ALTER COLUMN ad_budget DROP DEFAULT;
UPDATE public.bmi_settings SET ad_budget = NULL WHERE ad_budget = 0;
ALTER TABLE public.bmi_settings
  ADD COLUMN IF NOT EXISTS payment_fee_rate NUMERIC NOT NULL DEFAULT 0.035
    CHECK (payment_fee_rate >= 0 AND payment_fee_rate < 0.2);
