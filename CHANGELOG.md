# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não publicado]

### Alterado

- Os comandos do README usam `zuckpay-mcp@latest`: sem isso, o `npx` pode continuar
  abrindo uma versão antiga guardada no computador.

## [0.5.0] - 2027-01-01

### Adicionado

- **Limite por dia.** Na tela de autorização dá para definir a soma máxima das
  cobranças em 24 horas. Quem confere é a API, por conexão. Uma cobrança repetida com
  o mesmo `external_id_client` e valor conta uma vez só.

## [0.4.1] - 2027-01-01

### Corrigido

- **Contas com lista de IPs.** A tela de autorização dizia que a credencial estava
  errada. Agora explica que a conta só aceita IPs autorizados e como liberar uma
  conexão no painel, sem abrir a conta inteira.

## [0.4.0] - 2027-01-01

### Alterado

- **`external_id_client` agora é obrigatório** em `createPixCharge`,
  `createSpeiCashin` e `createPayPalOrder`. Sem ele, repetir a chamada depois de
  um erro podia criar uma segunda cobrança. Quem chama as tools por código
  precisa passar a enviar o campo; a API em si não mudou.
- **`splits` e `urlnoty` vêm desligados.** Quem usa precisa liberar na conexão:
  `ZUCKPAY_ALLOW_SPLITS=true` no modo local, a opção na tela de autorização no
  OAuth, ou o header `X-ZuckPay-MCP-Allow-Splits: true` com `Basic`. Conexões OAuth
  já feitas continuam criando cobranças, mas sem divisão até reconectar.
- `createPixCharge` mostra no resultado a divisão da venda e a URL do aviso de
  pagamento, para o usuário conferir.

- **SPEI e PayPal marcados como "em breve"** no README, no guia da API e na descrição
  das ferramentas. A API está sem os dois e responde 503, sem criar cobrança. As
  ferramentas continuam registradas e voltam a funcionar junto com a API.

- **Página de autorização do OAuth redesenhada.** Agora mostra o logo da ZuckPay
  ligado ao do aplicativo (Claude), uma lista clara do que o aplicativo pode e não
  pode fazer (saque nunca), mensagens de erro mais visíveis e layout que se ajusta
  ao celular. Tudo em CSS e SVG embutidos, sem JavaScript nem arquivo externo. A
  política de segurança da página só ganhou `img-src data:`, para o logo embutido.

### Adicionado

- **Limites por conexão**, definidos pelo dono da conta fora da conversa: somente
  leitura, valor máximo por cobrança em reais e divisão da venda.
- **Uma credencial por conexão OAuth.** O token deixa de carregar o Client Secret do
  dono: leva uma credencial só daquela conexão, com os limites conferidos pela API e
  cancelável no painel sem afetar as outras. Se a API ainda não tiver o recurso, a
  conexão funciona como antes. Conexões já feitas mudam ao reconectar.
- **Registro de ações no modo hospedado**: uma linha por tool chamada, sem
  argumentos nem dados do comprador, e com a credencial só como hash.
- **Origem da chamada.** O MCP informa à API qual assistente fez a chamada, nos
  headers `X-ZuckPay-Source`, `X-ZuckPay-Channel`, `X-ZuckPay-Agent` e
  `X-ZuckPay-Agent-Version`. O nome é declarado pelo aplicativo: serve para
  rastrear, não para autorizar. O corpo da cobrança não muda, e nada da conversa
  nem dos dados do comprador é enviado nesses headers.

- **Conexão pelo botão de conector (OAuth) no modo HTTP.** O Claude e outros
  clientes que só sabem OAuth agora conseguem conectar em `/mcp`: o seller clica
  em Vincular, cola o Client ID e o Client Secret numa página da ZuckPay, e o
  acesso é renovado sozinho. Antes dava "não foi possível se conectar", porque
  o servidor só aceitava `Basic`.
  - OAuth 2.1 com PKCE S256 obrigatório, registro automático do cliente e
    metadados de descoberta. O `Basic` continua igual.
  - Sem banco: client_id, código, access token (1 h) e refresh token (30 dias)
    são blocos cifrados com AES-256-GCM. A credencial nunca fica legível.
  - O Client ID e o Client Secret são conferidos na API antes de liberar o acesso.
  - Só voltam para endereços de clientes MCP conhecidos; CSRF e limite de
    tentativas no formulário.
  - Só liga com `MCP_PUBLIC_URL` e `MCP_OAUTH_SECRET`. Sem elas, nada muda.

### Corrigido

