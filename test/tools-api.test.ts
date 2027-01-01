/**
 * Contrato das tools com a API v3, de ponta a ponta.
 *
 * Cada chamada faz o caminho real: cliente MCP, McpServer, handler e client
 * HTTP. Só o `fetch` é falso, e responde no MESMO formato da API em produção
 * (nomes de campo e tipos conferidos no código dela), com dados inventados.
 *
 * Existe porque os testes antigos validavam os schemas e nunca executavam 17
 * das 20 tools. Por isso ninguém viu, por exemplo, que um PIX reaproveitado
 * voltava sem o copia-e-cola.
 *
 * Tool nova sem caso em CASOS falha no teste "toda tool registrada tem um caso".
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../src/client.js";
import type { Config } from "../src/config.js";
import { registerAllTools } from "../src/tools/index.js";

const CONFIG: Config = Object.freeze({
  clientId: "client_teste_123456",
  clientSecret: "secret_teste_ABCDEF",
  baseUrl: "https://api.exemplo.com.br/conta",
  enableWithdraw: false,
  permissions: { readOnly: false, allowSharing: true },
});
const BASIC = `Basic ${Buffer.from(`${CONFIG.clientId}:${CONFIG.clientSecret}`).toString("base64")}`;

interface Enviado {
  metodo: string;
  caminho: string;
  query: Record<string, string>;
  corpo: unknown;
  headers: Record<string, string>;
}

interface Resultado {
  texto: string;
  erro: boolean;
  dados: Record<string, unknown> | undefined;
  enviados: Enviado[];
}

type Resposta = { status?: number; json: unknown } | { falhaDeRede: string };

/** Chama uma tool como um cliente MCP faria. A API responde com `resposta`. */
async function chamar(
  tool: string,
  args: Record<string, unknown>,
  resposta: Resposta,
): Promise<Resultado> {
  const enviados: Enviado[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      const { pathname, searchParams } = new URL(url);
      enviados.push({
        metodo: init.method ?? "GET",
        caminho: pathname.replace("/conta", ""),
        query: Object.fromEntries(searchParams),
        corpo: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
        headers: init.headers as Record<string, string>,
      });
      if ("falhaDeRede" in resposta) {
        return Promise.reject(new TypeError(resposta.falhaDeRede));
      }
      return Promise.resolve(
        new Response(JSON.stringify(resposta.json), { status: resposta.status ?? 200 }),
      );
    }),
  );

  const server = new McpServer({ name: "teste", version: "0.0.0" });
  registerAllTools(server, createClient(CONFIG), CONFIG);
  const client = new Client({ name: "teste", version: "0.0.0" });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(ladoServidor), client.connect(ladoCliente)]);
  try {
    const result = await client.callTool({ name: tool, arguments: args });
    const content = result.content as { type: string; text: string }[];
    return {
      texto: content.map((c) => c.text).join("\n"),
      erro: result.isError === true,
      dados: result.structuredContent as Record<string, unknown> | undefined,
      enviados,
    };
  } finally {
    await client.close();
    await server.close();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** O Intl separa "R$" do número com espaço rígido; aqui tanto faz qual espaço é. */
const limpo = (texto: string): string => texto.replace(/\s+/g, " ");

const PIX_COPIA_E_COLA =
  "00020126580014br.gov.bcb.pix0136chave-de-exemplo5204000053039865802BR6304ABCD";
const CLABE = "012345678901234567";

const PAGADOR = {
  nome: "Cliente Teste",
  cpf: "123.456.789-09",
  email: "cliente@exemplo.com.br",
  telefone: "(11) 99999-8888",
};
const PAGADOR_ENVIADO = { ...PAGADOR, cpf: "12345678909", telefone: "11999998888" };

const PIX_NOVO = {
  transactionId: "e0a1b2c3d4e5f60718293a4b5c123456",
  external_id: "adq-1",
  status: "PENDING",
  amount: 97,
  amount_liquid: 92.35,
  calendar: { expiration: 1200, dueDate: null },
  debtor: { name: "Cliente Teste", document: "12345678909" },
  qrcode: PIX_COPIA_E_COLA,
  pix_code: PIX_COPIA_E_COLA,
  qrcode_image: "https://api.exemplo.com.br/conta/api/qr.php?data=abc",
  checkout_url: "https://api.exemplo.com.br/checkout/e0a1b2",
};
/** Reaproveitada: sem `qrcode`, com `idempotency` e com o valor da cobrança antiga. */
const PIX_REAPROVEITADO = {
  transactionId: PIX_NOVO.transactionId,
  status: "PENDING",
  amount: 97,
  amount_liquid: 92.35,
  pix_code: PIX_COPIA_E_COLA,
  qrcode_image: PIX_NOVO.qrcode_image,
  checkout_url: PIX_NOVO.checkout_url,
  tracking: {},
  idempotency: true,
};
const SPEI_NOVO = {
  transactionId: "0f1e2d3c4b5a69788796a5b4c3d2e1f0",
  clabe: CLABE,
  referencia: "ref-1",
  amount: 500,
  amount_liquid: 470.5,
  amount_brl: 145.2,
  currency: "MXN",
  status: "PENDING",
  debtor: { name: "Cliente Teste", document: "GODE561231GR8" },
  checkout_url: "https://api.exemplo.com.br/checkout/0f1e2d?country=MX",
};
/** No SPEI a mesma marca se chama `idempotent`. */
const SPEI_REAPROVEITADO = {
  transactionId: SPEI_NOVO.transactionId,
  clabe: CLABE,
  referencia: "ref-1",
  amount: 500,
  amount_liquid: 470.5,
  amount_brl: 145.2,
  currency: "MXN",
  status: "PENDING",
  idempotent: true,
};
const PAGADOR_SPEI = {
  nome: "Cliente Teste",
  documento: "gode561231gr8",
  email: "cliente@exemplo.com.mx",
};
const PAYPAL_NOVO = {
  transactionId: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
  orderId: "5O190127TN364715T",
  approvalUrl: "https://www.paypal.com/checkoutnow?token=5O190127TN364715T",
  amount: 50,
  currency: "USD",
  status: "PENDING",
  tracking: {},
};
/** No PayPal ela se chama `duplicate`, e a ordem pode já estar paga. */
const PAYPAL_REAPROVEITADO = {
  transactionId: PAYPAL_NOVO.transactionId,
  orderId: PAYPAL_NOVO.orderId,
  approvalUrl: PAYPAL_NOVO.approvalUrl,
  amount: 50,
  currency: "USD",
  status: "PENDING",
  duplicate: true,
  message: "Ordem já existente para este external_id_client (idempotência).",
};
const STATUS_PAGO = {
  statusCode: 200,
  transactionId: PIX_NOVO.transactionId,
  external_id_client: "PEDIDO-4512",
  status: "PAID",
  amount: 97,
  amount_liquid: 92.35,
  payment_method: "pix",
  pix_code: PIX_COPIA_E_COLA,
  checkout_url: null,
  confirmed_date: "2026-12-29 10:15:42",
  created_at: "2026-12-29 10:12:03",
};

interface Caso {
  args: Record<string, unknown>;
  resposta: unknown;
  metodo: "GET" | "POST";
  caminho: string;
  /** Query (GET) ou corpo (POST) EXATOS: campo a mais ou a menos falha. */
  envia: Record<string, unknown>;
  mostra: string[];
}

const CASOS: Record<string, Caso> = {
  createPixCharge: {
    args: {
      ...PAGADOR,
      valor: 97,
      descricao: "Pedido 4512",
      urlnoty: "https://loja.exemplo.com.br/webhook",
      external_id_client: "PEDIDO-4512",
      product_id: 7,
      splits: [
        { email: "a@exemplo.com.br", percentage: 70 },
        { email: "b@exemplo.com.br", percentage: 30 },
      ],
      utm_source: "instagram",
    },
    resposta: PIX_NOVO,
    metodo: "POST",
    caminho: "/v3/pix/qrcode",
    envia: {
      ...PAGADOR_ENVIADO,
      valor: 97,
      descricao: "Pedido 4512",
      urlnoty: "https://loja.exemplo.com.br/webhook",
      external_id_client: "PEDIDO-4512",
      product_id: 7,
      splits: [
        { email: "a@exemplo.com.br", percentage: 70 },
        { email: "b@exemplo.com.br", percentage: 30 },
      ],
      utm_source: "instagram",
    },
    mostra: [
      "Cobrança PIX criada ✅",
      PIX_NOVO.transactionId,
      "R$ 97,00 (líquido estimado: R$ 92,35)",
      "PEDIDO-4512",
      "a@exemplo.com.br: 70%",
      "b@exemplo.com.br: 30%",
      "https://loja.exemplo.com.br/webhook",
      PIX_COPIA_E_COLA,
      PIX_NOVO.qrcode_image,
      PIX_NOVO.checkout_url,
    ],
  },
  getTransactionStatus: {
    args: { externalIdClient: "PEDIDO-4512" },
    resposta: STATUS_PAGO,
    metodo: "GET",
    caminho: "/v3/pix/status",
    envia: { external_id_client: "PEDIDO-4512" },
    mostra: [
      PIX_NOVO.transactionId,
      "PAGO ✅",
      "R$ 97,00",
      "Método: pix",
      "Pago em: 2026-12-29 10:15:42",
    ],
  },
  createSpeiCashin: {
    args: { ...PAGADOR_SPEI, valor: 500, external_id_client: "PEDIDO-MX-1" },
    resposta: SPEI_NOVO,
    metodo: "POST",
    caminho: "/v3/spei/cashin",
    envia: {
      ...PAGADOR_SPEI,
      documento: "GODE561231GR8",
      valor: 500,
      external_id_client: "PEDIDO-MX-1",
    },
    mostra: ["Cobrança SPEI criada ✅", SPEI_NOVO.transactionId, "MX$ 500,00", CLABE],
  },
  createPayPalOrder: {
    args: {
      nome: "Cliente Teste",
      email: "cliente@exemplo.com",
      valor: 50,
      currency: "USD",
      descricao: "Pedido 77",
      urlnoty: "https://loja.exemplo.com.br/webhook",
      return_url: "https://loja.exemplo.com.br/ok",
      cancel_url: "https://loja.exemplo.com.br/cancelou",
      external_id_client: "PEDIDO-77",
    },
    resposta: PAYPAL_NOVO,
    metodo: "POST",
    caminho: "/v3/paypal/order",
    envia: {
      nome: "Cliente Teste",
      email: "cliente@exemplo.com",
      valor: 50,
      currency: "USD",
      descricao: "Pedido 77",
      urlnoty: "https://loja.exemplo.com.br/webhook",
      return_url: "https://loja.exemplo.com.br/ok",
      cancel_url: "https://loja.exemplo.com.br/cancelou",
      external_id_client: "PEDIDO-77",
    },
    mostra: [
      "Ordem PayPal criada ✅",
      PAYPAL_NOVO.orderId,
      "US$ 50,00",
      "PEDIDO-77",
      PAYPAL_NOVO.approvalUrl,
      "capturePayPalOrder",
    ],
  },
  capturePayPalOrder: {
    args: { orderId: PAYPAL_NOVO.orderId },
    resposta: {
      transactionId: PAYPAL_NOVO.transactionId,
      orderId: PAYPAL_NOVO.orderId,
      status: "PAID",
      amount: 275.5,
      fee: 20.1,
      netAmount: 255.4,
    },
    metodo: "POST",
    caminho: "/v3/paypal/capture",
    envia: { orderId: PAYPAL_NOVO.orderId },
    mostra: [
      PAYPAL_NOVO.orderId,
      PAYPAL_NOVO.transactionId,
      "Status: PAID",
      "Pagamento confirmado",
    ],
  },
  getCardGateways: {
    args: {},
    resposta: {
      publishableKey: "pk_live_EXEMPLO123",
      gateway: "auto",
      stripe: { enabled: true, mode: "international", requires: "payment_method" },
      nationalCard: {
        enabled: true,
        mode: "brl",
        requires: "card_raw",
        endpoint: "https://api.exemplo.com.br/conta/v3/card/charge",
        supportedCurrencies: ["BRL"],
      },
    },
    metodo: "GET",
    caminho: "/v3/card/keys",
    envia: {},
    mostra: ["pk_live_EXEMPLO123", "Cartão nacional: habilitado", "checkout hospedado"],
  },
  listTransactions: {
    args: { status: "PAID", payment_method: "pix", limit: 20 },
    resposta: {
      statusCode: 200,
      transactions: [
        {
          id: PIX_NOVO.transactionId,
          external_id_client: "PEDIDO-4512",
          status: "PAID",
          type: "DEPOSIT",
          amount: 97,
          amount_liquid: 92.35,
          payment_method: "pix",
          original_currency: "BRL",
          customer_country: "BR",
          created_at: "2026-12-29 10:12:03",
          confirmed_date: "2026-12-29 10:15:42",
        },
      ],
      pagination: { limit: 20, has_more: true, next_cursor: "MjAyNi0xMi0yOXxlMGEx" },
      requestId: "zk_0000000000000001",
    },
    metodo: "GET",
    caminho: "/v3/transactions",
    envia: { status: "PAID", payment_method: "pix", limit: "20" },
    mostra: [PIX_NOVO.transactionId, "PEDIDO-4512", "R$ 97,00", 'cursor="MjAyNi0xMi0yOXxlMGEx"'],
  },
  getBalance: {
    args: {},
    resposta: {
      statusCode: 200,
      total: 1500.5,
      available: 1200,
      locked: 300.5,
      currency: "BRL",
      withdraw: { min: 50, max: 15000, fee: { percent: 1, fixed: 5 } },
      requestId: "zk_0000000000000002",
    },
    metodo: "GET",
    caminho: "/v3/balance",
    envia: {},
    mostra: ["R$ 1.200,00", "R$ 300,50", "máximo R$ 15.000,00", "1% ou R$ 5,00"],
  },
  getSalesToday: {
    args: {},
    resposta: {
      statusCode: 200,
      date: "2026-12-29",
      currency: "BRL",
      paid: {
        total: 1250.9,
        count: 10,
        avg_ticket: 125.09,
        by_method: [
          { payment_method: "pix", count: 8, total: 900.9 },
          { payment_method: "credit_card", count: 2, total: 350 },
        ],
      },
      pending: { total: 97, count: 1 },
      requestId: "zk_0000000000000003",
    },
    metodo: "GET",
    caminho: "/v3/sales-today",
    envia: {},
    mostra: [
      "Vendas de 2026-12-29",
      "R$ 1.250,90 em 10 venda(s)",
      "ticket médio R$ 125,09",
      "pix: R$ 900,90 (8)",
      "credit_card: R$ 350,00 (2)",
      "R$ 97,00 em 1 cobrança(s)",
    ],
  },
  listProducts: {
    args: { limit: 10 },
    resposta: {
      statusCode: 200,
      // O banco devolve `id` como número e preço (DECIMAL) como texto.
      products: [
        {
          id: 481,
          name: "Curso de Exemplo",
          slug: "curso-de-exemplo",
          type: "digital",
          payment_type: "unico",
          price: "197.00",
          status: "active",
          currency: "BRL",
          offers: [],
          checkout_url: null,
        },
      ],
    },
    metodo: "GET",
    caminho: "/v3/products",
    envia: { limit: "10" },
    mostra: ["Produtos (1)", "Curso de Exemplo", "R$ 197,00", "active", "id 481", "digital"],
  },
  getProduct: {
    args: { id: 481 },
    resposta: {
      statusCode: 200,
      product: { id: 481, name: "Curso de Exemplo", price: "197.00", status: "active" },
    },
    metodo: "GET",
    caminho: "/v3/products",
    envia: { id: "481" },
    mostra: ["Curso de Exemplo", "R$ 197,00", "id 481"],
  },
  listCourses: {
    args: { limit: 5 },
    resposta: {
      statusCode: 200,
      courses: [
        {
          id: 12,
          uuid: "",
          title: "Área de Membros",
          status: "published",
          module_count: 3,
          lesson_count: 21,
          student_count: 140,
        },
      ],
    },
    metodo: "GET",
    caminho: "/v3/courses",
    envia: { limit: "5" },
    mostra: ["Área de Membros", "id 12", "3 módulo(s)", "21 aula(s)", "140 aluno(s)"],
  },
  listSubscriptions: {
    args: { limit: 5 },
    resposta: {
      statusCode: 200,
      subscriptions: [
        {
          subscription_id: "9f8e7d6c5b4a3f2e",
          product_name: "Clube Mensal",
          billing_period: "monthly",
          amount: 49.9,
          status: "ativa",
          first_payment: "2026-10-05 09:00:00",
          last_payment: "2026-12-05 09:00:00",
          payment_count: 3,
          customer_name: "Cl***** Te***",
          customer_email: "cl*****@exemplo.com.br",
          customer_phone: "11*******88",
        },
      ],
    },
    metodo: "GET",
    caminho: "/v3/subscriptions",
    envia: { limit: "5" },
    mostra: ["Clube Mensal", "ativa", "R$ 49,90", "monthly", "Cl***** Te***", "3 pagamento(s)"],
  },
  listInfractions: {
    args: { type: "all", limit: 5 },
    resposta: {
      statusCode: 200,
      chargebacks: [
        {
          id: 33,
          transaction_id: PIX_NOVO.transactionId,
          reason: "Suspeita de golpe",
          amount: "97.00",
          status: "open",
          customer_name: "Cl***** Te***",
          customer_email: "cl*****@exemplo.com.br",
          customer_document: "123.***.***-**",
        },
      ],
      refund_requests: [
        {
          id: 34,
          transaction_id: PIX_NOVO.transactionId,
          customer_name: "Cl***** Te***",
          customer_email: "cl*****@exemplo.com.br",
          reason: "Não recebi o produto",
          status: "pending",
        },
      ],
    },
    metodo: "GET",
    caminho: "/v3/infractions",
    envia: { type: "all", limit: "5" },
    mostra: [
      "Chargebacks (1)",
      "R$ 97,00",
      "Suspeita de golpe · id 33",
      "Pedidos de reembolso (1)",
      "Não recebi o produto · id 34",
    ],
  },
  getReferralStats: {
    args: {},
    resposta: {
      statusCode: 200,
      total_indicados: 2,
      comissao_total: 120.5,
      comissao_pendente: 20.5,
      comissao_liberada: 100,
      indicados: [
        {
          id: 5,
          data_indicacao: "2026-11-01 08:00:00",
          nome: "Lo** Ex*****",
          email: "lo**@exemplo.com.br",
          total_transacoes: 14,
          total_vendas: "3200.00",
          comissao_gerada: "96.00",
        },
      ],
      comissoes: [],
    },
    metodo: "GET",
    caminho: "/v3/referrals",
    envia: {},
    mostra: [
      "Indicados ativos: 2",
      "R$ 120,50 (pendente R$ 20,50, liberada R$ 100,00)",
      "Lo** Ex***** — vendas R$ 3.200,00 · comissão gerada R$ 96,00",
    ],
  },
  getStore: {
    args: {},
    resposta: {
      statusCode: 200,
      store: {
        id: 9,
        name: "Loja de Exemplo",
        slug: "loja-de-exemplo",
        status: "published",
        domain: "loja.exemplo.com.br",
      },
    },
    metodo: "GET",
    caminho: "/v3/store",
    envia: {},
    mostra: ["Loja de Exemplo", "published", "loja-de-exemplo", "loja.exemplo.com.br"],
  },
  listAcquirerRoutes: {
    args: {},
    resposta: {
      statusCode: 200,
      routes: [
        {
          position: 1,
          public_id: "rota-a",
          psp: "PSP de Exemplo",
          domain: "pagamento.exemplo.com.br",
          total: 200,
          paid: 124,
          conversion: 62,
        },
      ],
    },
    metodo: "GET",
    caminho: "/v3/acquirers",
    envia: {},
    mostra: ["1. PSP de Exemplo", "pagamento.exemplo.com.br", "conversão 62%", "124/200 pagas"],
  },
  listPaymentLinks: {
    args: { limit: 5 },
    resposta: {
      statusCode: 200,
      payment_links: [
        {
          id: 3,
          name: "Mentoria",
          amount: "350.00",
          status: "active",
          slug: "mentoria",
          views: 87,
          active: 1,
        },
      ],
    },
    metodo: "GET",
    caminho: "/v3/payment-links",
    envia: { limit: "5" },
    mostra: ["Mentoria", "R$ 350,00", "active", "mentoria", "87 view(s)"],
  },
  listIntegrationKeys: {
    args: {},
    resposta: {
      statusCode: 200,
      keys: [
        {
          id: 1,
          client_id: CONFIG.clientId,
          name: "Loja principal",
          description: null,
          domain: "loja.exemplo.com.br",
          created_at: "2026-01-10 12:00:00",
        },
      ],
    },
    metodo: "GET",
    caminho: "/v3/integrations/keys",
    envia: {},
    // O client_id é o da própria conta: sai mascarado como qualquer credencial.
    mostra: ["Loja principal", "loja.exemplo.com.br", "client_id ****3456"],
  },
  listWebhooks: {
    args: {},
    resposta: {
      statusCode: 200,
      webhooks: [
        {
          id: 1,
          name: "Pedidos",
          url: "https://loja.exemplo.com.br/webhook",
          event: "payment_approved",
          events: null,
          product_ids: null,
          status: "active",
        },
      ],
    },
    metodo: "GET",
    caminho: "/v3/integrations/webhooks",
    envia: {},
    mostra: ["Pedidos", "https://loja.exemplo.com.br/webhook", "active"],
  },
};

const TOOLS_DE_COBRANCA = [
  "createPixCharge",
  "createSpeiCashin",
  "createPayPalOrder",
  "capturePayPalOrder",
] as const;

function caso(tool: string): Caso {
  const encontrado = new Map(Object.entries(CASOS)).get(tool);
  if (encontrado === undefined) throw new Error(`sem caso para ${tool}`);
  return encontrado;
}

describe("as 20 tools, do cliente MCP até a requisição", () => {
  it("toda tool registrada tem um caso, e todo caso tem uma tool", () => {
    const nomes: string[] = [];
    const server = { registerTool: (nome: string) => nomes.push(nome) } as unknown as McpServer;
    registerAllTools(server, createClient(CONFIG), CONFIG);
    expect(Object.keys(CASOS).sort()).toEqual([...nomes].sort());
  });

  it.each(Object.keys(CASOS))("%s chama o endpoint certo e resume a resposta", async (tool) => {
    const { args, resposta, metodo, caminho, envia, mostra } = caso(tool);
    const { texto, erro, dados, enviados } = await chamar(tool, args, { json: resposta });

    expect(erro, texto).toBe(false);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.metodo).toBe(metodo);
    expect(enviados[0]?.caminho).toBe(caminho);
    if (metodo === "POST") {
      expect(enviados[0]?.corpo).toEqual(envia);
      expect(enviados[0]?.query).toEqual({});
    } else {
      expect(enviados[0]?.query).toEqual(envia);
      expect(enviados[0]?.corpo).toBeUndefined();
    }
    for (const trecho of mostra) expect(limpo(texto)).toContain(trecho);
    expect(limpo(texto)).not.toMatch(/\(sem |\(não informad|undefined|NaN/);
    expect(dados).toBeDefined();
  });

  it.each(Object.keys(CASOS))("%s manda a credencial só no header", async (tool) => {
    const { args, resposta } = caso(tool);
    const { texto, dados, enviados } = await chamar(tool, args, { json: resposta });

    expect(enviados[0]?.headers.Authorization).toBe(BASIC);
    const visivel = JSON.stringify([enviados[0]?.corpo, enviados[0]?.query, texto, dados]);
    expect(visivel).not.toContain(CONFIG.clientId);
    expect(visivel).not.toContain(CONFIG.clientSecret);
  });
});

describe("cobranças: falha não vira cobrança repetida", () => {
  it.each(TOOLS_DE_COBRANCA)("%s não repete a requisição quando a rede cai", async (tool) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { texto, erro, enviados } = await chamar(tool, caso(tool).args, {
      falhaDeRede: "fetch failed",
    });
    expect(enviados).toHaveLength(1);
    expect(erro).toBe(true);
    expect(texto).toContain("Falha de rede");
  });

  it.each([
    ["createPixCharge", { valor: 0 }],
    ["createPixCharge", { cpf: "123" }],
    ["createPixCharge", { urlnoty: "http://sem-https.exemplo.com.br" }],
    ["createSpeiCashin", { valor: 19.99 }],
    ["createPayPalOrder", { currency: "JPY", valor: 10.5 }],
    ["capturePayPalOrder", { orderId: "../admin" }],
  ])("%s com entrada inválida (%j) não chega à API", async (tool, troca) => {
    const { erro, enviados } = await chamar(
      tool,
      { ...caso(tool).args, ...troca },
      { json: caso(tool).resposta },
    );
    expect(erro).toBe(true);
    expect(enviados).toHaveLength(0);
  });

  it("campo inventado pelo modelo é descartado e não chega à API", async () => {
    const { args, envia } = caso("createPixCharge");
    const { enviados } = await chamar(
      "createPixCharge",
      { ...args, desconto_secreto: 50, client_id: "outro" },
      { json: PIX_NOVO },
    );
    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.corpo).toEqual(envia);
  });
});

