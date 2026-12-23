import { useState } from 'react';
import { Download, Share2, Trash2, ClipboardCheck } from 'lucide-react';
import { CATEGORY_META, type CountSession } from '../types/scanner';
import {
  downloadSessionCsv,
  formatSessionShareText,
} from '../storage/localDb';

interface HistoryViewProps {
  sessions: readonly CountSession[];
  onDeleteSession: (id: string) => Promise<void>;
}

export function HistoryView({ sessions, onDeleteSession }: HistoryViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const totalHeads = sessions.reduce(
    (acc, s) =>
      acc +
      (s.mode === 'porteira'
        ? s.indicators?.entries ?? s.counts.total
        : s.counts.total),
    0
  );

  const handleShare = async (session: CountSession) => {
    const text = formatSessionShareText(session);
    if (navigator.share) {
      try {
        await navigator.share({
          title: `BoiScanner — ${session.lotName}`,
          text,
        });
        return;
      } catch {
        // Fallback para área de transferência
      }
    }

    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(session.id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Sem clipboard disponível
    }
  };

  return (
    <div className="flex flex-col gap-3 pb-4">
      <div className="flex items-center justify-between rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
        <div>
          <p className="text-xs font-medium text-zinc-400">
            Sessões salvas offline
          </p>
          <p className="text-2xl font-black text-zinc-100">
            {sessions.length}{' '}
            <span className="text-sm font-medium text-zinc-400">
              ({totalHeads} cabeças)
            </span>
          </p>
        </div>
        <span className="rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-400">
          Auditoria Local
        </span>
      </div>

      {sessions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 p-8 text-center">
          <p className="text-sm font-semibold text-zinc-300">
            Nenhuma sessão salva ainda.
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Use o Scanner no modo Linha Virtual ou A Pasto e salve o lote para
            exportar CSV ou compartilhar.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {sessions.map((session) => {
            const ind = session.indicators;
            const suspendedIntervals =
              session.stabilizationHistory?.filter((s) => s.status !== 'GOOD')
                .length ?? 0;

            return (
              <article
                key={session.id}
                className="rounded-2xl border border-zinc-800 bg-zinc-900/90 p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-zinc-100">
                        {session.lotName}
                      </h3>
                      <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold uppercase text-zinc-300">
                        {session.mode === 'porteira'
                          ? `Linha ${session.countingLineConfig?.orientation ?? 'HORIZONTAL'}`
                          : 'A Pasto'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      {new Date(session.endedAt).toLocaleString('pt-BR', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}{' '}
                      · {session.modelName}
                    </p>
                  </div>

                  <div className="text-right">
                    <span className="text-2xl font-black tabular-nums text-emerald-400">
                      {session.mode === 'porteira' && ind
                        ? ind.entries
                        : session.counts.total}
                    </span>
                    <span className="block text-[10px] uppercase text-zinc-400">
                      {session.mode === 'porteira' ? 'entradas' : 'cabeças'}
                    </span>
                  </div>
                </div>

                {session.mode === 'porteira' && ind ? (
                  <div className="mt-2.5 grid grid-cols-4 gap-1.5 text-center text-[11px]">
                    <div className="rounded-lg bg-zinc-950 py-1 ring-1 ring-zinc-800">
                      <span className="block text-[9px] text-emerald-300">
                        Entradas
                      </span>
                      <strong className="text-zinc-100">{ind.entries}</strong>
                    </div>
                    <div className="rounded-lg bg-zinc-950 py-1 ring-1 ring-zinc-800">
                      <span className="block text-[9px] text-orange-300">
                        Saídas
                      </span>
                      <strong className="text-zinc-100">{ind.exits}</strong>
                    </div>
                    <div className="rounded-lg bg-zinc-950 py-1 ring-1 ring-zinc-800">
                      <span className="block text-[9px] text-sky-300">
                        Únicos
                      </span>
                      <strong className="text-zinc-100">
                        {ind.uniqueConfirmed}
                      </strong>
                    </div>
                    <div className="rounded-lg bg-zinc-950 py-1 ring-1 ring-zinc-800">
                      <span className="block text-[9px] text-amber-300">
                        Suspensões
                      </span>
                      <strong className="text-zinc-100">
                        {suspendedIntervals}
                      </strong>
                    </div>
                  </div>
                ) : null}

                <div className="mt-2 grid grid-cols-3 gap-1.5 text-center text-xs">
                  <div className="rounded-lg bg-zinc-950/80 py-1 ring-1 ring-zinc-800">
                    <span className="block text-[10px] text-yellow-300">
                      {CATEGORY_META.bezerro.plural}
                    </span>
                    <strong className="text-sm tabular-nums text-zinc-100">
                      {session.counts.bezerro}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-zinc-950/80 py-1 ring-1 ring-zinc-800">
                    <span className="block text-[10px] text-sky-300">
                      {CATEGORY_META.vaca.plural}
                    </span>
                    <strong className="text-sm tabular-nums text-zinc-100">
                      {session.counts.vaca}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-zinc-950/80 py-1 ring-1 ring-zinc-800">
                    <span className="block text-[10px] text-orange-300">
                      {CATEGORY_META.boi.plural}
                    </span>
                    <strong className="text-sm tabular-nums text-zinc-100">
                      {session.counts.boi}
                    </strong>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleShare(session)}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500/15 text-xs font-bold text-emerald-300 ring-1 ring-emerald-500/30"
                  >
                    {copiedId === session.id ? (
                      <>
                        <ClipboardCheck className="h-4 w-4" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Share2 className="h-4 w-4" />
                        Enviar
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadSessionCsv(session)}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-zinc-800 text-xs font-bold text-zinc-200"
                  >
                    <Download className="h-4 w-4" />
                    CSV
                  </button>

                  <button
                    type="button"
                    onClick={() => void onDeleteSession(session.id)}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-red-500/10 text-xs font-bold text-red-300 ring-1 ring-red-500/20"
                  >
                    <Trash2 className="h-4 w-4" />
                    Excluir
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
