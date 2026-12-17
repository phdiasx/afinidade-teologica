# Afinidade teológica

Teste de 20 afirmações que estima a afinidade de quem responde com oito tradições cristãs (Católica, Ortodoxa, Luterana, Reformada, Wesleyana, Batista, Pentecostal e Liberal) e com 21 teólogos.

O site é um único `index.html` estático. Não há backend, cookies, armazenamento local nem rastreamento: crença religiosa é dado pessoal sensível (LGPD, art. 5º, II), então todo o cálculo acontece no navegador. A página declara uma Content-Security-Policy com `default-src 'none'`, o que faz o próprio navegador bloquear qualquer conexão de rede, e só executa os dois scripts cujos hashes SHA-256 estão na política. A fonte (EB Garamond, SIL Open Font License 1.1) vai embutida.

## Estrutura

| Arquivo | Função |
|---|---|
| `index.html` | O site publicado, gerado pelo build. |
| `src/page.html` | Fonte do site. O primeiro `<script>` é só configuração (`window.QUIZ_CONFIG`: escala, eixos, perguntas, tradições, teólogos, desempates); o segundo é a lógica. |
| `src/fonts/` | EB Garamond, subconjunto latino, woff2. |
| `build.py` | Embute a fonte e grava os hashes dos scripts na CSP. |
| `tests/acceptance.cjs` | Critérios de aceite num Chromium real (Playwright). |

Depois de editar `src/page.html`, rode `python3 build.py`. Editar `index.html` à mão quebra a CSP, porque o hash dos scripts deixa de bater.

## Modelo

Cada eixo vai de 0 a 100 e tem quatro afirmações, duas diretas e duas invertidas:

| Eixo | 0 | 100 |
|---|---|---|
| A Autoridade | só a Escritura | Escritura, Tradição e Magistério |
| G Salvação | monergismo | sinergismo |
| S Sacramentos | memorial | meio eficaz de graça |
| D Dons espirituais | cessaram | plenamente atuais |
| E Leitura bíblica | inerrância | histórico-crítica |

Respostas valem 0, 25, 50, 75 ou 100; nas invertidas, 100 menos o valor. O eixo é a média das respostas dadas; "não sei" sai da média. Afinidade = 1 − d / dmax, com d a distância euclidiana e dmax = 100·√k nos k eixos com resposta.

Empate: menos de 5 pontos percentuais entre os dois primeiros abre uma pergunta específica do par (há uma para cada um dos 28 pares). A escolha muda a ordem, não os percentuais.

Perfil indefinido: menos de 6 respostas com posição, menos de 3 eixos com dados, ou vetor a menos de 7,5 pontos (média quadrática) do centro. A última regra pega também quem concorda com tudo, já que as invertidas anulam as diretas.

### Vetores: proposta original e ajustes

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

Para incluir a auditoria WCAG, instale `axe-core` e aponte `AXE_PATH` para `axe.min.js`. As capturas e o relatório JSON vão para `../capturas` (ou para `SHOTS`).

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
3. Envie o arquivo `index.html` (ou deixe o build vazio e o diretório de saída como `/` se conectar o repositório).
4. O site fica em `https://NOME-DO-PROJETO.pages.dev`.

O GitHub Pages registra o IP de quem acessa em logs de servidor, como qualquer hospedagem; a página em si não coleta nada.
