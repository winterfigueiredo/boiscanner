import { z } from 'zod';

export type CattleCategory = 'bezerro' | 'vaca' | 'boi';

export const CATTLE_CATEGORIES: readonly CattleCategory[] = [
  'bezerro',
  'vaca',
  'boi',
] as const;

export const CATEGORY_META: Record<
  CattleCategory,
  {
    label: string;
    plural: string;
    hex: string;
    badgeClass: string;
    dotClass: string;
  }
> = {
  bezerro: {
    label: 'Bezerro',
    plural: 'Bezerros',
    hex: '#FACC15',
    badgeClass: 'bg-yellow-500/20 text-yellow-300 border-yellow-400/40',
    dotClass: 'bg-yellow-400',
  },
  vaca: {
    label: 'Vaca',
    plural: 'Vacas',
    hex: '#38BDF8',
    badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-400/40',
    dotClass: 'bg-sky-400',
  },
  boi: {
    label: 'Boi',
    plural: 'Bois',
    hex: '#FB923C',
    badgeClass: 'bg-orange-500/20 text-orange-300 border-orange-400/40',
    dotClass: 'bg-orange-400',
  },
};

export interface BBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type HornStatus = 'com_chifre' | 'mocha' | 'indefinido';
export type AnimalSizeClass = 'pequeno' | 'medio' | 'grande';

export interface AnimalTraits {
  /** Cor predominante da pelagem (ex.: Branca, Cinza, Caramelo, Marrom, Preta, Malhada) */
  coatColor: string;
  /** Padrão de mudança de coloração (Uniforme, Degradê, Malhada) */
  colorPattern: string;
  /** Intensidade de mudança de coloração [0..1] */
  colorVariationScore: number;
  /** Diferença de tonalidade entre dorso e ventre [0..1] */
  dorsalVentralDelta: number;
  /** Diferença de tonalidade entre frente/cabeça e traseira [0..1] */
  headTailDelta: number;
  /** Indício visual de chifre na região superior da cabeça */
  hornStatus: HornStatus;
  /** Pontuação de chifre [0..1] */
  hornScore: number;
  /** Porte relativo no lote */
  sizeClass: AnimalSizeClass;
  /** Altura normalizada no quadro [0..1] */
  relativeHeight: number;
  /** Área normalizada no quadro [0..1] */
  relativeArea: number;
}

export interface Detection {
  bbox: BBox;
  category: CattleCategory;
  rawLabel: string;
  score: number;
  classIndex: number;
  appearance?: Float32Array;
  traits?: AnimalTraits;
  thumbnailDataUrl?: string;
}

export type LineOrientation = 'HORIZONTAL' | 'VERTICAL';
export type FlowSemanticLabel = 'ENTRY' | 'EXIT';
export type CrossingVector = 'A_TO_B' | 'B_TO_A';
export type IdentityStatus = 'MATCHED' | 'NEW' | 'UNCERTAIN';
export type StabilizationLevel = 'GOOD' | 'LOW_QUALITY' | 'UNAVAILABLE';
export type CameraMotionMode = 'moving' | 'fixed';

/**
 * Modelo de dados conforme especificação: counting_line_config
 */
export interface CountingLineConfig {
  id: string;
  session_id: string;
  orientation: LineOrientation;
  /** Posição normalizada [0.15 .. 0.85] */
  position: number;
  /** Sentido A: Cima→Baixo (HORIZONTAL) ou Esquerda→Direita (VERTICAL) */
  direction_a_label: FlowSemanticLabel;
  /** Sentido B: Baixo→Cima (HORIZONTAL) ou Direita→Esquerda (VERTICAL) */
  direction_b_label: FlowSemanticLabel;
  /** Margem de histerese normalizada */
  hysteresis: number;
  /** Região de interesse normalizada [0..1] */
  roi: BBox;
  created_at: number;
  updated_at: number;
}

/**
 * Modelo de dados conforme especificação: crossing_event
 */
export interface CrossingEvent {
  id: string;
  session_id: string;
  track_id: number;
  animal_id: string | null;
  category: CattleCategory;
  direction: CrossingVector;
  event_type: FlowSemanticLabel;
  timestamp: number;
  confidence: number;
  stabilization_quality: number;
  identity_status: IdentityStatus;
}

/**
 * Modelo de dados conforme especificação: stabilization_status
 */
export interface StabilizationStatusRecord {
  session_id: string;
  timestamp: number;
  status: StabilizationLevel;
  quality_score: number;
  reason: string;
}

export interface StabilizationFrameResult {
  status: StabilizationLevel;
  qualityScore: number;
  reason: string;
  flowAllowed: boolean;
  /** Deslocamento global estimado da câmera no frame (normalizado 0..1) */
  deltaX: number;
  deltaY: number;
  /** Número de inliers RANSAC encontrados */
  inliers: number;
  consecutiveGoodFrames: number;
}