describe("cobranças: a API reaproveitou uma que já existia", () => {
  const pix = { ...PAGADOR, valor: 97, external_id_client: "PEDIDO-4512" };
  const spei = { ...PAGADOR_SPEI, valor: 500, external_id_client: "PEDIDO-MX-1" };
  const paypal = {
    nome: "Cliente Teste",
    email: "cliente@exemplo.com",
    valor: 50,
    currency: "USD",
    external_id_client: "PEDIDO-77",
  };

  it("PIX: avisa que não criou outra e entrega o copia-e-cola", async () => {
    const { texto } = await chamar("createPixCharge", pix, { json: PIX_REAPROVEITADO });
    expect(texto).toContain("Cobrança PIX já existente ♻️");
    expect(texto).not.toContain("criada ✅");
    expect(texto).toContain(PIX_COPIA_E_COLA);
    expect(texto).not.toContain("⚠️");
  });

  it("SPEI: avisa que não criou outra e entrega a CLABE", async () => {
    const { texto } = await chamar("createSpeiCashin", spei, { json: SPEI_REAPROVEITADO });
    expect(texto).toContain("Cobrança SPEI já existente ♻️");
    expect(texto).not.toContain("criada ✅");
    expect(texto).toContain(CLABE);
    expect(texto).not.toContain("⚠️");
  });

  it("PayPal pendente: avisa que não criou outra e entrega o mesmo link", async () => {
    const { texto } = await chamar("createPayPalOrder", paypal, { json: PAYPAL_REAPROVEITADO });
    expect(texto).toContain("Ordem PayPal já existente ♻️");
    expect(texto).not.toContain("criada ✅");
    expect(texto).toContain(PAYPAL_NOVO.approvalUrl);
    expect(texto).not.toContain("⚠️");
  });

  it("PayPal já paga: não manda cobrar nem capturar de novo", async () => {
    const { texto } = await chamar("createPayPalOrder", paypal, {
      json: { ...PAYPAL_REAPROVEITADO, status: "PAID", approvalUrl: null },
    });
    expect(texto).toContain("já está PAGA ✅");
    expect(texto).toContain("não envie link ao pagador nem chame capturePayPalOrder");
    expect(texto).not.toContain("o pagador abre o link");
  });

  it.each([
    ["createPixCharge", { ...pix, valor: 150 }, PIX_REAPROVEITADO, "R$ 97,00", "R$ 150,00"],
    ["createSpeiCashin", { ...spei, valor: 800 }, SPEI_REAPROVEITADO, "MX$ 500,00", "MX$ 800,00"],
    ["createPayPalOrder", { ...paypal, valor: 80 }, PAYPAL_REAPROVEITADO, "US$ 50,00", "US$ 80,00"],
    [
      "createPayPalOrder",
      { ...paypal, currency: "EUR" },
      PAYPAL_REAPROVEITADO,
      "US$ 50,00",
      "€ 50,00",
    ],
  ])(
    "%s: se o valor pedido mudou, mostra o valor que a cobrança tem de verdade",
    async (tool, args, resposta, cobrado, pedido) => {
      const texto = limpo((await chamar(tool, args, { json: resposta })).texto);
      expect(texto).toContain(`• Valor: ${cobrado}`);
      expect(texto).toContain(`você pediu ${pedido}`);
      expect(texto).toContain("external_id_client novo");
    },
  );
});

