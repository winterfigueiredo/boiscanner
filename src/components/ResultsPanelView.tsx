import { useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Download,
  Eye,
  Fingerprint,
  History,
  Share2,
  Video,
} from 'lucide-react';
import { CATEGORY_META, type CountSession } from '../types/scanner';
import { formatHornLabel, formatSizeLabel } from '../core/animalSignature';
import {
  downloadSessionCsv,
  formatSessionShareText,
} from '../storage/localDb';

interface ResultsPanelViewProps {
  session: CountSession;
  onBackToDashboard: () => void;
  onOpenHistory: () => void;
  onStartNewCount: () => void;
}

function formatDuration(start: number, end: number): string {
  const secs = Math.max(1, Math.round((end - start) / 1000));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins} min ${String(rem).padStart(2, '0')}s`;
}

export function ResultsPanelView({
  session,
  onBackToDashboard,
  onOpenHistory,
  onStartNewCount,
}: ResultsPanelViewProps) {
  const [copied, setCopied] = useState(false);

  const ind = session.indicators;
  const occupancy = ind?.occupancy ?? session.counts.total;
  const entries = ind?.entries ?? session.counts.total;
  const exits = ind?.exits ?? 0;
  const uniques = ind?.uniqueConfirmed ?? session.counts.total;
  const uncertain = ind?.uncertainCount ?? 0;

  const matchedCount = session.events.filter(
    (e) => e.identity_status === 'MATCHED'
  ).length;
  const highConfCount = session.events.filter((e) => e.confidence >= 0.7).length;
  const avgConfidencePct =
    session.events.length > 0
      ? `${(
          (session.events.reduce((acc, e) => acc + e.confidence, 0) /
            session.events.length) *
          100
        )
          .toFixed(1)
          .replace('.', ',')}%`
      : '—';
  const suspendedCount =
    session.stabilizationHistory?.filter((s) => s.status !== 'GOOD').length ?? 0;
  const hasVirtualLineFlow = Boolean(session.countingLineConfig);

  const handleShare = async () => {
    const text = formatSessionShareText(session);
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Boiscanner — ${session.lotName}`,
          text,
        });
        return;
      } catch {
        // Fallback clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Sem clipboard
    }
  };

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-[430px] flex-col bg-light-surface text-light-on-surface">
      {/* Contextual Header */}
      <header className="flex items-center justify-between gap-2 border-b border-light-outline-variant bg-light-surface px-4 py-3">
        <button
          type="button"
          onClick={onBackToDashboard}
          aria-label="Voltar ao Dashboard"
          className="inline-flex h-[48px] w-[48px] items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface"
        >
          <ArrowLeft className="h-[22px] w-[22px]" />
        </button>

        <div className="flex flex-col items-center text-center">
          <h1 className="font-headline text-[18px] font-bold text-light-on-surface">
            Resultados da sessão
          </h1>
          <span className="font-mono text-[12px] font-semibold tabular-nums text-light-on-surface-variant">
            {session.lotName}
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenHistory}
          aria-label="Abrir histórico"
          className="inline-flex h-[48px] w-[48px] items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface"
        >
          <History className="h-[22px] w-[22px]" />
        </button>
      </header>

      {/* Main Results */}
      <main className="flex flex-col gap-4 px-4 py-4 pb-10">
        {/* Unique Individuals & Final Occupancy */}
        <section
          aria-label="Indivíduos únicos e ocupação"
          className="grid grid-cols-2 items-stretch gap-3"
        >
          <article className="flex h-full flex-col justify-between gap-2 rounded-[16px] bg-light-primary p-4 text-light-on-primary">
            <header className="flex items-center justify-between gap-1">
              <h2 className="text-[12px] font-semibold text-light-on-primary/80">
                Indivíduos únicos
              </h2>
              <Fingerprint className="h-[18px] w-[18px]" />
            </header>
            <div className="flex flex-col gap-1">
              <p className="font-headline text-[32px] font-extrabold leading-[36px] tabular-nums">
                {uniques}
              </p>
              <span className="text-[12px] font-semibold text-light-on-primary/80">
                {matchedCount} reidentificações
              </span>
            </div>
          </article>

          <article className="flex h-full flex-col justify-between gap-2 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4">
            <header className="flex items-center justify-between gap-1">
              <h2 className="text-[12px] font-semibold text-light-on-surface-variant">
                Na tela ao final
              </h2>
              <Eye className="h-[18px] w-[18px] text-light-tertiary" />
            </header>
            <div className="flex flex-col gap-1">
              <p className="font-headline text-[32px] font-extrabold leading-[36px] tabular-nums text-light-on-surface">
                {occupancy}
              </p>
              <span className="text-[12px] font-semibold text-light-on-surface-variant">
                {formatDuration(session.startedAt, session.endedAt)}
              </span>
            </div>
          </article>
        </section>

        {/* Categorias (+ Fluxo bidirecional apenas se sessão usou linha virtual) */}
        <section
          aria-label="Contagem por categoria"
          className="flex flex-col gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-[16px] font-bold text-light-on-surface">
              {hasVirtualLineFlow
                ? 'Fluxo na linha virtual'
                : 'Contagem por categoria'}
            </h2>
            <span className="font-mono text-[12px] font-semibold tabular-nums text-light-on-surface-variant">
              {formatDuration(session.startedAt, session.endedAt)}
            </span>
          </div>

          {hasVirtualLineFlow ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1 rounded-[12px] border border-light-outline-variant bg-light-secondary-container/40 p-3">
                <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-light-on-surface-variant">
                  <ArrowUp className="h-4 w-4 text-light-secondary" />
                  Entradas
                </span>
                <span className="font-headline text-[28px] font-bold leading-[34px] tabular-nums text-light-secondary">
                  +{entries}
                </span>
              </div>

              <div className="flex flex-col gap-1 rounded-[12px] border border-light-outline-variant bg-light-tertiary-container/50 p-3">
                <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-light-on-surface-variant">
                  <ArrowDown className="h-4 w-4 text-light-tertiary" />
                  Saídas
                </span>
                <span className="font-headline text-[28px] font-bold leading-[34px] tabular-nums text-light-tertiary">
                  -{exits}
                </span>
              </div>
            </div>
          ) : null}

          {/* Categorias Bezerro / Vaca / Boi */}
          <div
            className={`grid grid-cols-3 gap-2 text-center ${
              hasVirtualLineFlow
                ? 'border-t border-light-outline-variant pt-3'
                : ''
            }`}
          >
            <div className="rounded-[10px] bg-light-surface-container-low py-2">
              <span className="block text-[11px] font-semibold text-light-on-surface-variant">
                {CATEGORY_META.bezerro.plural}
              </span>
              <strong className="font-headline text-[18px] font-bold tabular-nums text-light-on-surface">
                {session.counts.bezerro}
              </strong>
            </div>
            <div className="rounded-[10px] bg-light-surface-container-low py-2">
              <span className="block text-[11px] font-semibold text-light-on-surface-variant">
                {CATEGORY_META.vaca.plural}
              </span>
              <strong className="font-headline text-[18px] font-bold tabular-nums text-light-on-surface">
                {session.counts.vaca}
              </strong>
            </div>
            <div className="rounded-[10px] bg-light-surface-container-low py-2">
              <span className="block text-[11px] font-semibold text-light-on-surface-variant">
                {CATEGORY_META.boi.plural}
              </span>
              <strong className="font-headline text-[18px] font-bold tabular-nums text-light-on-surface">
                {session.counts.boi}
              </strong>
            </div>
          </div>
        </section>

        {/* Galeria de características gravadas nesta sessão */}
        {session.recordedAnimals && session.recordedAnimals.length > 0 ? (
          <section
            aria-label="Características gravadas por animal"
            className="flex flex-col gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-[16px] font-bold text-light-on-surface">
                Perfis gravados ({session.recordedAnimals.length})
              </h2>
              <span className="font-mono text-[11px] font-semibold text-light-secondary">
                72 características · Re-ID
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {session.recordedAnimals.slice(0, 15).map((animal) => (
                <div
                  key={animal.animalId}
                  className="flex items-start gap-2.5 rounded-[12px] border border-light-outline-variant bg-light-surface-container-low p-2.5"
                >
                  {animal.thumbnailDataUrl ? (
                    <img
                      src={animal.thumbnailDataUrl}
                      alt={animal.name || animal.animalId}
                      className="h-14 w-16 shrink-0 rounded-[8px] object-cover"
                    />
                  ) : (
                    <div className="flex h-14 w-16 shrink-0 items-center justify-center rounded-[8px] bg-light-surface-container font-mono text-[12px] font-bold text-light-on-surface-variant">
                      {animal.animalId.replace('BOV-', '#')}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate font-mono text-[12px] font-bold text-light-on-surface">
                        {animal.name || animal.animalId} ·{' '}
                        {CATEGORY_META[animal.category].label}
                      </p>
                      <span className="shrink-0 font-mono text-[10px] font-semibold text-light-tertiary">
                        {animal.templates.length} âng. · {animal.seenCount}×
                      </span>
                    </div>

                    {animal.traits ? (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        <span className="rounded-full bg-light-surface-container-lowest px-2 py-0.5 text-[10px] font-semibold text-light-on-surface ring-1 ring-light-outline-variant">
                          Cor: {animal.traits.coatColor}
                        </span>
                        <span className="rounded-full bg-light-surface-container-lowest px-2 py-0.5 text-[10px] font-semibold text-light-on-surface ring-1 ring-light-outline-variant">
                          {animal.traits.colorPattern}
                        </span>
                        <span className="rounded-full bg-light-surface-container-lowest px-2 py-0.5 text-[10px] font-semibold text-light-on-surface ring-1 ring-light-outline-variant">
                          Porte: {formatSizeLabel(animal.traits.sizeClass)}
                        </span>
                        <span className="rounded-full bg-light-secondary-container/70 px-2 py-0.5 text-[10px] font-semibold text-light-on-secondary-container">
                          {formatHornLabel(animal.traits.hornStatus)}
                        </span>
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* Reliability & Uncertain Identities */}
        <section
          aria-label="Confiabilidade da detecção"
          className="flex flex-col gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-[16px] font-bold text-light-on-surface">
              Confiabilidade da sessão
            </h2>
            <span className="rounded-full bg-light-secondary-container px-3 py-1 font-mono text-[13px] font-semibold tabular-nums text-light-on-secondary-container">
              {avgConfidencePct}
            </span>
          </div>

          <div className="flex flex-col gap-2 border-t border-light-outline-variant pt-2.5 text-[14px]">
            <div className="flex items-center justify-between">
              <span className="text-light-on-surface-variant">
                Detecções de alta confiança
              </span>
              <span className="font-mono text-[13px] font-semibold tabular-nums text-light-on-surface">
                {highConfCount}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-light-on-surface-variant">
                Reidentificações confirmadas
              </span>
              <span className="font-mono text-[13px] font-semibold tabular-nums text-light-tertiary">
                {matchedCount}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-light-on-surface-variant">
                Identidade incerta
              </span>
              <span className="rounded-full bg-warning-container px-2.5 py-0.5 font-mono text-[12px] font-semibold tabular-nums text-on-warning-container">
                {uncertain} {uncertain === 1 ? 'caso' : 'casos'}
              </span>
            </div>
            {suspendedCount > 0 ? (
              <div className="flex items-center justify-between">
                <span className="text-light-on-surface-variant">
                  Suspensões de estabilização
                </span>
                <span className="font-mono text-[13px] font-semibold tabular-nums text-light-on-surface">
                  {suspendedCount}
                </span>
              </div>
            ) : null}
          </div>
        </section>

        {/* Action Buttons */}
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => downloadSessionCsv(session)}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[12px] border border-light-outline-variant bg-light-surface-container-lowest px-4 text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              <Download className="h-[18px] w-[18px]" />
              <span>Exportar CSV</span>
            </button>

            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[12px] border border-light-outline-variant bg-light-surface-container-lowest px-4 text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              {copied ? (
                <>
                  <Check className="h-[18px] w-[18px] text-light-secondary" />
                  <span>Copiado</span>
                </>
              ) : (
                <>
                  <Share2 className="h-[18px] w-[18px]" />
                  <span>Compartilhar</span>
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={onStartNewCount}
            className="inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[12px] bg-light-primary px-6 text-[14px] font-semibold text-light-on-primary transition-colors hover:bg-light-secondary active:scale-[0.98]"
          >
            <Video className="h-5 w-5" />
            <span>Nova contagem</span>
          </button>
        </div>
      </main>
    </div>
  );
}
