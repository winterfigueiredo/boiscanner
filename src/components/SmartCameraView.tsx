import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Camera,
  Film,
  ImagePlus,
  Loader2,
  Minus,
  MoreVertical,
  PauseCircle,
  Plus,
  SeparatorVertical,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  VideoOff,
} from 'lucide-react';
import {
  CATTLE_CATEGORIES,
  CATEGORY_META,
  MAX_IMAGE_FILE_BYTES,
  MAX_VIDEO_FILE_BYTES,
  createEmptyIndicators,
  sumCounts,
  type CameraMotionMode,
  type CategoryCounts,
  type CattleCategory,
  type CountSession,
  type CountingLineConfig,
  type DatasetSample,
  type FlowIndicators,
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

interface SmartCameraViewProps {
  initialMode: ScannerMode;
  lotName: string;
  lineConfig: CountingLineConfig;
  onChangeLineConfig: (next: CountingLineConfig) => void;
  engine: YoloOnnxEngine;
  modelMeta: ModelMetadata;
  isLoadingModel: boolean;
  onBackToDashboard: () => void;
  onOpenLineConfig: () => void;
  onFinishSession: (session: CountSession) => Promise<void>;
  onDatasetCaptured: (sample: DatasetSample) => Promise<void>;
}

const INITIAL_STABILIZATION: StabilizationFrameResult = {
  status: 'GOOD',
  qualityScore: 0.96,
  reason: 'Estabilização confiável',
  flowAllowed: true,
  deltaX: 0,
  deltaY: 0,
  inliers: 16,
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

export function SmartCameraView({
  initialMode,
  lotName,
  lineConfig,
  onChangeLineConfig,
  engine,
  modelMeta,
  isLoadingModel,
  onBackToDashboard,
  onOpenLineConfig,
  onFinishSession,
  onDatasetCaptured,
}: SmartCameraViewProps) {
  const sessionIdRef = useRef<string>(`sess_${Date.now()}`);
  const [mode, setMode] = useState<ScannerMode>(initialMode);
  const [source, setSource] = useState<MediaSourceType>('camera');
  const [cameraMotion, setCameraMotion] = useState<CameraMotionMode>('moving');
  const [isRunning, setIsRunning] = useState(false);
  const [isInitializingCamera, setIsInitializingCamera] = useState(true);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [isDraggingLine, setIsDraggingLine] = useState(false);
  const [indicators, setIndicators] = useState<FlowIndicators>(
    createEmptyIndicators
  );
  const [stabilization, setStabilization] = useState<StabilizationFrameResult>(
    INITIAL_STABILIZATION
  );
  const [avgConfidence, setAvgConfidence] = useState(96);
  const [toast, setToast] = useState<string | null>(null);

  // Modo A Pasto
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
    }, 2400);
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
    setIsInitializingCamera(true);
    setCameraError(null);
    stopCameraStream();

    if (!navigator.mediaDevices?.getUserMedia) {
      setIsInitializingCamera(false);
      setCameraError(
        'Verifique a permissão da câmera ou acesse por HTTPS para retomar a visão computacional.'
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
      setIsInitializingCamera(false);
      return true;
    } catch {
      setIsInitializingCamera(false);
      setCameraError(
        'Permissão negada ou câmera em uso por outro aplicativo.'
      );
      return false;
    }
  }, [stopCameraStream]);

  // Inicia câmera automaticamente ao entrar na tela
  useEffect(() => {
    let mounted = true;
    void startCamera().then((ok) => {
      if (mounted && ok && initialMode === 'porteira') {
        sessionStartRef.current = Date.now();
        setIsRunning(true);
      }
    });
    return () => {
      mounted = false;
      stopCameraStream();
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
      if (videoObjectUrlRef.current) {
        URL.revokeObjectURL(videoObjectUrlRef.current);
      }
    };
  }, [startCamera, stopCameraStream, initialMode]);

  // Desenha overlay quando pausado (ex: câmera abrindo ou ajuste da linha)
  useEffect(() => {
    if (mode !== 'porteira' || isRunning) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(480, Math.round(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    if (cameraError) {
      ctx.clearRect(0, 0, w, h);
      return;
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
  }, [mode, isRunning, lineConfig, stabilization, isDraggingLine, cameraError]);

  // Overlay modo A Pasto
  useEffect(() => {
    if (mode !== 'pasto') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(480, Math.round(rect.height));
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

  // Loop em tempo real: YOLO11n ONNX + RANSAC + LineCrossingTracker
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

    const tick = () => {
      if (cancelled) return;
      rafIdRef.current = requestAnimationFrame(tick);
      if (isInferringRef.current) return;

      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (!canvas) return;

      const rect = canvas.getBoundingClientRect();
      const w = Math.max(320, Math.round(rect.width));
      const h = Math.max(480, Math.round(rect.height));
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
        .detect(mediaEl, 0.35, 'porteira')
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

          const now = performance.now();
          if (trackRes.newEvents.length > 0 || now - lastUiSync >= 320) {
            setIndicators(trackRes.indicators);
            setStabilization(stab);
            if (res.detections.length > 0) {
              const meanScore =
                res.detections.reduce((a, d) => a + d.score, 0) /
                res.detections.length;
              setAvgConfidence(Math.round(meanScore * 100));
            }
            lastUiSync = now;
          }
        })
        .catch(() => {
          // Proteção contra frame inválido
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

  const updateLineFromPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    const raw = lineConfigRef.current.orientation === 'HORIZONTAL' ? ny : nx;
    const clamped = Math.max(0.18, Math.min(0.76, raw));
    onChangeLineConfig({
      ...lineConfigRef.current,
      position: Number(clamped.toFixed(3)),
      updated_at: Date.now(),
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    setShowToolsMenu(false);
    if (mode === 'pasto') {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;
      const hitIdx = pasturePins.findIndex(
        (p) => Math.hypot(p.x - x, p.y - y) < 0.05
      );
      if (hitIdx >= 0) {
        setPasturePins((prev) => prev.filter((_, idx) => idx !== hitIdx));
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

    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingLine(true);
    updateLineFromPointer(e.clientX, e.clientY);
  };

  const handleToggleOrientation = () => {
    const nextOrientation =
      lineConfig.orientation === 'HORIZONTAL' ? 'VERTICAL' : 'HORIZONTAL';
    onChangeLineConfig({
      ...lineConfig,
      orientation: nextOrientation,
      updated_at: Date.now(),
    });
    showToast(
      nextOrientation === 'HORIZONTAL' ? 'Linha Horizontal' : 'Linha Vertical'
    );
  };

  const handleVideoSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    setShowToolsMenu(false);
    if (!file || file.size > MAX_VIDEO_FILE_BYTES) return;

    stopCameraStream();
    setCameraError(null);
    setIsInitializingCamera(false);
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
      videoRef.current.muted = true;
      await videoRef.current.play();
    }

    sessionIdRef.current = `sess_${Date.now()}`;
    trackerRef.current.reset(sessionIdRef.current);
    stabilizerRef.current.reset(sessionIdRef.current);
    setIndicators(createEmptyIndicators());
    sessionStartRef.current = Date.now();
    setIsRunning(true);
    showToast(`Vídeo carregado`);
  };

  const runPastureDetection = async (
    el: HTMLImageElement | HTMLVideoElement | null
  ) => {
    setIsAnalyzingSnapshot(true);
    try {
      const res = await engine.detect(el, 0.35, 'pasto');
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
      sessionStartRef.current = Date.now();
      showToast(`${pins.length} bovino(s) detectado(s).`);
    } finally {
      setIsAnalyzingSnapshot(false);
    }
  };

  const handlePasturePhotoUpload = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    setShowToolsMenu(false);
    if (!file || file.size > MAX_IMAGE_FILE_BYTES) return;

    stopCameraStream();
    setCameraError(null);
    setIsInitializingCamera(false);
    setSource('image');
    setMode('pasto');

    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : null;
      if (!url) return;
      setPastureImageUrl(url);
      const img = new Image();
      img.onload = () => {
        void runPastureDetection(img);
      };
      img.src = url;
    };
    reader.readAsDataURL(file);
  };

  const handlePastureSnapshot = async () => {
    if (source === 'demo') {
      setPastureImageUrl(null);
      await runPastureDetection(null);
      return;
    }
    if (!cameraReady) {
      const ok = await startCamera();
      if (!ok) return;
      await new Promise((r) => setTimeout(r, 300));
    }
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;

    const snap = document.createElement('canvas');
    snap.width = video.videoWidth;
    snap.height = video.videoHeight;
    snap.getContext('2d')?.drawImage(video, 0, 0);
    setPastureImageUrl(snap.toDataURL('image/jpeg', 0.85));
    await runPastureDetection(video);
  };

  const handleCaptureDataset = async () => {
    setShowToolsMenu(false);
    const video = videoRef.current;
    const img = imageRef.current;
    const c = document.createElement('canvas');
    let w = 0;
    let h = 0;
    if (mode === 'pasto' && pastureImageUrl && img && img.naturalWidth > 0) {
      w = Math.min(1280, img.naturalWidth);
      h = Math.round((img.naturalHeight / img.naturalWidth) * w);
      c.width = w;
      c.height = h;
      c.getContext('2d')?.drawImage(img, 0, 0, w, h);
    } else if (video && video.videoWidth > 0) {
      w = Math.min(1280, video.videoWidth);
      h = Math.round((video.videoHeight / video.videoWidth) * w);
      c.width = w;
      c.height = h;
      c.getContext('2d')?.drawImage(video, 0, 0, w, h);
    } else {
      showToast('Abra câmera, vídeo ou foto para capturar.');
      return;
    }

    await onDatasetCaptured({
      id: `ds_${Date.now()}`,
      capturedAt: Date.now(),
      mode,
      note: lotName.trim() || 'Campo',
      dataUrl: c.toDataURL('image/jpeg', 0.85),
      width: w,
      height: h,
    });
    showToast('Frame salvo no Dataset!');
  };

  const handleStartDemo = () => {
    setShowToolsMenu(false);
    stopCameraStream();
    setCameraError(null);
    setIsInitializingCamera(false);
    setSource('demo');
    engine.resetSimulation();
    if (mode === 'porteira') {
      setIsRunning(true);
    } else {
      void handlePastureSnapshot();
    }
  };

  const handleEncerrar = async () => {
    setIsRunning(false);
    stopCameraStream();

    const session: CountSession = {
      id: sessionIdRef.current,
      mode,
      source,
      lotName:
        lotName.trim() ||
        `Sessão ${new Date().toLocaleTimeString('pt-BR', {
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

    await onFinishSession(session);
  };

  return (
    <div className="relative mx-auto flex min-h-[100dvh] max-w-[430px] flex-col justify-between overflow-hidden bg-dark-background text-dark-on-surface">
      {/* 1. Live Camera Feed Background (100% tela cheia como no Stitch) */}
      <div className="absolute inset-0 z-0">
        {mode === 'pasto' && pastureImageUrl ? (
          <img
            ref={imageRef}
            src={pastureImageUrl}
            alt="Foto do pasto"
            className="h-full w-full bg-dark-background object-contain"
          />
        ) : (
          <video
            ref={videoRef}
            playsInline
            muted
            className={`h-full w-full object-cover ${
              source === 'demo' ? 'opacity-15' : 'opacity-100'
            }`}
          />
        )}

        {source === 'demo' && !pastureImageUrl ? (
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_rgba(32,201,151,0.14),_#0E1412_75%)]" />
        ) : null}

        {/* Subtle Edge Scrims exatos do Stitch */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-dark-background/85 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-dark-background/95 via-dark-background/70 to-transparent" />
      </div>

      {/* 2. AI Bounding Boxes & Virtual Line Overlay */}
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={(e) => {
          if (mode === 'porteira' && isDraggingLine) {
            updateLineFromPointer(e.clientX, e.clientY);
          }
        }}
        onPointerUp={(e) => {
          if (isDraggingLine) {
            setIsDraggingLine(false);
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }
        }}
        onPointerCancel={() => setIsDraggingLine(false)}
        className={`absolute inset-0 z-10 h-full w-full touch-none ${
          mode === 'pasto'
            ? 'cursor-crosshair'
            : lineConfig.orientation === 'HORIZONTAL'
              ? 'cursor-ns-resize'
              : 'cursor-ew-resize'
        }`}
      />

      {/* 3. Top Compact Telemetry HUD — EXATAMENTE 1 linha limpa igual ao Stitch */}
      <header className="relative z-20 flex flex-col gap-2 px-4 pt-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              stopCameraStream();
              onBackToDashboard();
            }}
            aria-label="Voltar ao Dashboard"
            className="inline-flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-full border border-dark-outline-variant bg-dark-surface/90 text-dark-on-surface"
          >
            <ArrowLeft className="h-[22px] w-[22px]" />
          </button>

          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-dark-outline-variant bg-dark-surface/90 px-3 py-1.5 font-mono text-[12px] font-semibold tabular-nums text-dark-on-surface">
              <span className="h-2 w-2 rounded-full bg-tech-green" />
              <span>
                {isLoadingModel ? 'Carregando IA' : `Detecção ${avgConfidence}%`}
              </span>
            </span>

            <button
              type="button"
              onClick={() => {
                setCameraMotion((m) => (m === 'moving' ? 'fixed' : 'moving'));
                showToast(
                  cameraMotion === 'moving'
                    ? 'Câmera Fixa (suporte)'
                    : 'Câmera Móvel (RANSAC ativo)'
                );
              }}
              className={`inline-flex min-h-[32px] items-center gap-1 rounded-full border px-3 py-1 text-[12px] font-semibold ${
                stabilization.flowAllowed
                  ? 'border-tech-green bg-dark-primary-container text-dark-on-primary-container'
                  : 'border-warning bg-warning-container text-on-warning-container'
              }`}
            >
              {stabilization.flowAllowed ? (
                <ShieldCheck className="h-[15px] w-[15px]" />
              ) : (
                <Activity className="h-[15px] w-[15px]" />
              )}
              <span>
                {!stabilization.flowAllowed
                  ? 'Instável'
                  : cameraMotion === 'fixed'
                    ? 'Fixa'
                    : 'Estabilizada'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowToolsMenu((v) => !v)}
              aria-label="Mais opções de captura"
              className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full border border-dark-outline-variant bg-dark-surface/90 text-dark-on-surface"
            >
              <MoreVertical className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Menu recolhível discreto (Vídeo, Foto, Demo, +Dataset) — zero poluição visual! */}
        {showToolsMenu ? (
          <div className="ml-auto flex w-52 flex-col gap-1 rounded-[14px] border border-dark-outline-variant bg-dark-surface/95 p-1.5 shadow-xl">
            <label className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[10px] px-3 text-[13px] font-semibold text-dark-on-surface hover:bg-dark-surface-container">
              <Film className="h-4 w-4 text-dark-tertiary" />
              <span>Abrir vídeo local</span>
              <input
                type="file"
                accept="video/*"
                onChange={handleVideoSelected}
                className="hidden"
              />
            </label>

            <label className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[10px] px-3 text-[13px] font-semibold text-dark-on-surface hover:bg-dark-surface-container">
              <ImagePlus className="h-4 w-4 text-tech-green" />
              <span>Foto A Pasto</span>
              <input
                type="file"
                accept="image/*"
                onChange={handlePasturePhotoUpload}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={handleStartDemo}
              className="flex min-h-[40px] items-center gap-2 rounded-[10px] px-3 text-left text-[13px] font-semibold text-tech-green hover:bg-dark-surface-container"
            >
              <Sparkles className="h-4 w-4" />
              <span>Simular (Demo)</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCaptureDataset()}
              className="flex min-h-[40px] items-center gap-2 rounded-[10px] px-3 text-left text-[13px] font-semibold text-dark-on-surface-variant hover:bg-dark-surface-container"
            >
              <Camera className="h-4 w-4" />
              <span>Salvar frame p/ Dataset</span>
            </button>
          </div>
        ) : null}

        {/* Dynamic Alert Banner (Spec 5.1 + Stitch Warning Container) */}
        {mode === 'porteira' && isRunning && !stabilization.flowAllowed ? (
          <div className="flex items-start gap-2 rounded-[12px] border border-warning bg-warning-container p-3 text-on-warning-container">
            <PauseCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-semibold leading-tight">
                Estabilização falhou · Fluxo suspenso
              </span>
              <span className="text-[12px] font-semibold leading-snug">
                {stabilization.reason}. A ocupação atual continua ativa.
              </span>
            </div>
          </div>
        ) : null}
      </header>

      {/* 4. Center Fallback Overlay — somente em Loading ou Câmera Indisponível (igual ao Stitch) */}
      {isInitializingCamera ? (
        <div className="relative z-20 mx-4 flex flex-col items-center gap-3 rounded-[16px] border border-dark-outline-variant bg-dark-surface/95 p-6 text-center">
          <Loader2 className="h-10 w-10 animate-spin text-tech-green" />
          <div className="flex flex-col gap-1">
            <h2 className="font-headline text-[18px] font-bold text-dark-on-surface">
              Inicializando visão computacional
            </h2>
            <p className="text-[14px] text-dark-on-surface-variant">
              Abrindo câmera traseira e calibrando detecção em tempo real...
            </p>
          </div>
        </div>
      ) : cameraError ? (
        <div className="relative z-20 mx-4 flex flex-col items-center gap-3 rounded-[16px] border border-dark-outline-variant bg-dark-surface/95 p-6 text-center">
          <VideoOff className="h-10 w-10 text-warning" />
          <div className="flex flex-col gap-1">
            <h2 className="font-headline text-[18px] font-bold text-dark-on-surface">
              Câmera indisponível
            </h2>
            <p className="text-[14px] text-dark-on-surface-variant">
              {cameraError}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setSource('camera');
              void startCamera().then((ok) => {
                if (ok && mode === 'porteira') setIsRunning(true);
              });
            }}
            className="inline-flex min-h-[48px] w-full items-center justify-center rounded-[12px] bg-dark-primary px-6 text-[14px] font-semibold text-dark-on-primary"
          >
            Tentar novamente
          </button>

          <div className="grid w-full grid-cols-2 gap-2 pt-1">
            <label className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-dark-outline-variant bg-dark-surface-container text-[12px] font-semibold text-dark-on-surface">
              <Film className="h-4 w-4 text-dark-tertiary" />
              <span>Usar vídeo</span>
              <input
                type="file"
                accept="video/*"
                onChange={handleVideoSelected}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={handleStartDemo}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-[10px] border border-dark-outline-variant bg-dark-surface-container text-[12px] font-semibold text-tech-green"
            >
              <Sparkles className="h-4 w-4" />
              <span>Simular Demo</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Toast discreto */}
      {toast ? (
        <div className="pointer-events-none absolute top-20 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border border-tech-green bg-dark-surface/95 px-3.5 py-1.5 text-[12px] font-semibold text-tech-green">
          {toast}
        </div>
      ) : null}

      {/* 5. Bottom One-Handed HUD & Thumb Controls — EXATAMENTE igual ao Stitch */}
      <footer className="relative z-20 flex flex-col gap-3 px-4 pb-4">
        {/* Live Occupancy & Bidirectional Flow Strip */}
        <div className="grid grid-cols-4 gap-1 rounded-[16px] border border-dark-outline-variant bg-dark-surface/90 p-3">
          <div className="flex flex-col items-center border-r border-dark-outline-variant pr-1">
            <span className="text-[12px] font-semibold leading-[14px] text-dark-on-surface-variant">
              Ocupação
            </span>
            <span className="mt-0.5 font-headline text-[22px] font-bold leading-[28px] tabular-nums text-dark-on-surface">
              {indicators.occupancy}
            </span>
          </div>

          <div className="flex flex-col items-center">
            <span className="text-[12px] font-semibold leading-[14px] text-dark-on-surface-variant">
              Entradas
            </span>
            <span
              className={`mt-0.5 font-headline text-[22px] font-bold leading-[28px] tabular-nums text-tech-green ${
                !stabilization.flowAllowed ? 'opacity-40' : ''
              }`}
            >
              +{indicators.entries}
            </span>
          </div>

          <div className="flex flex-col items-center">
            <span className="text-[12px] font-semibold leading-[14px] text-dark-on-surface-variant">
              Saídas
            </span>
            <span
              className={`mt-0.5 font-headline text-[22px] font-bold leading-[28px] tabular-nums text-dark-tertiary ${
                !stabilization.flowAllowed ? 'opacity-40' : ''
              }`}
            >
              -{indicators.exits}
            </span>
          </div>

          <div className="flex flex-col items-center border-l border-dark-outline-variant pl-1">
            <span className="text-[12px] font-semibold leading-[14px] text-dark-on-surface-variant">
              Únicos
            </span>
            <span className="mt-0.5 font-headline text-[22px] font-bold leading-[28px] tabular-nums text-dark-on-surface">
              {indicators.uniqueConfirmed}
            </span>
          </div>
        </div>

        {/* Barra de ajuste manual no modo A Pasto */}
        {mode === 'pasto' ? (
          <div className="grid grid-cols-3 gap-1.5 rounded-[14px] border border-dark-outline-variant bg-dark-surface/90 p-2">
            {CATTLE_CATEGORIES.map((cat) => {
              const meta = CATEGORY_META[cat];
              const active = activeBrush === cat;
              return (
                <div
                  key={cat}
                  className={`flex flex-col items-center gap-1 rounded-[10px] border p-1.5 ${
                    active
                      ? 'border-tech-green bg-dark-primary-container/60'
                      : 'border-dark-outline-variant bg-dark-surface-container'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveBrush(cat)}
                    className="text-[11px] font-semibold text-dark-on-surface"
                  >
                    {meta.label}
                  </button>
                  <div className="flex w-full items-center justify-between">
                    <button
                      type="button"
                      aria-label={`Remover ${meta.label}`}
                      onClick={() =>
                        setPasturePins((prev) => {
                          const rev = [...prev]
                            .reverse()
                            .findIndex((p) => p.category === cat);
                          if (rev < 0) return prev;
                          const idx = prev.length - 1 - rev;
                          return prev.filter((_, i) => i !== idx);
                        })
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-md bg-dark-surface text-dark-on-surface"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="font-mono text-[13px] font-semibold tabular-nums">
                      {indicators.byCategory[cat]}
                    </span>
                    <button
                      type="button"
                      aria-label={`Adicionar ${meta.label}`}
                      onClick={() =>
                        setPasturePins((prev) => [
                          ...prev,
                          {
                            id: `btn_${Date.now()}`,
                            x: 0.2 + Math.random() * 0.6,
                            y: 0.25 + Math.random() * 0.5,
                            category: cat,
                            source: 'manual',
                            score: 1,
                          },
                        ])
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-md bg-dark-surface text-dark-on-surface"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {/* One-Handed Thumb Action Row — EXATAMENTE igual ao Stitch */}
        {mode === 'porteira' ? (
          <div className="grid grid-cols-4 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setIsRunning(false);
                stopCameraStream();
                onOpenLineConfig();
              }}
              className="flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-[12px] border border-dark-outline-variant bg-dark-surface-container text-dark-on-surface"
            >
              <SlidersHorizontal className="h-5 w-5" />
              <span className="text-[12px] font-semibold leading-[14px]">
                Linha
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleOrientation}
              className="flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-[12px] border border-dark-outline-variant bg-dark-surface-container text-dark-on-surface"
            >
              {lineConfig.orientation === 'HORIZONTAL' ? (
                <Minus className="h-5 w-5" />
              ) : (
                <SeparatorVertical className="h-5 w-5" />
              )}
              <span className="text-[12px] font-semibold leading-[14px]">
                H / V
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleEncerrar()}
              className="col-span-2 inline-flex min-h-[52px] items-center justify-center gap-2 rounded-[12px] bg-dark-primary px-4 text-[14px] font-semibold text-dark-on-primary transition-colors active:scale-[0.98]"
            >
              <Square className="h-4 w-4 fill-current" />
              <span>Encerrar</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isAnalyzingSnapshot}
              onClick={() => void handlePastureSnapshot()}
              className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-[12px] border border-dark-outline-variant bg-dark-surface-container px-4 text-[14px] font-semibold text-dark-on-surface disabled:opacity-60"
            >
              <Camera className="h-5 w-5 text-tech-green" />
              <span>{isAnalyzingSnapshot ? 'Contando...' : 'Fotografar'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleEncerrar()}
              className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-[12px] bg-dark-primary px-4 text-[14px] font-semibold text-dark-on-primary"
            >
              <Square className="h-4 w-4 fill-current" />
              <span>Encerrar</span>
            </button>
          </div>
        )}
      </footer>
    </div>
  );
}
