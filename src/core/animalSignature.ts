import type {
  AnimalSizeClass,
  AnimalTraits,
  BBox,
  HornStatus,
} from '../types/scanner';
import type { LetterboxTransform } from './yoloPostprocess';

/**
 * Dimensão fixa do vetor de características biométricas/visuais de cada animal (72 dims):
 * - [0..35]:  3 faixas verticais × 12 bins HSV normalizados (cor da pelagem)
 * - [36..51]: grade 4×4 de contraste relativo (mudança de coloração / manchas)
 * - [52..59]: 4 quadrantes × 2 gradientes (textura corporal)
 * - [60..63]: morfometria base (aspectRatio, brilho, saturação média, contraste)
 * - [64..71]: 8 traços discriminativos (chifre, picos cabeça esq/dir, delta dorso-ventre,
 *             delta cabeça-traseira, variação de cor, altura relativa, área relativa)
 */
export const ANIMAL_FEATURE_DIM = 72;

const HSV_START = 0;
const HSV_LEN = 36;
const PATCH_START = 36;
const PATCH_LEN = 16;
const TEX_START = 52;
const TEX_LEN = 8;
const MORPH_START = 60;
const TRAIT_START = 64;

export interface ExtractedAnimalSignature {
  features: Float32Array;
  aspectRatio: number;
  traits: AnimalTraits;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta > 1e-4) {
    if (max === rn) {
      h = ((gn - bn) / delta) % 6;
    } else if (max === gn) {
      h = (bn - rn) / delta + 2;
    } else {
      h = (rn - gn) / delta + 4;
    }
    h /= 6;
    if (h < 0) h += 1;
  }

  const s = max > 1e-4 ? delta / max : 0;
  return [h, s, max];
}

function classifyCoatColor(
  meanH: number,
  meanS: number,
  meanV: number,
  torsoBimodalRatio: number
): string {
  // Só marca "Malhada" quando o próprio torso (sem pernas/chão) tem contraste claro+escuro real
  if (torsoBimodalRatio >= 0.34) {
    return 'Malhada';
  }
  // Pelagens acromáticas (branco, cinza, preto)
  if (meanS < 0.24) {
    if (meanV >= 0.62) return 'Branca';
    if (meanV >= 0.34) return 'Cinza';
    return 'Preta';
  }
  // Tons quentes (caramelo, vermelha, marrom)
  if (meanH <= 0.16 || meanH >= 0.9) {
    if (meanV < 0.38) return 'Marrom escura';
    if (meanV >= 0.6 && meanS < 0.48) return 'Baia / Creme';
    return meanH <= 0.06 || meanH >= 0.92 ? 'Vermelha' : 'Caramelo';
  }
  if (meanV < 0.35) return 'Preta';
  return 'Cinza';
}

function classifyColorPattern(
  torsoBimodalRatio: number,
  dorsalVentralDelta: number,
  headTailDelta: number
): string {
  if (torsoBimodalRatio >= 0.34) return 'Malhada';
  if (
    torsoBimodalRatio >= 0.16 ||
    dorsalVentralDelta >= 0.22 ||
    headTailDelta >= 0.16
  ) {
    return 'Degradê';
  }
  return 'Uniforme';
}

export function classifyHornStatus(hornScore: number): HornStatus {
  if (hornScore >= 0.5) return 'com_chifre';
  if (hornScore <= 0.27) return 'mocha';
  return 'indefinido';
}

export function classifySizeByReference(
  relativeHeight: number,
  relativeArea: number,
  referenceHeight?: number
): AnimalSizeClass {
  if (referenceHeight && referenceHeight > 0.05) {
    const ratio = relativeHeight / referenceHeight;
    if (ratio < 0.74) return 'pequeno';
    if (ratio > 1.18) return 'grande';
    return 'medio';
  }
  if (relativeHeight < 0.22 || relativeArea < 0.035) return 'pequeno';
  if (relativeHeight > 0.46 || relativeArea > 0.16) return 'grande';
  return 'medio';
}

