import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  MAX_ONNX_FILE_BYTES,
  type DatasetSample,
  type ModelMetadata,
} from '../types/scanner';

interface ModelDatasetViewProps {
  modelMeta: ModelMetadata;
  isCustomModel: boolean;
  isLoadingModel: boolean;
  onUploadOnnx: (file: File) => Promise<void>;
  onResetModel: () => Promise<void>;
  datasetSamples: readonly DatasetSample[];
  onDeleteSample: (id: string) => Promise<void>;
  onBack: () => void;
}

const PUBLIC_DATASETS = [
  {
    name: 'Cow, Calf, or Bull (Roboflow — CC BY 4.0)',
    classes: 'Cow, Calf, Bull (vaca, bezerro, boi)',
    url: 'https://universe.roboflow.com/kaci-anderson-ktgzu/cow-calf-or-bull',
    note: 'Dataset aberto já separado nas 3 classes exatas do Boiscanner.',
  },
  {
    name: '8-Calves Tracking Dataset (Hugging Face)',
    classes: 'Bezerros agrupados com oclusão',
    url: 'https://huggingface.co/datasets/tonyFang04/8-calves',
    note: 'Reforça a precisão de rastreamento em lotes densos.',
  },
  {
    name: 'Cows Detection Dataset (Hugging Face)',
    classes: 'Vacas em múltiplos ângulos e luzes',
    url: 'https://huggingface.co/datasets/UniqueData/cows-detection-dataset',
    note: 'Complemento para robustez sob sol forte e sombra.',
  },
] as const;

