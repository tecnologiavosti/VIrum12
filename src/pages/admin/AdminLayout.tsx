import { useEffect } from 'react';
import { useNavigate, Outlet } from 'react-router-dom';
import { useAdmin } from '@/hooks/useAdmin';
import {
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import { AdminSidebar } from '@/components/admin/AdminSidebar';

export default function AdminLayout() {
  const { isAdmin, loading } = useAdmin();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && !isAdmin) {
      navigate('/');
    }
  }, [isAdmin, loading, navigate]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-pulse text-primary font-serif text-xl">Carregando...</div>
      </div>
    );
  }

  if (!isAdmin) return null;

  return (
    <SidebarProvider>
      <div className="min-h-screen flex w-full min-w-0 bg-muted/20">
        <AdminSidebar />
        <div className="min-w-0 flex-1 flex flex-col">
          <header className="sticky top-0 z-30 min-h-16 flex items-center border-b border-border/70 bg-background/95 backdrop-blur-xl px-4 sm:px-6 gap-3 sm:gap-4">
            <SidebarTrigger />
            <h1 className="font-serif text-base sm:text-lg text-gradient-gold truncate">Painel Administrativo</h1>
          </header>
          <main className="flex-1 min-w-0 w-full p-4 sm:p-6 lg:p-8 overflow-x-hidden">
            <div className="mx-auto w-full max-w-[1480px] min-w-0"><Outlet /></div>
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
