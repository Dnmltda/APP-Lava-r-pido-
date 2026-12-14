#!/usr/bin/env node
// Compara dois backups do PocketBase SEM restaurar nada: abre cada .zip numa pasta temporária,
// lê o banco (data.db) só para leitura e mostra, por coleção, quantos registros havia em cada um.
// Também conta os arquivos enviados (fotos, comprovantes) e lista as ações da auditoria
// que só existem no backup mais antigo. Não mostra nome, celular nem outro dado pessoal.
//
//   node scripts/comparar-backups.mjs caminho/antigo.zip caminho/novo.zip
// Precisa de Node 22.13+ (node:sqlite) e Python 3 (para abrir o .zip).

import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const [antigo, novo] = process.argv.slice(2);
if (!antigo || !novo) {
  console.error("Uso: node scripts/comparar-backups.mjs antigo.zip novo.zip");
  process.exit(2);
}

function abrir(zip) {
  const pasta = mkdtempSync(join(tmpdir(), "lr-backup-"));
  const py = process.platform === "win32" ? "python" : "python3";
  const r = spawnSync(py, ["-I", "-c", "import sys,zipfile;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", zip, pasta], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`não abriu ${zip}: ${r.stderr}`);
  return pasta;
}
function contarArquivos(pasta) {
  let n = 0;
  const andar = (p) => {
    for (const f of readdirSync(p)) {
      const c = join(p, f);
      if (statSync(c).isDirectory()) andar(c);
      else n++;
    }
  };
  try {
    andar(join(pasta, "storage"));
  } catch {}
  return n;
}
function ler(zip) {
  const pasta = abrir(zip);
  const db = new DatabaseSync(join(pasta, "data.db"), { readOnly: true });
  const colecoes = db.prepare("SELECT name FROM _collections WHERE system = 0 AND type != 'view' ORDER BY name").all().map((r) => r.name);
  const contagem = {};
  for (const c of colecoes) contagem[c] = db.prepare(`SELECT COUNT(*) AS n FROM "${c}"`).get().n;
  const acoes = {};
  if (colecoes.includes("auditoria")) {
    for (const r of db.prepare("SELECT acao, COUNT(*) AS n FROM auditoria GROUP BY acao").all()) acoes[r.acao] = r.n;
  }
  const empresas = colecoes.includes("empresas") ? db.prepare("SELECT slug FROM empresas ORDER BY slug").all().map((r) => r.slug) : [];
  db.close();
  const resultado = { tamanho: statSync(zip).size, contagem, acoes, empresas, arquivos: contarArquivos(pasta) };
  rmSync(pasta, { recursive: true, force: true });
  return resultado;
}

const a = ler(antigo);
const b = ler(novo);
const mb = (x) => `${(x / 1024 / 1024).toFixed(2)} MB`;
console.log(`Antigo: ${antigo} (${mb(a.tamanho)}, ${a.arquivos} arquivos enviados)`);
console.log(`Novo:   ${novo} (${mb(b.tamanho)}, ${b.arquivos} arquivos enviados)\n`);
console.log("| Coleção | Antigo | Novo | Diferença |");
console.log("|---|---|---|---|");
for (const c of [...new Set([...Object.keys(a.contagem), ...Object.keys(b.contagem)])].sort()) {
  const x = a.contagem[c] ?? "-";
  const y = b.contagem[c] ?? "-";
  const d = typeof x === "number" && typeof y === "number" ? y - x : "";
  console.log(`| ${c} | ${x} | ${y} | ${d > 0 ? "+" + d : d} |`);
}
console.log(`\nLava rápidos no antigo: ${a.empresas.join(", ") || "nenhum"}`);
console.log(`Lava rápidos no novo:   ${b.empresas.join(", ") || "nenhum"}`);
const sumiram = a.empresas.filter((s) => !b.empresas.includes(s));
if (sumiram.length) console.log(`Saíram: ${sumiram.join(", ")}`);
console.log("\nAuditoria (ações registradas, antigo → novo):");
for (const ac of [...new Set([...Object.keys(a.acoes), ...Object.keys(b.acoes)])].sort()) {
  console.log(`  ${ac}: ${a.acoes[ac] || 0} → ${b.acoes[ac] || 0}`);
}
