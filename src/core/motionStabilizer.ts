import type {
  BBox,
  CameraMotionMode,
  StabilizationFrameResult,
  StabilizationLevel,
  StabilizationStatusRecord,
} from '../types/scanner';

const ANALYSIS_W = 128;
const ANALYSIS_H = 96;
const PATCH_RADIUS = 3; // Patch 7x7
const SEARCH_RADIUS = 7; // Busca +-7px (~5.5% do frame por tick)
const MIN_TEXTURE_VARIANCE = 14;
const MIN_VALID_POINTS = 5;
const RANSAC_INLIER_TOLERANCE = 1.6;
const MIN_QUALITY_THRESHOLD = 0.52;
const REQUIRED_RECOVERY_FRAMES = 5;

interface FeatureMatch {
  dx: number;
  dy: number;
}

/**
 * Estima movimento global da câmera entre frames consecutivos via
 * block matching em pontos do fundo + consenso robusto estilo RANSAC 2D.
 * Implementa a máquina de segurança da especificação:
 * - Suspende fluxo imediatamente em baixa qualidade.
 * - Exige sequência de frames bons para retomar o fluxo.
 * - Registra histórico de mudanças de status para auditoria.
 */
export class MotionStabilizer {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private prevGray: Uint8Array | null = null;
  private consecutiveGoodFrames = REQUIRED_RECOVERY_FRAMES;
  private lastRecordedLevel: StabilizationLevel | null = null;
  private history: StabilizationStatusRecord[] = [];
  private sessionId = 'session_default';

  public reset(sessionId: string): void {
    this.sessionId = sessionId;
    this.prevGray = null;
    this.consecutiveGoodFrames = REQUIRED_RECOVERY_FRAMES;
    this.lastRecordedLevel = null;
    this.history = [];
  }

  public getHistory(): StabilizationStatusRecord[] {
    return [...this.history];
  }

