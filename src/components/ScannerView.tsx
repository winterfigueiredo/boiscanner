import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Camera,
  Check,
  Film,
  Footprints,
  ImagePlus,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Pin,
} from 'lucide-react';
import {
  CATTLE_CATEGORIES,
  CATEGORY_META,
  LotNameSchema,
  MAX_IMAGE_FILE_BYTES,
  MAX_VIDEO_FILE_BYTES,
  createDefaultLineConfig,
  createEmptyIndicators,
  getDirectionDescription,
  sumCounts,
  type CameraMotionMode,
  type CategoryCounts,
  type CattleCategory,
  type CountSession,
  type CountingLineConfig,
  type DatasetSample,
  type FlowIndicators,
  type LineOrientation,
  type MediaSourceType,
  type ModelMetadata,
  type PasturePin,
  type ScannerMode,
  type StabilizationFrameResult,
} from '../types/scanner';
import { LineCrossingTracker } from '../core/lineTracker';
import { MotionStabilizer } from '../core/motionStabilizer';
import type { YoloOnnxEngine } from '../core/onnxEngine';
import { drawGateOverlay, drawPastureOverlay } from '../core/canvasOverlay';
import { useWakeLock } from '../hooks/useWakeLock';

interface ScannerViewProps {
  engine: YoloOnnxEngine;
  modelMeta: ModelMetadata;
  isLoadingModel: boolean;
  modelError: string | null;
  onRetryLoadModel: () => void;
  onSessionSaved: (session: CountSession) => Promise<void>;
  onDatasetCaptured: (sample: DatasetSample) => Promise<void>;
  onOpenModelTab: () => void;
}

const INITIAL_STABILIZATION: StabilizationFrameResult = {
  status: 'GOOD',
  qualityScore: 1,
  reason: 'Aguardando início',
  flowAllowed: true,
  deltaX: 0,
  deltaY: 0,
  inliers: 0,
  consecutiveGoodFrames: 5,
};

function countPins(pins: readonly PasturePin[]): CategoryCounts {
  let bezerro = 0;
  let vaca = 0;
  let boi = 0;
  for (const p of pins) {
    if (p.category === 'bezerro') bezerro++;
    else if (p.category === 'vaca') vaca++;
    else boi++;
  }
  return sumCounts(bezerro, vaca, boi);
}

