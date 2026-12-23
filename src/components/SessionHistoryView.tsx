import { useState } from 'react';
import { Download, Focus, Trash2, X } from 'lucide-react';
import type { CountSession } from '../types/scanner';
import { downloadSessionCsv } from '../storage/localDb';
import { BottomNav, type AppScreen } from './BottomNav';

interface SessionHistoryViewProps {
  sessions: readonly CountSession[];
  onOpenSessionResult: (session: CountSession) => void;
  onDeleteSession: (id: string) => Promise<void>;
  onNavigate: (screen: AppScreen) => void;
}

function hasSessionAlerts(session: CountSession): boolean {
  const suspensions =
    session.stabilizationHistory?.filter((s) => s.status !== 'GOOD').length ?? 0;
  const uncertain = session.indicators?.uncertainCount ?? 0;
  return suspensions > 0 || uncertain > 0;
}

function formatDurationShort(start: number, end: number): string {
  const secs = Math.max(1, Math.round((end - start) / 1000));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return mins > 0 ? `${mins}m${String(rem).padStart(2, '0')}s` : `${secs}s`;
}

export function SessionHistoryView({
  sessions,
  onOpenSessionResult,
  onDeleteSession,
  onNavigate,
}: SessionHistoryViewProps) {
  const [filter, setFilter] = useState<'all' | 'alerts'>('all');
  const [exportToast, setExportToast] = useState(false);

  const alertSessions = sessions.filter(hasSessionAlerts);
  const visibleSessions = filter === 'all' ? sessions : alertSessions;

  const totalUniques = sessions.reduce(
    (acc, s) => acc + (s.indicators?.uniqueConfirmed ?? s.counts.total),
    0
  );

  const avgReliability = (() => {
    let sum = 0;
    let count = 0;
    for (const s of sessions) {
      for (const e of s.events) {
        sum += e.confidence;
        count++;
      }
    }
    if (count === 0) return '—';
    return `${((sum / count) * 100).toFixed(1).replace('.', ',')}%`;
  })();

  const handleExport = (session: CountSession) => {
    downloadSessionCsv(session);
    setExportToast(true);
    window.setTimeout(() => setExportToast(false), 3000);
  };

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-[430px] flex-col justify-between bg-light-surface text-light-on-surface">
      <div>
        {/* App Header (Shell parity with Dashboard) */}
        <header className="flex items-center justify-between gap-3 border-b border-light-outline-variant bg-light-surface px-4 pt-4 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-light-primary text-light-on-primary">
              <Focus className="h-5 w-5" />
            </div>
            <div className="flex flex-col">
              <span className="font-headline text-[18px] font-bold leading-none text-light-on-surface">
                Boiscanner
              </span>
              <span className="mt-0.5 font-mono text-[12px] font-semibold leading-[14px] text-light-on-surface-variant">
                Histórico de Sessões
              </span>
            </div>
          </div>

          {sessions[0] ? (
            <button
              type="button"
              onClick={() => handleExport(sessions[0]!)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-light-outline-variant bg-light-surface-container-lowest px-3 text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              <Download className="h-[18px] w-[18px]" />
              <span>Exportar</span>
            </button>
          ) : null}
        </header>

        <main className="flex flex-col gap-4 px-4 py-4 pb-28">
          {/* Export Feedback Banner */}
          {exportToast ? (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-[12px] bg-light-secondary-container p-3 text-light-on-secondary-container"
            >
              <span className="text-[12px] font-semibold">
                Relatório CSV baixado com auditoria completa.
              </span>
              <button
                type="button"
                onClick={() => setExportToast(false)}
                aria-label="Fechar aviso"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : null}

          {/* Consolidated Stats */}
          <section
            aria-label="Estatísticas consolidadas"
            className="grid grid-cols-3 gap-2"
          >
            <div className="flex flex-col gap-1 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-3">
              <span className="text-[12px] font-semibold text-light-on-surface-variant">
                Sessões
              </span>
              <span className="font-headline text-[22px] font-bold leading-[28px] tabular-nums text-light-on-surface">
                {sessions.length}
              </span>
            </div>

            <div className="flex flex-col gap-1 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-3">
              <span className="text-[12px] font-semibold text-light-on-surface-variant">
                Únicos
              </span>
              <span className="font-headline text-[22px] font-bold leading-[28px] tabular-nums text-light-on-surface">
                {totalUniques}
              </span>
            </div>

            <div className="flex flex-col gap-1 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-3">
              <span className="text-[12px] font-semibold text-light-on-surface-variant">
                Confiab.
              </span>
              <span className="font-headline text-[22px] font-bold leading-[28px] tabular-nums text-light-secondary">
                {avgReliability}
              </span>
            </div>
          </section>

          {/* Filter Tabs */}
          <div
            role="tablist"
            aria-label="Filtrar sessões"
            className="grid grid-cols-2 gap-1 rounded-[12px] border border-light-outline-variant bg-light-surface-container p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              onClick={() => setFilter('all')}
              className={`min-h-[44px] rounded-[8px] px-3 text-[14px] font-semibold transition-colors ${
                filter === 'all'
                  ? 'bg-light-surface-container-lowest text-light-on-surface'
                  : 'text-light-on-surface-variant'
              }`}
            >
              Todas ({sessions.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'alerts'}
              onClick={() => setFilter('alerts')}
              className={`min-h-[44px] rounded-[8px] px-3 text-[14px] font-semibold transition-colors ${
                filter === 'alerts'
                  ? 'bg-light-surface-container-lowest text-light-on-surface'
                  : 'text-light-on-surface-variant'
              }`}
            >
              Com alertas ({alertSessions.length})
            </button>
          </div>

          {/* Session List */}
          {visibleSessions.length === 0 ? (
            <div className="rounded-[16px] border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-6 text-center">
              <p className="text-[14px] font-semibold text-light-on-surface">
                Nenhuma sessão neste filtro.
              </p>
              <p className="mt-1 text-[13px] text-light-on-surface-variant">
                Encerre uma contagem na Câmera para registrar os eventos aqui.
              </p>
            </div>
          ) : (
            <section
              aria-label="Eventos registrados"
              className="flex flex-col gap-3"
            >
              {visibleSessions.map((session) => {
                const ind = session.indicators;
                const occupancy = ind?.occupancy ?? session.counts.total;
                const uniques = ind?.uniqueConfirmed ?? session.counts.total;
                const reidCount = session.events.filter(
                  (e) => e.identity_status === 'MATCHED'
                ).length;
                const uncertain = ind?.uncertainCount ?? 0;
                const suspensions =
                  session.stabilizationHistory?.filter(
                    (s) => s.status !== 'GOOD'
                  ).length ?? 0;
                const hasAlert = suspensions > 0 || uncertain > 0;

                return (
                  <article
                    key={session.id}
                    className="flex flex-col gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4"
                  >
                    <header className="flex items-start justify-between gap-2">
                      <div className="flex flex-col gap-0.5">
                        <h2 className="font-headline text-[16px] font-bold text-light-on-surface">
                          {session.lotName}
                        </h2>
                        <span className="font-mono text-[12px] font-semibold tabular-nums text-light-on-surface-variant">
                          {new Date(session.endedAt).toLocaleString('pt-BR', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}{' '}
                          · {formatDurationShort(session.startedAt, session.endedAt)}
                        </span>
                      </div>

                      <span
                        className={`rounded-full px-2.5 py-1 text-[12px] font-semibold ${
                          hasAlert
                            ? 'bg-warning-container text-on-warning-container'
                            : 'bg-light-secondary-container text-light-on-secondary-container'
                        }`}
                      >
                        {suspensions > 0
                          ? `${suspensions} suspensão`
                          : uncertain > 0
                            ? `${uncertain} incerta`
                            : 'Estável'}
                      </span>
                    </header>

                    {hasAlert ? (
                      <p className="text-[13px] text-light-on-surface-variant">
                        {suspensions > 0
                          ? `Fluxo suspenso ${suspensions}x por baixa estabilização. `
                          : ''}
                        {uncertain > 0
                          ? `${uncertain} identidade(s) incerta(s) marcada(s) para revisão.`
                          : ''}
                      </p>
                    ) : null}

                    <div className="grid grid-cols-3 gap-2 border-t border-light-outline-variant pt-2.5">
                      <div className="flex flex-col">
                        <span className="text-[12px] font-semibold text-light-on-surface-variant">
                          Únicos
                        </span>
                        <span className="font-headline text-[16px] font-bold tabular-nums text-light-secondary">
                          {uniques}
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[12px] font-semibold text-light-on-surface-variant">
                          Na tela
                        </span>
                        <span className="font-headline text-[16px] font-bold tabular-nums text-light-on-surface">
                          {occupancy}
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[12px] font-semibold text-light-on-surface-variant">
                          Re-ID
                        </span>
                        <span className="font-headline text-[16px] font-bold tabular-nums text-light-tertiary">
                          {reidCount}
                        </span>
                      </div>
                    </div>

                    <footer className="flex items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onOpenSessionResult(session)}
                        className="text-[12px] font-semibold text-light-tertiary hover:underline"
                      >
                        Ver detalhes
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleExport(session)}
                          className="min-h-[38px] rounded-[10px] bg-light-surface-container-low px-3 text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container"
                        >
                          Exportar CSV
                        </button>
                        <button
                          type="button"
                          aria-label="Excluir sessão"
                          onClick={() => void onDeleteSession(session.id)}
                          className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-[10px] bg-light-error-container text-light-on-error-container"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </footer>
                  </article>
                );
              })}
            </section>
          )}
        </main>
      </div>

      <BottomNav active="history" onNavigate={onNavigate} />
    </div>
  );
}
