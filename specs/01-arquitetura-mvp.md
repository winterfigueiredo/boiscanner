# Spec 01 — Arquitetura Técnica do MVP (BoiScanner)

## 1. Stack e justificativa
- **Vite + React 19 + TypeScript (strict):** bundle mínimo, carregamento instantâneo no 5G e tipagem rigorosa.
- **Tailwind CSS v4:** estilização mobile-first com alto contraste para uso externo sob luz solar.
- **ONNX Runtime Web (`onnxruntime-web`):** execução local de modelos YOLOv8n/YOLO11n no navegador com preferência por `webgpu` e fallback automático para `wasm`.
- **PWA (`vite-plugin-pwa`):** instalação na tela inicial sem app store + cache do app shell e assets offline.
- **IndexedDB (`idb` ou wrapper nativo tipado):** armazenamento persistente de sessões de contagem e do modelo `.onnx` customizado carregado pelo usuário (evita re-download no 5G).
- **Zod:** validação de payloads, configuração de labels customizados, metadados de sessão e segurança de entrada.

## 2. Pipeline de Inferência YOLO ONNX no Navegador

### Contrato do Modelo
Suporte nativo à saída padrão de **Ultralytics YOLOv8n / YOLO11n** exportado sem NMS interno:
- **Entrada (`images`):** `float32[1, 3, 640, 640]` (ou `320x320` / `416x416`, inferido dinamicamente pelos metadados do tensor de entrada!), RGB normalizado `[0, 1]` com **letterbox** (preserva proporção sem distorcer o animal).
- **Saída (`output0`):** `float32[1, 4 + num_classes, num_anchors]` (ex.: `[1, 7, 8400]` para 3 classes: `bezerro`, `vaca`, `boi`; ou `[1, 84, 8400]` para modelo COCO de 80 classes onde o índice `19` é `cow`).
- **Pós-processamento (TS otimizado):**
  1. Leitura direta de `Float32Array` sem alocações desnecessárias por âncora.
  2. Filtro por `confidenceThreshold` (padrão `0.40`, ajustável em tempo real na UI).
  3. Desfazimento do letterbox (conversão para coordenadas normalizadas `[0..1]`).
  4. **NMS (Non-Maximum Suppression)** por classe/global com `iouThreshold = 0.45`.
- **Detecção automática de perfil de classes:**
  - Se `num_classes === 3`: aplica automaticamente `['bezerro', 'vaca', 'boi']` (ou labels customizados fornecidos).
  - Se `num_classes === 80` (modelo COCO genérico): filtra apenas classe `19` (`cow`) e mapeia para categoria `vaca` (ou `indefinido` com aviso visual de "Modo COCO — carregue modelo treinado para separar bezerro/vaca/boi").

### Performance no Celular
- **Pre-alocação de buffers:** canvas offscreen reutilizável e `Float32Array` alocado uma única vez por resolução de entrada.
- **Zero gargalo no React:** inferência e desenho das caixas ocorrem sobre um `<canvas>` sobreposto ao `<video>` via `requestAnimationFrame` com controle de concorrência (`isInferring` guard), nunca bloqueando toques na UI.
- **Throttling adaptativo:** se a inferência demorar > 100ms em aparelho modesto, pula frames intermediários mantendo a pré-visualização da câmera fluida a 30 FPS.

## 3. Algoritmo de Rastreamento e Linha Virtual (Modo Porteira)

### Tracker Leve (IoU + Distância de Centroide)
- **Estado por track:** `id`, `category`, `categoryVotes` (votação majoritária ao longo dos frames para estabilizar `bezerro`/`vaca`/`boi`), `bbox`, `centroid`, `previousSide`, `counted`, `missedFrames`, `age`.
- **Associação entre quadros:** matriz de custo combinando `IoU` (peso principal) e distância normalizada de centroide (fallback para movimentos rápidos).
- **Linha virtual configurável:**
  - Orientação: `horizontal` (ideal para câmera de cima no corredor) ou `vertical` (câmera lateral na porteira).
  - Posição: `0.15` a `0.85` (arrastável ou via slider).
  - Sentido: `A → B` (ex: cima→baixo / esq→dir), `B → A` ou `Ambos`.
  - **Histerese (zona morta):** margem configurável (`±0.03` da tela) ao redor da linha. O animal precisa sair do lado inicial e atravessar a margem do lado oposto para contabilizar, evitando contagem dupla se recuar ou oscilar.
- **Estabilidade de categoria:** no momento do cruzamento, usa a categoria mais votada (ponderada por confiança) do histórico daquele track.

## 4. Modo A Pasto (Snapshot / Contagem Estática)
- Captura 1 frame de alta nitidez da câmera traseira (ou imagem importada da galeria).
- Executa inferência única com resolução cheia do modelo.
- Exibe overlay com marcadores numerados coloridos por categoria (`bezerro`, `vaca`, `boi`).
- Permite ao operador:
  - Toque em um animal não detectado para adicionar marcador manual (ou botões `+1`/`-1` por categoria).
  - Toque em falso positivo para removê-lo.
  - Salvar snapshot + resumo no histórico local.

## 5. Segurança, Privacidade e Headers (alinhado a `api-security-best-practices`)
- **Zero vazamento de mídia:** câmera e vídeos processados 100% client-side; nenhuma requisição envia imagens.
- **Headers de segurança** configurados para produção (`vercel.json` / `public/_headers` / Vite dev headers):
  - `Content-Security-Policy` restritiva (permitindo `'self'`, `blob:`, `data:` para mídia/WASM e `'wasm-unsafe-eval'` necessário ao ONNX Runtime WASM).
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(self), microphone=(), geolocation=()`
- **Sanitização de exports CSV:** proteção contra CSV Injection (prefixando células que comecem com `=`, `+`, `-`, `@` com apóstrofo antes de gerar o arquivo).
- **Validação de upload local:** validação de extensão, tamanho máximo (ex: 50 MB para `.onnx`, 500 MB para vídeo) e schema Zod para arquivos JSON de classes.
