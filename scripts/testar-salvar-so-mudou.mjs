#!/usr/bin/env node
// Teste do item 5 da revisão 12/2026: editar um registro manda só o que mudou e
// avisa quando outra pessoa mudou o mesmo campo com a tela aberta.
// Usa o código REAL do app (web/src/lib/salvar.ts), montado com o esbuild do Vite.
//
//   PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node scripts/testar-salvar-so-mudou.mjs

import { createRequire, stripTypeScriptTypes } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PB = process.env.PB_URL || "http://127.0.0.1:8090";
const { PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD } = process.env;
if (!PB_ADMIN_EMAIL || !PB_ADMIN_PASSWORD) {
  console.error("Defina PB_ADMIN_EMAIL e PB_ADMIN_PASSWORD.");
  process.exit(2);
}
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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

// Converte o salvar.ts e o pb.ts de verdade para JavaScript (o Node tira os tipos),
// apontando para o servidor do teste.
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "salvar-"));
const require = createRequire(path.join(RAIZ, "web/package.json"));
const pocketbase = pathToFileURL(require.resolve("pocketbase")).href;
for (const nome of ["pb", "salvar"]) {
  let fonte = fs.readFileSync(path.join(RAIZ, `web/src/lib/${nome}.ts`), "utf8");
  fonte = fonte
    .replace(/import\.meta\.env\.VITE_PB_URL/g, JSON.stringify(PB))
    .replace(/import\.meta\.env\.DEV/g, "false")
    .replace(/from "pocketbase"/g, `from "${pocketbase}"`)
    .replace(/from "\.\/pb"/g, 'from "./pb.mjs"');
  const js = stripTypeScriptTypes(fonte);
  fs.writeFileSync(path.join(pasta, `${nome}.mjs`), js);
}
const { atualizarSoMudou, soMudancas } = await import(pathToFileURL(path.join(pasta, "salvar.mjs")).href);
const { pb, mensagemDeErro } = await import(pathToFileURL(path.join(pasta, "pb.mjs")).href);

async function main() {
  console.log("Só o que mudou (sem servidor)");
  const m = soMudancas({ preco: 10, estoque: 5, ativo: true, textos: { a: "1" } }, { preco: 12, estoque: 5, ativo: true, textos: { a: "1" } });
  checar("só o preço vai quando só o preço mudou", JSON.stringify(m) === JSON.stringify({ preco: 12 }), m);
  const m2 = soMudancas({ estoque: 5 }, { estoque: "5", "anexos+": [new Blob(["x"])] });
  checar("número igual escrito como texto não conta como mudança; anexos novos sempre vão", Object.keys(m2).join() === "anexos+", Object.keys(m2));

  // O ajudante usa o pb do app: entra nele como administrador.
  await pb.collection("_superusers").authWithPassword(PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD);

  const sufixo = Date.now().toString().slice(-6);
  const empresa = await pb.collection("empresas").create({ nome: "Teste salvar", slug: `teste-salvar-${sufixo}`, ativo: true, textos_aviso: { pronto: "A" } });
  try {
    console.log("\nProduto: venda com a tela aberta");
    const prod = await pb.collection("produtos").create({ empresa: empresa.id, nome: "Cera", preco: 30, estoque: 10, estoque_minimo: 2, comissao_tipo: "nenhuma", comissao_valor: 0, ativo: true });
    const tela = { ...prod }; // o patrão abriu o formulário com estoque 10
    await pb.collection("produtos").update(prod.id, { "estoque-": 1 }); // uma venda baixou para 9
    await atualizarSoMudou("produtos", tela, { nome: "Cera", preco: 35, estoque: 10, estoque_minimo: 2, comissao_tipo: "nenhuma", comissao_valor: 0, ativo: true });
    let atual = await pb.collection("produtos").getOne(prod.id);
    checar("mudar só o preço não desfaz a venda (estoque continua 9)", atual.estoque === 9 && atual.preco === 35, { estoque: atual.estoque, preco: atual.preco });

    let erro = null;
    try {
      await atualizarSoMudou("produtos", tela, { estoque: 20 }, { estoque: "o estoque" });
    } catch (e) {
      erro = e;
    }
    atual = await pb.collection("produtos").getOne(prod.id);
    checar("mudar o estoque depois de uma venda é barrado (nada gravado)", erro && atual.estoque === 9, atual.estoque);
    checar("a mensagem explica em português", erro && /mudou o estoque/.test(mensagemDeErro(erro)), erro && erro.message);

    const nada = await atualizarSoMudou("produtos", atual, { preco: 35, estoque: 9 });
    checar("sem mudança nenhuma, não grava nada", nada === null);

    const fresco = await pb.collection("produtos").getOne(prod.id);
    await atualizarSoMudou("produtos", fresco, { estoque: 20 });
    atual = await pb.collection("produtos").getOne(prod.id);
    checar("reabrindo a tela, o novo estoque grava normalmente", atual.estoque === 20, atual.estoque);

    console.log("\nConfigurações: duas pessoas mudando coisas diferentes");
    const telaA = await pb.collection("empresas").getOne(empresa.id);
    const telaB = { ...telaA };
    await atualizarSoMudou("empresas", telaA, { nome: "Novo nome", endereco: "", textos_aviso: telaA.textos_aviso });
    await atualizarSoMudou("empresas", telaB, { nome: telaB.nome, endereco: "Rua 1", textos_aviso: telaB.textos_aviso });
    const e2 = await pb.collection("empresas").getOne(empresa.id);
    checar("os dois ajustes ficam (nome de um, endereço do outro)", e2.nome === "Novo nome" && e2.endereco === "Rua 1", { nome: e2.nome, endereco: e2.endereco });
    let erro2 = null;
    try {
      await atualizarSoMudou("empresas", telaB, { nome: "Outro nome" }, { nome: "o nome" });
    } catch (e) {
      erro2 = e;
    }
    checar("mesmo campo mudado pelos dois: o segundo é avisado", !!erro2 && (await pb.collection("empresas").getOne(empresa.id)).nome === "Novo nome");
  } finally {
    await pb.collection("empresas").delete(empresa.id).catch(() => {});
    fs.rmSync(pasta, { recursive: true, force: true });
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
