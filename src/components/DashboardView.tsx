import {
  Camera,
  ChevronRight,
  Fingerprint,
  Focus,
  ShieldCheck,
  Video,
  Zap,
} from 'lucide-react';
import type { CountSession, ModelMetadata } from '../types/scanner';
import { BottomNav, type AppScreen } from './BottomNav';

interface DashboardViewProps {
  lotName: string;
  onChangeLotName: (value: string) => void;
  modelMeta: ModelMetadata;
  isLoadingModel: boolean;
  modelError: string | null;
  sessions: readonly CountSession[];
  onStartCamera: (initialMode: 'porteira' | 'pasto') => void;
  onOpenSessionResult: (session: CountSession) => void;
  onNavigate: (screen: AppScreen) => void;
}

function getAverageReliability(
  sessions: readonly CountSession[]
): { label: string; sublabel: string } {
  let sum = 0;
  let count = 0;
  for (const s of sessions) {
    for (const evt of s.events) {
      sum += evt.confidence;
      count++;
    }
  }
  if (count === 0) {
    return { label: '—', sublabel: 'aguardando contagem' };
  }
  const avg = (sum / count) * 100;
  const sublabel =
    avg >= 75 ? 'qualidade alta' : avg >= 50 ? 'qualidade média' : 'revisar luz/ângulo';
  return {
    label: `${avg.toFixed(1).replace('.', ',')}%`,
    sublabel,
  };
}

function formatBuildTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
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
  modelMeta,
  isLoadingModel,
  modelError,
  sessions,
  onStartCamera,
  onOpenSessionResult,
  onNavigate,
}: DashboardViewProps) {
  const latestSession = sessions[0];
  const latestUniques =
    latestSession?.indicators?.uniqueConfirmed ??
    latestSession?.counts.total ??
    0;
  const reliability = getAverageReliability(sessions);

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
          {/* Build / Commit Stamp */}
          <div className="flex items-center justify-between rounded-[12px] border border-light-outline-variant bg-light-surface-container-low px-3 py-1.5 font-mono text-[11px] font-semibold tabular-nums text-light-on-surface-variant">
            <span>Commit #{__APP_COMMIT_SHA__}</span>
            <span>Atualizado {formatBuildTime(__APP_BUILD_TIME__)}</span>
          </div>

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
                  placeholder="Nome do lote ou pasto (opcional)"
                  className="w-full rounded-[10px] border border-transparent bg-transparent p-0 font-headline text-[21px] font-bold leading-[26px] tracking-[-0.15px] text-light-on-surface placeholder:text-light-on-surface-variant/60 outline-none focus:border-light-outline-variant focus:bg-light-surface-container-low focus:px-2"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-light-on-surface-variant">
              <span className="inline-flex items-center gap-1">
                <Fingerprint className="h-4 w-4 text-light-secondary" />
                <span>Indivíduos únicos · ByteTrack + Re-ID</span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Zap className="h-3.5 w-3.5 text-light-tertiary" />
                <span>Sem estabilização</span>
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
                    Última contagem
                  </h3>
                  <Fingerprint className="h-[18px] w-[18px] text-light-secondary" />
                </header>
                <div className="flex flex-col gap-1">
                  <p className="font-headline text-[32px] font-extrabold leading-[36px] tracking-[-0.25px] tabular-nums text-light-on-surface">
                    {latestUniques}
                  </p>
                  <span className="text-[12px] font-semibold text-light-on-surface-variant">
                    indivíduos únicos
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
                    {reliability.label}
                  </p>
                  <span className="text-[12px] font-semibold text-light-on-surface-variant">
                    {reliability.sublabel}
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
                  Toque em &quot;Iniciar contagem&quot; para abrir a câmera ou
                  selecionar um vídeo/foto.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {sessions.slice(0, 3).map((session, idx) => {
                  const ind = session.indicators;
                  const uniques = ind?.uniqueConfirmed ?? session.counts.total;
                  const occupancy = ind?.occupancy ?? session.counts.total;
                  const reidCount = session.events.filter(
                    (e) => e.identity_status === 'MATCHED'
                  ).length;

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
                            {session.mode === 'porteira' ? 'Ao vivo' : 'A Pasto'}
                          </span>
                        </div>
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
                          · {uniques} únicos · {reidCount} Re-ID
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
