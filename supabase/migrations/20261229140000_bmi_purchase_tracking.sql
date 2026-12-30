ALTER TABLE public.bmi_events
  DROP CONSTRAINT IF EXISTS bmi_events_type_check;
ALTER TABLE public.bmi_events
  ADD CONSTRAINT bmi_events_type_check
  CHECK (type IN ('view', 'add_to_cart', 'checkout', 'purchase'));

CREATE UNIQUE INDEX IF NOT EXISTS bmi_events_purchase_order_product
  ON public.bmi_events (product_id, visitor)
  WHERE type = 'purchase';

DROP FUNCTION IF EXISTS public.bmi_product_stats(UUID);
CREATE FUNCTION public.bmi_product_stats(p_brand UUID)
RETURNS TABLE(product_id UUID, views BIGINT, carts BIGINT, checkouts BIGINT, purchases BIGINT)
LANGUAGE sql STABLE AS $$
  SELECT e.product_id,
    COUNT(DISTINCT e.visitor) FILTER (WHERE e.type = 'view'),
    COUNT(DISTINCT e.visitor) FILTER (WHERE e.type = 'add_to_cart'),
    COUNT(DISTINCT e.visitor) FILTER (WHERE e.type = 'checkout'),
    COUNT(DISTINCT e.visitor) FILTER (WHERE e.type = 'purchase')
  FROM public.bmi_events AS e
  WHERE e.brand_id = p_brand AND e.created_at > NOW() - INTERVAL '30 days'
  GROUP BY e.product_id
$$;

REVOKE ALL ON FUNCTION public.bmi_product_stats(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bmi_product_stats(UUID) TO service_role;
