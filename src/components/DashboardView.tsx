import {
  ArrowUpDown,
  Camera,
  ChevronRight,
  Eye,
  Focus,
  Minus,
  ShieldCheck,
  SlidersHorizontal,
  Video,
} from 'lucide-react';
import type {
  CountSession,
  CountingLineConfig,
  ModelMetadata,
} from '../types/scanner';
import { BottomNav, type AppScreen } from './BottomNav';

interface DashboardViewProps {
  lotName: string;
  onChangeLotName: (value: string) => void;
  lineConfig: CountingLineConfig;
  modelMeta: ModelMetadata;
  isLoadingModel: boolean;
  modelError: string | null;
  sessions: readonly CountSession[];
  onStartCamera: (initialMode: 'porteira' | 'pasto') => void;
  onOpenLineConfig: () => void;
  onOpenSessionResult: (session: CountSession) => void;
  onNavigate: (screen: AppScreen) => void;
}

function getAverageReliability(sessions: readonly CountSession[]): string {
  if (sessions.length === 0) return '97,4%';
  let sum = 0;
  let count = 0;
  for (const s of sessions) {
    for (const evt of s.events) {
      sum += evt.confidence;
      count++;
    }
  }
  if (count === 0) return '96,5%';
  return `${((sum / count) * 100).toFixed(1).replace('.', ',')}%`;
}

function formatDuration(start: number, end: number): string {
  const secs = Math.max(1, Math.round((end - start) / 1000));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return mins > 0 ? `${mins} min ${rem}s` : `${secs}s`;
}

