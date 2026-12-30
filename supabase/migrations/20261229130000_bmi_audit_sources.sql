ALTER TABLE public.bmi_records
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'Importación manual'
    CHECK (char_length(source) BETWEEN 1 AND 80);

CREATE TABLE IF NOT EXISTS public.bmi_decision_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  brand_id UUID NOT NULL REFERENCES public.brands(id) ON DELETE CASCADE,
  rec_key TEXT NOT NULL CHECK (char_length(rec_key) BETWEEN 1 AND 120),
  status TEXT NOT NULL CHECK (status IN ('accepted', 'rejected', 'postponed')),
  baseline_units INT NOT NULL DEFAULT 0 CHECK (baseline_units >= 0),
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS bmi_decision_history_brand_date
  ON public.bmi_decision_history (brand_id, decided_at DESC);

ALTER TABLE public.bmi_decision_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bmi_decision_history FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.bmi_decision_history TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.bmi_decision_history_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.bmi_save_decision(
  p_brand UUID, p_key TEXT, p_status TEXT, p_baseline INT
) RETURNS VOID LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  INSERT INTO public.bmi_decision_history (brand_id, rec_key, status, baseline_units)
  VALUES (p_brand, p_key, p_status, p_baseline);

  INSERT INTO public.bmi_decisions (brand_id, rec_key, status, baseline_units, decided_at)
  VALUES (p_brand, p_key, p_status, p_baseline, NOW())
  ON CONFLICT (brand_id, rec_key) DO UPDATE
    SET status = EXCLUDED.status,
        baseline_units = EXCLUDED.baseline_units,
        decided_at = EXCLUDED.decided_at;
END;
$$;

REVOKE ALL ON FUNCTION public.bmi_save_decision(UUID, TEXT, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bmi_save_decision(UUID, TEXT, TEXT, INT) TO service_role;
