-- Run only against the disposable fixture, after 202612260001_free_plan_size.sql, with ON_ERROR_STOP=1.
DO $$
DECLARE stale record; fresh record;
BEGIN
 IF (SELECT count(*) FROM net._http_response) <> 0 THEN RAISE EXCEPTION 'pg_net responses not cleared'; END IF;
 SELECT completed_at, failed_at, last_error INTO stale FROM order_notification_events
  WHERE order_id='90000000-0000-4000-8000-000000000091' AND status='CANCELLED';
 IF stale.completed_at IS NULL THEN RAISE EXCEPTION 'a months-old event is still due: it would notify the customer now'; END IF;
 IF stale.last_error IS DISTINCT FROM 'obsolete' THEN RAISE EXCEPTION 'obsolete event not labelled'; END IF;
 IF stale.failed_at IS NOT NULL THEN RAISE EXCEPTION 'an obsolete event is not a failure (system_health would turn red)'; END IF;
 SELECT completed_at INTO fresh FROM order_notification_events
  WHERE order_id='90000000-0000-4000-8000-000000000091' AND status='ACCEPTED';
 IF fresh.completed_at IS NOT NULL THEN RAISE EXCEPTION 'a fresh event was dropped'; END IF;
END $$;
