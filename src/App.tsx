import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppScreen } from './components/BottomNav';
import { DashboardView } from './components/DashboardView';
import { SmartCameraView } from './components/SmartCameraView';
import { VirtualLineConfigView } from './components/VirtualLineConfigView';
import { ResultsPanelView } from './components/ResultsPanelView';
import { SessionHistoryView } from './components/SessionHistoryView';
import { ModelDatasetView } from './components/ModelDatasetView';
import { YoloOnnxEngine } from './core/onnxEngine';
import {
  clearAnimalProfiles,
  clearStoredModel,
  deleteDatasetSample,
  deleteSession,
  listAnimalProfiles,
  listDatasetSamples,
  listSessions,
  loadStoredModel,
  saveAnimalProfiles,
  saveDatasetSample,
  saveSession,
  saveStoredModel,
} from './storage/localDb';
import {
  createDefaultLineConfig,
  type AnimalProfile,
  type CountSession,
  type CountingLineConfig,
  type DatasetSample,
  type ModelMetadata,
  type ScannerMode,
} from './types/scanner';

export function App() {
  const engineRef = useRef<YoloOnnxEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new YoloOnnxEngine();
  }
  const engine = engineRef.current;

  const [screen, setScreen] = useState<AppScreen>('dashboard');
  const [cameraMode, setCameraMode] = useState<ScannerMode>('porteira');
  const [lotName, setLotName] = useState('');
  const [lineConfig, setLineConfig] = useState<CountingLineConfig>(() =>
    createDefaultLineConfig(`sess_${Date.now()}`)
  );

  const [modelMeta, setModelMeta] = useState<ModelMetadata>(() =>
    engine.getMetadata()
  );
  const [isCustomModel, setIsCustomModel] = useState(false);
  const [isLoadingModel, setIsLoadingModel] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<CountSession[]>([]);
  const [selectedSession, setSelectedSession] = useState<CountSession | null>(
    null
  );
  const [datasetSamples, setDatasetSamples] = useState<DatasetSample[]>([]);
  const [animalProfiles, setAnimalProfiles] = useState<AnimalProfile[]>([]);

  const loadDefaultOrStoredModel = useCallback(async () => {
    setIsLoadingModel(true);
    setModelError(null);
    try {
      const storedModel = await loadStoredModel().catch(() => null);
      if (storedModel) {
        const meta = await engine.loadFromBuffer(
          storedModel.buffer,
          storedModel.name
        );
        setModelMeta(meta);
        setIsCustomModel(true);
        return;
      }

      const resp = await fetch('/models/boiscanner.onnx?v=yolo11n-coco-fp32', {
        method: 'GET',
      });
      if (
        resp.ok &&
        !resp.headers.get('content-type')?.includes('text/html')
      ) {
        const buffer = await resp.arrayBuffer();
        if (buffer.byteLength > 1024) {
          const meta = await engine.loadFromBuffer(
            buffer,
            'yolo11n COCO (vacas)'
          );
          setModelMeta(meta);
          setIsCustomModel(false);
          return;
        }
      }
    } catch (err) {
      setModelError(
        err instanceof Error
          ? err.message
          : 'Não foi possível inicializar o runtime ONNX.'
      );
    } finally {
      setIsLoadingModel(false);
    }
  }, [engine]);

  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      try {
        const [savedSessions, savedDataset, savedAnimals] = await Promise.all([
          listSessions(),
          listDatasetSamples(),
          listAnimalProfiles(),
        ]);
        if (!cancelled) {
          setSessions(savedSessions);
          setDatasetSamples(savedDataset);
          setAnimalProfiles(savedAnimals);
        }
      } catch {
        // IndexedDB indisponível
      }
      if (!cancelled) {
        await loadDefaultOrStoredModel();
      }
    };
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [loadDefaultOrStoredModel]);

  const handleFinishSession = useCallback(async (session: CountSession) => {
    await saveSession(session);
    if (session.recordedAnimals && session.recordedAnimals.length > 0) {
      await saveAnimalProfiles(session.recordedAnimals);
      const updated = await listAnimalProfiles().catch(
        () => session.recordedAnimals ?? []
      );
      setAnimalProfiles(updated);
    }
    setSessions((prev) => [session, ...prev]);
    setSelectedSession(session);
    setScreen('results');
  }, []);

  const handleSaveAnimalProfiles = useCallback(
    async (profiles: AnimalProfile[]) => {
      await saveAnimalProfiles(profiles);
      const updated = await listAnimalProfiles().catch(() => profiles);
      setAnimalProfiles(updated);
    },
    []
  );

  const handleClearAnimalProfiles = useCallback(async () => {
    await clearAnimalProfiles();
    setAnimalProfiles([]);
  }, []);

  const handleDeleteSession = useCallback(async (id: string) => {
    await deleteSession(id);
    setSessions((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const handleDatasetCaptured = useCallback(async (sample: DatasetSample) => {
    await saveDatasetSample(sample);
    setDatasetSamples((prev) => [sample, ...prev]);
  }, []);

  const handleDeleteSample = useCallback(async (id: string) => {
    await deleteDatasetSample(id);
    setDatasetSamples((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const handleUploadOnnx = useCallback(
    async (file: File) => {
      setIsLoadingModel(true);
      setModelError(null);
      try {
        const buffer = await file.arrayBuffer();
        const meta = await engine.loadFromBuffer(buffer, file.name);
        await saveStoredModel(file.name, buffer);
        setModelMeta(meta);
        setIsCustomModel(true);
      } finally {
        setIsLoadingModel(false);
      }
    },
    [engine]
  );

  const handleResetModel = useCallback(async () => {
    await clearStoredModel();
    engine.unload();
    setIsCustomModel(false);
    await loadDefaultOrStoredModel();
  }, [engine, loadDefaultOrStoredModel]);

  if (screen === 'camera') {
    return (
      <SmartCameraView
        initialMode={cameraMode}
        lotName={lotName}
        engine={engine}
        modelMeta={modelMeta}
        isLoadingModel={isLoadingModel}
        modelError={modelError}
        savedProfiles={animalProfiles}
        onRetryLoadModel={() => void loadDefaultOrStoredModel()}
        onSaveProfiles={handleSaveAnimalProfiles}
        onClearSavedProfiles={handleClearAnimalProfiles}
        onBackToDashboard={() => setScreen('dashboard')}
        onFinishSession={handleFinishSession}
        onDatasetCaptured={handleDatasetCaptured}
      />
    );
  }

  if (screen === 'virtual-line') {
    return (
      <VirtualLineConfigView
        lineConfig={lineConfig}
        onChangeLineConfig={setLineConfig}
        onBack={() => setScreen('dashboard')}
        onApplyToCamera={() => {
          setCameraMode('porteira');
          setScreen('camera');
        }}
      />
    );
  }

  if (screen === 'results' && selectedSession) {
    return (
      <ResultsPanelView
        session={selectedSession}
        onBackToDashboard={() => setScreen('dashboard')}
        onOpenHistory={() => setScreen('history')}
        onStartNewCount={() => {
          setCameraMode('porteira');
          setScreen('camera');
        }}
      />
    );
  }

  if (screen === 'history') {
    return (
      <SessionHistoryView
        sessions={sessions}
        onOpenSessionResult={(session) => {
          setSelectedSession(session);
          setScreen('results');
        }}
        onDeleteSession={handleDeleteSession}
        onNavigate={setScreen}
      />
    );
  }

  if (screen === 'model') {
    return (
      <ModelDatasetView
        modelMeta={modelMeta}
        isCustomModel={isCustomModel}
        isLoadingModel={isLoadingModel}
        onUploadOnnx={handleUploadOnnx}
        onResetModel={handleResetModel}
        datasetSamples={datasetSamples}
        onDeleteSample={handleDeleteSample}
        onBack={() => setScreen('dashboard')}
      />
    );
  }

  return (
    <DashboardView
      lotName={lotName}
      onChangeLotName={setLotName}
      modelMeta={modelMeta}
      isLoadingModel={isLoadingModel}
      modelError={modelError}
      sessions={sessions}
      onStartCamera={(initialMode) => {
        setCameraMode(initialMode);
        setScreen('camera');
      }}
      onOpenSessionResult={(session) => {
        setSelectedSession(session);
        setScreen('results');
      }}
      onNavigate={setScreen}
    />
  );
}

export default App;
