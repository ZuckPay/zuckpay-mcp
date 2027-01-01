/**
 * OAuth do modo HTTP: sobe o servidor de verdade e percorre o fluxo que o
 * botão de conector do Claude faz (descoberta, registro, autorização com PKCE,
 * troca do código, chamada ao /mcp com Bearer, refresh), mais os ataques que
 * este fluxo precisa segurar.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { startHttpServer } from "../src/http.js";
import { createRedirectPolicy } from "../src/oauth/redirect.js";
import { createSealer } from "../src/oauth/seal.js";

const PORT = 8978;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = "segredo-de-teste-com-mais-de-trinta-e-dois-caracteres";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const GOOD_ID = "cliente_valido_123456";
const GOOD_SECRET = "segredo_valido_abcdef";

let server: Server;

beforeAll(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  server = startHttpServer(
    {
      PORT: String(PORT),
      MCP_RATE_LIMIT_PER_MINUTE: "1000",
      MCP_PUBLIC_URL: BASE,
      MCP_OAUTH_SECRET: SECRET,
      MCP_OAUTH_RATE_LIMIT_PER_MINUTE: "500",
    } as NodeJS.ProcessEnv,
    {
      createConnection: async () => "unsupported",
      verifyCredentials: async (id, secret) =>
        id === GOOD_ID && secret === GOOD_SECRET
          ? "ok"
          : id === "api_fora_do_ar"
            ? "unavailable"
            : "invalid",
    },
  );
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.restoreAllMocks();
});

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

async function register(redirect = CALLBACK): Promise<Response> {
  return fetch(`${BASE}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [redirect] }),
  });
}

async function registerOk(): Promise<string> {
  const res = await register();
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

function authorizeUrl(
  clientId: string,
  challenge: string,
  extra: Record<string, string> = {},
): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "estado-xyz",
    resource: `${BASE}/mcp`,
    ...extra,
  });
  return `${BASE}/authorize?${params.toString()}`;
}

/** Abre a tela e devolve o token do formulário e o cookie de CSRF. */
async function openForm(url: string): Promise<{ form: string; cookie: string; html: string }> {
  const res = await fetch(url);
  expect(res.status).toBe(200);
  const html = await res.text();
  const form = /name="form" value="([^"]+)"/.exec(html)?.[1] ?? "";
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  expect(form).not.toBe("");
  expect(cookie).toMatch(/^mcp_csrf=/);
  return { form, cookie, html };
}

function submit(
  form: string,
  cookie: string | undefined,
  id = GOOD_ID,
  secret = GOOD_SECRET,
): Promise<Response> {
  return fetch(`${BASE}/authorize`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(cookie === undefined ? {} : { Cookie: cookie }),
    },
    body: new URLSearchParams({ form, client_id: id, client_secret: secret }).toString(),
  });
}

async function getCode(clientId: string, challenge: string): Promise<string> {
  const { form, cookie } = await openForm(authorizeUrl(clientId, challenge));
  const res = await submit(form, cookie);
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get("location") ?? "");
  expect(`${location.origin}${location.pathname}`).toBe(CALLBACK);
  expect(location.searchParams.get("state")).toBe("estado-xyz");
  return location.searchParams.get("code") ?? "";
}

function tokenRequest(params: Record<string, string>): Promise<Response> {
  return fetch(`${BASE}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
}

function callMcp(auth: string, body: unknown): Promise<Response> {
  return fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      Authorization: auth,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(body),
  });
}

const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "teste", version: "1" },
  },
};

describe("descoberta", () => {
  it("o 401 do /mcp aponta o servidor de autorização (é isso que liga o botão do Claude)", async () => {
    const res = await fetch(`${BASE}/mcp`, { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
    const challenge = res.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('Basic realm="ZuckPay MCP"');
    expect(challenge).toContain(
      `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource"`,
    );
  });

  it("metadados do recurso e do servidor de autorização", async () => {
    const resource = (await (
      await fetch(`${BASE}/.well-known/oauth-protected-resource`)
    ).json()) as Record<string, unknown>;
    expect(resource.resource).toBe(`${BASE}/mcp`);
    expect(resource.authorization_servers).toEqual([BASE]);

    const meta = (await (
      await fetch(`${BASE}/.well-known/oauth-authorization-server`)
    ).json()) as Record<string, unknown>;
    expect(meta.authorization_endpoint).toBe(`${BASE}/authorize`);
    expect(meta.token_endpoint).toBe(`${BASE}/token`);
    expect(meta.registration_endpoint).toBe(`${BASE}/register`);
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
  });
});

