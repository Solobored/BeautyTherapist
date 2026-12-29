-- Servicios y citas. No modifica productos ni su stock.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  benefits TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL CHECK (price > 0 AND price <= 10000000),
  duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 10 AND 480),
  image_url TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Horario de atención, dirección y retiro en tienda de cada marca
CREATE TABLE IF NOT EXISTS brand_booking_settings (
  brand_id UUID PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
  address TEXT NOT NULL DEFAULT '',
  allow_pickup BOOLEAN NOT NULL DEFAULT FALSE,
  open_days INTEGER[] NOT NULL DEFAULT '{1,2,3,4,5}',  -- 0 = domingo
  open_time TIME NOT NULL DEFAULT '09:30',
  close_time TIME NOT NULL DEFAULT '18:00',
  break_start TIME,
  break_end TIME,
  blocked_dates DATE[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  brand_id UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'held'
    CHECK (status IN ('held','confirmed','done','cancelled','expired','conflict')),
  hold_expires_at TIMESTAMPTZ,
  holder_token UUID NOT NULL,
  price INTEGER NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- La base de datos impide dos citas superpuestas en la misma marca
  CONSTRAINT appointments_no_overlap EXCLUDE USING gist
    (brand_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
    WHERE (status IN ('held','confirmed','done'))
);
CREATE INDEX IF NOT EXISTS appointments_token_idx ON appointments(holder_token);
CREATE INDEX IF NOT EXISTS appointments_order_idx ON appointments(order_id);

ALTER TABLE services ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_booking_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE services, brand_booking_settings, appointments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE services, brand_booking_settings, appointments TO service_role;
-- Sin políticas ni privilegios API para clientes: solo el servidor (service role) accede.

CREATE OR REPLACE FUNCTION service_slots(p_service UUID, p_day DATE, p_token UUID DEFAULT NULL)
RETURNS TABLE (starts_at TIMESTAMPTZ, state TEXT)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH s AS (SELECT * FROM services WHERE id = p_service AND is_active),
  c AS (
    SELECT make_interval(mins => s.duration_min) AS dur, b.*
    FROM s JOIN brand_booking_settings b ON b.brand_id = s.brand_id
    WHERE EXTRACT(DOW FROM p_day)::int = ANY(b.open_days)
      AND NOT p_day = ANY(b.blocked_dates)
      AND p_day <= (now() AT TIME ZONE 'America/Santiago')::date + 60
  ),
  g AS (
    SELECT c.brand_id, c.dur, t AS local_start, t AT TIME ZONE 'America/Santiago' AS st
    FROM c, generate_series(p_day + c.open_time, p_day + c.close_time - c.dur, interval '30 min') t
    WHERE c.break_start IS NULL OR c.break_end IS NULL
       OR t + c.dur <= p_day + c.break_start OR t >= p_day + c.break_end
  )
  SELECT g.st,
    CASE
      WHEN EXISTS (SELECT 1 FROM appointments a WHERE a.holder_token = p_token
             AND a.service_id = p_service AND a.starts_at = g.st
             AND (a.status = 'confirmed' OR (a.status = 'held' AND a.hold_expires_at > now()))) THEN 'mine'
      WHEN EXISTS (SELECT 1 FROM appointments a WHERE a.brand_id = g.brand_id
             AND (a.status IN ('confirmed','done') OR (a.status = 'held' AND a.hold_expires_at > now()))
             AND tstzrange(a.starts_at, a.ends_at) && tstzrange(g.st, g.st + g.dur)) THEN 'taken'
      ELSE 'free'
    END
  FROM g WHERE g.st > now() ORDER BY g.st;
$$;

-- Reserva atómica: gana quien llega primero
CREATE OR REPLACE FUNCTION hold_appointment(p_service UUID, p_start TIMESTAMPTZ, p_token UUID)
RETURNS appointments LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_s services; v_a appointments;
BEGIN
  SELECT * INTO v_s FROM services WHERE id = p_service AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'SERVICE_UNAVAILABLE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_s.brand_id::text, 0));

  UPDATE appointments SET status = 'expired'
   WHERE brand_id = v_s.brand_id AND status = 'held' AND hold_expires_at <= now();

  -- Doble clic o reintento de la misma persona: devuelve su propia reserva
  SELECT * INTO v_a FROM appointments WHERE holder_token = p_token AND service_id = p_service
     AND starts_at = p_start AND status = 'held';
  IF FOUND THEN RETURN v_a; END IF;

  IF NOT EXISTS (SELECT 1 FROM service_slots(p_service, (p_start AT TIME ZONE 'America/Santiago')::date) x
                 WHERE x.starts_at = p_start AND x.state = 'free') THEN
    RAISE EXCEPTION 'SLOT_TAKEN';
  END IF;
  IF (SELECT count(*) FROM appointments WHERE holder_token = p_token AND status = 'held') >= 3 THEN
    RAISE EXCEPTION 'TOO_MANY_HOLDS';
  END IF;

  INSERT INTO appointments (service_id, brand_id, starts_at, ends_at, hold_expires_at, holder_token, price)
  VALUES (p_service, v_s.brand_id, p_start, p_start + make_interval(mins => v_s.duration_min),
          now() + interval '15 minutes', p_token, v_s.price)
  RETURNING * INTO v_a;
  RETURN v_a;
EXCEPTION WHEN exclusion_violation THEN
  RAISE EXCEPTION 'SLOT_TAKEN';
END $$;

-- El estado de la cita sigue al pago del pedido, sin tocar el webhook
CREATE OR REPLACE FUNCTION sync_appointments_with_order()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r RECORD;
BEGIN
  IF NEW.payment_status = 'completed' THEN
    FOR r IN SELECT id FROM appointments WHERE order_id = NEW.id AND status IN ('held','expired') LOOP
      BEGIN
        UPDATE appointments SET status = 'confirmed', hold_expires_at = NULL WHERE id = r.id;
      EXCEPTION WHEN exclusion_violation THEN
        -- Pagó después de vencer y otra persona tomó la hora: el vendedor debe contactarla
        UPDATE appointments SET status = 'conflict' WHERE id = r.id;
      END;
    END LOOP;
  ELSIF NEW.payment_status IN ('failed','cancelled') THEN
    UPDATE appointments SET status = 'cancelled' WHERE order_id = NEW.id AND status = 'held';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS orders_sync_appointments ON orders;
CREATE TRIGGER orders_sync_appointments AFTER UPDATE OF payment_status ON orders
  FOR EACH ROW WHEN (OLD.payment_status IS DISTINCT FROM NEW.payment_status)
  EXECUTE FUNCTION sync_appointments_with_order();

REVOKE ALL ON FUNCTION sync_appointments_with_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION hold_appointment(UUID, TIMESTAMPTZ, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION service_slots(UUID, DATE, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION hold_appointment(UUID, TIMESTAMPTZ, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION service_slots(UUID, DATE, UUID) TO service_role;
