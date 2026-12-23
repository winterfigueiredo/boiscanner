# Especificação --- Linha virtual de contagem (horizontal ou vertical)

## 1. Objetivo

Implementar na aplicação web mobile uma linha virtual configurável para
detectar cruzamentos de bovinos e registrar eventos de entrada e saída.
O usuário deve poder escolher entre orientação **horizontal** e
**vertical**, posicionar a linha sobre a imagem da câmera e definir o
sentido de cada fluxo.

A solução deve considerar que a câmera é operada por uma pessoa
caminhando, portanto a linha não pode permanecer vinculada apenas às
coordenadas da tela quando o enquadramento muda.

## 2. Opções de orientação

Disponibilizar um seletor simples na interface:

-   **Horizontal:** a linha atravessa a imagem de um lado ao outro. Os
    sentidos possíveis são de cima para baixo e de baixo para cima.
-   **Vertical:** a linha atravessa a imagem de cima a baixo. Os
    sentidos possíveis são da esquerda para a direita e da direita para
    a esquerda.

A orientação deve poder ser alterada antes ou durante a sessão, com
confirmação visual da nova configuração.

## 3. Posicionamento e configuração

-   Exibir a linha sobre o preview da câmera.
-   Permitir posicionar a linha por toque/arraste.
-   Mostrar os dois lados da linha e identificar os sentidos de
    cruzamento.
-   Permitir inverter a associação entre os sentidos e os rótulos
    **Entrada** e **Saída**.
-   Manter a linha dentro da região útil da imagem.
-   Exibir uma área/ROI de contagem configurável, quando aplicável.
-   Salvar a configuração na sessão para auditoria e reprodução dos
    resultados.

A interface deve deixar claro que "entrada" e "saída" são rótulos
operacionais definidos pelo usuário; a orientação geométrica,
isoladamente, não determina qual lado representa entrada ou saída.

## 4. Detecção de cruzamento

A detecção deve usar a trajetória temporal de cada track, e não uma
detecção isolada.

1.  Identificar o centro de referência do bovino (preferencialmente
    centro inferior da bounding box ou outro ponto validado).
2.  Calcular a posição desse ponto em relação à linha.
3.  Confirmar cruzamento quando a trajetória passar de um lado para o
    outro.
4.  Exigir persistência mínima do movimento para reduzir falsos eventos
    por oscilação, ruído ou bounding boxes instáveis.
5.  Registrar no máximo um evento por cruzamento confirmado, permitindo
    novo evento caso o animal cruze novamente no sentido oposto ou
    retorne.
6.  Associar cada evento ao `track_id` e, quando houver reidentificação
    confiável, ao `animal_id`.

### 4.1 Sentidos

  Orientação   Sentido A            Sentido B
  ------------ -------------------- --------------------
  Horizontal   Cima → baixo         Baixo → cima
  Vertical     Esquerda → direita   Direita → esquerda

A aplicação deve permitir mapear Sentido A e Sentido B para Entrada e
Saída. Não fixar essa semântica no código.

## 5. Câmera em movimento e estabilização

Como o operador pode caminhar enquanto filma, as coordenadas da linha na
tela mudam em relação ao cenário. Para evitar contagens falsas:

-   Estimar o movimento global da câmera usando pontos/características
    visuais e correspondências entre frames.
-   Usar estimativa robusta, por exemplo RANSAC, para calcular a
    transformação entre frames.
-   Projetar a linha e as trajetórias para um referencial estabilizado
    do cenário, sempre que a estimativa for confiável.
-   Monitorar a qualidade da estabilização continuamente.
-   Considerar que homografia pode falhar em cenas com paralaxe,
    profundidade acentuada, objetos próximos, movimento não planar ou
    poucos pontos visuais estáveis.
-   Não assumir que uma homografia resolve todos os movimentos de
    câmera.

### 5.1 Falha de estabilização

Quando a qualidade da estabilização ficar abaixo do limite configurado:

-   Suspender temporariamente a geração de eventos de fluxo.
-   Exibir aviso **"Fluxo indisponível --- estabilização insuficiente"**
    ou equivalente.
-   Não registrar cruzamentos durante o intervalo inválido.
-   Manter a detecção e a contagem de ocupação funcionando, se possível.
-   Retomar o fluxo somente após uma sequência de frames com
    estabilização novamente confiável.
-   Registrar no histórico os períodos em que o fluxo ficou suspenso.

**Regra de segurança:** nunca converter falha de estabilização em
entrada ou saída presumida.

## 6. Regras de contagem

Manter os dois indicadores independentes:

### 6.1 Ocupação

Número de bovinos atualmente visíveis/presentes na região de interesse,
com base nos tracks ativos e confirmados. A ocupação pode continuar
operando mesmo quando o fluxo estiver suspenso.