/**
 * Analisa a faixa superior esquerda e direita da caixa (onde fica o topo da cabeça)
 * procurando projeções estreitas de alto contraste compatíveis com chifres.
 */
function estimateHornSignature(
  rgba: Uint8ClampedArray,
  size: number,
  rawX1: number,
  rawY1: number,
  rawW: number,
  rawH: number,
  bodyMeanV: number
): { hornScore: number; leftPeak: number; rightPeak: number } {
  const analyzeSide = (startRatioX: number, endRatioX: number): number => {
    const sx1 = Math.max(1, Math.min(size - 3, Math.round(rawX1 + rawW * startRatioX)));
    const sx2 = Math.max(sx1 + 2, Math.min(size - 2, Math.round(rawX1 + rawW * endRatioX)));
    const sy1 = Math.max(1, Math.min(size - 3, Math.round(rawY1 - rawH * 0.04)));
    const sy2 = Math.max(sy1 + 2, Math.min(size - 2, Math.round(rawY1 + rawH * 0.22)));

    let sharpEdgePixels = 0;
    let totalPixels = 0;
    let peakColumnEdges = 0;

    for (let x = sx1; x < sx2; x++) {
      let colSharp = 0;
      for (let y = sy1; y < sy2; y++) {
        const idx = (y * size + x) * 4;
        const idxL = (y * size + (x - 1)) * 4;
        const idxR = (y * size + (x + 1)) * 4;
        const idxD = ((y + 1) * size + x) * 4;

        const lum = ((rgba[idx] ?? 0) * 77 + (rgba[idx + 1] ?? 0) * 150 + (rgba[idx + 2] ?? 0) * 29) >> 8;
        const lumL = ((rgba[idxL] ?? lum) * 77 + (rgba[idxL + 1] ?? lum) * 150 + (rgba[idxL + 2] ?? lum) * 29) >> 8;
        const lumR = ((rgba[idxR] ?? lum) * 77 + (rgba[idxR + 1] ?? lum) * 150 + (rgba[idxR + 2] ?? lum) * 29) >> 8;
        const lumD = ((rgba[idxD] ?? lum) * 77 + (rgba[idxD + 1] ?? lum) * 150 + (rgba[idxD + 2] ?? lum) * 29) >> 8;

        // Protrusão fina: contraste lateral forte em ambos os lados ou borda diagonal nítida
        const ridge = Math.abs(2 * lum - lumL - lumR) / 255;
        const diag = Math.abs(lum - lumD) / 255;
        const brightContrast = Math.abs(lum / 255 - bodyMeanV);

        if (ridge > 0.14 || (diag > 0.18 && brightContrast > 0.12)) {
          sharpEdgePixels++;
          colSharp++;
        }
        totalPixels++;
      }
      if (colSharp >= 2) peakColumnEdges++;
    }

    if (totalPixels === 0) return 0;
    const edgeDensity = sharpEdgePixels / totalPixels;
    const widthCols = Math.max(1, sx2 - sx1);
    const localizedRatio = peakColumnEdges / widthCols;

    // Chifre produz bordas finas e localizadas (não uma parede preenchida 100%)
    const localizationBonus =
      localizedRatio >= 0.08 && localizedRatio <= 0.55 ? 0.25 : 0;
    return Math.max(0, Math.min(1, edgeDensity * 2.2 + localizationBonus));
  };

  const leftPeak = analyzeSide(0.02, 0.34);
  const rightPeak = analyzeSide(0.66, 0.98);
  const hornScore = Number(Math.max(leftPeak, rightPeak).toFixed(3));
  return {
    hornScore,
    leftPeak: Number(leftPeak.toFixed(3)),
    rightPeak: Number(rightPeak.toFixed(3)),
  };
}

