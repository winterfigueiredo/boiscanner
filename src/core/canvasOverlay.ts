import {
  CATEGORY_META,
  type CountingLineConfig,
  type PasturePin,
  type StabilizationFrameResult,
  type TrackedAnimal,
} from '../types/scanner';
import { formatHornLabel, formatSizeLabel } from './animalSignature';

// Paleta Boiscanner Precision Vision
const TECH_GREEN = '#20C997';
const TECH_GREEN_FILL = 'rgba(32, 201, 151, 0.14)';
const SIGNAL_BLUE = '#2386C8';
const SIGNAL_BLUE_FILL = 'rgba(35, 134, 200, 0.16)';
const DARK_TERTIARY = '#5DB2F7';
const WARNING = '#D97706';
const WARNING_FILL = 'rgba(217, 119, 6, 0.15)';
const WARNING_BG = '#FEF3C7';
const WARNING_INK = '#78350F';
const DARK_SURFACE = 'rgba(17, 24, 21, 0.92)';

export interface MediaViewport {
  offsetX: number;
  offsetY: number;
  drawW: number;
  drawH: number;
}

/**
 * Calcula o retângulo exato onde um <video> (object-cover) ou <img> (object-contain)
 * é renderizado dentro do canvas, garantindo alinhamento pixel-a-pixel das marcações
 * em telas retrato/paisagem no celular.
 */
export function computeMediaViewport(
  containerW: number,
  containerH: number,
  mediaW: number,
  mediaH: number,
  fit: 'cover' | 'contain' = 'cover'
): MediaViewport {
  if (mediaW <= 0 || mediaH <= 0 || containerW <= 0 || containerH <= 0) {
    return { offsetX: 0, offsetY: 0, drawW: containerW, drawH: containerH };
  }

  const scale =
    fit === 'cover'
      ? Math.max(containerW / mediaW, containerH / mediaH)
      : Math.min(containerW / mediaW, containerH / mediaH);

  const drawW = mediaW * scale;
  const drawH = mediaH * scale;
  const offsetX = (containerW - drawW) / 2;
  const offsetY = (containerH - drawH) / 2;

  return { offsetX, offsetY, drawW, drawH };
}

export function drawGateOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  tracks: readonly TrackedAnimal[],
  line: CountingLineConfig,
  stabilization: StabilizationFrameResult,
  isDraggingLine: boolean,
  viewport?: MediaViewport
): void {
  ctx.clearRect(0, 0, width, height);

  const flowPaused = !stabilization.flowAllowed;
  const lineColor = flowPaused ? WARNING : TECH_GREEN;

  const labelA = line.direction_a_label === 'ENTRY' ? 'Entrada' : 'Saída';
  const labelB = line.direction_b_label === 'ENTRY' ? 'Entrada' : 'Saída';
  const colorA =
    line.direction_a_label === 'ENTRY' ? TECH_GREEN : DARK_TERTIARY;
  const colorB =
    line.direction_b_label === 'ENTRY' ? TECH_GREEN : DARK_TERTIARY;

  const pad = 16;

  ctx.save();
  if (line.orientation === 'HORIZONTAL') {
    const y = line.position * height;

    ctx.strokeStyle = lineColor;
    ctx.lineWidth = isDraggingLine ? 5 : 4;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();

    drawDirectionPill(ctx, pad + 48, Math.max(84, y - 22), `↑ ${labelB}`, colorB);
    drawDirectionPill(
      ctx,
      width - pad - 44,
      Math.min(height - 170, y + 22),
      `↓ ${labelA}`,
      colorA
    );

    if (isDraggingLine) {
      drawHandleDot(ctx, width / 2, y, lineColor);
    }
  } else {
    const x = line.position * width;
    const topY = 96;
    const botY = height - 170;

    ctx.strokeStyle = lineColor;
    ctx.lineWidth = isDraggingLine ? 5 : 4;
    ctx.beginPath();
    ctx.moveTo(x, topY);
    ctx.lineTo(x, botY);
    ctx.stroke();

    drawDirectionPill(
      ctx,
      Math.max(54, x - 52),
      topY + 24,
      `← ${labelB}`,
      colorB
    );
    drawDirectionPill(
      ctx,
      Math.min(width - 54, x + 52),
      topY + 24,
      `${labelA} →`,
      colorA
    );

    if (isDraggingLine) {
      drawHandleDot(ctx, x, (topY + botY) / 2, lineColor);
    }
  }
  ctx.restore();

  drawTrackedBoxes(
    ctx,
    width,
    height,
    tracks,
    viewport ?? { offsetX: 0, offsetY: 0, drawW: width, drawH: height }
  );
}