describe("cobranças sem external_id_client", () => {
  it.each(["createPixCharge", "createSpeiCashin", "createPayPalOrder"])(
    "%s recusa e não chama a API",
    async (tool) => {
      const args = { ...caso(tool).args };
      delete args.external_id_client;
      const { erro, enviados } = await chamar(tool, args, { json: caso(tool).resposta });
      expect(erro).toBe(true);
      expect(enviados).toHaveLength(0);
    },
  );
});

describe("getTransactionStatus", () => {
  it("busca pelo transactionId e não manda os dois identificadores", async () => {
    const { enviados } = await chamar(
      "getTransactionStatus",
      { transactionId: PIX_NOVO.transactionId },
      { json: STATUS_PAGO },
    );
    expect(enviados[0]?.query).toEqual({ transactionId: PIX_NOVO.transactionId });
  });

  it("pendente recente: diz para consultar de novo", async () => {
    const { texto } = await chamar(
      "getTransactionStatus",
      { externalIdClient: "PEDIDO-4512" },
      { json: { ...STATUS_PAGO, status: "PENDING", confirmed_date: null } },
    );
    expect(texto).toContain("PENDENTE ⏳");
    expect(texto).toContain("consulte novamente em alguns segundos");
    expect(texto).not.toContain("Pago em");
  });

  it("pendente antigo: não manda ficar consultando", async () => {
    const { texto } = await chamar(
      "getTransactionStatus",
      { externalIdClient: "PEDIDO-4512" },
      { json: { ...STATUS_PAGO, status: "PENDING", confirmed_date: null, expired: true } },
    );
    expect(texto).toContain("pendente por tempo demais");
    expect(texto).toContain("external_id_client NOVO");
    expect(texto).not.toContain("consulte novamente em alguns segundos");
  });

  it("transação inexistente é erro claro", async () => {
    const { texto, erro } = await chamar(
      "getTransactionStatus",
      { externalIdClient: "NAO-EXISTE" },
      { status: 404, json: { statusCode: 404, message: "Transação não encontrada." } },
    );
    expect(erro).toBe(true);
    expect(texto).toContain("Transação não encontrada.");
  });
});

