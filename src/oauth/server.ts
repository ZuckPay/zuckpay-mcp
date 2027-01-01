/**
 * Servidor OAuth 2.1 do zuckpay-mcp (stateless, para o botão "conector" do
 * Claude e de outros clientes que só falam OAuth).
 *
 * Como funciona:
 * 1. O cliente descobre os endereços em /.well-known/... (RFC 9728 e 8414).
 * 2. Registra-se sozinho em POST /register (RFC 7591). O client_id devolvido é
 *    um blob selado com os redirect_uri aceitos: nada fica em banco.
 * 3. Abre /authorize no navegador do usuário. Ele cola o Client ID e o Client
 *    Secret da API, que são CONFERIDOS na API ZuckPay antes de seguir.
 * 4. O cliente troca o código em POST /token (PKCE S256 obrigatório) e recebe
 *    um access token (1 h) e um refresh token (30 dias), ambos selados.
 * 5. POST /mcp aceita `Authorization: Bearer <access token>`: o token abre,
 *    revela a credencial do tenant, e o fluxo é o mesmo do Basic.
 *
 * Segurança (o que este arquivo garante):
 * - PKCE S256 obrigatório; sem `plain`.
 * - redirect_uri só de clientes MCP conhecidos (ver redirect.ts), igualdade
 *   exata com o registrado: é isso que impede desvio de código.
 * - CSRF no formulário (cookie + token selado), porque o formulário cria um
 *   vínculo de conta: sem isso, um site terceiro ligaria o Claude da vítima à
 *   conta do atacante.
 * - Rate limit no formulário por IP e por Client ID tentado (a tela é um
 *   oráculo de "esta credencial é válida?").
 * - Código de uso único por instância (jti) e validade de 60 s.
 * - A credencial só existe cifrada dentro dos blobs; nunca é logada, nunca vai
 *   em URL (o código e os tokens também não carregam nada legível).
 *
 * Revogação: este servidor não guarda estado, então quem revoga é a API. Ao
 * autorizar, a credencial do dono é trocada por uma credencial própria daquela
 * conexão (POST /v3/mcp/connections); é ela que vai no token. Cancelar a conexão
 * no painel derruba só aquele assistente. Os limites também são conferidos lá.
 */

import { Buffer } from "node:buffer";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  parsePermissions,
  PermissionConfigError,
  permissionsFromToken,
  permissionsToToken,
  type Permissions,
} from "../permissions.js";
import { createRateLimiter } from "../rate-limit.js";
import { renderAuthorizePage, renderErrorPage, type PermissionChoices } from "./page.js";
import { createRedirectPolicy, describeRedirect } from "./redirect.js";
import { createSealer, type Sealer } from "./seal.js";

const CLIENT_TTL_S = 5 * 365 * 24 * 3600;
const CODE_TTL_S = 60;
const FORM_TTL_S = 15 * 60;
const ACCESS_TTL_S = 3600;
const REFRESH_TTL_S = 30 * 24 * 3600;
const MAX_FORM_BYTES = 16 * 1024;
const MAX_REGISTER_BYTES = 16 * 1024;
const MAX_REDIRECT_URIS = 5;
const MAX_USED_CODES = 20_000;

/** "ip_blocked" = credencial certa, mas a conta só aceita IPs da lista dela. */
export type CredentialVerdict = "ok" | "invalid" | "ip_blocked" | "unavailable";

/**
 * "unsupported" = a API ainda não tem o recurso (404): segue com a credencial do
 * dono, como antes. Qualquer outra falha interrompe a conexão.
 */
export type ConnectionResult =
  | { readonly clientId: string; readonly clientSecret: string }
  | { readonly error: string }
  | "unsupported"
  | "unavailable";

export interface OAuthDeps {
  verifyCredentials(clientId: string, clientSecret: string): Promise<CredentialVerdict>;
  createConnection?(
    clientId: string,
    clientSecret: string,
    appName: string,
    permissions: Permissions,
  ): Promise<ConnectionResult>;
}

/** Credencial que já é de uma conexão (criada no painel ou por esta tela). */
const CONNECTION_ID = /^zmcp_/;

export interface OAuthOptions {
  /** URL pública do serviço, sem barra final (ex.: https://mcp.zuckpay.com.br). */
  readonly issuer: string;
  readonly secret: string;
  readonly extraRedirectHosts?: readonly string[];
  /** Tentativas por minuto no formulário (por IP e por Client ID). Padrão 10. */
  readonly formRateLimit?: number;
}

