#!/usr/bin/env node
// Deixa a produção limpa para testes com pessoas de verdade:
//   - apaga empresas de teste automático (slug "teste-*") e tudo delas;
//   - na empresa demo, apaga o movimento (fila, pedidos, vendas, avaliações, caixa,
//     vales, holerites, metas, bônus, eventos de câmera). Mantém a configuração,
//     serviços, produtos e câmeras;
//   - apaga contas de teste: SÓ quem tem vínculo apenas com empresas "teste-*" ou com a demo,
//     menos os celulares da lista MANTER. Conta ligada a um lava rápido real NUNCA é apagada.
//     Contas sem nenhum vínculo só saem com --incluir-sem-vinculo.
// O histórico de auditoria é imutável por regra do sistema e não é apagado.
//
// Travas (revisão 12/2026, depois do backup de 03/11 ter encolhido):
//   - MANTER é obrigatório (não existe lista padrão);
//   - com --executar, um backup é gerado ANTES e o tamanho é conferido. Sem backup, nada é apagado.
//
//   PB_URL=... PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... MANTER=11900000001,11900000002 \
//     node scripts/limpar-producao.mjs                       (só mostra)
//   ... node scripts/limpar-producao.mjs --executar          (gera backup e apaga)

const PB = (process.env.PB_URL || "http://127.0.0.1:8090").replace(/\/$/, "");
const { PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD } = process.env;
const EXECUTAR = process.argv.includes("--executar");
const SEM_VINCULO = process.argv.includes("--incluir-sem-vinculo");
const MANTER = String(process.env.MANTER || "")
  .split(",")
  .map((c) => c.replace(/\D/g, ""))
  .filter(Boolean);
if (!MANTER.length) {
  console.error("Defina MANTER com os celulares que NÃO podem ser apagados (separados por vírgula).");
  console.error("Ex.: MANTER=11900000001,11900000002,11900000003,11900000004,11900000005");
  process.exit(2);
}
if (!PB_ADMIN_EMAIL || !PB_ADMIN_PASSWORD) {
  console.error("Defina PB_ADMIN_EMAIL e PB_ADMIN_PASSWORD.");
  process.exit(2);
}
const q = encodeURIComponent;

async function api(method, path, token, body) {
  for (let t = 0; ; t++) {
    const res = await fetch(PB + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 && t < 30) {
      await new Promise((r) => setTimeout(r, 4000));
      continue;
    }
    const txt = await res.text();
    if (!res.ok && res.status !== 404) throw new Error(`${method} ${path}: ${res.status} ${txt}`);
    return txt ? JSON.parse(txt) : null;
  }
}
async function todos(col, filtro, token) {
  const out = [];
  for (let p = 1; ; p++) {
    const r = await api("GET", `/api/collections/${col}/records?perPage=500&page=${p}${filtro ? "&filter=" + q(filtro) : ""}`, token);
    out.push(...r.items);
    if (p >= r.totalPages) return out;
  }
}
async function apagar(col, lista, token, rotulo) {
  console.log(`${EXECUTAR ? "Apagando" : "Apagaria"} ${lista.length} ${rotulo || col}`);
  if (!EXECUTAR) return;
  for (const r of lista) await api("DELETE", `/api/collections/${col}/records/${r.id}`, token);
}

const token = (await api("POST", "/api/collections/_superusers/auth-with-password", null, { identity: PB_ADMIN_EMAIL, password: PB_ADMIN_PASSWORD })).token;
console.log(`Servidor: ${PB}${EXECUTAR ? "" : "   (simulação: nada é apagado; use --executar)"}\n`);

// 0. Backup antes de apagar (só com --executar)
if (EXECUTAR) {
  const nome = `antes_limpeza_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.zip`;
  console.log(`Gerando backup ${nome}…`);
  await api("POST", "/api/backups", token, { name: nome });
  const lista = await api("GET", "/api/backups", token);
  const feito = lista.find((b) => b.key === nome);
  if (!feito || !(feito.size > 0)) {
    console.error("O backup não foi gerado. Nada foi apagado.");
    process.exit(1);
  }
  console.log(`Backup pronto: ${(feito.size / 1024 / 1024).toFixed(2)} MB. Fica no painel /_/ → Backups.\n`);
}

const empresas = await todos("empresas", "", token);
const descartavel = new Set(empresas.filter((e) => e.slug.startsWith("teste-") || e.slug === "demo").map((e) => e.id));
const reais = empresas.filter((e) => !descartavel.has(e.id)).map((e) => e.slug);
console.log(`Lava rápidos reais (contas ligadas a eles nunca são apagadas): ${reais.join(", ") || "nenhum"}\n`);

// 1. Contas que podem sair (calculado ANTES de apagar as empresas de teste)
const usuarios = await todos("usuarios", "", token);
const vinculos = await todos("vinculos", "", token);
const porUsuario = new Map();
for (const v of vinculos) {
  if (!porUsuario.has(v.usuario)) porUsuario.set(v.usuario, []);
  porUsuario.get(v.usuario).push(v.empresa);
}
const sair = [];
const protegidas = [];
for (const u of usuarios) {
  if (MANTER.includes(u.celular)) continue;
  const emps = porUsuario.get(u.id) || [];
  if (emps.length === 0 ? !SEM_VINCULO : emps.some((e) => !descartavel.has(e))) protegidas.push(u);
  else sair.push(u);
}
console.log(`Mantendo pela lista MANTER: ${usuarios.filter((u) => MANTER.includes(u.celular)).length} conta(s)`);
console.log(`Mantendo por estarem ligadas a lava rápido real (ou sem vínculo): ${protegidas.length} conta(s)`);

// 2. Empresas de teste automático
const testes = empresas.filter((e) => e.slug.startsWith("teste-"));
await apagar("empresas", testes, token, `empresas de teste (${testes.map((e) => e.slug).join(", ") || "nenhuma"})`);

// 3. Movimento da demo
const demo = empresas.find((e) => e.slug === "demo");
if (demo) {
  const e = `empresa = "${demo.id}"`;
  await apagar("vendas_itens", await todos("vendas_itens", e, token), token, "itens de venda da demo");
  await apagar("vendas", await todos("vendas", e, token), token, "vendas da demo");
  await apagar("avaliacoes", await todos("avaliacoes", e, token), token, "avaliações da demo");
  await apagar("itens_pedido", await todos("itens_pedido", e, token), token, "produtos reservados da demo");
  await apagar("fila_entradas", await todos("fila_entradas", e, token), token, "lavagens/entradas na fila da demo");
  for (const c of ["lancamentos_caixa", "vales", "holerites", "metas", "regras_bonus", "camera_eventos"]) {
    await apagar(c, await todos(c, e, token), token, `${c} da demo`);
  }
}

// 4. Contas de teste (o celular aparece só com os 4 últimos dígitos, LGPD)
await apagar("usuarios", sair, token, `contas de teste (${sair.map((u) => "…" + String(u.celular).slice(-4)).join(", ") || "nenhuma"})`);

console.log(EXECUTAR ? "\nPronto." : "\nSimulação concluída.");
