import { useEffect, useState, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { DashboardSkeleton } from '@/components/dashboard/DashboardSkeleton';
import { EmptyState } from '@/components/shared/EmptyState';
import { Layout } from '@/components/layout/Layout';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar as CalendarComponent } from '@/components/ui/calendar';
import { supabase } from '@/integrations/supabase/client';
import { motion } from 'framer-motion';
import { PageTransition, fadeInUp, staggerContainer } from '@/components/layout/PageTransition';
import { format } from 'date-fns';
import { usePlanAccess } from '@/hooks/usePlanAccess';

import { ptBR } from 'date-fns/locale';
import { cn } from '@/lib/utils';
import { 
  Plus, 
  Clock, 
  CheckCircle2, 
  ArrowRight,
  Sparkles,
  Crown,
  Calendar,
  LogOut,
  Settings,
  CalendarIcon,
  Filter,
  AlertCircle,
  Trash2,
  X,
  WandSparkles
} from 'lucide-react';
import { toast } from 'sonner';
import { Share2 } from 'lucide-react';
import { AffiliatePanel } from '@/components/dashboard/AffiliatePanel';

interface Diagnosis {
  id: string;
  status: string;
  created_at: string;
}

interface Subscription {
  status: string;
  plan: string;
  current_period_end: string | null;
  plans?: { name: string } | null;
}

type StatusFilter = 'all' | 'completed' | 'processing' | 'pending';

const ITEMS_PER_PAGE = 6;
const TEMPORARY_AUTO_DIAGNOSIS_CUTOFF = '2026-08-31T00:00:00.000Z';

const statusLabels: Record<string, string> = {
  completed: 'Concluído',
  processing: 'Em processamento',
  pending: 'Pendente',
};

const statusIcons: Record<string, React.ReactNode> = {
  completed: <CheckCircle2 className="h-5 w-5 text-accent" />,
  processing: <Clock className="h-5 w-5 text-primary animate-pulse" />,
  pending: <AlertCircle className="h-5 w-5 text-muted-foreground" />,
};

