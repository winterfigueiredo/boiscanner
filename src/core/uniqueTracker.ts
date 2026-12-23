import {
  createEmptyCounts,
  createEmptyIndicators,
  type BBox,
  type CattleCategory,
  type CrossingEvent,
  type Detection,
  type FlowIndicators,
  type IdentityStatus,
  type TrackedAnimal,
} from '../types/scanner';
import { computeIoU } from './yoloPostprocess';

interface RegisteredAnimal {
  animalId: string;
  category: CattleCategory;
  appearance: Float32Array;
  aspectRatio: number;
  lastCenter: { x: number; y: number };
  lastSeenAt: number;
}

interface InternalUniqueTrack {
  id: number;
  animalId: string | null;
  identityStatus: IdentityStatus;
  confirmed: boolean;
  bbox: BBox;
  center: { x: number; y: number };
  vx: number;
  vy: number;
  score: number;
  appearance?: Float32Array;
  categoryVotes: Record<CattleCategory, number>;
  category: CattleCategory;
  missedFrames: number;
  age: number;
}

export interface UniqueTrackerUpdateResult {
  tracks: TrackedAnimal[];
  newEvents: CrossingEvent[];
  indicators: FlowIndicators;
  reidMatches: number;
}

const HIGH_SCORE_THRESHOLD = 0.42;
const IMMEDIATE_CONFIRM_SCORE = 0.78;
const MIN_CONFIRM_AGE = 2;
const MAX_LOST_FRAMES = 22;
const STAGE1_MIN_AFFINITY = 0.34;
const STAGE2_MIN_IOU = 0.22;
const STAGE2_MAX_DIST = 0.24;
const REID_MATCH_THRESHOLD = 0.9;
const REID_UNCERTAIN_THRESHOLD = 0.84;
const REID_MEMORY_MS = 45_000;
const REID_UNCERTAIN_WINDOW_MS = 6_000;

function getBoxCenter(bbox: BBox): { x: number; y: number } {
  return {
    x: (bbox.x1 + bbox.x2) / 2,
    y: (bbox.y1 + bbox.y2) / 2,
  };
}

function getReferencePoint(bbox: BBox): { x: number; y: number } {
  return {
    x: (bbox.x1 + bbox.x2) / 2,
    y: bbox.y2,
  };
}

