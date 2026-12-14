/// <reference path="../pb_data/types.d.ts" />
// Revisão 12/2026, item 7: a chave do sensor vira campo OCULTO do PocketBase.
// Campo oculto não sai na API e não pode ser usado em filtro, ordenação nem tempo real por
// ninguém além do administrador, qualquer que seja a forma de escrever o nome. A chave é criada
// só pelo servidor, e o dono continua recebendo (o hook de câmeras mostra de volta).
// Endereço, caminho e token NÃO podem ser ocultos: o PocketBase ignora campo oculto enviado
// pelo dono. Para eles continua a lista de palavras proibidas, agora lendo o filtro decodificado.

const CAMPOS = ["chave_sensor"];

function marcar(app, oculto) {
  const c = app.findCollectionByNameOrId("cameras");
  for (const nome of CAMPOS) {
    const f = c.fields.getByName(nome);
    if (f) f.hidden = oculto;
  }
  app.save(c);
}

migrate(
  (app) => marcar(app, true),
  (app) => marcar(app, false),
);
