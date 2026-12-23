import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Film,
  Fingerprint,
  ImagePlus,
  Loader2,
  Minus,
  MoreVertical,
  Pause,
  Play,
  Plus,
  RotateCcw,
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
  type AnimalProfile,
  type CategoryCounts,
  type CattleCategory,
  type CountSession,
  type DatasetSample,
  type FlowIndicators,
  type MediaSourceType,
  type ModelMetadata,
  type PasturePin,
  type ScannerMode,
} from '../types/scanner';
import { UniqueCattleTracker } from '../core/uniqueTracker';
import type { YoloOnnxEngine } from '../core/onnxEngine';
import {
  computeMediaViewport,
  drawPastureOverlay,
  drawUniqueOverlay,
  type MediaViewport,
} from '../core/canvasOverlay';
import { useWakeLock } from '../hooks/useWakeLock';

interface SmartCameraViewProps {
  initialMode: ScannerMode;
  lotName: string;
  engine: YoloOnnxEngine;
  modelMeta: ModelMetadata;
  isLoadingModel: boolean;
  modelError: string | null;
  savedProfiles: readonly AnimalProfile[];
  onRetryLoadModel: () => void;
  onSaveProfiles: (profiles: AnimalProfile[]) => Promise<void>;
  onClearSavedProfiles: () => Promise<void>;
  onBackToDashboard: () => void;
  onFinishSession: (session: CountSession) => Promise<void>;
  onDatasetCaptured: (sample: DatasetSample) => Promise<void>;
}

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
  engine,
  modelMeta,
  isLoadingModel,
  modelError,
  savedProfiles,
  onRetryLoadModel,
  onSaveProfiles,
  onClearSavedProfiles,
  onBackToDashboard,
  onFinishSession,
  onDatasetCaptured,
}: SmartCameraViewProps) {
  const sessionIdRef = useRef<string>(`sess_${Date.now()}`);
  const [mode, setMode] = useState<ScannerMode>(initialMode);
  const [source, setSource] = useState<MediaSourceType>('camera');
  const [useSavedMemory, setUseSavedMemory] = useState(
    savedProfiles.length > 0
  );
  const [isRunning, setIsRunning] = useState(false);
  const [isInitializingCamera, setIsInitializingCamera] = useState(true);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [indicators, setIndicators] = useState<FlowIndicators>(
    createEmptyIndicators
  );
  const [reidMatches, setReidMatches] = useState(0);
  const [recordedCount, setRecordedCount] = useState(savedProfiles.length);
  const [avgConfidence, setAvgConfidence] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const savedProfilesRef = useRef(savedProfiles);
  savedProfilesRef.current = savedProfiles;
  const useSavedMemoryRef = useRef(useSavedMemory);
  useSavedMemoryRef.current = useSavedMemory;

  // Modo A Pasto
  const [pastureImageUrl, setPastureImageUrl] = useState<string | null>(null);
  const [pastureImageSize, setPastureImageSize] = useState<{
    w: number;
    h: number;
  } | null>(null);
  const [pasturePins, setPasturePins] = useState<PasturePin[]>([]);
  const [activeBrush, setActiveBrush] = useState<CattleCategory>('vaca');
  const [isAnalyzingSnapshot, setIsAnalyzingSnapshot] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoObjectUrlRef = useRef<string | null>(null);
  const trackerRef = useRef<UniqueCattleTracker>(new UniqueCattleTracker());
  const sessionStartRef = useRef<number>(Date.now());
  const isInferringRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);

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

  // Inicia câmera automaticamente ao entrar na tela (carregando características gravadas se ativo)
  useEffect(() => {
    let mounted = true;
    const preload = useSavedMemoryRef.current ? savedProfilesRef.current : [];
    trackerRef.current.reset(sessionIdRef.current, preload);
    setRecordedCount(trackerRef.current.getKnownCount());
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

  // Overlay quando pausado (mostra última detecção sem linha bloqueando)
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

    const video = videoRef.current;
    const viewport: MediaViewport | undefined =
      video && video.videoWidth > 0 && video.videoHeight > 0
        ? computeMediaViewport(w, h, video.videoWidth, video.videoHeight, 'cover')
        : undefined;

    drawUniqueOverlay(
      ctx,
      w,
      h,
      trackerRef.current.getActiveTracks(),
      viewport
    );
  }, [mode, isRunning, cameraError]);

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
    const viewport =
      pastureImageSize && pastureImageSize.w > 0 && pastureImageSize.h > 0
        ? computeMediaViewport(
            w,
            h,
            pastureImageSize.w,
            pastureImageSize.h,
            'contain'
          )
        : undefined;
    drawPastureOverlay(ctx, w, h, pasturePins, viewport);
    const pinCounts = countPins(pasturePins);
    setIndicators((prev) => ({
      ...prev,
      occupancy: pinCounts.total,
      uniqueConfirmed: pinCounts.total,
      entries: pinCounts.total,
      byCategory: pinCounts,
    }));
  }, [mode, pasturePins, pastureImageUrl, pastureImageSize]);

  // Loop em tempo real: YOLO11n ONNX + ByteTrack + Re-ID (zero estabilização visual)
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

      const mediaEl = video && video.readyState >= 2 ? video : null;
      if (!mediaEl) return;

      isInferringRef.current = true;
      void engine
        .detect(mediaEl, 0.18)
        .then((res) => {
          if (cancelled) return;
          const trackRes = trackerRef.current.update(res.detections);

          const ctx = canvas.getContext('2d');
          if (ctx) {
            const viewport =
              mediaEl.videoWidth > 0 && mediaEl.videoHeight > 0
                ? computeMediaViewport(
                    w,
                    h,
                    mediaEl.videoWidth,
                    mediaEl.videoHeight,
                    'cover'
                  )
                : undefined;
            drawUniqueOverlay(ctx, w, h, trackRes.tracks, viewport);
          }

          const now = performance.now();
          if (trackRes.newEvents.length > 0 || now - lastUiSync >= 260) {
            setIndicators(trackRes.indicators);
            setReidMatches(trackRes.reidMatches);
            setRecordedCount(trackRes.recordedProfilesCount);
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

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    setShowToolsMenu(false);
    if (mode !== 'pasto') return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;
    const vp =
      pastureImageSize && pastureImageSize.w > 0 && pastureImageSize.h > 0
        ? computeMediaViewport(
            rect.width,
            rect.height,
            pastureImageSize.w,
            pastureImageSize.h,
            'contain'
          )
        : { offsetX: 0, offsetY: 0, drawW: rect.width, drawH: rect.height };
    const x = Math.max(0, Math.min(1, (clickX - vp.offsetX) / vp.drawW));
    const y = Math.max(0, Math.min(1, (clickY - vp.offsetY) / vp.drawH));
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
  };

  const handleResetCount = () => {
    sessionIdRef.current = `sess_${Date.now()}`;
    const preload = useSavedMemory ? savedProfiles : [];
    trackerRef.current.reset(sessionIdRef.current, preload);
    setIndicators(createEmptyIndicators());
    setReidMatches(0);
    setRecordedCount(trackerRef.current.getKnownCount());
    setAvgConfidence(null);
    sessionStartRef.current = Date.now();
    showToast('Contagem zerada');
  };

  const handleToggleMemoryMode = () => {
    const next = !useSavedMemory;
    setUseSavedMemory(next);
    sessionIdRef.current = `sess_${Date.now()}`;
    trackerRef.current.reset(sessionIdRef.current, next ? savedProfiles : []);
    setIndicators(createEmptyIndicators());
    setReidMatches(0);
    setRecordedCount(trackerRef.current.getKnownCount());
    showToast(
      next
        ? `Re-ID com banco salvo (${savedProfiles.length} perfis)`
        : 'Re-ID apenas desta sessão'
    );
  };

  const handleTogglePause = () => {
    if (isRunning) {
      setIsRunning(false);
      if (source === 'video' && videoRef.current) {
        videoRef.current.pause();
      }
      showToast('Contagem pausada');
    } else {
      if (source === 'video' && videoRef.current) {
        void videoRef.current.play();
      }
      setIsRunning(true);
      showToast('Contagem retomada');
    }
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
    trackerRef.current.reset(
      sessionIdRef.current,
      useSavedMemory ? savedProfiles : []
    );
    setIndicators(createEmptyIndicators());
    setReidMatches(0);
    setRecordedCount(trackerRef.current.getKnownCount());
    sessionStartRef.current = Date.now();
    setIsRunning(true);
    showToast('Vídeo carregado');
  };

  const runPastureDetection = async (
    el: HTMLImageElement | HTMLVideoElement
  ) => {
    setIsAnalyzingSnapshot(true);
    try {
      const res = await engine.detect(el, 0.2);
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
      showToast(
        pins.length > 0
          ? `${pins.length} vaca(s) marcada(s).`
          : 'Nenhuma vaca detectada — toque na foto para marcar.'
      );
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
        setPastureImageSize({ w: img.naturalWidth, h: img.naturalHeight });
        void runPastureDetection(img);
      };
      img.src = url;
    };
    reader.readAsDataURL(file);
  };

  const handlePastureSnapshot = async () => {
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
    setPastureImageSize({ w: video.videoWidth, h: video.videoHeight });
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

  const handleEncerrar = async () => {
    setIsRunning(false);
    stopCameraStream();

    const recordedAnimals =
      mode === 'porteira' ? trackerRef.current.exportProfiles() : [];
    if (recordedAnimals.length > 0) {
      await onSaveProfiles(recordedAnimals).catch(() => undefined);
    }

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
      events: mode === 'porteira' ? trackerRef.current.getEvents() : [],
      stabilizationHistory: [],
      recordedAnimals,
      modelName: modelMeta.name,
      snapshotDataUrl: pastureImageUrl ?? undefined,
    };

    await onFinishSession(session);
  };

  return (
    <div className="relative mx-auto flex min-h-[100dvh] max-w-[430px] flex-col justify-between overflow-hidden bg-dark-background text-dark-on-surface">
      {/* 1. Live Camera Feed Background */}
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
            className="h-full w-full object-cover"
          />
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-dark-background/85 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-dark-background/95 via-dark-background/70 to-transparent" />
      </div>

      {/* 2. AI Bounding Boxes & Re-ID Overlay */}
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        className={`absolute inset-0 z-10 h-full w-full touch-none ${
          mode === 'pasto' ? 'cursor-crosshair' : ''
        }`}
      />

      {/* 3. Top Compact Telemetry HUD */}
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
              <span
                className={`h-2 w-2 rounded-full ${
                  modelError
                    ? 'bg-warning'
                    : isLoadingModel
                      ? 'animate-pulse bg-warning'
                      : 'bg-tech-green'
                }`}
              />
              <span>
                {modelError
                  ? 'Erro IA'
                  : isLoadingModel
                    ? 'Carregando IA...'
                    : avgConfidence !== null
                      ? `Vaca ${avgConfidence}%`
                      : 'Buscando vacas'}
              </span>
            </span>

            <button
              type="button"
              onClick={handleToggleMemoryMode}
              title="Alternar entre memória do lote atual ou banco salvo no aparelho"
              className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-tech-green bg-dark-primary-container px-3 py-1 text-[12px] font-semibold text-dark-on-primary-container"
            >
              <Fingerprint className="h-[15px] w-[15px]" />
              <span>Re-ID · {recordedCount}</span>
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

        {/* Menu recolhível discreto */}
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
              onClick={() => void handleCaptureDataset()}
              className="flex min-h-[40px] items-center gap-2 rounded-[10px] px-3 text-left text-[13px] font-semibold text-dark-on-surface-variant hover:bg-dark-surface-container"
            >
              <Camera className="h-4 w-4" />
              <span>Salvar frame p/ Dataset</span>
            </button>

            {savedProfiles.length > 0 ? (
              <button
                type="button"
                onClick={async () => {
                  setShowToolsMenu(false);
                  await onClearSavedProfiles();
                  setUseSavedMemory(false);
                  trackerRef.current.reset(sessionIdRef.current, []);
                  setRecordedCount(0);
                  showToast('Banco de características limpo');
                }}
                className="flex min-h-[40px] items-center gap-2 rounded-[10px] px-3 text-left text-[13px] font-semibold text-warning hover:bg-dark-surface-container"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Limpar banco Re-ID ({savedProfiles.length})</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {modelError ? (
          <div className="flex items-center justify-between gap-2 rounded-[12px] border border-warning bg-warning-container p-2.5 text-on-warning-container">
            <span className="text-[12px] font-semibold leading-snug">
              Falha ao carregar IA: {modelError}
            </span>
            <button
              type="button"
              onClick={onRetryLoadModel}
              className="shrink-0 rounded-[8px] bg-on-warning-container px-2.5 py-1 text-[11px] font-semibold text-warning-container"
            >
              Recarregar
            </button>
          </div>
        ) : null}
      </header>

      {/* 4. Center Fallback Overlay */}
      {isInitializingCamera ? (
        <div className="relative z-20 mx-4 flex flex-col items-center gap-3 rounded-[16px] border border-dark-outline-variant bg-dark-surface/95 p-6 text-center">
          <Loader2 className="h-10 w-10 animate-spin text-tech-green" />
          <div className="flex flex-col gap-1">
            <h2 className="font-headline text-[18px] font-bold text-dark-on-surface">
              Inicializando visão computacional
            </h2>
            <p className="text-[14px] text-dark-on-surface-variant">
              Abrindo câmera traseira para contagem direta de indivíduos únicos...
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

            <label className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-dark-outline-variant bg-dark-surface-container text-[12px] font-semibold text-tech-green">
              <ImagePlus className="h-4 w-4" />
              <span>Usar foto</span>
              <input
                type="file"
                accept="image/*"
                onChange={handlePasturePhotoUpload}
                className="hidden"
              />
            </label>
          </div>
        </div>
      ) : null}

      {/* Toast discreto */}
      {toast ? (
        <div className="pointer-events-none absolute top-20 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border border-tech-green bg-dark-surface/95 px-3.5 py-1.5 text-[12px] font-semibold text-tech-green">
          {toast}
        </div>
      ) : null}

      {/* 5. Bottom One-Handed HUD & Thumb Controls */}
      <footer className="relative z-20 flex flex-col gap-3 px-4 pb-4">
        {/* Live Unique Individuals Telemetry Strip */}
        <div className="grid grid-cols-4 gap-1 rounded-[16px] border border-dark-outline-variant bg-dark-surface/90 p-3">
          <div className="flex flex-col items-center border-r border-dark-outline-variant pr-1">
            <span className="text-[12px] font-semibold leading-[14px] text-dark-on-surface-variant">
              Únicos
            </span>
            <span className="mt-0.5 font-headline text-[24px] font-bold leading-[28px] tabular-nums text-tech-green">
              {indicators.uniqueConfirmed}
            </span>
          </div>

          <div className="flex flex-col items-center">
            <span className="text-[12px] font-semibold leading-[14px] text-dark-on-surface-variant">
              Na tela
            </span>
            <span className="mt-0.5 font-headline text-[22px] font-bold leading-[28px] tabular-nums text-dark-on-surface">
              {indicators.occupancy}
            </span>
          </div>

          <div className="flex flex-col items-center">
            <span className="text-[12px] font-semibold leading-[14px] text-dark-on-surface-variant">
              Re-ID
            </span>
            <span className="mt-0.5 font-headline text-[22px] font-bold leading-[28px] tabular-nums text-dark-tertiary">
              {reidMatches}
            </span>
          </div>

          <div className="flex flex-col items-center border-l border-dark-outline-variant pl-1">
            <span className="text-[12px] font-semibold leading-[14px] text-dark-on-surface-variant">
              Incertos
            </span>
            <span className="mt-0.5 font-headline text-[22px] font-bold leading-[28px] tabular-nums text-dark-on-surface">
              {indicators.uncertainCount}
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

        {/* One-Handed Thumb Action Row */}
        {mode === 'porteira' ? (
          <div className="grid grid-cols-4 items-center gap-2">
            <button
              type="button"
              onClick={handleResetCount}
              className="flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-[12px] border border-dark-outline-variant bg-dark-surface-container text-dark-on-surface"
            >
              <RotateCcw className="h-5 w-5" />
              <span className="text-[12px] font-semibold leading-[14px]">
                Zerar
              </span>
            </button>

            <button
              type="button"
              onClick={handleTogglePause}
              className="flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-[12px] border border-dark-outline-variant bg-dark-surface-container text-dark-on-surface"
            >
              {isRunning ? (
                <Pause className="h-5 w-5" />
              ) : (
                <Play className="h-5 w-5 text-tech-green" />
              )}
              <span className="text-[12px] font-semibold leading-[14px]">
                {isRunning ? 'Pausar' : 'Retomar'}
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