export function ScannerView({
  engine,
  modelMeta,
  isLoadingModel,
  modelError,
  onRetryLoadModel,
  onSessionSaved,
  onDatasetCaptured,
  onOpenModelTab,
}: ScannerViewProps) {
  const sessionIdRef = useRef<string>(`sess_${Date.now()}`);
  const [mode, setMode] = useState<ScannerMode>('porteira');
  const [source, setSource] = useState<MediaSourceType>('camera');
  const [cameraMotion, setCameraMotion] = useState<CameraMotionMode>('moving');
  const [isRunning, setIsRunning] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [videoLoaded, setVideoLoaded] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [lotName, setLotName] = useState('');
  const [confidence, setConfidence] = useState(0.35);
  const [lineConfig, setLineConfig] = useState<CountingLineConfig>(() =>
    createDefaultLineConfig(sessionIdRef.current)
  );
  const [isDraggingLine, setIsDraggingLine] = useState(false);
  const [indicators, setIndicators] = useState<FlowIndicators>(
    createEmptyIndicators
  );
  const [stabilization, setStabilization] = useState<StabilizationFrameResult>(
    INITIAL_STABILIZATION
  );
  const [fpsText, setFpsText] = useState('--');
  const [toast, setToast] = useState<string | null>(null);

  // Modo A Pasto (snapshot)
  const [pastureImageUrl, setPastureImageUrl] = useState<string | null>(null);
  const [pasturePins, setPasturePins] = useState<PasturePin[]>([]);
  const [activeBrush, setActiveBrush] = useState<CattleCategory>('vaca');
  const [isAnalyzingSnapshot, setIsAnalyzingSnapshot] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoObjectUrlRef = useRef<string | null>(null);
  const trackerRef = useRef<LineCrossingTracker>(new LineCrossingTracker());
  const stabilizerRef = useRef<MotionStabilizer>(new MotionStabilizer());
  const sessionStartRef = useRef<number>(Date.now());
  const isInferringRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);

  // Refs mutáveis para o loop de alta frequência
  const confidenceRef = useRef(confidence);
  confidenceRef.current = confidence;
  const lineConfigRef = useRef(lineConfig);
  lineConfigRef.current = lineConfig;
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const cameraMotionRef = useRef(cameraMotion);
  cameraMotionRef.current = cameraMotion;
  const isDraggingRef = useRef(isDraggingLine);
  isDraggingRef.current = isDraggingLine;

  useWakeLock(isRunning && mode === 'porteira');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2600);
  }, []);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    stopCameraStream();
    setVideoLoaded(false);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Câmera indisponível neste navegador (verifique se está em HTTPS ou localhost). Use Vídeo/Foto ou Demo.'
      );
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.src = '';
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraReady(true);
      return true;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Permissão negada.';
      setCameraError(
        `Não foi possível abrir a câmera traseira (${message}). Você pode usar Vídeo/Foto ou Demo.`
      );
      return false;
    }
  }, [stopCameraStream]);

  useEffect(() => {
    return () => {
      stopCameraStream();
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
      if (videoObjectUrlRef.current) {
        URL.revokeObjectURL(videoObjectUrlRef.current);
      }
    };
  }, [stopCameraStream]);

  // Desenha a linha virtual mesmo pausado para permitir arrastar/configurar ao vivo
  useEffect(() => {
    if (mode !== 'porteira' || isRunning) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(240, Math.round(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    drawGateOverlay(
      ctx,
      w,
      h,
      trackerRef.current.getActiveTracks(),
      lineConfig,
      stabilization,
      isDraggingLine
    );
  }, [mode, isRunning, lineConfig, stabilization, isDraggingLine]);

  // Redesenha overlay do modo A Pasto
  useEffect(() => {
    if (mode !== 'pasto') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(240, Math.round(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    drawPastureOverlay(ctx, w, h, pasturePins);
    const pinCounts = countPins(pasturePins);
    setIndicators((prev) => ({
      ...prev,
      occupancy: pinCounts.total,
      byCategory: pinCounts,
    }));
  }, [mode, pasturePins, pastureImageUrl]);

  // Loop de inferência + estabilização RANSAC + rastreamento (Modo Porteira)
  useEffect(() => {
    if (!isRunning || mode !== 'porteira') {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let lastUiSync = performance.now();
    let frameCounter = 0;

    const tick = () => {
      if (cancelled) return;
      rafIdRef.current = requestAnimationFrame(tick);

      if (isInferringRef.current) return;

      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (!canvas) return;

      const rect = canvas.getBoundingClientRect();
      const w = Math.max(320, Math.round(rect.width));
      const h = Math.max(240, Math.round(rect.height));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      const activeSource = sourceRef.current;
      const mediaEl =
        activeSource === 'demo'
          ? null
          : video && video.readyState >= 2
            ? video
            : null;

      if (activeSource !== 'demo' && !mediaEl) return;

      isInferringRef.current = true;
      void engine
        .detect(mediaEl, confidenceRef.current, 'porteira')
        .then((res) => {
          if (cancelled) return;

          const stab = stabilizerRef.current.analyzeFrame(
            mediaEl,
            res.detections.map((d) => d.bbox),
            cameraMotionRef.current
          );

          const trackRes = trackerRef.current.update(
            res.detections,
            lineConfigRef.current,
            stab
          );

          const ctx = canvas.getContext('2d');
          if (ctx) {
            drawGateOverlay(
              ctx,
              w,
              h,
              trackRes.tracks,
              lineConfigRef.current,
              stab,
              isDraggingRef.current
            );
          }

          frameCounter++;
          const now = performance.now();
          if (trackRes.newEvents.length > 0 || now - lastUiSync >= 350) {
            setIndicators(trackRes.indicators);
            setStabilization(stab);
            if (now - lastUiSync >= 600) {
              const fps = Math.round(
                (frameCounter * 1000) / Math.max(1, now - lastUiSync)
              );
              setFpsText(`${fps} FPS · ${Math.round(res.latencyMs)}ms`);
              frameCounter = 0;
              lastUiSync = now;
            }
          }
        })
        .catch(() => {
          // Protege loop contra frame inválido
        })
        .finally(() => {
          isInferringRef.current = false;
        });
    };

    rafIdRef.current = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [isRunning, mode, engine]);

  const handleSetOrientation = (orientation: LineOrientation) => {
    setLineConfig((prev) => ({
      ...prev,
      orientation,
      updated_at: Date.now(),
    }));
    showToast(
      orientation === 'HORIZONTAL'
        ? 'Linha Horizontal ativada (arraste para cima/baixo).'
        : 'Linha Vertical ativada (arraste para esquerda/direita).'
    );
  };

  const handleInvertFlowLabels = () => {
    setLineConfig((prev) => ({
      ...prev,
      direction_a_label: prev.direction_b_label,
      direction_b_label: prev.direction_a_label,
      updated_at: Date.now(),
    }));
    showToast('Sentidos Entrada ↔ Saída invertidos.');
  };

  const updateLineFromPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;

    setLineConfig((prev) => {
      const rawPos = prev.orientation === 'HORIZONTAL' ? ny : nx;
      const minBound =
        prev.orientation === 'HORIZONTAL'
          ? Math.max(0.14, prev.roi.y1 + 0.05)
          : Math.max(0.14, prev.roi.x1 + 0.05);
      const maxBound =
        prev.orientation === 'HORIZONTAL'
          ? Math.min(0.86, prev.roi.y2 - 0.05)
          : Math.min(0.86, prev.roi.x2 - 0.05);
      const clamped = Math.max(minBound, Math.min(maxBound, rawPos));
      return {
        ...prev,
        position: Number(clamped.toFixed(3)),
        updated_at: Date.now(),
      };
    });
  };

  const handleCanvasPointerDown = (
    event: React.PointerEvent<HTMLCanvasElement>
  ) => {
    if (mode === 'pasto') {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;

      const hitIndex = pasturePins.findIndex(
        (pin) => Math.hypot(pin.x - x, pin.y - y) < 0.05
      );
      if (hitIndex >= 0) {
        setPasturePins((prev) => prev.filter((_, idx) => idx !== hitIndex));
      } else {
        setPasturePins((prev) => [
          ...prev,
          {
            id: `manual_${Date.now()}`,
            x,
            y,
            category: activeBrush,
            source: 'manual',
            score: 1,
          },
        ]);
      }
      return;
    }

    // Modo Porteira: arrastar a linha virtual por toque/mouse
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDraggingLine(true);
    updateLineFromPointer(event.clientX, event.clientY);
  };

  const handleCanvasPointerMove = (
    event: React.PointerEvent<HTMLCanvasElement>
  ) => {
    if (mode !== 'porteira' || !isDraggingLine) return;
    updateLineFromPointer(event.clientX, event.clientY);
  };

  const handleCanvasPointerUp = (
    event: React.PointerEvent<HTMLCanvasElement>
  ) => {
    if (isDraggingLine) {
      setIsDraggingLine(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      showToast(
        `Linha posicionada em ${Math.round(lineConfigRef.current.position * 100)}%.`
      );
    }
  };

  const handleSwitchMode = (nextMode: ScannerMode) => {
    setIsRunning(false);
    setMode(nextMode);
    if (nextMode === 'porteira') {
      setPastureImageUrl(null);
      setPasturePins([]);
      setIndicators(trackerRef.current.getIndicators());
    } else {
      const c = countPins(pasturePins);
      setIndicators({
        ...createEmptyIndicators(),
        occupancy: c.total,
        byCategory: c,
      });
    }
  };

  const handleToggleStart = async () => {
    if (isRunning) {
      setIsRunning(false);
      if (source === 'video' && videoRef.current) {
        videoRef.current.pause();
      }
      return;
    }

    if (source === 'camera' && !cameraReady) {
      const ok = await startCamera();
      if (!ok) return;
    }

    if (source === 'video' && videoRef.current) {
      if (!videoLoaded) {
        showToast('Selecione um vídeo primeiro.');
        return;
      }
      await videoRef.current.play();
    }

    if (indicators.totalCrossings === 0) {
      sessionStartRef.current = Date.now();
    }
    setIsRunning(true);
  };

  const handleReset = () => {
    sessionIdRef.current = `sess_${Date.now()}`;
    trackerRef.current.reset(sessionIdRef.current);
    stabilizerRef.current.reset(sessionIdRef.current);
    engine.resetSimulation();
    setPasturePins([]);
    setPastureImageUrl(null);
    setIndicators(createEmptyIndicators());
    setStabilization(INITIAL_STABILIZATION);
    sessionStartRef.current = Date.now();
    showToast('Contagem zerada.');
  };

  const handleVideoSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (file.size > MAX_VIDEO_FILE_BYTES) {
      showToast('Vídeo acima do limite de 500 MB.');
      return;
    }

    stopCameraStream();
    setCameraError(null);
    setSource('video');
    setMode('porteira');

    if (videoObjectUrlRef.current) {
      URL.revokeObjectURL(videoObjectUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    videoObjectUrlRef.current = url;

    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current.src = url;
      videoRef.current.loop = false;
      videoRef.current.muted = true;
      await videoRef.current.play();
      setVideoLoaded(true);
    }

    sessionIdRef.current = `sess_${Date.now()}`;
    trackerRef.current.reset(sessionIdRef.current);
    stabilizerRef.current.reset(sessionIdRef.current);
    setIndicators(createEmptyIndicators());
    sessionStartRef.current = Date.now();
    setIsRunning(true);
    showToast(`Vídeo carregado: ${file.name}`);
  };

  const runPastureDetectionOnElement = async (
    el: HTMLImageElement | HTMLVideoElement | null
  ) => {
    setIsAnalyzingSnapshot(true);
    try {
      const res = await engine.detect(el, confidence, 'pasto');
      const pins: PasturePin[] = res.detections.map((det, idx) => ({
        id: `ai_${Date.now()}_${idx}`,
        x: (det.bbox.x1 + det.bbox.x2) / 2,
        y: (det.bbox.y1 + det.bbox.y2) / 2,
        category: det.category,
        source: 'ai',
        score: det.score,
        bbox: det.bbox,
      }));
      setPasturePins(pins);
      setFpsText(`${Math.round(res.latencyMs)}ms`);
      sessionStartRef.current = Date.now();
      showToast(`${pins.length} bovino(s) detectado(s). Toque para ajustar.`);
    } finally {
      setIsAnalyzingSnapshot(false);
    }
  };

  const handlePastureSnapshotFromCamera = async () => {
    if (source === 'demo') {
      setPastureImageUrl(null);
      await runPastureDetectionOnElement(null);
      return;
    }

    if (!cameraReady) {
      const ok = await startCamera();
      if (!ok) return;
      await new Promise((r) => setTimeout(r, 350));
    }

    const video = videoRef.current;
    if (!video || video.videoWidth === 0) {
      showToast('Aguarde a câmera abrir para fotografar.');
      return;
    }

    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = video.videoWidth;
    snapCanvas.height = video.videoHeight;
    snapCanvas.getContext('2d')?.drawImage(video, 0, 0);
    setPastureImageUrl(snapCanvas.toDataURL('image/jpeg', 0.85));
    await runPastureDetectionOnElement(video);
  };

  const handlePasturePhotoUpload = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (file.size > MAX_IMAGE_FILE_BYTES) {
      showToast('Imagem acima de 25 MB.');
      return;
    }

    stopCameraStream();
    setSource('image');
    setMode('pasto');

    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : null;
      if (!url) return;
      setPastureImageUrl(url);
      const img = new Image();
      img.onload = () => {
        void runPastureDetectionOnElement(img);
      };
      img.src = url;
    };
    reader.readAsDataURL(file);
  };

  const handleManualDelta = (cat: CattleCategory, delta: 1 | -1) => {
    if (mode !== 'pasto') return;
    if (delta === 1) {
      setPasturePins((prev) => [
        ...prev,
        {
          id: `btn_${Date.now()}`,
          x: 0.15 + Math.random() * 0.7,
          y: 0.25 + Math.random() * 0.5,
          category: cat,
          source: 'manual',
          score: 1,
        },
      ]);
    } else {
      setPasturePins((prev) => {
        const revIdx = [...prev].reverse().findIndex((p) => p.category === cat);
        if (revIdx < 0) return prev;
        const targetIdx = prev.length - 1 - revIdx;
        return prev.filter((_, i) => i !== targetIdx);
      });
    }
  };

  const handleCaptureDatasetFrame = async () => {
    const video = videoRef.current;
    const img = imageRef.current;
    const captureCanvas = document.createElement('canvas');
    let w = 0;
    let h = 0;

    if (mode === 'pasto' && pastureImageUrl && img && img.naturalWidth > 0) {
      w = Math.min(1280, img.naturalWidth);
      h = Math.round((img.naturalHeight / img.naturalWidth) * w);
      captureCanvas.width = w;
      captureCanvas.height = h;
      captureCanvas.getContext('2d')?.drawImage(img, 0, 0, w, h);
    } else if (video && video.videoWidth > 0) {
      w = Math.min(1280, video.videoWidth);
      h = Math.round((video.videoHeight / video.videoWidth) * w);
      captureCanvas.width = w;
      captureCanvas.height = h;
      captureCanvas.getContext('2d')?.drawImage(video, 0, 0, w, h);
    } else {
      showToast('Abra a câmera ou um vídeo/foto para capturar frame.');
      return;
    }

    const sample: DatasetSample = {
      id: `ds_${Date.now()}`,
      capturedAt: Date.now(),
      mode,
      note: lotName.trim() || (mode === 'porteira' ? 'Porteira' : 'Pasto'),
      dataUrl: captureCanvas.toDataURL('image/jpeg', 0.85),
      width: w,
      height: h,
    };

    await onDatasetCaptured(sample);
    showToast('Frame salvo no Dataset para treino YOLO!');
  };

  const handleSaveSession = async () => {
    const parsedLot = LotNameSchema.safeParse(lotName);
    if (!parsedLot.success) {
      showToast(parsedLot.error.issues[0]?.message ?? 'Nome inválido.');
      return;
    }

    const totalRelevant =
      mode === 'porteira'
        ? Math.max(indicators.totalCrossings, indicators.occupancy)
        : indicators.byCategory.total;

    if (totalRelevant === 0) {
      showToast('Nenhuma contagem registrada ainda.');
      return;
    }

    setIsRunning(false);
    const session: CountSession = {
      id: sessionIdRef.current,
      mode,
      source,
      lotName:
        parsedLot.data ||
        `Lote ${new Date().toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
        })}`,
      startedAt: sessionStartRef.current,
      endedAt: Date.now(),
      counts: { ...indicators.byCategory },
      indicators: {
        ...indicators,
        byCategory: { ...indicators.byCategory },
      },
      countingLineConfig: mode === 'porteira' ? { ...lineConfig } : undefined,
      events: mode === 'porteira' ? trackerRef.current.getEvents() : [],
      stabilizationHistory:
        mode === 'porteira' ? stabilizerRef.current.getHistory() : [],
      modelName: modelMeta.name,
      snapshotDataUrl: pastureImageUrl ?? undefined,
    };

    await onSessionSaved(session);
    showToast('Sessão salva com auditoria nos Relatórios!');
  };

  const showEmptyOverlay =
    !cameraError &&
    source !== 'demo' &&
    !(mode === 'pasto' && pastureImageUrl) &&
    !cameraReady &&
    !videoLoaded;

  const entryDirectionText = getDirectionDescription(
    lineConfig.orientation,
    lineConfig.direction_a_label === 'ENTRY' ? 'A_TO_B' : 'B_TO_A'
  );

  return (
    <div className="flex flex-col gap-2.5 pb-4">
      {/* Status do Modelo IA (nunca silencioso!) */}
      {isLoadingModel ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          <span className="h-2.5 w-2.5 animate-ping rounded-full bg-emerald-400" />
          Carregando modelo YOLO11n ONNX no navegador...
        </div>
      ) : modelError ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200">
          <span>Erro no modelo IA: {modelError}</span>
          <button
            type="button"
            onClick={onRetryLoadModel}
            className="shrink-0 rounded-lg bg-red-500/30 px-2.5 py-1 font-bold text-red-100"
          >
            Tentar
          </button>
        </div>
      ) : modelMeta.profile === 'coco-cow' ? (
        <button
          type="button"
          onClick={onOpenModelTab}
          className="flex items-center justify-between gap-2 rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-left text-xs text-sky-200"
        >
          <span>
            <strong>YOLO11n real ativo</strong> (detecta bovinos). Para separar
            Bezerro/Vaca/Boi, suba o modelo treinado.
          </span>
          <span className="shrink-0 rounded-lg bg-sky-500/20 px-2 py-1 font-bold text-sky-300">
            Dataset
          </span>
        </button>
      ) : null}

      {/* Modo: Porteira (Linha Virtual) vs A Pasto (Snapshot) */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-zinc-900 p-1 ring-1 ring-zinc-800">
        <button
          type="button"
          onClick={() => handleSwitchMode('porteira')}
          className={`min-h-[42px] rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
            mode === 'porteira'
              ? 'bg-emerald-500 text-zinc-950 shadow'
              : 'text-zinc-300'
          }`}
        >
          Linha Virtual (Fluxo)
        </button>
        <button
          type="button"
          onClick={() => handleSwitchMode('pasto')}
          className={`min-h-[42px] rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
            mode === 'pasto'
              ? 'bg-emerald-500 text-zinc-950 shadow'
              : 'text-zinc-300'
          }`}
        >
          A Pasto (Foto)
        </button>
      </div>

      {/* Controles diretos da Linha Virtual (item 2, 3 e 8 da spec) */}
      {mode === 'porteira' ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/90 p-2">
          <div className="grid flex-1 grid-cols-2 gap-1 rounded-lg bg-zinc-950 p-0.5">
            <button
              type="button"
              onClick={() => handleSetOrientation('HORIZONTAL')}
              className={`min-h-[36px] rounded-md px-2 text-xs font-bold transition ${
                lineConfig.orientation === 'HORIZONTAL'
                  ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/50'
                  : 'text-zinc-400'
              }`}
            >
              Horizontal
            </button>
            <button
              type="button"
              onClick={() => handleSetOrientation('VERTICAL')}
              className={`min-h-[36px] rounded-md px-2 text-xs font-bold transition ${
                lineConfig.orientation === 'VERTICAL'
                  ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/50'
                  : 'text-zinc-400'
              }`}
            >
              Vertical
            </button>
          </div>

          <button
            type="button"
            onClick={handleInvertFlowLabels}
            className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-xs font-bold text-zinc-200 active:scale-95"
            title="Inverter qual sentido é Entrada e qual é Saída"
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-emerald-400" />
            <span>Entrada: {entryDirectionText}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setCameraMotion((m) => (m === 'moving' ? 'fixed' : 'moving'))
            }
            className={`flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold ${
              cameraMotion === 'moving'
                ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                : 'border-zinc-700 bg-zinc-950 text-zinc-300'
            }`}
            title="Alternar estabilização para câmera caminhando vs câmera fixa"
          >
            {cameraMotion === 'moving' ? (
              <>
                <Footprints className="h-3.5 w-3.5" />
                Móvel
              </>
            ) : (
              <>
                <Pin className="h-3.5 w-3.5" />
                Fixa
              </>
            )}
          </button>
        </div>
      ) : null}

      {/* Aviso obrigatório da Spec 5.1 quando estabilização falha */}
      {mode === 'porteira' && isRunning && !stabilization.flowAllowed ? (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/60 bg-red-500/20 px-3 py-2 text-xs font-bold text-red-100">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
          <div>
            <p>Fluxo indisponível — estabilização insuficiente</p>
            <p className="font-normal text-red-200/90">
              {stabilization.reason}. Ocupação continua ativa.
            </p>
          </div>
        </div>
      ) : null}

      {/* HUD Independente (Spec item 6: Ocupação, Entradas, Saídas, Únicos) */}
      {mode === 'porteira' ? (
        <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-zinc-800 bg-zinc-900/90 p-2">
          <div className="flex flex-col items-center rounded-xl bg-zinc-950/90 py-1.5 ring-1 ring-zinc-800">
            <span className="text-[10px] font-semibold uppercase text-zinc-400">
              Ocupação
            </span>
            <span className="text-xl font-black tabular-nums text-sky-300">
              {indicators.occupancy}
            </span>
          </div>
          <div className="flex flex-col items-center rounded-xl bg-emerald-500/15 py-1.5 ring-1 ring-emerald-500/40">
            <span className="text-[10px] font-semibold uppercase text-emerald-300">
              Entradas
            </span>
            <span className="text-xl font-black tabular-nums text-emerald-400">
              {indicators.entries}
            </span>
          </div>
          <div className="flex flex-col items-center rounded-xl bg-orange-500/15 py-1.5 ring-1 ring-orange-500/35">
            <span className="text-[10px] font-semibold uppercase text-orange-300">
              Saídas
            </span>
            <span className="text-xl font-black tabular-nums text-orange-400">
              {indicators.exits}
            </span>
          </div>
          <div className="flex flex-col items-center rounded-xl bg-zinc-950/90 py-1.5 ring-1 ring-zinc-800">
            <span className="text-[10px] font-semibold uppercase text-zinc-400">
              Únicos
            </span>
            <span className="text-xl font-black tabular-nums text-zinc-100">
              {indicators.uniqueConfirmed}
            </span>
            {indicators.uncertainCount > 0 ? (
              <span className="text-[9px] text-amber-300">
                +{indicators.uncertainCount} inc.
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Barra de Categorias (Bezerro / Vaca / Boi) */}
      <div className="grid grid-cols-3 gap-1.5">
        {CATTLE_CATEGORIES.map((cat) => {
          const meta = CATEGORY_META[cat];
          return (
            <div
              key={cat}
              className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-1.5"
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
                <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
                {meta.label}
              </span>
              <span className="text-base font-extrabold tabular-nums text-zinc-100">
                {indicators.byCategory[cat]}
              </span>
            </div>
          );
        })}
      </div>

      {/* Viewport interativo com linha virtual arrastável */}
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 sm:aspect-video">
        {mode === 'pasto' && pastureImageUrl ? (
          <img
            ref={imageRef}
            src={pastureImageUrl}
            alt="Foto do pasto para contagem"
            className="h-full w-full object-contain"
          />
        ) : (
          <video
            ref={videoRef}
            playsInline
            muted
            className={`h-full w-full object-cover ${
              source === 'demo' ? 'opacity-20' : 'opacity-100'
            }`}
          />
        )}

        {source === 'demo' && !pastureImageUrl ? (
          <div className="pointer-events-none absolute inset-0 flex items-end justify-center bg-[radial-gradient(circle_at_center,_rgba(34,197,94,0.12),_rgba(9,13,12,0.96))] pb-3">
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[10px] font-semibold text-emerald-300">
              DEMO INTERATIVA — ARRASTE A LINHA VERDE COM O DEDO OU MOUSE
            </span>
          </div>
        ) : null}

        <canvas
          ref={canvasRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          className={`absolute inset-0 h-full w-full touch-none ${
            mode === 'pasto'
              ? 'cursor-crosshair'
              : lineConfig.orientation === 'HORIZONTAL'
                ? 'cursor-ns-resize'
                : 'cursor-ew-resize'
          }`}
        />

        {/* Telemetria + Qualidade de Estabilização */}
        <div className="pointer-events-none absolute left-2 top-2 right-2 flex items-center justify-between gap-1">
          <span className="rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-bold text-zinc-200 backdrop-blur">
            {modelMeta.backend.toUpperCase()} · {fpsText}
          </span>

          {mode === 'porteira' ? (
            <span
              className={`flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold backdrop-blur ${
                stabilization.flowAllowed
                  ? 'bg-emerald-950/85 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'bg-red-950/90 text-red-200 ring-1 ring-red-500/60'
              }`}
            >
              <ShieldCheck className="h-3 w-3" />
              {stabilization.flowAllowed
                ? `Fluxo Ativo (${Math.round(stabilization.qualityScore * 100)}%)`
                : `Fluxo Suspenso (${stabilization.status})`}
            </span>
          ) : null}
        </div>

        {/* Tela inicial amigável no viewport (nunca fica preto sem explicação!) */}
        {showEmptyOverlay ? (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-zinc-950/80 p-4 text-center backdrop-blur-[2px]">
            <p className="text-xs font-semibold text-zinc-300">
              Escolha a entrada de imagem (1 toque):
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  setSource('camera');
                  const ok = await startCamera();
                  if (ok && mode === 'porteira') setIsRunning(true);
                }}
                className="flex min-h-[46px] items-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-bold text-zinc-950 shadow-lg"
              >
                <Camera className="h-4 w-4" />
                Abrir Câmera
              </button>

              <label className="flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl bg-zinc-800 px-4 text-sm font-bold text-zinc-100 ring-1 ring-zinc-700">
                {mode === 'porteira' ? (
                  <>
                    <Film className="h-4 w-4 text-sky-400" />
                    Abrir Vídeo
                    <input
                      type="file"
                      accept="video/*"
                      onChange={handleVideoSelected}
                      className="hidden"
                    />
                  </>
                ) : (
                  <>
                    <ImagePlus className="h-4 w-4 text-sky-400" />
                    Abrir Foto
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePasturePhotoUpload}
                      className="hidden"
                    />
                  </>
                )}
              </label>

              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setSource('demo');
                  engine.resetSimulation();
                  if (mode === 'porteira') {
                    setIsRunning(true);
                  } else {
                    void handlePastureSnapshotFromCamera();
                  }
                }}
                className="flex min-h-[46px] items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 text-sm font-bold text-emerald-300"
              >
                <Sparkles className="h-4 w-4" />
                Testar Demo
              </button>
            </div>
          </div>
        ) : null}

        {cameraError ? (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-zinc-950/92 p-5 text-center">
            <p className="mb-3 text-xs text-zinc-200">{cameraError}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <label className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-zinc-800 px-4 text-xs font-bold text-zinc-100">
                <Film className="h-4 w-4" />
                Usar Vídeo/Foto
                <input
                  type="file"
                  accept={mode === 'porteira' ? 'video/*' : 'image/*'}
                  onChange={
                    mode === 'porteira'
                      ? handleVideoSelected
                      : handlePasturePhotoUpload
                  }
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setCameraError(null);
                  setSource('demo');
                  if (mode === 'porteira') setIsRunning(true);
                }}
                className="min-h-[44px] rounded-xl bg-emerald-500 px-4 text-xs font-bold text-zinc-950"
              >
                Testar Demo
              </button>
            </div>
          </div>
        ) : null}

        {toast ? (
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full bg-zinc-900/95 px-3.5 py-1.5 text-xs font-semibold text-emerald-300 shadow-lg ring-1 ring-emerald-500/40">
            {toast}
          </div>
        ) : null}
      </div>

      {/* Troca rápida de fonte */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={() => {
            setSource('camera');
            setPastureImageUrl(null);
            void startCamera();
          }}
          className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold ${
            source === 'camera'
              ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
              : 'border-zinc-800 bg-zinc-900 text-zinc-300'
          }`}
        >
          <Camera className="h-4 w-4" />
          Câmera
        </button>

        <label
          className={`flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold ${
            source === 'video' || source === 'image'
              ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
              : 'border-zinc-800 bg-zinc-900 text-zinc-300'
          }`}
        >
          {mode === 'porteira' ? (
            <>
              <Film className="h-4 w-4" />
              Vídeo
              <input
                type="file"
                accept="video/*"
                onChange={handleVideoSelected}
                className="hidden"
              />
            </>
          ) : (
            <>
              <ImagePlus className="h-4 w-4" />
              Foto
              <input
                type="file"
                accept="image/*"
                onChange={handlePasturePhotoUpload}
                className="hidden"
              />
            </>
          )}
        </label>

        <button
          type="button"
          onClick={() => {
            stopCameraStream();
            setCameraError(null);
            setSource('demo');
            engine.resetSimulation();
            if (mode === 'porteira') {
              setIsRunning(true);
            } else {
              void handlePastureSnapshotFromCamera();
            }
          }}
          className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold ${
            source === 'demo'
              ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
              : 'border-zinc-800 bg-zinc-900 text-zinc-300'
          }`}
        >
          <Sparkles className="h-4 w-4" />
          Demo
        </button>
      </div>

      {/* Ações primárias (Thumb Zone) */}
      {mode === 'porteira' ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handleToggleStart()}
            className={`flex min-h-[52px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition ${
              isRunning
                ? 'bg-amber-400 text-zinc-950'
                : 'bg-emerald-500 text-zinc-950'
            }`}
          >
            {isRunning ? (
              <>
                <Pause className="h-5 w-5" />
                Pausar
              </>
            ) : (
              <>
                <Play className="h-5 w-5" />
                Iniciar Contagem
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleSaveSession()}
            className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-zinc-800 px-4 text-sm font-bold text-zinc-100 ring-1 ring-zinc-700"
          >
            <Save className="h-5 w-5 text-emerald-400" />
            Salvar Sessão
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isAnalyzingSnapshot}
              onClick={() => void handlePastureSnapshotFromCamera()}
              className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-bold text-zinc-950 disabled:opacity-60"
            >
              <Camera className="h-5 w-5" />
              {isAnalyzingSnapshot ? 'Contando...' : 'Fotografar e Contar'}
            </button>

            <button
              type="button"
              onClick={() => void handleSaveSession()}
              className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-zinc-800 px-4 text-sm font-bold text-zinc-100 ring-1 ring-zinc-700"
            >
              <Check className="h-5 w-5 text-emerald-400" />
              Salvar Lote
            </button>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-2.5">
            <p className="mb-2 text-[11px] text-zinc-400">
              Toque na foto para marcar/remover ou ajuste por categoria:
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {CATTLE_CATEGORIES.map((cat) => {
                const meta = CATEGORY_META[cat];
                const selected = activeBrush === cat;
                return (
                  <div
                    key={cat}
                    className={`flex flex-col items-center gap-1 rounded-xl border p-1.5 ${
                      selected
                        ? 'border-emerald-500/60 bg-emerald-500/10'
                        : 'border-zinc-800 bg-zinc-950/70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveBrush(cat)}
                      className="flex items-center gap-1 text-xs font-semibold text-zinc-100"
                    >
                      <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
                      {meta.label}
                    </button>
                    <div className="flex w-full items-center justify-between gap-1">
                      <button
                        type="button"
                        aria-label={`Remover ${meta.label}`}
                        onClick={() => handleManualDelta(cat, -1)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="text-sm font-bold tabular-nums">
                        {indicators.byCategory[cat]}
                      </span>
                      <button
                        type="button"
                        aria-label={`Adicionar ${meta.label}`}
                        onClick={() => handleManualDelta(cat, 1)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Barra secundária */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={handleReset}
          className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 text-xs font-semibold text-zinc-300"
        >
          <RotateCcw className="h-4 w-4" />
          Zerar
        </button>

        <button
          type="button"
          onClick={() => void handleCaptureDatasetFrame()}
          className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 text-xs font-semibold text-zinc-300"
        >
          <ImagePlus className="h-4 w-4 text-sky-400" />
          +Dataset
        </button>

        <button
          type="button"
          onClick={() => setShowSettings((v) => !v)}
          className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold ${
            showSettings
              ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
              : 'border-zinc-800 bg-zinc-900 text-zinc-300'
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" />
          Ajustes
        </button>
      </div>

      {/* Gaveta de Ajustes finos */}
      {showSettings ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/95 p-3.5 text-xs">
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-zinc-300">
              Nome do Lote / Piquete
            </span>
            <input
              type="text"
              maxLength={60}
              value={lotName}
              onChange={(e) => setLotName(e.target.value)}
              placeholder="Ex: Corredor Retiro Sul"
              className="min-h-[42px] rounded-xl border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100 outline-none focus:border-emerald-500"
            />
          </label>

          <label className="flex flex-col gap-1">
            <div className="flex justify-between">
              <span className="font-semibold text-zinc-300">
                Confiança mínima da IA
              </span>
              <span className="font-bold text-emerald-400">
                {Math.round(confidence * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={0.85}
              step={0.05}
              value={confidence}
              onChange={(e) => setConfidence(Number(e.target.value))}
              className="w-full"
            />
          </label>

          {mode === 'porteira' ? (
            <label className="flex flex-col gap-1">
              <div className="flex justify-between">
                <span className="font-semibold text-zinc-300">
                  Posição fina da linha (ou arraste na tela)
                </span>
                <span className="font-bold text-emerald-400">
                  {Math.round(lineConfig.position * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.16}
                max={0.84}
                step={0.01}
                value={lineConfig.position}
                onChange={(e) =>
                  setLineConfig((prev) => ({
                    ...prev,
                    position: Number(e.target.value),
                    updated_at: Date.now(),
                  }))
                }
                className="w-full"
              />
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