function formatMb(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ModelDatasetView({
  modelMeta,
  isCustomModel,
  isLoadingModel,
  onUploadOnnx,
  onResetModel,
  datasetSamples,
  onDeleteSample,
  onBack,
}: ModelDatasetViewProps) {
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    setError(null);
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.onnx')) {
      setError('Selecione um arquivo válido .onnx (YOLOv8n ou YOLO11n).');
      return;
    }

    if (file.size > MAX_ONNX_FILE_BYTES) {
      setError('Arquivo acima do limite de 80 MB recomendado para celular.');
      return;
    }

    try {
      await onUploadOnnx(file);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Falha ao carregar modelo ONNX: ${err.message}`
          : 'Erro ao inicializar sessão ONNX.'
      );
    }
  };

  const downloadSample = (sample: DatasetSample, index: number) => {
    const a = document.createElement('a');
    a.href = sample.dataUrl;
    a.download = `boiscanner-frame-${index + 1}-${sample.mode}.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-[430px] flex-col bg-light-surface text-light-on-surface">
      <header className="flex items-center justify-between gap-2 border-b border-light-outline-variant bg-light-surface px-4 py-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Voltar ao Dashboard"
          className="inline-flex h-[48px] w-[48px] items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface"
        >
          <ArrowLeft className="h-[22px] w-[22px]" />
        </button>

        <h1 className="font-headline text-[18px] font-bold text-light-on-surface">
          Modelo IA &amp; Datasets
        </h1>

        <span className="rounded-full bg-light-secondary-container px-2.5 py-1 font-mono text-[11px] font-semibold uppercase text-light-on-secondary-container">
          {modelMeta.backend}
        </span>
      </header>

      <main className="flex flex-col gap-4 px-4 py-4 pb-10">
        {/* Engine ONNX */}
        <section className="flex flex-col gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-light-primary text-light-on-primary">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-headline text-[16px] font-bold text-light-on-surface">
                YOLO ONNX no navegador
              </h2>
              <p className="font-mono text-[12px] font-semibold text-light-on-surface-variant">
                {modelMeta.name}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-3 gap-2 rounded-[12px] bg-light-surface-container-low p-3 text-center text-[12px]">
            <div>
              <dt className="text-light-on-surface-variant">Entrada</dt>
              <dd className="font-mono font-semibold text-light-on-surface">
                {modelMeta.inputSize}×{modelMeta.inputSize}
              </dd>
            </div>
            <div>
              <dt className="text-light-on-surface-variant">Tamanho</dt>
              <dd className="font-mono font-semibold text-light-on-surface">
                {formatMb(modelMeta.sizeBytes)}
              </dd>
            </div>
            <div>
              <dt className="text-light-on-surface-variant">Classes</dt>
              <dd className="truncate font-semibold text-light-secondary">
                {modelMeta.classes.length > 0
                  ? modelMeta.classes.join(', ')
                  : '—'}
              </dd>
            </div>
          </dl>

          {modelMeta.profile === 'custom-3class' ? (
            <div className="flex items-center gap-2 rounded-[12px] bg-light-secondary-container p-3 text-[12px] font-semibold text-light-on-secondary-container">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              Modelo 3 classes ativo offline (Bezerro, Vaca e Boi).
            </div>
          ) : modelMeta.profile === 'unloaded' ? (
            <div className="flex items-start gap-2 rounded-[12px] bg-warning-container p-3 text-[12px] font-semibold text-on-warning-container">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {isLoadingModel
                  ? 'Baixando e inicializando YOLO11n COCO no navegador...'
                  : 'Nenhum modelo carregado no momento.'}
              </span>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-[12px] bg-warning-container p-3 text-[12px] font-semibold text-on-warning-container">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                YOLO11n padrão ativo (detecta vacas/bovinos). Suba seu{' '}
                <code>best.onnx</code> treinado para separar bezerro, vaca e
                boi.
              </span>
            </div>
          )}

          {error ? (
            <p className="rounded-[12px] bg-light-error-container p-3 text-[12px] font-semibold text-light-on-error-container">
              {error}
            </p>
          ) : null}

          <div className="flex flex-col gap-2">
            <label className="inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-light-primary px-4 text-[14px] font-semibold text-light-on-primary hover:bg-light-secondary">
              <Upload className="h-4 w-4" />
              <span>
                {isLoadingModel
                  ? 'Carregando ONNX...'
                  : 'Carregar best.onnx custom'}
              </span>
              <input
                type="file"
                accept=".onnx"
                disabled={isLoadingModel}
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
            </label>

            {isCustomModel ? (
              <button
                type="button"
                onClick={() => void onResetModel()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] border border-light-outline-variant bg-light-surface-container-low px-4 text-[13px] font-semibold text-light-on-surface"
              >
                <Trash2 className="h-4 w-4 text-light-error" />
                <span>Restaurar modelo padrão</span>
              </button>
            ) : null}
          </div>
        </section>

        {/* Datasets públicos */}
        <section className="flex flex-col gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-light-tertiary" />
            <h2 className="font-headline text-[16px] font-bold text-light-on-surface">
              Datasets públicos (Bezerro, Vaca, Boi)
            </h2>
          </div>

          <div className="flex flex-col gap-2">
            {PUBLIC_DATASETS.map((ds) => (
              <a
                key={ds.url}
                href={ds.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-start justify-between gap-2 rounded-[12px] border border-light-outline-variant bg-light-surface-container-low p-3 transition-colors hover:bg-light-surface-container"
              >
                <div className="text-[12px]">
                  <p className="font-semibold text-light-on-surface">
                    {ds.name}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] font-semibold text-light-secondary">
                    {ds.classes}
                  </p>
                  <p className="mt-0.5 text-light-on-surface-variant">
                    {ds.note}
                  </p>
                </div>
                <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-light-tertiary" />
              </a>
            ))}
          </div>
        </section>

        {/* Frames coletados no campo */}
        <section className="flex flex-col gap-3 rounded-[16px] border border-light-outline-variant bg-light-surface-container-lowest p-4">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-[16px] font-bold text-light-on-surface">
              Frames coletados ({datasetSamples.length})
            </h2>
            {datasetSamples.length > 0 ? (
              <button
                type="button"
                onClick={() =>
                  datasetSamples.forEach((s, idx) => downloadSample(s, idx))
                }
                className="inline-flex items-center gap-1 rounded-[10px] bg-light-secondary-container px-2.5 py-1.5 text-[12px] font-semibold text-light-on-secondary-container"
              >
                <Download className="h-3.5 w-3.5" />
                Baixar todos
              </button>
            ) : null}
          </div>

          {datasetSamples.length === 0 ? (
            <p className="text-[13px] text-light-on-surface-variant">
              Abra o menu (⋮) na Câmera e toque em &quot;Salvar frame p/
              Dataset&quot; para coletar imagens reais da sua fazenda.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {datasetSamples.map((sample, idx) => (
                <div
                  key={sample.id}
                  className="overflow-hidden rounded-[12px] border border-light-outline-variant bg-light-surface-container-low"
                >
                  <img
                    src={sample.dataUrl}
                    alt={sample.note}
                    className="aspect-video w-full object-cover"
                  />
                  <div className="flex items-center justify-between p-2 text-[11px]">
                    <span className="truncate font-semibold text-light-on-surface">
                      {sample.note}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="Baixar frame"
                        onClick={() => downloadSample(sample, idx)}
                        className="rounded-md bg-light-surface-container-lowest p-1.5 text-light-on-surface"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Excluir frame"
                        onClick={() => void onDeleteSample(sample.id)}
                        className="rounded-md bg-light-error-container p-1.5 text-light-on-error-container"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
