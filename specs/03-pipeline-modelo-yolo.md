# Spec 03 — Pipeline de Treino e Exportação YOLO11n ONNX (`bezerro`, `vaca`, `boi`)

## Por que um modelo customizado é necessário?
Modelos pré-treinados no dataset COCO possuem apenas a classe genérica `cow` (ID `19`). Eles **não** distinguem:
- `0: bezerro`
- `1: vaca`
- `2: boi`

Além disso, na **Porteira**, a câmera fica elevada/inclinada (30° a 60°), enquanto fotos do COCO são majoritariamente laterais. Treinar um **YOLO11n** (nano) com 300–600 fotos reais da fazenda resolve ambos os problemas com alta precisão e peso final de ~5–11 MB.

## Passo a passo rápido (da coleta ao app no celular)

### 1. Coletar imagens no próprio BoiScanner
1. Grave 2 ou 3 vídeos curtos (3–5 min) no curral/porteira e no pasto em horários diferentes (manhã, sol forte, fim de tarde).
2. Use o botão **Capturar Frame** dentro do BoiScanner (ou extraia 1 frame a cada 2 segundos do vídeo).
3. Meta inicial para o MVP:
   - ~150+ instâncias de `bezerro`
   - ~150+ instâncias de `vaca`
   - ~150+ instâncias de `boi`

### 2. Anotar (Rotular)
- Ferramenta recomendada: **Roboflow** (gratuito) ou **CVAT** / **Label Studio**.
- Crie exatamente 3 classes nesta ordem:
  - `0`: `bezerro`
  - `1`: `vaca`
  - `2`: `boi`
- Exporte no formato **YOLOv8 / YOLO11** (`data.yaml` + pastas `train/` e `valid/`).

### 3. Treinar e exportar para ONNX (Google Colab GPU gratuita ou PC local)
Execute o script incluído em `scripts/train_export_yolo.py`:

```bash
pip install ultralytics onnx onnxslim
python scripts/train_export_yolo.py --data caminho/para/data.yaml --epochs 80 --imgsz 640
```

O script gera o arquivo pronto para o navegador:
- `runs/detect/boiscanner/weights/best.onnx` (static shape `[1, 3, 640, 640]`, opset 12/17, simplificado, compatível com `onnxruntime-web` WebGPU e WASM).

### 4. Usar no BoiScanner (1 clique)
- Opção A (no aparelho): abra a aba **Modelo IA**, toque em **Carregar arquivo .onnx** e selecione `best.onnx`. Ele fica salvo offline no `IndexedDB` do celular.
- Opção B (deploy para todos os celulares da fazenda): coloque o arquivo em `public/models/boiscanner.onnx` e publique o PWA — todos os celulares baixam automaticamente via 5G no 1º acesso e operam offline depois.

## Validação de Precisão (Critério de Campo)
- Separe 2 vídeos de 20–30 min que **não** entraram no treino.
- Rode ambos no BoiScanner (modo **Porteira → Vídeo**).
- Compare com a contagem manual:
  - **Meta:** diferença ≤ 1 animal a cada 50 cabeças no total e ≥ 90% de acerto na separação `bezerro`/`vaca`/`boi`.