describe("capturePayPalOrder", () => {
  it("em análise no PayPal (202): diz para acompanhar, não para capturar de novo", async () => {
    const { texto, erro } = await chamar(
      "capturePayPalOrder",
      { orderId: PAYPAL_NOVO.orderId },
      {
        status: 202,
        json: {
          transactionId: PAYPAL_NOVO.transactionId,
          orderId: PAYPAL_NOVO.orderId,
          status: "PENDING",
          amount: 275.5,
          message: "Pagamento pendente de confirmação pelo PayPal.",
        },
      },
    );
    expect(erro).toBe(false);
    expect(texto).toContain("Não capture de novo");
    expect(texto).toContain(PAYPAL_NOVO.transactionId);
    expect(texto).not.toContain("Pagamento confirmado");
  });
});

describe("erros da API", () => {
  const erroDaApi = (status: number, error: string, message: string): Resposta => ({
    status,
    json: { statusCode: status, error, message, requestId: "zk_0000000000000004" },
  });

  it("conta sem loja e produto inexistente são respostas normais, não falhas", async () => {
    const loja = await chamar(
      "getStore",
      {},
      erroDaApi(404, "NOT_FOUND", "Esta conta ainda não tem uma loja criada."),
    );
    expect(loja.erro).toBe(false);
    expect(loja.texto).toBe("Esta conta ainda não tem uma loja criada.");

    const produto = await chamar(
      "getProduct",
      { id: 999 },
      erroDaApi(404, "NOT_FOUND", "Produto não encontrado."),
    );
    expect(produto.erro).toBe(false);
    expect(produto.texto).toBe("Produto não encontrado.");
  });

  it("404 de endereço errado continua sendo falha", async () => {
    const { erro } = await chamar("getStore", {}, { status: 404, json: { message: "Not Found" } });
    expect(erro).toBe(true);
  });

  it("SPEI desligado na conta: explica o que fazer", async () => {
    const { erro, texto } = await chamar(
      "createSpeiCashin",
      caso("createSpeiCashin").args,
      erroDaApi(403, "SPEI_NOT_ENABLED", "SPEI não está habilitado para esta conta."),
    );
    expect(erro).toBe(true);
    expect(texto).toContain("Solicite a ativação ao suporte");
  });

  it("credencial recusada: aponta as variáveis de ambiente", async () => {
    const { erro, texto } = await chamar(
      "getBalance",
      {},
      erroDaApi(401, "INVALID_CREDENTIALS", "client_id ou client_secret inválidos."),
    );
    expect(erro).toBe(true);
    expect(texto).toContain("ZUCKPAY_CLIENT_ID");
  });
});

