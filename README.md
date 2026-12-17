# Afinidade teológica

Teste de 25 perguntas de múltipla escolha que estima a afinidade de quem responde com oito tradições cristãs (Católica, Ortodoxa, Luterana, Reformada, Wesleyana, Batista, Pentecostal e Liberal) e com 21 teólogos.

O site é estático: `index.html`, `creditos.html`, a fonte em `fonts/` e os retratos em `img/`. Não há backend, cookies, armazenamento local nem rastreamento: crença religiosa é dado pessoal sensível (LGPD, art. 5º, II), então todo o cálculo acontece no navegador. A página declara uma Content-Security-Policy com `default-src 'none'` e libera só o próprio domínio para fonte, imagens e `fetch` (usado para montar a imagem de download); scripts só rodam se o hash SHA-256 estiver na política. A página de créditos não tem script nenhum.

## Visual

Sem serifa (Geist, SIL Open Font License 1.1), fundo `#FFF`, texto `#111` e uma única cor de destaque, `#2F5BFF`, com tema escuro equivalente. Hierarquia por tamanho e peso. Um rodapé com a autoria e o aviso "Em desenvolvimento" aparece em todas as telas, menos na de pergunta. Regras verificadas pelos testes:

- corpo com 18 px ou mais, peso 400 ou mais;
- contraste de 7:1 ou mais em todo texto visível, nos dois temas (o azul de destaque, 5,2:1 sobre branco, nunca é usado em texto);
- nenhum `opacity`, `filter`, `backdrop-filter` ou `text-shadow` em elementos visíveis;
- gráficos em SVG; a imagem para baixar é um SVG de 360×640 rasterizado em 3x (1080×1920).

Telas: início (título, frase, botão); pergunta (pergunta de até 15 palavras, quatro ou cinco alternativas de até 14 palavras em ordem sorteada, com atalhos de 1 a n no teclado pela posição na tela, "não sei" e progresso; cada pergunta entra deslizando no sentido da navegação); resultado (retrato do teólogo mais próximo, tradição, percentual e uma frase sobre a tradição; abaixo, uma régua por tema com os dois polos escritos, a sua posição, a da tradição e uma frase sobre cada uma; as três tradições mais próximas, com o tema que mais separa você da 2ª colocada; ranking completo, radar, quadrante e respostas decisivas em "Ver detalhes", fechado por padrão).

## Estrutura

| Arquivo | Função |
|---|---|
| `index.html`, `creditos.html` | Páginas publicadas, geradas pelo build. Não edite à mão. |
| `src/page.html` | Fonte do site. O primeiro `<script>` é só configuração (`window.QUIZ_CONFIG`: eixos, perguntas e alternativas, tradições, teólogos, desempates); o segundo é a lógica. |
| `src/base.css` | Tokens de cor, tipografia e componentes comuns às duas páginas. |
| `src/credits.json` | Origem, autor e licença de cada retrato; gerado por `tools/portraits.py`. |
| `fonts/geist-latin.woff2` | Geist, subconjunto latino, eixo de peso 100–900. |
| `img/*.webp` | Retratos 800×800. |
| `tools/portraits.py` | Busca, verificação de licença e tratamento dos retratos. |
| `favicon.svg`, `favicon-48.png`, `apple-touch-icon.png`, `tools/favicon.cjs` | Ícone do site; os PNG saem do SVG com `node tools/favicon.cjs`. |
| `og-image.png`, `tools/og.html`, `tools/og-image.cjs` | Imagem de prévia para links compartilhados (1200×630) e o modelo que a gera: `node tools/og-image.cjs`. |
| `build.py` | Injeta CSS e retratos, grava os hashes dos scripts na CSP e gera `creditos.html`. |
| `tests/acceptance.cjs` | Critérios de aceite num Chromium real (Playwright). |

Depois de editar `src/`, rode `python3 build.py`. Editar `index.html` à mão quebra a CSP, porque o hash dos scripts deixa de bater.

## Retratos

