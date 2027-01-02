CREATE TABLE public.bmi_settings (
  brand_id UUID PRIMARY KEY REFERENCES public.brands(id) ON DELETE CASCADE,
  tax_rate NUMERIC NOT NULL DEFAULT 0.19 CHECK (tax_rate >= 0 AND tax_rate < 1),
  transport_unit INTEGER NOT NULL DEFAULT 0 CHECK (transport_unit >= 0),
  competitor_sites TEXT[] NOT NULL DEFAULT '{}'
);
CREATE TABLE public.bmi_actions (
  brand_id UUID NOT NULL REFERENCES public.brands(id) ON DELETE CASCADE,
  rec_key TEXT NOT NULL, area TEXT NOT NULL, priority INTEGER NOT NULL,
  title TEXT NOT NULL, evidence TEXT NOT NULL, action TEXT NOT NULL, product_id UUID,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','accepted','rejected','postponed','closed')),
  seen BOOLEAN NOT NULL DEFAULT FALSE, active BOOLEAN NOT NULL DEFAULT TRUE,
  baseline JSONB, review_at TIMESTAMPTZ,
  outcome TEXT CHECK (outcome IN ('worked','not_worked','inconclusive')), result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (brand_id, rec_key)
);
CREATE TABLE public.bmi_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  brand_id UUID NOT NULL REFERENCES public.brands(id) ON DELETE CASCADE,
  event TEXT NOT NULL, rec_key TEXT, detail JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE public.bmi_pageviews (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  brand_id UUID REFERENCES public.brands(id) ON DELETE CASCADE,
  path TEXT NOT NULL, session TEXT NOT NULL, utm_source TEXT, utm_campaign TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX bmi_pageviews_brand_session ON public.bmi_pageviews(brand_id, session, created_at DESC);
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['bmi_settings','bmi_actions','bmi_log','bmi_pageviews'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
  END LOOP;
END $$;
-- Sesiones que vieron o agregaron productos de la marca: sus páginas y origen.
CREATE FUNCTION public.bmi_traffic(p_brand UUID) RETURNS JSONB LANGUAGE sql STABLE AS $$
  WITH s AS (SELECT DISTINCT visitor FROM public.bmi_events WHERE brand_id = p_brand AND created_at > NOW() - INTERVAL '30 days'),
  v AS (SELECT p.* FROM public.bmi_pageviews p JOIN s ON s.visitor = p.session
    WHERE p.created_at > NOW() - INTERVAL '30 days' AND (p.brand_id = p_brand OR p.brand_id IS NULL)),
  pages AS (SELECT path, COUNT(*) AS views FROM v GROUP BY path ORDER BY 2 DESC LIMIT 10),
  src AS (SELECT utm_source AS source, COUNT(DISTINCT session) AS sessions,
    COUNT(DISTINCT session) FILTER (WHERE EXISTS (SELECT 1 FROM public.bmi_events e WHERE e.visitor = v.session AND e.brand_id = p_brand AND e.type = 'checkout')) AS checkouts
    FROM v WHERE utm_source IS NOT NULL GROUP BY 1)
  SELECT jsonb_build_object('sessions', (SELECT COUNT(DISTINCT session) FROM v), 'views', (SELECT COUNT(*) FROM v),
    'pages', COALESCE((SELECT jsonb_agg(pages) FROM pages), '[]'), 'sources', COALESCE((SELECT jsonb_agg(src) FROM src), '[]'))
$$;
REVOKE ALL ON FUNCTION public.bmi_traffic(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bmi_traffic(UUID) TO service_role;
