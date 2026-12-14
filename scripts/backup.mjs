#!/usr/bin/env node
// Gera um backup completo no PocketBase (banco + arquivos) e baixa o .zip.
//   PB_URL=... PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node scripts/backup.mjs [pasta]
//
// Revisão 12/2026 (o backup de 03/11 encolheu de ~2,4 MB para ~250 KB):
//  - rodízio avô-pai-filho no servidor: 7 diários + 1 por semana (5) + 1 por mês (12) — ver rodizio-backup.mjs;
//  - trava de tamanho: se os DADOS (data.db dentro do zip) do backup novo tiverem menos da metade do maior
//    dos 7 anteriores, NADA é apagado
//    e o script termina com erro (código 3) para o workflow ficar vermelho. Para aceitar a queda de
//    propósito (ex.: limpeza combinada com o Diego), rode com PERMITIR_ENCOLHER=1;
//  - resumo com o tamanho e a quantidade de registros de cada coleção (também no resumo do GitHub).
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { checarTamanho, dataDoNome, escolherManter, tamanhoDosDados } from "./rodizio-backup.mjs";

const PB = (process.env.PB_URL || "").replace(/\/$/, "");
const { PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD, GITHUB_STEP_SUMMARY } = process.env;
const PERMITIR_ENCOLHER = process.env.PERMITIR_ENCOLHER === "1";
const pasta = process.argv[2] || "backups";
if (!PB || !PB_ADMIN_EMAIL || !PB_ADMIN_PASSWORD) {
  console.error("Defina PB_URL, PB_ADMIN_EMAIL e PB_ADMIN_PASSWORD.");
  process.exit(2);
}

async function api(method, path, token, body) {
  const res = await fetch(PB + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}
const mb = (b) => `${(b / 1024 / 1024).toFixed(2)} MB`;
const resumo = [];
const linha = (t = "") => {
  console.log(t);
  resumo.push(t);
};

const token = (await api("POST", "/api/collections/_superusers/auth-with-password", null, {
  identity: PB_ADMIN_EMAIL, password: PB_ADMIN_PASSWORD,
})).token;

const data = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, ""); // com segundos: dois backups no mesmo minuto não colidem
const nome = `diario_${data}.zip`;
await api("POST", "/api/backups", token, { name: nome });

const arquivoToken = (await api("POST", "/api/files/token", token)).token;
async function baixar(chave) {
  const r = await fetch(`${PB}/api/backups/${encodeURIComponent(chave)}?token=${arquivoToken}`);
  if (!r.ok) throw new Error(`download ${chave}: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
const buf = await baixar(nome);
mkdirSync(pasta, { recursive: true });
writeFileSync(`${pasta}/${nome}`, buf);

linha(`### Backup ${nome}`);
const dadosNovo = tamanhoDosDados(buf);
linha(`- Tamanho: **${mb(buf.length)}** (dados: ${dadosNovo === null ? "não encontrado" : mb(dadosNovo)})`);

// Quantidade de registros por coleção (para ver na hora se algo sumiu).
const colecoes = (await api("GET", "/api/collections?perPage=200", token)).items.filter((c) => !c.system && c.type !== "view");
const contagem = {};
for (const c of colecoes) {
  contagem[c.name] = (await api("GET", `/api/collections/${c.name}/records?perPage=1&fields=id`, token)).totalItems;
}
writeFileSync(`${pasta}/${nome.replace(/\.zip$/, "")}-contagem.json`, JSON.stringify(contagem, null, 2));
linha("");
linha("| Coleção | Registros |");
linha("|---|---|");
for (const [c, n] of Object.entries(contagem).sort()) linha(`| ${c} | ${n} |`);
linha("");

// Rodízio e trava de tamanho.
const diarios = (await api("GET", "/api/backups", token)).filter((b) => b.key.startsWith("diario_"));
const anteriores = diarios.filter((b) => b.key !== nome);
// A trava compara só os dados (data.db). Baixa os 7 anteriores mais recentes para ler esse tamanho.
const recentes = anteriores.filter((b) => dataDoNome(b.key)).sort((a, b) => dataDoNome(b.key) - dataDoNome(a.key)).slice(0, 7);
const comDados = [];
for (const b of recentes) comDados.push({ key: b.key, size: tamanhoDosDados(await baixar(b.key)) ?? b.size });
const tamanho = dadosNovo === null ? { ok: false, maior: 0 } : checarTamanho(dadosNovo, comDados);
let codigo = 0;
if (!tamanho.ok && !PERMITIR_ENCOLHER) {
  linha(dadosNovo === null
    ? "> ⚠️ **Atenção:** o banco de dados (data.db) não foi encontrado dentro do backup."
    : `> ⚠️ **Atenção:** os dados deste backup (${mb(dadosNovo)}) têm menos da metade do maior dos últimos 7 (${mb(tamanho.maior)}).`);
  linha("> Nenhum backup antigo foi apagado. Confira se alguém apagou dados antes de seguir.");
  codigo = 3;
} else {
  const { manter, apagar } = escolherManter(diarios);
  for (const key of apagar) await api("DELETE", `/api/backups/${key}`, token);
  linha(`- Guardados no servidor: ${manter.size} (7 diários + semanais + mensais)`);
  if (apagar.length) linha(`- Removidos pelo rodízio: ${apagar.join(", ")}`);
  if (!tamanho.ok) linha(`- Queda de tamanho aceita de propósito (PERMITIR_ENCOLHER=1).`);
}

if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, resumo.join("\n") + "\n");
process.exit(codigo);
