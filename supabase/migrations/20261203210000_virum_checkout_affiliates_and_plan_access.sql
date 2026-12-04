-- VIRUM only: previously reviewed and applied to Supabase project mhvmjgyibehthmglnxge.

-- This file documents the deployed migration for reproducibility.

CREATE OR REPLACE FUNCTION public.admin_grant_plan_for_days(_user_id uuid, _plan_id uuid, _days integer)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_end timestamptz;
BEGIN
 IF public.has_role(auth.uid(), 'admin') IS DISTINCT FROM true THEN RAISE EXCEPTION 'Acesso restrito ao administrador.' USING ERRCODE='42501'; END IF;
 IF _days IS NULL OR _days < 1 OR _days > 3650 THEN RAISE EXCEPTION 'Informe entre 1 e 3650 dias.' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.plans WHERE id = _plan_id AND is_active = true) THEN RAISE EXCEPTION 'Plano não encontrado ou inativo.'; END IF;
 v_end := now() + (_days * interval '1 day');
 PERFORM public.admin_grant_plan(_user_id,_plan_id);
 UPDATE public.subscriptions SET current_period_start=now(), current_period_end=v_end, expires_at=v_end, next_billing_date=NULL, cancel_at_period_end=false, updated_at=now() WHERE user_id=_user_id AND plan_id=_plan_id AND status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Não foi possível ajustar a validade do plano.'; END IF;
 RETURN v_end;
END; $function$;

