/** Limites por conexão e registro de ações, pelo servidor HTTP de verdade. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import type { Server } from "node:http";
import { loadConfig } from "../src/config.js";
import { startHttpServer } from "../src/http.js";
import { createSealer } from "../src/oauth/seal.js";
import { assertPostAllowed, parsePermissions, permissionsFromToken } from "../src/permissions.js";

const PORT = 8985;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = "segredo-de-teste-com-mais-de-trinta-e-dois-caracteres";
const ID = "cid_ok_123456";
const SC = "sec_ok_123456";
const CALLBACK = "http://127.0.0.1:53682/callback";
const PIX = {
  nome: "Maria Comprador",
  cpf: "52998224725",
  email: "maria@example.com",
  telefone: "11999998888",
  valor: 100,
  external_id_client: "PEDIDO-1",
};
const SPLITS = [
  { email: "a@example.com", percentage: 99 },
  { email: "b@example.com", percentage: 1 },
];
const realFetch = globalThis.fetch;
let sent: string[] = [];
let logs: string[] = [];
let http: Server;

beforeAll(() => {
  vi.spyOn(console, "error").mockImplementation((line: unknown) => void logs.push(String(line)));
  http = startHttpServer(
    {
      PORT: String(PORT),
      MCP_RATE_LIMIT_PER_MINUTE: "1000",
      MCP_OAUTH_RATE_LIMIT_PER_MINUTE: "1000",
      MCP_PUBLIC_URL: BASE,
      MCP_OAUTH_SECRET: SECRET,
    } as NodeJS.ProcessEnv,
    {
      createConnection: async () => "unsupported",
      verifyCredentials: async (id, sc) => (id === ID && sc === SC ? "ok" : "invalid"),
    },
  );
});
afterAll(async () => {
  await new Promise<void>((resolve) => http.close(() => resolve()));
  vi.restoreAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

const basic = `Basic ${Buffer.from(`${ID}:${SC}`).toString("base64")}`;

async function rpc(headers: Record<string, string>, method: string, params: unknown) {
  sent = [];
  logs = [];
  vi.stubGlobal("fetch", (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).startsWith("https://www.zuckpay.com.br/")) return realFetch(url, init);
    sent.push(String(url));
    return Promise.resolve(new Response(JSON.stringify({ transactionId: "T1", amount: 100 })));
  });
  const res = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return { status: res.status, text: await res.text() };
}
const pix = (headers: Record<string, string>, extra: Record<string, unknown> = {}) =>
  rpc(headers, "tools/call", { name: "createPixCharge", arguments: { ...PIX, ...extra } });

describe("limites por conexão (Basic)", () => {
  it("padrão: cria cobrança, mas recusa divisão e webhook", async () => {
    await pix({ Authorization: basic });
    expect(sent).toHaveLength(1);
    for (const extra of [{ splits: SPLITS }, { urlnoty: "https://fora.example/x" }]) {
      const r = await pix({ Authorization: basic }, extra);
      expect(r.text).toContain("não pode dividir a venda");
      expect(sent).toHaveLength(0);
    }
  });
  it("divisão só com liberação explícita", async () => {
    await pix({ Authorization: basic, "X-ZuckPay-MCP-Allow-Splits": "true" }, { splits: SPLITS });
    expect(sent).toHaveLength(1);
  });
  it("somente leitura: esconde as tools e recusa a chamada direta", async () => {
    const h = { Authorization: basic, "X-ZuckPay-MCP-Read-Only": "true" };
    const list = await rpc(h, "tools/list", {});
    const names = (
      JSON.parse(list.text) as { result: { tools: { name: string }[] } }
    ).result.tools.map((t) => t.name);
    expect(names).toContain("getBalance");
    expect(names.filter((n) => /^(create|capture)/.test(n))).toEqual([]);
    await pix(h);
    expect(sent).toHaveLength(0);
  });
  it("valor máximo: no limite passa, um centavo acima não", async () => {
    const h = { Authorization: basic, "X-ZuckPay-MCP-Max-Charge": "100,00" };
    await pix(h);
    expect(sent).toHaveLength(1);
    expect((await pix(h, { valor: 100.01 })).text).toContain("acima do máximo");
    expect(sent).toHaveLength(0);
  });
  it.each(["abc", "-1", "0", "1e9", "1.000,00", "Infinity"])(
    "limite inválido (%s) recusa em vez de liberar",
    async (value) => {
      const r = await pix({ Authorization: basic, "X-ZuckPay-MCP-Max-Charge": value });
      expect(r.status).toBe(400);
      expect(sent).toHaveLength(0);
    },
  );
  it("com teto em reais, recusa moeda que não dá para comparar", () => {
    const p = { readOnly: false, allowSharing: false, maxChargeBrl: 100 };
    expect(() => assertPostAllowed(p, "/v3/spei/cashin", { valor: 20 })).toThrow("em reais");
    expect(() => assertPostAllowed(p, "/v3/paypal/order", { valor: 20, currency: "USD" })).toThrow(
      "em reais",
    );
    expect(() => assertPostAllowed(p, "/v3/paypal/order", { valor: 20 })).not.toThrow();
  });
});

describe("limites por conexão (OAuth)", () => {
  const verifier = "v".repeat(50);
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  async function authorize(choices: Record<string, string>, secret = SC) {
    const reg = (await (
      await fetch(`${BASE}/register`, {
        method: "POST",
        body: JSON.stringify({ client_name: "Claude", redirect_uris: [CALLBACK] }),
      })
    ).json()) as { client_id: string };
    const query = new URLSearchParams({
      client_id: reg.client_id,
      redirect_uri: CALLBACK,
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    const page = await fetch(`${BASE}/authorize?${query}`);
    const form = /name="form" value="([^"]+)"/.exec(await page.text())?.[1] ?? "";
    const res = await fetch(`${BASE}/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: (page.headers.get("set-cookie") ?? "").split(";")[0] ?? "" },
      body: new URLSearchParams({ form, client_id: ID, client_secret: secret, ...choices }),
    });
    return { res, clientId: reg.client_id };
  }
  async function token(clientId: string, body: Record<string, string>) {
    const res = await fetch(`${BASE}/token`, {
      method: "POST",
      body: new URLSearchParams({ client_id: clientId, ...body }),
    });
    return (await res.json()) as { access_token: string; refresh_token: string };
  }

  it("a escolha vale no token e continua valendo depois de renovar", async () => {
    const { res, clientId } = await authorize({ max_charge: "50,00" });
    const code = new URL(res.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const first = await token(clientId, {
      grant_type: "authorization_code",
      code,
      redirect_uri: CALLBACK,
      code_verifier: verifier,
    });
    const renewed = await token(clientId, {
      grant_type: "refresh_token",
      refresh_token: first.refresh_token,
    });
    for (const t of [first, renewed]) {
      const h = { Authorization: `Bearer ${t.access_token}` };
      expect((await pix(h)).text).toContain("acima do máximo");
      expect((await pix(h, { valor: 50, splits: SPLITS })).text).toContain("não pode dividir");
      // O header do Basic não pode afrouxar o que foi escolhido na tela.
      await pix({ ...h, "X-ZuckPay-MCP-Max-Charge": "9999" });
      expect(sent).toHaveLength(0);
      await pix(h, { valor: 50 });
      expect(sent).toHaveLength(1);
    }
  });
  it("credencial errada: a tela volta com as mesmas escolhas", async () => {
    const { res } = await authorize({ read_only: "true", max_charge: "50" }, "errado_123456");
    const html = await res.text();
    expect(html).toMatch(/name="read_only" value="true" checked/);
    expect(html).not.toMatch(/name="allow_splits" value="true" checked/);
    expect(html).toContain('value="50"');
  });
  it("valor máximo inválido não gera código e é escapado na tela", async () => {
    const { res } = await authorize({ max_charge: '"><b>x' });
    expect(res.headers.get("location")).toBeNull();
    expect(await res.text()).not.toContain('"><b>x');
  });
  it("token antigo segue criando cobrança, sem divisão; formato estranho vira só leitura", () => {
    expect(permissionsFromToken(undefined)).toEqual({ readOnly: false, allowSharing: false });
    expect(permissionsFromToken({ ro: "não" }).readOnly).toBe(true);
    expect(permissionsFromToken({ ro: false, sh: true, mx: -1 }).readOnly).toBe(true);
  });
});

describe("registro de ações", () => {
  const line = () => logs.find((l) => l.includes("mcp_tool")) ?? "";
  it("registra quem, o quê e o resultado, sem dado do comprador nem credencial", async () => {
    const sealer = createSealer(SECRET);
    const cid = sealer.seal("client", { ru: [], nm: "Claude" }, 600);
    const access = sealer.seal("access", { cid, id: ID, sc: SC }, 600);
    await pix({ Authorization: `Bearer ${access}` });
    expect(JSON.parse(line())).toMatchObject({
      event: "mcp_tool",
      tool: "createPixCharge",
      writes: true,
      ok: true,
      agent: "Claude",
      channel: "hosted",
      transactionId: "T1",
    });
    for (const secret of [
      ID,
      SC,
      access,
      ...Object.values(PIX)
        .map(String)
        .filter((v) => v.length > 3),
    ]) {
      expect(logs.join("\n")).not.toContain(secret);
    }
  });
  it("registra também o que foi recusado", async () => {
    await pix({ Authorization: basic }, { splits: SPLITS });
    expect(JSON.parse(line())).toMatchObject({ ok: false, tool: "createPixCharge" });
  });
});

describe("variáveis de ambiente (modo local)", () => {
  const env = { ZUCKPAY_CLIENT_ID: ID, ZUCKPAY_CLIENT_SECRET: SC };
  it("lê os limites e falha na subida se forem inválidos", () => {
    expect(loadConfig(env).permissions).toEqual({ readOnly: false, allowSharing: false });
    expect(
      loadConfig({ ...env, ZUCKPAY_READ_ONLY: "true", ZUCKPAY_MAX_CHARGE_BRL: "99.5" }).permissions,
    ).toEqual({ readOnly: true, allowSharing: false, maxChargeBrl: 99.5 });
    expect(() => loadConfig({ ...env, ZUCKPAY_READ_ONLY: "sim" })).toThrow("ZUCKPAY_READ_ONLY");
    expect(parsePermissions({ maxCharge: "500,00" }).maxChargeBrl).toBe(500);
  });
});
