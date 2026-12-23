import type * as OrtTypes from 'onnxruntime-web';
import type {
  BBox,
  CattleCategory,
  Detection,
  InferenceBackend,
  ModelMetadata,
} from '../types/scanner';
import {
  inferModelProfile,
  parseYoloOutput,
  type LetterboxTransform,
} from './yoloPostprocess';

export interface InferenceResult {
  detections: Detection[];
  latencyMs: number;
}

interface SimulatedAnimal {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  category: CattleCategory;
  signature: Float32Array;
}

export class YoloOnnxEngine {
  private ort: typeof OrtTypes | null = null;
  private session: OrtTypes.InferenceSession | null = null;
  private inputName = 'images';
  private outputName = 'output0';
  private inputSize = 640;
  private metadata: ModelMetadata;
  private classMapping: readonly CattleCategory[] = ['bezerro', 'vaca', 'boi'];

  private offscreenCanvas: HTMLCanvasElement | null = null;
  private offscreenCtx: CanvasRenderingContext2D | null = null;
  private tensorBuffer: Float32Array | null = null;

  private simAnimals: SimulatedAnimal[] = [];
  private simLastTime = 0;

  constructor() {
    this.metadata = {
      id: 'simulator',
      name: 'Simulador de Validação',
      sizeBytes: 0,
      inputSize: 640,
      profile: 'simulator',
      classes: ['bezerro', 'vaca', 'boi'],
      backend: 'simulator',
      loadedAt: Date.now(),
    };
    this.resetSimulation();
  }

  public getMetadata(): ModelMetadata {
    return { ...this.metadata };
  }

  public isRealModelLoaded(): boolean {
    return this.session !== null && this.metadata.profile !== 'simulator';
  }

  public setClassMapping(mapping: readonly CattleCategory[]): void {
    if (mapping.length === 3) {
      this.classMapping = [...mapping];
      if (this.metadata.profile === 'custom-3class') {
        this.metadata = { ...this.metadata, classes: [...mapping] };
      }
    }
  }

  public resetSimulation(): void {
    this.simLastTime = performance.now();
    this.simAnimals = [
      {
        x: 0.22,
        y: 0.14,
        w: 0.18,
        h: 0.15,
        vx: 0.008,
        vy: 0.11,
        category: 'vaca',
        signature: new Float32Array([0.8, 0.2, 0.1, 0.7, 0.2, 0.1, 0.6, 0.3, 0.1, 0.2, 0.1, 0.1]),
      },
      {
        x: 0.54,
        y: 0.04,
        w: 0.13,
        h: 0.11,
        vx: -0.004,
        vy: 0.13,
        category: 'bezerro',
        signature: new Float32Array([0.2, 0.7, 0.1, 0.2, 0.6, 0.2, 0.2, 0.5, 0.3, 0.1, 0.3, 0.2]),
      },
      {
        x: 0.72,
        y: -0.14,
        w: 0.21,
        h: 0.17,
        vx: -0.008,
        vy: 0.095,
        category: 'boi',
        signature: new Float32Array([0.1, 0.2, 0.8, 0.1, 0.2, 0.7, 0.1, 0.1, 0.6, 0.2, 0.2, 0.5]),
      },
    ];
  }

  public unloadToSimulator(): ModelMetadata {
    this.session = null;
    this.metadata = {
      id: 'simulator',
      name: 'Simulador de Validação',
      sizeBytes: 0,
      inputSize: 640,
      profile: 'simulator',
      classes: ['bezerro', 'vaca', 'boi'],
      backend: 'simulator',
      loadedAt: Date.now(),
    };
    this.resetSimulation();
    return this.getMetadata();
  }

  public async loadFromBuffer(
    buffer: ArrayBuffer,
    modelName: string
  ): Promise<ModelMetadata> {
    if (!this.ort) {
      const ortModule = (await import(
        'onnxruntime-web/wasm'
      )) as unknown as typeof OrtTypes;
      // Usa binários locais servidos de /ort/ (compatível com Cloudflare Pages <25 MiB, Android e iOS)
      ortModule.env.wasm.wasmPaths = `${window.location.origin}/ort/`;
      ortModule.env.wasm.numThreads = 1;
      ortModule.env.wasm.simd = true;
      this.ort = ortModule;
    }

    const ort = this.ort;
    const modelBytes = new Uint8Array(buffer);
    const backend: InferenceBackend = 'wasm';
    const session = await ort.InferenceSession.create(modelBytes, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });

    this.session = session;
    this.inputName = session.inputNames[0] ?? 'images';
    this.outputName = session.outputNames[0] ?? 'output0';

    let detectedSize = 640;
    const inputMeta = (
      session as unknown as {
        inputMetadata?: Array<{ shape?: Array<number | string> }>;
      }
    ).inputMetadata?.[0];
    const shapeH = inputMeta?.shape?.[2];
    if (typeof shapeH === 'number' && shapeH >= 160 && shapeH <= 1280) {
      detectedSize = shapeH;
    }
    this.inputSize = detectedSize;
    this.prepareBuffers(detectedSize);

