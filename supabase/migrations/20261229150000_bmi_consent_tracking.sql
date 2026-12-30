-- A short-lived visitor id is stored with an order only when the visitor opted in.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS bmi_visitor UUID;
