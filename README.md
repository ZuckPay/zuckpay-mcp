<div align="center">
  <a href="https://www.zuckpay.com.br">
    <img src="https://www.zuckpay.com.br/images/zucklogotop.png" alt="Logo da ZuckPay" width="120">
  </a>

  <h1>zuckpay-mcp</h1>

  <p><strong>Servidor MCP oficial da ZuckPay</strong> — pagamentos PIX direto do seu assistente de IA</p>

  <p>
    <a href="https://www.npmjs.com/package/zuckpay-mcp"><img src="https://img.shields.io/npm/v/zuckpay-mcp?color=cb3837&label=npm" alt="Versão no npm"></a>
    <a href="https://github.com/ZuckPay/zuckpay-mcp/actions/workflows/ci.yml"><img src="https://github.com/ZuckPay/zuckpay-mcp/actions/workflows/ci.yml/badge.svg" alt="Status do CI"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-green" alt="Licença MIT"></a>
    <a href="https://glama.ai/mcp/servers/ZuckPay/zuckpay-mcp"><img src="https://glama.ai/mcp/servers/ZuckPay/zuckpay-mcp/badges/score.svg" alt="Avaliação do zuckpay-mcp no Glama"></a>
    <img src="https://img.shields.io/badge/node-%E2%89%A518.17-brightgreen" alt="Node 18.17 ou superior">
  </p>

  <p>
    <a href="https://www.zuckpay.com.br">Site</a> ·
    <a href="https://www.zuckpay.com.br/conta/dev/">Documentação da API</a> ·
    <a href="#modo-http-hospedado-multi-tenant">MCP hospedado</a>
  </p>
</div>

---

