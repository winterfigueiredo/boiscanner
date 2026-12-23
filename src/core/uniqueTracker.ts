import {
  createEmptyCounts,
  createEmptyIndicators,
  type AnimalProfile,
  type AnimalTraits,
  type BBox,
  type CattleCategory,
  type CrossingEvent,
  type Detection,
  type FlowIndicators,
  type IdentityStatus,
  type TrackedAnimal,
} from '../types/scanner';
import {
  blendSignature,
  classifySizeByReference,
  compareAnimalSignatures,
  mergeAnimalTraits,
} from './animalSignature';
import { computeIoU } from './yoloPostprocess';

interface RegisteredAnimal {
  animalId: string;
  name?: string;
  brand?: string;
  purchaseDate?: string;
  affiliationId?: string;
  category: CattleCategory;
  /** Galeria multi-ângulo de assinaturas (até MAX_TEMPLATES_PER_ANIMAL) */
  templates: Float32Array[];
  aspectRatio: number;
  traits?: AnimalTraits;
  thumbnailDataUrl?: string;
  bestThumbScore: number;
  seenCount: number;
  firstSeenAt: number;
  lastSeenAt: number;
  lastCenter: { x: number; y: number };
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
  traits?: AnimalTraits;
  thumbnailDataUrl?: string;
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
  recordedProfilesCount: number;
}

const HIGH_SCORE_THRESHOLD = 0.22;
const IMMEDIATE_CONFIRM_SCORE = 0.5;
const MIN_CONFIRM_AGE = 2;
const MAX_LOST_FRAMES = 24;
const STAGE1_MIN_AFFINITY = 0.3;
const STAGE2_MIN_IOU = 0.2;
const STAGE2_MAX_DIST = 0.26;
const MAX_TEMPLATES_PER_ANIMAL = 5;
const NEW_TEMPLATE_NOVELTY_MAX_SIM = 0.94;
const REID_MATCH_THRESHOLD = 0.86;
const REID_UNCERTAIN_THRESHOLD = 0.8;
const REID_UNCERTAIN_WINDOW_MS = 12_000;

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