describe("segunda barreira: dado cru vindo da API é bloqueado", () => {
  const comAlteracao = (tool: string, chave: string, extra: Record<string, unknown>): unknown => {
    const base = caso(tool).resposta as Record<string, unknown>;
    const lista = new Map(Object.entries(base)).get(chave) as Record<string, unknown>[];
    return { ...base, [chave]: [{ ...lista[0], ...extra }] };
  };

  it.each([
    ["listInfractions", "chargebacks", { customer_email: "comprador@exemplo.com.br" }],
    ["listInfractions", "chargebacks", { customer_document: "123.456.789-09" }],
    ["listInfractions", "refund_requests", { refund_token: "abc" }],
    ["listSubscriptions", "subscriptions", { customer_email: "comprador@exemplo.com.br" }],
    ["getReferralStats", "indicados", { email: "indicado@exemplo.com.br" }],
    ["listIntegrationKeys", "keys", { client_secret: "nunca-deveria-vir" }],
  ])("%s recusa %s com %j", async (tool, chave, extra) => {
    const { texto, erro, dados } = await chamar(tool, caso(tool).args, {
      json: comAlteracao(tool, chave, extra),
    });
    expect(erro).toBe(true);
    expect(texto).toContain("Resposta bloqueada por segurança");
    expect(texto).not.toContain(String(Object.values(extra)[0]));
    expect(dados).toBeUndefined();
  });
});

describe("listas vazias", () => {
  it.each([
    ["listProducts", { products: [] }, "Nenhum produto encontrado"],
    ["listCourses", { courses: [] }, "Nenhum curso encontrado"],
    ["listSubscriptions", { subscriptions: [] }, "Nenhuma assinatura encontrada"],
    ["listInfractions", { chargebacks: [], refund_requests: [] }, "Nenhum chargeback encontrado."],
    ["listAcquirerRoutes", { routes: [] }, "Nenhuma rota de adquirente"],
    ["listPaymentLinks", { payment_links: [] }, "Nenhum link de pagamento"],
    ["listIntegrationKeys", { keys: [] }, "Nenhuma chave de integração"],
    ["listWebhooks", { webhooks: [] }, "Nenhum webhook cadastrado"],
  ])("%s responde com clareza", async (tool, json, esperado) => {
    const { texto, erro } = await chamar(tool, {}, { json: { statusCode: 200, ...json } });
    expect(erro).toBe(false);
    expect(texto).toContain(esperado);
  });
});