- **O limite de requisições por IP somava todos os clientes no Railway.** O
  Railway manda "cliente, borda" no `X-Forwarded-For`, e o servidor lia o último,
  que é a máquina da borda. Quem entrava pela mesma borda dividia os 60
  por minuto. Agora, no Railway, o IP vem do `X-Real-IP`, gravado pela borda.
- Quem conecta por OAuth conta só no limite por credencial. O Claude e o ChatGPT
  chamam de poucos IPs, divididos por todos os usuários deles, e um seller gastaria
  o limite do outro. Token inválido e `Basic` continuam contando por IP.

### Segurança

- A publicação no npm passa por um ambiente do GitHub que só aceita tags `v*`,
  e essas tags só a conta dona do repositório pode criar.

## [0.3.2] - 2026-12-29

Correções achadas ao comparar o MCP com o que a API responde em produção.
Nenhuma tool mudou de nome nem de parâmetros. O que ficou mais estrito foi o
valor mínimo do SPEI, que agora é o mesmo que a API já exigia.

### Corrigido

- **Cobrança reaproveitada aparecia como nova.** Quando já existe uma cobrança
  com o mesmo `external_id_client`, a API a devolve em vez de criar outra, e
  avisa com um campo diferente em cada método: `idempotency` no PIX,
  `idempotent` no SPEI e `duplicate` no PayPal. O MCP só lia o do PIX. No SPEI e
  no PayPal respondia "criada ✅", e no PayPal, mesmo com a ordem já PAGA,
  mandava enviar o link ao pagador.
- **PIX reaproveitado vinha sem o copia-e-cola.** Nesse caso a API manda o
  código só em `pix_code`, e o MCP procurava só em `qrcode`.
- **Valor errado na cobrança reaproveitada.** O resultado mostrava o valor
  pedido na chamada, e não o da cobrança devolvida. Agora mostra o valor real e
  avisa quando os dois são diferentes.
- `getTransactionStatus` nunca mostrava a data do pagamento, que a API manda em
  `confirmed_date`. E, em PIX pendente há tempo demais, mandava consultar de novo
  em alguns segundos, quando a API já não consulta a adquirente por ele.
- `listProducts`, `getProduct`, `listCourses` e `listInfractions` mostravam
  "(sem id)", porque a API manda esses IDs como número.
- `createSpeiCashin` aceitava valores a partir de MX$ 5,00, mas a API recusa
  abaixo de MX$ 20,00.
- `capturePayPalOrder`: com o pagamento em análise no PayPal, orienta a
  acompanhar a transação em vez de capturar de novo.
- `getStore` e `getProduct` tratam "não existe" como resposta, não como falha.
- Referência `zuckpay://docs/api`: sai o endpoint de saque, que não existe mais
  na API, e sai o "bloqueado D+2", porque o prazo varia por método e conta.
  Entram o campo `pix_code`, as marcas de cobrança reaproveitada e os erros 403,
  404, 409, 422 e 429.
- README: com credenciais longas, o comando do servidor hospedado gerava um
  header inválido no Linux, onde o `base64` quebra a linha em 76 caracteres.
- README, seção Segurança: campo desconhecido é descartado, e não rejeitado como
  o texto dizia; toda consulta GET é refeita em falha de rede, não só a de
  status; e a varredura de PII roda em quatro tools, não em todas.

### Adicionado

- Testes que executam as 20 tools, do cliente MCP até a requisição HTTP, com
  respostas no formato da API em produção. Antes, 17 delas nunca eram executadas
  nos testes.
- Testes que comparam a documentação com o código: tools do README, variáveis de
  ambiente e versão do `server.json`.
- README: comandos para Windows e as variáveis `MCP_TRUST_PROXY_HOPS` e
  `MCP_MAX_CONNECTIONS`, que só estavam no `.env.example`.
- `SECURITY.md`: e-mail para avisar vulnerabilidades, sem precisar ter conta.
- Dependabot, com um PR por semana para o npm e um por mês para as GitHub
  Actions. Atualização de versão maior fica de fora; correção de segurança, não.
- CI no Node 24 e no 26, e um teste que abre o servidor no Node 18.17, o mínimo
  declarado no pacote.

### Alterado

- `createPayPalOrder` orienta o modelo a sempre mandar `external_id_client`, como
  PIX e SPEI já faziam.
- README: a ZuckPay é apresentada como plataforma de tecnologia de pagamentos.

## [0.3.1] - 2026-12-29

Passada de segurança. Nada aqui muda a forma de chamar as tools de leitura.

### Segurança

