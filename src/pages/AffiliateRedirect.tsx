import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';

export default function AffiliateRedirect() {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();
  useEffect(() => {
    const referralCode = (code ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,30}$/.test(referralCode)) {
      navigate('/auth?mode=signup', { replace: true });
      return;
    }
    const destination = `/auth?mode=signup&ref=${encodeURIComponent(referralCode)}`;
    // Tracking failures must not block registration.
    void supabase.rpc('track_affiliate_click' as never, { _code: referralCode } as never)
      .finally(() => navigate(destination, { replace: true }));
  }, [code, navigate]);
  return <div className="min-h-screen flex items-center justify-center bg-background text-muted-foreground">Abrindo seu convite VIRUM...</div>;
}