export interface TrackedAnimal {
  id: number;
  animalId: string | null;
  identityStatus: IdentityStatus;
  bbox: BBox;
  /** Ponto de referência: centro inferior da bounding box */
  referencePoint: { x: number; y: number };
  category: CattleCategory;
  score: number;
  crossingCount: number;
  lastEventType: FlowSemanticLabel | null;
  missedFrames: number;
  age: number;
  traits?: AnimalTraits;
}

export interface CategoryCounts {
  bezerro: number;
  vaca: number;
  boi: number;
  total: number;
}

export interface FlowIndicators {
  /** Bovinos atualmente visíveis e confirmados na ROI */
  occupancy: number;
  /** Cruzamentos mapeados para ENTRY */
  entries: number;
  /** Cruzamentos mapeados para EXIT */
  exits: number;
  /** Total de cruzamentos (entries + exits) */
  totalCrossings: number;
  /** Indivíduos únicos confirmados (NEW) */
  uniqueConfirmed: number;
  /** Cruzamentos com reidentificação incerta (UNCERTAIN) */
  uncertainCount: number;
  /** Quebra por categoria nos eventos de entrada/pasto */
  byCategory: CategoryCounts;
}

export type ScannerMode = 'porteira' | 'pasto';
export type MediaSourceType = 'camera' | 'video' | 'image';

export type ModelProfile = 'custom-3class' | 'coco-cow' | 'unloaded';
export type InferenceBackend = 'webgpu' | 'wasm' | 'none';

export interface ModelMetadata {
  id: string;
  name: string;
  sizeBytes: number;
  inputSize: number;
  profile: ModelProfile;
  classes: string[];
  backend: InferenceBackend;
  loadedAt: number;
}

export interface PasturePin {
  id: string;
  x: number;
  y: number;
  category: CattleCategory;
  source: 'ai' | 'manual';
  score: number;
  bbox?: BBox;
}

export interface CountSession {
  id: string;
  mode: ScannerMode;
  source: MediaSourceType;
  lotName: string;
  startedAt: number;
  endedAt: number;
  counts: CategoryCounts;
  indicators: FlowIndicators;
  countingLineConfig?: CountingLineConfig;
  events: CrossingEvent[];
  stabilizationHistory: StabilizationStatusRecord[];
  recordedAnimals?: AnimalProfile[];
  modelName: string;
  snapshotDataUrl?: string;
}

export interface DatasetSample {
  id: string;
  capturedAt: number;
  mode: ScannerMode;
  note: string;
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Perfil persistente de cada animal identificado (características biométricas/visuais
 * gravadas para impedir dupla contagem na mesma sessão ou entre sessões).
 */
export interface AnimalProfile {
  animalId: string;
  name?: string;
  brand?: string;
  purchaseDate?: string;
  affiliationId?: string;
  category: CattleCategory;
  /** Galeria multi-ângulo de vetores de características (72-dim) */
  templates: number[][];
  aspectRatio: number;
  traits?: AnimalTraits;
  thumbnailDataUrl?: string;
  seenCount: number;
  firstSeenAt: number;
  lastSeenAt: number;
}

export const MAX_ONNX_FILE_BYTES = 80 * 1024 * 1024;
export const MAX_VIDEO_FILE_BYTES = 500 * 1024 * 1024;
export const MAX_IMAGE_FILE_BYTES = 25 * 1024 * 1024;

export const CustomLabelsSchema = z
  .array(z.enum(['bezerro', 'vaca', 'boi']))
  .length(3);

export const LotNameSchema = z
  .string()
  .trim()
  .max(60, 'Nome do lote muito longo (máx. 60 caracteres)');

export function createEmptyCounts(): CategoryCounts {
  return { bezerro: 0, vaca: 0, boi: 0, total: 0 };
}

export function createEmptyIndicators(): FlowIndicators {
  return {
    occupancy: 0,
    entries: 0,
    exits: 0,
    totalCrossings: 0,
    uniqueConfirmed: 0,
    uncertainCount: 0,
    byCategory: createEmptyCounts(),
  };
}

export function createDefaultLineConfig(
  sessionId: string
): CountingLineConfig {
  const now = Date.now();
  return {
    id: `line_${now}`,
    session_id: sessionId,
    orientation: 'HORIZONTAL',
    position: 0.55,
    direction_a_label: 'ENTRY',
    direction_b_label: 'EXIT',
    hysteresis: 0.03,
    roi: { x1: 0.04, y1: 0.06, x2: 0.96, y2: 0.94 },
    created_at: now,
    updated_at: now,
  };
}

export function sumCounts(
  bezerro: number,
  vaca: number,
  boi: number
): CategoryCounts {
  const b = Math.max(0, Math.floor(bezerro));
  const v = Math.max(0, Math.floor(vaca));
  const o = Math.max(0, Math.floor(boi));
  return { bezerro: b, vaca: v, boi: o, total: b + v + o };
}

export function getDirectionDescription(
  orientation: LineOrientation,
  vector: CrossingVector
): string {
  if (orientation === 'HORIZONTAL') {
    return vector === 'A_TO_B' ? 'Cima → Baixo' : 'Baixo → Cima';
  }
  return vector === 'A_TO_B' ? 'Esq → Dir' : 'Dir → Esq';
}
