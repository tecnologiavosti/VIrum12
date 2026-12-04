-- VIRUM only (Supabase mhvmjgyibehthmglnxge). Applied via Supabase and versioned here.
CREATE OR REPLACE FUNCTION public.admin_affiliate_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r jsonb;
BEGIN
  IF NOT public.has_role(auth.uid(),'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT jsonb_build_object(
    'total_clicks', (SELECT count(*) FROM public.affiliate_clicks cl
      JOIN public.affiliates a ON a.id=cl.affiliate_id WHERE NOT public.has_role(a.user_id,'admin')),
    'total_affiliates', (SELECT count(*) FROM public.affiliates a WHERE NOT public.has_role(a.user_id,'admin')),
    'active_affiliates', (SELECT count(*) FROM public.affiliates a WHERE a.status='active' AND NOT public.has_role(a.user_id,'admin')),
    'total_referrals', (SELECT count(*) FROM public.affiliate_referrals r
                          JOIN public.affiliates a ON a.id = r.affiliate_id
                         WHERE NOT public.has_role(a.user_id,'admin')
                           AND NOT public.has_role(r.referred_user_id,'admin')),
    'paying_referrals', (SELECT count(DISTINCT r.referred_user_id)
                          FROM public.affiliate_referrals r
                          JOIN public.affiliates a ON a.id = r.affiliate_id
                          JOIN public.affiliate_commissions c ON c.referred_user_id = r.referred_user_id
                         WHERE NOT public.has_role(a.user_id,'admin')
                           AND NOT public.has_role(r.referred_user_id,'admin')),
    'total_revenue_cents', COALESCE((SELECT sum(c.plan_amount_cents)
                                       FROM public.affiliate_commissions c
                                       JOIN public.affiliates a ON a.id = c.affiliate_id
                                      WHERE c.status IN ('approved','paid')
                                        AND NOT public.has_role(a.user_id,'admin')
                                        AND NOT public.has_role(c.referred_user_id,'admin')),0),
    'pending_commission_cents', COALESCE((SELECT sum(c.commission_cents)
                                            FROM public.affiliate_commissions c
                                            JOIN public.affiliates a ON a.id = c.affiliate_id
                                           WHERE c.status IN ('pending','approved')
                                             AND NOT public.has_role(a.user_id,'admin')
                                             AND NOT public.has_role(c.referred_user_id,'admin')),0),
    'paid_commission_cents', COALESCE((SELECT sum(c.commission_cents)
                                         FROM public.affiliate_commissions c
                                         JOIN public.affiliates a ON a.id = c.affiliate_id
                                        WHERE c.status='paid'
                                          AND NOT public.has_role(a.user_id,'admin')
                                          AND NOT public.has_role(c.referred_user_id,'admin')),0),
    'commission_percent', COALESCE((SELECT (value#>>'{}')::numeric FROM public.site_settings WHERE key='affiliate_commission_percent'), 20)
  ) INTO r;
  RETURN r;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_virum_affiliate_referral_details(_affiliate_id uuid, _offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE result jsonb;
BEGIN
  IF public.has_role(auth.uid(), 'admin') IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Acesso restrito ao administrador' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.affiliates WHERE id=_affiliate_id) THEN
    RAISE EXCEPTION 'Afiliado não encontrado' USING ERRCODE='22023';
  END IF;
  WITH referrals AS (
    SELECT r.id AS referral_id, r.referred_user_id, r.code_used, r.created_at AS registered_at,
      u.email, pr.full_name
    FROM public.affiliate_referrals r
    LEFT JOIN auth.users u ON u.id=r.referred_user_id
    LEFT JOIN public.profiles pr ON pr.user_id=r.referred_user_id
    WHERE r.affiliate_id=_affiliate_id
  ), page AS (
    SELECT * FROM referrals ORDER BY registered_at DESC, referral_id
    LIMIT 25 OFFSET LEAST(GREATEST(COALESCE(_offset,0),0),100000)
  )
  SELECT jsonb_build_object(
    'total',(SELECT COUNT(*) FROM referrals),
    'clicks_count',(SELECT COUNT(*) FROM public.affiliate_clicks WHERE affiliate_id=_affiliate_id),
    'referrals',COALESCE(jsonb_agg(
      jsonb_build_object(
        'referral_id',r.referral_id,
        'referred_user_id',r.referred_user_id,
        'code_used',r.code_used,
        'registered_at',r.registered_at,
        'full_name',r.full_name,
        'email',r.email,
        'payments',COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id',p.id,
            'amount_cents',p.amount_cents,
            'status',p.status,
            'created_at',p.created_at,
            'provider',p.provider,
            'payment_method',p.payment_method,
            'plan_name',plan.name,
            'commission_cents',c.commission_cents,
            'commission_status',c.status
          ) ORDER BY p.created_at DESC, p.id)
          FROM public.payments p
          LEFT JOIN public.plans plan ON plan.id=p.plan_id
          LEFT JOIN public.affiliate_commissions c ON c.payment_id=p.id AND c.affiliate_id=_affiliate_id
          WHERE p.user_id=r.referred_user_id AND p.created_at>=r.registered_at
        ),'[]'::jsonb)
      ) ORDER BY r.registered_at DESC, r.referral_id
    ),'[]'::jsonb)
  ) INTO result FROM page r;
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_virum_affiliate_referral_details(uuid,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_virum_affiliate_referral_details(uuid,integer) TO authenticated;
NOTIFY pgrst, 'reload schema';
