import type { BBox, CattleCategory, Detection, ModelProfile } from '../types/scanner';

export interface LetterboxTransform {
  inputSize: number;
  scale: number;
  padX: number;
  padY: number;
  origWidth: number;
  origHeight: number;
}

export interface YoloDecodeOptions {
  transform: LetterboxTransform;
  confidenceThreshold: number;
  iouThreshold: number;
  classMapping?: readonly CattleCategory[];
  layout?: 'auto' | 'channels-first' | 'channels-last';
}

const DEFAULT_3CLASS_MAP: readonly CattleCategory[] = ['bezerro', 'vaca', 'boi'];
const COCO_HORSE_CLASS_INDEX = 17;
const COCO_SHEEP_CLASS_INDEX = 18;
const COCO_COW_CLASS_INDEX = 19;

export function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function computeIoU(a: BBox, b: BBox): number {
  const interX1 = Math.max(a.x1, b.x1);
  const interY1 = Math.max(a.y1, b.y1);
  const interX2 = Math.min(a.x2, b.x2);
  const interY2 = Math.min(a.y2, b.y2);

  const interW = Math.max(0, interX2 - interX1);
  const interH = Math.max(0, interY2 - interY1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1);
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
  const unionArea = areaA + areaB - interArea;

  return unionArea > 0 ? interArea / unionArea : 0;
}

export function nonMaxSuppression(
  detections: readonly Detection[],
  iouThreshold: number
): Detection[] {
  if (detections.length <= 1) return [...detections];

  const sorted = [...detections].sort((a, b) => b.score - a.score);
  const kept: Detection[] = [];

  for (const candidate of sorted) {
    let suppressed = false;
    for (const existing of kept) {
      if (computeIoU(candidate.bbox, existing.bbox) > iouThreshold) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) {
      kept.push(candidate);
    }
  }

  return kept;
}

export function inferModelProfile(numClasses: number): {
  profile: ModelProfile;
  classes: string[];
} {
  if (numClasses === 3) {
    return {
      profile: 'custom-3class',
      classes: ['bezerro', 'vaca', 'boi'],
    };
  }
  if (numClasses === 80) {
    return {
      profile: 'coco-cow',
      classes: ['cow (COCO -> vaca)'],
    };
  }
  return {
    profile: 'custom-3class',
    classes: Array.from({ length: Math.max(1, numClasses) }, (_, idx) => {
      return DEFAULT_3CLASS_MAP[idx % 3] ?? 'vaca';
    }),
  };
}

/**
 * Decodifica a saída de YOLOv8n / YOLO11n exportada para ONNX sem NMS.
 * Suporta layout padrão Ultralytics [1, 4 + nc, numAnchors] e layout transposto [1, numAnchors, 4 + nc].
 */
