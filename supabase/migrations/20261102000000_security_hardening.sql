CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY CHECK (bucket_key ~ '^[0-9a-f]{64}$'),
  hit_count INTEGER NOT NULL CHECK (hit_count > 0),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_expires_at
  ON public.rate_limit_buckets (expires_at);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_buckets FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.consume_rate_limit_bucket(
  p_key TEXT,
  p_limit INTEGER,
  p_window_seconds INTEGER
)
RETURNS TABLE (allowed BOOLEAN, retry_after_seconds INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_hit_count INTEGER;
  v_expires_at TIMESTAMPTZ;
BEGIN
  IF p_key !~ '^[0-9a-f]{64}$' OR p_limit < 1 OR p_window_seconds < 1 THEN
    RAISE EXCEPTION 'Invalid rate limit parameters' USING ERRCODE = '22023';
  END IF;

  IF random() < 0.01 THEN
    DELETE FROM public.rate_limit_buckets
    WHERE expires_at <= now();
  END IF;

  INSERT INTO public.rate_limit_buckets AS current_bucket (bucket_key, hit_count, expires_at)
  VALUES (p_key, 1, now() + make_interval(secs => p_window_seconds))
  ON CONFLICT (bucket_key) DO UPDATE
    SET hit_count = CASE
          WHEN current_bucket.expires_at <= now() THEN 1
          ELSE current_bucket.hit_count + 1
        END,
        expires_at = CASE
          WHEN current_bucket.expires_at <= now() THEN now() + make_interval(secs => p_window_seconds)
          ELSE current_bucket.expires_at
        END
  RETURNING hit_count, expires_at INTO v_hit_count, v_expires_at;

  RETURN QUERY
    SELECT v_hit_count <= p_limit,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_expires_at - now())))::INTEGER);
END;
$$;

REVOKE ALL ON FUNCTION public.consume_rate_limit_bucket(TEXT, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit_bucket(TEXT, INTEGER, INTEGER)
  TO service_role;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS buyer_access_token_hash TEXT UNIQUE;

DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
CREATE POLICY "Users can update their own profile"
  ON public.profiles
  FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

CREATE OR REPLACE FUNCTION public.prevent_profile_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NEW.user_type IS DISTINCT FROM OLD.user_type THEN
    RAISE EXCEPTION 'Profile role cannot be changed by this operation'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_profile_role_change ON public.profiles;
CREATE TRIGGER prevent_profile_role_change
  BEFORE UPDATE OF user_type ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_profile_role_change();

DROP POLICY IF EXISTS "Users can read their own orders" ON public.orders;
DROP POLICY IF EXISTS "Anyone can insert orders (guests allowed)" ON public.orders;
CREATE POLICY "Users can read their own orders"
  ON public.orders
  FOR SELECT
  USING (auth.uid() = user_id);

REVOKE ALL ON public.orders FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.orders TO service_role;

DROP POLICY IF EXISTS "public_insert_reviews" ON public.reviews;
REVOKE ALL ON public.reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reviews TO anon, authenticated;
GRANT ALL ON public.reviews TO service_role;

CREATE TABLE IF NOT EXISTS public.data_rights_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 120),
  email TEXT NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  right_type TEXT NOT NULL CHECK (
    right_type IN ('acceso', 'rectificacion', 'cancelacion', 'oposicion', 'portabilidad', 'bloqueo')
  ),
  details TEXT CHECK (details IS NULL OR char_length(details) <= 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.data_rights_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.seller_auth_credentials FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.seller_auth_sessions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.coupon_redemptions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.shared_checkout_sessions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.data_rights_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.seller_auth_credentials TO service_role;
GRANT ALL ON public.seller_auth_sessions TO service_role;
GRANT ALL ON public.coupon_redemptions TO service_role;
GRANT ALL ON public.shared_checkout_sessions TO service_role;
GRANT ALL ON public.data_rights_requests TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'skin-analysis-reports',
  'skin-analysis-reports',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = 10485760,
      allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
