import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import type { Server } from "node:http";
import {
  createConnectionOnApi,
  startHttpServer,
  verifyCredentialsAgainstApi,
} from "../src/http.js";
import type { ConnectionResult, CredentialVerdict } from "../src/oauth/server.js";
import { createSealer } from "../src/oauth/seal.js";

const PORT = 8986;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = "segredo-de-teste-com-mais-de-trinta-e-dois-caracteres";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const OWNER = { id: "dono_da_conta_123", secret: "segredo_do_dono_abc" };
const CONN = { clientId: "zmcp_conexao_1", clientSecret: "zms_segredo_da_conexao" };

let server: Server | undefined;
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");

const createConnection = vi.fn<(...args: unknown[]) => Promise<ConnectionResult>>();
const verifyCredentials = vi.fn<(id: string) => Promise<CredentialVerdict>>();

async function connect(
  id = OWNER.id,
  extra: Record<string, string> = {},
): Promise<{ res: Response; clientId: string }> {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  server ??= startHttpServer(
    {
      PORT: String(PORT),
      MCP_PUBLIC_URL: BASE,
      MCP_OAUTH_SECRET: SECRET,
      MCP_OAUTH_RATE_LIMIT_PER_MINUTE: "500",
    } as NodeJS.ProcessEnv,
    { verifyCredentials, createConnection },
  );
  const reg = await fetch(`${BASE}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [CALLBACK] }),
  });
  const clientId = ((await reg.json()) as { client_id: string }).client_id;
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  const page = await fetch(`${BASE}/authorize?${query.toString()}`);
  const form = /name="form" value="([^"]+)"/.exec(await page.text())?.[1] ?? "";
  const res = await fetch(`${BASE}/authorize`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: (page.headers.get("set-cookie") ?? "").split(";")[0] ?? "",
    },
    body: new URLSearchParams({
      form,
      client_id: id,
      client_secret: OWNER.secret,
      read_only: "true",
      max_charge: "150",
      ...extra,
    }).toString(),
  });
  return { res, clientId };
}

function token(params: Record<string, string>): Promise<Response> {
  return fetch(`${BASE}/token`, { method: "POST", body: new URLSearchParams(params) });
}

async function exchange(res: Response, clientId: string): Promise<Record<string, string>> {
  const code = new URL(res.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const answer = await token({
    grant_type: "authorization_code",
    code,
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_verifier: verifier,
  });
  expect(answer.status).toBe(200);
  return (await answer.json()) as Record<string, string>;
}

const open = (value: string | undefined): Record<string, unknown> =>
  createSealer(SECRET).open("access", value ?? "") ?? {};

afterAll(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  createConnection.mockReset();
  verifyCredentials.mockReset();
});

describe("credencial própria de cada conexão", () => {
  it("o token leva a credencial da conexão, nunca a do dono", async () => {
    verifyCredentials.mockResolvedValue("ok");
    createConnection.mockResolvedValue(CONN);
    const { res, clientId } = await connect();
    const payload = open((await exchange(res, clientId)).access_token);
    expect(payload).toMatchObject({ id: CONN.clientId, sc: CONN.clientSecret });
    expect(JSON.stringify(payload)).not.toContain(OWNER.secret);
    expect(createConnection).toHaveBeenCalledWith(OWNER.id, OWNER.secret, "Claude", {
      readOnly: true,
      maxChargeBrl: 150,
      allowSharing: false,
    });
  });

  it("conexão cancelada não renova; API fora do ar renova", async () => {
    verifyCredentials.mockResolvedValue("ok");
    createConnection.mockResolvedValue(CONN);
    const { res, clientId } = await connect();
    const refresh = {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: (await exchange(res, clientId)).refresh_token ?? "",
    };
    expect((await token(refresh)).status).toBe(200);
    verifyCredentials.mockResolvedValue("unavailable");
    expect((await token(refresh)).status).toBe(200);
    verifyCredentials.mockResolvedValue("invalid");
    const denied = await token(refresh);
    expect(denied.status).toBe(400);
    expect(await denied.json()).toMatchObject({ error: "invalid_grant" });
  });

  it("API sem o recurso: funciona como antes", async () => {
    verifyCredentials.mockResolvedValue("ok");
    createConnection.mockResolvedValue("unsupported");
    const { res, clientId } = await connect();
    expect(open((await exchange(res, clientId)).access_token).id).toBe(OWNER.id);
  });

  it("falha ou recusa ao criar a conexão não entrega a chave do dono", async () => {
    verifyCredentials.mockResolvedValue("ok");
    for (const result of ["unavailable", { error: "Limite de 20 conexões ativas." }] as const) {
      createConnection.mockResolvedValue(result);
      const { res } = await connect();
      expect(res.status).toBe(401);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("limite por dia vai para a API, e nunca é prometido sem ela", async () => {
    verifyCredentials.mockResolvedValue("ok");
    createConnection.mockResolvedValue(CONN);
    expect((await connect(OWNER.id, { max_daily: "2000,50" })).res.status).toBe(302);
    expect(createConnection.mock.calls[0]?.at(3)).toMatchObject({ maxDailyBrl: 2000.5 });

    createConnection.mockResolvedValue("unsupported");
    const refused = await connect(OWNER.id, { max_daily: "2000" });
    expect(refused.res.headers.get("location")).toBeNull();
    expect(await refused.res.text()).toContain('value="2000"');

    const pasted = await connect("zmcp_do_painel", { max_daily: "2000" });
    expect(await pasted.res.text()).toContain("definido no painel");
  });

  it("conta com lista de IPs recebe a orientação certa", async () => {
    verifyCredentials.mockResolvedValue("ip_blocked");
    const { res } = await connect();
    expect(res.headers.get("location")).toBeNull();
    expect(await res.text()).toContain("Funciona fora da minha lista de IPs");
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("credencial que já é de conexão é usada direto", async () => {
    verifyCredentials.mockResolvedValue("ok");
    const { res, clientId } = await connect("zmcp_do_painel");
    expect(open((await exchange(res, clientId)).access_token).id).toBe("zmcp_do_painel");
    expect(createConnection).not.toHaveBeenCalled();
  });
});

describe("verifyCredentialsAgainstApi", () => {
  it("separa IP não autorizado de credencial errada", async () => {
    const run = (status: number, body: string): Promise<CredentialVerdict> => {
      vi.stubGlobal("fetch", async () => new Response(body, { status }));
      return verifyCredentialsAgainstApi("https://api.test/conta", "a", "b");
    };
    expect(await run(403, '{"error":"IP_NOT_ALLOWED","message":"x"}')).toBe("ip_blocked");
    expect(await run(403, '{"message":"x"}')).toBe("invalid");
    expect(await run(401, '{"error":"INVALID_CREDENTIALS"}')).toBe("invalid");
    expect(await run(200, "{}")).toBe("ok");
  });
});

describe("createConnectionOnApi", () => {
  const run = (status: number, body: string): Promise<ConnectionResult> => {
    vi.stubGlobal("fetch", async () => new Response(body, { status }));
    return createConnectionOnApi("https://api.test/conta", "a", "b", "Claude", {
      readOnly: false,
      allowSharing: false,
    });
  };

  it("recusa se a API não confirmar o limite por dia", async () => {
    const run2 = (body: string): Promise<ConnectionResult> => {
      vi.stubGlobal("fetch", async () => new Response(body, { status: 201 }));
      return createConnectionOnApi("https://api.test/conta", "a", "b", "Claude", {
        readOnly: false,
        allowSharing: false,
        maxDailyBrl: 100,
      });
    };
    const ids = '"client_id":"zmcp_1","client_secret":"zms_1"';
    expect(await run2(`{${ids}}`)).toHaveProperty("error");
    expect(await run2(`{${ids},"limits":["max_daily"]}`)).toHaveProperty("clientId", "zmcp_1");
  });

  it("traduz cada resposta da API", async () => {
    expect(await run(201, '{"client_id":"zmcp_1","client_secret":"zms_1"}')).toEqual({
      clientId: "zmcp_1",
      clientSecret: "zms_1",
    });
    expect(await run(404, "<html>nada aqui</html>")).toBe("unsupported");
    expect(await run(422, '{"message":"Limite atingido."}')).toEqual({ error: "Limite atingido." });
    expect(await run(200, "{}")).toBe("unavailable");
    expect(await run(403, "{}")).toBe("unavailable");
    expect(await run(503, "{}")).toBe("unavailable");
  });
});