CREATE OR REPLACE FUNCTION public.get_user_plan_access(_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_is_admin boolean;
  v_sub record;
  v_plan record;
  v_used int;
  v_period_start timestamptz;
  v_email text;
  v_unlimited boolean := false;
BEGIN
  IF auth.uid() IS DISTINCT FROM _user_id AND COALESCE(public.has_role(auth.uid(), 'admin'), false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  v_is_admin := public.has_role(_user_id, 'admin');
  IF v_is_admin THEN
    RETURN jsonb_build_object(
      'is_admin', true, 'has_subscription', false, 'plan_name', null,
      'looks_per_month', 0, 'looks_used', 0, 'looks_remaining', 0,
      'can_download_pdf', false, 'can_share', false
    );
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = _user_id;
  IF lower(coalesce(v_email,'')) = 'usuario@virum.test' THEN
    v_unlimited := true;
  END IF;

  SELECT * INTO v_sub FROM public.subscriptions
    WHERE user_id = _user_id AND status = 'active'
      AND COALESCE(expires_at, current_period_end) > now()
    ORDER BY updated_at DESC NULLS LAST LIMIT 1;

  IF NOT FOUND THEN
    IF v_unlimited THEN
      RETURN jsonb_build_object(
        'is_admin', false, 'has_subscription', true, 'unlimited', true,
        'plan_name', 'Ilimitado (Teste)',
        'looks_per_month', 999999, 'looks_used', 0, 'looks_remaining', 999999,
        'can_download_pdf', true, 'can_share', true
      );
    END IF;
    RETURN jsonb_build_object('is_admin', false, 'has_subscription', false);
  END IF;

  SELECT * INTO v_plan FROM public.plans WHERE id = v_sub.plan_id;
  IF NOT FOUND THEN
    SELECT * INTO v_plan FROM public.plans WHERE name = 'Plano Essencial' LIMIT 1;
  END IF;

  v_period_start := COALESCE(v_sub.current_period_start, date_trunc('month', now()));

  SELECT count(*) INTO v_used FROM public.diagnoses
    WHERE user_id = _user_id
      AND created_at >= v_period_start;

  IF v_unlimited THEN
    RETURN jsonb_build_object(
      'is_admin', false, 'has_subscription', true, 'unlimited', true,
      'plan_id', v_plan.id, 'plan_name', COALESCE(v_plan.name,'') || ' (Ilimitado)',
      'looks_per_month', 999999,
      'looks_used', v_used,
      'looks_remaining', 999999,
      'can_download_pdf', true, 'can_share', true,
      'period_end', v_sub.current_period_end
    );
  END IF;

  RETURN jsonb_build_object(
    'is_admin', false, 'has_subscription', true,
    'plan_id', v_plan.id, 'plan_name', v_plan.name,
    'looks_per_month', v_plan.looks_per_month,
    'looks_used', v_used,
    'looks_remaining', GREATEST(0, v_plan.looks_per_month - v_used),
    'can_download_pdf', COALESCE(v_plan.can_download_pdf, true),
    'can_share', COALESCE(v_plan.can_share, true),
    'period_end', v_sub.current_period_end
  );
END;
$function$;

CREATE TABLE IF NOT EXISTS public.affiliate_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  affiliate_id uuid NOT NULL REFERENCES public.affiliates(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_virum_affiliate_clicks_affiliate_date ON public.affiliate_clicks (affiliate_id, created_at DESC);
ALTER TABLE public.affiliate_clicks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.affiliate_clicks FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.track_affiliate_click(_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE aid uuid;
BEGIN
 IF _code IS NULL OR length(_code) NOT BETWEEN 3 AND 30 OR _code !~ '^[[:alnum:]_-]+$' THEN RETURN false; END IF;
 SELECT a.id INTO aid FROM public.affiliates a WHERE upper(a.code)=upper(_code) AND a.status='active' LIMIT 1;
 IF aid IS NULL THEN RETURN false; END IF;
 INSERT INTO public.affiliate_clicks(affiliate_id) VALUES(aid);
 RETURN true;
END; $function$;

CREATE OR REPLACE FUNCTION public.get_my_affiliate_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  a record;
  r jsonb;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO a FROM public.affiliates WHERE user_id = uid LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('has_affiliate', false);
  END IF;

  SELECT jsonb_build_object(
    'has_affiliate', true,
    'affiliate', jsonb_build_object(
      'id', a.id,
      'code', a.code,
      'status', a.status,
      'created_at', a.created_at
    ),
    'referrals_count', (SELECT count(*) FROM public.affiliate_referrals WHERE affiliate_id = a.id),
    'paying_count', (SELECT count(DISTINCT referred_user_id) FROM public.affiliate_commissions WHERE affiliate_id = a.id),
    'total_sold_cents', COALESCE((SELECT sum(plan_amount_cents) FROM public.affiliate_commissions WHERE affiliate_id = a.id AND status IN ('approved','paid')),0),
    'pending_commission_cents', COALESCE((SELECT sum(commission_cents) FROM public.affiliate_commissions WHERE affiliate_id = a.id AND status='pending'),0),
    'approved_commission_cents', COALESCE((SELECT sum(commission_cents) FROM public.affiliate_commissions WHERE affiliate_id = a.id AND status='approved'),0),
    'paid_commission_cents', COALESCE((SELECT sum(commission_cents) FROM public.affiliate_commissions WHERE affiliate_id = a.id AND status='paid'),0),
    'referrals', COALESCE((
      SELECT jsonb_agg(x ORDER BY x->>'created_at' DESC) FROM (
        SELECT jsonb_build_object(
          'referred_user_id', r.referred_user_id,
          'full_name', pr.full_name,
          'email', ru.email,
          'created_at', r.created_at,
          'plan_name', (
            SELECT pl.name FROM public.affiliate_commissions c
            LEFT JOIN public.plans pl ON pl.id = c.plan_id
            WHERE c.affiliate_id = a.id AND c.referred_user_id = r.referred_user_id
            ORDER BY c.created_at DESC LIMIT 1
          ),
          'plan_amount_cents', COALESCE((
            SELECT sum(plan_amount_cents) FROM public.affiliate_commissions
            WHERE affiliate_id = a.id AND referred_user_id = r.referred_user_id AND status IN ('approved','paid')
          ),0),
          'commission_cents', COALESCE((
            SELECT sum(commission_cents) FROM public.affiliate_commissions
            WHERE affiliate_id = a.id AND referred_user_id = r.referred_user_id AND status IN ('pending','approved','paid')
          ),0),
          'purchase_status', COALESCE((
            SELECT status FROM public.affiliate_commissions
            WHERE affiliate_id = a.id AND referred_user_id = r.referred_user_id
            ORDER BY created_at DESC LIMIT 1
          ), 'no_purchase')
        ) AS x
        FROM public.affiliate_referrals r
        LEFT JOIN public.profiles pr ON pr.user_id = r.referred_user_id
        LEFT JOIN auth.users ru ON ru.id = r.referred_user_id
        WHERE r.affiliate_id = a.id
      ) sub
    ), '[]'::jsonb)
  ) INTO r;

  r := r || jsonb_build_object('clicks_count', (SELECT count(*) FROM public.affiliate_clicks WHERE affiliate_id = a.id));
  RETURN r;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_grant_plan_for_days(uuid,uuid,integer) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.admin_grant_plan_for_days(uuid,uuid,integer) TO authenticated;

REVOKE ALL ON FUNCTION public.track_affiliate_click(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.track_affiliate_click(text) TO anon,authenticated;

CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_payment_id_unique ON public.payments (provider_payment_id);

NOTIFY pgrst, 'reload schema';