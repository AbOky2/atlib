-- Plan gratuit Supabase (500 Mo) : la base pesait 1,6 Go, dont 1,57 Go pour net._http_response.
--
-- pg_net garde la réponse de chaque appel HTTP six heures, puis l'efface. Mais son
-- processus ne déclare pas ces écritures aux statistiques : l'autovacuum ne voit
-- jamais de lignes mortes dans cette table et ne la nettoie jamais (aucun passage
-- en production). L'espace des réponses effacées n'est pas réutilisé et la table
-- grossit sans fin. Le job de reprise y ajoutait environ 16 000 réponses par jour :
-- notify-order refusait chaque appel (401, voir supabase/functions/notify-order/auth.ts)
-- et les mêmes événements repartaient chaque minute.
--
-- 1. Vider la table rend l'espace au disque tout de suite. Ce ne sont que des
--    réponses de débogage : aucun code ne les lit.
-- 2. pg_cron la vide ensuite chaque nuit. Pas un VACUUM : la table appartient à
--    supabase_admin, et PostgreSQL ignore (simple avertissement) le VACUUM d'un
--    rôle qui n'est pas propriétaire. TRUNCATE, lui, est un droit accordé.
-- 3. Les événements jamais envoyés depuis plus d'un jour sont classés obsolètes.
--    Sinon, une fois notify-order réparée, des clients recevraient « Commande
--    annulée » pour des commandes vieilles de plusieurs mois.
--
-- Idempotent. Sans pg_net ni pg_cron (base de test), seule l'étape 3 s'applique.
-- Requires 202609140001_notification_resilience.sql (last_error).
BEGIN;

DO $$
BEGIN
  IF to_regclass('net._http_response') IS NOT NULL THEN
    TRUNCATE net._http_response;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('naakul-vacuum-http-responses', 'naakul-clear-http-responses');
    IF to_regclass('net._http_response') IS NOT NULL THEN
      -- lock_timeout : si pg_net écrit à cet instant, on renonce jusqu'à la nuit suivante.
      PERFORM cron.schedule('naakul-clear-http-responses', '23 2 * * *', 'SET lock_timeout = ''10s''; TRUNCATE net._http_response');
    END IF;
    -- Historique des jobs : purge_technical_history (202612250001) le borne ensuite à trois jours.
    DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days';
  END IF;
END $$;

UPDATE public.order_notification_events
   SET completed_at = now(), last_error = 'obsolete'
 WHERE completed_at IS NULL AND created_at < now() - interval '1 day';

COMMIT;
