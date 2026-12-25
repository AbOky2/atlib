-- Comptes de revue (App Store, Google Play) : leurs commandes avancent seules.
--
-- Pendant une revue, personne ne veille sur le dashboard. Le 21 octobre 2026, la
-- commande de l'examinateur Apple est restée « en attente » puis a expiré
-- (NO_RESPONSE) ; tout ce qu'il a pu tenter entre-temps (repasser commande,
-- supprimer le compte) butait sur « Commande en cours », lu comme une erreur :
-- rejet 2.1(a), « Order completion ». scripts/auto-restaurant.cjs faisait ce
-- travail depuis un ordinateur allumé ; c'est désormais la base qui s'en charge.
--
-- Seuls les comptes listés dans review_accounts sont concernés, par e-mail : un
-- vrai client n'est jamais touché, et un compte de revue supprimé puis recréé
-- avec la même adresse reste couvert. Chaque étape reste affichée au moins
-- `step_after` (trois fois plus pour « en route », le temps que l'examinateur
-- puisse confirmer lui-même la réception). Chaque changement passe par le
-- déclencheur de transitions et la file de notifications, comme une action du
-- restaurant : l'examinateur reçoit les mêmes pushes qu'un vrai client.
--
-- Requires 202609230001_order_lifecycle.sql (transitions, accepted_at).
BEGIN;

CREATE TABLE IF NOT EXISTS public.review_accounts (
  email text PRIMARY KEY CHECK (email = lower(btrim(email))),
  label text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.review_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.review_accounts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.review_accounts TO service_role;

-- Le compte de démonstration renseigné dans App Store Connect et Play Console
-- (store/LISTING.md). Rejouable.
INSERT INTO public.review_accounts(email, label)
VALUES ('testadmin@test.td', 'Compte de revue App Store / Google Play')
ON CONFLICT (email) DO NOTHING;

CREATE OR REPLACE FUNCTION public.advance_review_orders(step_after interval DEFAULT interval '45 seconds')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE moved integer;
BEGIN
 IF step_after IS NULL OR step_after < interval '15 seconds' OR step_after > interval '10 minutes' THEN
   RAISE EXCEPTION 'INVALID_STEP' USING ERRCODE = '22023';
 END IF;
 UPDATE public.orders o SET
   status = CASE o.status
     WHEN 'PENDING' THEN 'ACCEPTED'
     WHEN 'ACCEPTED' THEN 'PREPARING'
     WHEN 'PREPARING' THEN 'READY'
     WHEN 'READY' THEN 'OUT_FOR_DELIVERY'
     WHEN 'OUT_FOR_DELIVERY' THEN 'DELIVERED'
   END,
   updated_at = now()
  WHERE o.status IN ('PENDING','ACCEPTED','PREPARING','READY','OUT_FOR_DELIVERY')
    AND o.customer_id IN (
      SELECT u.id FROM auth.users u JOIN public.review_accounts r ON lower(u.email) = r.email
    )
    AND coalesce(o.updated_at, o.created_at) < now()
      - CASE WHEN o.status = 'OUT_FOR_DELIVERY' THEN step_after * 3 ELSE step_after END;
 GET DIAGNOSTICS moved = ROW_COUNT;
 RETURN moved;
END $$;
REVOKE ALL ON FUNCTION public.advance_review_orders(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.advance_review_orders(interval) TO service_role;

-- Job planifié, comme l'expiration : toutes les 15 s si pg_cron accepte les
-- secondes (1.5+), sinon chaque minute. Sans l'extension, la migration passe et
-- verify_remote.sql le signale.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'naakul-review-autopilot';
    BEGIN
      PERFORM cron.schedule('naakul-review-autopilot', '15 seconds', 'SELECT public.advance_review_orders()');
    EXCEPTION WHEN OTHERS THEN
      PERFORM cron.schedule('naakul-review-autopilot', '* * * * *', 'SELECT public.advance_review_orders()');
    END;
    RAISE NOTICE 'Job pg_cron naakul-review-autopilot planifié.';
  ELSE
    RAISE NOTICE 'pg_cron absent : activer l''extension puis rejouer ce bloc.';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Planification pg_cron ignorée : %', SQLERRM;
END $$;
COMMIT;