/**
 * Extrai assinatura biométrica/visual completa de 72 dimensões + rótulos
 * interpretáveis (cor, mudança de coloração, chifre e tamanho).
 */
export function extractAnimalSignature(
  rgba: Uint8ClampedArray,
  transform: LetterboxTransform,
  bbox: BBox
): ExtractedAnimalSignature {
  const features = new Float32Array(ANIMAL_FEATURE_DIM);
  const size = transform.inputSize;

  const rawX1 = bbox.x1 * transform.origWidth * transform.scale + transform.padX;
  const rawX2 = bbox.x2 * transform.origWidth * transform.scale + transform.padX;
  const rawY1 = bbox.y1 * transform.origHeight * transform.scale + transform.padY;
  const rawY2 = bbox.y2 * transform.origHeight * transform.scale + transform.padY;

  const rawW = Math.max(1, rawX2 - rawX1);
  const rawH = Math.max(1, rawY2 - rawY1);
  const normW = Math.max(0.01, bbox.x2 - bbox.x1);
  const normH = Math.max(0.01, bbox.y2 - bbox.y1);
  const aspectRatio = Number((normW / normH).toFixed(3));
  const relativeArea = Number((normW * normH).toFixed(4));
  const relativeHeight = Number(normH.toFixed(4));

  // Recorte interno de 10% para focar no corpo do animal e ignorar grama/cerca nas bordas
  const insetX = rawW * 0.1;
  const insetY = rawH * 0.1;
  const x1 = Math.max(0, Math.min(size - 2, Math.round(rawX1 + insetX)));
  const x2 = Math.max(x1 + 2, Math.min(size, Math.round(rawX2 - insetX)));
  const y1 = Math.max(0, Math.min(size - 2, Math.round(rawY1 + insetY)));
  const y2 = Math.max(y1 + 2, Math.min(size, Math.round(rawY2 - insetY)));

  const boxW = Math.max(2, x2 - x1);
  const boxH = Math.max(2, y2 - y1);
  const stepX = Math.max(1, Math.floor(boxW / 12));
  const stepY = Math.max(1, Math.floor(boxH / 12));

  // Passo 1: média de luminância, saturação e matiz no torso central (exclui terra/sombra entre pernas)
  let totalV = 0;
  let totalS = 0;
  let sumSinH = 0;
  let sumCosH = 0;
  let totalSamples = 0;
  let torsoVSum = 0;
  let torsoSSum = 0;
  let torsoSamples = 0;

  for (let y = y1; y < y2; y += stepY) {
    const relY = (y - y1) / boxH;
    const inTorsoY = relY >= 0.12 && relY <= 0.68;
    for (let x = x1; x < x2; x += stepX) {
      const relX = (x - x1) / boxW;
      const idx = (y * size + x) * 4;
      const r = rgba[idx] ?? 0;
      const g = rgba[idx + 1] ?? 0;
      const b = rgba[idx + 2] ?? 0;
      const [h, s, v] = rgbToHsv(r, g, b);
      totalV += v;
      totalS += s;
      totalSamples++;
      if (inTorsoY && relX >= 0.12 && relX <= 0.88) {
        torsoVSum += v;
        torsoSSum += s;
        const angle = h * Math.PI * 2;
        sumSinH += Math.sin(angle) * (s + 0.05);
        sumCosH += Math.cos(angle) * (s + 0.05);
        torsoSamples++;
      }
    }
  }

  const meanV = torsoSamples > 0 ? torsoVSum / torsoSamples : totalSamples > 0 ? totalV / totalSamples : 0.5;
  const meanS = torsoSamples > 0 ? torsoSSum / torsoSamples : totalSamples > 0 ? totalS / totalSamples : 0.2;
  let meanH = Math.atan2(sumSinH, sumCosH) / (Math.PI * 2);
  if (meanH < 0) meanH += 1;

  // Passo 2: preenche histogramas HSV por faixa, mapa espacial 4×4, gradientes e transições de cor
  const bandCounts = [0, 0, 0];
  const bandLumSum = [0, 0, 0];
  const bandSatSum = [0, 0, 0];
  let leftLumSum = 0;
  let leftCount = 0;
  let rightLumSum = 0;
  let rightCount = 0;
  let torsoDarkCount = 0;
  let torsoLightCount = 0;
  let torsoVarVSum = 0;

  const cellLumSum = new Float32Array(16);
  const cellCounts = new Uint16Array(16);
  const quadGradH = new Float32Array(4);
  const quadGradV = new Float32Array(4);
  const quadCounts = new Uint16Array(4);
  let varVSum = 0;

  for (let y = y1; y < y2; y += stepY) {
    const relY = (y - y1) / boxH;
    const band = Math.min(2, Math.floor(relY * 3));
    const gridRow = Math.min(3, Math.floor(relY * 4));
    const qRow = relY < 0.5 ? 0 : 1;

    for (let x = x1; x < x2; x += stepX) {
      const relX = (x - x1) / boxW;
      const gridCol = Math.min(3, Math.floor(relX * 4));
      const qCol = relX < 0.5 ? 0 : 1;

      const idx = (y * size + x) * 4;
      const r = rgba[idx] ?? 0;
      const g = rgba[idx + 1] ?? 0;
      const b = rgba[idx + 2] ?? 0;
      const [h, s, v] = rgbToHsv(r, g, b);

      const relV = Math.max(0, Math.min(0.999, 0.5 + (v - meanV) * 1.4));
      varVSum += (v - meanV) * (v - meanV);

      if (relY >= 0.12 && relY <= 0.68 && relX >= 0.12 && relX <= 0.88) {
        torsoVarVSum += (v - meanV) * (v - meanV);
        if (v < meanV - 0.18) torsoDarkCount++;
        if (v > meanV + 0.18) torsoLightCount++;
      }

      bandLumSum[band] = (bandLumSum[band] ?? 0) + v;
      bandSatSum[band] = (bandSatSum[band] ?? 0) + s;

      if (relY <= 0.7 && relX < 0.35) {
        leftLumSum += v;
        leftCount++;
      } else if (relY <= 0.7 && relX > 0.65) {
        rightLumSum += v;
        rightCount++;
      }

      const bandOffset = HSV_START + band * 12;
      const hPos = h * 6;
      const h0 = Math.floor(hPos) % 6;
      const h1 = (h0 + 1) % 6;
      const hFrac = hPos - Math.floor(hPos);
      features[bandOffset + h0] = (features[bandOffset + h0] ?? 0) + (1 - hFrac);
      features[bandOffset + h1] = (features[bandOffset + h1] ?? 0) + hFrac;

      const sPos = Math.min(2, s * 2);
      const s0 = Math.min(2, Math.floor(sPos));
      const s1 = Math.min(2, s0 + 1);
      const sFrac = sPos - s0;
      features[bandOffset + 6 + s0] =
        (features[bandOffset + 6 + s0] ?? 0) + (1 - sFrac);
      features[bandOffset + 6 + s1] =
        (features[bandOffset + 6 + s1] ?? 0) + sFrac;

      const vPos = Math.min(2, relV * 2);
      const v0 = Math.min(2, Math.floor(vPos));
      const v1 = Math.min(2, v0 + 1);
      const vFrac = vPos - v0;
      features[bandOffset + 9 + v0] =
        (features[bandOffset + 9 + v0] ?? 0) + (1 - vFrac);
      features[bandOffset + 9 + v1] =
        (features[bandOffset + 9 + v1] ?? 0) + vFrac;
      bandCounts[band] = (bandCounts[band] ?? 0) + 1;

      const cellIdx = gridRow * 4 + gridCol;
      cellLumSum[cellIdx] = (cellLumSum[cellIdx] ?? 0) + relV;
      cellCounts[cellIdx] = (cellCounts[cellIdx] ?? 0) + 1;

      const rightIdx = (y * size + Math.min(size - 1, x + 1)) * 4;
      const downIdx = (Math.min(size - 1, y + 1) * size + x) * 4;
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      const lumR =
        ((rgba[rightIdx] ?? r) * 77 +
          (rgba[rightIdx + 1] ?? g) * 150 +
          (rgba[rightIdx + 2] ?? b) * 29) >>
        8;
      const lumD =
        ((rgba[downIdx] ?? r) * 77 +
          (rgba[downIdx + 1] ?? g) * 150 +
          (rgba[downIdx + 2] ?? b) * 29) >>
        8;

      const qIdx = qRow * 2 + qCol;
      quadGradH[qIdx] = (quadGradH[qIdx] ?? 0) + Math.abs(lum - lumR) / 255;
      quadGradV[qIdx] = (quadGradV[qIdx] ?? 0) + Math.abs(lum - lumD) / 255;
      quadCounts[qIdx] = (quadCounts[qIdx] ?? 0) + 1;
    }
  }

  for (let band = 0; band < 3; band++) {
    const cnt = bandCounts[band] ?? 0;
    if (cnt > 0) {
      const inv = 1 / cnt;
      const base = HSV_START + band * 12;
      for (let i = 0; i < 12; i++) {
        features[base + i] = (features[base + i] ?? 0) * inv;
      }
    }
  }

  // Normaliza mapa espacial 4×4
  for (let i = 0; i < PATCH_LEN; i++) {
    const cnt = cellCounts[i] ?? 0;
    features[PATCH_START + i] = cnt > 0 ? (cellLumSum[i] ?? 0) / cnt : 0.5;
  }

  for (let q = 0; q < 4; q++) {
    const cnt = quadCounts[q] ?? 0;
    features[TEX_START + q * 2] =
      cnt > 0 ? Math.min(1, ((quadGradH[q] ?? 0) / cnt) * 4) : 0;
    features[TEX_START + q * 2 + 1] =
      cnt > 0 ? Math.min(1, ((quadGradV[q] ?? 0) / cnt) * 4) : 0;
  }

  // Mudança de coloração: dorso vs meio-ventre, frente vs traseira e bimodalidade de manchas no torso
  const topV = (bandCounts[0] ?? 0) > 0 ? (bandLumSum[0] ?? 0) / bandCounts[0]! : meanV;
  const midV = (bandCounts[1] ?? 0) > 0 ? (bandLumSum[1] ?? 0) / bandCounts[1]! : meanV;
  const topS = (bandCounts[0] ?? 0) > 0 ? (bandSatSum[0] ?? 0) / bandCounts[0]! : meanS;
  const midS = (bandCounts[1] ?? 0) > 0 ? (bandSatSum[1] ?? 0) / bandCounts[1]! : meanS;
  const dorsalVentralDelta = Number(
    Math.min(1, Math.abs(topV - midV) + Math.abs(topS - midS) * 0.5).toFixed(3)
  );

  const leftV = leftCount > 0 ? leftLumSum / leftCount : meanV;
  const rightV = rightCount > 0 ? rightLumSum / rightCount : meanV;
  const headTailDelta = Number(Math.min(1, Math.abs(leftV - rightV)).toFixed(3));

  const stdV = totalSamples > 0 ? Math.sqrt(varVSum / totalSamples) : 0;
  const torsoStdV = torsoSamples > 0 ? Math.sqrt(torsoVarVSum / torsoSamples) : 0;
  const bimodalMin =
    torsoSamples > 0
      ? (Math.min(torsoDarkCount, torsoLightCount) * 2) / torsoSamples
      : 0;
  const colorVariationScore = Number(
    Math.min(1, bimodalMin * 1.3 + torsoStdV * 1.6).toFixed(3)
  );

  // Chifre (região superior da cabeça)
  const horn = estimateHornSignature(rgba, size, rawX1, rawY1, rawW, rawH, meanV);

  // Morfometria base [60..63]
  features[MORPH_START] = Math.min(1, aspectRatio / 2.5);
  features[MORPH_START + 1] = meanV;
  features[MORPH_START + 2] = meanS;
  features[MORPH_START + 3] = Math.min(1, stdV * 3);

  // 8 traços discriminativos [64..71]
  features[TRAIT_START] = horn.hornScore;
  features[TRAIT_START + 1] = horn.leftPeak;
  features[TRAIT_START + 2] = horn.rightPeak;
  features[TRAIT_START + 3] = dorsalVentralDelta;
  features[TRAIT_START + 4] = headTailDelta;
  features[TRAIT_START + 5] = colorVariationScore;
  features[TRAIT_START + 6] = Math.min(1, relativeHeight);
  features[TRAIT_START + 7] = Math.min(1, relativeArea * 4);

  const traits: AnimalTraits = {
    coatColor: classifyCoatColor(meanH, meanS, meanV, colorVariationScore),
    colorPattern: classifyColorPattern(
      colorVariationScore,
      dorsalVentralDelta,
      headTailDelta
    ),
    colorVariationScore,
    dorsalVentralDelta,
    headTailDelta,
    hornStatus: classifyHornStatus(horn.hornScore),
    hornScore: horn.hornScore,
    sizeClass: classifySizeByReference(relativeHeight, relativeArea),
    relativeHeight,
    relativeArea,
  };

  return { features, aspectRatio, traits };
}

