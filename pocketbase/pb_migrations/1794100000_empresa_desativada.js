/// <reference path="../pb_data/types.d.ts" />
// Revisão 12/2026, item 6: lava rápido desativado (empresas.ativo = false) fica fechado para todos
// pela API, inclusive para a equipe dele. Antes só as páginas públicas conferiam isso.
//
// Em toda coleção com o campo "empresa", cada regra que já existe ganha
// "e o lava rápido está ativo". Regra null (só administrador) e a leitura pública da versão da
// fila ("") continuam iguais.
// Coleção onde o campo pode ficar vazio aceita também registro sem lava rápido.
// Nada é apagado: reativar o lava rápido devolve o acesso como estava.

const REGRAS = ["listRule", "viewRule", "createRule", "updateRule", "deleteRule"];
const ATIVA = "empresa.ativo = true";
const EMPRESA_ATIVA = "ativo = true";
const ATIVA_OU_VAZIA = '(empresa = "" || empresa.ativo = true)';

// Regra que exige login continua COMEÇANDO pelo login (a auditoria de segurança confere isso):
//   LOGIN && (regra de antes) && condição.  As outras: (regra de antes) && condição.
const LOGIN = '@request.auth.id != ""';
function juntar(regra, cond) {
  return regra.startsWith(LOGIN) ? `${LOGIN} && (${regra}) && ${cond}` : `(${regra}) && ${cond}`;
}
function separar(regra, cond) {
  const fim = `) && ${cond}`;
  if (!regra.endsWith(fim)) return regra;
  if (regra.startsWith(`${LOGIN} && (`)) return regra.slice(`${LOGIN} && (`.length, -fim.length);
  if (regra.startsWith("(")) return regra.slice(1, -fim.length);
  return regra;
}

function colecoesComEmpresa(app) {
  const empresas = app.findCollectionByNameOrId("empresas");
  return app.findAllCollections().filter((c) => {
    if (c.system || c.type === "view" || c.name === "empresas") return false;
    const f = c.fields.getByName("empresa");
    const tipo = f && (typeof f.type === "function" ? f.type() : f.type);
    return tipo === "relation" && f.collectionId === empresas.id;
  });
}

migrate(
  (app) => {
    for (const c of colecoesComEmpresa(app)) {
      const cond = c.fields.getByName("empresa").required ? ATIVA : ATIVA_OU_VAZIA;
      for (const r of REGRAS) {
        const atual = c[r];
        // null = só administrador; "" = leitura pública combinada (só a versão da fila): ficam iguais.
        if (atual === null || atual === undefined || atual.trim() === "") continue;
        if (atual.endsWith(`) && ${cond}`)) continue; // já aplicada
        c[r] = juntar(atual, cond);
      }
      app.save(c);
    }
    // O próprio lava rápido: desativado, o dono continua vendo (para a tela avisar), mas não edita.
    const emp = app.findCollectionByNameOrId("empresas");
    if (emp.updateRule && !emp.updateRule.endsWith(`) && ${EMPRESA_ATIVA}`)) emp.updateRule = juntar(emp.updateRule, EMPRESA_ATIVA);
    app.save(emp);
  },
  (app) => {
    const emp = app.findCollectionByNameOrId("empresas");
    if (emp.updateRule) emp.updateRule = separar(emp.updateRule, EMPRESA_ATIVA);
    app.save(emp);
    for (const c of colecoesComEmpresa(app)) {
      for (const r of REGRAS) {
        const atual = c[r];
        if (!atual) continue;
        for (const cond of [ATIVA, ATIVA_OU_VAZIA]) c[r] = separar(c[r], cond);
      }
      app.save(c);
    }
  },
);
