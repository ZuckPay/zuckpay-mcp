/**
 * Permissões da conexão: o que ESTE assistente pode fazer na conta.
 *
 * Quem define é o dono da conta, fora da conversa: variável de ambiente (local),
 * tela de autorização (OAuth) ou header da configuração (Basic). O modelo não
 * tem como mudar. A checagem final fica no client HTTP, por onde todo POST passa,
 * e não na descrição da tool, que um texto malicioso pode convencer a ignorar.
 *
 * É uma trava do MCP, não da conta: quem tem a credencial da API ainda pode
 * chamar a API direto. Por isso, no OAuth, cada conexão recebe uma credencial
 * própria e a API confere os mesmos limites.
 */

export interface Permissions {
  /** Só consultas: nenhuma tool que cria algo é oferecida. */
  readonly readOnly: boolean;
  /** Valor máximo por cobrança, em reais. undefined = sem teto. */
  readonly maxChargeBrl?: number;
  /** Soma máxima em 24 horas, em reais. Só a API consegue conferir (OAuth). */
  readonly maxDailyBrl?: number;
  /** Dividir a venda com outras contas e avisar outro endereço (splits, urlnoty). */
  readonly allowSharing: boolean;
}

export const DEFAULT_PERMISSIONS: Permissions = Object.freeze({
  readOnly: false,
  allowSharing: false,
});

/** Configuração inválida: nunca vira "sem limite" em silêncio. */
export class PermissionConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermissionConfigError";
  }
}

export class PermissionDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermissionDeniedError";
  }
}

export interface RawPermissions {
  readonly readOnly?: string | undefined;
  readonly maxCharge?: string | undefined;
  readonly maxDaily?: string | undefined;
  readonly allowSharing?: string | undefined;
}

function parseFlag(name: string, raw: string | undefined): boolean {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "" || value === "false") return false;
  if (value === "true") return true;
  throw new PermissionConfigError(`${name} inválido: use true ou false.`);
}

/** Aceita "500", "500.00" e "500,00". Vazio = sem teto. */
function parseMax(raw: string | undefined): number | undefined {
  const value = (raw ?? "").trim();
  if (value === "") return undefined;
  const [reais = "", centavos = "0", ...resto] = value.split(/[.,]/);
  if (!/^\d{1,9}$/.test(reais) || !/^\d{1,2}$/.test(centavos) || resto.length > 0) {
    throw new PermissionConfigError("Valor máximo inválido: use reais, por exemplo 500 ou 500,00.");
  }
  const parsed = Number(value.replace(",", "."));
  if (parsed <= 0) {
    throw new PermissionConfigError("Valor máximo inválido: precisa ser maior que zero.");
  }
  return parsed;
}

export function parsePermissions(raw: RawPermissions): Permissions {
  const maxChargeBrl = parseMax(raw.maxCharge);
  const maxDailyBrl = parseMax(raw.maxDaily);
  return Object.freeze({
    readOnly: parseFlag("Somente leitura", raw.readOnly),
    allowSharing: parseFlag("Divisão de venda", raw.allowSharing),
    ...(maxChargeBrl === undefined ? {} : { maxChargeBrl }),
    ...(maxDailyBrl === undefined ? {} : { maxDailyBrl }),
  });
}

/** Permissões gravadas no token OAuth. Formato estranho cai no mais restrito. */
export function permissionsFromToken(raw: unknown): Permissions {
  if (raw === undefined) {
    return DEFAULT_PERMISSIONS; // token emitido antes de existirem permissões
  }
  const record = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const { ro, mx, sh } = record;
  const valid =
    typeof ro === "boolean" &&
    typeof sh === "boolean" &&
    (mx === undefined || (typeof mx === "number" && mx > 0));
  if (!valid) {
    return Object.freeze({ readOnly: true, allowSharing: false });
  }
  return Object.freeze({
    readOnly: ro,
    allowSharing: sh,
    ...(typeof mx === "number" ? { maxChargeBrl: mx } : {}),
  });
}

export function permissionsToToken(p: Permissions): Record<string, unknown> {
  return {
    ro: p.readOnly,
    sh: p.allowSharing,
    ...(p.maxChargeBrl === undefined ? {} : { mx: p.maxChargeBrl }),
  };
}

/** Lança PermissionDeniedError se este POST não é permitido. */
export function assertPostAllowed(
  permissions: Permissions,
  path: string,
  body: Readonly<Record<string, unknown>>,
): void {
  if (permissions.readOnly) {
    throw new PermissionDeniedError(
      "Esta conexão é somente leitura: não cria cobranças. Nada foi enviado à API. " +
        "Só o dono da conta muda isso, na configuração da conexão.",
    );
  }
  if (!permissions.allowSharing && (body.splits !== undefined || body.urlnoty !== undefined)) {
    throw new PermissionDeniedError(
      "Esta conexão não pode dividir a venda (splits) nem enviar aviso para outro endereço (urlnoty). " +
        "Nada foi enviado à API. Só o dono da conta libera isso, na configuração da conexão.",
    );
  }
  const max = permissions.maxChargeBrl;
  if (max === undefined || path === "/v3/paypal/capture") {
    return;
  }
  const inReais =
    path === "/v3/pix/qrcode" ||
    (path === "/v3/paypal/order" && (body.currency === undefined || body.currency === "BRL"));
  if (!inReais) {
    throw new PermissionDeniedError(
      "Esta conexão tem valor máximo em reais e só cria cobranças em reais. Nada foi enviado à API.",
    );
  }
  if (typeof body.valor !== "number" || body.valor > max) {
    throw new PermissionDeniedError(
      `Valor acima do máximo desta conexão (R$ ${max.toFixed(2).replace(".", ",")}). ` +
        "Nada foi enviado à API. Não divida em cobranças menores para contornar o limite.",
    );
  }
}
