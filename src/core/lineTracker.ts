import {
  createEmptyCounts,
  createEmptyIndicators,
  type BBox,
  type CattleCategory,
  type CountingLineConfig,
  type CrossingEvent,
  type CrossingVector,
  type Detection,
  type FlowIndicators,
  type FlowSemanticLabel,
  type IdentityStatus,
  type StabilizationFrameResult,
  type TrackedAnimal,
} from '../types/scanner';
import { computeIoU } from './yoloPostprocess';

interface RegisteredAnimal {
  animalId: string;
  category: CattleCategory;
  appearance: Float32Array;
  aspectRatio: number;
  lastSeenAt: number;
}

interface InternalTrack {
  id: number;
  animalId: string | null;
  identityStatus: IdentityStatus;
  bbox: BBox;
  referencePoint: { x: number; y: number };
  score: number;
  appearance?: Float32Array;
  categoryVotes: Record<CattleCategory, number>;
  category: CattleCategory;
  /** Último lado confirmado (-1 = lado A, +1 = lado B, 0 = indefinido/zona morta) */
  confirmedSide: -1 | 0 | 1;
  /** Candidato a novo lado aguardando persistência mínima */
  pendingSide: -1 | 0 | 1;
  pendingFrames: number;
  crossingCount: number;
  lastEventType: FlowSemanticLabel | null;
  lastCrossingAt: number;
  missedFrames: number;
  age: number;
}

export interface TrackerUpdateResult {
  tracks: TrackedAnimal[];
  newEvents: CrossingEvent[];
  indicators: FlowIndicators;
}

const MAX_MISSED_FRAMES = 14;
const MIN_MATCH_SCORE = 0.22;
const MIN_PERSISTENCE_FRAMES = 2;
const MIN_OCCUPANCY_AGE = 2;
const MIN_RE_CROSS_COOLDOWN_MS = 700;
const REID_MATCH_THRESHOLD = 0.85;
const REID_UNCERTAIN_THRESHOLD = 0.70;

/**
 * Conforme especificação item 4.1:
 * Centro inferior da bounding box (ponto de contato com o solo).
 */
export function getReferencePoint(bbox: BBox): { x: number; y: number } {
  return {
    x: (bbox.x1 + bbox.x2) / 2,
    y: bbox.y2,
  };
}

function isInsideRoi(point: { x: number; y: number }, roi: BBox): boolean {
  return (
    point.x >= roi.x1 &&
    point.x <= roi.x2 &&
    point.y >= roi.y1 &&
    point.y <= roi.y2
  );
}

function getLineSide(
  point: { x: number; y: number },
  line: CountingLineConfig
): -1 | 0 | 1 {
  const coord = line.orientation === 'HORIZONTAL' ? point.y : point.x;
  const delta = coord - line.position;
  if (delta <= -line.hysteresis) return -1;
  if (delta >= line.hysteresis) return 1;
  return 0;
}

function getWinningCategory(votes: Record<CattleCategory, number>): CattleCategory {
  let winner: CattleCategory = 'vaca';
  let best = -1;
  if (votes.bezerro > best) {
    best = votes.bezerro;
    winner = 'bezerro';
  }
  if (votes.vaca > best) {
    best = votes.vaca;
    winner = 'vaca';
  }
  if (votes.boi > best) {
    winner = 'boi';
  }
  return winner;
}

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    magA += va * va;
    magB += vb * vb;
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

const DEFAULT_STABLE_FRAME: StabilizationFrameResult = {
  status: 'GOOD',
  qualityScore: 1,
  reason: 'Estável',
  flowAllowed: true,
  deltaX: 0,
  deltaY: 0,
  inliers: 20,
  consecutiveGoodFrames: 5,
};

export class LineCrossingTracker {
  private sessionId = 'session_default';
  private nextTrackId = 1;
  private nextAnimalNumber = 1;
  private tracks: InternalTrack[] = [];
  private events: CrossingEvent[] = [];
  private knownAnimals: RegisteredAnimal[] = [];
  private indicators: FlowIndicators = createEmptyIndicators();

  public reset(sessionId = `sess_${Date.now()}`): void {
    this.sessionId = sessionId;
    this.nextTrackId = 1;
    this.nextAnimalNumber = 1;
    this.tracks = [];
    this.events = [];
    this.knownAnimals = [];
    this.indicators = createEmptyIndicators();
  }

  public getIndicators(): FlowIndicators {
    return {
      ...this.indicators,
      byCategory: { ...this.indicators.byCategory },
    };
  }

  public getEvents(): CrossingEvent[] {
    return [...this.events];
  }

  public getActiveTracks(): TrackedAnimal[] {
    return this.tracks
      .filter((t) => t.missedFrames === 0)
      .map((t) => ({
        id: t.id,
        animalId: t.animalId,
        identityStatus: t.identityStatus,
        bbox: t.bbox,
        referencePoint: t.referencePoint,
        category: t.category,
        score: t.score,
        crossingCount: t.crossingCount,
        lastEventType: t.lastEventType,
        missedFrames: t.missedFrames,
        age: t.age,
      }));
  }