describe("registro de cliente", () => {
  it("aceita o callback do Claude", async () => {
    const res = await register();
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(typeof body.client_id).toBe("string");
    expect(body.token_endpoint_auth_method).toBe("none");
  });

  it.each([
    "https://atacante.example/callback",
    "http://claude.ai/api/mcp/auth_callback",
    "javascript:alert(1)",
    "https://claude.ai.atacante.example/cb",
    "https://user:pass@claude.ai/cb",
    "https://claude.ai/cb#frag",
  ])("RECUSA redirect_uri perigoso: %s", async (uri) => {
    const res = await register(uri);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_redirect_uri");
  });

  it("aceita loopback (clientes de desktop)", async () => {
    expect((await register("http://127.0.0.1:53682/callback")).status).toBe(201);
    expect((await register("http://localhost:8765/cb")).status).toBe(201);
  });
});

describe("fluxo completo", () => {
  it("registro, tela, código, token, chamada ao /mcp com Bearer e refresh", async () => {
    const clientId = await registerOk();
    const { verifier, challenge } = pkce();

    const { html } = await openForm(authorizeUrl(clientId, challenge));
    expect(html).toContain("Conectar à sua conta ZuckPay");
    expect(html).toContain("claude.ai");

    const code = await getCode(clientId, challenge);
    const tokenRes = await tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: CALLBACK,
      client_id: clientId,
      code_verifier: verifier,
    });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get("cache-control")).toBe("no-store");
    const tokens = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
    };
    expect(tokens.token_type).toBe("Bearer");
    expect(tokens.expires_in).toBe(3600);
    // Nada legível: a credencial não pode aparecer no token nem no código.
    expect(tokens.access_token).not.toContain(GOOD_SECRET);
    expect(code).not.toContain(GOOD_SECRET);
    expect(Buffer.from(tokens.access_token, "base64url").toString("latin1")).not.toContain(GOOD_ID);

    // O /mcp aceita o Bearer.
    const mcp = await callMcp(`Bearer ${tokens.access_token}`, INIT);
    expect(mcp.status).toBe(200);
    expect(await mcp.text()).toContain("zuckpay-mcp");
    const tools = await callMcp(`Bearer ${tokens.access_token}`, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    expect(tools.status).toBe(200);

    // Refresh devolve tokens novos que também funcionam.
    const refreshed = await tokenRequest({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: clientId,
    });
    expect(refreshed.status).toBe(200);
    const next = (await refreshed.json()) as { access_token: string };
    expect((await callMcp(`Bearer ${next.access_token}`, INIT)).status).toBe(200);
  });
});