  private ensureCanvas(): CanvasRenderingContext2D | null {
    if (typeof document === 'undefined') return null;
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = ANALYSIS_W;
      this.canvas.height = ANALYSIS_H;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }
    return this.ctx;
  }

  public analyzeFrame(
    source: HTMLVideoElement | HTMLCanvasElement | null,
    animalBoxes: readonly BBox[],
    cameraMode: CameraMotionMode,
    timestamp = Date.now()
  ): StabilizationFrameResult {
    // Em câmera fixa no tripé/suporte, mantém estabilização máxima sem suspender fluxo
    if (cameraMode === 'fixed') {
      const result: StabilizationFrameResult = {
        status: 'GOOD',
        qualityScore: 1,
        reason: 'Câmera fixa configurada',
        flowAllowed: true,
        deltaX: 0,
        deltaY: 0,
        inliers: 20,
        consecutiveGoodFrames: REQUIRED_RECOVERY_FRAMES,
      };
      this.recordIfChanged(result, timestamp);
      return result;
    }

    if (!source) {
      // Modo demo sem vídeo real
      const result: StabilizationFrameResult = {
        status: 'GOOD',
        qualityScore: 0.95,
        reason: 'Ambiente simulado estável',
        flowAllowed: true,
        deltaX: 0,
        deltaY: 0,
        inliers: 16,
        consecutiveGoodFrames: REQUIRED_RECOVERY_FRAMES,
      };
      this.recordIfChanged(result, timestamp);
      return result;
    }

    const ctx = this.ensureCanvas();
    if (!ctx) {
      return this.buildFailure('UNAVAILABLE', 0, 'Contexto 2D indisponível', timestamp);
    }

    const srcW =
      source instanceof HTMLVideoElement ? source.videoWidth : source.width;
    const srcH =
      source instanceof HTMLVideoElement ? source.videoHeight : source.height;
    if (srcW <= 0 || srcH <= 0) {
      return this.buildFailure('UNAVAILABLE', 0, 'Frame de vídeo indisponível', timestamp);
    }

    ctx.drawImage(source, 0, 0, ANALYSIS_W, ANALYSIS_H);
    const rgba = ctx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H).data;
    const currGray = new Uint8Array(ANALYSIS_W * ANALYSIS_H);
    for (let i = 0; i < currGray.length; i++) {
      const p = i * 4;
      currGray[i] =
        ((rgba[p] ?? 0) * 77 + (rgba[p + 1] ?? 0) * 150 + (rgba[p + 2] ?? 0) * 29) >>
        8;
    }

    if (!this.prevGray) {
      this.prevGray = currGray;
      return {
        status: 'GOOD',
        qualityScore: 0.9,
        reason: 'Frame inicial de referência',
        flowAllowed: true,
        deltaX: 0,
        deltaY: 0,
        inliers: 12,
        consecutiveGoodFrames: this.consecutiveGoodFrames,
      };
    }

    const result = this.estimateGrayscaleMotion(
      this.prevGray,
      currGray,
      ANALYSIS_W,
      ANALYSIS_H,
      animalBoxes,
      timestamp
    );
    this.prevGray = currGray;
    return result;
  }

  /**
   * Método puro sobre buffers cinza — também usado diretamente em testes unitários.
   */
  public estimateGrayscaleMotion(
    prevGray: Uint8Array,
    currGray: Uint8Array,
    width: number,
    height: number,
    animalBoxes: readonly BBox[],
    timestamp = Date.now()
  ): StabilizationFrameResult {
    const matches: FeatureMatch[] = [];
    const cols = 5;
    const rows = 4;
    const margin = PATCH_RADIUS + SEARCH_RADIUS + 2;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = Math.round(
          margin + ((width - margin * 2) * c) / Math.max(1, cols - 1)
        );
        const py = Math.round(
          margin + ((height - margin * 2) * r) / Math.max(1, rows - 1)
        );

        // Ignora pontos dentro das caixas dos animais para rastrear apenas o fundo
        const nx = px / width;
        const ny = py / height;
        const insideAnimal = animalBoxes.some(
          (b) => nx >= b.x1 && nx <= b.x2 && ny >= b.y1 && ny <= b.y2
        );
        if (insideAnimal) continue;

        if (patchGradient(prevGray, width, px, py) < MIN_TEXTURE_VARIANCE) {
          continue;
        }

        const match = matchPatch(prevGray, currGray, width, px, py);
        if (match) {
          matches.push(match);
        }
      }
    }

    if (matches.length < MIN_VALID_POINTS) {
      return this.buildFailure(
        'UNAVAILABLE',
        matches.length / Math.max(1, MIN_VALID_POINTS) * 0.35,
        'Poucos pontos visuais estáveis no cenário',
        timestamp
      );
    }

    // Consenso robusto estilo RANSAC 2D (testa cada hipótese de deslocamento)
    let bestInliers: FeatureMatch[] = [];
    for (const candidate of matches) {
      const inliers: FeatureMatch[] = [];
      for (const m of matches) {
        const err = Math.hypot(m.dx - candidate.dx, m.dy - candidate.dy);
        if (err <= RANSAC_INLIER_TOLERANCE) {
          inliers.push(m);
        }
      }
      if (inliers.length > bestInliers.length) {
        bestInliers = inliers;
      }
    }

    const inlierRatio = bestInliers.length / matches.length;
    let sumDx = 0;
    let sumDy = 0;
    for (const m of bestInliers) {
      sumDx += m.dx;
      sumDy += m.dy;
    }
    const meanDx = bestInliers.length > 0 ? sumDx / bestInliers.length : 0;
    const meanDy = bestInliers.length > 0 ? sumDy / bestInliers.length : 0;
    const motionMag = Math.hypot(meanDx, meanDy);

    // Penaliza saltos bruscos (tremor forte, giro rápido ou paralaxe severa)
    const speedPenalty = Math.max(0, (motionMag - 3.5) * 0.14);
    const qualityScore = Math.max(
      0,
      Math.min(1, inlierRatio - speedPenalty)
    );

    if (qualityScore < MIN_QUALITY_THRESHOLD || bestInliers.length < 4) {
      const reason =
        motionMag > 4.5
          ? 'Movimento brusco da câmera'
          : 'Baixa coerência espacial (paralaxe/tremor)';
      return this.buildFailure('LOW_QUALITY', qualityScore, reason, timestamp);
    }

    this.consecutiveGoodFrames = Math.min(
      REQUIRED_RECOVERY_FRAMES + 10,
      this.consecutiveGoodFrames + 1
    );

    const flowAllowed = this.consecutiveGoodFrames >= REQUIRED_RECOVERY_FRAMES;
    const result: StabilizationFrameResult = {
      status: flowAllowed ? 'GOOD' : 'LOW_QUALITY',
      qualityScore: Number(qualityScore.toFixed(2)),
      reason: flowAllowed
        ? 'Estabilização confiável'
        : `Estabilizando (${this.consecutiveGoodFrames}/${REQUIRED_RECOVERY_FRAMES})`,
      flowAllowed,
      deltaX: meanDx / width,
      deltaY: meanDy / height,
      inliers: bestInliers.length,
      consecutiveGoodFrames: this.consecutiveGoodFrames,
    };

    this.recordIfChanged(result, timestamp);
    return result;
  }

  private buildFailure(
    status: StabilizationLevel,
    qualityScore: number,
    reason: string,
    timestamp: number
  ): StabilizationFrameResult {
    this.consecutiveGoodFrames = 0;
    const result: StabilizationFrameResult = {
      status,
      qualityScore: Number(Math.max(0, Math.min(1, qualityScore)).toFixed(2)),
      reason,
      flowAllowed: false,
      deltaX: 0,
      deltaY: 0,
      inliers: 0,
      consecutiveGoodFrames: 0,
    };
    this.recordIfChanged(result, timestamp);
    return result;
  }

  private recordIfChanged(
    result: StabilizationFrameResult,
    timestamp: number
  ): void {
    if (this.lastRecordedLevel !== result.status) {
      this.lastRecordedLevel = result.status;
      this.history.push({
        session_id: this.sessionId,
        timestamp,
        status: result.status,
        quality_score: result.qualityScore,
        reason: result.reason,
      });
    }
  }
}