export function parseYoloOutput(
  outputData: Float32Array,
  dims: readonly number[],
  options: YoloDecodeOptions
): Detection[] {
  if (dims.length !== 3) {
    return [];
  }

  const d1 = dims[1] ?? 0;
  const d2 = dims[2] ?? 0;
  if (d1 <= 0 || d2 <= 0) {
    return [];
  }

  // Ultralytics padrão: d1 = 4 + nc (ex: 7 ou 84), d2 = numAnchors (ex: 8400)
  const layout = options.layout ?? 'auto';
  const isChannelsFirst =
    layout === 'channels-first'
      ? true
      : layout === 'channels-last'
        ? false
        : d1 < d2;
  const numChannels = isChannelsFirst ? d1 : d2;
  const numAnchors = isChannelsFirst ? d2 : d1;
  const numClasses = numChannels - 4;
  if (numClasses <= 0 || numAnchors <= 0) {
    return [];
  }

  const { transform, confidenceThreshold, iouThreshold } = options;
  const classMapping = options.classMapping ?? DEFAULT_3CLASS_MAP;
  const isCoco = numClasses === 80;
  const rawDetections: Detection[] = [];

  for (let i = 0; i < numAnchors; i++) {
    let bestClass = -1;
    let bestScore = confidenceThreshold;

    if (isCoco) {
      const cowScore = isChannelsFirst
        ? (outputData[(4 + COCO_COW_CLASS_INDEX) * numAnchors + i] ?? 0)
        : (outputData[i * numChannels + (4 + COCO_COW_CLASS_INDEX)] ?? 0);

      if (cowScore >= bestScore) {
        bestScore = cowScore;
        bestClass = COCO_COW_CLASS_INDEX;
      } else if (cowScore >= 0.08) {
        // Recupera gado zebuíno/bezerros quando o COCO divide probabilidade entre cow e sheep/horse
        const sheepScore = isChannelsFirst
          ? (outputData[(4 + COCO_SHEEP_CLASS_INDEX) * numAnchors + i] ?? 0)
          : (outputData[i * numChannels + (4 + COCO_SHEEP_CLASS_INDEX)] ?? 0);
        const horseScore = isChannelsFirst
          ? (outputData[(4 + COCO_HORSE_CLASS_INDEX) * numAnchors + i] ?? 0)
          : (outputData[i * numChannels + (4 + COCO_HORSE_CLASS_INDEX)] ?? 0);
        const combinedBovine = cowScore + Math.max(sheepScore, horseScore);
        if (combinedBovine >= Math.max(0.34, confidenceThreshold + 0.14)) {
          bestScore = Math.min(0.99, combinedBovine);
          bestClass = COCO_COW_CLASS_INDEX;
        }
      }
    } else {
      for (let c = 0; c < numClasses; c++) {
        const score = isChannelsFirst
          ? (outputData[(4 + c) * numAnchors + i] ?? 0)
          : (outputData[i * numChannels + (4 + c)] ?? 0);
        if (score >= bestScore) {
          bestScore = score;
          bestClass = c;
        }
      }
    }

    if (bestClass < 0) continue;

    const cx = isChannelsFirst
      ? (outputData[i] ?? 0)
      : (outputData[i * numChannels] ?? 0);
    const cy = isChannelsFirst
      ? (outputData[numAnchors + i] ?? 0)
      : (outputData[i * numChannels + 1] ?? 0);
    const w = isChannelsFirst
      ? (outputData[2 * numAnchors + i] ?? 0)
      : (outputData[i * numChannels + 2] ?? 0);
    const h = isChannelsFirst
      ? (outputData[3 * numAnchors + i] ?? 0)
      : (outputData[i * numChannels + 3] ?? 0);

    // Alguns exports normalizam cx/cy/w/h para [0..1]; outros em pixels [0..inputSize]
    const scaleFactor =
      w <= 2 && h <= 2 && cx <= 2 && cy <= 2 ? transform.inputSize : 1;

    const x1Px = (cx - w / 2) * scaleFactor;
    const y1Px = (cy - h / 2) * scaleFactor;
    const x2Px = (cx + w / 2) * scaleFactor;
    const y2Px = (cy + h / 2) * scaleFactor;

    const origX1 = (x1Px - transform.padX) / transform.scale;
    const origY1 = (y1Px - transform.padY) / transform.scale;
    const origX2 = (x2Px - transform.padX) / transform.scale;
    const origY2 = (y2Px - transform.padY) / transform.scale;

    const bbox: BBox = {
      x1: clamp01(origX1 / transform.origWidth),
      y1: clamp01(origY1 / transform.origHeight),
      x2: clamp01(origX2 / transform.origWidth),
      y2: clamp01(origY2 / transform.origHeight),
    };

    if (bbox.x2 - bbox.x1 < 0.012 || bbox.y2 - bbox.y1 < 0.012) {
      continue;
    }

    const category: CattleCategory = isCoco
      ? 'vaca'
      : (classMapping[bestClass] ?? 'vaca');

    rawDetections.push({
      bbox,
      category,
      rawLabel: isCoco ? 'cow (COCO)' : category,
      score: bestScore,
      classIndex: bestClass,
    });
  }

  return nonMaxSuppression(rawDetections, iouThreshold);
}
