# PROJECT_CONTEXT.md — BoiScanner

## Visão geral
**BoiScanner** é um Progressive Web App (PWA) mobile-first para contagem e classificação de gado (**bezerro**, **vaca**, **boi**) diretamente no navegador do celular, utilizando **ONNX Runtime Web** com modelos **YOLOv8n / YOLO11n**.

O usuário acessa o site via 5G em 1 clique, abre a câmera traseira (ou um vídeo/foto gravado) e obtém a contagem em tempo real e relatórios locais exportáveis — funcionando **offline** após o primeiro carregamento via Service Worker.

## Decisões fechadas (MVP v1)
- **Plataforma:** PWA Web Mobile-First (React + TypeScript + Vite + Tailwind CSS), zero dependência de loja de apps.
- **Escopo v1:**
  1. **Modo Porteira:** câmera fixa + linha virtual arrastável + sentido configurável + rastreamento por ID (IoU + centroide com histerese) + contagem em tempo real.
  2. **Modo A Pasto:** captura por snapshot/congelar quadro (evita dupla contagem em câmera móvel) + contagem por categoria + ajuste rápido manual (`+/-`).
  3. **Entrada por Vídeo/Foto:** permite validar precisão (meta: erro ≤ 1 animal a cada 50) usando gravações locais no mesmo motor.
  4. **Coleta de Dataset integrada:** captura de frames em 1 toque para acelerar o treino do modelo customizado `bezerro`/`vaca`/`boi`.
- **Engine de IA no navegador:** `onnxruntime-web` (WebGPU com fallback automático para WASM SIMD) rodando modelos **YOLOv8n / YOLO11n** exportados em formato ONNX (`[1, 3, 640, 640]`). Modelo real `yolo11n` já embutido em `public/models/boiscanner.onnx` (`5.35 MB`) para detecção imediata de bovinos, substituível em 1 clique por `best.onnx` 3-classes (`bezerro`, `vaca`, `boi`).
- **Contagem por Indivíduos Únicos (padrão na câmera ao vivo — sem estabilização visual):**
  - Motor **ByteTrack 2-estágios + predição de velocidade + Re-ID espacial 36-dim** ([uniqueTracker.ts](file:///c:/InspecttoDev/boiscanner/src/core/uniqueTracker.ts)) conta cada bovino único confirmado em cena (`NEW` / `MATCHED` / `UNCERTAIN`) diretamente na câmera em movimento, sem espera de estabilização RANSAC nem dependência de linha virtual.
  - Módulos legados de linha virtual ([lineTracker.ts](file:///c:/InspecttoDev/boiscanner/src/core/lineTracker.ts)) e estabilização ([motionStabilizer.ts](file:///c:/InspecttoDev/boiscanner/src/core/motionStabilizer.ts)) seguem preservados no repositório.
- **Categorias alvo:** `bezerro`, `vaca`, `boi` (e fallback `gado` quando usado modelo COCO pré-treinado `cow` antes do treino próprio).
- **Armazenamento e privacidade:** 100% local no aparelho (`IndexedDB` para histórico de sessões/modelos customizados). Nenhum vídeo ou imagem é enviado para servidor externo.

## Regras de negócio críticas
1. **Sem dupla contagem na porteira:** cada animal rastreado só incrementa o contador uma vez ao cruzar a linha virtual no sentido ativo, exigindo margem de histerese para evitar oscilações quando o animal hesita.
2. **Operação mobile-first em 1–2 toques:** controles grandes para uso sob sol no campo (alto contraste, área de toque ≥ 48px, suporte a Wake Lock API para não apagar a tela).
3. **Validação estrita de entradas:** arquivos `.onnx`, arquivos `labels.json` e vídeos/imagens importados passam por validação de tipo, tamanho e schema (Zod) antes de serem processados.
4. **Performance React:** loop de inferência e desenho rodam fora do ciclo de re-render do React (usando `requestAnimationFrame`, refs e canvas dedicado), atualizando o estado da UI apenas quando a contagem ou status mudam.

## Estrutura do projeto
```
boiscanner/
├── PROJECT_CONTEXT.md          # Contexto principal (este arquivo)
├── ARQUITETURA_contagem_gado.md # Documento original de concepção
├── specs/
│   ├── 01-arquitetura-mvp.md   # Arquitetura técnica, contrato ONNX e segurança
│   ├── 02-fluxos-ux-mobile.md  # Fluxos mobile-first e critérios de aceite
│   └── 03-pipeline-modelo-yolo.md # Coleta, treino e exportação YOLO11n ONNX
├── scripts/
│   └── train_export_yolo.py    # Script de treino/exportação ONNX (Colab/local)
└── src/
    ├── core/                   # Engine ONNX, NMS, pré-processamento e Tracker
    ├── storage/                # Persistência local (IndexedDB) + export CSV
    ├── hooks/                  # Câmera, WakeLock, Scanner loop
    ├── components/             # UI mobile-first
    └── types/                  # Contratos TypeScript + schemas Zod
```

## Critérios de aceite do MVP v1
- Abrir no navegador mobile/desktop e iniciar detecção pela câmera ou arquivo de vídeo/foto.
- Carregar modelo YOLO ONNX (padrão ou customizado via upload local persistido em IndexedDB) com mapeamento explícito de classes (`bezerro`, `vaca`, `boi`).
- Modo Porteira: exibir linha virtual ajustável, bounding boxes com ID/classe e contagem separada por categoria + total.
- Modo A Pasto: congelar quadro ou carregar foto, detectar e permitir ajuste manual rápido.
- Salvar sessões localmente e exportar relatório CSV / compartilhar resumo em 1 clique.
- Passar em `typecheck`, `lint`, `test` e `build`.
