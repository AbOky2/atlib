-- Run only against the disposable fixture, after 202611170001_review_autopilot.sql, with ON_ERROR_STOP=1.
BEGIN;
-- Several live orders for ONE review account below, on purpose: the per-customer
-- active-order index is dropped inside this throwaway transaction only.
DROP INDEX IF EXISTS active;
INSERT INTO restaurants(id,name,is_active,is_accepting_orders) VALUES ('10000000-0000-4000-8000-000000000071','Revue',true,true);
-- The review account is matched by e-mail, whatever its case in Auth.
INSERT INTO auth.users(id,email) VALUES
 ('30000000-0000-4000-8000-000000000071','TestAdmin@test.td'),
 ('30000000-0000-4000-8000-000000000072','vrai.client@example.td');
INSERT INTO orders(id,restaurant_id,customer_id,status,delivery_address,delivery_fee_xaf,subtotal_xaf,total_xaf,payment_method,created_at,updated_at) VALUES
 -- review account, waiting long enough → one step each
 ('90000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000071','30000000-0000-4000-8000-000000000071','PENDING','a',1500,3000,5000,'cash',now()-interval '1 minute',now()-interval '1 minute'),
 ('90000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000071','30000000-0000-4000-8000-000000000071','READY','a',1500,3000,5000,'cash',now()-interval '5 minutes',now()-interval '1 minute'),
 ('90000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000071','30000000-0000-4000-8000-000000000071','OUT_FOR_DELIVERY','a',1500,3000,5000,'cash',now()-interval '9 minutes',now()-interval '3 minutes'),
 -- review account, step still on screen → untouched
 ('90000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000071','30000000-0000-4000-8000-000000000071','PENDING','a',1500,3000,5000,'cash',now(),now()),
 ('90000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000071','30000000-0000-4000-8000-000000000071','OUT_FOR_DELIVERY','a',1500,3000,5000,'cash',now()-interval '9 minutes',now()-interval '1 minute'),
 -- review account, finished → untouched
 ('90000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000071','30000000-0000-4000-8000-000000000071','CANCELLED','a',1500,3000,5000,'cash',now()-interval '1 hour',now()-interval '1 hour'),
 -- a real customer, waiting for a long time → never touched
 ('90000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000071','30000000-0000-4000-8000-000000000072','PENDING','a',1500,3000,5000,'cash',now()-interval '10 minutes',now()-interval '10 minutes');

-- Every order that does not belong to the review account, as it was before the run.
CREATE TEMP TABLE others_before ON COMMIT DROP AS
  SELECT id, status, updated_at FROM orders WHERE customer_id IS DISTINCT FROM '30000000-0000-4000-8000-000000000071';

DO $$
DECLARE moved integer;
BEGIN
 moved := public.advance_review_orders();
 IF moved <> 3 THEN RAISE EXCEPTION 'expected 3 steps, got %', moved; END IF;
 IF (SELECT status FROM orders WHERE id='90000000-0000-4000-8000-000000000001') <> 'ACCEPTED' THEN RAISE EXCEPTION 'pending review order not accepted'; END IF;
 IF (SELECT accepted_at FROM orders WHERE id='90000000-0000-4000-8000-000000000001') IS NULL THEN RAISE EXCEPTION 'accepted_at not stamped by the transition guard'; END IF;
 IF (SELECT status FROM orders WHERE id='90000000-0000-4000-8000-000000000002') <> 'OUT_FOR_DELIVERY' THEN RAISE EXCEPTION 'ready review order not sent'; END IF;
 IF (SELECT status FROM orders WHERE id='90000000-0000-4000-8000-000000000003') <> 'DELIVERED' THEN RAISE EXCEPTION 'delivery not completed'; END IF;
 IF (SELECT status FROM orders WHERE id='90000000-0000-4000-8000-000000000004') <> 'PENDING' THEN RAISE EXCEPTION 'a fresh step was skipped'; END IF;
 IF (SELECT status FROM orders WHERE id='90000000-0000-4000-8000-000000000005') <> 'OUT_FOR_DELIVERY' THEN RAISE EXCEPTION 'reception confirmed before the customer could do it'; END IF;
 IF (SELECT status FROM orders WHERE id='90000000-0000-4000-8000-000000000006') <> 'CANCELLED' THEN RAISE EXCEPTION 'a finished order moved'; END IF;
 IF (SELECT status FROM orders WHERE id='90000000-0000-4000-8000-000000000007') <> 'PENDING' THEN RAISE EXCEPTION 'a real customer order was touched'; END IF;
 IF EXISTS (SELECT 1 FROM orders o JOIN others_before b USING (id)
            WHERE o.status IS DISTINCT FROM b.status OR o.updated_at IS DISTINCT FROM b.updated_at) THEN
   RAISE EXCEPTION 'another customer order was touched';
 END IF;
 -- Same path as a restaurant action: the customer push is queued.
 IF NOT EXISTS (SELECT 1 FROM order_notification_events WHERE order_id='90000000-0000-4000-8000-000000000001' AND status='ACCEPTED') THEN
   RAISE EXCEPTION 'no notification queued for the review customer';
 END IF;
 -- Running again at once moves nothing: every step stays on screen.
 IF public.advance_review_orders() <> 0 THEN RAISE EXCEPTION 'steps chained without delay'; END IF;
 BEGIN PERFORM public.advance_review_orders(interval '1 second'); RAISE EXCEPTION 'step bound not enforced';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'INVALID_STEP' THEN RAISE; END IF; END;
 BEGIN PERFORM public.advance_review_orders(NULL); RAISE EXCEPTION 'null step accepted';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'INVALID_STEP' THEN RAISE; END IF; END;
END $$;
ROLLBACK;

-- Neither customers nor anonymous visitors may run it, read the list or add to it.
DO $$ BEGIN
 IF has_function_privilege('authenticated', 'public.advance_review_orders(interval)', 'EXECUTE') THEN RAISE EXCEPTION 'authenticated may run the autopilot'; END IF;
 IF has_function_privilege('anon', 'public.advance_review_orders(interval)', 'EXECUTE') THEN RAISE EXCEPTION 'anon may run the autopilot'; END IF;
 IF NOT has_function_privilege('service_role', 'public.advance_review_orders(interval)', 'EXECUTE') THEN RAISE EXCEPTION 'service_role cannot run the autopilot'; END IF;
 IF has_table_privilege('authenticated', 'public.review_accounts', 'SELECT') OR has_table_privilege('authenticated', 'public.review_accounts', 'INSERT') THEN RAISE EXCEPTION 'customers can see or extend the review list'; END IF;
 IF has_table_privilege('anon', 'public.review_accounts', 'SELECT') THEN RAISE EXCEPTION 'anon can read the review list'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.review_accounts WHERE email = 'testadmin@test.td') THEN RAISE EXCEPTION 'review account not seeded'; END IF;
END $$;

-- Lower-case only: an e-mail typed with capitals would silently never match.
DO $$ BEGIN
 BEGIN INSERT INTO public.review_accounts(email) VALUES ('Autre@Test.td'); RAISE EXCEPTION 'mixed-case e-mail accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
