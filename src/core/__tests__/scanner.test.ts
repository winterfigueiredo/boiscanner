import { describe, expect, it } from 'vitest';
import { LineCrossingTracker } from '../lineTracker';
import { MotionStabilizer } from '../motionStabilizer';
import { UniqueCattleTracker } from '../uniqueTracker';
import {
  ANIMAL_FEATURE_DIM,
  compareAnimalSignatures,
  extractAnimalSignature,
} from '../animalSignature';
import { computeMediaViewport } from '../canvasOverlay';
import { parseYoloOutput, computeIoU } from '../yoloPostprocess';
import {
  createDefaultLineConfig,
  type CountingLineConfig,
  type Detection,
  type StabilizationFrameResult,
} from '../../types/scanner';
import { sanitizeCsvCell, buildSessionCsv } from '../../storage/localDb';

const GOOD_STAB: StabilizationFrameResult = {
  status: 'GOOD',
  qualityScore: 0.95,
  reason: 'Estável',
  flowAllowed: true,
  deltaX: 0,
  deltaY: 0,
  inliers: 18,
  consecutiveGoodFrames: 5,
};

const BAD_STAB: StabilizationFrameResult = {
  status: 'LOW_QUALITY',
  qualityScore: 0.2,
  reason: 'Movimento brusco da câmera',
  flowAllowed: false,
  deltaX: 0,
  deltaY: 0,
  inliers: 2,
  consecutiveGoodFrames: 0,
};

describe('yoloPostprocess', () => {
  it('calcula IoU corretamente para caixas sobrepostas e disjuntas', () => {
    const a = { x1: 0, y1: 0, x2: 0.5, y2: 0.5 };
    const b = { x1: 0, y1: 0, x2: 0.5, y2: 0.5 };
    const c = { x1: 0.6, y1: 0.6, x2: 0.9, y2: 0.9 };
    expect(computeIoU(a, b)).toBeCloseTo(1, 5);
    expect(computeIoU(a, c)).toBe(0);
  });

  it('decodifica tensor Ultralytics [1, 7, 16] para bezerro, vaca e boi com NMS', () => {
    const numAnchors = 16;
    const data = new Float32Array(7 * numAnchors);
    data[0] = 320;
    data[1] = 120;
    data[numAnchors + 0] = 320;
    data[numAnchors + 1] = 120;
    data[2 * numAnchors + 0] = 120;
    data[2 * numAnchors + 1] = 100;
    data[3 * numAnchors + 0] = 100;
    data[3 * numAnchors + 1] = 100;
    data[4 * numAnchors + 0] = 0.91;
    data[4 * numAnchors + 1] = 0.05;
    data[5 * numAnchors + 0] = 0.04;
    data[5 * numAnchors + 1] = 0.1;
    data[6 * numAnchors + 0] = 0.03;
    data[6 * numAnchors + 1] = 0.85;

    const dets = parseYoloOutput(data, [1, 7, numAnchors], {
      confidenceThreshold: 0.4,
      iouThreshold: 0.45,
      transform: {
        inputSize: 640,
        scale: 1,
        padX: 0,
        padY: 0,
        origWidth: 640,
        origHeight: 640,
      },
    });

    expect(dets).toHaveLength(2);
    expect(dets[0]?.category).toBe('bezerro');
    expect(dets[1]?.category).toBe('boi');
  });

  it('decodifica tensor COCO [1, 84, N] identificando vacas (cow=19) e ignorando pessoas/carros', () => {
    const numAnchors = 100;
    const data = new Float32Array(84 * numAnchors);
    // Anchor 0: pessoa (class 0 = 0.95) -> deve ser ignorada
    data[0] = 100;
    data[numAnchors + 0] = 100;
    data[2 * numAnchors + 0] = 80;
    data[3 * numAnchors + 0] = 160;
    data[(4 + 0) * numAnchors + 0] = 0.95;

    // Anchor 1: vaca (class 19 = 0.72) -> deve ser detectada como vaca
    data[1] = 320;
    data[numAnchors + 1] = 300;
    data[2 * numAnchors + 1] = 180;
    data[3 * numAnchors + 1] = 140;
    data[(4 + 19) * numAnchors + 1] = 0.72;

    // Anchor 2: zebuíno dividido entre cow (0.14) e sheep (0.28) -> soma 0.42 -> recuperado como vaca
    data[2] = 500;
    data[numAnchors + 2] = 320;
    data[2 * numAnchors + 2] = 120;
    data[3 * numAnchors + 2] = 100;
    data[(4 + 19) * numAnchors + 2] = 0.14;
    data[(4 + 18) * numAnchors + 2] = 0.28;

    const dets = parseYoloOutput(data, [1, 84, numAnchors], {
      confidenceThreshold: 0.18,
      iouThreshold: 0.45,
      transform: {
        inputSize: 640,
        scale: 1,
        padX: 0,
        padY: 0,
        origWidth: 640,
        origHeight: 640,
      },
    });

    expect(dets).toHaveLength(2);
    expect(dets[0]?.category).toBe('vaca');
    expect(dets[1]?.category).toBe('vaca');
  });

  it('calcula projeção object-cover e object-contain para alinhar marcações no celular', () => {
    // Celular retrato 400x800 exibindo vídeo paisagem 1280x720 com object-cover
    const cover = computeMediaViewport(400, 800, 1280, 720, 'cover');
    expect(cover.drawH).toBeCloseTo(800, 1);
    expect(cover.drawW).toBeGreaterThan(400);
    expect(cover.offsetX).toBeLessThan(0);

    // Foto paisagem 1280x720 exibida com object-contain em 400x800
    const contain = computeMediaViewport(400, 800, 1280, 720, 'contain');
    expect(contain.drawW).toBeCloseTo(400, 1);
    expect(contain.drawH).toBeCloseTo(225, 1);
    expect(contain.offsetY).toBeGreaterThan(0);
  });
});

