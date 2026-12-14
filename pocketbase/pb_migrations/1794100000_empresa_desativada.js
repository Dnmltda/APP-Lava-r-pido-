/// <reference path="../pb_data/types.d.ts" />
// Revisão 12/2026, item 6: lava rápido desativado (empresas.ativo = false) fica fechado para todos
// pela API, inclusive para a equipe dele. Antes só as páginas públicas conferiam isso.
//
// Em toda coleção com o campo "empresa", cada regra que já existe ganha
// "e o lava rápido está ativo". Regra vazia (null = só administrador) continua igual.
// Coleção onde o campo pode ficar vazio aceita também registro sem lava rápido.
// Nada é apagado: reativar o lava rápido devolve o acesso como estava.

const REGRAS = ["listRule", "viewRule", "createRule", "updateRule", "deleteRule"];
const ATIVA = "empresa.ativo = true";
const EMPRESA_ATIVA = "ativo = true";
const ATIVA_OU_VAZIA = '(empresa = "" || empresa.ativo = true)';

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
        if (atual === null || atual === undefined) continue;
        if (atual === cond || atual.endsWith(`) && ${cond}`)) continue; // já aplicada
        c[r] = atual.trim() === "" ? cond : `(${atual}) && ${cond}`;
      }
      app.save(c);
    }
    // O próprio lava rápido: desativado, o dono continua vendo (para a tela avisar), mas não edita.
    const emp = app.findCollectionByNameOrId("empresas");
    if (emp.updateRule && !emp.updateRule.endsWith(`) && ${EMPRESA_ATIVA}`)) emp.updateRule = `(${emp.updateRule}) && ${EMPRESA_ATIVA}`;
    app.save(emp);
  },
  (app) => {
    const emp = app.findCollectionByNameOrId("empresas");
    const fim = `) && ${EMPRESA_ATIVA}`;
    if (emp.updateRule && emp.updateRule.startsWith("(") && emp.updateRule.endsWith(fim)) emp.updateRule = emp.updateRule.slice(1, -fim.length);
    app.save(emp);
    for (const c of colecoesComEmpresa(app)) {
      for (const r of REGRAS) {
        const atual = c[r];
        if (!atual) continue;
        for (const cond of [ATIVA, ATIVA_OU_VAZIA]) {
          if (atual === cond) c[r] = "";
          else if (atual.endsWith(`) && ${cond}`) && atual.startsWith("(")) c[r] = atual.slice(1, -(`) && ${cond}`.length));
        }
      }
      app.save(c);
    }
  },
);