export interface BearerCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
  /** Nome que o aplicativo declarou ao se registrar (ex.: "Claude"). */
  readonly appName?: string;
  /** O que o dono da conta liberou na tela de autorização. */
  readonly permissions?: Permissions;
}

export interface OAuthHandler {
  /** Trata a rota se for do OAuth; devolve false se não for. */
  handle(req: IncomingMessage, res: ServerResponse, path: string, ip: string): Promise<boolean>;
  /** Abre o access token. undefined = sem Bearer; "invalid" = Bearer ruim/expirado. */
  resolveBearer(header: string | undefined): BearerCredentials | "invalid" | undefined;
  /** URL dos metadados do recurso, para o WWW-Authenticate do /mcp. */
  readonly resourceMetadataUrl: string;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
  extra: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    Pragma: "no-cache",
    "X-Content-Type-Options": "nosniff",
    ...extra,
  });
  res.end(payload);
}

function oauthError(
  res: ServerResponse,
  status: number,
  error: string,
  description: string,
  extra: Record<string, string> = {},
): void {
  sendJson(res, status, { error, error_description: description }, extra);
}

function sendHtml(res: ServerResponse, status: number, html: string, cookie?: string): void {
  const headers: Record<string, string | string[]> = {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(html)),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
  };
  if (cookie !== undefined) {
    headers["Set-Cookie"] = cookie;
  }
  res.writeHead(status, headers);
  res.end(html);
}

function readLimited(req: IncomingMessage, limit: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    req.on("data", (chunk: Buffer) => {
      if (done) return;
      total += chunk.length;
      if (total > limit) {
        done = true;
        resolve(undefined);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!done) {
        done = true;
        resolve(Buffer.concat(chunks).toString("utf8"));
      }
    });
    req.on("error", () => {
      if (!done) {
        done = true;
        resolve(undefined);
      }
    });
  });
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

function readCookie(req: IncomingMessage, name: string): string | undefined {
  const header = req.headers.cookie;
  if (header === undefined) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

// eslint-disable-next-line no-control-regex -- remover caracteres de controle é o objetivo
const CONTROL_OR_ANGLE = /[\u0000-\u001f\u007f<>]/g;

/** Nome do app para exibir: só texto simples, curto, sem controle. */
function cleanAppName(raw: unknown): string {
  const text = typeof raw === "string" ? raw : "";
  const cleaned = text.replace(CONTROL_OR_ANGLE, "").trim().slice(0, 60);
  return cleaned === "" ? "Aplicativo MCP" : cleaned;
}

function redirectTo(
  res: ServerResponse,
  redirectUri: string,
  params: Record<string, string | undefined>,
): void {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }
  res.writeHead(302, { Location: url.toString(), "Cache-Control": "no-store" });
  res.end();
}

