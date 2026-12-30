CREATE TABLE IF NOT EXISTS public.bmi_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  brand_id UUID NOT NULL REFERENCES public.brands(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('view', 'add_to_cart', 'checkout')),
  visitor TEXT NOT NULL CHECK (char_length(visitor) BETWEEN 1 AND 64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS bmi_events_brand_date
  ON public.bmi_events (brand_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bmi_events_brand_product_date
  ON public.bmi_events (brand_id, product_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.bmi_decisions (
  brand_id UUID NOT NULL REFERENCES public.brands(id) ON DELETE CASCADE,
  rec_key TEXT NOT NULL CHECK (char_length(rec_key) BETWEEN 1 AND 120),
  status TEXT NOT NULL CHECK (status IN ('accepted', 'rejected', 'postponed')),
  baseline_units INT NOT NULL DEFAULT 0 CHECK (baseline_units >= 0),
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (brand_id, rec_key)
);

CREATE TABLE IF NOT EXISTS public.bmi_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id UUID NOT NULL REFERENCES public.brands(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('competitor', 'trend', 'campaign')),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS bmi_records_brand_kind_date
  ON public.bmi_records (brand_id, kind, created_at DESC);

ALTER TABLE public.bmi_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bmi_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bmi_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.bmi_events, public.bmi_decisions, public.bmi_records
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bmi_events, public.bmi_decisions, public.bmi_records
  TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.bmi_events_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.bmi_product_stats(p_brand UUID)
RETURNS TABLE(product_id UUID, views BIGINT, carts BIGINT, checkouts BIGINT)
LANGUAGE sql STABLE AS $$
  SELECT e.product_id,
    COUNT(DISTINCT e.visitor) FILTER (WHERE e.type = 'view'),
    COUNT(DISTINCT e.visitor) FILTER (WHERE e.type = 'add_to_cart'),
    COUNT(DISTINCT e.visitor) FILTER (WHERE e.type = 'checkout')
  FROM public.bmi_events AS e
  WHERE e.brand_id = p_brand AND e.created_at > NOW() - INTERVAL '30 days'
  GROUP BY e.product_id
$$;

REVOKE ALL ON FUNCTION public.bmi_product_stats(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bmi_product_stats(UUID) TO service_role;
