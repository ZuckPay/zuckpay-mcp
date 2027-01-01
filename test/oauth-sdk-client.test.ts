/**
 * Compatibilidade com um cliente OAuth REAL: usa o cliente do SDK oficial do
 * MCP, que faz a descoberta (RFC 9728/8414), o registro dinâmico, o PKCE e a
 * troca do código sozinho, exatamente como o botão de conector de um app. Se
 * isto passa, o servidor fala o protocolo de verdade e não só o que escrevemos.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  UnauthorizedError,
  type OAuthClientProvider,
} from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { startHttpServer } from "../src/http.js";

const PORT = 8981;
const BASE = `http://127.0.0.1:${PORT}`;
const CALLBACK = "http://127.0.0.1:53682/callback";

let server: Server;

beforeAll(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  server = startHttpServer(
    {
      PORT: String(PORT),
      MCP_RATE_LIMIT_PER_MINUTE: "1000",
      MCP_PUBLIC_URL: BASE,
      MCP_OAUTH_SECRET: "segredo-de-teste-com-mais-de-trinta-e-dois-caracteres",
    } as NodeJS.ProcessEnv,
    {
      createConnection: async () => "unsupported",
      verifyCredentials: async (id, secret) =>
        id === "cid_ok_123456" && secret === "sec_ok_123456" ? "ok" : "invalid",
    },
  );
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.restoreAllMocks();
});

class MemoryProvider implements OAuthClientProvider {
  info: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  verifier = "";
  authorizationUrl: URL | undefined;

  get redirectUrl(): string {
    return CALLBACK;
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Cliente de teste",
      redirect_uris: [CALLBACK],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.info;
  }
  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.info = info;
  }
  tokens(): OAuthTokens | undefined {
    return this.saved;
  }
  saveTokens(tokens: OAuthTokens): void {
    this.saved = tokens;
  }
  redirectToAuthorization(url: URL): void {
    this.authorizationUrl = url;
  }
  saveCodeVerifier(verifier: string): void {
    this.verifier = verifier;
  }
  codeVerifier(): string {
    return this.verifier;
  }
}

describe("cliente OAuth do SDK oficial", () => {
  it("descobre, registra, autoriza com PKCE e chama as tools", async () => {
    const provider = new MemoryProvider();
    const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      authProvider: provider,
    });
    const client = new Client({ name: "teste-sdk", version: "1.0.0" });

    // 1) Sem token: o SDK segue o WWW-Authenticate, descobre e abre a autorização.
    await expect(client.connect(transport)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(provider.info).toBeDefined();
    expect(provider.authorizationUrl?.pathname).toBe("/authorize");

    // 2) "Navegador": abre a tela, cola as credenciais e pega o código do redirect.
    const page = await fetch(provider.authorizationUrl as URL);
    expect(page.status).toBe(200);
    const html = await page.text();
    const form = /name="form" value="([^"]+)"/.exec(html)?.[1] ?? "";
    const cookie = (page.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const done = await fetch(`${BASE}/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
      body: new URLSearchParams({
        form,
        client_id: "cid_ok_123456",
        client_secret: "sec_ok_123456",
      }).toString(),
    });
    expect(done.status).toBe(302);
    const code = new URL(done.headers.get("location") ?? "").searchParams.get("code") ?? "";
    expect(code).not.toBe("");

    // 3) O SDK troca o código (com o PKCE dele) e guarda os tokens.
    await transport.finishAuth(code);
    expect(provider.saved?.access_token).toBeTruthy();
    expect(provider.saved?.refresh_token).toBeTruthy();

    // 4) Agora conecta de verdade e usa o MCP.
    const authed = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      authProvider: provider,
    });
    const connected = new Client({ name: "teste-sdk", version: "1.0.0" });
    await connected.connect(authed);
    const tools = await connected.listTools();
    expect(tools.tools.length).toBeGreaterThan(5);
    await connected.close();
  });
});
