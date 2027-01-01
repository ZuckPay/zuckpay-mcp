/**
 * O limite de requisições é de CADA cliente. Dois jeitos de ele virar um limite
 * só para todos, os dois vistos em produção em 30/12/2026:
 * - no Railway, o último hop do X-Forwarded-For é a borda, igual para todos;
 * - Claude e ChatGPT chamam de poucos IPs, divididos por todos os usuários.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Buffer } from "node:buffer";
import type { Server } from "node:http";
import { startHttpServer } from "../src/http.js";
import { createSealer } from "../src/oauth/seal.js";

const PORT = 8983;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = "segredo-de-teste-com-mais-de-trinta-e-dois-caracteres";
const POR_IP = 5;
const POR_CREDENCIAL = POR_IP * 4;
const BORDA = "46.151.194.130";

let server: Server;

beforeAll(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  server = startHttpServer(
    {
      PORT: String(PORT),
      MCP_RATE_LIMIT_PER_MINUTE: String(POR_IP),
      MCP_TRUST_PROXY: "true",
      RAILWAY_ENVIRONMENT_ID: "ambiente-de-teste",
      MCP_PUBLIC_URL: BASE,
      MCP_OAUTH_SECRET: SECRET,
    } as NodeJS.ProcessEnv,
    { createConnection: async () => "unsupported", verifyCredentials: async () => "invalid" },
  );
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.restoreAllMocks();
});

function listar(ip: string, authorization: string): Promise<Response> {
  return fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "X-Real-IP": ip,
      "X-Forwarded-For": `${ip}, ${BORDA}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
}

async function codigos(vezes: number, ip: string, authorization: string): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < vezes; i += 1) {
    out.push((await listar(ip, authorization)).status);
  }
  return out;
}

const basic = (id: string): string =>
  "Basic " + Buffer.from(`${id}:segredo_falso_abcdef`, "utf8").toString("base64");
const bearer = (id: string): string =>
  "Bearer " + createSealer(SECRET).seal("access", { cid: "app", id, sc: "segredo_falso" }, 3600);

describe("limite por cliente", () => {
  it("quem estoura o limite não derruba o vizinho da mesma borda", async () => {
    const primeiro = await codigos(POR_IP + 1, "203.0.113.10", basic("cliente_basic_1"));
    expect(primeiro).toEqual([...Array<number>(POR_IP).fill(200), 429]);
    expect((await listar("203.0.113.11", basic("cliente_basic_2"))).status).toBe(200);
  });

  it("sellers no mesmo IP do Claude: cada um com o seu limite", async () => {
    const claude = "160.79.104.10";
    const a = await codigos(POR_CREDENCIAL + 1, claude, bearer("seller_a_123456"));
    expect(a.slice(0, POR_CREDENCIAL).every((c) => c === 200)).toBe(true);
    expect(a.at(-1)).toBe(429);
    expect((await listar(claude, bearer("seller_b_123456"))).status).toBe(200);
  });

  it("token inválido ou Basic continuam contando por IP", async () => {
    const lixo = await codigos(POR_IP + 1, "203.0.113.20", "Bearer token-que-nao-abre");
    expect(lixo).toEqual([...Array<number>(POR_IP).fill(401), 429]);
    const falso = createSealer("outro-segredo-com-mais-de-trinta-e-dois-caracteres").seal(
      "access",
      { cid: "app", id: "invasor_123456", sc: "x" },
      3600,
    );
    const outraChave = await codigos(POR_IP + 1, "203.0.113.21", `Bearer ${falso}`);
    expect(outraChave).toEqual([...Array<number>(POR_IP).fill(401), 429]);
  });
});
