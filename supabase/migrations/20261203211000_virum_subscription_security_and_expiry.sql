-- VIRUM: harden subscription writes and expire access automatically.
-- Applied only to Supabase project mhvmjgyibehthmglnxge.
DROP POLICY IF EXISTS "Users can insert own subscription" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can update own subscription" ON public.subscriptions;

CREATE OR REPLACE FUNCTION public.expire_virum_subscriptions()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE updated_count integer;
BEGIN
  UPDATE public.subscriptions
  SET status = 'expired', updated_at = now()
  WHERE status = 'active'
    AND COALESCE(expires_at, current_period_end) <= now();
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  RETURN updated_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.expire_virum_subscriptions() FROM PUBLIC, anon, authenticated;

DO $block$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'virum-expire-subscriptions') THEN
    PERFORM cron.schedule('virum-expire-subscriptions','*/15 * * * *','SELECT public.expire_virum_subscriptions()');
  END IF;
END;
$block$;
