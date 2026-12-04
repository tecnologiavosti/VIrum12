-- VIRUM project mhvmjgyibehthmglnxge — database changes already applied.
CREATE TABLE IF NOT EXISTS public.subscription_payment_activations (
  payment_id uuid PRIMARY KEY REFERENCES public.payments(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES public.plans(id),
  activated_at timestamptz NOT NULL DEFAULT now(),
  period_end timestamptz NOT NULL
);
ALTER TABLE public.subscription_payment_activations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_payment_activations FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS idx_virum_activations_user ON public.subscription_payment_activations(user_id,activated_at DESC);
CREATE OR REPLACE FUNCTION public.activate_virum_approved_payment(_payment_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_payment public.payments%ROWTYPE;
  v_end timestamptz;
  v_start timestamptz;
  v_previous_end timestamptz;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-only payment activation' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_payment FROM public.payments WHERE id = _payment_id AND status='approved';
  IF NOT FOUND OR v_payment.plan_id IS NULL OR v_payment.amount_cents IS NULL OR v_payment.amount_cents<=0 THEN
    RAISE EXCEPTION 'Payment not approved, invalid or missing plan' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_payment.user_id::text,0));
  IF EXISTS (SELECT 1 FROM public.subscription_payment_activations WHERE payment_id=_payment_id) THEN
    RETURN false;
  END IF;
  SELECT COALESCE(expires_at,current_period_end) INTO v_previous_end
    FROM public.subscriptions WHERE user_id=v_payment.user_id FOR UPDATE;
  v_start := now();
  v_end := GREATEST(now(),COALESCE(v_previous_end,now())) + interval '30 days';
  INSERT INTO public.subscription_payment_activations(payment_id,user_id,plan_id,period_end)
    VALUES(v_payment.id,v_payment.user_id,v_payment.plan_id,v_end);
  INSERT INTO public.subscriptions(user_id,plan_id,plan,status,current_period_start,current_period_end,expires_at,next_billing_date,cancel_at_period_end,updated_at)
    VALUES(v_payment.user_id,v_payment.plan_id,'monthly','active',v_start,v_end,v_end,v_end,false,now())
    ON CONFLICT(user_id) DO UPDATE SET
      plan_id=EXCLUDED.plan_id,plan=EXCLUDED.plan,status='active',
      current_period_start=EXCLUDED.current_period_start,
      current_period_end=EXCLUDED.current_period_end,expires_at=EXCLUDED.expires_at,
      next_billing_date=EXCLUDED.next_billing_date,
      cancel_at_period_end=false,updated_at=now();
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public.activate_virum_approved_payment(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.activate_virum_approved_payment(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.process_affiliate_commission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  ref_affiliate_id uuid;
  pct numeric;
  commission_val integer;
BEGIN
  IF NEW.status NOT IN ('approved','paid') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;
  IF NEW.amount_cents IS NULL OR NEW.amount_cents <= 0 THEN
    RETURN NEW;
  END IF;
  IF public.has_role(NEW.user_id, 'admin') THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.affiliate_commissions WHERE payment_id = NEW.id) THEN
    RETURN NEW;
  END IF;

  SELECT r.affiliate_id INTO ref_affiliate_id
    FROM public.affiliate_referrals r
    JOIN public.affiliates a ON a.id = r.affiliate_id
   WHERE r.referred_user_id = NEW.user_id
     AND a.status = 'active'
     AND NOT public.has_role(a.user_id,'admin')
   LIMIT 1;

  IF ref_affiliate_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE((value#>>'{}')::numeric, 20) INTO pct
    FROM public.site_settings WHERE key = 'affiliate_commission_percent';
  IF pct IS NULL THEN pct := 20; END IF;

  commission_val := floor(NEW.amount_cents * pct / 100.0)::int;

  INSERT INTO public.affiliate_commissions (
    affiliate_id, referred_user_id, payment_id, plan_id,
    plan_amount_cents, commission_percent, commission_cents, status
  ) VALUES (
    ref_affiliate_id, NEW.user_id, NEW.id, NEW.plan_id,
    NEW.amount_cents, pct, commission_val, 'pending'
  ) ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$function$;
