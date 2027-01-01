/**
 * Origem da chamada: qual assistente de IA está usando o MCP.
 *
 * Vai para a API em headers, nunca no body: um backend que ainda não os lê
 * simplesmente os ignora, e nenhum campo de cobrança muda.
 *
 * O nome é AUTODECLARADO pelo aplicativo. Serve para rastrear e dar suporte,
 * não como prova nem como regra de autorização.
 */

export type OriginChannel = "local" | "hosted";

export interface ClientOrigin {
  readonly channel: OriginChannel;
  readonly name?: string;
  readonly version?: string;
}

/** Lida a cada chamada: no stdio o nome só existe depois do `initialize`. */
export type OriginResolver = () => ClientOrigin;

/** Só ASCII seguro para header (sem CR/LF, sem acento), com teto de tamanho. */
export function cleanOriginValue(raw: unknown, max: number): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const cleaned = raw
    .slice(0, 512)
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 ._()/-]/g, "")
    .replace(/ {2,}/g, " ")
    .trim()
    .slice(0, max)
    .trim();
  return cleaned === "" ? undefined : cleaned;
}

/** "claude-code/2.1.0 (cli)" → nome e versão. Só o primeiro produto conta. */
export function originFromUserAgent(raw: string | undefined): { name?: string; version?: string } {
  const product = (raw ?? "").trim().split(" ")[0] ?? "";
  const slash = product.indexOf("/");
  const name = cleanOriginValue(slash > 0 ? product.slice(0, slash) : product, 60);
  const version = slash > 0 ? cleanOriginValue(product.slice(slash + 1), 20) : undefined;
  return {
    ...(name === undefined ? {} : { name }),
    ...(version === undefined ? {} : { version }),
  };
}

export function originHeaders(origin: ClientOrigin): Record<string, string> {
  const headers: Record<string, string> = {
    "X-ZuckPay-Source": "mcp",
    "X-ZuckPay-Channel": origin.channel,
  };
  const name = cleanOriginValue(origin.name, 60);
  const version = cleanOriginValue(origin.version, 20);
  if (name !== undefined) headers["X-ZuckPay-Agent"] = name;
  if (version !== undefined) headers["X-ZuckPay-Agent-Version"] = version;
  return headers;
}
