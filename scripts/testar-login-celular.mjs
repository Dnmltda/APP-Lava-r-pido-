#!/usr/bin/env node
// Teste: limite de senhas erradas POR CELULAR (revisão 12/2026). Mesmo trocando de IP a cada tentativa,
// 10 senhas erradas bloqueiam aquele celular por 15 minutos. Outro celular não é afetado e acertar zera a conta.
//
//   PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node scripts/testar-login-celular.mjs

const PB = process.env.PB_URL || "http://127.0.0.1:8090";
const { PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD } = process.env;
if (!PB_ADMIN_EMAIL || !PB_ADMIN_PASSWORD) {
  console.error("Defina PB_ADMIN_EMAIL e PB_ADMIN_PASSWORD.");
  process.exit(2);
}
let falhas = 0;
let total = 0;
function checar(descricao, ok, extra) {
  total++;
  if (ok) console.log("  ✔ " + descricao);
  else {
    falhas++;
    console.log("  ✘ " + descricao + (extra !== undefined ? "  → " + JSON.stringify(extra).slice(0, 300) : ""));
  }
}
let ipSeq = Math.floor(Math.random() * 200);
// Cada tentativa sai com um "IP" diferente: é assim que alguém tentaria fugir do limite por IP.
async function login(celular, senha) {
  ipSeq++;
  const ip = `198.51.${Math.floor(ipSeq / 250) % 250}.${(ipSeq % 250) + 1}`;
  const res = await fetch(PB + "/api/collections/usuarios/auth-with-password", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Real-IP": ip, "X-Forwarded-For": ip },
    body: JSON.stringify({ identity: celular, password: senha }),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
}
async function admin(method, path, token, body) {
  const res = await fetch(PB + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await res.text();
  return { status: res.status, data: txt ? JSON.parse(txt) : null };
}

const token = (await admin("POST", "/api/collections/_superusers/auth-with-password", null, { identity: PB_ADMIN_EMAIL, password: PB_ADMIN_PASSWORD })).data.token;
const sufixo = String(Date.now()).slice(-7);
const SENHA = "Teste-login-2026";
const contas = [];
async function criarConta(celular) {
  const r = await admin("POST", "/api/collections/usuarios/records", token, { nome: "Teste Login", celular, password: SENHA, passwordConfirm: SENHA });
  if (r.status !== 200) throw new Error("não criou conta de teste: " + JSON.stringify(r.data));
  contas.push(r.data.id);
}
const alvo = "119" + sufixo + "1";
const outro = "119" + sufixo + "2";
const zera = "119" + sufixo + "3";

try {
  await criarConta(alvo);
  await criarConta(outro);
  await criarConta(zera);

  console.log("Senhas erradas no mesmo celular, cada uma de um IP diferente:");
  const status = [];
  for (let i = 0; i < 10; i++) status.push((await login(alvo, "errada-" + i)).status);
  checar("as 10 primeiras dão 'senha incorreta' (400)", status.every((s) => s === 400), status);
  const bloqueio = await login(alvo, "errada-11");
  checar("a 11ª é bloqueada (429), mesmo com IP novo", bloqueio.status === 429, bloqueio);
  checar("a mensagem do bloqueio é em português", /celular/i.test(bloqueio.data?.message || ""), bloqueio.data);
  const certa = await login(alvo, SENHA);
  checar("durante o bloqueio, nem a senha certa entra", certa.status === 429, certa.status);

  console.log("Outro celular:");
  const r2 = await login(outro, SENHA);
  checar("outro celular continua entrando normalmente", r2.status === 200, r2.status);

  console.log("Acertar a senha zera a conta:");
  for (let i = 0; i < 9; i++) await login(zera, "errada-" + i);
  checar("depois de 9 erros, a senha certa entra", (await login(zera, SENHA)).status === 200);
  const depois = [];
  for (let i = 0; i < 9; i++) depois.push((await login(zera, "errada-b" + i)).status);
  checar("depois de acertar, pode errar de novo sem bloqueio imediato", depois.every((s) => s === 400), depois);
} finally {
  console.log("Limpando dados de teste…");
  for (const id of contas) await admin("DELETE", "/api/collections/usuarios/records/" + id, token);
}
console.log(`\n${total - falhas}/${total} verificações passaram.`);
process.exit(falhas ? 1 : 0);
