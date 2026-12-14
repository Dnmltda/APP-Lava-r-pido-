#!/usr/bin/env node
// Teste: regras do rodízio de backups e da trava de tamanho (revisão 12/2026). Não precisa de servidor.
//   node scripts/testar-rodizio-backup.mjs
import { existsSync, readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { checarTamanho, dataDoNome, escolherManter, tamanhoDosDados } from "./rodizio-backup.mjs";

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
const nomeDe = (d) => `diario_${d.toISOString().slice(0, 16).replace(/[-:T]/g, "")}.zip`;
// Um backup por dia durante 400 dias, às 06:00 UTC, terminando em 14/12/2026.
const fim = Date.UTC(2026, 11, 14, 6, 0);
const lista = [];
for (let i = 0; i < 400; i++) lista.push({ key: nomeDe(new Date(fim - i * 86400000)), size: 2_000_000 });

console.log("Nome do arquivo:");
checar("lê a data do nome", dataDoNome("diario_202610242015.zip")?.toISOString() === "2026-10-24T20:15:00.000Z");
checar("lê o nome novo, com segundos", dataDoNome("diario_20261024201530.zip")?.toISOString() === "2026-10-24T20:15:30.000Z");
checar("ignora backup que não é diário", dataDoNome("@auto_pb_backup_x.zip") === null && dataDoNome("antes_limpeza_1.zip") === null);

console.log("Rodízio (400 dias de backups):");
const { manter, apagar } = escolherManter(lista);
const ordenados = [...manter].sort().reverse();
checar("os 7 mais recentes ficam", lista.slice(0, 7).every((b) => manter.has(b.key)));
checar("no total ficam no máximo 7 + 5 + 12", manter.size <= 24 && manter.size >= 12, manter.size);
const meses = new Set(ordenados.map((k) => k.slice(7, 13)));
checar("há backup de 12 meses diferentes", meses.size === 12, [...meses]);
checar("o mais antigo guardado tem cerca de 1 ano", (fim - dataDoNome(ordenados.at(-1))) / 86400000 > 300, ordenados.at(-1));
checar("tudo o resto é apagado", manter.size + apagar.length === lista.length);
checar("nada guardado está na lista de apagar", apagar.every((k) => !manter.has(k)));
checar("com poucos backups, nada é apagado", escolherManter(lista.slice(0, 5)).apagar.length === 0);

console.log("Trava de tamanho:");
const anteriores = [2_400_000, 2_300_000, 2_350_000, 2_380_000, 2_390_000, 2_410_000, 2_420_000].map((size, i) => ({ key: lista[i + 1].key, size }));
checar("backup de 250 KB depois de 2,4 MB é barrado", !checarTamanho(250_000, anteriores).ok);
checar("backup de 2,3 MB passa", checarTamanho(2_300_000, anteriores).ok);
checar("queda até a metade ainda passa", checarTamanho(1_220_000, anteriores).ok);
checar("primeiro backup (sem anteriores) passa", checarTamanho(100, []).ok);
checar("compara só com os 7 mais recentes", checarTamanho(300_000, [...anteriores.map((b) => ({ ...b, size: 400_000 })), { key: lista[50].key, size: 9_000_000 }]).ok);

console.log("Tamanho dos dados dentro do zip:");
// Monta um zip de verdade (dois arquivos: histórico grande e dados pequenos).
function zip(arquivos) {
  const locais = [], centrais = [];
  let pos = 0;
  for (const [nome, conteudo] of arquivos) {
    const n = Buffer.from(nome), dados = deflateRawSync(conteudo);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(dados.length, 18); l.writeUInt32LE(conteudo.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(dados.length, 20); c.writeUInt32LE(conteudo.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(pos, 42);
    locais.push(l, n, dados); centrais.push(c, n); pos += 30 + n.length + dados.length;
  }
  const dir = Buffer.concat(centrais), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(arquivos.length, 8); e.writeUInt16LE(arquivos.length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(pos, 16);
  return Buffer.concat([...locais, dir, e]);
}
const z = zip([["auxiliary.db", Buffer.alloc(3_000_000, 7)], ["data.db", Buffer.alloc(680_000, 1)]]);
checar("lê o tamanho de data.db e ignora o histórico", tamanhoDosDados(z) === 680_000, tamanhoDosDados(z));
checar("zip sem data.db devolve null", tamanhoDosDados(zip([["outro.txt", Buffer.from("oi")]])) === null);
checar("arquivo que não é zip devolve null", tamanhoDosDados(Buffer.from("não sou zip")) === null);
checar("caso de 14/12: histórico sumiu, dados iguais, passa", checarTamanho(680_000, [{ key: lista[1].key, size: 680_000 }]).ok);
// Os backups reais, se estiverem no computador (pasta fora do Git).
const real = process.env.BACKUP_REAL;
if (real && existsSync(real)) checar("backup real: data.db encontrado", tamanhoDosDados(readFileSync(real)) > 0, tamanhoDosDados(readFileSync(real)));

console.log(`\n${total - falhas}/${total} verificações passaram.`);
process.exit(falhas ? 1 : 0);
