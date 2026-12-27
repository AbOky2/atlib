-- Run only against the disposable fixture, after 202612260003_delivery_by_distance.sql, with ON_ERROR_STOP=1.
BEGIN;
INSERT INTO restaurants(id,name,is_active,is_accepting_orders,zone) VALUES
 ('10000000-0000-4000-8000-0000000000b1','Distance',true,true,'Sabangali'),
 ('10000000-0000-4000-8000-0000000000b2','Sans quartier',true,true,NULL),
 ('10000000-0000-4000-8000-0000000000b3','Inactif',false,true,'Sabangali');
INSERT INTO dishes(id,restaurant_id,name,price_xaf,is_available) VALUES ('20000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-0000000000b1','Plat',3000,true);
INSERT INTO profiles(id,role,restaurant_id) VALUES ('30000000-0000-4000-8000-0000000000b1','customer',NULL),('30000000-0000-4000-8000-0000000000b2','customer',NULL),
 ('30000000-0000-4000-8000-0000000000b3','customer',NULL),('30000000-0000-4000-8000-0000000000b4','restaurant','10000000-0000-4000-8000-0000000000b1'),('30000000-0000-4000-8000-0000000000b5','admin',NULL);
DO $$ DECLARE bad text; BEGIN
 -- Every zone create_order accepts has a position; same zone is always the nearest price, and A to B costs B to A.
 IF (SELECT count(*) FROM delivery_zones) <> 10 THEN RAISE EXCEPTION 'zones'; END IF;
 SELECT string_agg(a.name||'→'||b.name, ', ') INTO bad FROM delivery_zones a, delivery_zones b
  WHERE delivery_fee_xaf(a.name,b.name) IS DISTINCT FROM delivery_fee_xaf(b.name,a.name) OR (a.name=b.name AND delivery_fee_xaf(a.name,b.name)<>500);
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'asymmetric: %', bad; END IF;
 IF delivery_fee_xaf('Sabangali','Moursal')<>500 OR delivery_fee_xaf('Sabangali','Diguel')<>1000 OR delivery_fee_xaf('Sabangali','Farcha')<>1500 OR delivery_fee_xaf(NULL,'Farcha')<>1000 THEN RAISE EXCEPTION 'tariff'; END IF;
END $$;
CREATE FUNCTION pg_temp.payload(customer text, zone text, fee int, total int, cash int, pricing text DEFAULT 'zone') RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object(
 'customer_id','30000000-0000-4000-8000-0000000000'||customer, 'client_request_id','40000000-0000-4000-8000-0000000000'||customer,
 'restaurant_id','10000000-0000-4000-8000-0000000000b1', 'customer_name','Test', 'customer_phone','+23566123456',
 'delivery_address','Sabangali, portail test', 'delivery_zone',zone, 'delivery_pricing',pricing, 'payment_method','cash',
 'subtotal_xaf',3000, 'delivery_fee_xaf',fee, 'total_xaf',total, 'cash_paid_with_xaf',cash,
 'items',jsonb_build_array(jsonb_build_object('dish_id','20000000-0000-4000-8000-0000000000b1','qty',1,'price_xaf',3000))) $$;