### 6.2 Fluxo

Contagem de cruzamentos confirmados em cada sentido:

-   Entradas;
-   Saídas;
-   Total de cruzamentos.

Cada cruzamento é um evento. Um mesmo bovino pode gerar mais de um
evento se cruzar a linha repetidamente.

### 6.3 Indivíduos únicos

O número de indivíduos únicos na sessão deve ser separado do número de
cruzamentos. Se um bovino sair e retornar, não deve ser contado como
novo indivíduo quando a reidentificação for confiável. Se a
correspondência for incerta, registrar o estado `UNCERTAIN` e não
afirmar que é um novo indivíduo confirmado.

## 7. Modelo de dados sugerido

### `counting_line_config`

-   `id`
-   `session_id`
-   `orientation`: `HORIZONTAL` ou `VERTICAL`
-   `position`: coordenadas normalizadas da linha
-   `direction_a_label`: `ENTRY` ou `EXIT`
-   `direction_b_label`: `ENTRY` ou `EXIT`
-   `roi`: região de interesse, se utilizada
-   `created_at`
-   `updated_at`

### `crossing_event`

-   `id`
-   `session_id`
-   `track_id`
-   `animal_id`: opcional, quando a identidade for confiável
-   `direction`: `A_TO_B` ou `B_TO_A`
-   `event_type`: `ENTRY` ou `EXIT`
-   `timestamp`
-   `confidence`
-   `stabilization_quality`
-   `identity_status`: `MATCHED`, `NEW` ou `UNCERTAIN`

### `stabilization_status`

-   `session_id`
-   `timestamp`
-   `status`: `GOOD`, `LOW_QUALITY` ou `UNAVAILABLE`
-   `quality_score`
-   `reason`

As coordenadas devem ser normalizadas (por exemplo, intervalo de 0 a 1)
para evitar dependência direta da resolução do vídeo. A representação
final deve permitir transformar a linha entre o referencial estabilizado
e a imagem exibida.

## 8. Interface mobile

A tela de configuração deve conter:

-   Preview ao vivo da câmera.
-   Seletor **Horizontal / Vertical**.
-   Linha virtual arrastável.
-   Indicação visual dos dois lados/sentidos.
-   Configuração dos rótulos Entrada/Saída.
-   Ação para inverter os sentidos.
-   Indicador de qualidade da estabilização.
-   Estado do fluxo: ativo, suspenso ou indisponível.
-   Contadores separados de ocupação, entradas, saídas e indivíduos
    únicos.

A interação deve ser adequada a telas pequenas e permitir configurar a
linha com toque, sem exigir precisão excessiva.

## 9. Critérios de aceite

1.  O usuário consegue alternar entre linha horizontal e vertical.
2.  O usuário consegue mover a linha sobre o preview da câmera.
3.  Os sentidos são interpretados corretamente nas duas orientações.
4.  O usuário consegue definir qual sentido representa entrada e qual
    representa saída.
5.  Um cruzamento confirmado gera apenas um evento, sem duplicação por
    oscilação da detecção.
6.  Um retorno do mesmo bovino gera novo evento de fluxo, mas não novo
    indivíduo único quando a reidentificação é confiável.
7.  Quando a estabilização falha, o fluxo é suspenso e nenhum evento
    presumido é criado.
8.  A ocupação continua funcionando quando tecnicamente possível, mesmo
    com o fluxo suspenso.
9.  O sistema registra configuração, eventos e períodos de baixa
    qualidade para auditoria.
10. A interface comunica claramente quando os resultados de fluxo não
    são confiáveis.

## 10. Limitações e validação

Uma linha virtual só representa uma passagem real quando existe uma
referência espacial coerente no ambiente, como um corredor, portão ou
gargalo. Em campo aberto, sem uma região de passagem definida, "entrada"
e "saída" podem não ter significado operacional inequívoco.

A estabilização deve ser validada em vídeos reais com a câmera
caminhando, incluindo mudanças de direção, variação de distância,
paralaxe, oclusões e alterações de iluminação. Os limites de qualidade,
persistência e confirmação de cruzamento devem ser calibrados com vídeos
anotados; não devem ser tratados como valores universalmente válidos.

## 11. Prioridade de implementação

1.  Implementar seletor horizontal/vertical e linha arrastável.
2.  Implementar geometria de cruzamento e mapeamento dos sentidos.
3.  Testar cruzamentos com câmera fixa.
4.  Implementar estimativa de movimento e estabilização.
5.  Implementar suspensão segura do fluxo em baixa qualidade.
6.  Integrar os eventos ao histórico da sessão e à reidentificação.
7.  Validar com vídeos reais de bovinos e câmera móvel.