export function createOAuth(options: OAuthOptions, deps: OAuthDeps): OAuthHandler {
  const issuer = options.issuer.replace(/\/+$/, "");
  const resourceUrl = `${issuer}/mcp`;
  const secureCookies = issuer.startsWith("https://");
  const cookieName = secureCookies ? "__Host-mcp_csrf" : "mcp_csrf";
  const sealer: Sealer = createSealer(options.secret);
  const policy = createRedirectPolicy(options.extraRedirectHosts ?? []);
  const formLimit = options.formRateLimit ?? 10;
  const formLimiter = createRateLimiter(formLimit);
  const attemptLimiter = createRateLimiter(formLimit);
  const tokenLimiter = createRateLimiter(formLimit * 6);
  const registerLimiter = createRateLimiter(formLimit * 2);
  const usedCodes = new Map<string, number>();

  function markCodeUsed(jti: string, expSeconds: number): boolean {
    const now = Math.floor(Date.now() / 1000);
    if (usedCodes.size >= MAX_USED_CODES) {
      for (const [key, exp] of usedCodes) {
        if (exp <= now) usedCodes.delete(key);
      }
      if (usedCodes.size >= MAX_USED_CODES) return false;
    }
    if (usedCodes.has(jti)) return false;
    usedCodes.set(jti, expSeconds);
    return true;
  }

  const sweepTimer = setInterval(() => {
    const now = Math.floor(Date.now() / 1000);
    for (const [key, exp] of usedCodes) {
      if (exp <= now) usedCodes.delete(key);
    }
    formLimiter.sweep();
    attemptLimiter.sweep();
    tokenLimiter.sweep();
    registerLimiter.sweep();
  }, 60_000);
  sweepTimer.unref();

  function metadataResource(): Record<string, unknown> {
    return {
      resource: resourceUrl,
      authorization_servers: [issuer],
      bearer_methods_supported: ["header"],
      scopes_supported: ["mcp"],
      resource_name: "ZuckPay MCP",
    };
  }

  function metadataServer(): Record<string, unknown> {
    return {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      registration_endpoint: `${issuer}/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["mcp"],
    };
  }

  async function handleRegister(
    req: IncomingMessage,
    res: ServerResponse,
    ip: string,
  ): Promise<void> {
    const verdict = registerLimiter.check(ip);
    if (!verdict.ok) {
      oauthError(res, 429, "temporarily_unavailable", "Muitas tentativas. Tente em instantes.", {
        "Retry-After": String(verdict.retryAfterSec),
      });
      return;
    }
    const raw = await readLimited(req, MAX_REGISTER_BYTES);
    let body: unknown;
    try {
      body = raw === undefined ? undefined : JSON.parse(raw);
    } catch {
      body = undefined;
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      oauthError(res, 400, "invalid_client_metadata", "Corpo JSON inválido.");
      return;
    }
    const record = body as Record<string, unknown>;
    const uris = record.redirect_uris;
    if (
      !Array.isArray(uris) ||
      uris.length === 0 ||
      uris.length > MAX_REDIRECT_URIS ||
      !uris.every((u): u is string => typeof u === "string" && policy.allows(u))
    ) {
      oauthError(
        res,
        400,
        "invalid_redirect_uri",
        "redirect_uris ausente ou com endereço que este servidor não aceita.",
      );
      return;
    }
    const method = str(record.token_endpoint_auth_method);
    if (method !== undefined && method !== "none") {
      oauthError(
        res,
        400,
        "invalid_client_metadata",
        "Só token_endpoint_auth_method=none é aceito.",
      );
      return;
    }
    const name = cleanAppName(record.client_name);
    const clientId = sealer.seal("client", { ru: uris, nm: name }, CLIENT_TTL_S);
    sendJson(res, 201, {
      client_id: clientId,
      client_name: name,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      client_id_issued_at: Math.floor(Date.now() / 1000),
    });
  }

  interface ValidatedAuthorize {
    readonly clientToken: string;
    readonly appName: string;
    readonly redirectUri: string;
    readonly state: string | undefined;
    readonly challenge: string;
  }

  /** Valida os parâmetros do /authorize. Devolve string = erro para mostrar na tela. */
  function validateAuthorize(params: URLSearchParams): ValidatedAuthorize | string {
    const clientToken = params.get("client_id") ?? "";
    const registered = sealer.open("client", clientToken);
    if (registered === undefined) {
      return "Aplicativo não reconhecido. Refaça a conexão no aplicativo.";
    }
    const allowed = Array.isArray(registered.ru) ? registered.ru : [];
    const redirectUri = params.get("redirect_uri") ?? "";
    if (!allowed.includes(redirectUri) || !policy.allows(redirectUri)) {
      return "Endereço de retorno não autorizado para este aplicativo.";
    }
    const resource = params.get("resource");
    if (resource !== null && resource !== resourceUrl && resource !== issuer) {
      return "Recurso solicitado inválido.";
    }
    if ((params.get("response_type") ?? "") !== "code") {
      return "Tipo de resposta não suportado.";
    }
    const challenge = params.get("code_challenge") ?? "";
    if (
      (params.get("code_challenge_method") ?? "") !== "S256" ||
      !/^[A-Za-z0-9_-]{43}$/.test(challenge)
    ) {
      return "O aplicativo precisa usar PKCE (S256).";
    }
    const state = params.get("state") ?? undefined;
    if (state !== undefined && state.length > 512) {
      return "Parâmetro state grande demais.";
    }
    return {
      clientToken,
      appName: cleanAppName(registered.nm),
      redirectUri,
      state,
      challenge,
    };
  }

  function csrfCookie(value: string): string {
    return `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${FORM_TTL_S}${secureCookies ? "; Secure" : ""}`;
  }

  function showForm(
    res: ServerResponse,
    v: ValidatedAuthorize,
    csrf: string,
    error?: string,
    choices?: PermissionChoices,
  ): void {
    const formToken = sealer.seal(
      "form",
      { cid: v.clientToken, ru: v.redirectUri, st: v.state ?? null, cc: v.challenge, csrf },
      FORM_TTL_S,
    );
    const html = renderAuthorizePage({
      appName: v.appName,
      redirectHost: describeRedirect(v.redirectUri),
      formToken,
      ...(choices === undefined ? {} : { choices }),
      ...(error === undefined ? {} : { error }),
    });
    sendHtml(res, error === undefined ? 200 : 401, html, csrfCookie(csrf));
  }

  function handleAuthorizeGet(req: IncomingMessage, res: ServerResponse, ip: string): void {
    const verdict = formLimiter.check(ip);
    if (!verdict.ok) {
      sendHtml(res, 429, renderErrorPage("Muitas tentativas. Aguarde um minuto."));
      return;
    }
    const query = new URL(req.url ?? "/", issuer).searchParams;
    const checked = validateAuthorize(query);
    if (typeof checked === "string") {
      sendHtml(res, 400, renderErrorPage(checked));
      return;
    }
    showForm(res, checked, randomBytes(24).toString("base64url"));
  }

  async function handleAuthorizePost(
    req: IncomingMessage,
    res: ServerResponse,
    ip: string,
  ): Promise<void> {
    const ipVerdict = formLimiter.check(ip);
    if (!ipVerdict.ok) {
      sendHtml(res, 429, renderErrorPage("Muitas tentativas. Aguarde um minuto."));
      return;
    }
    const raw = await readLimited(req, MAX_FORM_BYTES);
    if (raw === undefined) {
      sendHtml(res, 413, renderErrorPage("Formulário grande demais."));
      return;
    }
    const form = new URLSearchParams(raw);
    const ctx = sealer.open("form", form.get("form") ?? "");
    if (ctx === undefined) {
      sendHtml(res, 400, renderErrorPage("Esta página expirou. Refaça a conexão no aplicativo."));
      return;
    }
    const cookie = readCookie(req, cookieName);
    const csrf = typeof ctx.csrf === "string" ? ctx.csrf : "";
    if (cookie === undefined || csrf === "" || !safeEqual(cookie, csrf)) {
      sendHtml(res, 400, renderErrorPage("Não foi possível confirmar a sessão. Refaça a conexão."));
      return;
    }
    const redirectUri = typeof ctx.ru === "string" ? ctx.ru : "";
    const clientToken = typeof ctx.cid === "string" ? ctx.cid : "";
    const challenge = typeof ctx.cc === "string" ? ctx.cc : "";
    const state = typeof ctx.st === "string" ? ctx.st : undefined;
    const registered = sealer.open("client", clientToken);
    if (registered === undefined || !policy.allows(redirectUri)) {
      sendHtml(res, 400, renderErrorPage("Aplicativo não reconhecido. Refaça a conexão."));
      return;
    }
    const v: ValidatedAuthorize = {
      clientToken,
      appName: cleanAppName(registered.nm),
      redirectUri,
      state,
      challenge,
    };

    const clientId = (form.get("client_id") ?? "").trim();
    const clientSecret = (form.get("client_secret") ?? "").trim();
    // Se algo der errado, a tela volta com as MESMAS escolhas: perder um "só
    // consultar" aqui daria mais acesso do que a pessoa marcou.
    const choices: PermissionChoices = {
      readOnly: form.get("read_only") === "true",
      maxCharge: (form.get("max_charge") ?? "").slice(0, 20),
      maxDaily: (form.get("max_daily") ?? "").slice(0, 20),
      allowSharing: form.get("allow_splits") === "true",
    };
    let permissions: Permissions;
    try {
      permissions = parsePermissions({
        readOnly: String(choices.readOnly),
        maxCharge: choices.maxCharge,
        maxDaily: choices.maxDaily,
        allowSharing: String(choices.allowSharing),
      });
    } catch (err) {
      if (err instanceof PermissionConfigError) {
        showForm(res, v, csrf, err.message, choices);
        return;
      }
      throw err;
    }
    const shape =
      clientId !== "" &&
      clientSecret !== "" &&
      clientId.length <= 256 &&
      clientSecret.length <= 256 &&
      // eslint-disable-next-line no-control-regex -- rejeitar espaço/controle é o objetivo
      !/[\u0000-\u0020\u007f]/.test(clientId + clientSecret);
    if (!shape) {
      showForm(res, v, csrf, "Preencha o Client ID e o Client Secret, sem espaços.", choices);
      return;
    }

    const attemptKey = createHash("sha256").update(clientId).digest("base64url").slice(0, 22);
    const attempt = attemptLimiter.check(attemptKey);
    if (!attempt.ok) {
      sendHtml(
        res,
        429,
        renderErrorPage("Muitas tentativas com este Client ID. Aguarde um minuto."),
      );
      return;
    }

    const result = await deps.verifyCredentials(clientId, clientSecret);
    if (result === "invalid") {
      showForm(
        res,
        v,
        csrf,
        "Client ID ou Client Secret incorretos. Confira no painel e tente de novo.",
        choices,
      );
      return;
    }
    if (result === "ip_blocked") {
      showForm(
        res,
        v,
        csrf,
        'Sua conta só aceita IPs autorizados. No painel, em ZuckPay MCP, crie uma conexão com a opção "Funciona fora da minha lista de IPs" e use os dados dela aqui.',
        choices,
      );
      return;
    }
    if (result === "unavailable") {
      showForm(
        res,
        v,
        csrf,
        "Não consegui falar com a ZuckPay agora. Tente de novo em instantes.",
        choices,
      );
      return;
    }

    if (permissions.maxDailyBrl !== undefined && CONNECTION_ID.test(clientId)) {
      showForm(
        res,
        v,
        csrf,
        "O limite por dia desta conexão é definido no painel, em ZuckPay MCP. Deixe o campo em branco aqui.",
        choices,
      );
      return;
    }

    let granted = { clientId, clientSecret };
    if (deps.createConnection !== undefined && !CONNECTION_ID.test(clientId)) {
      const created = await deps.createConnection(clientId, clientSecret, v.appName, permissions);
      if (created === "unavailable") {
        showForm(
          res,
          v,
          csrf,
          "Não consegui falar com a ZuckPay agora. Tente de novo em instantes.",
          choices,
        );
        return;
      }
      if (created === "unsupported" && permissions.maxDailyBrl !== undefined) {
        // Sem credencial própria não há quem some o dia: melhor recusar que fingir.
        showForm(res, v, csrf, "O limite por dia não está disponível agora.", choices);
        return;
      }
      if (created !== "unsupported") {
        if ("error" in created) {
          showForm(res, v, csrf, created.error, choices);
          return;
        }
        granted = created;
      }
    }

    const code = sealer.seal(
      "code",
      {
        cid: clientToken,
        ru: redirectUri,
        cc: challenge,
        id: granted.clientId,
        sc: granted.clientSecret,
        pm: permissionsToToken(permissions),
        jti: randomBytes(16).toString("base64url"),
      },
      CODE_TTL_S,
    );
    redirectTo(res, redirectUri, { code, state });
  }

  function issueTokens(
    res: ServerResponse,
    clientToken: string,
    clientId: string,
    clientSecret: string,
    permissions: Permissions,
  ): void {
    const base = {
      cid: clientToken,
      id: clientId,
      sc: clientSecret,
      pm: permissionsToToken(permissions),
    };
    sendJson(res, 200, {
      access_token: sealer.seal("access", base, ACCESS_TTL_S),
      token_type: "Bearer",
      expires_in: ACCESS_TTL_S,
      refresh_token: sealer.seal("refresh", base, REFRESH_TTL_S),
      scope: "mcp",
    });
  }

  async function handleToken(req: IncomingMessage, res: ServerResponse, ip: string): Promise<void> {
    const verdict = tokenLimiter.check(ip);
    if (!verdict.ok) {
      oauthError(res, 429, "temporarily_unavailable", "Muitas tentativas.", {
        "Retry-After": String(verdict.retryAfterSec),
      });
      return;
    }
    const raw = await readLimited(req, MAX_FORM_BYTES);
    if (raw === undefined) {
      oauthError(res, 413, "invalid_request", "Corpo grande demais.");
      return;
    }
    const form = new URLSearchParams(raw);
    const grant = form.get("grant_type") ?? "";
    const clientToken = form.get("client_id") ?? "";

    if (grant === "authorization_code") {
      const payload = sealer.open("code", form.get("code") ?? "");
      if (payload === undefined) {
        oauthError(res, 400, "invalid_grant", "Código inválido ou expirado.");
        return;
      }
      const verifier = form.get("code_verifier") ?? "";
      if (
        typeof payload.cid !== "string" ||
        !safeEqual(payload.cid, clientToken) ||
        payload.ru !== form.get("redirect_uri") ||
        typeof payload.cc !== "string" ||
        !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
        !safeEqual(payload.cc, pkceChallenge(verifier))
      ) {
        oauthError(res, 400, "invalid_grant", "Código não confere com este pedido.");
        return;
      }
      const jti = typeof payload.jti === "string" ? payload.jti : "";
      const exp = typeof payload.exp === "number" ? payload.exp : 0;
      if (jti === "" || !markCodeUsed(jti, exp)) {
        oauthError(res, 400, "invalid_grant", "Código já utilizado.");
        return;
      }
      if (typeof payload.id !== "string" || typeof payload.sc !== "string") {
        oauthError(res, 400, "invalid_grant", "Código inválido.");
        return;
      }
      issueTokens(res, clientToken, payload.id, payload.sc, permissionsFromToken(payload.pm));
      return;
    }

    if (grant === "refresh_token") {
      const payload = sealer.open("refresh", form.get("refresh_token") ?? "");
      if (
        payload === undefined ||
        typeof payload.cid !== "string" ||
        !safeEqual(payload.cid, clientToken) ||
        typeof payload.id !== "string" ||
        typeof payload.sc !== "string"
      ) {
        oauthError(res, 400, "invalid_grant", "Refresh token inválido ou expirado.");
        return;
      }
      // Conexão cancelada no painel: o aplicativo precisa saber que é para conectar
      // de novo. Se a API não responder, renova: quem barra a chamada é a própria API.
      if (
        CONNECTION_ID.test(payload.id) &&
        (await deps.verifyCredentials(payload.id, payload.sc)) === "invalid"
      ) {
        oauthError(res, 400, "invalid_grant", "Esta conexão foi cancelada. Conecte de novo.");
        return;
      }
      issueTokens(res, clientToken, payload.id, payload.sc, permissionsFromToken(payload.pm));
      return;
    }

    oauthError(res, 400, "unsupported_grant_type", "grant_type não suportado.");
  }

  return {
    resourceMetadataUrl: `${issuer}/.well-known/oauth-protected-resource`,

    resolveBearer(header) {
      if (header === undefined || !/^Bearer /i.test(header)) {
        return undefined;
      }
      const payload = sealer.open("access", header.slice(7).trim());
      if (
        payload === undefined ||
        typeof payload.id !== "string" ||
        typeof payload.sc !== "string"
      ) {
        return "invalid";
      }
      // O nome já está no client_id selado dentro do token: funciona também com
      // tokens emitidos antes desta versão, sem pedir nova conexão.
      const app = typeof payload.cid === "string" ? sealer.open("client", payload.cid) : undefined;
      return {
        clientId: payload.id,
        clientSecret: payload.sc,
        permissions: permissionsFromToken(payload.pm),
        ...(typeof app?.nm === "string" ? { appName: app.nm } : {}),
      };
    },

    async handle(req, res, path, ip) {
      const method = req.method ?? "GET";
      if (
        method === "GET" &&
        (path === "/.well-known/oauth-protected-resource" ||
          path === "/.well-known/oauth-protected-resource/mcp")
      ) {
        sendJson(res, 200, metadataResource(), { "Cache-Control": "public, max-age=300" });
        return true;
      }
      if (method === "GET" && path === "/.well-known/oauth-authorization-server") {
        sendJson(res, 200, metadataServer(), { "Cache-Control": "public, max-age=300" });
        return true;
      }
      if (path === "/register") {
        if (method !== "POST") {
          oauthError(res, 405, "invalid_request", "Use POST.", { Allow: "POST" });
        } else {
          await handleRegister(req, res, ip);
        }
        return true;
      }
      if (path === "/authorize") {
        if (method === "GET") {
          handleAuthorizeGet(req, res, ip);
        } else if (method === "POST") {
          await handleAuthorizePost(req, res, ip);
        } else {
          oauthError(res, 405, "invalid_request", "Use GET ou POST.", { Allow: "GET, POST" });
        }
        return true;
      }
      if (path === "/token") {
        if (method !== "POST") {
          oauthError(res, 405, "invalid_request", "Use POST.", { Allow: "POST" });
        } else {
          await handleToken(req, res, ip);
        }
        return true;
      }
      return false;
    },
  };
}
