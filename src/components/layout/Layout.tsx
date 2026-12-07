import { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CreditCard, LayoutDashboard, LogOut, ScanLine, Share2, Shield, UserRound } from 'lucide-react';
import { Navbar } from './Navbar';
import { Footer } from './Footer';
import { MobileAppHeader } from './MobileAppHeader';
import { isMobileAppPath } from './mobileAppRoutes';
import { CookieConsent } from '@/components/CookieConsent';
import { useAuth } from '@/hooks/useAuth';
import { useAdmin } from '@/hooks/useAdmin';
import { Logo } from '@/components/Logo';

const memberLinks = [
  { to: '/account', label: 'Meu painel', icon: LayoutDashboard },
  { to: '/new-diagnosis', label: 'Novo diagnóstico', icon: ScanLine },
  { to: '/profile', label: 'Meu perfil', icon: UserRound },
  { to: '/pricing', label: 'Planos', icon: CreditCard },
  { to: '/account?tab=affiliates', label: 'Afiliados', icon: Share2 },
];

interface LayoutProps {
  children: ReactNode;
  showFooter?: boolean;
}

function MemberShell({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { signOut } = useAuth();
  const { isAdmin } = useAdmin();
  const dossier = pathname.startsWith('/diagnosis/');
  const currentPath = pathname === '/account' && new URLSearchParams(search).get('tab') === 'affiliates' ? '/account?tab=affiliates' : pathname;
  const section = memberLinks.find(({ to }) => to === currentPath)?.label
    || (dossier ? 'Meu diagnóstico' : pathname.startsWith('/payment-') ? 'Pagamento' : 'Como funciona');

  const leave = async () => {
    await signOut();
    navigate('/auth', { replace: true });
  };

  return (
    <div className={`mobile-app-page virum-app-shell min-h-[100dvh] ${dossier ? 'virum-app-dossier' : 'virum-workspace'}`}>
      <MobileAppHeader />
      <div className="virum-app-body">
        {!dossier && (
          <aside className="virum-app-sidebar hidden lg:flex" aria-label="Navegação do cliente">
            <Link to="/account" className="virum-app-brand">
              <span className="virum-brand-mark"><Logo showText={false} className="h-9 w-9" /></span><span>VIRUM</span>
            </Link>
            <nav className="space-y-1">
              {memberLinks.map(({ to, label, icon: Icon }) => (
                <Link key={to} to={to} aria-current={currentPath === to ? 'page' : undefined}
                  className="virum-app-nav-link">
                  <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                  {label}
                </Link>
              ))}
            </nav>
            <div className="mt-auto space-y-1 pt-6">
              {isAdmin && <Link to="/admin" className="virum-app-nav-link"><Shield className="h-[18px] w-[18px]" aria-hidden="true" /> Administração</Link>}
              <button type="button" onClick={leave} className="virum-app-nav-link w-full"><LogOut className="h-[18px] w-[18px]" aria-hidden="true" /> Sair</button>
            </div>
          </aside>
        )}
        <div className="virum-app-content min-w-0">
          <header className="virum-app-topbar hidden lg:flex" aria-label="Barra da área do cliente">
            {dossier ? <Link to="/account" className="font-semibold">Voltar ao meu painel</Link> : <span className="font-semibold">{section}</span>}
            <Link to="/profile" className="virum-app-profile" aria-label="Meu perfil">
              <UserRound className="h-[18px] w-[18px]" aria-hidden="true" />
            </Link>
          </header>
          <main className="virum-app-main min-w-0">{children}</main>
        </div>
      </div>
      <CookieConsent />
    </div>
  );
}

export function Layout({ children, showFooter = true }: LayoutProps) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  if (user && isMobileAppPath(pathname)) return <MemberShell>{children}</MemberShell>;

  return (
    <div className="flex min-h-screen min-h-[100dvh] flex-col">
      <Navbar />
      <main className="min-w-0 flex-1 pt-16 pb-24 md:pb-0">{children}</main>
      {showFooter && <Footer />}
      <CookieConsent />
    </div>
  );
}
