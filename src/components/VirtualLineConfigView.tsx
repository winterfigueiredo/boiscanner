import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Check,
  GripHorizontal,
  GripVertical,
  Minus,
  SeparatorVertical,
} from 'lucide-react';
import type { CountingLineConfig, LineOrientation } from '../types/scanner';

interface VirtualLineConfigViewProps {
  lineConfig: CountingLineConfig;
  onChangeLineConfig: (next: CountingLineConfig) => void;
  onBack: () => void;
  onApplyToCamera: () => void;
}

export function VirtualLineConfigView({
  lineConfig,
  onChangeLineConfig,
  onBack,
  onApplyToCamera,
}: VirtualLineConfigViewProps) {
  const areaRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hasLivePreview, setHasLivePreview] = useState(false);

  // Tenta abrir preview leve da câmera traseira para calibrar a linha sobre o curral real
  useEffect(() => {
    let activeStream: MediaStream | null = null;
    let cancelled = false;

    const openPreview = async () => {
      if (!navigator.mediaDevices?.getUserMedia) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        activeStream = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setHasLivePreview(true);
        }
      } catch {
        setHasLivePreview(false);
      }
    };

    void openPreview();

    return () => {
      cancelled = true;
      activeStream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const setOrientation = (orientation: LineOrientation) => {
    onChangeLineConfig({
      ...lineConfig,
      orientation,
      updated_at: Date.now(),
    });
  };

  const invertDirection = () => {
    onChangeLineConfig({
      ...lineConfig,
      direction_a_label: lineConfig.direction_b_label,
      direction_b_label: lineConfig.direction_a_label,
      updated_at: Date.now(),
    });
  };

  const updatePosFromPointer = (clientX: number, clientY: number) => {
    const el = areaRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const raw =
      lineConfig.orientation === 'HORIZONTAL'
        ? (clientY - rect.top) / rect.height
        : (clientX - rect.left) / rect.width;
    const clamped = Math.max(0.15, Math.min(0.85, raw));
    onChangeLineConfig({
      ...lineConfig,
      position: Number(clamped.toFixed(3)),
      updated_at: Date.now(),
    });
  };

  const labelB = lineConfig.direction_b_label === 'ENTRY' ? 'Entrada' : 'Saída';
  const labelA = lineConfig.direction_a_label === 'ENTRY' ? 'Entrada' : 'Saída';

  const summaryText =
    lineConfig.orientation === 'HORIZONTAL'
      ? `${labelB} acima da linha · ${labelA} abaixo`
      : `${labelB} à esquerda · ${labelA} à direita`;

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-[430px] flex-col justify-between bg-light-surface text-light-on-surface">
      {/* Contextual Header */}
      <header className="flex items-center justify-between gap-2 border-b border-light-outline-variant bg-light-surface px-4 py-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Voltar"
          className="inline-flex h-[48px] w-[48px] items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface"
        >
          <ArrowLeft className="h-[22px] w-[22px]" />
        </button>

        <h1 className="font-headline text-[18px] font-bold text-light-on-surface">
          Linha virtual
        </h1>

        <button
          type="button"
          onClick={onApplyToCamera}
          className="inline-flex min-h-[44px] items-center justify-center rounded-[12px] bg-light-primary px-3.5 text-[12px] font-semibold text-light-on-primary"
        >
          Salvar
        </button>
      </header>

      {/* Calibration Viewport */}
      <main className="flex flex-1 flex-col gap-3 p-4">
        {/* Orientation Selector Tabs */}
        <div
          role="tablist"
          aria-label="Orientação da linha virtual"
          className="grid grid-cols-2 gap-1 rounded-[12px] border border-light-outline-variant bg-light-surface-container p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={lineConfig.orientation === 'HORIZONTAL'}
            onClick={() => setOrientation('HORIZONTAL')}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] px-3 text-[14px] font-semibold transition-colors ${
              lineConfig.orientation === 'HORIZONTAL'
                ? 'bg-light-primary text-light-on-primary'
                : 'text-light-on-surface-variant'
            }`}
          >
            <Minus className="h-[18px] w-[18px]" />
            <span>Horizontal</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={lineConfig.orientation === 'VERTICAL'}
            onClick={() => setOrientation('VERTICAL')}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] px-3 text-[14px] font-semibold transition-colors ${
              lineConfig.orientation === 'VERTICAL'
                ? 'bg-light-primary text-light-on-primary'
                : 'text-light-on-surface-variant'
            }`}
          >
            <SeparatorVertical className="h-[18px] w-[18px]" />
            <span>Vertical</span>
          </button>
        </div>

        {/* Interactive Calibration Area (draggable with finger/mouse) */}
        <section
          ref={areaRef}
          aria-label="Área de ajuste da linha"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setIsDragging(true);
            updatePosFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!isDragging) return;
            updatePosFromPointer(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            if (isDragging) {
              setIsDragging(false);
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }
          }}
          onPointerCancel={() => setIsDragging(false)}
          className={`relative min-h-[380px] w-full flex-1 touch-none overflow-hidden rounded-[16px] border border-light-outline-variant bg-dark-background ${
            lineConfig.orientation === 'HORIZONTAL'
              ? 'cursor-ns-resize'
              : 'cursor-ew-resize'
          }`}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            className={`absolute inset-0 h-full w-full object-cover ${
              hasLivePreview ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Grade técnica de referência caso câmera não esteja aberta */}
          {!hasLivePreview ? (
            <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(32,201,151,0.08)_1px,transparent_1px),linear-gradient(to_bottom,rgba(32,201,151,0.08)_1px,transparent_1px)] bg-[size:32px_32px]">
              <div className="absolute inset-x-0 top-4 text-center">
                <span className="rounded-full border border-dark-outline-variant bg-dark-surface/90 px-3 py-1 font-mono text-[11px] font-semibold text-dark-on-surface-variant">
                  Arraste a linha sobre a área útil ({Math.round(lineConfig.position * 100)}%)
                </span>
              </div>
            </div>
          ) : null}

          {/* Área ROI */}
          <div className="pointer-events-none absolute inset-3 rounded-[10px] border border-dashed border-white/25" />

          {/* Linha Horizontal Arrastável */}
          {lineConfig.orientation === 'HORIZONTAL' ? (
            <div
              style={{ top: `${lineConfig.position * 100}%` }}
              className="pointer-events-none absolute inset-x-4 flex -translate-y-1/2 items-center"
            >
              <div className="relative h-1 w-full bg-tech-green">
                <div
                  className={`absolute -top-9 left-2 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-semibold ${
                    lineConfig.direction_b_label === 'ENTRY'
                      ? 'border-tech-green bg-dark-surface/90 text-tech-green'
                      : 'border-signal-blue bg-dark-surface/90 text-dark-tertiary'
                  }`}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                  <span>{labelB}</span>
                </div>

                <div
                  className={`absolute top-3 left-2 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-semibold ${
                    lineConfig.direction_a_label === 'ENTRY'
                      ? 'border-tech-green bg-dark-surface/90 text-tech-green'
                      : 'border-signal-blue bg-dark-surface/90 text-dark-tertiary'
                  }`}
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                  <span>{labelA}</span>
                </div>

                <div className="absolute -top-6 right-4 inline-flex h-[48px] w-[48px] items-center justify-center rounded-full border-2 border-tech-green bg-light-primary text-light-on-primary">
                  <GripHorizontal className="h-5 w-5" />
                </div>
              </div>
            </div>
          ) : (
            /* Linha Vertical Arrastável */
            <div
              style={{ left: `${lineConfig.position * 100}%` }}
              className="pointer-events-none absolute inset-y-4 flex -translate-x-1/2 flex-col items-center"
            >
              <div className="relative h-full w-1 bg-tech-green">
                <div
                  className={`absolute top-4 right-3 inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] font-semibold ${
                    lineConfig.direction_b_label === 'ENTRY'
                      ? 'border-tech-green bg-dark-surface/90 text-tech-green'
                      : 'border-signal-blue bg-dark-surface/90 text-dark-tertiary'
                  }`}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{labelB}</span>
                </div>

                <div
                  className={`absolute top-4 left-3 inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] font-semibold ${
                    lineConfig.direction_a_label === 'ENTRY'
                      ? 'border-tech-green bg-dark-surface/90 text-tech-green'
                      : 'border-signal-blue bg-dark-surface/90 text-dark-tertiary'
                  }`}
                >
                  <span>{labelA}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </div>

                <div className="absolute bottom-6 -left-6 inline-flex h-[48px] w-[48px] items-center justify-center rounded-full border-2 border-tech-green bg-light-primary text-light-on-primary">
                  <GripVertical className="h-5 w-5" />
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Direction & Precision Controls */}
        <section
          aria-label="Configuração de direção"
          className="flex flex-col gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4"
        >
          <div className="flex flex-col gap-0.5">
            <span className="font-headline text-[16px] font-bold text-light-on-surface">
              Direção de entrada e saída
            </span>
            <span className="text-[14px] text-light-on-surface-variant">
              {summaryText}
            </span>
          </div>

          <button
            type="button"
            onClick={invertDirection}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[12px] border border-light-outline-variant bg-light-surface-container-lowest px-4 text-[14px] font-semibold text-light-on-surface transition-colors hover:bg-light-surface-container-low"
          >
            <ArrowUpDown className="h-5 w-5" />
            <span>Inverter Entrada / Saída</span>
          </button>

          <button
            type="button"
            onClick={onApplyToCamera}
            className="inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[12px] bg-light-primary px-6 text-[14px] font-semibold text-light-on-primary transition-colors hover:bg-light-secondary active:scale-[0.98]"
          >
            <Check className="h-5 w-5" />
            <span>Aplicar na câmera</span>
          </button>
        </section>
      </main>
    </div>
  );
}