- **Rate limit era burlável por header.** `clientIp()` lia o PRIMEIRO valor de
  `X-Forwarded-For`, que é escrito pelo cliente. Com `MCP_TRUST_PROXY=true`
  (o caso do Railway), bastava mandar um XFF diferente por request pra abrir
  janela nova toda vez e, de quebra, inflar o mapa de contadores até derrubar
  o processo por memória. Agora o IP vem do fim da cadeia pra dentro, com
  `MCP_TRUST_PROXY_HOPS` (padrão 1) dizendo quantos proxies são confiáveis, e
  todo hop passa por `net.isIP()` antes de virar chave.
- **Teto de memória no rate limiter.** O mapa de janelas agora tem limite de
  chaves (20.000); cheio, faz sweep e só então recusa. Negar request é
  degradação temporária; OOM derruba todos os tenants.
- **Rate limit por credencial**, além do por IP (4x o limite de IP), para um
  tenant vindo de muitos IPs não consumir o serviço compartilhado sozinho.
  A chave é hash SHA-256 truncado do `client_id` — nunca o valor cru.
- **ReDoS na varredura de PII.** O regex de e-mail em `assertNoRawPii` tinha
  backtracking quadrático (24 KB de texto = ~400ms; 100 KB travava por
  segundos). Como ele varre toda string de todo payload e o modo HTTP é
  single-thread compartilhado, uma descrição longa de um tenant congelava o
  serviço pra todos. A detecção agora é linear, ancorada no `@` e limitada
  às janelas do RFC 5321, com a mesma semântica de antes.
- **DDoS por batch JSON-RPC (o mais grave desta rodada).** O rate limit conta
  requests HTTP, mas o transporte da SDK processava arrays JSON-RPC no topo do
  body. Medido em ataque contra esta versão antes do fix: um POST de 249 KB com
  5.000 entradas devolveu **101 MB em 3,7s valendo 1 hit no limiter** —
  amplificação de 406x, com credencial FALSA, porque o portão de auth valida
  formato e não a credencial. A 60 req/min isso é ~6 GB/min de egress e mais
  CPU do que o processo tem, partindo de um IP só; com credencial válida
  seriam 5.000 chamadas à API ZuckPay num único POST. Batch agora é recusado
  com -32600 (o MCP removeu batching na revisão 2025-06-18, então recusar é o
  comportamento correto). Resposta máxima por request caiu de 101 MB para
  ~20 KB.
- **Rate limit passou a valer em todas as rotas.** `limiter.check()` rodava
  depois dos returns de `/healthz`, 404 e 405 — essas rotas aceitavam flood
  sem teto nenhum.
- **Teto de conexões simultâneas** (`MCP_MAX_CONNECTIONS`, padrão 512): o rate
  limit conta requests, então sockets abertos que nunca completam um request
  não passavam por ele.
- **Stack trace com credencial em erro não tratado.** O modo HTTP não tinha
  handler de `uncaughtException`/`unhandledRejection`, e o padrão do Node
  imprime a stack inteira em stderr. Somado a isso, o catch externo logava
  `err.message` sem redação (o redactor é por tenant e não está em escopo
  ali). Nos três pontos agora sai só o NOME do erro; o diagnóstico completo e
  redigido continua saindo de dentro de `handleMcpPost`.
- Dependências: piso de `@modelcontextprotocol/sdk` subiu de `^1.12.0` para
  `^1.29.0` e `tsup` de `^8.2.0` para `^8.5.1`. O piso antigo permitia
  resolver versões com advisory conhecido, e era o que scanners de registry
  reportavam. `npm audit` agora zera em prod e em dev.
- Dependências atualizadas de novo em dezembro, antes da publicação no npm,
  porque o `npm audit` voltou a acusar falhas altas e críticas:
  `@modelcontextprotocol/sdk` a partir de `^1.32.3`, `zod` de `^3.25.30` para
  `^4.6.7` e versões internas no `package-lock.json`. Essa atualização não
  mudou nome, campos nem comportamento de nenhuma tool. A validação `.strict()`
  dos handlers segue igual; só a descrição do schema deixou de trazer
  `additionalProperties: false` em 12 tools.

### Removido

- **Tool `createPixWithdraw`.** `/v3/pix/withdraw` passou a exigir PIN do
  vendedor e o MCP nunca enviou esse campo — a tool respondia 400 em 100% das
  chamadas. A correção NÃO é aceitar o PIN por parâmetro: isso colocaria o
  segundo fator do vendedor na conversa do assistente e no histórico do
  cliente MCP. `ZUCKPAY_ENABLE_WITHDRAW` continua aceita, mas só emite aviso.
  Saques seguem pelo painel. O módulo continua versionado e testado para o dia
  em que o gateway tiver um token de saque pré-autorizado, com escopo e prazo.