Servidor [MCP](https://modelcontextprotocol.io) oficial da **ZuckPay** — crie cobranças PIX (SPEI e PayPal em breve), acompanhe vendas no cartão (Stripe e cartão nacional), consulte transações e saldo, e gerencie sua conta (produtos, cursos, assinaturas, infrações, indique&ganhe e mais) direto do seu assistente de IA (Claude Code, Claude Desktop, Cursor e qualquer cliente MCP).

- **Node puro** — funciona com `npx`/`node`, sem Bun nem build extra.
- **Seguro por padrão** — credenciais só via variáveis de ambiente, máscara de segredos em toda saída, sem ferramenta de saque, dados de cartão jamais trafegam pela IA.
- **2 dependências de runtime** — `@modelcontextprotocol/sdk` e `zod`.

## Em resumo

- **O que é:** servidor MCP oficial da ZuckPay, plataforma brasileira de tecnologia de pagamentos (PIX, cartão, checkout e API).
- **Para quem:** quem usa Claude, Cursor ou outro cliente MCP e quer criar cobranças e consultar vendas e saldo por conversa.
- **O que não faz, por segurança:** não cobra cartão (número e CVV nunca passam pela IA) e não faz saque, que é feito no painel.
- **Licença:** MIT. **Pacote:** `npx -y zuckpay-mcp@latest`. **Site:** https://www.zuckpay.com.br
- **Taxas e prazos da conta:** https://www.zuckpay.com.br/taxas/

## Tools

### Pagamentos

| Tool                   | O que faz                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `createPixCharge`      | Cria cobrança PIX (copia-e-cola + QR Code + checkout hospedado). Exige ID externo; aceita split, webhook e UTMs |
| `getTransactionStatus` | Consulta status por `transactionId` ou pelo seu `external_id_client` (PIX, SPEI e cartão)                       |
| `createSpeiCashin`     | **Em breve.** Cria cobrança SPEI em MXN, a partir de MX$ 20,00, e retorna a CLABE de 18 dígitos (México)        |
| `createPayPalOrder`    | **Em breve.** Cria ordem PayPal em 25 moedas e retorna o link de aprovação                                      |
| `capturePayPalOrder`   | **Em breve.** Captura a ordem depois que o pagador aprova                                                       |
| `getCardGateways`      | Mostra os gateways de cartão da conta — Stripe (internacional) e cartão nacional (BRL) — com as chaves públicas |
| `listTransactions`     | Lista as transações da conta com filtros (status, tipo, método, período) e paginação por cursor                 |
| `getBalance`           | Saldos da conta (disponível, bloqueado em liberação, total) e limites de saque                                  |

### Sua conta (somente leitura)

Tudo escopado à conta autenticada — uma chave de seller nunca enxerga dado de outro seller, e dados de comprador (nome, e-mail, CPF, telefone) chegam **sempre mascarados** (`jo***@gmail.com`, `123.***.***-**`).

| Tool                  | O que faz                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| `getSalesToday`       | Resumo das vendas de hoje: total pago, quantidade, ticket médio, breakdown por método e pendentes |
| `listProducts`        | Lista seus produtos (nome, preço, status, moeda, métodos de pagamento habilitados)                |
| `getProduct`          | Detalha um produto pelo `id`                                                                      |
| `listCourses`         | Lista seus cursos (área de membros): módulos, aulas e nº de alunos matriculados                   |
| `listSubscriptions`   | Assinaturas da conta: produto, status (ativa/cancelada/inativa/pendente), valor, periodicidade    |
| `listInfractions`     | Chargebacks e pedidos de reembolso (Infrações e MED), com status e prazos                         |
| `getReferralStats`    | Seu Indique & Ganhe: total de indicados, comissões pendentes/liberadas e histórico                |
| `getStore`            | Sua loja (vitrine): nome, slug, template, status de publicação e domínio                          |
| `listAcquirerRoutes`  | Rotas de adquirente disponíveis pra sua conta, com taxa de conversão — as mesmas do painel        |
| `listPaymentLinks`    | Seus links de pagamento (valor, método, views, status)                                            |
| `listIntegrationKeys` | Metadados das suas chaves de API (nome, domínio, criação) — **nunca** o client_secret             |
| `listWebhooks`        | Webhooks configurados na conta (URL, eventos, produtos, status)                                   |

Criar/editar/apagar qualquer coisa por aqui **não existe ainda** — escrita é a próxima fase, sempre atrás de confirmação explícita. Ações sensíveis (revelar/rotacionar chave, excluir produto, publicar loja) ficam **só no painel**, por design.

Extras: resource `zuckpay://docs/api` (referência da API + validação do webhook assinado) e prompt `criar-cobranca-pix`.

## Instalação

Gere suas credenciais no painel ZuckPay em **Desenvolvedores → Credenciais API**.

### Claude Code

macOS e Linux:

```bash
claude mcp add zuckpay \
  -e ZUCKPAY_CLIENT_ID=seu_client_id \
  -e ZUCKPAY_CLIENT_SECRET=seu_client_secret \
  -- npx -y zuckpay-mcp@latest
```

Windows, no Prompt de Comando (cmd) e em uma linha só:

```bat
claude mcp add zuckpay -e ZUCKPAY_CLIENT_ID=seu_client_id -e ZUCKPAY_CLIENT_SECRET=seu_client_secret -- npx -y zuckpay-mcp@latest
```

> No PowerShell esse comando pode falhar: se o Claude Code foi instalado pelo npm, o PowerShell descarta o `--`.

### Claude Desktop / Cursor

`claude_desktop_config.json` (ou `.cursor/mcp.json`), igual no Windows, no macOS e no Linux:

```json
{
  "mcpServers": {
    "zuckpay": {
      "command": "npx",
      "args": ["-y", "zuckpay-mcp@latest"],
      "env": {
        "ZUCKPAY_CLIENT_ID": "seu_client_id",
        "ZUCKPAY_CLIENT_SECRET": "seu_client_secret"
      }
    }
  }
}
```

### Variáveis de ambiente

| Variável                  | Obrigatória | Descrição                                                                                                               |
| ------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| `ZUCKPAY_CLIENT_ID`       | ✅          | Client ID da integração                                                                                                 |
| `ZUCKPAY_CLIENT_SECRET`   | ✅          | Client Secret da integração                                                                                             |
| `ZUCKPAY_READ_ONLY`       | —           | `true` = só consultas: nenhuma cobrança pode ser criada                                                                 |
| `ZUCKPAY_MAX_CHARGE_BRL`  | —           | Valor máximo por cobrança, em reais (ex.: `500` ou `500,00`). Com ele, só cobranças em reais                            |
| `ZUCKPAY_ALLOW_SPLITS`    | —           | `true` = permite dividir a venda com outras contas (`splits`) e avisar outro endereço (`urlnoty`). Desligado por padrão |
| `ZUCKPAY_ENABLE_WITHDRAW` | —           | Sem efeito desde a 0.3.1: só mostra um aviso (veja [Segurança](#segurança))                                             |
| `ZUCKPAY_BASE_URL`        | —           | Override da base da API (somente `https://`; padrão `https://www.zuckpay.com.br/conta`)                                 |

## Exemplos de uso

> "Cria uma cobrança PIX de R$ 97,00 pro cliente João Silva, CPF 123.456.789-01, joao@email.com, (11) 99999-8888, com ID externo PEDIDO-4512"

> "Qual o status da transação do pedido PEDIDO-4512?"

> (em breve) "Cria uma ordem PayPal de US$ 50 pro comprador Mike Ross, mike@email.com"

> "Lista minhas vendas de cartão pagas neste mês e diz quanto ainda está em liberação"

> "Quanto eu vendi hoje? Divide por método de pagamento"

> "Tenho algum chargeback ou pedido de reembolso aberto?"

> "Como tá meu Indique & Ganhe? Quanto tenho de comissão pra liberar?"

> "Lista minhas assinaturas ativas e me diz qual produto tem mais assinantes"

## Cartão: como o MCP se encaixa

O MCP **acompanha** as vendas de cartão, mas **não cria** cobrança de cartão — e isso é proposital (veja [Segurança](#segurança)):

| O que você quer fazer                        | Como fazer                                                                                                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cobrar no cartão                             | Checkout hospedado ou link de pagamento da ZuckPay — o dado do cartão nunca passa pela IA                                                                             |
| Ver os gateways de cartão da conta           | `getCardGateways` — Stripe (internacional) e cartão nacional (BRL), com as chaves públicas de tokenização                                                             |
| Conferir se uma venda de cartão foi paga     | `getTransactionStatus` com o `transactionId` ou o seu `external_id_client`                                                                                            |
| Listar as vendas de cartão de um período     | `listTransactions` com `payment_method: credit_card`                                                                                                                  |
| Ver quanto de cartão ainda está em liberação | `getBalance` — o saldo bloqueado inclui vendas de cartão aguardando o prazo da conta (o prazo do cartão está em https://www.zuckpay.com.br/taxas/); PIX libera em D+0 |

**Por que o MCP não cobra cartão?** PCI DSS: número e CVV jamais devem trafegar pelo contexto de um LLM. A tokenização acontece no navegador do pagador, dentro do checkout hospedado — e o MCP entra depois, para consultar status, listar vendas e conferir o saldo.

## Segurança

- **Credenciais**: aceitas SOMENTE via variáveis de ambiente — nunca por argumento de linha de comando (vazaria na lista de processos) nem por parâmetro de tool. A autenticação vai apenas no header `Authorization: Basic`, jamais no corpo JSON.
- **Máscara de segredos**: toda string que sai do processo (resultado de tool, erro, log em stderr) passa por um redactor que mascara o client_id, o client_secret e a forma base64 de ambos.
- **Sem saque pela IA**: desde a 0.3.1 a tool `createPixWithdraw` não é registrada, nem com `ZUCKPAY_ENABLE_WITHDRAW=true`. O saque exige o PIN do vendedor, e o PIN não deve passar pela conversa do assistente. Saques são feitos no painel da ZuckPay.
- **Limites por conexão**: o dono da conta escolhe, fora da conversa, se a conexão é só de consulta, o valor máximo por cobrança e por dia e se pode dividir a venda. O assistente não consegue mudar. Dividir a venda (`splits`) e avisar outro endereço (`urlnoty`) vêm **desligados**. No OAuth e nas conexões criadas no painel, a API confere esses limites. Com a chave principal da conta, são uma trava só do MCP, sem limite por dia.
- **Registro de ações (modo hospedado)**: cada tool chamada gera uma linha no log do serviço com horário, tool, assistente, IP, resultado e ID da transação. A credencial entra só como hash. Nunca entram argumentos, dados do comprador nem a conversa.
- **Cartão**: a cobrança direta de cartão **não existe** neste MCP por design — PAN/CVV nunca devem passar pelo contexto de um LLM (PCI DSS). Só as chaves públicas são expostas; a cobrança acontece no checkout hospedado.
- **Sem retry em dinheiro**: requisições POST nunca são repetidas automaticamente; só as consultas (GET) são refeitas, uma única vez e apenas em falha de rede.
- **PII do comprador em barreira dupla**: o servidor já devolve nome/e-mail/CPF/telefone mascarados; ainda assim, `listInfractions`, `listSubscriptions`, `getReferralStats` e `listIntegrationKeys` varrem cada resposta atrás de PII crua (`assertNoRawPii`) e **falham em vez de vazar** se o backend algum dia regredir. Campos como `refund_token` e `client_secret` são bloqueados por nome.
- **Validação estrita**: toda entrada passa por schemas zod antes de qualquer chamada. Valor inválido é recusado, campo desconhecido é descartado, e o corpo enviado à API é montado campo a campo (allowlist).
- Encontrou uma vulnerabilidade? Veja [SECURITY.md](SECURITY.md).

## Webhook assinado (recomendado)

Ao informar `urlnoty`, seu endpoint recebe o postback de confirmação. Contas com webhook secret recebem os headers:

```
X-ZuckPay-Timestamp: <unix_ts>
X-ZuckPay-Signature: t=<unix_ts>,v1=<hex>
```

onde `v1 = HMAC-SHA256("<unix_ts>.<body_cru>", secret)`. Valide sempre sobre o body **cru** e rejeite timestamps velhos (ex.: > 5 min). Exemplo completo em Node.js e PHP no resource `zuckpay://docs/api`.

## Modo HTTP hospedado (multi-tenant)

Além do stdio, o servidor tem um modo **Streamable HTTP stateless** pensado para
hospedagem (ex.: `mcp.zuckpay.com.br`): cada seller conecta o próprio cliente MCP
na URL e autentica **com a própria credencial**, sem instalar nada.

```bash
npm run build && npm run start:http   # POST /mcp + GET /healthz na porta $PORT (padrão 8080)
```

- Autenticação por request: `Authorization: Basic base64(client_id:client_secret)`.
  Nada de credencial em URL/query, e nenhuma credencial é logada.
- Stateless de verdade: nenhum estado entre requests → escala horizontal sem sticky session.
- Endurecimento embutido: rate limit por IP e por credencial (429 + `Retry-After`), teto de
  conexões, body máx. 256 KB, timeouts anti-slowloris, `X-Content-Type-Options: nosniff`, sem CORS.
- Não há tool de saque, nem no modo hospedado nem no local (veja [Segurança](#segurança)).

Cliente (ex.: Claude Code) no macOS e no Linux:

```bash
claude mcp add --transport http zuckpay https://mcp.zuckpay.com.br/mcp \
  --header "Authorization: Basic $(printf 'seu_client_id:seu_client_secret' | base64 | tr -d '\n')"
```

No Windows são dois passos. O primeiro comando mostra a credencial em base64; cole o resultado no segundo:

```bat
powershell -NoProfile -Command "[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('seu_client_id:seu_client_secret'))"
claude mcp add --transport http zuckpay https://mcp.zuckpay.com.br/mcp --header "Authorization: Basic COLE_AQUI"
```

Limites da conexão, em headers opcionais na configuração do cliente (valor inválido recusa a chamada):
`X-ZuckPay-MCP-Read-Only: true`, `X-ZuckPay-MCP-Max-Charge: 500` e `X-ZuckPay-MCP-Allow-Splits: true`.

> Base64 não é criptografia: quem tiver esse valor tem a sua credencial. Trate como senha.

### Conectar pelo botão de conector (OAuth)

Clientes como o **Claude** (Configurações › Conectores › Adicionar conector personalizado)
só sabem conectar por OAuth. Quando o serviço é publicado com `MCP_PUBLIC_URL` e
`MCP_OAUTH_SECRET`, o mesmo endereço `/mcp` passa a funcionar assim:

1. Cole `https://mcp.zuckpay.com.br/mcp` e clique em **Vincular**.
2. Abre uma página da ZuckPay. Cole o seu **Client ID** e o seu **Client Secret** (painel,
   Desenvolvedores › Credenciais API), escolha os limites e clique em **Autorizar acesso**.
   Para mudar os limites depois, desconecte e conecte de novo.
3. Pronto. O Claude volta conectado e renova o acesso sozinho.

Como funciona por dentro, e o que isto garante:

- OAuth 2.1 com **PKCE S256 obrigatório**, registro automático do cliente (RFC 7591) e
  descoberta pelos metadados (RFC 9728 e RFC 8414). O `Basic` continua funcionando igual.
- A página confere o Client ID e o Client Secret **na API ZuckPay** antes de liberar.
  Credencial errada nunca gera código.
- O servidor continua **sem estado e sem banco**: o `client_id`, o código, o access token
  (1 hora) e o refresh token (30 dias) são blocos cifrados com AES-256-GCM que só o serviço
  abre. A credencial nunca aparece em texto no token, no código nem em URL.
- Só voltam para endereços de clientes MCP conhecidos (Claude, ChatGPT, Cursor, editores e
  `localhost`). Qualquer outro `redirect_uri` é recusado no registro. É isso que impede
  desviar o código para um site de terceiro.
- O formulário tem proteção contra CSRF e limite de tentativas por IP e por Client ID.
- **Revogar o acesso:** cada conexão recebe uma credencial própria, com os limites que você
  marcou. Cancele-a em **ZuckPay MCP** no painel e só aquele assistente perde o acesso, na
  hora. Trocar as credenciais da API também derruba todas as conexões feitas com elas.
- **Conta com lista de IPs:** o serviço hospedado não tem IP fixo. No painel, crie uma conexão
  com **Funciona fora da minha lista de IPs** e use os dados dela na tela de autorização.

Variáveis para hospedar o seu próprio serviço HTTP, todas opcionais:

| Variável                          | Padrão  | Descrição                                                                                                                                       |
| --------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                            | `8080`  | Porta do serviço                                                                                                                                |
| `MCP_TRUST_PROXY`                 | `false` | Use `true` só se houver um proxy na frente (Railway, Cloudflare): lê o IP real do `X-Forwarded-For` e, no Railway, do `X-Real-IP`               |
| `MCP_TRUST_PROXY_HOPS`            | `1`     | Quantos proxies confiáveis existem na frente. Na dúvida, deixe 1: contar a mais aceita IP forjado                                               |
| `MCP_RATE_LIMIT_PER_MINUTE`       | `60`    | Requisições por minuto por IP, em cada instância. Por credencial, o limite é 4 vezes este valor. Quem conecta por OAuth conta só por credencial |
| `MCP_MAX_CONNECTIONS`             | `512`   | Teto de conexões simultâneas                                                                                                                    |
| `MCP_PUBLIC_URL`                  | vazio   | Endereço público do serviço (`https://mcp.zuckpay.com.br`). Vazio = OAuth desligado, só `Basic`                                                 |
| `MCP_OAUTH_SECRET`                | vazio   | Segredo que cifra os tokens, mínimo 32 caracteres aleatórios. Obrigatório se houver `MCP_PUBLIC_URL`. Trocar invalida todos os acessos          |
| `MCP_OAUTH_REDIRECT_HOSTS`        | vazio   | Domínios extras (separados por vírgula) aceitos como retorno do OAuth, além dos clientes conhecidos                                             |
| `MCP_OAUTH_RATE_LIMIT_PER_MINUTE` | `10`    | Tentativas por minuto na página de autorização, por IP e por Client ID                                                                          |

Deploy com Docker: `docker build -t zuckpay-mcp . && docker run -p 8080:8080 zuckpay-mcp`
— imagem alpine com usuário non-root e `HEALTHCHECK`. Para Railway, o `railway.toml`
já aponta o Dockerfile e o healthcheck.

## Desenvolvimento

```bash
npm ci
npm run lint && npm run typecheck && npm test
npm run build          # gera dist/index.js (stdio) e dist/http.js (HTTP)
npm run inspector      # debug com o MCP Inspector
```

## Perguntas frequentes

**A ZuckPay tem servidor MCP?** Sim. Este é o servidor oficial, mantido pela ZuckPay, com licença MIT.

**Posso cobrar cartão pela IA?** Não. Por segurança (PCI DSS), o MCP não cria cobrança de cartão; ele só consulta vendas e saldo. A cobrança acontece no checkout hospedado.

**O MCP permite sacar dinheiro?** Não. O saque exige o PIN do vendedor, que não deve passar pela conversa com a IA. Faça o saque no painel da ZuckPay.

**Quais clientes funcionam?** Claude Code, Claude Desktop, Cursor e qualquer cliente compatível com MCP.

**Onde vejo taxas e prazos?** Em https://www.zuckpay.com.br/taxas/.

## Licença

[MIT](LICENSE)