describe('LineCrossingTracker — Especificação Linha Virtual', () => {
  const makeDetBottom = (
    cx: number,
    bottomY: number,
    category: Detection['category'] = 'vaca',
    score = 0.9
  ): Detection => ({
    bbox: {
      x1: cx - 0.08,
      y1: bottomY - 0.16,
      x2: cx + 0.08,
      y2: bottomY,
    },
    category,
    rawLabel: category,
    score,
    classIndex: category === 'bezerro' ? 0 : category === 'vaca' ? 1 : 2,
    appearance: new Float32Array([0.8, 0.1, 0.1, 0.7, 0.2, 0.1, 0.5, 0.2, 0.1, 0.2, 0.1, 0.1]),
  });

  it('exige persistência mínima, conta entrada e permite retorno sem duplicar indivíduo único', () => {
    const tracker = new LineCrossingTracker();
    tracker.reset('sess_test');
    const line: CountingLineConfig = {
      ...createDefaultLineConfig('sess_test'),
      orientation: 'HORIZONTAL',
      position: 0.5,
      direction_a_label: 'ENTRY',
      direction_b_label: 'EXIT',
      hysteresis: 0.03,
    };

    // Antes da linha
    tracker.update([makeDetBottom(0.5, 0.35, 'boi')], line, GOOD_STAB, 1000);
    tracker.update([makeDetBottom(0.5, 0.44, 'boi')], line, GOOD_STAB, 1100);
    // 1 frame do outro lado (ainda sem persistência mínima = 2)
    const f1 = tracker.update([makeDetBottom(0.5, 0.58, 'boi')], line, GOOD_STAB, 1200);
    expect(f1.newEvents).toHaveLength(0);
    // 2º frame consecutivo confirma ENTRADA (A_TO_B)
    const f2 = tracker.update([makeDetBottom(0.5, 0.62, 'boi')], line, GOOD_STAB, 1300);
    expect(f2.newEvents).toHaveLength(1);
    expect(f2.newEvents[0]?.event_type).toBe('ENTRY');
    expect(f2.newEvents[0]?.identity_status).toBe('NEW');
    expect(f2.indicators.entries).toBe(1);
    expect(f2.indicators.uniqueConfirmed).toBe(1);

    // Retorno do mesmo animal após cooldown -> gera SAÍDA (B_TO_A) mas mantém mesmo indivíduo único
    tracker.update([makeDetBottom(0.5, 0.42, 'boi')], line, GOOD_STAB, 2100);
    const back = tracker.update([makeDetBottom(0.5, 0.38, 'boi')], line, GOOD_STAB, 2200);
    expect(back.newEvents).toHaveLength(1);
    expect(back.newEvents[0]?.event_type).toBe('EXIT');
    expect(back.newEvents[0]?.identity_status).toBe('MATCHED');
    expect(back.indicators.exits).toBe(1);
    expect(back.indicators.totalCrossings).toBe(2);
    expect(back.indicators.uniqueConfirmed).toBe(1);
  });

  it('interpreta corretamente orientação VERTICAL e inversão Entrada/Saída', () => {
    const tracker = new LineCrossingTracker();
    const line: CountingLineConfig = {
      ...createDefaultLineConfig('sess_v'),
      orientation: 'VERTICAL',
      position: 0.5,
      // Invertido: Esq->Dir = EXIT, Dir->Esq = ENTRY
      direction_a_label: 'EXIT',
      direction_b_label: 'ENTRY',
      hysteresis: 0.03,
    };

    tracker.update([makeDetBottom(0.35, 0.6, 'vaca')], line, GOOD_STAB, 1000);
    tracker.update([makeDetBottom(0.58, 0.6, 'vaca')], line, GOOD_STAB, 1100);
    const res = tracker.update([makeDetBottom(0.64, 0.6, 'vaca')], line, GOOD_STAB, 1200);
    expect(res.newEvents[0]?.direction).toBe('A_TO_B');
    expect(res.newEvents[0]?.event_type).toBe('EXIT');
    expect(res.indicators.exits).toBe(1);
    expect(res.indicators.entries).toBe(0);
  });

  it('suspende fluxo quando estabilização falha e mantém Ocupação funcionando', () => {
    const tracker = new LineCrossingTracker();
    const line = createDefaultLineConfig('sess_stab');
    line.position = 0.5;

    tracker.update([makeDetBottom(0.5, 0.35, 'bezerro')], line, GOOD_STAB, 1000);
    // Estabilização falha enquanto animal cruza a linha -> NENHUM evento presumido!
    tracker.update([makeDetBottom(0.5, 0.58, 'bezerro')], line, BAD_STAB, 1100);
    const duringFail = tracker.update(
      [makeDetBottom(0.5, 0.66, 'bezerro')],
      line,
      BAD_STAB,
      1200
    );

    expect(duringFail.newEvents).toHaveLength(0);
    expect(duringFail.indicators.totalCrossings).toBe(0);
    expect(duringFail.indicators.occupancy).toBe(1);
  });
});