  private resolveIdentity(
    track: InternalTrack,
    timestamp: number
  ): { animalId: string | null; status: IdentityStatus } {
    // Mesmo track retornando já possui identidade confiável
    if (track.animalId) {
      const existing = this.knownAnimals.find((a) => a.animalId === track.animalId);
      if (existing) existing.lastSeenAt = timestamp;
      return { animalId: track.animalId, status: 'MATCHED' };
    }

    const w = Math.max(0.01, track.bbox.x2 - track.bbox.x1);
    const h = Math.max(0.01, track.bbox.y2 - track.bbox.y1);
    const ratio = w / h;

    if (track.appearance && this.knownAnimals.length > 0) {
      let bestSim = 0;
      let bestAnimal: RegisteredAnimal | null = null;

      for (const candidate of this.knownAnimals) {
        if (candidate.category !== track.category) continue;
        const sim = cosineSimilarity(track.appearance, candidate.appearance);
        const ratioDiff = Math.abs(candidate.aspectRatio - ratio);
        const combined = sim - Math.min(0.15, ratioDiff * 0.08);
        if (combined > bestSim) {
          bestSim = combined;
          bestAnimal = candidate;
        }
      }

      if (bestAnimal && bestSim >= REID_MATCH_THRESHOLD) {
        bestAnimal.lastSeenAt = timestamp;
        track.animalId = bestAnimal.animalId;
        track.identityStatus = 'MATCHED';
        return { animalId: bestAnimal.animalId, status: 'MATCHED' };
      }

      if (bestSim >= REID_UNCERTAIN_THRESHOLD) {
        track.identityStatus = 'UNCERTAIN';
        this.indicators.uncertainCount += 1;
        return { animalId: null, status: 'UNCERTAIN' };
      }
    }

    // Novo indivíduo confirmado
    const newId = `BOV-${String(this.nextAnimalNumber++).padStart(3, '0')}`;
    track.animalId = newId;
    track.identityStatus = 'NEW';
    this.indicators.uniqueConfirmed += 1;

    if (track.appearance) {
      this.knownAnimals.push({
        animalId: newId,
        category: track.category,
        appearance: track.appearance,
        aspectRatio: ratio,
        lastSeenAt: timestamp,
      });
    }

    return { animalId: newId, status: 'NEW' };
  }