`python3 tools/portraits.py fetch` acha cada teólogo no Wikidata (confere se é humano e o ano de nascimento), lê a imagem associada (P18), abre a página do arquivo no Commons e só aceita domínio público ou Creative Commons, com o nome da pessoa na descrição ou nas categorias. O original vai para `tools/cache/` (fora do Git). `python3 tools/portraits.py process` recorta a figura (rembg), centraliza o rosto (OpenCV, com ajuste manual quando a detecção falha), converte para preto e branco de alto contraste sobre `#2F5BFF` e grava `img/<id>.webp` em 800×800. Quem não tem imagem com licença válida aparece com as iniciais. Nenhum rosto é gerado por IA. Autor, licença e link de cada imagem ficam em `creditos.html`.

## Modelo

Cada eixo vai de 0 a 100 e tem cinco perguntas:

| Eixo | 0 | 100 |
|---|---|---|
| A Autoridade | só a Escritura, igreja local autônoma | Escritura, Tradição e Magistério, bispos em sucessão |
| G Salvação | monergismo | sinergismo |
| S Sacramentos | memorial | meio eficaz de graça |
| D Dons espirituais | cessaram | plenamente atuais |
| E Leitura bíblica | simbólica, histórico-crítica | ao pé da letra, sem erro |

Em cada eixo, 100 é o polo que afirma mais: mais fontes de autoridade, mais participação humana, mais eficácia nos ritos, mais dons em ação, mais leitura literal. Até a versão de dezembro de 2026, o eixo E tinha o sentido contrário (0 = inerrância), e o radar, que desenha o 0 no centro, deixava esse eixo quase vazio para sete das oito tradições. O eixo foi refletido (100 − valor) nos vetores das tradições, dos teólogos e nas alternativas. Refletir um eixo nos dois lados da conta não muda nenhuma distância, então nenhum percentual mudou; os testes refazem as afinidades nos dois sentidos.

As perguntas de Autoridade incluem governo da igreja (congregação, presbitério, sínodo, bispos) e sucessão apostólica; as de Leitura bíblica tratam separadamente da criação, de Jonas, dos milagres, de erros na Bíblia e de salvação universal.

Cada alternativa tem uma posição no eixo (`v`: 0, 25, 50, 75 ou 100), que é o valor da resposta. O eixo é a média das respostas dadas; "não sei" sai da média. Afinidade = 1 − d / dmax, com d a distância euclidiana e dmax = 100·√k nos k eixos com resposta.

Empate: menos de 5 pontos percentuais entre os dois primeiros abre uma pergunta específica do par (há uma para cada um dos 28 pares). A escolha muda a ordem, não os percentuais.

Perfil indefinido: menos de 6 respostas com posição, menos de 3 eixos com dados, ou vetor a menos de 7,5 pontos (média quadrática) do centro. Herdada do formato de escala, a regra conta uma alternativa de posição 50 como resposta sem posição; isso só pesa para quem escolhe quase sempre a alternativa do centro.

### Alternativas

Cada alternativa descreve uma posição, não uma igreja, e nenhuma cita tradição ou teólogo. O campo `like` registra quais tradições ela descreve: em cada pergunta, cada uma das oito aparece em exatamente uma alternativa. O campo não entra no cálculo e não aparece na tela; serve para conferir a pergunta e para o teste do respondente-persona. A ordem das alternativas é sorteada a cada visita (e mantida ao voltar), o que substitui as afirmações invertidas da versão anterior como defesa contra responder sempre na mesma posição.

O núcleo de cálculo é o mesmo texto da versão `66e3920`. As perguntas têm `direction: 1`, então o valor de cada resposta entra direto na média.

### Vetores: proposta original e ajustes

A tabela usa o sentido original do eixo E (100 = histórico-crítica); no código, E vale 100 menos o número da tabela.

