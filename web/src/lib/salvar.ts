import { pb, ErroParaUsuario } from "./pb";

// Revisão 12/2026 (item 5): ao editar, manda só o que a pessoa mudou na tela.
// Antes cada tela mandava o registro inteiro e desfazia o que outra pessoa (ou uma venda,
// que baixa o estoque) tinha gravado enquanto o formulário estava aberto.
// Se um campo que a pessoa mudou também foi mudado por outra pessoa nesse meio tempo,
// nada é gravado e a tela pede para conferir.

type Valor = unknown;

function normal(v: Valor): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}
export function igual(a: Valor, b: Valor) {
  return normal(a) === normal(b);
}
const ehArquivo = (v: Valor) => typeof Blob !== "undefined" && (v instanceof Blob || (Array.isArray(v) && v.some((x) => x instanceof Blob)));

// Os campos com arquivo (ou com "+"/"-" no nome, que somam ao que está gravado) vão sempre.
export function soMudancas(original: Record<string, Valor>, novos: Record<string, Valor>) {
  const mudou: Record<string, Valor> = {};
  for (const [k, v] of Object.entries(novos)) {
    if (ehArquivo(v) || /[+-]$/.test(k) || !igual(original[k], v)) mudou[k] = v;
  }
  return mudou;
}

export async function atualizarSoMudou<T extends { id: string }>(
  colecao: string,
  original: T,
  novos: Record<string, Valor>,
  nomes: Record<string, string> = {},
): Promise<T | null> {
  const orig = original as unknown as Record<string, Valor>;
  const mudou = soMudancas(orig, novos);
  if (Object.keys(mudou).length === 0) return null;
  const atual = await pb.collection(colecao).getOne<Record<string, Valor>>(original.id);
  const conflitos = Object.keys(mudou).filter((k) => k in orig && !igual(atual[k], orig[k]) && !igual(atual[k], mudou[k]));
  if (conflitos.length) {
    const lista = conflitos.map((k) => nomes[k] || k).join(", ");
    throw new ErroParaUsuario(`Alguém mudou ${lista} enquanto você editava. Feche, abra de novo para ver o valor atual e salve outra vez.`);
  }
  return pb.collection(colecao).update<T>(original.id, mudou);
}