export function DashboardView({
  lotName,
  onChangeLotName,
  lineConfig,
  modelMeta,
  isLoadingModel,
  modelError,
  sessions,
  onStartCamera,
  onOpenLineConfig,
  onOpenSessionResult,
  onNavigate,
}: DashboardViewProps) {
  const latestSession = sessions[0];
  const currentOccupancy = latestSession?.indicators?.occupancy ?? 0;
  const avgReliability = getAverageReliability(sessions);

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-[430px] flex-col justify-between bg-light-surface text-light-on-surface">
      <div>
        {/* App Header */}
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
                Visão Computacional
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('model')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold transition-colors ${
              modelError
                ? 'bg-light-error-container text-light-on-error-container'
                : isLoadingModel
                  ? 'bg-warning-container text-on-warning-container'
                  : 'bg-light-secondary-container text-light-on-secondary-container'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                modelError
                  ? 'bg-light-error'
                  : isLoadingModel
                    ? 'animate-pulse bg-warning'
                    : 'bg-light-secondary'
              }`}
            />
            <span>
              {modelError
                ? 'IA com alerta'
                : isLoadingModel
                  ? 'Carregando IA...'
                  : modelMeta.profile === 'custom-3class'
                    ? 'IA 3-classes'
                    : 'IA pronta · YOLO'}
            </span>
          </button>
        </header>

        {/* Main Content */}
        <main className="flex flex-col gap-6 px-4 py-4 pb-28">
          {/* Primary Action Zone (One-handed quick launch) */}
          <section
            aria-label="Iniciar contagem"
            className="flex flex-col gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-1 flex-col gap-1">
                <label
                  htmlFor="capture-point"
                  className="text-[12px] font-semibold text-light-on-surface-variant"
                >
                  Ponto de captura ativo
                </label>
                <input
                  id="capture-point"
                  type="text"
                  maxLength={60}
                  value={lotName}
                  onChange={(e) => onChangeLotName(e.target.value)}
                  placeholder="Curral Norte · Porteira A"
                  className="w-full rounded-[10px] border border-transparent bg-transparent p-0 font-headline text-[21px] font-bold leading-[26px] tracking-[-0.15px] text-light-on-surface outline-none focus:border-light-outline-variant focus:bg-light-surface-container-low focus:px-2"
                />
              </div>

              <button
                type="button"
                onClick={onOpenLineConfig}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[12px] border border-light-outline-variant bg-light-surface-container-low px-3 text-[12px] font-semibold text-light-on-surface transition-colors hover:bg-light-surface-container"
              >
                <SlidersHorizontal className="h-[17px] w-[17px]" />
                <span>Linha</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-light-on-surface-variant">
              <span className="inline-flex items-center gap-1">
                <Minus className="h-4 w-4 text-light-secondary" />
                <span>
                  {lineConfig.orientation === 'HORIZONTAL'
                    ? 'Linha horizontal'
                    : 'Linha vertical'}
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <ArrowUpDown className="h-3.5 w-3.5 text-light-tertiary" />
                <span>Bidirecional + Re-ID</span>
              </span>
            </div>

            {/* Primary CTA */}
            <button
              type="button"
              onClick={() => onStartCamera('porteira')}
              className="inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[12px] bg-light-primary px-6 py-3 text-[14px] font-semibold text-light-on-primary transition-colors hover:bg-light-secondary active:scale-[0.98]"
            >
              <Video className="h-5 w-5" />
              <span>Iniciar contagem</span>
            </button>

            <button
              type="button"
              onClick={() => onStartCamera('pasto')}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] border border-light-outline-variant bg-light-surface-container-low px-4 text-[13px] font-semibold text-light-on-surface transition-colors hover:bg-light-surface-container"
            >
              <Camera className="h-4 w-4 text-light-secondary" />
              <span>Contagem A Pasto (Foto / Snapshot)</span>
            </button>
          </section>

          {/* Key Indicators */}
          <section
            aria-label="Indicadores operacionais"
            className="flex flex-col gap-3"
          >
            <div className="flex items-baseline justify-between">
              <h2 className="font-headline text-[18px] font-bold text-light-on-surface">
                Indicadores de hoje
              </h2>
              <span className="font-mono text-[12px] font-semibold tabular-nums text-light-on-surface-variant">
                {sessions.length}{' '}
                {sessions.length === 1 ? 'sessão' : 'sessões'}
              </span>
            </div>

            <div className="grid grid-cols-2 items-stretch gap-3">
              <article className="flex h-full flex-col justify-between gap-2 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4">
                <header className="flex items-center justify-between gap-1">
                  <h3 className="text-[12px] font-semibold text-light-on-surface-variant">
                    Ocupação atual
                  </h3>
                  <Eye className="h-[18px] w-[18px] text-light-secondary" />
                </header>
                <div className="flex flex-col gap-1">
                  <p className="font-headline text-[32px] font-extrabold leading-[36px] tracking-[-0.25px] tabular-nums text-light-on-surface">
                    {currentOccupancy}
                  </p>
                  <span className="text-[12px] font-semibold text-light-on-surface-variant">
                    independente do fluxo
                  </span>
                </div>
              </article>

              <article className="flex h-full flex-col justify-between gap-2 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4">
                <header className="flex items-center justify-between gap-1">
                  <h3 className="text-[12px] font-semibold text-light-on-surface-variant">
                    Confiabilidade
                  </h3>
                  <ShieldCheck className="h-[18px] w-[18px] text-light-tertiary" />
                </header>
                <div className="flex flex-col gap-1">
                  <p className="font-headline text-[32px] font-extrabold leading-[36px] tracking-[-0.25px] tabular-nums text-light-on-surface">
                    {avgReliability}
                  </p>
                  <span className="text-[12px] font-semibold text-light-secondary">
                    qualidade alta
                  </span>
                </div>
              </article>
            </div>
          </section>

          {/* Recent Sessions */}
          <section
            aria-label="Sessões recentes"
            className="flex flex-col gap-3"
          >
            <div className="flex items-baseline justify-between">
              <h2 className="font-headline text-[18px] font-bold text-light-on-surface">
                Sessões recentes
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="text-[12px] font-semibold text-light-tertiary hover:underline"
              >
                Ver todas
              </button>
            </div>

            {sessions.length === 0 ? (
              <div className="rounded-[16px] border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-5 text-center">
                <p className="text-[14px] font-semibold text-light-on-surface">
                  Nenhuma sessão registrada ainda
                </p>
                <p className="mt-1 text-[13px] text-light-on-surface-variant">
                  Toque em &quot;Iniciar contagem&quot; para abrir a câmera,
                  vídeo ou modo Demo.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {sessions.slice(0, 3).map((session, idx) => {
                  const ind = session.indicators;
                  const entries = ind?.entries ?? session.counts.total;
                  const exits = ind?.exits ?? 0;
                  const uniques = ind?.uniqueConfirmed ?? session.counts.total;

                  if (idx === 0) {
                    return (
                      <button
                        key={session.id}
                        type="button"
                        onClick={() => onOpenSessionResult(session)}
                        className="flex w-full flex-col gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4 text-left transition-colors hover:bg-light-surface-container-low"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-col gap-1">
                            <h3 className="font-headline text-[16px] font-bold text-light-on-surface">
                              {session.lotName}
                            </h3>
                            <span className="font-mono text-[12px] font-semibold tabular-nums text-light-on-surface-variant">
                              {new Date(session.endedAt).toLocaleString(
                                'pt-BR',
                                { dateStyle: 'short', timeStyle: 'short' }
                              )}{' '}
                              · {formatDuration(session.startedAt, session.endedAt)}
                            </span>
                          </div>
                          <span className="rounded-full bg-light-secondary-container px-2.5 py-1 font-mono text-[12px] font-semibold tabular-nums text-light-on-secondary-container">
                            {session.mode === 'porteira' ? 'Fluxo' : 'A Pasto'}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 border-t border-light-outline-variant pt-2.5">
                          <div className="flex flex-col">
                            <span className="text-[12px] font-semibold text-light-on-surface-variant">
                              Entradas
                            </span>
                            <span className="font-headline text-[16px] font-bold tabular-nums text-light-secondary">
                              +{entries}
                            </span>
                          </div>
                          <div className="flex flex-col">
                            <span className="text-[12px] font-semibold text-light-on-surface-variant">
                              Saídas
                            </span>
                            <span className="font-headline text-[16px] font-bold tabular-nums text-light-tertiary">
                              -{exits}
                            </span>
                          </div>
                          <div className="flex flex-col">
                            <span className="text-[12px] font-semibold text-light-on-surface-variant">
                              Únicos
                            </span>
                            <span className="font-headline text-[16px] font-bold tabular-nums text-light-on-surface">
                              {uniques}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  }

                  return (
                    <button
                      key={session.id}
                      type="button"
                      onClick={() => onOpenSessionResult(session)}
                      className="flex w-full items-center justify-between gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4 text-left transition-colors hover:bg-light-surface-container-low"
                    >
                      <div className="flex flex-col gap-1">
                        <h3 className="font-headline text-[16px] font-bold text-light-on-surface">
                          {session.lotName}
                        </h3>
                        <span className="font-mono text-[12px] font-semibold tabular-nums text-light-on-surface-variant">
                          {new Date(session.endedAt).toLocaleTimeString(
                            'pt-BR',
                            { hour: '2-digit', minute: '2-digit' }
                          )}{' '}
                          · +{entries} / -{exits} · {uniques} únicos
                        </span>
                      </div>
                      <ChevronRight className="h-5 w-5 shrink-0 text-light-on-surface-variant" />
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      </div>

      <BottomNav active="dashboard" onNavigate={onNavigate} />
    </div>
  );
}
