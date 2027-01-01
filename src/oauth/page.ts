/**
 * HTML da tela de autorização. Tudo que vem de fora (nome do cliente, host)
 * passa por escapeHtml: o nome do app é texto escolhido por quem registrou o
 * cliente, ou seja, não confiável.
 *
 * Sem JavaScript e sem recurso externo (a CSP é `default-src 'none'`): o visual
 * é CSS e SVG embutidos, então nada aqui depende de CDN nem executa script.
 */

import { ZUCK_LOGO_DATA_URI } from "./zuck-logo.js";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface PermissionChoices {
  readonly readOnly: boolean;
  readonly maxCharge: string;
  readonly maxDaily: string;
  readonly allowSharing: boolean;
}

export interface AuthorizePageInput {
  readonly choices?: PermissionChoices;
  readonly appName: string;
  readonly redirectHost: string;
  readonly formToken: string;
  readonly error?: string;
}

const CREDENTIALS_URL = "https://www.zuckpay.com.br/conta/keys";

const STYLE = `
*{box-sizing:border-box}
html{color-scheme:dark}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;
font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#f3f3f7;background:#08080c;position:relative;overflow-x:hidden}
.bg{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden}
.bg i{position:absolute;border-radius:50%;filter:blur(90px);opacity:.55;animation:float 14s ease-in-out infinite}
.bg i:nth-child(1){width:460px;height:460px;left:-120px;top:-120px;background:#e11d2e}
.bg i:nth-child(2){width:420px;height:420px;right:-100px;bottom:-140px;background:#d97757;animation-delay:-5s}
.bg i:nth-child(3){width:300px;height:300px;left:55%;top:20%;background:#5b21b6;opacity:.3;animation-delay:-9s}
@keyframes float{0%,100%{transform:translate(0,0) scale(1)}50%{transform:translate(40px,30px) scale(1.12)}}
.card{position:relative;z-index:1;width:100%;max-width:460px;padding:30px 28px 26px;border-radius:22px;
background:linear-gradient(180deg,rgba(28,28,38,.92),rgba(18,18,26,.94));border:1px solid rgba(255,255,255,.09);
box-shadow:0 30px 80px -20px rgba(0,0,0,.7),0 0 0 1px rgba(255,255,255,.02) inset;animation:rise .6s cubic-bezier(.2,.8,.2,1) both}
@keyframes rise{from{opacity:0;transform:translateY(18px) scale(.985)}to{opacity:1;transform:none}}
.link{display:flex;align-items:center;justify-content:center;gap:0;margin:2px 0 22px}
.logo{width:68px;height:68px;border-radius:19px;display:grid;place-items:center;flex:0 0 auto;
box-shadow:0 14px 30px -10px rgba(0,0,0,.8),0 0 0 1px rgba(255,255,255,.1) inset}
.logo svg{width:40px;height:40px}
.logo img{width:44px;height:44px;display:block;object-fit:contain;filter:drop-shadow(0 4px 10px rgba(225,29,46,.45))}
.logo--zuck{background:linear-gradient(145deg,#2a1014,#12080a)}
.logo--app{background:linear-gradient(145deg,#2b1d17,#150f0c);animation:pulse 3.2s ease-in-out infinite}
@keyframes pulse{0%,100%{box-shadow:0 14px 30px -10px rgba(0,0,0,.8),0 0 0 1px rgba(255,255,255,.1) inset,0 0 0 0 rgba(217,119,87,.0)}
50%{box-shadow:0 14px 30px -10px rgba(0,0,0,.8),0 0 0 1px rgba(255,255,255,.1) inset,0 0 28px 4px rgba(217,119,87,.28)}}
.wire{position:relative;width:92px;height:2px;margin:0 6px;background:linear-gradient(90deg,rgba(225,29,46,.0),rgba(255,255,255,.22),rgba(217,119,87,.0));border-radius:2px;overflow:hidden}
.wire::after{content:"";position:absolute;top:-1px;left:-30%;width:34%;height:4px;border-radius:4px;
background:linear-gradient(90deg,transparent,#fff,transparent);animation:flow 1.8s linear infinite}
@keyframes flow{to{left:110%}}
.eyebrow{margin:0;text-align:center;font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#ff7480}
h1{margin:6px 0 8px;text-align:center;font-size:23px;line-height:1.25;font-weight:750;letter-spacing:-.01em}
.sub{margin:0 auto;max-width:340px;text-align:center;font-size:14px;line-height:1.6;color:#aeb0c0}
.sub b{color:#fff;font-weight:650}
.perm{margin:20px 0 4px;padding:14px 16px;border-radius:14px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.07)}
.perm h2{margin:0 0 10px;font-size:11.5px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#8e90a3}
.perm ul{margin:0;padding:0;list-style:none;display:grid;gap:8px}
.perm li{display:flex;gap:10px;align-items:flex-start;font-size:13.5px;line-height:1.45;color:#dcdde8}
.perm li svg{flex:0 0 auto;width:18px;height:18px;margin-top:1px}
.perm li.no{color:#9ea0b3}
.err{margin:16px 0 0;padding:11px 13px;border-radius:12px;background:rgba(225,29,46,.12);border:1px solid rgba(225,29,46,.45);
color:#ffc2c8;font-size:13.5px;line-height:1.5;animation:shake .4s}
@keyframes shake{20%,60%{transform:translateX(-5px)}40%,80%{transform:translateX(5px)}}
label{display:block;margin:16px 0 7px;font-size:13px;font-weight:650;color:#d9dae6}
.field{position:relative}
.field svg{position:absolute;left:13px;top:50%;width:18px;height:18px;margin-top:-9px;color:#7b7d92;pointer-events:none}
input{width:100%;height:48px;border-radius:12px;border:1px solid #33344a;background:#0d0d14;color:#fff;padding:0 14px 0 42px;font-size:14.5px;
transition:border-color .15s,box-shadow .15s}
input::placeholder{color:#5d5f73}
input:hover{border-color:#464862}
input:focus{outline:none;border-color:#e11d2e;box-shadow:0 0 0 4px rgba(225,29,46,.18)}
button{position:relative;width:100%;height:50px;margin-top:22px;border:0;border-radius:13px;color:#fff;font-size:15px;font-weight:700;cursor:pointer;
background:linear-gradient(135deg,#f0283a,#c8101f);box-shadow:0 12px 28px -10px rgba(225,29,46,.75);transition:transform .15s,box-shadow .15s,filter .15s}
button:hover{transform:translateY(-1px);filter:brightness(1.06);box-shadow:0 16px 32px -10px rgba(225,29,46,.85)}
button:active{transform:none}
button:focus-visible{outline:3px solid rgba(255,255,255,.5);outline-offset:2px}
.opt{display:flex;gap:10px;align-items:flex-start;margin:12px 0 0;font-size:13.5px;line-height:1.45;font-weight:500;color:#dcdde8;cursor:pointer}
.opt input{flex:0 0 auto;width:18px;height:18px;margin:1px 0 0;padding:0;accent-color:#e11d2e}
.opt small,.hint{display:block;font-size:12px;line-height:1.5;color:#8e90a3}
.hint{margin:6px 0 0}
.plain{padding-left:14px}
.help{margin:14px 0 0;text-align:center;font-size:12.5px;line-height:1.6;color:#8e90a3}
.help a{color:#ff8a94;text-decoration:none;font-weight:600}
.help a:hover{text-decoration:underline}
.safe{display:flex;align-items:center;justify-content:center;gap:7px;margin:16px 0 0;padding-top:16px;border-top:1px solid rgba(255,255,255,.07);
font-size:12px;color:#7d7f93}
.safe svg{width:14px;height:14px;color:#4ade80}
.ret{margin:12px 0 0;text-align:center;font-size:11.5px;color:#6c6e82;word-break:break-all}
.simple{text-align:center}
@media (max-width:420px){.card{padding:24px 18px 22px}.wire{width:56px}.logo{width:60px;height:60px}h1{font-size:21px}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;

/** Marca da ZuckPay: o logo oficial (Z vermelho), embutido. */
const ZUCK_MARK = `<img src="${ZUCK_LOGO_DATA_URI}" alt="" width="44" height="44">`;

/** Faísca do Claude (desenho próprio, no estilo da marca). */
const CLAUDE_MARK = `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><g stroke="#d97757" stroke-width="4" stroke-linecap="round"><path d="M24 5v12"/><path d="M24 31v12"/><path d="M5 24h12"/><path d="M31 24h12"/><path d="M10.6 10.6l8.5 8.5"/><path d="M28.9 28.9l8.5 8.5"/><path d="M10.6 37.4l8.5-8.5"/><path d="M28.9 19.1l8.5-8.5"/></g><circle cx="24" cy="24" r="3.2" fill="#d97757"/></svg>`;

/** Ícone genérico de "aplicativo conectado", para clientes que não são o Claude. */
const APP_MARK = `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><rect x="9" y="9" width="30" height="30" rx="8" stroke="#9aa0ff" stroke-width="3.5"/><path d="M18 24h12M24 18v12" stroke="#9aa0ff" stroke-width="3.5" stroke-linecap="round"/></svg>`;

const ICON_OK = `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="rgba(74,222,128,.14)"/><path d="M6 10.4l2.8 2.8L14.2 7.4" stroke="#4ade80" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_NO = `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="rgba(255,255,255,.06)"/><path d="M7 7l6 6M13 7l-6 6" stroke="#8e90a3" stroke-width="2" stroke-linecap="round"/></svg>`;
const ICON_USER = `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="7" r="3.2" stroke="currentColor" stroke-width="1.6"/><path d="M3.8 16.4c.9-3 3.2-4.4 6.2-4.4s5.3 1.4 6.2 4.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
const ICON_KEY = `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="6.5" cy="12.5" r="3.2" stroke="currentColor" stroke-width="1.6"/><path d="M8.8 10.2L16 3m-2.6 2.6l2 2M11.6 7.4l1.6 1.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_LOCK = `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="4" y="9" width="12" height="8" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M7 9V6.5a3 3 0 016 0V9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;

