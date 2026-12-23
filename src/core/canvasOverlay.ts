import {
  type CountingLineConfig,
  type PasturePin,
  type StabilizationFrameResult,
  type TrackedAnimal,
} from '../types/scanner';

// Paleta exata do Stitch (Boiscanner Precision Vision)
const TECH_GREEN = '#20C997';
const SIGNAL_BLUE = '#2386C8';
const DARK_TERTIARY = '#5DB2F7';
const WARNING = '#D97706';
const WARNING_BG = '#FEF3C7';
const WARNING_INK = '#78350F';
const DARK_SURFACE = 'rgba(17, 24, 21, 0.90)';

export function drawGateOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  tracks: readonly TrackedAnimal[],
  line: CountingLineConfig,
  stabilization: StabilizationFrameResult,
  isDraggingLine: boolean
): void {
  ctx.clearRect(0, 0, width, height);

  // 1. Linha virtual limpa e nítida (como em SmartCamera.html: inset-x-4, 4px sólido)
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

    // Pill acima à esquerda (Entrada) e abaixo à direita (Saída) — posição exata do Stitch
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
  drawTrackedBoxes(ctx, width, height, tracks);
}

export function drawUniqueOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  tracks: readonly TrackedAnimal[]
): void {
  ctx.clearRect(0, 0, width, height);
  drawTrackedBoxes(ctx, width, height, tracks);
}

function drawTrackedBoxes(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  tracks: readonly TrackedAnimal[]
): void {
  // Bounding Boxes discretas no estilo exato do Stitch:
  //    - Confirmado/Novo: Tech Green (#20C997) -> "#B-042 · 98%"
  //    - Re-ID (MATCHED): Signal Blue (#2386C8) -> "#B-019 · Re-ID"
  //    - Incerto (UNCERTAIN ou score < 0.65): Warning (#D97706) tracejado -> "#B-047? · 61% Incerta"
  for (const track of tracks) {
    const x = track.bbox.x1 * width;
    const y = track.bbox.y1 * height;
    const w = (track.bbox.x2 - track.bbox.x1) * width;
    const h = (track.bbox.y2 - track.bbox.y1) * height;
    const pct = Math.round(track.score * 100);

    const isUncertain =
      track.identityStatus === 'UNCERTAIN' || track.score < 0.65;
    const isMatched = !isUncertain && track.identityStatus === 'MATCHED';

    const boxColor = isUncertain
      ? WARNING
      : isMatched
        ? SIGNAL_BLUE
        : TECH_GREEN;

    ctx.save();
    ctx.strokeStyle = boxColor;
    ctx.lineWidth = 2;
    if (isUncertain) {
      ctx.setLineDash([6, 4]);
    }
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 6);
    ctx.stroke();
    ctx.setLineDash([]);

    const shortId = track.animalId
      ? `#${track.animalId.replace('BOV-', 'B-')}`
      : `#B-${String(track.id).padStart(3, '0')}`;
    const tag = isUncertain
      ? `${shortId}? · ${pct}% Incerta`
      : isMatched
        ? `${shortId} · Re-ID`
        : `${shortId} · ${pct}%`;

    ctx.font = '600 12px "Source Code Pro", ui-monospace, monospace';
    const textW = ctx.measureText(tag).width;
    const tagH = 22;
    const tagW = textW + 14;
    const tagY = Math.max(64, y - tagH - 4);
    const tagX = isUncertain
      ? Math.max(4, Math.min(width - tagW - 4, x + w - tagW))
      : Math.min(width - tagW - 4, Math.max(4, x));

    ctx.fillStyle = isUncertain ? WARNING_BG : DARK_SURFACE;
    ctx.beginPath();
    ctx.roundRect(tagX, tagY, tagW, tagH, 6);
    ctx.fill();

    if (!isUncertain) {
      ctx.strokeStyle = boxColor;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.fillStyle = isUncertain
      ? WARNING_INK
      : isMatched
        ? DARK_TERTIARY
        : TECH_GREEN;
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, tagX + 7, tagY + tagH / 2 + 0.5);
    ctx.restore();
  }
}

export function drawPastureOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pins: readonly PasturePin[]
): void {
  ctx.clearRect(0, 0, width, height);

  pins.forEach((pin, idx) => {
    ctx.save();
    const color = pin.source === 'manual' ? SIGNAL_BLUE : TECH_GREEN;

    if (pin.bbox) {
      const x = pin.bbox.x1 * width;
      const y = pin.bbox.y1 * height;
      const w = (pin.bbox.x2 - pin.bbox.x1) * width;
      const h = (pin.bbox.y2 - pin.bbox.y1) * height;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 6);
      ctx.stroke();
    }

    const cx = pin.x * width;
    const cy = pin.y * height;

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111815';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#002116';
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