describe("tela de autorização", () => {
  it("credencial errada: volta ao formulário, sem código e sem redirecionar", async () => {
    const clientId = await registerOk();
    const { challenge } = pkce();
    const { form, cookie } = await openForm(authorizeUrl(clientId, challenge));
    const res = await submit(form, cookie, GOOD_ID, "segredo_errado_abc");
    expect(res.status).toBe(401);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.text()).toContain("incorretos");
  });

  it("API fora do ar: mensagem própria, não diz que a credencial está errada", async () => {
    const clientId = await registerOk();
    const { challenge } = pkce();
    const { form, cookie } = await openForm(authorizeUrl(clientId, challenge));
    const res = await submit(form, cookie, "api_fora_do_ar", "qualquer_segredo_1");
    expect(await res.text()).toContain("Não consegui falar com a ZuckPay");
  });

  it("CSRF: sem o cookie da sessão o formulário é recusado", async () => {
    const clientId = await registerOk();
    const { challenge } = pkce();
    const { form } = await openForm(authorizeUrl(clientId, challenge));
    const res = await submit(form, undefined);
    expect(res.status).toBe(400);
    expect(res.headers.get("location")).toBeNull();
  });

  it("CSRF: cookie de outra sessão não vale", async () => {
    const clientId = await registerOk();
    const { challenge } = pkce();
    const a = await openForm(authorizeUrl(clientId, challenge));
    const b = await openForm(authorizeUrl(clientId, challenge));
    const res = await submit(a.form, b.cookie);
    expect(res.status).toBe(400);
  });

  it("formulário adulterado é recusado", async () => {
    const res = await submit("A".repeat(120), "mcp_csrf=x");
    expect(res.status).toBe(400);
  });

  it("nome do app com HTML é escapado (XSS)", async () => {
    const reg = await fetch(`${BASE}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "<img src=x onerror=alert(1)>",
        redirect_uris: [CALLBACK],
      }),
    });
    const { client_id } = (await reg.json()) as { client_id: string };
    const { html } = await openForm(authorizeUrl(client_id, pkce().challenge));
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("onerror=alert(1)>");
  });

  it("não redireciona quando redirect_uri não é o registrado (nunca devolve código a terceiro)", async () => {
    const clientId = await registerOk();
    const res = await fetch(
      authorizeUrl(clientId, pkce().challenge, {
        redirect_uri: "https://claude.com/outro/caminho",
      }),
      { redirect: "manual" },
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("location")).toBeNull();
  });

  it("exige PKCE S256", async () => {
    const clientId = await registerOk();
    const plain = await fetch(
      authorizeUrl(clientId, pkce().challenge, { code_challenge_method: "plain" }),
    );
    expect(plain.status).toBe(400);
    const missing = await fetch(authorizeUrl(clientId, "curto"));
    expect(missing.status).toBe(400);
  });

  it("recusa client_id inventado", async () => {
    const res = await fetch(authorizeUrl("A".repeat(100), pkce().challenge));
    expect(res.status).toBe(400);
  });
});

describe("troca do código", () => {
  it("PKCE: verifier errado é recusado", async () => {
    const clientId = await registerOk();
    const { challenge } = pkce();
    const code = await getCode(clientId, challenge);
    const res = await tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: CALLBACK,
      client_id: clientId,
      code_verifier: pkce().verifier,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_grant");
  });

  it("código só vale uma vez", async () => {
    const clientId = await registerOk();
    const { verifier, challenge } = pkce();
    const code = await getCode(clientId, challenge);
    const params = {
      grant_type: "authorization_code",
      code,
      redirect_uri: CALLBACK,
      client_id: clientId,
      code_verifier: verifier,
    };
    expect((await tokenRequest(params)).status).toBe(200);
    expect((await tokenRequest(params)).status).toBe(400);
  });

  it("código de um cliente não serve para outro", async () => {
    const a = await registerOk();
    const b = await registerOk();
    const { verifier, challenge } = pkce();
    const code = await getCode(a, challenge);
    const res = await tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: CALLBACK,
      client_id: b,
      code_verifier: verifier,
    });
    expect(res.status).toBe(400);
  });

  it("redirect_uri diferente na troca é recusado", async () => {
    const clientId = await registerOk();
    const { verifier, challenge } = pkce();
    const code = await getCode(clientId, challenge);
    const res = await tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: "https://claude.com/api/mcp/auth_callback",
      client_id: clientId,
      code_verifier: verifier,
    });
    expect(res.status).toBe(400);
  });

  it("grant desconhecido e refresh adulterado", async () => {
    const clientId = await registerOk();
    expect((await tokenRequest({ grant_type: "password", client_id: clientId })).status).toBe(400);
    const res = await tokenRequest({
      grant_type: "refresh_token",
      refresh_token: "B".repeat(200),
      client_id: clientId,
    });
    expect(res.status).toBe(400);
  });
});

describe("Bearer no /mcp", () => {
  it("token adulterado: 401 com invalid_token e o endereço do OAuth", async () => {
    const res = await callMcp(`Bearer ${"C".repeat(200)}`, INIT);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("access token expirado é recusado", async () => {
    const sealer = createSealer(SECRET);
    const token = sealer.seal("access", { cid: "x", id: GOOD_ID, sc: GOOD_SECRET }, -10);
    expect((await callMcp(`Bearer ${token}`, INIT)).status).toBe(401);
  });

  it("refresh token NÃO abre o /mcp (tipos de token não se misturam)", async () => {
    const sealer = createSealer(SECRET);
    const refresh = sealer.seal("refresh", { cid: "x", id: GOOD_ID, sc: GOOD_SECRET }, 600);
    expect((await callMcp(`Bearer ${refresh}`, INIT)).status).toBe(401);
  });

  it("o Basic continua funcionando como antes", async () => {
    const basic = "Basic " + Buffer.from(`${GOOD_ID}:${GOOD_SECRET}`).toString("base64");
    expect((await callMcp(basic, INIT)).status).toBe(200);
  });
});

describe("unidades", () => {
  it("seal: adulteração, tipo errado, expiração e chave errada", () => {
    const a = createSealer(SECRET);
    const token = a.seal("code", { x: 1 }, 60);
    expect(a.open("code", token)?.x).toBe(1);
    expect(a.open("access", token)).toBeUndefined();
    expect(a.open("code", token.slice(0, -2) + "AA")).toBeUndefined();
    expect(a.open("code", token, Math.floor(Date.now() / 1000) + 61)).toBeUndefined();
    expect(
      createSealer("outra-chave-com-mais-de-trinta-e-dois-caracteres!").open("code", token),
    ).toBeUndefined();
    expect(() => createSealer("curto")).toThrow();
  });

  it("política de redirect", () => {
    const p = createRedirectPolicy(["meuapp.example"]);
    expect(p.allows("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(p.allows("https://meuapp.example/cb")).toBe(true);
    expect(p.allows("https://app.meuapp.example/cb")).toBe(true);
    expect(p.allows("https://naomeuapp.example/cb")).toBe(false);
    expect(p.allows("http://127.0.0.1:9999/cb")).toBe(true);
    expect(p.allows("http://exemplo.com/cb")).toBe(false);
    expect(p.allows("cursor://anysphere.cursor-retrieval/oauth/callback")).toBe(true);
    expect(p.allows("data:text/html,x")).toBe(false);
    expect(p.allows("")).toBe(false);
  });
});

describe("limite de tentativas", () => {
  it("o formulário trava depois de poucas tentativas (é um oráculo de credencial)", async () => {
    const limited = startHttpServer(
      {
        PORT: "8980",
        MCP_RATE_LIMIT_PER_MINUTE: "1000",
        MCP_PUBLIC_URL: "http://127.0.0.1:8980",
        MCP_OAUTH_SECRET: SECRET,
        MCP_OAUTH_RATE_LIMIT_PER_MINUTE: "3",
      } as NodeJS.ProcessEnv,
      { createConnection: async () => "unsupported", verifyCredentials: async () => "invalid" },
    );
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        const res = await fetch("http://127.0.0.1:8980/authorize", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "form=x",
        });
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 3).every((s) => s === 400)).toBe(true);
      expect(statuses.slice(3)).toEqual([429, 429]);
    } finally {
      await new Promise<void>((resolve) => limited.close(() => resolve()));
    }
  });
});

describe("configuração", () => {
  const base = { PORT: "8979" } as NodeJS.ProcessEnv;
  it("URL pública sem segredo forte falha na subida", () => {
    expect(() => startHttpServer({ ...base, MCP_PUBLIC_URL: "https://mcp.exemplo.com" })).toThrow(
      /MCP_OAUTH_SECRET/,
    );
    expect(() =>
      startHttpServer({
        ...base,
        MCP_PUBLIC_URL: "https://mcp.exemplo.com",
        MCP_OAUTH_SECRET: "curto",
      }),
    ).toThrow(/MCP_OAUTH_SECRET/);
  });
  it("segredo sem URL pública falha; http fora do localhost falha", () => {
    expect(() => startHttpServer({ ...base, MCP_OAUTH_SECRET: SECRET })).toThrow(/MCP_PUBLIC_URL/);
    expect(() =>
      startHttpServer({
        ...base,
        MCP_PUBLIC_URL: "http://mcp.exemplo.com",
        MCP_OAUTH_SECRET: SECRET,
      }),
    ).toThrow(/https/);
  });
});