export default function Dashboard() {
  const { user, loading, signOut } = useAuth();
  const navigate = useNavigate();
  const { access: planAccess, refetch: refetchPlanAccess } = usePlanAccess();
  const [diagnoses, setDiagnoses] = useState<Diagnosis[]>([]);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [activeTab, setActiveTab] = useState<'diagnoses' | 'affiliates'>('diagnoses');
  const [autoDiagnosisLoading, setAutoDiagnosisLoading] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [dateFrom, setDateFrom] = useState<Date | undefined>(undefined);
  const [dateTo, setDateTo] = useState<Date | undefined>(undefined);
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    if (!loading && !user) {
      navigate('/auth');
    }
  }, [user, loading, navigate]);

  const fetchData = useCallback(async () => {
    try {
      const [diagnosesRes, subscriptionRes] = await Promise.all([
        supabase
          .from('diagnoses')
          .select('id, status, created_at')
          .eq('user_id', user?.id)
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
        supabase
          .from('subscriptions')
          .select('status, plan, current_period_end, plans(name)')
          .eq('user_id', user?.id)
          .maybeSingle(),
      ]);

      if (diagnosesRes.data) {
        setDiagnoses(diagnosesRes.data);
      }
      if (!subscriptionRes.error) setSubscription(subscriptionRes.data as Subscription | null);
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      setLoadingData(false);
    }
  }, [user?.id]);

  useEffect(() => { if (user) void fetchData(); }, [user, fetchData]);

  // Poll as well as refresh on focus: payment webhooks may arrive after the return.
  useEffect(() => {
    if (!user) return;
    const refresh = () => { if (document.visibilityState === 'visible') { void fetchData(); void refetchPlanAccess(); } };
    const timer = window.setInterval(refresh, 10000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [user, fetchData, refetchPlanAccess]);

  const canUseTemporaryAutoDiagnosis = useMemo(() => {
    if (!user?.created_at) return false;
    return new Date(user.created_at) < new Date(TEMPORARY_AUTO_DIAGNOSIS_CUTOFF);
  }, [user?.created_at]);

  const filteredDiagnoses = useMemo(() => {
    return diagnoses.filter(d => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      const date = new Date(d.created_at);
      if (dateFrom && date < dateFrom) return false;
      if (dateTo) {
        const end = new Date(dateTo);
        end.setHours(23, 59, 59, 999);
        if (date > end) return false;
      }
      return true;
    });
  }, [diagnoses, statusFilter, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(filteredDiagnoses.length / ITEMS_PER_PAGE));
  const paginatedDiagnoses = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredDiagnoses.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredDiagnoses, currentPage]);

  const hasActiveFilters = statusFilter !== 'all' || dateFrom || dateTo;

  const clearFilters = () => {
    setStatusFilter('all');
    setDateFrom(undefined);
    setDateTo(undefined);
    setCurrentPage(1);
  };

  // Reset page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, dateFrom, dateTo]);

  // Garante que o botão Histórico funcione também ao chegar de outra tela.
  useEffect(() => {
    if (loadingData || window.location.hash !== '#historico') return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById('historico')?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loadingData]);

  const handleStartDiagnosis = () => {
    if (!planAccess?.has_subscription) { navigate('/pricing'); return; }
    sessionStorage.removeItem('diagnosis_photos_cache');
    sessionStorage.removeItem('virum_form_v2_answers');
    navigate('/new-diagnosis');
  };

  const handleTemporaryAutoDiagnosis = async () => {
    if (!user || !canUseTemporaryAutoDiagnosis || autoDiagnosisLoading) return;

    setAutoDiagnosisLoading(true);
    try {
      toast.info('Gerando seu perfil automático e iniciando o diagnóstico...', {
        id: 'temporary-auto-diagnosis',
      });

      const { data, error } = await supabase.functions.invoke('temporary-auto-diagnosis', {
        body: {},
      });

      if (error) {
        let detail = error.message || 'Não foi possível iniciar o diagnóstico automático.';
        try {
          const context = (error as { context?: unknown }).context;
          if (context instanceof Response) {
            const payload = await context.clone().json().catch(() => null) as { error?: string; diagnosisId?: string } | null;
            if (payload?.error) detail = payload.error;
            if (payload?.diagnosisId) {
              navigate(`/diagnosis/${payload.diagnosisId}`);
              return;
            }
          }
        } catch {
          // mantém a mensagem padrão do SDK
        }
        throw new Error(detail);
      }

      if (data?.diagnosisId) {
        toast.success('Diagnóstico gerado com sucesso!', {
          id: 'temporary-auto-diagnosis',
        });
        await fetchData();
        navigate(`/diagnosis/${data.diagnosisId}`);
        return;
      }

      if (data?.available === false) {
        throw new Error(data.error || 'Este recurso temporário não está disponível para esta conta.');
      }

      throw new Error(data?.error || 'A função não retornou um diagnóstico válido.');
    } catch (error) {
      console.error('[Dashboard] temporary-auto-diagnosis error:', error);
      toast.error(error instanceof Error ? error.message : 'Erro ao gerar diagnóstico automaticamente.', {
        id: 'temporary-auto-diagnosis',
      });
    } finally {
      setAutoDiagnosisLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/');
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!confirm('Tem certeza que deseja excluir este diagnóstico?')) return;
    try {
      // Soft delete: hides from the UI but never restores plan credits.
      const { error } = await supabase
        .from('diagnoses')
        .update({ deleted_at: new Date().toISOString() } as never)
        .eq('id', id);
      if (error) throw error;
      setDiagnoses(prev => prev.filter(d => d.id !== id));
      toast.success('Diagnóstico excluído');
    } catch {
      toast.error('Erro ao excluir');
    }
  };

  if (loading || loadingData) {
    return (
      <Layout>
        <DashboardSkeleton />
      </Layout>
    );
  }

  const hasActiveSubscription = subscription?.status === 'active' && (!subscription.current_period_end || new Date(subscription.current_period_end).getTime() > Date.now());

  // Stats
  const completedCount = diagnoses.filter(d => d.status === 'completed').length;
  const processingCount = diagnoses.filter(d => d.status === 'processing').length;

  return (
    <PageTransition>
      <Layout>
        <div className="container mx-auto max-w-7xl px-4 sm:px-6 py-7 sm:py-10 lg:py-12">
          {/* Header */}
          <motion.div className="mb-8 sm:mb-10 rounded-3xl border border-border/70 bg-gradient-to-br from-muted/60 via-background to-background p-5 sm:p-8 lg:p-10 shadow-sm" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
            <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">VIRUM · Área exclusiva</p>
            <h1 className="font-serif text-3xl sm:text-4xl md:text-5xl text-gradient-gold mb-3 leading-tight">
              Olá, {user?.user_metadata?.full_name?.split(' ')[0] || 'Bem-vindo'}!
            </h1>
            <p className="max-w-2xl text-muted-foreground text-sm sm:text-base leading-relaxed">
              Gerencie seus diagnósticos e acompanhe sua jornada de estilo.
            </p>
            <div className="flex flex-wrap gap-2 sm:gap-3 mt-6">
              <Button variant="outline" size="sm" className="rounded-xl" onClick={() => navigate('/profile')}>
                <Settings className="mr-2 h-4 w-4" /> Meu Perfil
              </Button>
              <Button variant="outline" size="sm" className="rounded-xl" onClick={() => navigate('/pricing')}>
                <Crown className="mr-2 h-4 w-4" /> Planos
              </Button>
              <Button
                variant={activeTab === 'affiliates' ? 'premium' : 'outline'}
                size="sm"
                onClick={() => setActiveTab(activeTab === 'affiliates' ? 'diagnoses' : 'affiliates')}
              >
                <Share2 className="mr-2 h-4 w-4" /> Afiliados
              </Button>
              <Button variant="ghost" size="sm" className="rounded-xl" onClick={handleSignOut}>
                <LogOut className="mr-2 h-4 w-4" /> Sair
              </Button>
            </div>
          </motion.div>

          {activeTab === 'affiliates' ? (
            <AffiliatePanel />
          ) : (
          <>
          {/* Temporary legacy-account feature */}
          {canUseTemporaryAutoDiagnosis && (
            <motion.div
              className="glass-card rounded-2xl p-6 md:p-8 mb-8 border-primary/30"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.05, duration: 0.4 }}
            >
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 shrink-0 rounded-xl bg-primary/15 flex items-center justify-center">
                    <WandSparkles className="h-6 w-6 text-primary" />
                  </div>
                  <div>
                    <h3 className="font-serif text-xl text-gradient-gold">Diagnóstico automático</h3>
                    <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
                      Recurso temporário para contas antigas. Um perfil será gerado automaticamente e a análise completa será processada até o resultado final.
                    </p>
                  </div>
                </div>
                <Button
                  variant="premium"
                  size="lg"
                  onClick={handleTemporaryAutoDiagnosis}
                  disabled={autoDiagnosisLoading}
                  className="shrink-0"
                >
                  {autoDiagnosisLoading ? (
                    <>
                      <Clock className="mr-2 h-4 w-4 animate-spin" />
                      Gerando diagnóstico...
                    </>
                  ) : (
                    <>
                      <WandSparkles className="mr-2 h-4 w-4" />
                      Gerar diagnóstico automático
                    </>
                  )}
                </Button>
              </div>
            </motion.div>
          )}

          {/* Subscription Status */}
          <motion.div
            className="glass-card rounded-3xl p-5 sm:p-7 lg:p-8 mb-7 shadow-sm"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1, duration: 0.4 }}
          >
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                <div className={`w-12 h-12 shrink-0 rounded-2xl flex items-center justify-center ${hasActiveSubscription ? 'bg-primary/20' : 'bg-muted'}`}>
                  <Crown className={`h-6 w-6 ${hasActiveSubscription ? 'text-primary' : 'text-muted-foreground'}`} />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-widest text-muted-foreground mb-1">Meu plano</p>
                  <h3 className="font-medium text-base sm:text-lg break-words">
                    {hasActiveSubscription ? (subscription?.plans?.name || planAccess?.plan_name || 'Assinatura Ativa') : 'Sem Assinatura'}
                  </h3>
                  <p className="text-muted-foreground text-sm">
                    {hasActiveSubscription
                      ? (planAccess?.is_admin
                          ? 'Acesso total (admin)'
                          : `${planAccess?.looks_used ?? 0} de ${planAccess?.looks_per_month ?? '—'} diagnósticos usados neste período`)
                      : 'Assine para acessar diagnósticos personalizados'}
                  </p>
                </div>

              </div>
              {!hasActiveSubscription && (
                <Button variant="premium" onClick={() => navigate('/pricing')}>
                  Assinar Agora
                </Button>
              )}
              {hasActiveSubscription && subscription?.current_period_end && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Calendar className="h-4 w-4" />
                  Acesso até {new Date(subscription.current_period_end).toLocaleDateString('pt-BR')}
                </div>
              )}
            </div>
          </motion.div>

          {/* Stats + New Diagnosis */}
          <motion.div
            className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8"
            variants={staggerContainer}
            initial="initial"
            animate="animate"
          >
            <motion.div variants={fadeInUp} className="glass-card rounded-2xl p-4 sm:p-6 text-left hover:shadow-md transition-shadow">
              <div className="text-3xl sm:text-4xl font-serif text-primary">{diagnoses.length}</div>
              <p className="text-sm text-muted-foreground mt-1">Total</p>
            </motion.div>
            <motion.div variants={fadeInUp} className="glass-card rounded-2xl p-4 sm:p-6 text-left hover:shadow-md transition-shadow">
              <div className="text-3xl sm:text-4xl font-serif text-accent">{completedCount}</div>
              <p className="text-sm text-muted-foreground mt-1">Concluídos</p>
            </motion.div>
            <motion.div variants={fadeInUp} className="glass-card rounded-2xl p-4 sm:p-6 text-left hover:shadow-md transition-shadow">
              <div className="text-3xl sm:text-4xl font-serif text-primary">{processingCount}</div>
              <p className="text-sm text-muted-foreground mt-1">Em andamento</p>
            </motion.div>
            <motion.div variants={fadeInUp}>
              <button
                onClick={handleStartDiagnosis}
                className="rounded-2xl border border-foreground bg-foreground p-4 sm:p-5 w-full h-full min-h-[124px] flex flex-col items-start justify-center gap-2 hover:bg-foreground/90 transition-all group text-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
              >
                <Plus className="h-7 w-7 text-background group-hover:scale-110 transition-transform" />
                <span className="text-sm font-semibold text-background">Novo diagnóstico</span>
              </button>
            </motion.div>
          </motion.div>

          {/* History with Filters */}
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
              <h2 className="font-serif text-2xl text-gradient-gold flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-primary" />
                Histórico de Diagnósticos
              </h2>
              {hasActiveFilters && (
                <Button variant="ghost" size="sm" onClick={clearFilters} className="gap-1 text-muted-foreground">
                  <X className="h-3 w-3" /> Limpar filtros
                </Button>
              )}
            </div>

            {/* Filters */}
            <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-3 mb-6 rounded-2xl border border-border/70 bg-muted/25 p-3 sm:p-4">
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
                <SelectTrigger className="w-full sm:w-[190px] bg-background">
                  <Filter className="h-4 w-4 mr-2 text-muted-foreground" />
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os status</SelectItem>
                  <SelectItem value="completed">Concluído</SelectItem>
                  <SelectItem value="processing">Em processamento</SelectItem>
                  <SelectItem value="pending">Pendente</SelectItem>
                </SelectContent>
              </Select>

              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" className={cn("w-full sm:w-[165px] justify-start text-left font-normal bg-background", !dateFrom && "text-muted-foreground")}>
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {dateFrom ? format(dateFrom, "dd/MM/yyyy") : "Data início"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <CalendarComponent
                    mode="single"
                    selected={dateFrom}
                    onSelect={setDateFrom}
                    initialFocus
                    className={cn("p-3 pointer-events-auto")}
                  />
                </PopoverContent>
              </Popover>

              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" className={cn("w-full sm:w-[165px] justify-start text-left font-normal bg-background", !dateTo && "text-muted-foreground")}>
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {dateTo ? format(dateTo, "dd/MM/yyyy") : "Data fim"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <CalendarComponent
                    mode="single"
                    selected={dateTo}
                    onSelect={setDateTo}
                    initialFocus
                    className={cn("p-3 pointer-events-auto")}
                  />
                </PopoverContent>
              </Popover>
            </div>

            {/* Results count */}
            {hasActiveFilters && (
              <p className="text-sm text-muted-foreground mb-4">
                {filteredDiagnoses.length} de {diagnoses.length} diagnóstico(s)
              </p>
            )}

            {/* List */}
            {filteredDiagnoses.length > 0 ? (
              <>
                <motion.div className="space-y-3" variants={staggerContainer} initial="initial" animate="animate">
                  {paginatedDiagnoses.map((diagnosis) => (
                    <motion.div
                      key={diagnosis.id}
                      variants={fadeInUp}
                      className="glass-card rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3 hover:border-foreground/30 hover:shadow-sm transition-all cursor-pointer group focus-within:ring-2 focus-within:ring-foreground/20"
                      onClick={() => navigate(`/diagnosis/${diagnosis.id}`)}
                      whileHover={{ x: 4 }}
                      transition={{ duration: 0.15 }}
                    >
                      <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                          diagnosis.status === 'completed' ? 'bg-accent/20' : 
                          diagnosis.status === 'processing' ? 'bg-primary/20' : 'bg-muted'
                        }`}>
                          {statusIcons[diagnosis.status] || statusIcons.pending}
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-medium text-sm sm:text-base break-words">
                            Diagnóstico de {new Date(diagnosis.created_at).toLocaleDateString('pt-BR')}
                          </h4>
                          <div className="flex flex-wrap items-center gap-2 sm:gap-3 mt-2">
                            <span className={`text-xs px-2 py-0.5 rounded-full ${
                              diagnosis.status === 'completed' ? 'bg-accent/10 text-accent' :
                              diagnosis.status === 'processing' ? 'bg-primary/10 text-primary' :
                              'bg-muted text-muted-foreground'
                            }`}>
                              {statusLabels[diagnosis.status] || 'Pendente'}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {format(new Date(diagnosis.created_at), "dd 'de' MMMM 'de' yyyy, HH:mm", { locale: ptBR })}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="opacity-100 sm:opacity-60 sm:group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive shrink-0"
                          onClick={(e) => handleDelete(e, diagnosis.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                        <ArrowRight className="h-5 w-5 hidden sm:block text-muted-foreground group-hover:text-primary transition-colors" />
                      </div>
                    </motion.div>
                  ))}
                </motion.div>

                {/* Pagination */}
                {totalPages > 1 && (
                  <div className="flex flex-wrap items-center justify-center gap-2 mt-8">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                    >
                      Anterior
                    </Button>
                    {Array.from({ length: totalPages }, (_, i) => i + 1)
                      .filter(page => page === 1 || page === totalPages || Math.abs(page - currentPage) <= 1)
                      .map(page => (
                      <Button
                        key={page}
                        variant={page === currentPage ? "default" : "outline"}
                        size="sm"
                        className="min-w-9 h-9 p-0"
                        onClick={() => setCurrentPage(page)}
                      >
                        {page}
                      </Button>
                    ))}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                      disabled={currentPage === totalPages}
                    >
                      Próximo
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <EmptyState
                icon={hasActiveFilters ? undefined : <Sparkles className="h-10 w-10 text-primary/60" />}
                title={hasActiveFilters ? 'Nenhum resultado' : 'Nenhum diagnóstico ainda'}
                description={
                  hasActiveFilters
                    ? 'Nenhum diagnóstico encontrado com esses filtros. Tente ajustar os critérios.'
                    : 'Comece sua jornada de estilo! Faça seu primeiro diagnóstico com inteligência artificial e descubra seu potencial.'
                }
                actionLabel={hasActiveFilters ? undefined : 'Fazer meu primeiro diagnóstico'}
                onAction={hasActiveFilters ? undefined : handleStartDiagnosis}
              />
            )}
          </motion.div>
          </>
          )}
        </div>
      </Layout>
    </PageTransition>
  );
}
