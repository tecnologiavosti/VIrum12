// Mercado Pago Checkout Pro - creates a preference and returns init_point
import { createClient } from 'npm:@supabase/supabase-js@2';
import { getCredential } from '../_shared/creds.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

async function getMpToken(admin: ReturnType<typeof createClient>) {
  const envToken = Deno.env.get('MERCADO_PAGO_ACCESS_TOKEN');
  if (envToken) return envToken;
  const enc = await getCredential(admin, 'MERCADO_PAGO_ACCESS_TOKEN');
  if (enc) return enc;
  const { data } = await admin.from('site_settings').select('value').eq('key', 'mp_access_token').single();
  const v = data?.value as unknown;
  return typeof v === 'string' ? v : String(v ?? '');
}

function validCpf(value: string): boolean {
  const cpf = value.replace(/\D/g, '');
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  for (let digit = 9; digit <= 10; digit++) {
    const sum = [...cpf.slice(0, digit)].reduce((total, n, i) => total + Number(n) * (digit + 1 - i), 0);
    const expected = (sum * 10) % 11 % 10;
    if (expected !== Number(cpf[digit])) return false;
  }
  return true;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: corsHeaders });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    const token = authHeader.replace('Bearer ', '');
    const { data: claims } = await supabase.auth.getClaims(token);
    if (!claims?.claims?.sub) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: corsHeaders });
    }
    const userId = claims.claims.sub as string;
    const { data: authUser, error: authError } = await supabase.auth.getUser(token);
    if (authError || !authUser.user || authUser.user.id !== userId) {
      return new Response(JSON.stringify({ error: 'Sessão inválida. Entre novamente.' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const userEmail = (authUser.user.email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userEmail)) {
      return new Response(JSON.stringify({ error: 'Cadastre um e-mail válido na sua conta antes de pagar.' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const { plan_id, success_url, failure_url, pending_url, coupon_code, pix_cpf, checkout_id } = await req.json();
    if (!plan_id) {
      return new Response(JSON.stringify({ error: 'plan_id required' }), { status: 400, headers: corsHeaders });
    }

    const { data: plan } = await admin.from('plans').select('*').eq('id', plan_id).single();
    if (!plan) {
      return new Response(JSON.stringify({ error: 'Plan not found' }), { status: 404, headers: corsHeaders });
    }

    let finalCents: number = plan.price_cents;
    let discountCents = 0;
    let couponId: string | null = null;
    let couponCode: string | null = null;

    if (coupon_code && typeof coupon_code === 'string') {
      const { data: cval } = await admin.rpc('validate_coupon', {
        _code: coupon_code,
        _plan_id: plan.id,
        _user_id: userId,
      });
      const v = cval as { valid: boolean; final_cents?: number; discount_cents?: number; coupon_id?: string; code?: string; error?: string } | null;
      if (!v?.valid) {
        return new Response(JSON.stringify({ error: v?.error || 'Cupom inválido' }), { status: 400, headers: corsHeaders });
      }
      finalCents = v.final_cents ?? plan.price_cents;
      discountCents = v.discount_cents ?? 0;
      couponId = v.coupon_id ?? null;
      couponCode = v.code ?? coupon_code;
    }

    // Full-discount coupons never create a zero-value Mercado Pago charge.
    // The database locks the coupon and records usage atomically.
    if (finalCents === 0 && couponCode) {
      const { data: activation, error: activationError } = await admin.rpc('redeem_virum_free_coupon', {
        _user_id: userId, _plan_id: plan.id, _code: couponCode,
        _reference: `free:${userId}:${plan.id}:${typeof checkout_id === 'string' && /^[0-9a-f-]{36}$/i.test(checkout_id) ? checkout_id : crypto.randomUUID()}`,
      });
      if (activationError || !activation?.activated) {
        return new Response(JSON.stringify({ error: activationError?.message || 'Não foi possível ativar o plano gratuito.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ free: true, activated: true, final_cents: 0 }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const mpToken = await getMpToken(admin);
    if (!mpToken) throw new Error('MP token not configured');

    const origin = req.headers.get('origin') ?? 'https://virum.com.br';
    const isPix = pix_cpf !== undefined;
    if (isPix && (typeof pix_cpf !== 'string' || !validCpf(pix_cpf) ||
      typeof checkout_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(checkout_id))) {
      return new Response(JSON.stringify({ error: 'Informe CPF válido para o Pix.' }), { status: 400, headers: corsHeaders });
    }
    const externalReference = `${userId}:${plan.id}:${isPix ? checkout_id : crypto.randomUUID()}`;
    const amount = Number((finalCents / 100).toFixed(2));

    // A URL de webhook precisa ser pública: SUPABASE_URL pode apontar para
    // o gateway interno do Docker, inacessível aos servidores do Mercado Pago.
    const publicSupabaseUrl = (Deno.env.get('SUPABASE_PUBLIC_URL') || 'https://mhvmjgyibehthmglnxge.supabase.co').replace(/\/$/, '');
    const publicWebhookUrl = new URL('/functions/v1/mp-webhook', publicSupabaseUrl);
    if (publicWebhookUrl.protocol !== 'https:' ||
        ['localhost', '127.0.0.1', 'api-gw', 'supabase-envoy'].includes(publicWebhookUrl.hostname)) {
      throw new Error('Configure SUPABASE_PUBLIC_URL com a URL HTTPS pública do Supabase da Virum');
    }

    if (isPix) {
      if (finalCents <= 0) return new Response(JSON.stringify({ error: 'Cupom de 100% requer ativação gratuita.' }), { status: 400, headers: corsHeaders });
      const { data: existing, error: lookupError } = await admin.from('payment_events')
        .select('id').eq('user_id', userId).eq('provider_event_id', externalReference)
        .eq('event_type', 'checkout_created').limit(1).maybeSingle();
      if (lookupError) throw lookupError;
      if (!existing) {
        const { error: eventError } = await admin.from('payment_events').insert({
          user_id: userId, event_type: 'checkout_created', provider_event_id: externalReference,
          payload: { external_reference: externalReference, plan_id: plan.id, amount_cents: finalCents, original_cents: plan.price_cents, discount_cents: discountCents, coupon_code: couponCode, coupon_id: couponId },
        });
        if (eventError) throw eventError;
      }
      const mpRes = await fetch('https://api.mercadopago.com/v1/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mpToken}`,
          'X-Idempotency-Key': externalReference.split(':').at(-1)!,
        },
        body: JSON.stringify({
          transaction_amount: amount,
          description: plan.name,
          payment_method_id: 'pix',
          payer: { email: userEmail, identification: { type: 'CPF', number: pix_cpf.replace(/\D/g, '') } },
          external_reference: externalReference,
          notification_url: publicWebhookUrl.toString(),
        }),
      });
      const payment = await mpRes.json();
      const qr = payment.point_of_interaction?.transaction_data;
      if (!mpRes.ok || typeof qr?.qr_code !== 'string' || typeof qr?.qr_code_base64 !== 'string') {
        console.error('Falha ao criar Pix VIRUM', mpRes.status, payment.error, 'cause_codes', Array.isArray(payment.cause) ? payment.cause.map((c: { code?: unknown }) => String(c.code ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)) : []);
        const known = ['collector', 'payer', 'credential', 'token', 'pix', 'payment_method', 'transaction_amount', 'identification', 'idempotency', 'email', 'account', 'key', 'test', 'production'];
        const diagnostic = [payment.message, ...(Array.isArray(payment.cause) ? payment.cause.map((c: { description?: unknown }) => c.description) : [])].map(v => String(v ?? '').toLowerCase()).join(' ');
        console.error('Pix rejection categories', known.filter(word => diagnostic.includes(word)));
        const sameAccount = /same|equal|different|igual|mesmo|diferente/.test(diagnostic) && /payer|collector|seller|email/.test(diagnostic);
        const invalidEmail = /email/.test(diagnostic) && /invalid|format|inválid|required|missing/.test(diagnostic);
        console.error('Pix email rejection flags', { sameAccount, invalidEmail, testAccount: /test|sandbox/.test(diagnostic) });
        if (sameAccount || invalidEmail) {
          return new Response(JSON.stringify({ error: sameAccount ? 'O Mercado Pago exige um pagador diferente da conta recebedora. Confira o e-mail da conta utilizada.' : 'O Mercado Pago rejeitou o e-mail do pagador. Confira o e-mail cadastrado.' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({ error: 'Não foi possível gerar o Pix.' }), { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        external_reference: externalReference,
        pix: { code: qr.qr_code, image: qr.qr_code_base64, expiresAt: payment.date_of_expiration },
        final_cents: finalCents,
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const prefBody = {
      items: [{
        id: plan.id,
        title: plan.name,
        description: plan.description ?? `Assinatura ${plan.name}`,
        quantity: 1,
        currency_id: 'BRL',
        unit_price: amount,
      }],
      payer: { email: userEmail },
      back_urls: {
        success: success_url || `${origin}/payment-success`,
        failure: failure_url || `${origin}/payment-failed`,
        pending: pending_url || `${origin}/payment-success?status=pending`,
      },
      auto_return: 'approved',
      external_reference: externalReference,
      metadata: { user_id: userId, plan_id: plan.id, coupon_code: couponCode, discount_cents: discountCents },
      notification_url: publicWebhookUrl.toString(),
      statement_descriptor: 'VIRUM',
    };

    const mpRes = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mpToken}` },
      body: JSON.stringify(prefBody),
    });
    const mpData = await mpRes.json();
    if (!mpRes.ok) {
      console.error('MP error', mpData);
      return new Response(JSON.stringify({ error: 'mp_error', detail: mpData }), { status: 502, headers: corsHeaders });
    }

    const { data: existingSubscription } = await admin.from('subscriptions')
      .select('status,expires_at,current_period_end').eq('user_id', userId).maybeSingle();
    const expiration = existingSubscription?.expires_at ?? existingSubscription?.current_period_end;
    if (!(existingSubscription?.status === 'active' && expiration && new Date(expiration).getTime() > Date.now())) {
      await admin.from('subscriptions').upsert(
      {
        user_id: userId,
        plan_id: plan.id,
        plan: 'monthly',
        status: 'pending',
        mercadopago_id: mpData.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' as never },
    );
    }

    await admin.from('payment_events').insert({
      user_id: userId,
      event_type: 'checkout_created',
      provider_event_id: mpData.id,
      payload: { external_reference: externalReference, plan_id: plan.id, amount_cents: finalCents, original_cents: plan.price_cents, discount_cents: discountCents, coupon_code: couponCode, coupon_id: couponId },
    });

    return new Response(
      JSON.stringify({ init_point: mpData.init_point, preference_id: mpData.id, final_cents: finalCents, discount_cents: discountCents }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: corsHeaders });
  }
});
