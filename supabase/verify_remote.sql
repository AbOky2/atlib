-- Lecture seule : état réellement déployé. À coller dans Supabase → SQL Editor.
-- N'affiche aucune valeur secrète (seulement la présence des clés).
--
-- L'éditeur n'affiche que le résultat de la DERNIÈRE instruction : tout est donc
-- rassemblé dans un seul tableau (section 1 = déploiement, 2 = jobs, 3 = policies).

-- Jobs planifiés. Sans pg_cron, la table cron.job n'existe pas et la référencer
-- directement ferait échouer TOUT le script (une seule transaction dans l'éditeur) :
-- on passe donc par du SQL dynamique, qui répond « absent » au lieu d'échouer.
CREATE OR REPLACE FUNCTION pg_temp.scheduled_jobs()
RETURNS TABLE(jobname text, schedule text, command text, active boolean)
LANGUAGE plpgsql AS $$
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RETURN QUERY SELECT 'pg_cron absent : Database → Extensions, puis rejouer 202609230001_order_lifecycle.sql'::text, NULL::text, NULL::text, false;
  ELSE
    RETURN QUERY EXECUTE 'SELECT jobname::text, schedule::text, command::text, active FROM cron.job ORDER BY jobname';
  END IF;
END $$;

-- Même précaution pour les comptes de revue : avant 202611170001, la table n'existe pas.
CREATE OR REPLACE FUNCTION pg_temp.review_account_ready()
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE ready boolean;
BEGIN
  IF to_regclass('public.review_accounts') IS NULL THEN RETURN false; END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM auth.users u JOIN public.review_accounts r ON lower(u.email) = r.email)' INTO ready;
  RETURN ready;
END $$;

-- Santé mesurée : avant 202612250001, la fonction n'existe pas.
CREATE OR REPLACE FUNCTION pg_temp.health()
RETURNS TABLE(check_name text, ok boolean, detail text) LANGUAGE plpgsql AS $$
BEGIN
  IF to_regprocedure('public.system_health()') IS NULL THEN
    RETURN QUERY SELECT 'santé : appliquer 202612250001_scale_and_health.sql'::text, false, NULL::text;
  ELSE
    RETURN QUERY EXECUTE 'SELECT ''santé : '' || check_name, ok, value::text || '' — '' || detail FROM public.system_health()';
  END IF;
END $$;

SELECT section, check_name, ok, detail FROM (
  SELECT 1 AS section, check_name, ok, detail FROM (VALUES
 ('create_order validée serveur (migration intégrité)',
   EXISTS (SELECT 1 FROM pg_proc WHERE proname='create_order' AND prosrc LIKE '%INVALID_ZONE%'), NULL),
 ('livraison : tarifs par restaurant et par quartier (202612260003, avant de publier l''app)',
   EXISTS (SELECT 1 FROM pg_proc WHERE proname='create_order' AND prosrc LIKE '%restaurant_delivery_fee(%'), NULL),
 ('chaque restaurant actif a un quartier (sert au tarif proposé)',
   (SELECT count(*) = 0 FROM public.restaurants r WHERE r.is_active AND to_jsonb(r)->>'zone' IS NULL),
   (SELECT string_agg(r.name, ', ') FROM public.restaurants r WHERE r.is_active AND to_jsonb(r)->>'zone' IS NULL)),
 ('garde des transitions de statut',
   EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='orders_guard_transition_v2'), NULL),
 ('une seule commande active par client',
   EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='one_active_order_per_customer'), NULL),
 ('file de notifications (outbox)',
   to_regclass('public.order_notification_events') IS NOT NULL, NULL),
 ('reprises bornées (migration résilience)',
   EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='order_notification_events' AND column_name='failed_at'), NULL),
 ('déclencheur de notification',
   EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='orders_notify_change'), NULL),
 ('suppression de compte (erase_customer_data + account_deletion_blocker)',
   (SELECT count(*) = 2 FROM pg_proc WHERE proname IN ('erase_customer_data','account_deletion_blocker')), NULL),
 ('motif d''annulation (migration cycle de vie)',
   EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='orders' AND column_name='cancellation_reason'), NULL),
 ('expiration des commandes fantômes à deux vitesses',
   EXISTS (SELECT 1 FROM pg_proc WHERE proname='expire_stale_orders' AND pronargs=2), NULL),
 ('heure d''acceptation (accepted_at)',
   EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='orders' AND column_name='accepted_at'), NULL),
 ('commandes des comptes de revue menées jusqu''à la livraison (advance_review_orders)',
   EXISTS (SELECT 1 FROM pg_proc WHERE proname='advance_review_orders'), NULL),
 ('une écriture de commande n''envoie que sa notification (migration charge)',
   EXISTS (SELECT 1 FROM pg_proc WHERE proname='notify_order_change' AND prosrc LIKE '%v_event%'), NULL),
 ('compte de revue présent dans Auth (sinon : le recréer avec la même adresse)',
   pg_temp.review_account_ready(), NULL),
 ('anon ne lit pas les commandes',
   NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants WHERE table_name='orders' AND grantee='anon' AND privilege_type='SELECT'), NULL),
 ('extension pg_net', EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_net'), NULL),
 ('extension pg_cron', EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron'), NULL),
 ('app_settings edge_url + service_key présents',
   (SELECT count(*) = 2 FROM public.app_settings WHERE key IN ('edge_url','service_key') AND coalesce(value,'') <> ''), NULL),
 ('RLS active sur orders / order_items / push_tokens / app_settings',
   (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('public.orders'::regclass,'public.order_items'::regclass,'public.push_tokens'::regclass,'public.app_settings'::regclass)), NULL),
 ('commandes PENDING de plus de 30 min (doit être 0 si le job d''expiration tourne)',
   (SELECT count(*) = 0 FROM public.orders WHERE status='PENDING' AND created_at < now() - interval '30 minutes'),
   (SELECT count(*)::text FROM public.orders WHERE status='PENDING' AND created_at < now() - interval '30 minutes')),
 ('commandes actives de plus de 6 h (client bloqué : une seule commande active)',
   (SELECT count(*) = 0 FROM public.orders WHERE status NOT IN ('DELIVERED','CANCELLED') AND created_at < now() - interval '6 hours'),
   (SELECT count(*)::text FROM public.orders WHERE status NOT IN ('DELIVERED','CANCELLED') AND created_at < now() - interval '6 hours')),
 ('taille de la base sous 400 Mo (plan gratuit : 500 Mo)', pg_database_size(current_database()) < 400 * 1024 * 1024,
   pg_size_pretty(pg_database_size(current_database()))),
 ('réponses pg_net (net._http_response) sous 50 Mo (vidées chaque nuit, 202612260001)',
   coalesce(pg_total_relation_size(to_regclass('net._http_response')), 0) < 50 * 1024 * 1024,
   pg_size_pretty(coalesce(pg_total_relation_size(to_regclass('net._http_response')), 0)))
) AS t(check_name, ok, detail)
  UNION ALL
  SELECT 2, 'job planifié : ' || jobname, active, coalesce(schedule || ' · ' || command, '') FROM pg_temp.scheduled_jobs()
  UNION ALL
  SELECT 2, h.check_name, h.ok, h.detail FROM pg_temp.health() h
  UNION ALL
  SELECT 3, 'policy ' || tablename || '.' || policyname, true, permissive || ' ' || cmd || ' — ' || coalesce(left(qual, 90), '(with check)')
  FROM pg_policies WHERE tablename IN ('orders','order_items')
) AS all_checks
ORDER BY section, check_name;
