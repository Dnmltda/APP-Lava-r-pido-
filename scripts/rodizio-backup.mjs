// Regras do rodízio de backups (revisão 12/2026). Sem servidor: só decide o que guardar.
//
//  - guarda os 7 diários mais recentes, mais o mais novo de cada uma das últimas 5 semanas
//    e o mais novo de cada um dos últimos 12 meses (avô-pai-filho);
//  - trava de tamanho: backup novo com menos da metade do maior dos 7 anteriores não deixa apagar nada.

export const DIARIOS = 7;
export const SEMANAS = 5;
export const MESES = 12;
export const FRACAO_MINIMA = 0.5;

// "diario_202610242015.zip" ou "diario_20261024201530.zip" (com segundos) → Date (UTC) ou null
export function dataDoNome(nome) {
  const m = /^diario_(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\.zip$/.exec(nome);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))) : null;
}

function chaveSemana(d) {
  // Semana ISO: quinta-feira da semana decide o ano.
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dia = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dia);
  const inicio = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-S${Math.ceil(((t - inicio) / 86400000 + 1) / 7)}`;
}
const chaveMes = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

// lista: [{ key, size }] (só os "diario_*"). Devolve { manter: Set<key>, apagar: [key] }.
export function escolherManter(lista) {
  const validos = lista
    .map((b) => ({ ...b, data: dataDoNome(b.key) }))
    .filter((b) => b.data)
    .sort((a, b) => b.data - a.data);
  const manter = new Set(validos.slice(0, DIARIOS).map((b) => b.key));
  const semanas = new Set();
  const meses = new Set();
  for (const b of validos) {
    const s = chaveSemana(b.data);
    if (!semanas.has(s) && semanas.size < SEMANAS) {
      semanas.add(s);
      manter.add(b.key);
    }
    const m = chaveMes(b.data);
    if (!meses.has(m) && meses.size < MESES) {
      meses.add(m);
      manter.add(b.key);
    }
  }
  return { manter, apagar: validos.filter((b) => !manter.has(b.key)).map((b) => b.key) };
}

// Tamanho do banco de dados (data.db) dentro do .zip do backup, lido do índice do próprio zip, sem
// descompactar. Usado na trava em vez do tamanho do .zip: o zip inclui o histórico de acessos do servidor
// (auxiliary.db), que o PocketBase apaga sozinho depois de alguns dias. Em 14/12/2026 o backup "encolheu"
// de 2,4 MB para 250 KB só por isso: os dados (0,68 MB) eram os mesmos. Devolve null se não achar.
export function tamanhoDosDados(buf, arquivo = "data.db") {
  const b = Buffer.from(buf);
  let fim = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) return null;
  const qtd = b.readUInt16LE(fim + 10);
  let pos = b.readUInt32LE(fim + 16);
  for (let n = 0; n < qtd && pos + 46 <= b.length; n++) {
    if (b.readUInt32LE(pos) !== 0x02014b50) return null;
    const tam = b.readUInt32LE(pos + 24);
    const lenNome = b.readUInt16LE(pos + 28);
    const nome = b.toString("utf8", pos + 46, pos + 46 + lenNome);
    if (nome === arquivo) return tam;
    pos += 46 + lenNome + b.readUInt16LE(pos + 30) + b.readUInt16LE(pos + 32);
  }
  return null;
}

// novo: tamanho em bytes; anteriores: [{ key, size }] sem o novo. Devolve { ok, maior }.
export function checarTamanho(novo, anteriores) {
  const recentes = anteriores
    .filter((b) => dataDoNome(b.key))
    .sort((a, b) => dataDoNome(b.key) - dataDoNome(a.key))
    .slice(0, DIARIOS);
  const maior = recentes.reduce((m, b) => Math.max(m, b.size || 0), 0);
  return { ok: !maior || novo >= maior * FRACAO_MINIMA, maior };
}
