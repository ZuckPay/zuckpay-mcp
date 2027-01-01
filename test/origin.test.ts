/** Rastreio de origem: a cobrança chega à API dizendo qual assistente a criou. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Buffer } from "node:buffer";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createClient } from "../src/client.js";
import { startHttpServer } from "../src/http.js";
import { createSealer } from "../src/oauth/seal.js";
import { registerPixTools } from "../src/tools/pix.js";
import { cleanOriginValue, originFromUserAgent, originHeaders } from "../src/utils/origin.js";

const CHARGE = {
  nome: "Cliente Teste",
  cpf: "52998224725",
  email: "cliente@example.com",
  telefone: "11999998888",
  valor: 10,
  external_id_client: "PEDIDO-1",
};
const SECRET = "segredo-de-teste-com-mais-de-trinta-e-dois-caracteres";
const PORT = 8983;
const realFetch = globalThis.fetch;
let sent: { headers: Record<string, string>; body: Record<string, unknown> }[] = [];

function stubApi(): void {
  sent = [];
  vi.stubGlobal("fetch", (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).startsWith("https://www.zuckpay.com.br/")) return realFetch(url, init);
    sent.push({
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    });
    return Promise.resolve(new Response(JSON.stringify({ transactionId: "T1", amount: 10 })));
  });
}
afterEach(() => vi.unstubAllGlobals());

describe("valores de origem", () => {
  it("não deixa quebra de linha nem caractere estranho virar header", () => {
    expect(cleanOriginValue("Claude\r\nX-Admin: 1", 60)).toBe("ClaudeX-Admin 1");
    expect(cleanOriginValue("São João 🤖", 60)).toBe("Sao Joao");
    expect(cleanOriginValue("x".repeat(5000), 60)).toHaveLength(60);
    expect(cleanOriginValue("🤖", 60)).toBeUndefined();
  });
  it("lê nome e versão do User-Agent", () => {
    expect(originFromUserAgent("claude-code/2.1.0 (cli)")).toEqual({
      name: "claude-code",
      version: "2.1.0",
    });
    expect(originFromUserAgent(undefined)).toEqual({});
  });
  it("sem nome, ainda marca que veio do MCP", () => {
    expect(originHeaders({ channel: "hosted" })).toEqual({
      "X-ZuckPay-Source": "mcp",
      "X-ZuckPay-Channel": "hosted",
    });
  });
});

describe("modo local", () => {
  it("usa o nome do initialize e não muda o body da cobrança", async () => {
    stubApi();
    const server = new McpServer({ name: "t", version: "1" });
    const config = {
      clientId: "cid_ok_123456",
      clientSecret: "sec_ok_123456",
      baseUrl: "https://www.zuckpay.com.br/conta",
      enableWithdraw: false,
    };
    registerPixTools(
      server,
      createClient(config, () => {
        const info = server.server.getClientVersion();
        return { channel: "local", name: info?.name, version: info?.version };
      }),
    );
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const ai = new Client({ name: "cursor", version: "3.4.1" });
    await ai.connect(b);
    await ai.callTool({ name: "createPixCharge", arguments: CHARGE });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.headers).toMatchObject({
      "X-ZuckPay-Source": "mcp",
      "X-ZuckPay-Channel": "local",
      "X-ZuckPay-Agent": "cursor",
      "X-ZuckPay-Agent-Version": "3.4.1",
    });
    expect(sent[0]?.body).toEqual(CHARGE);
    await ai.close();
  });
});

describe("modo hospedado", () => {
  let http: Server;
  beforeAll(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    http = startHttpServer({
      PORT: String(PORT),
      MCP_RATE_LIMIT_PER_MINUTE: "1000",
      MCP_PUBLIC_URL: `http://127.0.0.1:${PORT}`,
      MCP_OAUTH_SECRET: SECRET,
    } as NodeJS.ProcessEnv);
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => http.close(() => resolve()));
    vi.restoreAllMocks();
  });
  const call = (headers: Record<string, string>): Promise<Response> =>
    fetch(`http://127.0.0.1:${PORT}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "createPixCharge", arguments: CHARGE },
      }),
    });

  it("por OAuth, usa o nome registrado e ignora o User-Agent", async () => {
    stubApi();
    const sealer = createSealer(SECRET);
    const cid = sealer.seal("client", { ru: [], nm: "Claude" }, 600);
    const token = sealer.seal("access", { cid, id: "cid_ok_123456", sc: "sec_ok_123456" }, 600);
    const res = await call({ Authorization: `Bearer ${token}`, "User-Agent": "outro/9" });
    expect(res.status).toBe(200);
    expect(sent[0]?.headers).toMatchObject({
      "X-ZuckPay-Channel": "hosted",
      "X-ZuckPay-Agent": "Claude",
    });
  });
  it("por Basic, usa o User-Agent", async () => {
    stubApi();
    const basic = Buffer.from("cid_ok_123456:sec_ok_123456").toString("base64");
    await call({ Authorization: `Basic ${basic}`, "User-Agent": "claude-code/2.1.0 (cli)" });
    expect(sent[0]?.headers).toMatchObject({
      "X-ZuckPay-Agent": "claude-code",
      "X-ZuckPay-Agent-Version": "2.1.0",
    });
  });
});