function parseAnimalNumber(animalId: string): number {
  const num = Number.parseInt(animalId.replace(/\D+/g, ''), 10);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * Rastreador multi-objeto estilo ByteTrack (2 estágios) + galeria Re-ID
 * multi-template de 64 características biométricas/visuais por animal.
 * Grava características de múltiplos ângulos de cada vaca para evitar
 * dupla contagem tanto na mesma sessão quanto ao reaparecer na câmera.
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

  public reset(
    sessionId = `sess_${Date.now()}`,
    preloadedProfiles: readonly AnimalProfile[] = []
  ): void {
    this.sessionId = sessionId;
    this.nextTrackId = 1;
    this.nextAnimalNumber = 1;
    this.tracks = [];
    this.events = [];
    this.knownAnimals = [];
    this.indicators = createEmptyIndicators();
    this.reidMatches = 0;

    if (preloadedProfiles.length > 0) {
      this.loadKnownProfiles(preloadedProfiles);
    }
  }

  /**
   * Carrega características previamente gravadas (IndexedDB) para impedir
   * que vacas já registradas sejam contadas novamente.
   */
  public loadKnownProfiles(profiles: readonly AnimalProfile[]): void {
    let maxNum = this.nextAnimalNumber - 1;
    for (const p of profiles) {
      if (this.knownAnimals.some((k) => k.animalId === p.animalId)) continue;
      const templates = p.templates
        .filter((t) => Array.isArray(t) && t.length > 0)
        .slice(0, MAX_TEMPLATES_PER_ANIMAL)
        .map((t) => new Float32Array(t));
      if (templates.length === 0) continue;

      maxNum = Math.max(maxNum, parseAnimalNumber(p.animalId));
      this.knownAnimals.push({
        animalId: p.animalId,
        name: p.name,
        brand: p.brand,
        purchaseDate: p.purchaseDate,
        affiliationId: p.affiliationId,
        category: p.category,
        templates,
        aspectRatio: p.aspectRatio || 1.2,
        traits: p.traits,
        thumbnailDataUrl: p.thumbnailDataUrl,
        bestThumbScore: p.thumbnailDataUrl ? 0.6 : 0,
        seenCount: Math.max(1, p.seenCount),
        firstSeenAt: p.firstSeenAt,
        lastSeenAt: p.lastSeenAt,
        lastCenter: { x: 0.5, y: 0.5 },
      });
    }
    this.nextAnimalNumber = Math.max(this.nextAnimalNumber, maxNum + 1);
  }

  private getLotReferenceHeight(): number | undefined {
    const heights: number[] = [];
    for (const a of this.knownAnimals) {
      if (a.traits && a.traits.relativeHeight > 0.05) {
        heights.push(a.traits.relativeHeight);
      }
    }
    for (const t of this.tracks) {
      if (t.missedFrames === 0 && t.traits && t.traits.relativeHeight > 0.05) {
        heights.push(t.traits.relativeHeight);
      }
    }
    if (heights.length < 2) return undefined;
    heights.sort((a, b) => a - b);
    return heights[Math.floor(heights.length / 2)];
  }

  public exportProfiles(): AnimalProfile[] {
    const refHeight = this.getLotReferenceHeight();
    return this.knownAnimals.map((a) => ({
      animalId: a.animalId,
      name: a.name,
      brand: a.brand,
      purchaseDate: a.purchaseDate,
      affiliationId: a.affiliationId,
      category: a.category,
      templates: a.templates.map((t) =>
        Array.from(t, (v) => Number(v.toFixed(4)))
      ),
      aspectRatio: Number(a.aspectRatio.toFixed(3)),
      traits: a.traits
        ? {
            ...a.traits,
            sizeClass: classifySizeByReference(
              a.traits.relativeHeight,
              a.traits.relativeArea,
              refHeight
            ),
          }
        : undefined,
      thumbnailDataUrl: a.thumbnailDataUrl,
      seenCount: a.seenCount,
      firstSeenAt: a.firstSeenAt,
      lastSeenAt: a.lastSeenAt,
    }));
  }

  public getKnownCount(): number {
    return this.knownAnimals.length;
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
    const refHeight = this.getLotReferenceHeight();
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
        traits: t.traits
          ? {
              ...t.traits,
              sizeClass: classifySizeByReference(
                t.traits.relativeHeight,
                t.traits.relativeArea,
                refHeight
              ),
            }
          : undefined,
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

  private scoreAgainstAnimal(
    appearance: Float32Array,
    aspectRatio: number,
    candidate: RegisteredAnimal
  ): { bestSim: number; bestTemplateIdx: number } {
    let bestSim = 0;
    let bestTemplateIdx = 0;
    for (let i = 0; i < candidate.templates.length; i++) {
      const tmpl = candidate.templates[i];
      if (!tmpl) continue;
      const sim = compareAnimalSignatures(
        appearance,
        tmpl,
        aspectRatio,
        candidate.aspectRatio
      );
      if (sim > bestSim) {
        bestSim = sim;
        bestTemplateIdx = i;
      }
    }
    return { bestSim, bestTemplateIdx };
  }

  private recordTemplateObservation(
    animal: RegisteredAnimal,
    appearance: Float32Array,
    aspectRatio: number,
    score: number,
    thumbnailDataUrl: string | undefined,
    timestamp: number
  ): void {
    animal.lastSeenAt = timestamp;
    animal.aspectRatio = animal.aspectRatio * 0.8 + aspectRatio * 0.2;

    if (thumbnailDataUrl && score > animal.bestThumbScore) {
      animal.thumbnailDataUrl = thumbnailDataUrl;
      animal.bestThumbScore = score;
    }

    const { bestSim, bestTemplateIdx } = this.scoreAgainstAnimal(
      appearance,
      aspectRatio,
      animal
    );

    // Se capturou um ângulo/iluminação diferente da mesma vaca, salva como novo template
    if (
      animal.templates.length < MAX_TEMPLATES_PER_ANIMAL &&
      bestSim < NEW_TEMPLATE_NOVELTY_MAX_SIM
    ) {
      animal.templates.push(new Float32Array(appearance));
    } else if (animal.templates[bestTemplateIdx]) {
      animal.templates[bestTemplateIdx] = blendSignature(
        animal.templates[bestTemplateIdx]!,
        appearance,
        0.16
      );
    }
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
        if (candidate.category !== track.category) continue;

        const { bestSim: sim } = this.scoreAgainstAnimal(
          track.appearance,
          ratio,
          candidate
        );
        if (sim > bestSim) {
          bestSim = sim;
          bestAnimal = candidate;
        }
      }
    }

    // Caso 1: Re-identificação confirmada pela galeria de características -> NÃO conta duas vezes
    if (bestAnimal && bestSim >= REID_MATCH_THRESHOLD) {
      bestAnimal.seenCount += 1;
      bestAnimal.lastCenter = track.center;
      if (track.traits) {
        bestAnimal.traits = mergeAnimalTraits(
          bestAnimal.traits,
          track.traits,
          this.getLotReferenceHeight()
        );
        track.traits = bestAnimal.traits;
      }
      if (track.appearance) {
        this.recordTemplateObservation(
          bestAnimal,
          track.appearance,
          ratio,
          track.score,
          track.thumbnailDataUrl,
          timestamp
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

    // Caso 2: Similaridade na zona cinzenta em janela curta -> sinaliza incerto sem duplicar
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

    // Caso 3: Novo indivíduo único confirmado -> grava características na galeria e soma +1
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
      const refHeight = this.getLotReferenceHeight();
      const normalizedTraits = track.traits
        ? mergeAnimalTraits(undefined, track.traits, refHeight)
        : undefined;
      this.knownAnimals.push({
        animalId: newId,
        category: track.category,
        templates: [new Float32Array(track.appearance)],
        aspectRatio: ratio,
        traits: normalizedTraits,
        thumbnailDataUrl: track.thumbnailDataUrl,
        bestThumbScore: track.thumbnailDataUrl ? track.score : 0,
        seenCount: 1,
        firstSeenAt: timestamp,
        lastSeenAt: timestamp,
        lastCenter: track.center,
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

    track.vx = track.vx * 0.45 + rawVx * 0.55;
    track.vy = track.vy * 0.45 + rawVy * 0.55;
    track.bbox = det.bbox;
    track.center = newCenter;
    track.score = det.score;
    track.missedFrames = 0;
    track.age += 1;

    if (det.thumbnailDataUrl && det.score >= 0.4) {
      track.thumbnailDataUrl = det.thumbnailDataUrl;
    }

    if (det.appearance) {
      track.appearance = track.appearance
        ? blendSignature(track.appearance, det.appearance, 0.25)
        : new Float32Array(det.appearance);
    }

    if (det.traits) {
      track.traits = mergeAnimalTraits(
        track.traits,
        det.traits,
        this.getLotReferenceHeight()
      );
    }

    track.categoryVotes[det.category] += det.score;
    const nextCategory = getWinningCategory(track.categoryVotes);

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
        registered.lastCenter = newCenter;
        registered.category = track.category;
        if (det.traits) {
          registered.traits = mergeAnimalTraits(
            registered.traits,
            det.traits,
            this.getLotReferenceHeight()
          );
        }
        if (det.appearance && det.score >= 0.42) {
          const w = Math.max(0.01, det.bbox.x2 - det.bbox.x1);
          const h = Math.max(0.01, det.bbox.y2 - det.bbox.y1);
          this.recordTemplateObservation(
            registered,
            det.appearance,
            w / h,
            det.score,
            det.thumbnailDataUrl,
            timestamp
          );
        } else {
          registered.lastSeenAt = timestamp;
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
            ? compareAnimalSignatures(track.appearance, det.appearance)
            : 0.5;

        const affinity = Math.max(
          iou,
          iou * 0.42 + proximity * 0.34 + appSim * 0.24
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

    // Estágio 2 (ByteTrack): recupera tracks existentes usando detecções de confiança média/baixa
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

    // Incrementa missedFrames e descarta tracks antigos (mas mantém características em knownAnimals!)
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

    // Cria novos tracks para detecções de alta confiança não associadas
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
        traits: det.traits,
        thumbnailDataUrl: det.thumbnailDataUrl,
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

    this.indicators.occupancy = this.tracks.filter(
      (t) => t.missedFrames === 0
    ).length;

    return {
      tracks: this.getActiveTracks(),
      newEvents,
      indicators: this.getIndicators(),
      reidMatches: this.reidMatches,
      recordedProfilesCount: this.knownAnimals.length,
    };
  }

  public getLegacyCounts() {
    return this.indicators.byCategory.total > 0
      ? { ...this.indicators.byCategory }
      : createEmptyCounts();
  }
}
