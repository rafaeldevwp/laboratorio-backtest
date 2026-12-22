# Laboratório de Backtest — B3

PWA estática (sem servidor, sem build) com pool de estratégias, motor de
backtest sem lookahead, divisão **Day Trade × Swing Trade**, matriz
papel × estratégia (ações e BDRs), gráfico de candles interativo, mapa de calor
por estratégia, montador com prévia dinâmica e exportação de
código para o Profit. Pronta para hospedar no **GitHub Pages**.

## Como abrir localmente

Não abra o `index.html` direto do arquivo (o navegador bloqueia a leitura
dos dados). Sirva a pasta:

```bash
cd laboratorio-backtest
python3 -m http.server 8000
# abra http://localhost:8000
```

## Como publicar no seu GitHub

1. Crie um repositório novo (ex.: `laboratorio-backtest`).
2. Envie **o conteúdo desta pasta** para a raiz do repositório, na branch `main`.
3. No repositório: **Settings → Pages → Source: Deploy from a branch → `main` / (root)**.
   (Site no ar: https://rafaeldevwp.github.io/laboratorio-backtest/)
4. Os workflows em `.github/workflows/` (deploy via Actions e atualização
   diária de dados) existem no projeto local, mas **ainda não foram enviados**:
   a integração do GitHub recusa arquivos de workflow. Até lá, dados são
   atualizados manualmente com `scripts/fetch_data.py` + push.

> Se preferir colocar o projeto numa subpasta de um repositório existente,
> ajuste `path: .` no `deploy-pages.yml` para a subpasta e os caminhos dos
> scripts no `update-data.yml`.

## O que tem dentro

- **Pool de estratégias** com status (aprovada, promissora, experimental,
  reprovada, personalizada):
  - Padrões de preço por papel 60min (vencedora dos testes: rejeição,
    continuação à tarde, breakdown);
  - Estocástico + médias 8/21/80 subindo;
  - Trap de compra (varredura + confirmação);
  - Famílias da pesquisa Stormer / André Moraes / Lorenz: IFR2 (3 variantes),
    pullback em média (Ponto Contínuo 21 e 17/72), MME9 9.1/9.2,
    PFR/Preço de Reversão, rompimento de compressão, Difusor de Fluxo e
    Duas Semanas de Queda;
  - 1-2-3 de Mark Crisp marcado **reprovado** (negativo nas matrizes testadas).
- **Indicadores**: EMA/SMA configuráveis, ATR, RSI (IFR), estocástico, ADX,
  Bandas de Bollinger e largura, MACD (Difusor), VWAP diária, volume contra
  média/mediana, máximas/mínimas de N candles, pivôs, pavio/corpo e horário.
- **Motor**: sinal no fechamento, entrada na abertura seguinte, uma posição
  por vez, stop antes do alvo no mesmo candle, custo ida+volta configurável
  convertido em R, saída por stop/alvo/tempo/sinal e **zeragem no fim do dia**
  para day trade.
- **Resultados**: R líquido, operações, acerto, R/operação, drawdown, pior
  trade, resultado com custo dobrado, curva de capital, lista de trades
  (exportável em CSV) e **validação cronológica**: treino 60% / teste 40% e
  4 blocos.
- **Gráfico de candles interativo**: OHLC real, volume, eixos de preço/data,
  médias/indicadores da estratégia selecionada, marcadores de sinal/entrada/
  saída, faixa e linhas de entrada/stop/alvo da operação selecionada,
  janela 60/120/170/tudo, arrastar, zoom por roda/pinça/teclado e tooltip
  com OHLCV. Só a janela visível é desenhada.
- **Mapa de calor por estratégia**: ações e BDRs separados, do melhor ao pior
  por nota de consistência (critério declarado na tela), R líquido, R/operação
  ou drawdown. Cada cartão mostra operações, acerto, drawdown, teste final e
  blocos; clicar abre o teste do papel. Papéis ruins e sem operações não somem.
- **Matriz papel × estratégia** no tempo gráfico escolhido, clicável.
- **Montador por blocos** (contexto, localização, gatilho, confirmação,
  gestão) com **prévia dinâmica sem salvar**: ao mudar um bloco, o gráfico
  recalcula operações e mostra sinal, entrada, stop, alvo, preços e R da
  operação selecionada. Salvar/clonar/excluir versões no aparelho
  (`localStorage`) e clone aproximado das estratégias do pool.
- **Exportação para o Profit** (NTSL) da estratégia selecionada, com os
  parâmetros usados. Código gerado, **não compilado**: testar em simulação.

## Matriz de Calor Quant v2 (`matriz-calor-quant.html`)

Página única autocontida, ligada a partir do `index.html`: matriz setorial
da B3 (8 setores × 8 papéis + destaques) × as 11 estratégias do pool, cada
linha ordenando os papéis do melhor ao pior, inspetor lateral com sparkline,
cards e veredito, e terminal em tela cheia estilo Profit Pro multi-TF
(1m/5m/15m/60m/diário/semanal) com screening, boleta, log e alerta visual/
sonoro de entrada.

- **Métricas reais, não inventadas**: geradas por
  `scripts/build_matriz_calor.py`, que baixa OHLCV do Yahoo Finance
  (15min ~60d, 60min ~2a, diário ~5a, semanal derivado) e roda as regras de
  `js/strategies.js` no motor sem lookahead, no melhor TF de cada
  estratégia. Os trades (R bruto, coeficiente de custo, flag do teste
  cronológico final de 40%) ficam embutidos no HTML, então o slider de
  custo/lado recalcula R líquido, R/trade, acerto, OOS e pior trade.
  Snapshot de 22/12/2026: 59/64 papéis completos; ELET3, ELET6, AURO3,
  EMBR3 e CCRO3 retornaram 404 na fonte (tickers renomeados na B3) e
  aparecem como **sem dados**, sem número fabricado.
- **Terminal é simulação local** a partir do último fechamento real:
  candles, preços, boleta e ordens são simulados — não é cotação ao vivo
  nem envia ordem real. Isso está rotulado na própria tela.
- **PWA instalável própria**: `manifest-matriz.json` (nome “Matriz de
  Calor Quant — B3”, `start_url` na própria página, `display: standalone`,
  tema `#070b14`, ícone SVG `icons/icon-matriz.svg`) e botão **Instalar
  app** no topo (usa `beforeinstallprompt` quando o navegador oferece;
  senão mostra a instrução curta do menu/Compartilhar, sem `alert()`).
  Compartilha o `sw.js` com o laboratório (cache versionado
  `lab-backtest-v17`, stale-while-revalidate): após a primeira visita a
  matriz abre **offline**, e as fontes Inter/JetBrains Mono ficam em cache
  próprio com fallback para fontes do sistema.
- **UI/UX mobile-first (22/12/2026)**: alvos de toque ≥48px, chips de
  estratégias roláveis, controles/KPIs em 2 colunas no celular, matriz com
  rolagem horizontal própria (primeira coluna e cabeçalho fixos, células
  grandes e focáveis por teclado), inspetor como bottom sheet recolhido com
  resumo do par selecionado e terminal com abas Gráfico/Boleta/Papéis no
  celular (gráfico primeiro), safe-area e contraste reforçado.
- **Busca de papel**: campo no topo dos controles com autocomplete sobre
  os 64 papéis do catálogo (setor exibido, “sem dados” marcado), tolerante
  a caixa/espaço e busca parcial, com setas/Enter/Esc e toque ≥48px. Ao
  selecionar, troca para o setor do papel, destaca e rola até a célula,
  abre no inspetor a melhor estratégia visível pela métrica atual e
  sincroniza screening/terminal.
- Regenerar as métricas: `python3 scripts/build_matriz_calor.py`
  (cache em `/tmp/matriz-calor-cache/`, `--refresh` rebaixa) e reinjetar a
  saída no HTML.

## Dados

- `data/` (um arquivo por papel + `index.json` com grupos): snapshot de
  **20 ações + 10 BDRs** líquidas (AAPL34, MSFT34, AMZO34, GOGL34, M1TA34,
  NVDC34, TSLA34, NFLX34, DISB34, JPMC34) gerado por
  `scripts/fetch_data.py` (Yahoo Finance, com atraso): 15min (~60 dias),
  60min (~2 anos) e diário (~5 anos); semanal é derivado do diário.
  Preços ajustados por proventos/desdobramento quando a fonte fornece.
- **BDRs** são recibos de empresas estrangeiras em reais: o preço embute a
  ação lá fora **e o dólar**, e o spread costuma ser maior. Na interface elas
  ficam separadas das ações, com custo sugerido de 0,20% (matriz usa esse piso).
- Atualizar manualmente: `python3 scripts/fetch_data.py` (sem dependências).
- **Importação de CSV** na interface:
  `data,abertura,máxima,mínima,fechamento,volume` (aceita `;` e decimal
  com vírgula). Útil para exportações do Profit com histórico maior.

## Testes

```bash
node tests/run-tests.js
```

Cobre indicadores, ausência de lookahead, stop antes do alvo, custo,
zeragem, treino/teste e blocos, montador, janela/zoom de candles, geometria
entrada/stop/alvo, ranking do mapa de calor, overlays, exportação Profit e
uma rodada do pool inteiro sobre o snapshot real.

## Limitações honestas

- Fonte de dados com atraso e histórico intradiário limitado (15min só
  ~60 dias): day trade é testável, mas com amostra curta.
- Sem parcial de realização no motor (ex.: IFR2 Stormer vende metade a +2%
  na fonte; aqui o alvo é único) e sem slippage além do custo configurado.
- Stop atravessado por **gap de abertura** sai na abertura, não no preço do
  stop (perda pode passar muito de 1R); sinais com stop a menos de 0,1% da
  entrada são descartados por não serem executáveis com custo.
- Variantes IFR2 Lorenz/Super Setup não têm stop na fonte: o R usa 1 ATR
  como risco de referência — observe a pior perda e o drawdown.
- Algumas regras de autor são operacionalizações declaradas do laboratório
  onde a fonte pública não fecha o número (ex.: Difusor, caixa de compressão).
- Backtest não é prova de vantagem: viés de seleção, custos reais e liquidez
  mudam o resultado. A validação é paper daqui para frente, sem mudar as regras.

## Estrutura

```
index.html  matriz-calor-quant.html  manifest.json  manifest-matriz.json  sw.js
css/style.css
js/indicators.js   indicadores puros
js/strategies.js   pool + montador por blocos
js/engine.js       motor de backtest e métricas
js/profit.js       exportação NTSL
js/visuals.js      candles interativos, geometria stop/alvo e mapa de calor
js/app.js          interface
data/ (um arquivo por papel + index.json)     snapshot de candles
scripts/fetch_data.py
tests/run-tests.js
.github/workflows/ deploy no Pages + atualização de dados
```

## Gráfico Pro (protótipo, dados reais)

`prototipo-grafico-pro.html` — gráfico profissional **sem simulação**:
candles reais OHLCV do Yahoo Finance com **delay ~15 min** declarado na
tela, timestamp do último candle e da geração do snapshot. **Atualização
automática**: ao abrir/trocar papel/TF e depois no intervalo escolhido
(30s/1min/5min/desligado, padrão 1min; botão ↻ atualiza na hora), busca os
candles recentes do Yahoo (v8 chart) por **corrida paralela** de proxies
CORS públicos (corsproxy.link, allorigins raw/get e brapi nos papéis
liberados sem token; a primeira rota válida vence e cancela as outras,
timeout de 15s por rota e um retry após 2,5s — em 22/12/2026 o allorigins
estava em timeout/522, o codetabs em 521 e o corsproxy.io exigia chave,
por isso a cascata sequencial antiga travava; só o papel+TF atual, pausa com a
aba oculta) e mescla sem duplicar, sem resetar zoom/desenhos/painéis —
indicadores, padrões e estratégias armadas recalculam (evento uma única vez
por sinal). Selo mostra **AO VIVO · DELAY ~15 MIN** quando a busca funciona e
**SNAPSHOT · DELAY ~15 MIN** quando mantém o snapshot gravado (falha de rede/
proxy, com o erro real de cada rota no status/rodapé). Proxy público é
instável por natureza; para eliminar isso, um passo: criar um Worker
gratuito na Cloudflare que recebe `?url=` e devolve o JSON com CORS, e
preencher `LIVE_WORKER_URL` no HTML — ele vira a rota preferida. **Contador do relógio do candle**: chip ⏱ no
cabeçalho e etiqueta sob a tag do último preço mostram, atualizando a cada
segundo sem redesenhar o gráfico, o tempo para fechar o candle do TF atual
(15m/30m/60m/1D/1S) pelo pregão B3 simplificado e declarado (seg–sex
10h–17h America/Sao_Paulo, Quarta de Cinzas 13h, feriados nacionais +
24 e 31/12 sem pregão; pregões especiais podem variar). Fora do pregão
mostra "mercado fechado · abre em …". É a contagem do relógio — o dado
continua com delay de ~15 min. TFs: 15m, 30m, 60m, 1D e 1S (semanal derivado do diário).
Busca de papel com autocomplete (ticker ou nome, ordenada por liquidez)
sobre os **papéis mais líquidos da B3 por setor**: critério declarado —
volume financeiro médio de 20 dias ≥ R$ 1 milhão/dia e top 15 por setor
a partir do universo/métricas do Radar, sem fracionários — gerado por
`scripts/build_liquidos.py`. Snapshot de 22/12/2026: **245 líquidos em
25 setores/segmentos** (ações, BDRs, ETFs, FIIs, FI-Agro, FI-Infra e FIP),
todos com dados reais 15m/30m/60m/1D em `data-pro/<PAPEL>.json`; o índice
mantém ainda 8 papéis do catálogo anterior de 64 (253 no total, 248 com
dados) e os 5 renomeados na B3 (AURO3, ELET3, ELET6, EMBR3, CCRO3) seguem
como "sem dados neste protótipo", sem número inventado. A lista inicial
"Mais líquidos" é uma watchlist diversificada com os 2 mais líquidos de
cada setor (50 papéis); as demais listas agrupam por setor com a liquidez
(R$ mi/dia) em cada card. Radar reconhece o universo inteiro; Matriz e
Laboratório mantêm seus catálogos próprios (64 e 30 papéis). Organização de mesa de componentes estilo terminal profissional
(inspirada na organização da RocketTrader, sem copiar marca/assets), com o
**gráfico dominante**: topbar fina azul-marinho com voltar, seletor de lista
("Mercado ▾": Mais líquidos/setores), "+ Adicionar", botão Componentes, busca com
autocomplete, selo laranja permanente **DELAY ~15 MIN** e ajuda. A lista de
papéis é uma **gaveta sobreposta** (não rouba coluna do gráfico): cards com
ticker, setor, último preço e variação do dia reais do snapshot, carregados
sob demanda só da lista visível ("sem dados" nos 5 renomeados, sem número
inventado); clicar sincroniza o gráfico. Cabeçalho do gráfico com abas de
papéis recentes (+ busca), TFs 15m/30m/60m/1D/1S, tipo de candle
sólido/vazado, sino informativo (alerta exigiria cotação ao vivo), olho que
oculta/mostra desenhos, **ƒ+ Indicadores** e maximizar (tela cheia). Barra de
ferramentas vertical bem estreita (~38px) só com ícones: cursor, mãozinha,
tendência, horizontal, retângulo, Fibonacci, **medida/régua** (preço, %, candles
e tempo), **texto/rótulo**, borracha, indicadores, meus
desenhos, desfazer, olho, limpar e engrenagem de ajustes no pé (grade, marca
d'água, volume, candle vazado, reset de escala). Gráfico azul-marinho
`#0A1628`, candles claros/azuis, volume translúcido no rodapé, escala
estreita à direita com tag laranja do último preço e linha pontilhada, OHLC
colorido no canto, marca d'água ticker+TF. Com cursor ou mãozinha,
tocar/clicar num desenho seleciona e arrasta o elemento inteiro; as alças nas
ancoragens movem/redimensionam cada ponta (horizontal move no preço), com
persistência por papel+TF (`localStorage grafico-pro:PAPEL:TF`), desfazer
(botão e Ctrl+Z), gerenciador **Meus desenhos** com contador/lista/apagar e
limpar só o papel+TF atual com confirmação inline. Painel direito compacto e
recolhível com abas Posição/Book/Negócios/Ordens (visuais: sem cotação ao
vivo, nada inventado), card "Sem posição — protótipo sem ordem real", resumo
OHLC/variação/volume do último candle real, quantidade com stepper e chips
100/200/300, total estimado calculado e botões CM/VM/Zerar/Cancelar
**desativados na prática**: clicar só mostra o aviso "sem ordem real neste
protótipo" (rotulado SIMULAÇÃO · SEM ORDEM, resultado zerado e declarado).
Barra inferior fina com status/horários do snapshot. No celular: abas
Gráfico/Lista/Boleta, alvos ≥44px, TFs roláveis, busca em linha própria,
`100dvh` e safe-area. Atalho Ctrl+K abre a busca. **Manipulação estilo
desktop**: pan contínuo (fracionário, sem quantizar por candle) em tempo e
preço com mãozinha/cursor, roda do mouse com zoom ancorado no candle sob o
cursor, pinça com pan do ponto médio, **arrastar a escala de preços** para
zoom vertical ancorado no preço sob o ponteiro, **arrastar o eixo de tempo**
para espaçar os candles, duplo clique reseta (na escala, só o zoom vertical).
Desenhos e etiquetas (medida/padrão/Fibonacci e a etiqueta do padrão
identificado) arrastam pelo corpo, alças e etiqueta, com posição fracionária
contínua, limiar de arrasto (clique não vira pan), pointer capture e cursor
de contexto por zona. **Painéis inferiores de indicadores são controláveis**:
divisória arrastável redimensiona a altura de cada painel (duplo clique
restaura), título arrasta para reordenar, botões minimizam/fecham/configuram,
escala própria à direita arrasta para zoom vertical do painel (duplo clique
reseta) e o crosshair é sincronizado (vertical em todos, horizontal com
valor no painel sob o ponteiro); altura/ordem/minimizado/zoom persistem no
aparelho. Legenda OHLC/indicadores/estratégias arrastável (duplo clique volta
ao canto), painéis flutuantes movíveis e redimensionáveis pelas bordas/canto,
menus movíveis pelo título, lista de papéis movível/redimensionável e boleta
redimensionável/recolhível — posições e tamanhos persistem. Cache do PWA em
`lab-backtest-v26`. **Seleção e exclusão unificadas**: clicar num desenho
(incluindo Fibonacci, medida, texto e padrão manual), linha/painel de
indicador, marcador/candle colorido de estratégia, formação/projeção do
padrão identificado ou linha de comparação seleciona o elemento (destaque
visual + item na legenda/painel); **Delete/Backspace**, a **lixeira
contextual** que aparece na tela (mobile) ou a borracha excluem o
selecionado imediatamente, e **Desfazer/Ctrl+Z restaura** qualquer tipo.
Delete não apaga enquanto digita em campo. **Indicadores configuráveis** estilo
RocketTrader: biblioteca com EMA, SMA, WMA, HMA, VWAP, Bollinger, Keltner,
Donchian, Ichimoku, Parabolic SAR, Supertrend, Volume, ATR, RSI, Estocástico,
MACD, ADX/DI, OBV, MFI, CCI e Williams %R — várias instâncias de médias,
engrenagem por indicador (períodos, desvios, fonte de preço, cor, espessura,
visibilidade, remover, restaurar padrão), painéis inferiores empilháveis e
configuração persistida no aparelho. **Cores distintas por padrão**: médias
têm cor própria por período e tipo (EMA8 âmbar, EMA21 laranja, EMA80
violeta, EMA200 azul; SMA/WMA/HMA deslocam a paleta), adicionar indicador
com a cor canônica já em uso entra com a próxima cor livre, instâncias
salvas com cor repetida/padrão antigo são migradas sem apagar cor
personalizada detectável, e a legenda mostra amostra da cor + nome/período
de todos os indicadores visíveis. A cor escolhida na engrenagem tem
prévia ao vivo e pinta a linha exatamente na cor selecionada (cada linha
abre caminho próprio no canvas e os indicadores desenham por cima dos
candles; cor personalizada nunca é migrada/sobrescrita). **Estratégias no cabeçalho do gráfico**, no botão **⚡ Estratégias** ao lado de
**ƒ+ Indicadores**, comportando-se como os indicadores: painel arrastável com
o pool (12 do Laboratório + 7 clássicas do Profit: cruzamento de médias, IFR2,
MACD, Bollinger, Donchian, estocástico e RSI), status e TF indicado, adicionar/
remover, mostrar/ocultar e engrenagem por estratégia (modo, parâmetros, cor,
custo, som, aplicar/cancelar/padrão). **Coloração** só colore os candles em
operação e marca entrada/saída (na **Flow.IA**, criação deste projeto,
colore a faixa do score de fluxo 0–100 de cada candle e mostra o score na
legenda); **Execução** fica **armada** (selo e ponto
pulsante no botão, desarmar no painel) e, quando o sinal aparece nos dados,
registra evento com entrada/stop/alvo, alerta visual/sonoro opcional e log de
operações paper com resultado em R e custo — reutilizando `js/strategies.js` e
o motor sem look-ahead de `js/engine.js`. Como o snapshot é estático com delay
~15 min, a avaliação é ao carregar/atualizar os dados, não streaming, e
**nenhuma ordem real é enviada**. Instâncias, estado armado e log persistem no
aparelho. A **Flow.IA** (score de fluxo 0–100: tendência EMAs 8/21/80,
VWAP intradiário ou EMA21 no diário/semanal, volume relativo, inclinação
do OBV, MFI, corpo do candle e rompimento/pullback; padrão só compras,
score mínimo 70, stop 1,5×ATR, alvo 2R, saída com score abaixo de 45 ou
20 candles) entrou no pool do gráfico e do Laboratório como
**experimental**. Backtest inicial na cesta de 20 ações com custo de
0,10% ida+volta: diário **+75,95R em 1.243 ops** (acerto 36,8%, DD
−62,61R na soma cronológica), 60min **−183,69R em 3.262 ops** e 15min
**−435,61R em 1.433 ops** — no intradiário o giro e o custo comem o
resultado, por isso o TF indicado é o diário. Não é prova: validar em
paper sem mudar a regra. Organização também espelhada
do gráfico do Investing.com (sem marca/assets): tipos de gráfico (candles,
vazados, barras OHLC, linha, área, baseline, Heikin Ashi; Renko/Kagi/Line
Break/Point & Figure declarados indisponíveis no snapshot), faixas de período
1D–Máx sob o gráfico, comparação com outro papel em % ou preço, snapshot PNG,
layouts salvos no aparelho, escala logarítmica/invertida, crosshair e linha do
último preço ligáveis, ímã de OHLC e travar desenhos, desenhos extras (raio,
vertical, canal paralelo, elipse, seta), replay barra a barra do histórico
real, contagem estimada para o fechamento do candle, Pivot Points e VWAP
ancorada. Fundamentos, eventos, alertas, multigráfico e análise por IA são
declarados indisponíveis — sem dado, sem simulação.

Ferramentas de desenho agrupadas por categoria na barra esquerda, estilo
Investing/TradingView, com menu flyout, ícones SVG e dica de uso na tela:
**Padrões** desenháveis por pontos clicados e arrastáveis com alças
(ombro-cabeça-ombro e invertido, topo/fundo duplo, triângulos
ascendente/descendente/simétrico, cunhas de alta/baixa, bandeira, flâmula,
retângulo de consolidação, canal e xícara com alça), com nome, pontos,
pescoço/suporte/resistência e alvo apenas geométrico rotulado
"não é previsão"; **pool Fibonacci** completo (retração, extensão, expansão,
retração baseada em tendência, leque, arcos, círculos, zonas de tempo e
canal), com níveis configuráveis no painel Meus desenhos (mostrar/ocultar,
valor, cor, preço/%, estender linhas, adicionar nível e restaurar padrão);
e clássicas que faltavam (linha estendida, ângulo, cruz, triângulo, caminho
multiponto, curva, pincel/lápis livre, marcador/destaque e setas para
cima/baixo). Tudo persiste por papel+TF no aparelho, com desfazer, lista,
apagar e ímã de OHLC ao criar/mover.

**Identificação automática de padrões** (comportamento do Investing): clicar
no ícone **Padrões** primeiro procura padrões no papel+tempo gráfico atual —
últimos 240 candles reais, pivôs confirmados com 3 candles à direita (sem
look-ahead; rompimento/invalidação só contam em fechamentos após a
confirmação) — e **destaca automaticamente o padrão mais relevante**
(recência + qualidade geométrica declarada + proximidade do preço ao
nível-chave + status formando/perto de rompimento; invalidado nunca é o
destaque se houver formando/rompido). A formação aparece **sombreada em
laranja translúcido** sobre os candles, com contorno, etiqueta com o nome e
linha pontilhada do nível-chave, e o gráfico **projeta o futuro** a partir
dos últimos candles: caminho tracejado além do último candle até a zona do
alvo geométrico, com gatilho, invalidação, horizonte estimado em candles do
TF e cenários de confirmação e de falha (distâncias em % e alvo/risco em R
quando há stop geométrico). É projeção geométrica do padrão, **não garantia
nem previsão certa**, e a nota não é probabilidade de lucro. O painel do
padrão relevante mostra o que falta para confirmar; tocar em outro padrão da
lista troca a projeção, e **Salvar como desenho editável** grava a formação
como desenho normal (arrastável, salvo por papel+TF). Detectores:
ombro-cabeça-ombro/invertido, topo/fundo duplo, triângulos, cunhas,
bandeira/flâmula, retângulo/consolidação, canal de alta/baixa, xícara com
alça e **xícara com alça invertida**. **Desenhar padrão manual** mantém os
15 padrões por pontos. As etiquetas do padrão (nome, gatilho, alvo,
invalidação e horizonte) são posicionadas juntas com **anti-colisão** —
nenhuma sobrepõe a outra — e cada uma é arrastável, com posição salva no
aparelho. Se nenhum padrão passar no critério, o painel diz
isso sem forçar resultado. Recalcula ao trocar papel ou tempo gráfico.

## Radar B3 (radar.html)

Módulo à parte: universo de papéis da B3 pelo catálogo brapi
(acoes/units, FIIs, ETFs, FI-Agro, FI-Infra, FIP, FIDC e BDRs; fora:
opcoes, futuros, debentures e indices), metricas diarias reais do Yahoo
(delay ~15 min) geradas por `scripts/build_radar.py` em
`data-radar/radar.json`. Radar do dia ordena por score configuravel
(tendencia, momentum, volume, rompimento, Flow.IA diario, liquidez) com
gatilho/stop/alvo geometricos; subradar filtra por segmento e preco
nominal baixo (nao e valuation — sem P/L na fonte gratuita). Triagem,
nao recomendacao. Clicar num papel abre o Grafico Pro (?ticker=).
Tambem vive como modulo no bloco direito do Grafico Pro: o botao
"+ Adicionar" abre o menu de modulos (Radar, Posicao/Ordens, Book,
Negocios, Adicionar papel) e o bloco alterna entre Radar embutido
(abas Radar do dia / Segmentadas baratas / Universo, busca, liquidez,
preco maximo; clicar carrega o papel no grafico sem sair da tela) e o
bloco de ordens, com estado e largura salvos por modulo e aba Radar no
celular. Ranking e filtros sao compartilhados via `js/radar-core.js`
(tela cheia e modulo usam a mesma regra); o botao "Tela cheia" do
modulo abre o radar.html.
