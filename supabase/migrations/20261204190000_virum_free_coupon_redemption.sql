-- VIRUM only, project mhvmjgyibehthmglnxge.
-- Applied to Supabase, and recorded here for reproducibility.
CREATE OR REPLACE FUNCTION public.redeem_virum_free_coupon(_user_id uuid, _plan_id uuid, _code text, _reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c public.coupons%ROWTYPE; p public.plans%ROWTYPE; discount integer;
 used_count integer; v_end timestamptz; v_existing uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-only redemption' USING ERRCODE='42501'; END IF;
 IF _user_id IS NULL OR _plan_id IS NULL OR _code IS NULL OR length(_reference) NOT BETWEEN 10 AND 200 THEN
   RAISE EXCEPTION 'Invalid redemption parameters' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM public.coupons WHERE lower(code)=lower(_code) AND is_active=true FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cupom inválido'; END IF;
 SELECT * INTO p FROM public.plans WHERE id=_plan_id AND is_active=true;
 IF NOT FOUND THEN RAISE EXCEPTION 'Plano inválido'; END IF;
 IF (c.starts_at IS NOT NULL AND c.starts_at>now()) OR (c.ends_at IS NOT NULL AND c.ends_at<now())
   OR (c.applies_to_plan_id IS NOT NULL AND c.applies_to_plan_id<>_plan_id) THEN
   RAISE EXCEPTION 'Cupom indisponível para o plano'; END IF;
 IF c.discount_type='percent' THEN discount:=floor(p.price_cents*LEAST(c.discount_value,100)/100.0)::integer;
 ELSIF c.discount_type='fixed' THEN discount:=LEAST(c.discount_value::integer,p.price_cents);
 ELSE discount:=0; END IF;
 IF p.price_cents<=0 OR discount<p.price_cents THEN RAISE EXCEPTION 'Cupom não concede desconto integral'; END IF;
 SELECT id INTO v_existing FROM public.payment_events
   WHERE user_id=_user_id AND event_type='free_activation' AND provider_event_id=_reference LIMIT 1;
 IF v_existing IS NOT NULL THEN RETURN jsonb_build_object('activated',true,'already_processed',true); END IF;
 IF c.usage_limit IS NOT NULL AND coalesce(c.uses_count,0)>=c.usage_limit THEN RAISE EXCEPTION 'Cupom esgotado'; END IF;
 SELECT count(*) INTO used_count FROM public.coupon_redemptions WHERE coupon_id=c.id AND user_id=_user_id;
 IF c.per_user_limit IS NOT NULL AND used_count>=c.per_user_limit THEN RAISE EXCEPTION 'Limite de uso por pessoa atingido'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_user_id::text,0));
 SELECT GREATEST(now(),coalesce(expires_at,current_period_end,now())) + interval '30 days'
 INTO v_end FROM public.subscriptions WHERE user_id=_user_id FOR UPDATE;
 v_end:=COALESCE(v_end,now()+interval '30 days');
 INSERT INTO public.subscriptions(user_id,plan_id,plan,status,current_period_start,current_period_end,expires_at,next_billing_date,cancel_at_period_end,updated_at)
 VALUES(_user_id,_plan_id,'monthly','active',now(),v_end,v_end,NULL,false,now())
 ON CONFLICT(user_id) DO UPDATE SET plan_id=EXCLUDED.plan_id,status='active',plan='monthly',current_period_start=now(),
 current_period_end=EXCLUDED.current_period_end,expires_at=EXCLUDED.expires_at,next_billing_date=NULL,cancel_at_period_end=false,updated_at=now();
 INSERT INTO public.coupon_redemptions(coupon_id,user_id,discount_cents) VALUES(c.id,_user_id,discount);
 UPDATE public.coupons SET uses_count=coalesce(uses_count,0)+1,updated_at=now() WHERE id=c.id;
 INSERT INTO public.payment_events(user_id,event_type,provider_event_id,payload)
 VALUES(_user_id,'free_activation',_reference,jsonb_build_object('plan_id',_plan_id,'coupon_id',c.id,'coupon_code',c.code,'discount_cents',discount));
 RETURN jsonb_build_object('activated',true,'discount_cents',discount);
END $function$;
REVOKE ALL ON FUNCTION public.redeem_virum_free_coupon(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_virum_free_coupon(uuid,uuid,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
