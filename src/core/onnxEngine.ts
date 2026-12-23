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
import { extractAnimalSignature } from './animalSignature';

export interface InferenceResult {
  detections: Detection[];
  latencyMs: number;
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
  private thumbCanvas: HTMLCanvasElement | null = null;
  private thumbCtx: CanvasRenderingContext2D | null = null;
  private tensorBuffer: Float32Array | null = null;

  constructor() {
    this.metadata = {
      id: 'unloaded',
      name: 'Carregando modelo...',
      sizeBytes: 0,
      inputSize: 640,
      profile: 'unloaded',
      classes: [],
      backend: 'none',
      loadedAt: 0,
    };
  }

  public getMetadata(): ModelMetadata {
    return { ...this.metadata };
  }

  public isRealModelLoaded(): boolean {
    return this.session !== null && this.metadata.profile !== 'unloaded';
  }

  public setClassMapping(mapping: readonly CattleCategory[]): void {
    if (mapping.length === 3) {
      this.classMapping = [...mapping];
      if (this.metadata.profile === 'custom-3class') {
        this.metadata = { ...this.metadata, classes: [...mapping] };
      }
    }
  }

  public unload(): ModelMetadata {
    this.session = null;
    this.metadata = {
      id: 'unloaded',
      name: 'Modelo não carregado',
      sizeBytes: 0,
      inputSize: 640,
      profile: 'unloaded',
      classes: [],
      backend: 'none',
      loadedAt: 0,
    };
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
   * Gera miniatura JPEG compacta (96×72) do animal detectado para registro visual
   * junto às características biométricas/visuais gravadas.
   */
  private cropThumbnail(
    transform: LetterboxTransform,
    bbox: BBox
  ): string | undefined {
    if (!this.offscreenCanvas) return undefined;
    if (!this.thumbCanvas || !this.thumbCtx) {
      const tc = document.createElement('canvas');
      tc.width = 96;
      tc.height = 72;
      this.thumbCanvas = tc;
      this.thumbCtx = tc.getContext('2d');
    }
    const ctx = this.thumbCtx;
    if (!ctx || !this.thumbCanvas) return undefined;

    const size = transform.inputSize;
    const x1 = Math.max(
      0,
      Math.min(
        size - 2,
        Math.round(bbox.x1 * transform.origWidth * transform.scale + transform.padX)
      )
    );
    const y1 = Math.max(
      0,
      Math.min(
        size - 2,
        Math.round(bbox.y1 * transform.origHeight * transform.scale + transform.padY)
      )
    );
    const x2 = Math.max(
      x1 + 2,
      Math.min(
        size,
        Math.round(bbox.x2 * transform.origWidth * transform.scale + transform.padX)
      )
    );
    const y2 = Math.max(
      y1 + 2,
      Math.min(
        size,
        Math.round(bbox.y2 * transform.origHeight * transform.scale + transform.padY)
      )
    );

    ctx.clearRect(0, 0, 96, 72);
    ctx.drawImage(
      this.offscreenCanvas,
      x1,
      y1,
      x2 - x1,
      y2 - y1,
      0,
      0,
      96,
      72
    );
    return this.thumbCanvas.toDataURL('image/jpeg', 0.65);
  }

  public async detect(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null,
    confidenceThreshold: number
  ): Promise<InferenceResult> {
    const start = performance.now();

    if (!source || !this.session || !this.ort) {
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
      const sig = extractAnimalSignature(pre.rgba, pre.transform, det.bbox);
      det.appearance = sig.features;
      det.traits = sig.traits;
      det.thumbnailDataUrl = this.cropThumbnail(pre.transform, det.bbox);
    }

    return {
      detections,
      latencyMs: performance.now() - start,
    };
  }
}