function isClaude(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h === "claude.ai" || h === "claude.com" || h.endsWith(".claude.ai") || h.endsWith(".claude.com")
  );
}

const HEAD = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="theme-color" content="#08080c">`;

export function renderAuthorizePage(input: AuthorizePageInput): string {
  const claude = isClaude(input.redirectHost);
  const who = claude ? "o Claude" : escapeHtml(input.appName);
  const appMark = claude ? CLAUDE_MARK : APP_MARK;
  const choices = input.choices ?? {
    readOnly: false,
    maxCharge: "",
    maxDaily: "",
    allowSharing: false,
  };
  const error =
    input.error === undefined
      ? ""
      : `<div class="err" role="alert">${escapeHtml(input.error)}</div>`;
  return `${HEAD}<title>Conectar à ZuckPay</title><style>${STYLE}</style></head>
<body><div class="bg" aria-hidden="true"><i></i><i></i><i></i></div>
<main class="card">
<div class="link" aria-hidden="true"><div class="logo logo--zuck">${ZUCK_MARK}</div><div class="wire"></div><div class="logo logo--app">${appMark}</div></div>
<p class="eyebrow">Autorizar acesso</p>
<h1>Conectar à sua conta ZuckPay</h1>
<p class="sub"><b>${claude ? "Claude" : escapeHtml(input.appName)}</b> quer usar a sua conta para ajudar você no dia a dia. Você continua no controle.</p>
<section class="perm" aria-label="Permissões">
<h2>O que ${who} poderá fazer</h2>
<ul>
<li>${ICON_OK}<span>Criar cobranças PIX, dentro dos limites que você escolher abaixo</span></li>
<li>${ICON_OK}<span>Ver vendas, saldo, produtos e assinaturas</span></li>
<li class="no">${ICON_NO}<span>Fazer saques ou mexer no seu dinheiro. Isso só pelo painel, com o seu PIN.</span></li>
</ul>
</section>
${error}
<form method="post" action="/authorize" autocomplete="off">
<input type="hidden" name="form" value="${escapeHtml(input.formToken)}">
<label for="cid">Client ID</label>
<div class="field">${ICON_USER}<input id="cid" name="client_id" required maxlength="256" autocomplete="off" spellcheck="false" placeholder="Cole o seu Client ID"></div>
<label for="sec">Client Secret</label>
<div class="field">${ICON_KEY}<input id="sec" name="client_secret" type="password" required maxlength="256" autocomplete="off" spellcheck="false" placeholder="Cole o seu Client Secret"></div>
<section class="perm" aria-label="Limites">
<h2>Seus limites</h2>
<label class="opt"><input type="checkbox" name="read_only" value="true"${choices.readOnly ? " checked" : ""}><span>Só consultar<small>Não cria nenhuma cobrança.</small></span></label>
<label class="opt"><input type="checkbox" name="allow_splits" value="true"${choices.allowSharing ? " checked" : ""}><span>Permitir dividir a venda com outras contas<small>Também libera avisar outro endereço quando o pagamento cair. Deixe desmarcado se não usa.</small></span></label>
<label for="max">Valor máximo por cobrança, em reais</label>
<input class="plain" id="max" name="max_charge" inputmode="decimal" maxlength="12" autocomplete="off" placeholder="Ex.: 500,00" value="${escapeHtml(choices.maxCharge)}">
<label for="day">Valor máximo por dia, em reais</label>
<input class="plain" id="day" name="max_daily" inputmode="decimal" maxlength="12" autocomplete="off" placeholder="Ex.: 2000,00" value="${escapeHtml(choices.maxDaily)}">
<p class="hint">Em branco, não há máximo.</p>
</section>
<button type="submit">Autorizar acesso</button>
</form>
<p class="help">Não tem as chaves? Gere em <a href="${CREDENTIALS_URL}" target="_blank" rel="noopener noreferrer">Desenvolvedores &rsaquo; Credenciais API</a>. Para tirar o acesso, cancele a conexão em ZuckPay MCP, no painel.</p>
<p class="safe">${ICON_LOCK}<span>Conexão segura. O Client Secret não fica salvo em texto.</span></p>
<p class="ret">Depois de autorizar, você volta para ${escapeHtml(input.redirectHost)}</p>
</main></body></html>`;
}

export function renderErrorPage(message: string): string {
  return `${HEAD}<title>ZuckPay</title><style>${STYLE}</style></head>
<body><div class="bg" aria-hidden="true"><i></i><i></i><i></i></div>
<main class="card simple">
<div class="link" aria-hidden="true"><div class="logo logo--zuck">${ZUCK_MARK}</div></div>
<h1>Não foi possível continuar</h1>
<p class="sub">${escapeHtml(message)}</p>
<p class="help">Volte ao aplicativo e tente conectar de novo.</p>
</main></body></html>`;
}
