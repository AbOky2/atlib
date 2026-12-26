-- Run only against the disposable fixture, after 202612250001_scale_and_health.sql, with ON_ERROR_STOP=1.
BEGIN;
DROP INDEX IF EXISTS active;
DELETE FROM order_notification_events;
UPDATE orders SET status='CANCELLED' WHERE status='PENDING' AND created_at < now()-interval '30 minutes';
CREATE SCHEMA IF NOT EXISTS net;
CREATE TABLE IF NOT EXISTS net.scale_calls(body jsonb);
CREATE OR REPLACE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN INSERT INTO net.scale_calls VALUES(body); RETURN 1; END $$;
DELETE FROM app_settings WHERE key IN ('edge_url','service_key');
INSERT INTO app_settings(key,value) VALUES ('edge_url','http://test.invalid'),('service_key','test');
DELETE FROM order_notification_events; DELETE FROM net.scale_calls;

INSERT INTO restaurants(id,name,is_active,is_accepting_orders) VALUES ('10000000-0000-4000-8000-000000000081','Charge',true,true);
ALTER TABLE orders DISABLE TRIGGER orders_notify_change;
INSERT INTO orders(id,restaurant_id,customer_id,status,delivery_address,delivery_fee_xaf,subtotal_xaf,total_xaf,payment_method) VALUES
 ('90000000-0000-4000-8000-000000000081','10000000-0000-4000-8000-000000000081','30000000-0000-4000-8000-000000000081','PENDING','a',1500,3000,5000,'cash');
ALTER TABLE orders ENABLE TRIGGER orders_notify_change;
-- A stopped worker: 300 events are due.
INSERT INTO order_notification_events(order_id,event_type,status,order_updated_at,next_attempt_at)
 SELECT '90000000-0000-4000-8000-000000000081','UPDATE','PENDING',now()-g*interval '1 minute',now()-interval '20 minutes' FROM generate_series(1,300) g;

DO $$
DECLARE n integer; e uuid;
BEGIN
 UPDATE orders SET status='ACCEPTED' WHERE id='90000000-0000-4000-8000-000000000081';
 SELECT count(*) INTO n FROM net.scale_calls;
 IF n <> 1 THEN RAISE EXCEPTION 'one write must send one event, sent %', n; END IF;
 SELECT id INTO e FROM order_notification_events WHERE status='ACCEPTED';
 IF NOT EXISTS (SELECT 1 FROM net.scale_calls WHERE body->>'event_id' = e::text) THEN RAISE EXCEPTION 'the write sent another event'; END IF;
 IF (SELECT dispatched_until FROM order_notification_events WHERE id=e) IS NULL THEN RAISE EXCEPTION 'event not leased: the job would send it twice'; END IF;
 -- Same status again: no event.
 UPDATE orders SET status='ACCEPTED' WHERE id='90000000-0000-4000-8000-000000000081';
 IF (SELECT count(*) FROM net.scale_calls) <> 1 THEN RAISE EXCEPTION 'unchanged status notified'; END IF;
 -- The job drains the backlog, in bounded batches.
 IF public.dispatch_order_notifications() <> 200 OR public.dispatch_order_notifications() <> 100 THEN RAISE EXCEPTION 'backlog not drained'; END IF;
 IF (SELECT ok FROM public.system_health() WHERE check_name='notification_oldest_due_seconds') THEN RAISE EXCEPTION 'health misses a stopped worker'; END IF;
END $$;

-- A failing transport never blocks the order.
CREATE OR REPLACE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'down'; END $$;
UPDATE orders SET status='PREPARING' WHERE id='90000000-0000-4000-8000-000000000081';
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM order_notification_events WHERE status='PREPARING' AND completed_at IS NULL AND dispatched_until IS NULL) THEN
   RAISE EXCEPTION 'event lost when the transport is down'; END IF;
END $$;

-- Retention: finished and old only.
UPDATE order_notification_events SET created_at=now()-interval '90 days', order_updated_at=now()-interval '90 days' WHERE status='PREPARING'; -- old, still pending
UPDATE order_notification_events SET completed_at=now()-interval '40 days' WHERE status='ACCEPTED';
UPDATE order_notification_events SET completed_at=now(), failed_at=now() WHERE status='PENDING';
INSERT INTO order_push_receipts(id,event_id,token) SELECT 'purge-me', id, 't' FROM order_notification_events WHERE status='ACCEPTED';
DO $$ BEGIN
 IF (SELECT value FROM public.system_health() WHERE check_name='notification_failed_24h') <> 300 THEN RAISE EXCEPTION 'health misses dead letters'; END IF;
 IF public.purge_technical_history() <> 1 THEN RAISE EXCEPTION 'wrong purge count'; END IF;
 IF EXISTS (SELECT 1 FROM order_push_receipts WHERE id='purge-me') THEN RAISE EXCEPTION 'receipt survived its event'; END IF;
 IF NOT EXISTS (SELECT 1 FROM order_notification_events WHERE status='PREPARING') THEN RAISE EXCEPTION 'a pending event was purged'; END IF;
 IF (SELECT count(*) FROM order_notification_events WHERE status='PENDING') <> 300 THEN RAISE EXCEPTION 'a recent event was purged'; END IF;
 IF NOT EXISTS (SELECT 1 FROM orders WHERE id='90000000-0000-4000-8000-000000000081') THEN RAISE EXCEPTION 'an order was purged'; END IF;
 BEGIN PERFORM public.purge_technical_history(interval '1 day'); RAISE EXCEPTION 'retention floor not enforced';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'INVALID_RETENTION' THEN RAISE; END IF; END;
END $$;
ROLLBACK;

DO $$ BEGIN
 IF has_function_privilege('authenticated','public.system_health()','EXECUTE') OR has_function_privilege('anon','public.system_health()','EXECUTE') THEN RAISE EXCEPTION 'health is public'; END IF;
 IF has_function_privilege('authenticated','public.purge_technical_history(interval,integer)','EXECUTE') THEN RAISE EXCEPTION 'customers may purge'; END IF;
 IF has_function_privilege('authenticated','public.dispatch_order_notifications(boolean)','EXECUTE') THEN RAISE EXCEPTION 'customers may dispatch'; END IF;
 IF NOT has_function_privilege('service_role','public.system_health()','EXECUTE') THEN RAISE EXCEPTION 'service_role cannot read health'; END IF;
END $$;