export function drawUniqueOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  tracks: readonly TrackedAnimal[],
  viewport?: MediaViewport
): void {
  ctx.clearRect(0, 0, width, height);
  drawTrackedBoxes(
    ctx,
    width,
    height,
    tracks,
    viewport ?? { offsetX: 0, offsetY: 0, drawW: width, drawH: height }
  );
}

function drawCornerBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
): void {
  const len = Math.max(10, Math.min(20, Math.min(w, h) * 0.25));
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  // Top-right
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + len);
  // Bottom-left
  ctx.moveTo(x, y + h - len);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + len, y + h);
  // Bottom-right
  ctx.moveTo(x + w - len, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - len);
  ctx.stroke();
  ctx.restore();
}

function drawTrackedBoxes(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  tracks: readonly TrackedAnimal[],
  viewport: MediaViewport
): void {
  for (const track of tracks) {
    const x = viewport.offsetX + track.bbox.x1 * viewport.drawW;
    const y = viewport.offsetY + track.bbox.y1 * viewport.drawH;
    const w = (track.bbox.x2 - track.bbox.x1) * viewport.drawW;
    const h = (track.bbox.y2 - track.bbox.y1) * viewport.drawH;

    // Ignora caixas totalmente fora da área visível no crop object-cover
    if (x + w < 0 || x > width || y + h < 0 || y > height) continue;

    const pct = Math.round(track.score * 100);
    const isUncertain = track.identityStatus === 'UNCERTAIN';
    const isMatched = !isUncertain && track.identityStatus === 'MATCHED';

    const boxColor = isUncertain
      ? WARNING
      : isMatched
        ? SIGNAL_BLUE
        : TECH_GREEN;
    const fillColor = isUncertain
      ? WARNING_FILL
      : isMatched
        ? SIGNAL_BLUE_FILL
        : TECH_GREEN_FILL;

    const numericId = track.animalId
      ? String(Number.parseInt(track.animalId.replace(/\D+/g, ''), 10) || track.id)
      : String(track.id);
    const categoryLabel = CATEGORY_META[track.category]?.label ?? 'Vaca';

    ctx.save();
    // Preenchimento translúcido para destacar visualmente o animal marcado
    ctx.fillStyle = fillColor;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 8);
    ctx.fill();

    // Borda principal
    ctx.strokeStyle = boxColor;
    ctx.lineWidth = 2;
    if (isUncertain) {
      ctx.setLineDash([6, 4]);
    }
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 8);
    ctx.stroke();
    ctx.setLineDash([]);

    // Cantos reforçados (retículo de marcação)
    if (!isUncertain) {
      drawCornerBrackets(ctx, x, y, w, h, boxColor);
    }

    // Marcador central numerado em cima da vaca (legível sob sol)
    const cx = Math.max(18, Math.min(width - 18, x + w / 2));
    const cy = Math.max(76, Math.min(height - 150, y + h / 2));
    ctx.fillStyle = boxColor;
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111815';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = isMatched ? '#FFFFFF' : '#002116';
    ctx.font = '700 11px "Source Code Pro", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(numericId, cx, cy + 0.5);

    // Etiqueta de identificação no topo da caixa ("Vaca #1 · 87%" ou "Vaca #1 · Re-ID")
    const tag = isUncertain
      ? `${categoryLabel} #${numericId}? · ${pct}%`
      : isMatched
        ? `${categoryLabel} #${numericId} · Re-ID`
        : `${categoryLabel} #${numericId} · ${pct}%`;

    ctx.textAlign = 'left';
    ctx.font = '700 12px "Source Code Pro", ui-monospace, monospace';
    const textW = ctx.measureText(tag).width;
    const tagH = 24;
    const tagW = textW + 14;
    const tagY = Math.max(66, Math.min(height - 170, y - tagH - 4));
    const tagX = Math.max(6, Math.min(width - tagW - 6, x));

    ctx.fillStyle = isUncertain ? WARNING_BG : DARK_SURFACE;
    ctx.beginPath();
    ctx.roundRect(tagX, tagY, tagW, tagH, 6);
    ctx.fill();

    if (!isUncertain) {
      ctx.strokeStyle = boxColor;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }

    ctx.fillStyle = isUncertain
      ? WARNING_INK
      : isMatched
        ? DARK_TERTIARY
        : TECH_GREEN;
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, tagX + 7, tagY + tagH / 2 + 0.5);

    // Sub-etiqueta compacta de características (cor, mudança de cor, porte, chifre) quando a caixa tem espaço
    if (track.traits && w >= 68) {
      const parts = [
        track.traits.coatColor,
        track.traits.colorPattern !== 'Uniforme'
          ? track.traits.colorPattern
          : null,
        formatSizeLabel(track.traits.sizeClass),
        track.traits.hornStatus !== 'indefinido'
          ? formatHornLabel(track.traits.hornStatus)
          : null,
      ].filter(Boolean);
      const subTag = parts.slice(0, 3).join(' · ');
      ctx.font = '600 10px "Instrument Sans", system-ui, sans-serif';
      const subW = ctx.measureText(subTag).width + 12;
      const subH = 18;
      const subX = Math.max(6, Math.min(width - subW - 6, x));
      const subY = Math.max(
        tagY + tagH + 2,
        Math.min(height - 154, y + h + 3)
      );

      ctx.fillStyle = DARK_SURFACE;
      ctx.beginPath();
      ctx.roundRect(subX, subY, subW, subH, 5);
      ctx.fill();
      ctx.fillStyle = '#E2EBE7';
      ctx.fillText(subTag, subX + 6, subY + subH / 2 + 0.5);
    }
    ctx.restore();
  }
}