function sliceCosine(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  start: number,
  len: number
): number {
  let dot = 0;
  let magA = 0;
  let magB = 0;
  const end = Math.min(start + len, a.length, b.length);
  for (let i = start; i < end; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    magA += va * va;
    magB += vb * vb;
  }
  if (magA < 1e-8 && magB < 1e-8) return 1;
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Compara duas assinaturas de animais (72-dim) combinando:
 * - Cor da pelagem HSV (36%)
 * - Mudança de coloração / mapa espacial 4×4 (26%)
 * - Textura (12%)
 * - Traços discriminativos: chifre, transições de cor e tamanho/porte (26%)
 * Com penalidades explícitas para divergência clara de chifre ou tamanho.
 */
export function compareAnimalSignatures(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  aspectRatioA?: number,
  aspectRatioB?: number
): number {
  const minLen = Math.min(a.length, b.length);
  if (minLen === 0) return 0;

  let baseScore: number;
  if (minLen >= ANIMAL_FEATURE_DIM) {
    const hsvSim = sliceCosine(a, b, HSV_START, HSV_LEN);
    const patchSim = sliceCosine(a, b, PATCH_START, PATCH_LEN);
    const texSim = sliceCosine(a, b, TEX_START, TEX_LEN);

    // Similaridade L1 dos traços explícitos: chifre, mudança de coloração e tamanho
    const hornDiff = Math.abs((a[TRAIT_START] ?? 0) - (b[TRAIT_START] ?? 0));
    const dvDiff = Math.abs((a[TRAIT_START + 3] ?? 0) - (b[TRAIT_START + 3] ?? 0));
    const htDiff = Math.abs((a[TRAIT_START + 4] ?? 0) - (b[TRAIT_START + 4] ?? 0));
    const varDiff = Math.abs((a[TRAIT_START + 5] ?? 0) - (b[TRAIT_START + 5] ?? 0));
    const heightA = a[TRAIT_START + 6] ?? 0.3;
    const heightB = b[TRAIT_START + 6] ?? 0.3;
    const heightRelDiff =
      Math.abs(heightA - heightB) / Math.max(0.08, Math.max(heightA, heightB));

    const traitSim = Math.max(
      0,
      1 -
        (hornDiff * 0.32 +
          varDiff * 0.24 +
          dvDiff * 0.14 +
          htDiff * 0.1 +
          heightRelDiff * 0.4)
    );

    baseScore =
      hsvSim * 0.36 + patchSim * 0.26 + texSim * 0.12 + traitSim * 0.26;

    // Penalidade adicional se um animal tem chifre claro e outro é claramente mocho
    if (hornDiff > 0.32) {
      baseScore -= 0.1;
    }
    // Penalidade adicional se um animal é muito menor que o outro (ex.: bezerro vs vaca adulta)
    if (heightRelDiff > 0.32) {
      baseScore -= Math.min(0.14, (heightRelDiff - 0.3) * 0.35);
    }
  } else if (minLen >= 64) {
    const hsvSim = sliceCosine(a, b, HSV_START, HSV_LEN);
    const patchSim = sliceCosine(a, b, PATCH_START, PATCH_LEN);
    const texSim = sliceCosine(a, b, TEX_START, TEX_LEN);
    const morphSim = sliceCosine(a, b, MORPH_START, 4);
    baseScore =
      hsvSim * 0.44 + patchSim * 0.32 + texSim * 0.14 + morphSim * 0.1;
  } else {
    baseScore = sliceCosine(a, b, 0, minLen);
  }

  if (aspectRatioA !== undefined && aspectRatioB !== undefined) {
    const ratioDiff = Math.abs(aspectRatioA - aspectRatioB);
    baseScore -= Math.min(0.12, ratioDiff * 0.06);
  }

  return Math.max(0, Math.min(1, baseScore));
}

export function blendSignature(
  target: Float32Array,
  incoming: Float32Array,
  alpha = 0.2
): Float32Array {
  const len = Math.min(target.length, incoming.length);
  const out = new Float32Array(len);
  const keep = 1 - alpha;
  for (let i = 0; i < len; i++) {
    out[i] = (target[i] ?? 0) * keep + (incoming[i] ?? 0) * alpha;
  }
  return out;
}

export function mergeAnimalTraits(
  prev: AnimalTraits | undefined,
  incoming: AnimalTraits,
  referenceHeight?: number
): AnimalTraits {
  if (!prev) {
    return {
      ...incoming,
      sizeClass: classifySizeByReference(
        incoming.relativeHeight,
        incoming.relativeArea,
        referenceHeight
      ),
    };
  }
  const hornScore = Number((prev.hornScore * 0.7 + incoming.hornScore * 0.3).toFixed(3));
  const colorVariationScore = Number(
    (prev.colorVariationScore * 0.75 + incoming.colorVariationScore * 0.25).toFixed(3)
  );
  const dorsalVentralDelta = Number(
    (prev.dorsalVentralDelta * 0.75 + incoming.dorsalVentralDelta * 0.25).toFixed(3)
  );
  const headTailDelta = Number(
    (prev.headTailDelta * 0.75 + incoming.headTailDelta * 0.25).toFixed(3)
  );
  const relativeHeight = Number(
    (prev.relativeHeight * 0.7 + incoming.relativeHeight * 0.3).toFixed(4)
  );
  const relativeArea = Number(
    (prev.relativeArea * 0.7 + incoming.relativeArea * 0.3).toFixed(4)
  );

  return {
    coatColor: incoming.coatColor,
    colorPattern: classifyColorPattern(
      colorVariationScore,
      dorsalVentralDelta,
      headTailDelta
    ),
    colorVariationScore,
    dorsalVentralDelta,
    headTailDelta,
    hornStatus: classifyHornStatus(hornScore),
    hornScore,
    sizeClass: classifySizeByReference(
      relativeHeight,
      relativeArea,
      referenceHeight
    ),
    relativeHeight,
    relativeArea,
  };
}

export function formatHornLabel(status: HornStatus): string {
  if (status === 'com_chifre') return 'Com chifre';
  if (status === 'mocha') return 'Mocha';
  return 'Chifre indef.';
}

export function formatSizeLabel(size: AnimalSizeClass): string {
  if (size === 'pequeno') return 'Pequeno';
  if (size === 'grande') return 'Grande';
  return 'Médio';
}
