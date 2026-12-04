-- Applied to VIRUM Supabase project mhvmjgyibehthmglnxge.
-- Payment activation is protected by payment_id uniqueness and a user-scoped advisory lock.
-- Affiliate commission insertion ignores concurrent duplicate payment callbacks.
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
