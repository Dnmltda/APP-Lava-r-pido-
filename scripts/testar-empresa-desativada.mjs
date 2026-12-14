#!/usr/bin/env node
// Teste do item 6 da revisão 12/2026: lava rápido desativado fica fechado para a equipe
// (e para o cliente) pela API, e reativar devolve tudo como estava.
//
//   PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node scripts/testar-empresa-desativada.mjs

const PB = process.env.PB_URL || "http://127.0.0.1:8090";
const { PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD } = process.env;
if (!PB_ADMIN_EMAIL || !PB_ADMIN_PASSWORD) {
  console.error("Defina PB_ADMIN_EMAIL e PB_ADMIN_PASSWORD.");
  process.exit(2);
}
let falhas = 0;
let total = 0;
function checar(d, ok, extra) {
  total++;
  if (ok) console.log("  ✔ " + d);
  else {
    falhas++;
    console.log("  ✘ " + d + (extra !== undefined ? "  → " + JSON.stringify(extra).slice(0, 300) : ""));
  }
}
async function api(method, path, token, body, tentativa = 0) {
  const res = await fetch(PB + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 429 && tentativa < 70) {
    await new Promise((r) => setTimeout(r, 5000));
    return api(method, path, token, body, tentativa + 1);
  }
  const texto = await res.text();
  let data = null;
  try {
    data = JSON.parse(texto);
  } catch {}
  return { status: res.status, data };
}
const ok = (r) => r.status >= 200 && r.status < 300;
const sufixo = Date.now().toString().slice(-7);

async function main() {
  const adm = await api("POST", "/api/collections/_superusers/auth-with-password", null, { identity: PB_ADMIN_EMAIL, password: PB_ADMIN_PASSWORD });
  if (adm.status !== 200) throw new Error("Login do admin falhou");
  const ADM = adm.data.token;
  const criar = async (col, body) => {
    const r = await api("POST", `/api/collections/${col}/records`, ADM, body);
    if (!ok(r)) throw new Error(`Falha ao criar ${col}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const E = await criar("empresas", { nome: "Lava Desativado", slug: `teste-desat-${sufixo}`, ativo: true, capacidade_simultanea: 2 });
  const usuarios = [];
  try {
    await criar("servicos", { empresa: E.id, nome: "Lavagem", preco: 40, duracao_media_min: 30, ativo: true });
    await criar("produtos", { empresa: E.id, nome: "Cera", preco: 30, estoque: 5, estoque_minimo: 1, comissao_tipo: "nenhuma", comissao_valor: 0, ativo: true });
    const pessoas = {};
    let n = 0;
    for (const papel of ["patrao", "gerente", "funcionario", "cliente"]) {
      const celular = `119${sufixo}${n++}`.slice(0, 11);
      const u = await criar("usuarios", { nome: "Pessoa " + papel, celular, password: "senha12345", passwordConfirm: "senha12345" });
      usuarios.push(u.id);
      await criar("vinculos", { usuario: u.id, empresa: E.id, papel, ativo: true });
      const l = await api("POST", "/api/collections/usuarios/auth-with-password", null, { identity: celular, password: "senha12345" });
      pessoas[papel] = l.data.token;
    }
    const conta = async (tk, col) => (await api("GET", `/api/collections/${col}/records?filter=${encodeURIComponent(`empresa="${E.id}"`)}`, tk)).data?.totalItems ?? -1;

    console.log("Lava rápido ativo");
    checar("funcionário vê os serviços", (await conta(pessoas.funcionario, "servicos")) === 1);
    checar("patrão vê os produtos", (await conta(pessoas.patrao, "produtos")) === 1);
    checar("patrão vê o painel do dia", ok(await api("GET", `/api/lr/painel/${E.id}`, pessoas.patrao)));

    await api("PATCH", `/api/collections/empresas/records/${E.id}`, ADM, { ativo: false });
    console.log("\nLava rápido desativado");
    for (const papel of ["patrao", "gerente", "funcionario", "cliente"]) {
      checar(`${papel}: não lê serviços nem produtos`, (await conta(pessoas[papel], "servicos")) === 0 && (await conta(pessoas[papel], "produtos")) === 0);
    }
    checar("equipe não lê os vínculos", (await conta(pessoas.gerente, "vinculos")) === 0);
    const novo = await api("POST", "/api/collections/servicos/records", pessoas.patrao, { empresa: E.id, nome: "Polimento", preco: 90, duracao_media_min: 60, ativo: true });
    checar("patrão não cria serviço", !ok(novo), novo.status);
    const ed = await api("PATCH", `/api/collections/empresas/records/${E.id}`, pessoas.patrao, { nome: "Outro nome" });
    checar("patrão não muda as configurações", !ok(ed), ed.status);
    const at = await api("PATCH", `/api/collections/empresas/records/${E.id}`, pessoas.patrao, { ativo: true });
    checar("patrão não reativa sozinho", !ok(at) && (await api("GET", `/api/collections/empresas/records/${E.id}`, ADM)).data.ativo === false);
    checar("painel do dia (rota do servidor) fechado", !ok(await api("GET", `/api/lr/painel/${E.id}`, pessoas.patrao)));
    checar("fila pública não abre", !ok(await api("GET", `/api/lr/fila-publica/${E.slug}`, null)));

    await api("PATCH", `/api/collections/empresas/records/${E.id}`, ADM, { ativo: true });
    console.log("\nReativado");
    checar("tudo volta como estava (serviços, produtos, painel)", (await conta(pessoas.funcionario, "servicos")) === 1 && (await conta(pessoas.patrao, "produtos")) === 1 && ok(await api("GET", `/api/lr/painel/${E.id}`, pessoas.patrao)));
  } finally {
    for (const u of usuarios) await api("DELETE", `/api/collections/usuarios/records/${u}`, ADM);
    await api("DELETE", `/api/collections/empresas/records/${E.id}`, ADM);
  }
}

main()
  .then(() => {
    console.log(`\n${total - falhas}/${total} verificações passaram.`);
    process.exit(falhas ? 1 : 0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
