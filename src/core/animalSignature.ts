import type { BBox } from '../types/scanner';
import type { LetterboxTransform } from './yoloPostprocess';

/**
 * Dimensão fixa do vetor de características biométricas/visuais de cada animal:
 * - [0..35]:  3 faixas verticais × 12 bins HSV normalizados (dorso, costela, membros)
 * - [36..51]: grade 4×4 de contraste relativo (mapa espacial de manchas/pelagem)
 * - [52..59]: 4 quadrantes × 2 gradientes (textura horizontal e vertical)
 * - [60..63]: morfometria leve (aspectRatio, brilho, saturação média, contraste)
 */
export const ANIMAL_FEATURE_DIM = 64;

const HSV_START = 0;
const HSV_LEN = 36;
const PATCH_START = 36;
const PATCH_LEN = 16;
const TEX_START = 52;
const TEX_LEN = 8;
const MORPH_START = 60;

export interface ExtractedAnimalSignature {
  features: Float32Array;
  aspectRatio: number;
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

/**
 * Extrai assinatura visual/morfológica de 64 dimensões resistente a variações
 * de sol/sombra, recortando 10% interno da bounding box para reduzir ruído de fundo.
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
  const aspectRatio = Number(
    (Math.max(0.01, bbox.x2 - bbox.x1) / Math.max(0.01, bbox.y2 - bbox.y1)).toFixed(3)
  );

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

  // Passo 1: média de luminância e saturação da vaca (para normalização contra sol/sombra)
  let totalV = 0;
  let totalS = 0;
  let totalSamples = 0;

  for (let y = y1; y < y2; y += stepY) {
    for (let x = x1; x < x2; x += stepX) {
      const idx = (y * size + x) * 4;
      const r = rgba[idx] ?? 0;
      const g = rgba[idx + 1] ?? 0;
      const b = rgba[idx + 2] ?? 0;
      const [, s, v] = rgbToHsv(r, g, b);
      totalV += v;
      totalS += s;
      totalSamples++;
    }
  }

  const meanV = totalSamples > 0 ? totalV / totalSamples : 0.5;
  const meanS = totalSamples > 0 ? totalS / totalSamples : 0.2;

  // Passo 2: preenche histogramas HSV por faixa, mapa espacial 4×4 e gradientes 2×2
  const bandCounts = [0, 0, 0];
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

      // Luminosidade relativa ao brilho médio da vaca (resistente a nuvem/sombra)
      const relV = Math.max(0, Math.min(0.999, 0.5 + (v - meanV) * 1.4));
      varVSum += (v - meanV) * (v - meanV);

      const bandOffset = HSV_START + band * 12;
      // Soft-binning (interpolação linear) evita quedas bruscas quando a cor oscila na borda do bin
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

      // Gradiente local (textura de pelagem/contorno)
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

  // Normaliza histogramas HSV por faixa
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

  // Normaliza mapa espacial 4×4 de manchas/contraste
  for (let i = 0; i < PATCH_LEN; i++) {
    const cnt = cellCounts[i] ?? 0;
    features[PATCH_START + i] = cnt > 0 ? (cellLumSum[i] ?? 0) / cnt : 0.5;
  }

  // Normaliza gradientes de textura por quadrante
  for (let q = 0; q < 4; q++) {
    const cnt = quadCounts[q] ?? 0;
    features[TEX_START + q * 2] =
      cnt > 0 ? Math.min(1, ((quadGradH[q] ?? 0) / cnt) * 4) : 0;
    features[TEX_START + q * 2 + 1] =
      cnt > 0 ? Math.min(1, ((quadGradV[q] ?? 0) / cnt) * 4) : 0;
  }

  // Morfometria leve
  const stdV = totalSamples > 0 ? Math.sqrt(varVSum / totalSamples) : 0;
  features[MORPH_START] = Math.min(1, aspectRatio / 2.5);
  features[MORPH_START + 1] = meanV;
  features[MORPH_START + 2] = meanS;
  features[MORPH_START + 3] = Math.min(1, stdV * 3);

  return { features, aspectRatio };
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
 * Compara duas assinaturas de animais (64-dim) combinando cor HSV resistente a luz,
 * mapa espacial de manchas 4×4, textura e morfometria.
 * Também é retrocompatível com vetores curtos (ex.: testes unitários).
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
    const morphSim = sliceCosine(a, b, MORPH_START, 4);
    baseScore =
      hsvSim * 0.44 + patchSim * 0.32 + texSim * 0.14 + morphSim * 0.1;
  } else {
    baseScore = sliceCosine(a, b, 0, minLen);
  }

  if (aspectRatioA !== undefined && aspectRatioB !== undefined) {
    const ratioDiff = Math.abs(aspectRatioA - aspectRatioB);
    baseScore -= Math.min(0.14, ratioDiff * 0.07);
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
