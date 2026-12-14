#!/usr/bin/env node
// Teste: travas do limpar-producao.mjs (revisão 12/2026). Só roda contra servidor LOCAL.
//   - sem MANTER, o script recusa;
//   - com --executar, gera backup antes;
//   - conta ligada a lava rápido real nunca é apagada (nem se também for cliente da demo);
//   - conta só da demo ou de teste-* é apagada; MANTER protege.
//
//   PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node scripts/testar-limpeza.mjs

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PB = process.env.PB_URL || "http://127.0.0.1:8090";
const { PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD } = process.env;
if (!PB_ADMIN_EMAIL || !PB_ADMIN_PASSWORD) {
  console.error("Defina PB_ADMIN_EMAIL e PB_ADMIN_PASSWORD.");
  process.exit(2);
}
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(PB)) {
  console.error("Este teste apaga dados: só roda contra servidor local.");
  process.exit(2);
}
let falhas = 0;
let total = 0;
function checar(descricao, ok, extra) {
  total++;
  if (ok) console.log("  ✔ " + descricao);
  else {
    falhas++;
    console.log("  ✘ " + descricao + (extra !== undefined ? "  → " + JSON.stringify(extra).slice(0, 400) : ""));
  }
}
async function api(method, path, token, body) {
  const res = await fetch(PB + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await res.text();
  return { status: res.status, data: txt ? JSON.parse(txt) : null };
}
const token = (await api("POST", "/api/collections/_superusers/auth-with-password", null, { identity: PB_ADMIN_EMAIL, password: PB_ADMIN_PASSWORD })).data.token;
const s = String(Date.now()).slice(-6);
const SENHA = "Teste-limpeza-2026";
const criados = { empresas: [], usuarios: [] };

async function empresa(slug) {
  const r = await api("POST", "/api/collections/empresas/records", token, { nome: "Teste " + slug, slug, ativo: true });
  if (r.status !== 200) throw new Error("empresa: " + JSON.stringify(r.data));
  criados.empresas.push(r.data.id);
  return r.data.id;
}
async function conta(celular, empresas) {
  const r = await api("POST", "/api/collections/usuarios/records", token, { nome: "Teste", celular, password: SENHA, passwordConfirm: SENHA });
  if (r.status !== 200) throw new Error("conta: " + JSON.stringify(r.data));
  criados.usuarios.push(r.data.id);
  for (const e of empresas) await api("POST", "/api/collections/vinculos/records", token, { usuario: r.data.id, empresa: e, papel: "cliente", ativo: true });
  return r.data.id;
}
const existe = async (col, id) => (await api("GET", `/api/collections/${col}/records/${id}`, token)).status === 200;
const script = fileURLToPath(new URL("./limpar-producao.mjs", import.meta.url));
const rodar = (args, env) =>
  spawnSync(process.execPath, [script, ...args], { env: { ...process.env, PB_URL: PB, ...env }, encoding: "utf8" });

// A demo pode já existir no servidor local: usa a que houver.
let demo = (await api("GET", `/api/collections/empresas/records?filter=${encodeURIComponent('slug = "demo"')}`, token)).data.items[0]?.id;
const demoCriada = !demo;
if (!demo) demo = await empresa("demo");
const real = await empresa("lava-real-" + s);
const teste = await empresa("teste-limpeza-" + s);

const cel = (n) => "118" + s + n;
const uReal = await conta(cel(1), [real]);
const uRealEDemo = await conta(cel(2), [real, demo]);
const uDemo = await conta(cel(3), [demo]);
const uTeste = await conta(cel(4), [teste]);
const uManter = await conta(cel(5), [demo]);
const uSemVinculo = await conta(cel(6), []);

try {
  console.log("Sem lista MANTER:");
  const r0 = rodar([], { MANTER: "" });
  checar("o script recusa e não faz nada", r0.status === 2 && /MANTER/.test(r0.stderr), r0.stderr);

  console.log("Simulação (sem --executar):");
  const r1 = rodar([], { MANTER: cel(5) });
  checar("simulação termina sem erro", r1.status === 0, r1.stderr);
  checar("simulação não apaga nada", (await existe("usuarios", uDemo)) && (await existe("empresas", teste)));
  checar("simulação não mostra o celular inteiro", !r1.stdout.includes(cel(3)), r1.stdout);

  const backupsAntes = (await api("GET", "/api/backups", token)).data.map((b) => b.key);
  console.log("Executando de verdade:");
  const r2 = rodar(["--executar"], { MANTER: cel(5) });
  checar("execução termina sem erro", r2.status === 0, r2.stderr || r2.stdout);
  const backupsDepois = (await api("GET", "/api/backups", token)).data;
  const novo = backupsDepois.find((b) => b.key.startsWith("antes_limpeza_") && !backupsAntes.includes(b.key));
  checar("gerou backup antes de apagar, com tamanho", !!novo && novo.size > 0, backupsDepois.map((b) => b.key));
  checar("conta do lava rápido real ficou", await existe("usuarios", uReal));
  checar("conta do lava rápido real que também é cliente da demo ficou", await existe("usuarios", uRealEDemo));
  checar("conta só da demo saiu", !(await existe("usuarios", uDemo)));
  checar("conta só de empresa teste-* saiu", !(await existe("usuarios", uTeste)));
  checar("conta da lista MANTER ficou", await existe("usuarios", uManter));
  checar("conta sem vínculo ficou (sem --incluir-sem-vinculo)", await existe("usuarios", uSemVinculo));
  checar("empresa teste-* saiu", !(await existe("empresas", teste)));
  checar("lava rápido real ficou", await existe("empresas", real));
  if (novo) await api("DELETE", "/api/backups/" + novo.key, token);
} finally {
  console.log("Limpando dados de teste…");
  for (const id of criados.usuarios) await api("DELETE", "/api/collections/usuarios/records/" + id, token);
  for (const id of criados.empresas) if (id !== demo || demoCriada) await api("DELETE", "/api/collections/empresas/records/" + id, token);
}
console.log(`\n${total - falhas}/${total} verificações passaram.`);
process.exit(falhas ? 1 : 0);