export function drawPastureOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pins: readonly PasturePin[],
  viewport?: MediaViewport
): void {
  ctx.clearRect(0, 0, width, height);
  const vp = viewport ?? { offsetX: 0, offsetY: 0, drawW: width, drawH: height };

  pins.forEach((pin, idx) => {
    ctx.save();
    const color = pin.source === 'manual' ? SIGNAL_BLUE : TECH_GREEN;

    if (pin.bbox) {
      const x = vp.offsetX + pin.bbox.x1 * vp.drawW;
      const y = vp.offsetY + pin.bbox.y1 * vp.drawH;
      const w = (pin.bbox.x2 - pin.bbox.x1) * vp.drawW;
      const h = (pin.bbox.y2 - pin.bbox.y1) * vp.drawH;
      ctx.fillStyle = TECH_GREEN_FILL;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 8);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 8);
      ctx.stroke();
      drawCornerBrackets(ctx, x, y, w, h, color);
    }

    const cx = vp.offsetX + pin.x * vp.drawW;
    const cy = vp.offsetY + pin.y * vp.drawH;

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111815';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = pin.source === 'manual' ? '#FFFFFF' : '#002116';
    ctx.font = '700 11px "Source Code Pro", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(idx + 1), cx, cy + 0.5);

    ctx.restore();
  });
}

function drawDirectionPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  color: string
): void {
  ctx.font = '600 12px "Instrument Sans", system-ui, sans-serif';
  const w = ctx.measureText(text).width + 20;
  const h = 24;
  ctx.fillStyle = DARK_SURFACE;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, 999);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
}

function drawHandleDot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string
): void {
  ctx.fillStyle = '#123B2A';
  ctx.beginPath();
  ctx.arc(x, y, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.stroke();
}