CREATE FUNCTION pg_temp.reject(p jsonb, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN PERFORM public.create_order(p);
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> expected THEN RAISE EXCEPTION 'expected %, got %', expected, SQLERRM; END IF;
  RETURN;
 END;
 RAISE EXCEPTION 'unexpected success: %', expected;
END $$;
SET LOCAL ROLE anon;
DO $$ DECLARE f jsonb := delivery_fees('Farcha'); BEGIN
 IF (f->>'10000000-0000-4000-8000-0000000000b1')::int <> 1500 OR (f->>'10000000-0000-4000-8000-0000000000b2')::int <> 1000 OR f ? '10000000-0000-4000-8000-0000000000b3' THEN RAISE EXCEPTION 'fees shown: %', f; END IF;
 IF (delivery_fees(NULL)->>'10000000-0000-4000-8000-0000000000b1')::int <> 500 THEN RAISE EXCEPTION 'lowest price'; END IF;
 IF delivery_fees('Paris') <> '{}'::jsonb THEN RAISE EXCEPTION 'unknown zone priced'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-0000000000b1', true);
SELECT pg_temp.reject(pg_temp.payload('b1','Farcha',500,4000,NULL),'PRICE_CHANGED');
SELECT pg_temp.reject(pg_temp.payload('b1','Farcha',0,3500,NULL),'PRICE_CHANGED');
SELECT pg_temp.reject(pg_temp.payload('b1','Sabangali',500,3500,NULL),'PRICE_CHANGED');
SELECT pg_temp.reject(pg_temp.payload('b1','Sabangali',500,4000,NULL,NULL),'PRICE_CHANGED');
SELECT pg_temp.reject(pg_temp.payload('b1','Paris',500,4000,NULL),'INVALID_ZONE');
SELECT pg_temp.reject(pg_temp.payload('b1','Farcha',1500,5000,4500),'INSUFFICIENT_CASH');
DO $$ DECLARE o orders; BEGIN
 o := create_order(pg_temp.payload('b1','Farcha',1500,5000,5000));
 IF o.total_xaf<>5000 OR o.delivery_fee_xaf<>1500 THEN RAISE EXCEPTION 'far order'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-0000000000b2', true);
DO $$ DECLARE o orders; BEGIN
 o := create_order(pg_temp.payload('b2','Moursal',500,4000,NULL));
 IF o.total_xaf<>4000 OR o.delivery_fee_xaf<>500 THEN RAISE EXCEPTION 'near order'; END IF;
END $$;
-- The app installed before this tariff: 1500 F everywhere, as it showed.
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-0000000000b3', true);
DO $$ DECLARE o orders; BEGIN
 o := create_order(pg_temp.payload('b3','Moursal',1500,5000,NULL,NULL));
 IF o.total_xaf<>5000 THEN RAISE EXCEPTION 'older app refused'; END IF;
END $$;
-- A restaurant cannot move itself to raise its price; an administrator can place it.
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-0000000000b4', true);
DO $$ BEGIN
 BEGIN UPDATE restaurants SET zone='Gassi' WHERE id='10000000-0000-4000-8000-0000000000b1'; RAISE EXCEPTION 'restaurant moved itself';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO restaurant_delivery_fees VALUES ('10000000-0000-4000-8000-0000000000b1','Farcha',5000); RAISE EXCEPTION 'restaurant set its own price';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM restaurant_delivery_grid('10000000-0000-4000-8000-0000000000b1'); RAISE EXCEPTION 'grid exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM 1 FROM delivery_tariffs; RAISE EXCEPTION 'tariffs exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-0000000000b5', true);
UPDATE restaurants SET zone='Gassi' WHERE id='10000000-0000-4000-8000-0000000000b1';
-- The price agreed with a restaurant replaces the common tariff, for it and that zone alone.
INSERT INTO restaurant_delivery_fees VALUES ('10000000-0000-4000-8000-0000000000b1','Farcha',750),('10000000-0000-4000-8000-0000000000b1','Walya',250);
DO $$ BEGIN
 IF (SELECT count(*) FILTER (WHERE agreed) || '/' || count(*) FROM restaurant_delivery_grid('10000000-0000-4000-8000-0000000000b1')) <> '2/10' THEN RAISE EXCEPTION 'grid'; END IF;
 IF (delivery_fees('Farcha')->>'10000000-0000-4000-8000-0000000000b1')::int <> 750 OR (delivery_fees(NULL)->>'10000000-0000-4000-8000-0000000000b1')::int <> 250
  OR (delivery_fees('Farcha')->>'10000000-0000-4000-8000-0000000000b2')::int <> 1000 THEN RAISE EXCEPTION 'agreed price not shown'; END IF;
 BEGIN UPDATE restaurant_delivery_fees SET fee_xaf=50000; RAISE EXCEPTION 'typo accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
UPDATE orders SET status='CANCELLED' WHERE customer_id='30000000-0000-4000-8000-0000000000b2';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-0000000000b2', true);
SELECT pg_temp.reject(jsonb_set(pg_temp.payload('b2','Farcha',1500,5000,NULL),'{client_request_id}','"90000000-0000-4000-8000-0000000000bf"'),'PRICE_CHANGED');
DO $$ DECLARE o orders; BEGIN
 o := create_order(jsonb_set(pg_temp.payload('b2','Farcha',750,4250,NULL),'{client_request_id}','"90000000-0000-4000-8000-0000000000bf"'));
 IF o.total_xaf<>4250 OR o.delivery_fee_xaf<>750 THEN RAISE EXCEPTION 'agreed price order'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT zone FROM restaurants WHERE id='10000000-0000-4000-8000-0000000000b1') <> 'Gassi' THEN RAISE EXCEPTION 'admin could not place it'; END IF;
END $$;
ROLLBACK;
