# Contagem de gado por câmera: arquitetura (fase 1)

## Objetivo
Contar bezerros, vacas e bois que passam pela porteira ou corredor, com o celular fixo, em tempo real, e gerar relatório depois.

## Escopo da fase 1
- **Local:** porteira ou corredor, por onde os animais passam um por vez.
- **Equipamento:** celular com a câmera traseira, fixo em suporte acima da passagem, apontado de cima.
- **Volume:** até cerca de 50 animais por passagem.
- **Horário:** somente durante o dia. Sem operação noturna.
- **Saída:** contagem em tempo real na tela e relatório salvo no próprio aparelho.

## Arquitetura

```
Câmera traseira do celular
        │
        ▼
Captura de quadros
        │
        ▼
Detecção de animais (modelo rodando no celular)
        │
        ▼
Rastreamento (associa o mesmo animal entre quadros)
        │
        ▼
Linha virtual de contagem (conta cruzamentos no sentido correto)
        │
        ▼
Registro local (horário, sentido, categoria, se houver)
        │
        ├──► Tela em tempo real
        └──► Relatório exportável
```

## Componentes

| Componente | Função | Observação |
|---|---|---|
| Captura | Lê os quadros da câmera traseira | Sem rede, sem RTSP |
| Detecção | Identifica cada animal no quadro | Modelo leve, rodando no aparelho |
| Rastreamento | Mantém a identidade de cada animal entre quadros | Evita contar duas vezes o mesmo animal |
| Contagem | Registra o cruzamento da linha | Define o sentido de passagem |
| Registro | Guarda eventos com horário | Armazenamento local |
| Interface | Mostra a contagem ao vivo | Tela simples |
| Relatório | Exporta os dados da passagem | Formato a definir |

## Requisitos físicos
- Celular fixo em suporte, sem tremor.
- Enquadramento cobrindo todo o trecho de passagem.
- Alimentação pela tomada durante a operação.
- Iluminação suficiente durante o dia. Sol baixo e sombra forte devem ser testados.

## Validação
- Gravar passagens de 20 a 30 minutos.
- Contar manualmente em cada vídeo e usar essa contagem como referência.
- Comparar a contagem do sistema com a manual.
- **Critério de acerto (a confirmar pelo usuário):** diferença de até 1 animal por lote de cerca de 50.
- Repetir em vários lotes, dias e condições de luz, porque um único lote não basta para avaliar.

## Fora do escopo da fase 1
- Pasto aberto.
- Estimativa de peso.
- Operação noturna.
- Processamento em nuvem.
- Vídeo enviado para servidor.

## Fase 2 (pasto): a definir
Antes de construir, definir a pergunta:
- Quantos animais há na área, em um momento?
- Ou quantos passam por um ponto?

Cada uma pede um método diferente. A fase 2 só começa após a fase 1 validada.

## Decisões pendentes
- Plataforma do app (Android ou iOS) e linguagem ou framework.
- Usar um app pronto ou desenvolver um próprio.
- Modelo de detecção e algoritmo de rastreamento.
- Se é preciso separar bezerro, vaca e boi.
- Critério de acerto definitivo.
- Formato do relatório.

## Histórico de decisões
- Câmera: celular traseiro, fixo, sem câmera IP (decisão do usuário).
- Local: porteira ou corredor na fase 1 (decisão do usuário).
- Relatório: salvo no aparelho, com contagem em tempo real (decisão do usuário).
- Ordem: fase 1 antes da fase 2 (decisão do usuário).