  public update(
    detections: readonly Detection[],
    lineConfig: CountingLineConfig,
    stabilization: StabilizationFrameResult = DEFAULT_STABLE_FRAME,
    timestamp = Date.now()
  ): TrackerUpdateResult {
    const newEvents: CrossingEvent[] = [];

    // 1. Filtra detecções dentro da ROI configurada
    const roiDets = detections.filter((d) =>
      isInsideRoi(getReferencePoint(d.bbox), lineConfig.roi)
    );

    // 2. Associação entre quadros (compensando leve movimento global da câmera quando estável)
    const pairs: Array<{ trackIdx: number; detIdx: number; affinity: number }> = [];
    const shiftX = stabilization.flowAllowed ? stabilization.deltaX : 0;
    const shiftY = stabilization.flowAllowed ? stabilization.deltaY : 0;

    for (let tIdx = 0; tIdx < this.tracks.length; tIdx++) {
      const track = this.tracks[tIdx];
      if (!track) continue;

      const predictedBox: BBox = {
        x1: track.bbox.x1 + shiftX,
        y1: track.bbox.y1 + shiftY,
        x2: track.bbox.x2 + shiftX,
        y2: track.bbox.y2 + shiftY,
      };
      const predictedRef = getReferencePoint(predictedBox);

      for (let dIdx = 0; dIdx < roiDets.length; dIdx++) {
        const det = roiDets[dIdx];
        if (!det) continue;

        const iou = computeIoU(predictedBox, det.bbox);
        const detRef = getReferencePoint(det.bbox);
        const dist = Math.hypot(
          predictedRef.x - detRef.x,
          predictedRef.y - detRef.y
        );
        const proximity = Math.max(0, 1 - dist / 0.36);

        // Combina IoU com proximidade para manter o ID mesmo a 5-10 FPS no celular
        const affinity = Math.max(iou, iou * 0.55 + proximity * 0.65);
        if (affinity >= MIN_MATCH_SCORE) {
          pairs.push({ trackIdx: tIdx, detIdx: dIdx, affinity });
        }
      }
    }

    pairs.sort((a, b) => b.affinity - a.affinity);
    const matchedTracks = new Set<number>();
    const matchedDets = new Set<number>();

    // 3. Atualiza tracks associados e avalia cruzamentos (somente se estabilização permitir!)
    for (const pair of pairs) {
      if (matchedTracks.has(pair.trackIdx) || matchedDets.has(pair.detIdx)) {
        continue;
      }
      const track = this.tracks[pair.trackIdx];
      const det = roiDets[pair.detIdx];
      if (!track || !det) continue;

      matchedTracks.add(pair.trackIdx);
      matchedDets.add(pair.detIdx);

      const newRef = getReferencePoint(det.bbox);
      track.bbox = det.bbox;
      track.referencePoint = newRef;
      track.score = det.score;
      if (det.appearance) {
        track.appearance = det.appearance;
      }
      track.missedFrames = 0;
      track.age += 1;

      track.categoryVotes[det.category] += det.score;
      track.category = getWinningCategory(track.categoryVotes);

      // REGRA DE SEGURANÇA (item 5.1): nunca gerar cruzamento durante estabilização insuficiente
      if (!stabilization.flowAllowed) {
        track.pendingSide = 0;
        track.pendingFrames = 0;
        continue;
      }

      const currentSide = getLineSide(newRef, lineConfig);
      if (currentSide === 0) {
        continue;
      }

      if (track.confirmedSide === 0) {
        track.confirmedSide = currentSide;
        track.pendingSide = 0;
        track.pendingFrames = 0;
        continue;
      }

      if (currentSide === track.confirmedSide) {
        track.pendingSide = 0;
        track.pendingFrames = 0;
        continue;
      }

      // Animal passou para o outro lado: exige persistência mínima de frames!
      if (track.pendingSide === currentSide) {
        track.pendingFrames += 1;
      } else {
        track.pendingSide = currentSide;
        track.pendingFrames = 1;
      }

      if (
        track.pendingFrames >= MIN_PERSISTENCE_FRAMES &&
        timestamp - track.lastCrossingAt >= MIN_RE_CROSS_COOLDOWN_MS
      ) {
        const direction: CrossingVector =
          track.confirmedSide === -1 && currentSide === 1
            ? 'A_TO_B'
            : 'B_TO_A';

        const eventType: FlowSemanticLabel =
          direction === 'A_TO_B'
            ? lineConfig.direction_a_label
            : lineConfig.direction_b_label;

        const identity = this.resolveIdentity(track, timestamp);

        track.confirmedSide = currentSide;
        track.pendingSide = 0;
        track.pendingFrames = 0;
        track.crossingCount += 1;
        track.lastEventType = eventType;
        track.lastCrossingAt = timestamp;

        if (eventType === 'ENTRY') {
          this.indicators.entries += 1;
          this.indicators.byCategory[track.category] += 1;
          this.indicators.byCategory.total += 1;
        } else {
          this.indicators.exits += 1;
        }
        this.indicators.totalCrossings += 1;

        const event: CrossingEvent = {
          id: `evt_${timestamp}_${track.id}_${track.crossingCount}`,
          session_id: this.sessionId,
          track_id: track.id,
          animal_id: identity.animalId,
          category: track.category,
          direction,
          event_type: eventType,
          timestamp,
          confidence: Number(track.score.toFixed(2)),
          stabilization_quality: stabilization.qualityScore,
          identity_status: identity.status,
        };

        this.events.push(event);
        newEvents.push(event);
      }
    }

    // 4. Remove tracks expirados
    const surviving: InternalTrack[] = [];
    for (let tIdx = 0; tIdx < this.tracks.length; tIdx++) {
      const track = this.tracks[tIdx];
      if (!track) continue;
      if (!matchedTracks.has(tIdx)) {
        track.missedFrames += 1;
      }
      if (track.missedFrames <= MAX_MISSED_FRAMES) {
        surviving.push(track);
      }
    }
    this.tracks = surviving;

    // 5. Cria tracks novos para detecções não casadas
    for (let dIdx = 0; dIdx < roiDets.length; dIdx++) {
      if (matchedDets.has(dIdx)) continue;
      const det = roiDets[dIdx];
      if (!det) continue;

      const ref = getReferencePoint(det.bbox);
      const side = stabilization.flowAllowed
        ? getLineSide(ref, lineConfig)
        : 0;
      const votes: Record<CattleCategory, number> = {
        bezerro: 0,
        vaca: 0,
        boi: 0,
      };
      votes[det.category] = det.score;

      this.tracks.push({
        id: this.nextTrackId++,
        animalId: null,
        identityStatus: 'NEW',
        bbox: det.bbox,
        referencePoint: ref,
        score: det.score,
        appearance: det.appearance,
        categoryVotes: votes,
        category: det.category,
        confirmedSide: side,
        pendingSide: 0,
        pendingFrames: 0,
        crossingCount: 0,
        lastEventType: null,
        lastCrossingAt: 0,
        missedFrames: 0,
        age: 1,
      });
    }

    // 6. Ocupação (opera independentemente mesmo se fluxo estiver suspenso!)
    const activeConfirmed = this.tracks.filter(
      (t) => t.missedFrames === 0 && t.age >= MIN_OCCUPANCY_AGE
    );
    this.indicators.occupancy =
      activeConfirmed.length > 0
        ? activeConfirmed.length
        : this.tracks.filter((t) => t.missedFrames === 0).length;

    return {
      tracks: this.getActiveTracks(),
      newEvents,
      indicators: this.getIndicators(),
    };
  }

  public getLegacyCounts() {
    return this.indicators.byCategory.total > 0
      ? { ...this.indicators.byCategory }
      : createEmptyCounts();
  }
}
