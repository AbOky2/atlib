-- Frais de livraison : chaque restaurant a ses propres prix, un par quartier du client, fixés avec
-- Naakul dans l'espace d'administration (Restaurants → Tarifs de livraison).
-- Tant qu'un prix n'est pas fixé, le tarif commun s'applique, selon la distance entre les quartiers.
--
-- Aucune position GPS : le client choisit déjà son quartier. Rien de nouveau n'est collecté, les
-- déclarations Google Play et Apple ne changent pas.
--
-- Remplace 202612260002_service_fee_only.sql (inutile de l'appliquer avant). À APPLIQUER AVANT de
-- publier l'app : elle lit ses prix ici, et create_order refuse tout total différent.
--
-- Changer le tarif commun, sans republier l'app :
--   UPDATE delivery_tariffs SET fee_xaf = 750 WHERE fee_xaf = 500;
-- Placer un restaurant : son quartier, dans l'espace d'administration, ou
--   UPDATE restaurants SET zone = 'Moursal' WHERE name = '...';
--
-- Idempotent : rejouer ne remet ni les tarifs (communs ou propres à un restaurant) ni les quartiers modifiés depuis.
BEGIN;

-- Centre de chaque quartier : Overture Maps, version 2026-12-16 (données OpenStreetMap, licence ODbL).
-- Diguel : milieu de ses quatre secteurs. Les noms sont ceux de src/lib/localities.ts.
CREATE TABLE IF NOT EXISTS public.delivery_zones (
    name text PRIMARY KEY,
    lat  double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng  double precision NOT NULL CHECK (lng BETWEEN -180 AND 180)
);
INSERT INTO public.delivery_zones (name, lat, lng) VALUES
    ('Sabangali', 12.0931, 15.0575),
    ('Moursal', 12.0946, 15.0754),
    ('Farcha', 12.1216, 14.9908),
    ('N''Djari', 12.1231, 15.0950),
    ('Chagoua', 12.0932, 15.0874),
    ('Gassi', 12.0813, 15.1455),
    ('Ambatta', 12.1006, 15.1257),
    ('Diguel', 12.1430, 15.0770),
    ('Walya', 12.0572, 15.0997),
    ('Klémat', 12.1217, 15.0401)
ON CONFLICT (name) DO NOTHING;

-- Une ligne par tranche : le prix vaut pour toute distance strictement inférieure à max_km.
CREATE TABLE IF NOT EXISTS public.delivery_tariffs (
    max_km  double precision PRIMARY KEY CHECK (max_km > 0),
    fee_xaf integer NOT NULL CHECK (fee_xaf >= 0)
);
INSERT INTO public.delivery_tariffs (max_km, fee_xaf)
SELECT * FROM (VALUES (3::double precision, 500), (7, 1000), ('Infinity', 1500)) AS t(max_km, fee_xaf)
WHERE NOT EXISTS (SELECT 1 FROM public.delivery_tariffs);

ALTER TABLE public.delivery_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_tariffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_zones, public.delivery_tariffs FROM PUBLIC, anon, authenticated;

ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS zone text REFERENCES public.delivery_zones(name) ON UPDATE CASCADE;
-- Le quartier écrit dans l'adresse ; l'avenue Charles de Gaulle est la plus proche de Klémat.
UPDATE public.restaurants r SET zone = z.name FROM public.delivery_zones z
 WHERE r.zone IS NULL AND r.address ILIKE '%' || z.name || '%';
UPDATE public.restaurants SET zone = 'Klémat' WHERE zone IS NULL AND address ILIKE '%Charles de Gaulle%';

-- Le quartier fixe le prix que paient les clients : seul un administrateur le change.
GRANT UPDATE (zone) ON public.restaurants TO authenticated;
CREATE OR REPLACE FUNCTION public.guard_restaurant_zone()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.zone IS DISTINCT FROM OLD.zone AND auth.uid() IS NOT NULL AND NOT coalesce(public.is_admin(), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS restaurants_guard_zone ON public.restaurants;
CREATE TRIGGER restaurants_guard_zone BEFORE UPDATE OF zone ON public.restaurants
  FOR EACH ROW EXECUTE FUNCTION public.guard_restaurant_zone();

-- Distance à vol d'oiseau (haversine). Restaurant sans quartier : tranche du milieu, plutôt que de
-- bloquer ses commandes ; verify_remote.sql le signale.
CREATE OR REPLACE FUNCTION public.delivery_fee_xaf(p_from text, p_to text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.fee_xaf FROM delivery_tariffs t
   WHERE t.max_km > coalesce((
     SELECT 12742 * asin(least(1, sqrt(
              power(sin(radians(b.lat - a.lat) / 2), 2)
              + cos(radians(a.lat)) * cos(radians(b.lat)) * power(sin(radians(b.lng - a.lng) / 2), 2))))
       FROM delivery_zones a, delivery_zones b WHERE a.name = p_from AND b.name = p_to), 5)
   ORDER BY t.max_km LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.delivery_fee_xaf(text, text) FROM PUBLIC, anon, authenticated;

-- Les prix convenus avec chaque restaurant. Le plafond arrête une faute de frappe (5000 pour 500).
CREATE TABLE IF NOT EXISTS public.restaurant_delivery_fees (
    restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
    zone          text NOT NULL REFERENCES public.delivery_zones(name) ON UPDATE CASCADE ON DELETE CASCADE,
    fee_xaf       integer NOT NULL CHECK (fee_xaf BETWEEN 0 AND 5000),
    PRIMARY KEY (restaurant_id, zone)
);
ALTER TABLE public.restaurant_delivery_fees ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_delivery_fees FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.restaurant_delivery_fees TO authenticated;
DROP POLICY IF EXISTS "Admins set delivery fees" ON public.restaurant_delivery_fees;
CREATE POLICY "Admins set delivery fees" ON public.restaurant_delivery_fees FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- LE prix d'une livraison : celui du restaurant, sinon le tarif commun.
CREATE OR REPLACE FUNCTION public.restaurant_delivery_fee(p_restaurant uuid, p_zone text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT f.fee_xaf FROM restaurant_delivery_fees f WHERE f.restaurant_id = p_restaurant AND f.zone = p_zone),
    delivery_fee_xaf((SELECT r.zone FROM restaurants r WHERE r.id = p_restaurant), p_zone))
$$;
REVOKE ALL ON FUNCTION public.restaurant_delivery_fee(uuid, text) FROM PUBLIC, anon, authenticated;

-- La grille d'un restaurant pour l'administration : agreed = prix fixé avec lui, sinon proposition.
CREATE OR REPLACE FUNCTION public.restaurant_delivery_grid(p_restaurant uuid)
RETURNS TABLE (zone text, fee_xaf integer, agreed boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT z.name, restaurant_delivery_fee(p_restaurant, z.name),
      EXISTS (SELECT 1 FROM restaurant_delivery_fees f WHERE f.restaurant_id = p_restaurant AND f.zone = z.name)
    FROM delivery_zones z ORDER BY z.name;
END $$;
REVOKE ALL ON FUNCTION public.restaurant_delivery_grid(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restaurant_delivery_grid(uuid) TO authenticated;

-- Ce que l'app affiche : { "<id du restaurant>": prix } pour le quartier du client. Sans quartier (NULL) :
-- le prix le plus bas de chaque restaurant, affiché « dès … ».
CREATE OR REPLACE FUNCTION public.delivery_fees(p_zone text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_object_agg(r.id, CASE WHEN p_zone IS NULL
           THEN (SELECT min(restaurant_delivery_fee(r.id, z.name)) FROM delivery_zones z)
           ELSE restaurant_delivery_fee(r.id, p_zone) END), '{}'::jsonb)
    FROM restaurants r
   WHERE r.is_active AND (p_zone IS NULL OR EXISTS (SELECT 1 FROM delivery_zones z WHERE z.name = p_zone))
$$;
REVOKE ALL ON FUNCTION public.delivery_fees(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delivery_fees(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_order(payload jsonb)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_customer_id uuid := (payload->>'customer_id')::uuid;
    v_request_id  uuid := NULLIF(payload->>'client_request_id', '')::uuid;
    v_delivery_fee int;
    v_service_fee  int := 500;   -- = SERVICE_FEE_XAF (src/lib/pricing.ts)
    v_subtotal     int;
    v_total        int;
    v_cash         int := NULLIF(payload->>'cash_paid_with_xaf', '')::int;
    v_order        public.orders;
    v_restaurant public.restaurants;
    v_item jsonb;
    v_dish public.dishes;
    v_eta int;
BEGIN
    IF auth.uid() IS NULL OR v_customer_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    IF v_request_id IS NULL THEN RAISE EXCEPTION 'REQUEST_ID_REQUIRED' USING ERRCODE = '22023'; END IF;
    -- Serialize retries for this customer before checking the unique indexes.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_customer_id::text, 0));
    SELECT * INTO v_order FROM orders
      WHERE client_request_id = v_request_id AND customer_id = auth.uid();
    IF FOUND THEN RETURN v_order; END IF;

    SELECT * INTO v_restaurant FROM restaurants
      WHERE id = (payload->>'restaurant_id')::uuid FOR SHARE;
    IF NOT FOUND OR v_restaurant.is_active IS NOT TRUE OR v_restaurant.is_accepting_orders IS NOT TRUE THEN
        RAISE EXCEPTION 'RESTAURANT_CLOSED' USING ERRCODE = '22023';
    END IF;
    IF payload->>'payment_method' IS DISTINCT FROM 'cash'
      OR coalesce(payload->>'customer_phone', '') !~ '^\+235[0-9]{8}$'
      OR length(trim(coalesce(payload->>'customer_name', ''))) NOT BETWEEN 1 AND 120
      OR length(trim(coalesce(payload->>'delivery_address', ''))) NOT BETWEEN 5 AND 500
      OR length(coalesce(payload->>'delivery_note', '')) > 500 THEN
        RAISE EXCEPTION 'INVALID_CHECKOUT' USING ERRCODE = '22023';
    END IF;
    v_eta := CASE payload->>'delivery_zone'
      WHEN 'Sabangali' THEN 15 WHEN 'Moursal' THEN 20 WHEN 'Farcha' THEN 35
      WHEN 'N''Djari' THEN 30 WHEN 'Chagoua' THEN 25 WHEN 'Gassi' THEN 45
      WHEN 'Ambatta' THEN 30 WHEN 'Diguel' THEN 40 WHEN 'Walya' THEN 45 WHEN 'Klémat' THEN 10 END;
    IF v_eta IS NULL THEN RAISE EXCEPTION 'INVALID_ZONE' USING ERRCODE = '22023'; END IF;
    -- Les versions installées avant ce tarif n'envoient pas delivery_pricing : elles ont affiché 1500 F au
    -- client, elles restent à 1500 F. Quand plus personne ne les utilise, garder la branche 'zone' seule.
    v_delivery_fee := CASE WHEN payload->>'delivery_pricing' = 'zone'
      THEN public.restaurant_delivery_fee(v_restaurant.id, payload->>'delivery_zone') ELSE 1500 END;
    IF jsonb_typeof(payload->'items') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'INVALID_ITEMS' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(payload->'items') NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'INVALID_ITEMS' USING ERRCODE = '22023';
    END IF;
    v_subtotal := 0;
    -- Stable locking order avoids deadlocks between simultaneous baskets.
    FOR v_item IN SELECT value FROM jsonb_array_elements(payload->'items') ORDER BY value->>'dish_id' LOOP
        IF coalesce(v_item->>'qty', '') !~ '^[0-9]{1,2}$'
          OR (v_item->>'qty')::int NOT BETWEEN 1 AND 99
          OR length(coalesce(v_item->>'note', '')) > 160
          OR (v_item ? 'options' AND v_item->'options' NOT IN ('[]'::jsonb, 'null'::jsonb)) THEN
            RAISE EXCEPTION 'INVALID_ITEMS' USING ERRCODE = '22023';
        END IF;
        SELECT * INTO v_dish FROM dishes WHERE id = (v_item->>'dish_id')::uuid FOR SHARE;
        IF NOT FOUND OR v_dish.restaurant_id IS DISTINCT FROM v_restaurant.id OR v_dish.is_available IS NOT TRUE THEN
            RAISE EXCEPTION 'ITEM_UNAVAILABLE' USING ERRCODE = '22023';
        END IF;
        IF (v_item->>'price_xaf')::int IS DISTINCT FROM v_dish.price_xaf THEN
            RAISE EXCEPTION 'PRICE_CHANGED' USING ERRCODE = '22023';
        END IF;
        v_subtotal := v_subtotal + v_dish.price_xaf * (v_item->>'qty')::int;
    END LOOP;
    v_total := v_subtotal + v_delivery_fee + v_service_fee;
    IF (payload->>'total_xaf')::int IS DISTINCT FROM v_total
      OR (payload->>'subtotal_xaf')::int IS DISTINCT FROM v_subtotal
      OR (payload->>'delivery_fee_xaf')::int IS DISTINCT FROM v_delivery_fee THEN
        RAISE EXCEPTION 'PRICE_CHANGED' USING ERRCODE = '22023';
    END IF;
    IF v_cash IS NOT NULL AND v_cash < v_total THEN
        RAISE EXCEPTION 'INSUFFICIENT_CASH' USING ERRCODE = '22023';
    END IF;

    INSERT INTO orders (
        customer_id, customer_name, customer_phone,
        restaurant_id, restaurant_name,
        delivery_address, delivery_zone, delivery_note,
        delivery_lat, delivery_lng,
        subtotal_xaf, delivery_fee_xaf, total_xaf,
        payment_method, status, client_request_id,
        cash_paid_with_xaf, eta_minutes
    ) VALUES (
        v_customer_id,
        payload->>'customer_name',
        payload->>'customer_phone',
        (payload->>'restaurant_id')::uuid,
        v_restaurant.name,
        payload->>'delivery_address',
        payload->>'delivery_zone',
        payload->>'delivery_note',
        NULLIF(payload->>'delivery_lat', '')::double precision,
        NULLIF(payload->>'delivery_lng', '')::double precision,
        v_subtotal,
        v_delivery_fee,
        v_total,
        COALESCE(payload->>'payment_method', 'cash'),
        'PENDING',
        v_request_id,
        v_cash,
        v_eta
    )
    RETURNING * INTO v_order;
    -- L'index partiel `one_active_order_per_customer` fait échouer cet INSERT
    -- en 23505 si une commande active existe déjà → mappé côté client sur
    -- ACTIVE_ORDER_EXISTS.

    INSERT INTO order_items (order_id, dish_id, name, qty, price_xaf, note)
    SELECT
        v_order.id,
        d.id,
        d.name,
        LEAST(GREATEST((i->>'qty')::int, 1), 99),
        d.price_xaf,
        NULLIF(trim(i->>'note'), '')
    FROM jsonb_array_elements(payload->'items') AS i
    JOIN dishes d ON d.id = (i->>'dish_id')::uuid;

    RETURN v_order;
END $$;

REVOKE ALL ON FUNCTION public.create_order(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_order(jsonb) TO authenticated;
COMMIT;