function getWinningCategory(
  votes: Record<CattleCategory, number>
): CattleCategory {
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

function blendAppearance(
  target: Float32Array,
  incoming: Float32Array,
  alpha = 0.18
): Float32Array {
  const len = Math.min(target.length, incoming.length);
  const out = new Float32Array(len);
  const keep = 1 - alpha;
  for (let i = 0; i < len; i++) {
    out[i] = (target[i] ?? 0) * keep + (incoming[i] ?? 0) * alpha;
  }
  return out;
}

/**
 * Rastreador multi-objeto estilo ByteTrack (2 estágios) + Re-ID espacial leve
 * para contagem direta de indivíduos únicos — sem depender de estabilização
 * visual nem de linha virtual fixa.
 */
export class UniqueCattleTracker {
  private sessionId = 'session_default';
  private nextTrackId = 1;
  private nextAnimalNumber = 1;
  private tracks: InternalUniqueTrack[] = [];
  private events: CrossingEvent[] = [];
  private knownAnimals: RegisteredAnimal[] = [];
  private indicators: FlowIndicators = createEmptyIndicators();
  private reidMatches = 0;

  public reset(sessionId = `sess_${Date.now()}`): void {
    this.sessionId = sessionId;
    this.nextTrackId = 1;
    this.nextAnimalNumber = 1;
    this.tracks = [];
    this.events = [];
    this.knownAnimals = [];
    this.indicators = createEmptyIndicators();
    this.reidMatches = 0;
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

  public getReidMatches(): number {
    return this.reidMatches;
  }

  public getActiveTracks(): TrackedAnimal[] {
    return this.tracks
      .filter((t) => t.missedFrames === 0)
      .map((t) => ({
        id: t.id,
        animalId: t.animalId,
        identityStatus: t.identityStatus,
        bbox: t.bbox,
        referencePoint: getReferencePoint(t.bbox),
        category: t.category,
        score: t.score,
        crossingCount: t.confirmed ? 1 : 0,
        lastEventType: t.confirmed ? 'ENTRY' : null,
        missedFrames: t.missedFrames,
        age: t.age,
      }));
  }

  private getActiveAnimalIds(): Set<string> {
    const ids = new Set<string>();
    for (const track of this.tracks) {
      if (track.animalId && track.missedFrames <= 2) {
        ids.add(track.animalId);
      }
    }
    return ids;
  }

  private confirmTrackIdentity(
    track: InternalUniqueTrack,
    timestamp: number
  ): CrossingEvent | null {
    if (track.confirmed) return null;

    const w = Math.max(0.01, track.bbox.x2 - track.bbox.x1);
    const h = Math.max(0.01, track.bbox.y2 - track.bbox.y1);
    const ratio = w / h;
    const activeIds = this.getActiveAnimalIds();

    let bestSim = 0;
    let bestAnimal: RegisteredAnimal | null = null;

    if (track.appearance && this.knownAnimals.length > 0) {
      for (const candidate of this.knownAnimals) {
        if (activeIds.has(candidate.animalId)) continue;
        if (timestamp - candidate.lastSeenAt > REID_MEMORY_MS) continue;
        if (candidate.category !== track.category) continue;

        const sim = cosineSimilarity(track.appearance, candidate.appearance);
        const ratioDiff = Math.abs(candidate.aspectRatio - ratio);
        const combined = sim - Math.min(0.12, ratioDiff * 0.06);

        if (combined > bestSim) {
          bestSim = combined;
          bestAnimal = candidate;
        }
      }
    }

    // Caso 1: Re-identificação confirmada (animal já contado antes -> não soma duplicado)
    if (bestAnimal && bestSim >= REID_MATCH_THRESHOLD) {
      bestAnimal.lastSeenAt = timestamp;
      bestAnimal.lastCenter = track.center;
      if (track.appearance) {
        bestAnimal.appearance = blendAppearance(
          bestAnimal.appearance,
          track.appearance
        );
      }
      track.animalId = bestAnimal.animalId;
      track.identityStatus = 'MATCHED';
      track.confirmed = true;
      this.reidMatches += 1;

      const event: CrossingEvent = {
        id: `reid_${timestamp}_${track.id}`,
        session_id: this.sessionId,
        track_id: track.id,
        animal_id: bestAnimal.animalId,
        category: track.category,
        direction: 'A_TO_B',
        event_type: 'ENTRY',
        timestamp,
        confidence: Number(track.score.toFixed(2)),
        stabilization_quality: 1,
        identity_status: 'MATCHED',
      };
      this.events.push(event);
      return event;
    }

    // Caso 2: Similaridade na zona cinzenta em janela curta -> marca incerto sem duplicar
    if (
      bestAnimal &&
      bestSim >= REID_UNCERTAIN_THRESHOLD &&
      timestamp - bestAnimal.lastSeenAt <= REID_UNCERTAIN_WINDOW_MS
    ) {
      track.animalId = null;
      track.identityStatus = 'UNCERTAIN';
      track.confirmed = true;
      this.indicators.uncertainCount += 1;

      const event: CrossingEvent = {
        id: `unc_${timestamp}_${track.id}`,
        session_id: this.sessionId,
        track_id: track.id,
        animal_id: null,
        category: track.category,
        direction: 'A_TO_B',
        event_type: 'ENTRY',
        timestamp,
        confidence: Number(track.score.toFixed(2)),
        stabilization_quality: 1,
        identity_status: 'UNCERTAIN',
      };
      this.events.push(event);
      return event;
    }

    // Caso 3: Novo indivíduo único confirmado (+1 na contagem!)
    const newId = `BOV-${String(this.nextAnimalNumber++).padStart(3, '0')}`;
    track.animalId = newId;
    track.identityStatus = 'NEW';
    track.confirmed = true;

    this.indicators.uniqueConfirmed += 1;
    this.indicators.entries += 1;
    this.indicators.totalCrossings += 1;
    this.indicators.byCategory[track.category] += 1;
    this.indicators.byCategory.total += 1;

    if (track.appearance) {
      this.knownAnimals.push({
        animalId: newId,
        category: track.category,
        appearance: new Float32Array(track.appearance),
        aspectRatio: ratio,
        lastCenter: track.center,
        lastSeenAt: timestamp,
      });
    }

    const event: CrossingEvent = {
      id: `uniq_${timestamp}_${track.id}`,
      session_id: this.sessionId,
      track_id: track.id,
      animal_id: newId,
      category: track.category,
      direction: 'A_TO_B',
      event_type: 'ENTRY',
      timestamp,
      confidence: Number(track.score.toFixed(2)),
      stabilization_quality: 1,
      identity_status: 'NEW',
    };
    this.events.push(event);
    return event;
  }

  private applyMatchedDetection(
    track: InternalUniqueTrack,
    det: Detection,
    timestamp: number
  ): void {
    const newCenter = getBoxCenter(det.bbox);
    const step = Math.max(1, track.missedFrames + 1);
    const rawVx = (newCenter.x - track.center.x) / step;
    const rawVy = (newCenter.y - track.center.y) / step;

    // Suavização exponencial da velocidade para predição robusta com câmera na mão
    track.vx = track.vx * 0.45 + rawVx * 0.55;
    track.vy = track.vy * 0.45 + rawVy * 0.55;
    track.bbox = det.bbox;
    track.center = newCenter;
    track.score = det.score;
    track.missedFrames = 0;
    track.age += 1;

    if (det.appearance) {
      track.appearance = track.appearance
        ? blendAppearance(track.appearance, det.appearance, 0.25)
        : new Float32Array(det.appearance);
    }

    track.categoryVotes[det.category] += det.score;
    const nextCategory = getWinningCategory(track.categoryVotes);

    // Se categoria mudou após confirmação de indivíduo único, mantém contagem coerente
    if (
      track.confirmed &&
      track.identityStatus === 'NEW' &&
      nextCategory !== track.category
    ) {
      if (this.indicators.byCategory[track.category] > 0) {
        this.indicators.byCategory[track.category] -= 1;
        this.indicators.byCategory[nextCategory] += 1;
      }
    }
    track.category = nextCategory;

    if (track.animalId) {
      const registered = this.knownAnimals.find(
        (a) => a.animalId === track.animalId
      );
      if (registered) {
        registered.lastSeenAt = timestamp;
        registered.lastCenter = newCenter;
        registered.category = track.category;
        if (det.appearance && det.score >= 0.55) {
          registered.appearance = blendAppearance(
            registered.appearance,
            det.appearance,
            0.15
          );
        }
      }
    }
  }

  public update(
    detections: readonly Detection[],
    timestamp = Date.now()
  ): UniqueTrackerUpdateResult {
    const newEvents: CrossingEvent[] = [];

    const highDets: Detection[] = [];
    const lowDets: Detection[] = [];
    for (const det of detections) {
      if (det.score >= HIGH_SCORE_THRESHOLD) {
        highDets.push(det);
      } else {
        lowDets.push(det);
      }
    }

    const matchedTracks = new Set<number>();
    const matchedHigh = new Set<number>();

    // Estágio 1 (ByteTrack): associa detecções de alta confiança a tracks ativos/recentes
    const stage1Pairs: Array<{
      trackIdx: number;
      detIdx: number;
      affinity: number;
    }> = [];

    for (let tIdx = 0; tIdx < this.tracks.length; tIdx++) {
      const track = this.tracks[tIdx];
      if (!track) continue;

      const damp = Math.pow(0.7, track.missedFrames);
      const dx = track.vx * damp;
      const dy = track.vy * damp;
      const predictedBox: BBox = {
        x1: track.bbox.x1 + dx,
        y1: track.bbox.y1 + dy,
        x2: track.bbox.x2 + dx,
        y2: track.bbox.y2 + dy,
      };
      const predictedCenter = getBoxCenter(predictedBox);

      for (let dIdx = 0; dIdx < highDets.length; dIdx++) {
        const det = highDets[dIdx];
        if (!det) continue;

        const detCenter = getBoxCenter(det.bbox);
        const dist = Math.hypot(
          predictedCenter.x - detCenter.x,
          predictedCenter.y - detCenter.y
        );
        if (dist > 0.44) continue;

        const iou = computeIoU(predictedBox, det.bbox);
        const proximity = Math.max(0, 1 - dist / 0.4);
        const appSim =
          track.appearance && det.appearance
            ? cosineSimilarity(track.appearance, det.appearance)
            : 0.5;

        const affinity = Math.max(
          iou,
          iou * 0.45 + proximity * 0.35 + appSim * 0.2
        );

        if (affinity >= STAGE1_MIN_AFFINITY) {
          stage1Pairs.push({ trackIdx: tIdx, detIdx: dIdx, affinity });
        }
      }
    }

    stage1Pairs.sort((a, b) => b.affinity - a.affinity);
    for (const pair of stage1Pairs) {
      if (matchedTracks.has(pair.trackIdx) || matchedHigh.has(pair.detIdx)) {
        continue;
      }
      const track = this.tracks[pair.trackIdx];
      const det = highDets[pair.detIdx];
      if (!track || !det) continue;

      matchedTracks.add(pair.trackIdx);
      matchedHigh.add(pair.detIdx);
      this.applyMatchedDetection(track, det, timestamp);
    }

    // Estágio 2 (ByteTrack): recupera tracks já existentes usando detecções de confiança média/baixa
    if (lowDets.length > 0) {
      const matchedLow = new Set<number>();
      const stage2Pairs: Array<{
        trackIdx: number;
        detIdx: number;
        score: number;
      }> = [];

      for (let tIdx = 0; tIdx < this.tracks.length; tIdx++) {
        if (matchedTracks.has(tIdx)) continue;
        const track = this.tracks[tIdx];
        if (!track || track.age < 2 || track.missedFrames > 6) continue;

        for (let dIdx = 0; dIdx < lowDets.length; dIdx++) {
          const det = lowDets[dIdx];
          if (!det) continue;
          const iou = computeIoU(track.bbox, det.bbox);
          const dist = Math.hypot(
            track.center.x - getBoxCenter(det.bbox).x,
            track.center.y - getBoxCenter(det.bbox).y
          );
          if (iou >= STAGE2_MIN_IOU || dist <= STAGE2_MAX_DIST) {
            stage2Pairs.push({
              trackIdx: tIdx,
              detIdx: dIdx,
              score: iou + Math.max(0, 1 - dist / STAGE2_MAX_DIST) * 0.5,
            });
          }
        }
      }

      stage2Pairs.sort((a, b) => b.score - a.score);
      for (const pair of stage2Pairs) {
        if (matchedTracks.has(pair.trackIdx) || matchedLow.has(pair.detIdx)) {
          continue;
        }
        const track = this.tracks[pair.trackIdx];
        const det = lowDets[pair.detIdx];
        if (!track || !det) continue;

        matchedTracks.add(pair.trackIdx);
        matchedLow.add(pair.detIdx);
        this.applyMatchedDetection(track, det, timestamp);
      }
    }

    // Incrementa missedFrames e descarta tracks antigos
    const surviving: InternalUniqueTrack[] = [];
    for (let tIdx = 0; tIdx < this.tracks.length; tIdx++) {
      const track = this.tracks[tIdx];
      if (!track) continue;
      if (!matchedTracks.has(tIdx)) {
        track.missedFrames += 1;
        track.vx *= 0.65;
        track.vy *= 0.65;
      }
      if (track.missedFrames <= MAX_LOST_FRAMES) {
        surviving.push(track);
      }
    }
    this.tracks = surviving;

    // Cria novos tracks apenas para detecções de alta confiança não associadas
    for (let dIdx = 0; dIdx < highDets.length; dIdx++) {
      if (matchedHigh.has(dIdx)) continue;
      const det = highDets[dIdx];
      if (!det) continue;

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
        confirmed: false,
        bbox: det.bbox,
        center: getBoxCenter(det.bbox),
        vx: 0,
        vy: 0,
        score: det.score,
        appearance: det.appearance
          ? new Float32Array(det.appearance)
          : undefined,
        categoryVotes: votes,
        category: det.category,
        missedFrames: 0,
        age: 1,
      });
    }

    // Confirma identidade dos tracks que atingiram maturidade ou alta confiança
    for (const track of this.tracks) {
      if (track.missedFrames !== 0 || track.confirmed) continue;
      if (
        track.age >= MIN_CONFIRM_AGE ||
        track.score >= IMMEDIATE_CONFIRM_SCORE
      ) {
        const evt = this.confirmTrackIdentity(track, timestamp);
        if (evt) {
          newEvents.push(evt);
        }
      }
    }

    // Ocupação = bovinos atualmente visíveis no quadro
    this.indicators.occupancy = this.tracks.filter(
      (t) => t.missedFrames === 0
    ).length;

    return {
      tracks: this.getActiveTracks(),
      newEvents,
      indicators: this.getIndicators(),
      reidMatches: this.reidMatches,
    };
  }

  public getLegacyCounts() {
    return this.indicators.byCategory.total > 0
      ? { ...this.indicators.byCategory }
      : createEmptyCounts();
  }
}