describe('UniqueCattleTracker — ByteTrack + Re-ID sem estabilização', () => {
  const makeSignature = (seed: number): Float32Array => {
    const arr = new Float32Array(36);
    for (let i = 0; i < 36; i++) {
      arr[i] = i % 6 === seed % 6 ? 0.9 : 0.05;
    }
    return arr;
  };

  const makeDet = (
    cx: number,
    cy: number,
    score: number,
    seed: number,
    category: Detection['category'] = 'vaca'
  ): Detection => ({
    bbox: {
      x1: cx - 0.08,
      y1: cy - 0.08,
      x2: cx + 0.08,
      y2: cy + 0.08,
    },
    category,
    rawLabel: category,
    score,
    classIndex: category === 'bezerro' ? 0 : category === 'vaca' ? 1 : 2,
    appearance: makeSignature(seed),
  });

  it('conta indivíduos únicos sem linha virtual e mantém o mesmo ID em movimento e baixa confiança (ByteTrack)', () => {
    const tracker = new UniqueCattleTracker();
    tracker.reset('sess_uniq_1');

    // Frame 1 com confiança média (aguarda 2º frame para confirmar)
    const r1 = tracker.update([makeDet(0.25, 0.4, 0.35, 1, 'boi')], 1000);
    expect(r1.indicators.uniqueConfirmed).toBe(0);
    expect(r1.indicators.occupancy).toBe(1);

    // Frame 2 confirma o indivíduo único (+1)
    const r2 = tracker.update([makeDet(0.32, 0.43, 0.4, 1, 'boi')], 1200);
    expect(r2.indicators.uniqueConfirmed).toBe(1);
    expect(r2.indicators.byCategory.boi).toBe(1);
    expect(r2.tracks[0]?.animalId).toBe('BOV-001');

    // Frame 3: queda momentânea de score (tremor/oclusão) recuperada pelo estágio 2 ByteTrack sem duplicar
    const r3 = tracker.update([makeDet(0.38, 0.46, 0.19, 1, 'boi')], 1400);
    expect(r3.indicators.uniqueConfirmed).toBe(1);
    expect(r3.tracks[0]?.animalId).toBe('BOV-001');
  });

  it('reidentifica animal que saiu de cena e voltou sem somar duplicado, mas distingue dois animais simultâneos', () => {
    const tracker = new UniqueCattleTracker();
    tracker.reset('sess_uniq_2');

    // Dois animais muito parecidos simultâneos em cena -> ambos contam como únicos distintos
    const simultaneous = tracker.update(
      [
        makeDet(0.2, 0.5, 0.88, 2, 'vaca'),
        makeDet(0.75, 0.5, 0.86, 2, 'vaca'),
      ],
      1000
    );
    expect(simultaneous.indicators.uniqueConfirmed).toBe(2);
    expect(simultaneous.indicators.occupancy).toBe(2);

    // Simula saída de cena por >22 frames (tracks expiram)
    for (let i = 1; i <= 25; i++) {
      tracker.update([], 1000 + i * 200);
    }

    // Reaparece um dos animais com a mesma assinatura -> Re-ID (MATCHED), não soma +1
    const returned = tracker.update(
      [makeDet(0.5, 0.5, 0.89, 2, 'vaca')],
      7000
    );
    expect(returned.indicators.uniqueConfirmed).toBe(2);
    expect(returned.reidMatches).toBe(1);
    expect(returned.tracks[0]?.identityStatus).toBe('MATCHED');

    // Exporta características gravadas e carrega em uma nova sessão -> mesma vaca não conta duas vezes
    const saved = tracker.exportProfiles();
    expect(saved).toHaveLength(2);

    const nextSession = new UniqueCattleTracker();
    nextSession.reset('sess_uniq_3', saved);
    const seenAgain = nextSession.update(
      [makeDet(0.45, 0.48, 0.88, 2, 'vaca')],
      9000
    );
    expect(seenAgain.indicators.uniqueConfirmed).toBe(0);
    expect(seenAgain.reidMatches).toBe(1);
    expect(seenAgain.tracks[0]?.identityStatus).toBe('MATCHED');
  });

  it('extrai 72 características (cor, mudança de coloração, chifre e tamanho) diferenciando animais distintos', () => {
    const size = 100;
    const makeImage = (
      r: number,
      g: number,
      b: number,
      opts: { topDark?: boolean; drawHorns?: boolean } = {}
    ) => {
      const rgba = new Uint8ClampedArray(size * size * 4);
      // Fundo céu/pasto escuro neutro
      for (let i = 0; i < size * size; i++) {
        rgba[i * 4] = 35;
        rgba[i * 4 + 1] = 55;
        rgba[i * 4 + 2] = 35;
        rgba[i * 4 + 3] = 255;
      }
      // Corpo do animal na região [10..90, 20..90]
      for (let y = 20; y < 90; y++) {
        for (let x = 10; x < 90; x++) {
          const idx = (y * size + x) * 4;
          const mult = opts.topDark && y < 55 ? 0.35 : 1;
          rgba[idx] = Math.min(255, Math.round(r * mult));
          rgba[idx + 1] = Math.min(255, Math.round(g * mult));
          rgba[idx + 2] = Math.min(255, Math.round(b * mult));
          rgba[idx + 3] = 255;
        }
      }
      // Chifres finos de alto contraste no topo da cabeça (lado direito [70..86, 10..24])
      if (opts.drawHorns) {
        for (let y = 10; y < 24; y++) {
          for (const hx of [74, 75, 82, 83]) {
            const idx = (y * size + hx) * 4;
            rgba[idx] = 245;
            rgba[idx + 1] = 240;
            rgba[idx + 2] = 220;
          }
        }
      }
      return rgba;
    };
    const transform = {
      inputSize: size,
      scale: 1,
      padX: 0,
      padY: 0,
      origWidth: size,
      origHeight: size,
    };
    const adultBox = { x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.9 };
    const calfBox = { x1: 0.35, y1: 0.45, x2: 0.65, y2: 0.85 };

    // Mesma vaca caramelo sob sol forte vs sombra
    const cowSun = extractAnimalSignature(makeImage(180, 100, 60), transform, adultBox);
    const cowShade = extractAnimalSignature(makeImage(120, 68, 42), transform, adultBox);
    // Outra vaca malhada com chifre
    const cowHornedSpotted = extractAnimalSignature(
      makeImage(225, 225, 230, { topDark: true, drawHorns: true }),
      transform,
      adultBox
    );
    // Bezerro pequeno com mesma cor caramelo (tamanho bem menor -> deve diferenciar)
    const smallCalf = extractAnimalSignature(
      makeImage(180, 100, 60),
      transform,
      calfBox
    );

    expect(cowSun.features).toHaveLength(ANIMAL_FEATURE_DIM);
    expect(cowHornedSpotted.traits.hornScore).toBeGreaterThan(
      cowSun.traits.hornScore
    );
    expect(cowHornedSpotted.traits.colorVariationScore).toBeGreaterThan(
      cowSun.traits.colorVariationScore
    );
    expect(smallCalf.traits.relativeHeight).toBeLessThan(
      cowSun.traits.relativeHeight
    );

    const sameCowSim = compareAnimalSignatures(
      cowSun.features,
      cowShade.features,
      cowSun.aspectRatio,
      cowShade.aspectRatio
    );
    const diffCowSim = compareAnimalSignatures(
      cowSun.features,
      cowHornedSpotted.features,
      cowSun.aspectRatio,
      cowHornedSpotted.aspectRatio
    );
    const sizeDiffSim = compareAnimalSignatures(
      cowSun.features,
      smallCalf.features,
      cowSun.aspectRatio,
      smallCalf.aspectRatio
    );

    expect(sameCowSim).toBeGreaterThan(0.88);
    expect(sameCowSim).toBeGreaterThan(diffCowSim + 0.12);
    expect(sameCowSim).toBeGreaterThan(sizeDiffSim + 0.1);
  });
});