### Corrigido

- **Cobranças duplicadas em retry.** `createPixCharge` e `createSpeiCashin`
  agora instruem o modelo a sempre mandar `external_id_client` e a reusar o
  mesmo valor ao repetir uma chamada — é a chave de idempotência que a API já
  implementa (`GET_LOCK` + reuso da cobrança pendente). `createSpeiCashin`
  nem sequer expunha o campo, então toda cobrança SPEI era duplicável. O
  resultado agora diz quando a cobrança foi REAPROVEITADA em vez de criada, e
  avisa explicitamente quando foi criada sem chave de idempotência.
- Os 21 tools declaram os quatro hints (`readOnlyHint`, `destructiveHint`,
  `idempotentHint`, `openWorldHint`) explicitamente; 13 declaravam só dois.
- `VERSION` e a `version` do `package.json` agora têm teste de sincronia — a
  divergência já custou 2 dias de `/healthz` reportando versão errada.

## [0.3.0] - 2026-07-20

### Adicionado

- 12 tools somente-leitura para consultar a própria conta: `getSalesToday`,
  `listProducts`, `getProduct`, `listCourses`, `listSubscriptions`,
  `listInfractions`, `getReferralStats`, `getStore`, `listAcquirerRoutes`,
  `listPaymentLinks`, `listIntegrationKeys` e `listWebhooks`.
- CPF, e-mail e telefone saem mascarados. As tools de infrações, assinaturas e
  Indique & Ganhe recusam a resposta se sobrar CPF, CNPJ ou e-mail em claro.
- README: seção "Sua conta", com exemplos de pedidos.

## [0.2.1] - 2026-07-17

### Corrigido

- `VERSION` em `src/config.ts` estava hardcoded em `"0.2.0"` (não lida do
  `package.json` porque o Dockerfile só copia `dist/` pro estágio final) —
  o bump desta mesma versão esqueceu de atualizar essa constante, então
  `/healthz` reportou "0.2.0" por 2 dias com o código já certo rodando.
- `getCardGateways`: o resumo textual agora interpreta o formato real de
  `GET /v3/card/keys` (objeto com `stripe` e `nationalCard`) — antes dizia
  "nenhum gateway configurado" mesmo com Stripe e cartão nacional ativos.
  O formato legado em array segue suportado como fallback.
- `getBalance`: o saldo bloqueado deixa de ser rotulado "liberação D+2" —
  o prazo real varia por método (PIX D+0; cartão conforme a conta, ex. D+8).

### Alterado

- README: nova seção "Cartão: como o MCP se encaixa" explicando o fluxo de
  recebimento no cartão (Stripe internacional + cartão nacional BRL) e por
  que a cobrança direta de cartão fica fora do MCP (PCI DSS).

## [0.2.0] - 2026-07-17

### Adicionado

- Tools somente-leitura `listTransactions` (filtros por status/tipo/método/período
  + paginação por cursor) e `getBalance` (saldos e limites de saque) — exigem os
  endpoints `GET /v3/transactions` e `GET /v3/balance` da API.
- Modo HTTP multi-tenant (`dist/http.js`): Streamable HTTP stateless em `node:http`
  puro; cada request autentica com a própria credencial via `Authorization: Basic`.
  Rate limit por IP, body máximo de 256 KB, timeouts anti-slowloris, `/healthz`.
- `Dockerfile` (node:22-alpine, usuário non-root, HEALTHCHECK) e `railway.toml`.

## [0.1.0] - 2026-07-17

### Adicionado

- Servidor MCP stdio com 6 tools padrão: `createPixCharge`, `getTransactionStatus`,
  `createSpeiCashin`, `createPayPalOrder`, `capturePayPalOrder`, `getCardGateways`.
- Tool opcional `createPixWithdraw` atrás de `ZUCKPAY_ENABLE_WITHDRAW=true`
  (limites R$ 50,00–R$ 20.000,00, confirmação explícita obrigatória).
- Resource `zuckpay://docs/api` com referência da API v3 e validação do
  webhook assinado (HMAC-SHA256) em Node.js e PHP.
- Prompt guiado `criar-cobranca-pix`.
- Núcleo seguro: máscara de segredos em toda saída, validação zod estrita,
  timeout de 30s, sem retry em POST, `redirect: "error"`.