| Tradição | Original [A, G, S, D, E] | Usado | Motivo |
|---|---|---|---|
| Católica | 95, 65, 100, 60, 35 | 95, **70**, 100, **65**, **45** | Trento: livre-arbítrio coopera e pecado mortal faz perder a graça. Milagres exigidos em canonizações e Renovação Carismática. Divino Afflante Spiritu (1943) e Pontifícia Comissão Bíblica (1993) adotam o método histórico-crítico; Dei Verbum 11 limita a inerrância à verdade "para a nossa salvação". |
| Ortodoxa | 90, 90, 100, 55, 25 | **85**, 90, 100, **60**, 25 | Sem magistério central nem infalibilidade de um bispo. Ícones milagrosos e anciãos espirituais fazem parte da piedade comum. |
| Luterana | 25, 15, 80, 25, 20 | 25, **25**, **85**, 25, 20 | Monergista na conversão, mas rejeita a dupla predestinação e admite que o crente caia da fé. Catecismo Menor e Confissão de Augsburgo: batismo perdoa, presença verdadeira na Ceia. |
| Reformada | 15, 5, 50, 10, 5 | mantido | Coerente com Westminster e Dort. |
| Wesleyana | 30, 80, 50, 50, 20 | mantido | O 30 traduz tradição, razão e experiência sob a Escritura. |
| Batista | 5, 60, 5, 30, 5 | 5, **45**, 5, 30, 5 | O batista típico une livre decisão com segurança eterna; nos itens sobre perder a salvação, responde como monergista. |
| Pentecostal | 10, 85, 10, 100, 5 | mantido | Vetor mais bem definido da lista. |
| Liberal | 40, 80, 30, 30, 95 | 40, **70**, 30, **25**, 95 | Não se organiza em torno de graça x livre-arbítrio e tende ao universalismo. Ceticismo com o sobrenatural leva a discordar de curas hoje. O 40 em Autoridade fica, com ressalva: o eixo mistura "rejeita a suficiência da Escritura" com "aceita o Magistério". |

## Testes

```bash
python3 build.py
```

```bash
node tests/acceptance.cjs
```

Além dos critérios originais (respondente sintético de cada tradição em 1º lugar, perfil indefinido, desempate, sem erros no console, sem rolagem horizontal em 375 px), os testes conferem que o núcleo de cálculo tem o mesmo texto da versão `66e3920`, que os vetores são os mesmos (com E refletido), que as afinidades de mais de 3 mil respondentes batem com uma conta refeita fora da página, com E nos dois sentidos, que cada tradição aparece numa única alternativa por pergunta, que os respondentes persona, mais próximo e preciso de cada tradição a põem em 1º lugar que a régua de cada tema põe você e a tradição na posição certa, e que a prévia de compartilhamento (Open Graph) e o favicon estão completos; conferem também as regras de visual acima, os retratos e os créditos. Para incluir a auditoria WCAG, instale `axe-core` e aponte `AXE_PATH` para `axe.min.js`. As capturas (375 e 1440 px, claro e escuro) e o relatório JSON vão para `../capturas` (ou para `SHOTS`).

## Publicação

### GitHub Pages

1. Crie um repositório público (por exemplo, `afinidade-teologica`) e envie este diretório para a branch `main`.
2. No repositório, abra Settings, depois Pages.
3. Em Build and deployment, escolha Source: Deploy from a branch, Branch: `main`, pasta `/ (root)`, e salve.
4. Em um ou dois minutos o site fica em `https://SEU-USUARIO.github.io/afinidade-teologica/`.

O arquivo `.nojekyll` faz o GitHub servir os arquivos como estão, sem processá-los.

### Cloudflare Pages

1. No painel da Cloudflare, abra Workers & Pages, Create, Pages.
2. Escolha Upload assets (ou conecte o repositório do GitHub).
3. Envie `index.html`, `creditos.html` e as pastas `fonts/` e `img/` (ou deixe o build vazio e o diretório de saída como `/` se conectar o repositório).
4. O site fica em `https://NOME-DO-PROJETO.pages.dev`.

O GitHub Pages registra o IP de quem acessa em logs de servidor, como qualquer hospedagem; a página em si não coleta nada.
