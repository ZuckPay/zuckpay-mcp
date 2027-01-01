/**
 * Registro de ações: uma linha JSON em stderr por tool chamada.
 *
 * Guarda QUEM (hash da credencial, assistente, IP), O QUÊ (tool), QUANDO e o
 * RESULTADO (ok, ID da transação). Nunca guarda argumentos, dados do comprador,
 * credencial, token nem conversa: isto é por allowlist, campo a campo.
 *
 * O destino é o log do serviço, que expira e pode ser apagado por quem o
 * administra. Não substitui um registro imutável no banco da API.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { cleanOriginValue, type ClientOrigin } from "./utils/origin.js";
import type { Permissions } from "./permissions.js";

export interface AuditContext {
  readonly credential: string;
  readonly ip: string;
  readonly origin: ClientOrigin;
  readonly write?: (line: string) => void;
}

function transactionIdOf(result: unknown): string | undefined {
  const data = (result as { structuredContent?: Record<string, unknown> } | undefined)
    ?.structuredContent;
  const id = data?.transactionId;
  return (typeof id === "string" || typeof id === "number") && /^[\w.:-]{1,100}$/.test(String(id))
    ? String(id)
    : undefined;
}

type RegisterTool = McpServer["registerTool"];
type AnyHandler = (...args: unknown[]) => unknown;

/**
 * Fachada do McpServer usada no registro das tools: esconde as que criam algo
 * em conexão somente leitura e, com `audit`, registra cada chamada.
 */
export function guardServer(
  server: McpServer,
  permissions: Permissions,
  audit?: AuditContext,
): McpServer {
  const registerTool = ((name: string, config: never, handler: AnyHandler) => {
    const readOnlyTool =
      (config as { annotations?: { readOnlyHint?: boolean } }).annotations?.readOnlyHint === true;
    if (permissions.readOnly && !readOnlyTool) {
      return undefined;
    }
    const wrapped: AnyHandler =
      audit === undefined
        ? handler
        : async (...args) => {
            const started = Date.now();
            let result: unknown;
            try {
              result = await handler(...args);
              return result;
            } finally {
              const failed =
                result === undefined || (result as { isError?: boolean }).isError === true;
              const write = audit.write ?? ((line: string) => console.error(line));
              write(
                JSON.stringify({
                  event: "mcp_tool",
                  at: new Date(started).toISOString(),
                  tool: name,
                  writes: !readOnlyTool,
                  ok: !failed,
                  ms: Date.now() - started,
                  credential: audit.credential,
                  channel: audit.origin.channel,
                  agent: cleanOriginValue(audit.origin.name, 60),
                  ip: audit.ip,
                  transactionId: transactionIdOf(result),
                }),
              );
            }
          };
    return (server.registerTool as unknown as AnyHandler).call(server, name, config, wrapped);
  }) as unknown as RegisterTool;
  return Object.create(server, { registerTool: { value: registerTool } }) as McpServer;
}