function patchGradient(
  gray: Uint8Array,
  width: number,
  cx: number,
  cy: number
): number {
  let sum = 0;
  let count = 0;
  for (let y = -PATCH_RADIUS; y <= PATCH_RADIUS; y += 2) {
    for (let x = -PATCH_RADIUS; x <= PATCH_RADIUS; x += 2) {
      const idx = (cy + y) * width + (cx + x);
      const val = gray[idx] ?? 0;
      const right = gray[idx + 1] ?? val;
      const down = gray[idx + width] ?? val;
      sum += Math.abs(val - right) + Math.abs(val - down);
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

function matchPatch(
  prevGray: Uint8Array,
  currGray: Uint8Array,
  width: number,
  cx: number,
  cy: number
): FeatureMatch | null {
  let bestSad = Number.POSITIVE_INFINITY;
  let bestDx = 0;
  let bestDy = 0;
  let samples = 0;

  for (let dy = -SEARCH_RADIUS; dy <= SEARCH_RADIUS; dy++) {
    for (let dx = -SEARCH_RADIUS; dx <= SEARCH_RADIUS; dx++) {
      let sad = 0;
      samples = 0;
      for (let py = -PATCH_RADIUS; py <= PATCH_RADIUS; py += 2) {
        const prevRow = (cy + py) * width;
        const currRow = (cy + dy + py) * width;
        for (let px = -PATCH_RADIUS; px <= PATCH_RADIUS; px += 2) {
          const a = prevGray[prevRow + cx + px] ?? 0;
          const b = currGray[currRow + cx + dx + px] ?? 0;
          sad += Math.abs(a - b);
          samples++;
        }
      }
      if (sad < bestSad) {
        bestSad = sad;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // Rejeita casamento muito ruim (oclusão ou mudança abrupta de iluminação)
  const meanDiff = samples > 0 ? bestSad / samples : 255;
  if (meanDiff > 28) return null;

  return { dx: bestDx, dy: bestDy };
}
