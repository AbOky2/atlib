-- Run only against the disposable fixture, after 202612260002_service_fee_only.sql, with ON_ERROR_STOP=1.
BEGIN;
INSERT INTO restaurants(id,name,is_active,is_accepting_orders) VALUES ('10000000-0000-4000-8000-0000000000a1','Frais',true,true);
INSERT INTO dishes(id,restaurant_id,name,price_xaf,is_available) VALUES ('20000000-0000-4000-8000-0000000000a1','10000000-0000-4000-8000-0000000000a1','Plat',3000,true);
INSERT INTO profiles(id,role) VALUES ('30000000-0000-4000-8000-0000000000a1','customer'),('30000000-0000-4000-8000-0000000000a2','customer');
CREATE FUNCTION pg_temp.payload(customer text, fee int, total int, cash int) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object(
 'customer_id','30000000-0000-4000-8000-0000000000'||customer, 'client_request_id','40000000-0000-4000-8000-0000000000'||customer,
 'restaurant_id','10000000-0000-4000-8000-0000000000a1', 'customer_name','Test', 'customer_phone','+23566123456',
 'delivery_address','Sabangali, portail test', 'delivery_zone','Sabangali', 'payment_method','cash',
 'subtotal_xaf',3000, 'delivery_fee_xaf',fee, 'total_xaf',total, 'cash_paid_with_xaf',cash,
 'items',jsonb_build_array(jsonb_build_object('dish_id','20000000-0000-4000-8000-0000000000a1','qty',1,'price_xaf',3000))) $$;
CREATE FUNCTION pg_temp.reject(p jsonb, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN PERFORM public.create_order(p);
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> expected THEN RAISE EXCEPTION 'expected %, got %', expected, SQLERRM; END IF;
  RETURN;
 END;
 RAISE EXCEPTION 'unexpected success: %', expected;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-0000000000a1', true);
-- Skipping the service fee, a made-up delivery fee, a fee that is not in the total: all refused.
SELECT pg_temp.reject(pg_temp.payload('a1',0,3000,NULL),'PRICE_CHANGED');
SELECT pg_temp.reject(pg_temp.payload('a1',700,4200,NULL),'PRICE_CHANGED');
SELECT pg_temp.reject(pg_temp.payload('a1',-500,3000,NULL),'PRICE_CHANGED');
SELECT pg_temp.reject(pg_temp.payload('a1',0,5000,NULL),'PRICE_CHANGED');
SELECT pg_temp.reject(pg_temp.payload('a1',1500,3500,NULL),'PRICE_CHANGED');
SELECT pg_temp.reject(pg_temp.payload('a1',NULL,3500,NULL),'PRICE_CHANGED');
SELECT pg_temp.reject(pg_temp.payload('a1',0,3500,3000),'INSUFFICIENT_CASH');
DO $$ DECLARE o orders; BEGIN
 o := public.create_order(pg_temp.payload('a1',0,3500,3500));
 IF o.total_xaf <> 3500 OR o.delivery_fee_xaf <> 0 OR o.subtotal_xaf <> 3000 THEN RAISE EXCEPTION 'new app: wrong total'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-0000000000a2', true);
DO $$ DECLARE o orders; BEGIN
 o := public.create_order(pg_temp.payload('a2',1500,5000,NULL));
 IF o.total_xaf <> 5000 OR o.delivery_fee_xaf <> 1500 THEN RAISE EXCEPTION 'older app: order refused or repriced'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('anon','public.create_order(jsonb)','EXECUTE') THEN RAISE EXCEPTION 'anon can order'; END IF;
END $$;
ROLLBACK;