describe('MotionStabilizer', () => {
  it('sinaliza UNAVAILABLE quando a cena não possui pontos visuais estáveis', () => {
    const stab = new MotionStabilizer();
    stab.reset('sess_flat');
    const flat1 = new Uint8Array(128 * 96).fill(120);
    const flat2 = new Uint8Array(128 * 96).fill(120);
    const res = stab.estimateGrayscaleMotion(flat1, flat2, 128, 96, [], 1000);
    expect(res.status).toBe('UNAVAILABLE');
    expect(res.flowAllowed).toBe(false);
    expect(stab.getHistory()).toHaveLength(1);
  });
});

describe('localDb CSV security & audit', () => {
  it('protege células contra CSV Injection', () => {
    expect(sanitizeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCell('Pasto Norte')).toBe('Pasto Norte');
  });

  it('gera CSV com linha virtual, indicadores e histórico de estabilização', () => {
    const cfg = createDefaultLineConfig('sess_1');
    const csv = buildSessionCsv({
      id: 'sess_1',
      mode: 'porteira',
      source: 'camera',
      lotName: 'Piquete 4',
      startedAt: 1700000000000,
      endedAt: 1700000600000,
      counts: { bezerro: 2, vaca: 3, boi: 1, total: 6 },
      indicators: {
        occupancy: 2,
        entries: 6,
        exits: 1,
        totalCrossings: 7,
        uniqueConfirmed: 6,
        uncertainCount: 0,
        byCategory: { bezerro: 2, vaca: 3, boi: 1, total: 6 },
      },
      countingLineConfig: cfg,
      events: [],
      stabilizationHistory: [
        {
          session_id: 'sess_1',
          timestamp: 1700000010000,
          status: 'LOW_QUALITY',
          quality_score: 0.3,
          reason: 'Movimento brusco',
        },
      ],
      modelName: 'boiscanner.onnx',
    });
    expect(csv).toContain('LinhaVirtual,Orientacao,HORIZONTAL');
    expect(csv).toContain('Indicadores,Entradas,6');
    expect(csv).toContain('EstabilizacaoHorarioISO,Status,Score,Motivo');
  });
});
