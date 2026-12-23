# Spec 02 — Fluxos UX Mobile-First (BoiScanner)

## Princípios de Design
- **Mobile-first real:** projetado para telas 360px–430px na vertical (uso com uma mão no campo), adaptando-se bem a desktop para validação com vídeos.
- **Alto contraste sob sol:** tema escuro de alto contraste (fundo grafite profundo `#0B1110`, verde agro vivo `#22C55E` para ação principal, cores distintas por categoria: Amarelo `#FACC15` = Bezerro, Azul `#38BDF8` = Vaca, Laranja `#FB923C` = Boi).
- **Menor número de cliques possível:**
  - Tela inicial já mostra os dois modos grandes + status do modelo IA.
  - 1 toque abre a câmera já pronta para contar.
  - 1 toque encerra, salva no histórico e permite compartilhar/baixar CSV.

## Mapa de Telas (Navegação Inferior Simples — 4 abas)

### 1. Scanner (Aba Principal — Padrão ao abrir)
- **Seletor superior rápido (Segment Control):**
  - `Porteira` (fluxo ao vivo com linha virtual)
  - `A Pasto` (foto/snapshot)
- **Seletor de fonte (1 toque):**
  - `Câmera` (traseira `environment`)
  - `Vídeo / Foto` (arquivo local para validação)
- **Viewport de vídeo + canvas overlay:**
  - No modo **Porteira**: exibe linha virtual destacada com seta indicando direção de contagem, caixas com `#ID + Classe + %` e HUD flutuante no topo com 4 contadores legíveis à distância: **Total**, **Bezerro**, **Vaca**, **Boi**.
  - No modo **A Pasto**: botão grande `Fotografar e Contar` (ou `Carregar Foto`), congela a imagem com os marcadores e abre barra rápida de ajuste manual `+ / -` por categoria.
- **Controles rápidos (gaveta recolhível para não poluir a câmera):**
  - Confiança mínima (`25%` a `85%`)
  - Orientação e posição da linha virtual (Porteira)
  - Direção da contagem (`Entrada`, `Saída`, `Ambos`)
  - Botão **Capturar Frame p/ Treino** (salva frame limpo na galeria de dataset local)
- **Ação primária inferior (thumb zone):**
  - `Iniciar Contagem` / `Finalizar e Salvar Lote` (com nome opcional do pasto/piquete).

### 2. Histórico & Relatórios
- Lista de sessões salvas localmente no aparelho (`IndexedDB`), ordenadas da mais recente para a mais antiga.
- Cada cartão mostra: data/hora, modo (`Porteira` ou `A Pasto`), piquete/lote, total geral e quebra (`Bezerro | Vaca | Boi`).
- **Ações em 1 clique por sessão:**
  - `WhatsApp / Compartilhar` (texto formatado via `navigator.share` com fallback para copiar)
  - `Baixar CSV` (arquivo seguro com eventos individuais na porteira ou resumo do lote)
  - `Excluir` (com confirmação simples)

### 3. Modelo IA & Dataset
- **Status do modelo atual:** mostra qual `.onnx` está carregado (ex: `Modelo Customizado BoiScanner` ou `Simulador/Aguardando modelo`), backend ativo (`WebGPU` ou `WASM`), FPS médio e classes mapeadas (`0: bezerro`, `1: vaca`, `2: boi`).
- **Carregar modelo `.onnx` em 1 clique:** upload do arquivo `.onnx` gerado pelo script de treino — salvo automaticamente no `IndexedDB` para abrir offline nas próximas vezes!
- **Coleta de Dataset (para treinar `bezerro`/`vaca`/`boi`):**
  - Mostra frames capturados no campo, permite rotular rapidamente ou baixar todas as imagens para subir no Roboflow / script de treino `scripts/train_export_yolo.py`.

## Critérios de Aceite UX
- Nenhum botão crítico menor que `48x48px`.
- Tela não apaga durante operação no modo Porteira (`navigator.wakeLock.request('screen')` com fallback silencioso se indisponível).
- Feedback claro se permissão da câmera for negada ou se o acesso não estiver em HTTPS/localhost.
- Funciona imediatamente para demonstração/teste mesmo antes do usuário subir o `.onnx` customizado (com modo de simulação/validação integrado + suporte imediato a qualquer `.onnx` YOLOv8n/v11n).