    // Dry-run rápido para detectar número de classes (3 customizado vs 80 COCO)
    const dummyTensor = new ort.Tensor(
      'float32',
      new Float32Array(3 * detectedSize * detectedSize),
      [1, 3, detectedSize, detectedSize]
    );
    const warmupOut = await session.run({ [this.inputName]: dummyTensor });
    const outTensor = warmupOut[this.outputName];
    const dims = outTensor?.dims ?? [1, 7, 8400];
    const d1 = dims[1] ?? 7;
    const d2 = dims[2] ?? 8400;
    const channels = Math.min(d1, d2);
    const numClasses = Math.max(1, channels - 4);
    const inferred = inferModelProfile(numClasses);

    this.metadata = {
      id: `onnx_${Date.now()}`,
      name: modelName,
      sizeBytes: buffer.byteLength,
      inputSize: detectedSize,
      profile: inferred.profile,
      classes:
        inferred.profile === 'custom-3class'
          ? [...this.classMapping]
          : inferred.classes,
      backend,
      loadedAt: Date.now(),
    };

    return this.getMetadata();
  }

  private prepareBuffers(size: number): void {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.offscreenCanvas = canvas;
    this.offscreenCtx = ctx;
    this.tensorBuffer = new Float32Array(3 * size * size);
  }

  private preprocess(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
  ): { transform: LetterboxTransform; rgba: Uint8ClampedArray } | null {
    const size = this.inputSize;
    if (!this.offscreenCanvas || !this.offscreenCtx || !this.tensorBuffer) {
      this.prepareBuffers(size);
    }
    const ctx = this.offscreenCtx;
    const buffer = this.tensorBuffer;
    if (!ctx || !buffer) return null;

    const origWidth =
      source instanceof HTMLVideoElement
        ? source.videoWidth
        : source instanceof HTMLImageElement
          ? source.naturalWidth
          : source.width;
    const origHeight =
      source instanceof HTMLVideoElement
        ? source.videoHeight
        : source instanceof HTMLImageElement
          ? source.naturalHeight
          : source.height;

    if (origWidth <= 0 || origHeight <= 0) return null;

    const scale = Math.min(size / origWidth, size / origHeight);
    const scaledW = Math.round(origWidth * scale);
    const scaledH = Math.round(origHeight * scale);
    const padX = Math.floor((size - scaledW) / 2);
    const padY = Math.floor((size - scaledH) / 2);

    ctx.fillStyle = '#727272';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(
      source,
      0,
      0,
      origWidth,
      origHeight,
      padX,
      padY,
      scaledW,
      scaledH
    );

    const imageData = ctx.getImageData(0, 0, size, size).data;
    const area = size * size;
    const inv255 = 1 / 255;

    for (let i = 0; i < area; i++) {
      const base = i * 4;
      buffer[i] = (imageData[base] ?? 0) * inv255;
      buffer[area + i] = (imageData[base + 1] ?? 0) * inv255;
      buffer[2 * area + i] = (imageData[base + 2] ?? 0) * inv255;
    }

    return {
      transform: {
        inputSize: size,
        scale,
        padX,
        padY,
        origWidth,
        origHeight,
      },
      rgba: imageData,
    };
  }

  /**
   * Extrai assinatura espacial de cor em 3 faixas verticais (3 × 12 = 36 bins RGB:
   * dorso, costela e membros) para Re-ID robusta de indivíduos únicos sem estabilização.
   */
  private extractAppearance(
    rgba: Uint8ClampedArray,
    transform: LetterboxTransform,
    bbox: BBox
  ): Float32Array {
    const hist = new Float32Array(36);
    const size = transform.inputSize;

    // Converte bbox normalizada [0..1] para coordenadas do canvas letterbox
    const x1 = Math.max(
      0,
      Math.min(
        size - 1,
        Math.round(bbox.x1 * transform.origWidth * transform.scale + transform.padX)
      )
    );
    const x2 = Math.max(
      x1 + 1,
      Math.min(
        size,
        Math.round(bbox.x2 * transform.origWidth * transform.scale + transform.padX)
      )
    );
    const y1 = Math.max(
      0,
      Math.min(
        size - 1,
        Math.round(bbox.y1 * transform.origHeight * transform.scale + transform.padY)
      )
    );
    const y2 = Math.max(
      y1 + 1,
      Math.min(
        size,
        Math.round(bbox.y2 * transform.origHeight * transform.scale + transform.padY)
      )
    );

    const boxH = Math.max(1, y2 - y1);
    const stepX = Math.max(1, Math.floor((x2 - x1) / 8));
    const stepY = Math.max(1, Math.floor(boxH / 9));
    const bandSamples = [0, 0, 0];

    for (let y = y1; y < y2; y += stepY) {
      const band = Math.min(2, Math.floor(((y - y1) * 3) / boxH));
      const bandOffset = band * 12;
      for (let x = x1; x < x2; x += stepX) {
        const idx = (y * size + x) * 4;
        const r = rgba[idx] ?? 0;
        const g = rgba[idx + 1] ?? 0;
        const b = rgba[idx + 2] ?? 0;
        const rBin = bandOffset + Math.min(3, r >> 6);
        const gBin = bandOffset + 4 + Math.min(3, g >> 6);
        const bBin = bandOffset + 8 + Math.min(3, b >> 6);
        hist[rBin] = (hist[rBin] ?? 0) + 1;
        hist[gBin] = (hist[gBin] ?? 0) + 1;
        hist[bBin] = (hist[bBin] ?? 0) + 1;
        bandSamples[band] = (bandSamples[band] ?? 0) + 1;
      }
    }

    for (let band = 0; band < 3; band++) {
      const samples = bandSamples[band] ?? 0;
      if (samples > 0) {
        const inv = 1 / samples;
        const base = band * 12;
        for (let i = 0; i < 12; i++) {
          hist[base + i] = (hist[base + i] ?? 0) * inv;
        }
      }
    }
    return hist;
  }

  public async detect(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null,
    confidenceThreshold: number,
    mode: 'porteira' | 'pasto' = 'porteira'
  ): Promise<InferenceResult> {
    const start = performance.now();

    // Modo Demo explícito (source === null) usa simulação; câmera/vídeo/foto reais aguardam o modelo ONNX carregar
    if (!source) {
      return this.runSimulation(mode, start);
    }

    if (!this.session || !this.ort) {
      return { detections: [], latencyMs: performance.now() - start };
    }

    const pre = this.preprocess(source);
    if (!pre || !this.tensorBuffer) {
      return { detections: [], latencyMs: performance.now() - start };
    }

    const inputTensor = new this.ort.Tensor(
      'float32',
      this.tensorBuffer,
      [1, 3, this.inputSize, this.inputSize]
    );

    const results = await this.session.run({ [this.inputName]: inputTensor });
    const output = results[this.outputName];
    if (!output) {
      return { detections: [], latencyMs: performance.now() - start };
    }

    const detections = parseYoloOutput(
      output.data as Float32Array,
      output.dims,
      {
        transform: pre.transform,
        confidenceThreshold,
        iouThreshold: 0.45,
        classMapping: this.classMapping,
      }
    );

    for (const det of detections) {
      det.appearance = this.extractAppearance(pre.rgba, pre.transform, det.bbox);
    }

    return {
      detections,
      latencyMs: performance.now() - start,
    };
  }

  private runSimulation(
    mode: 'porteira' | 'pasto',
    startMs: number
  ): InferenceResult {
    if (mode === 'pasto') {
      const pastureMock: Detection[] = [
        {
          bbox: { x1: 0.12, y1: 0.44, x2: 0.27, y2: 0.62 },
          category: 'vaca',
          rawLabel: 'vaca (sim)',
          score: 0.91,
          classIndex: 1,
        },
        {
          bbox: { x1: 0.3, y1: 0.51, x2: 0.41, y2: 0.65 },
          category: 'bezerro',
          rawLabel: 'bezerro (sim)',
          score: 0.87,
          classIndex: 0,
        },
        {
          bbox: { x1: 0.54, y1: 0.39, x2: 0.74, y2: 0.6 },
          category: 'boi',
          rawLabel: 'boi (sim)',
          score: 0.94,
          classIndex: 2,
        },
        {
          bbox: { x1: 0.75, y1: 0.48, x2: 0.9, y2: 0.66 },
          category: 'vaca',
          rawLabel: 'vaca (sim)',
          score: 0.86,
          classIndex: 1,
        },
      ];
      return { detections: pastureMock, latencyMs: performance.now() - startMs };
    }

    const now = performance.now();
    const dt = Math.min(0.12, Math.max(0.016, (now - this.simLastTime) / 1000));
    this.simLastTime = now;

    const categories: readonly CattleCategory[] = ['bezerro', 'vaca', 'boi'];
    const detections: Detection[] = [];

    for (const animal of this.simAnimals) {
      animal.x += animal.vx * dt;
      animal.y += animal.vy * dt;

      if (animal.y > 1.04) {
        animal.y = -0.14;
        animal.x = 0.15 + Math.random() * 0.6;
        animal.category =
          categories[Math.floor(Math.random() * categories.length)] ?? 'vaca';
        animal.signature = new Float32Array(
          Array.from({ length: 12 }, () => Math.random())
        );
      }

      if (animal.x < 0.08 || animal.x + animal.w > 0.92) {
        animal.vx *= -1;
      }

      if (animal.y + animal.h > 0.05 && animal.y < 0.95) {
        detections.push({
          bbox: {
            x1: Math.max(0.02, animal.x),
            y1: Math.max(0.02, animal.y),
            x2: Math.min(0.98, animal.x + animal.w),
            y2: Math.min(0.98, animal.y + animal.h),
          },
          category: animal.category,
          rawLabel: `${animal.category} (sim)`,
          score: 0.89,
          classIndex:
            animal.category === 'bezerro'
              ? 0
              : animal.category === 'vaca'
                ? 1
                : 2,
          appearance: animal.signature,
        });
      }
    }

    return {
      detections,
      latencyMs: performance.now() - startMs,
    };
  }
}
