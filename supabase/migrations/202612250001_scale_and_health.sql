-- Requires 202609140001_notification_resilience.sql and 202609230001_order_lifecycle.sql.
-- Idempotent. Three production gaps, found by loading a 500 000-order copy of this schema:
--   1. every order write scanned the whole notification queue: a stopped push worker
--      slowed ordering down more and more. One write now costs one event.
--   2. technical tables grew for ever.
--   3. nothing said, in one call, whether the system is healthy.
BEGIN;

-- 1. Fault isolation -----------------------------------------------------------
-- The write hands over ITS event only; the scheduled job owns the backlog.
CREATE OR REPLACE FUNCTION public.notify_order_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_event uuid; endpoint text; secret text;
BEGIN
 IF TG_OP='UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 INSERT INTO order_notification_events(order_id,event_type,status,order_updated_at)
 VALUES(NEW.id,TG_OP,NEW.status,coalesce(NEW.updated_at,now())) ON CONFLICT DO NOTHING
 RETURNING id INTO v_event;
 -- Keep the insert outside the exception handler: persistence is required, speed is not.
 IF v_event IS NOT NULL THEN
   BEGIN
     SELECT value INTO endpoint FROM app_settings WHERE key='edge_url';
     SELECT value INTO secret FROM app_settings WHERE key='service_key';
     IF endpoint IS NOT NULL AND secret IS NOT NULL THEN
       PERFORM net.http_post(url:=endpoint,
         headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||secret),
         body:=jsonb_build_object('event_id',v_event), timeout_milliseconds:=10000);
       UPDATE order_notification_events SET dispatched_until=now()+interval '1 minute' WHERE id=v_event;
     END IF;
   EXCEPTION WHEN OTHERS THEN NULL; -- the scheduled job retries it
   END;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.notify_order_change() FROM PUBLIC, anon, authenticated;

-- The scheduled job is now the only one draining a backlog: 200 per minute, not 50.
CREATE OR REPLACE FUNCTION public.dispatch_order_notifications(maintenance boolean DEFAULT true)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE endpoint text; secret text; event record; dispatched integer := 0;
BEGIN
 IF maintenance THEN
   UPDATE order_notification_events SET completed_at=now(), failed_at=now(), locked_until=NULL
   WHERE completed_at IS NULL AND attempts>=10 AND (locked_until IS NULL OR locked_until<now());
 END IF;
 SELECT value INTO endpoint FROM app_settings WHERE key='edge_url';
 SELECT value INTO secret FROM app_settings WHERE key='service_key';
 IF endpoint IS NULL OR secret IS NULL THEN RETURN 0; END IF;
 FOR event IN SELECT id FROM order_notification_events
   WHERE completed_at IS NULL AND next_attempt_at<=now() AND attempts<10
     AND (locked_until IS NULL OR locked_until<now())
     AND (dispatched_until IS NULL OR dispatched_until<now())
   ORDER BY next_attempt_at LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
   BEGIN
     PERFORM net.http_post(url:=endpoint,
       headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||secret),
       body:=jsonb_build_object('event_id',event.id), timeout_milliseconds:=10000);
     UPDATE order_notification_events SET dispatched_until=now()+interval '1 minute' WHERE id=event.id;
     dispatched := dispatched+1;
   EXCEPTION WHEN OTHERS THEN
     UPDATE order_notification_events SET last_error='dispatch unavailable', next_attempt_at=now()+interval '1 minute' WHERE id=event.id;
   END;
 END LOOP;
 IF maintenance THEN
   BEGIN
     PERFORM net.http_post(url:=endpoint,
       headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||secret),
       body:='{"check_receipts":true}'::jsonb, timeout_milliseconds:=10000);
   EXCEPTION WHEN OTHERS THEN NULL;
   END;
 END IF;
 RETURN dispatched;
END $$;
REVOKE ALL ON FUNCTION public.dispatch_order_notifications(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_order_notifications(boolean) TO service_role;

-- 2. Retention -----------------------------------------------------------------
-- Finished notification events only (their receipts cascade). Orders are never
-- deleted: they are the restaurants' accounts. Bounded, so a large first run
-- cannot hold locks for long; the next run takes the rest.
CREATE OR REPLACE FUNCTION public.purge_technical_history(keep interval DEFAULT interval '30 days', batch integer DEFAULT 50000)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE purged integer;
BEGIN
 IF keep IS NULL OR keep < interval '7 days' OR batch IS NULL OR batch < 1 THEN RAISE EXCEPTION 'INVALID_RETENTION'; END IF;
 DELETE FROM order_notification_events WHERE id IN (
   SELECT id FROM order_notification_events
   WHERE completed_at < now() - keep LIMIT batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS purged = ROW_COUNT;
 -- pg_cron logs every run and never cleans up: the 15-second job alone writes 5 760 rows a day.
 IF to_regclass('cron.job_run_details') IS NOT NULL THEN
   BEGIN
     EXECUTE 'DELETE FROM cron.job_run_details WHERE end_time < now() - interval ''3 days''';
   EXCEPTION WHEN OTHERS THEN RAISE WARNING 'cron history not purged: %', SQLERRM;
   END;
 END IF;
 RETURN purged;
END $$;
REVOKE ALL ON FUNCTION public.purge_technical_history(interval, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_technical_history(interval, integer) TO service_role;
CREATE INDEX IF NOT EXISTS order_notification_events_completed_idx
  ON public.order_notification_events(completed_at) WHERE completed_at IS NOT NULL;

-- 3. Health --------------------------------------------------------------------
-- One row per promise the system makes. No personal data: counts and ages only.
CREATE OR REPLACE FUNCTION public.system_health()
RETURNS TABLE(check_name text, ok boolean, value numeric, detail text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
 SELECT 'notification_oldest_due_seconds', coalesce(max(age),0) < 300, coalesce(round(max(age)),0),
        'Plus vieille notification due et non envoyée (moins de 5 min attendu)'
   FROM (SELECT extract(epoch FROM now()-next_attempt_at)::numeric AS age FROM order_notification_events
         WHERE completed_at IS NULL AND next_attempt_at <= now()) due
 UNION ALL
 SELECT 'notification_failed_24h', count(*) = 0, count(*), 'Notifications abandonnées après 10 essais, sur 24 h'
   FROM order_notification_events WHERE completed_at > now()-interval '24 hours' AND failed_at IS NOT NULL
 UNION ALL
 SELECT 'orders_pending_over_30min', count(*) = 0, count(*), 'Commandes jamais acceptées ni expirées (job d''expiration arrêté)'
   FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED') AND status='PENDING' AND created_at < now()-interval '30 minutes'
 UNION ALL
 SELECT 'orders_open_over_6h', count(*) = 0, count(*), 'Commandes jamais clôturées : ces clients ne peuvent plus commander'
   FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED') AND created_at < now()-interval '6 hours'
$$;
REVOKE ALL ON FUNCTION public.system_health() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_health() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'naakul-purge-technical-history';
    PERFORM cron.schedule('naakul-purge-technical-history', '17 2 * * *', 'SELECT public.purge_technical_history()');
  ELSE
    RAISE NOTICE 'pg_cron absent: enable it, then run this file again to schedule the purge.';
  END IF;
END $$;
COMMIT;
