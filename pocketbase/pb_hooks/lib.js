// Funções compartilhadas pelos hooks. Carregar com require(`${__hooks}/lib.js`)
// DENTRO de cada handler (o JSVM isola o escopo de cada handler).

const PAPEIS_EQUIPE = ["gerente", "funcionario"];

function somenteDigitos(v) {
  return String(v || "").replace(/\D/g, "");
}

// Aceita "(11) 98765-4321", "+55 11 98765-4321" etc. Devolve 10–11 dígitos.
function normalizarCelular(v) {
  let d = somenteDigitos(v);
  if (d.length >= 12 && d.indexOf("55") === 0) d = d.slice(2);
  return d;
}

// Senha: mínimo 8 caracteres e nada óbvio demais (todos iguais, sequência, o próprio celular).
const SENHAS_FRACAS = ["senha123", "senha1234", "password", "abcdefgh", "qwertyui", "12341234", "asdfghjk", "abc12345", "mudar123"];
function validarSenha(senha, celular) {
  senha = String(senha || "");
  if (senha.length < 8) throw new BadRequestError("A senha precisa ter pelo menos 8 caracteres.");
  if (senha.length > 72) throw new BadRequestError("Senha longa demais (máximo 72 caracteres).");
  const s = senha.toLowerCase();
  const fraca =
    /^(.)\1+$/.test(s) ||
    "01234567890123456789".indexOf(s) >= 0 ||
    "98765432109876543210".indexOf(s) >= 0 ||
    SENHAS_FRACAS.indexOf(s) >= 0 ||
    (celular && s.replace(/\D/g, "").length >= 8 && String(celular).indexOf(s.replace(/\D/g, "")) >= 0 && /^\d+$/.test(s));
  if (fraca) throw new BadRequestError("Essa senha é fácil de adivinhar. Use letras e números (ex.: carro2026azul).");
}

function celularValido(d) {
  return /^[0-9]{10,11}$/.test(d);
}

function acharEmpresaAtivaPorSlug(app, slug) {
  try {
    const empresa = app.findFirstRecordByData("empresas", "slug", String(slug || "").trim().toLowerCase());
    if (!empresa.getBool("ativo")) return null;
    return empresa;
  } catch (_) {
    return null;
  }
}

function acharVinculo(app, usuarioId, empresaId) {
  try {
    return app.findFirstRecordByFilter(
      "vinculos",
      "usuario = {:u} && empresa = {:e}",
      { u: usuarioId, e: empresaId },
    );
  } catch (_) {
    return null;
  }
}

// Revisão 12/2026 (item 6): lava rápido desativado não dá acesso a ninguém.
function empresaAtiva(app, empresaId) {
  try {
    return app.findRecordById("empresas", empresaId).getBool("ativo");
  } catch (_) {
    return false;
  }
}

function ehPatraoAtivo(app, usuarioId, empresaId) {
  const v = acharVinculo(app, usuarioId, empresaId);
  return !!v && v.getBool("ativo") && v.getString("papel") === "patrao" && empresaAtiva(app, empresaId);
}

// Acessos extras que o dono libera por pessoa (campos perm_* do vínculo).
//   clientes | valores | cameras | catalogo
const ACESSOS = ["clientes", "valores", "cameras", "catalogo"];
function temAcesso(app, usuarioId, empresaId, acesso) {
  const v = acharVinculo(app, usuarioId, empresaId);
  if (!v || !v.getBool("ativo") || !empresaAtiva(app, empresaId)) return false;
  const papel = v.getString("papel");
  if (papel === "patrao") return true;
  if (papel === "cliente") return false;
  if (acesso === "valores" && papel === "gerente") return true; // padrão do gerente
  return v.getBool("perm_" + acesso);
}

function resumoVinculo(v) {
  const r = {
    papel: v.getString("papel"),
    responsavel_fila: v.getBool("responsavel_fila"),
    ativo: v.getBool("ativo"),
  };
  for (const a of ACESSOS) r["perm_" + a] = v.getBool("perm_" + a);
  return r;
}

// Registra na auditoria. Nunca lança erro para não derrubar a ação principal,
// mas loga no console se falhar.
// Id do usuário do app que fez a ação (o admin da DNM não é usuário do app).
function idUsuario(auth) {
  try {
    return auth && auth.collection().name === "usuarios" ? auth.id : "";
  } catch (_) {
    return "";
  }
}

function auditar(app, dados) {
  try {
    const col = app.findCollectionByNameOrId("auditoria");
    const r = new Record(col);
    r.set("empresa", dados.empresa);
    if (dados.usuario) r.set("usuario", dados.usuario);
    r.set("acao", dados.acao);
    r.set("entidade", dados.entidade || "");
    r.set("entidade_id", dados.entidade_id || "");
    if (dados.antes !== undefined) r.set("antes", dados.antes);
    if (dados.depois !== undefined) r.set("depois", dados.depois);
    r.set("motivo", dados.motivo || "");
    app.save(r);
  } catch (err) {
    console.log("[auditoria] falha ao registrar", dados.acao, err);
  }
}

// ------------------------------------------------------------------ fila
const STATUS_ESPERA = ["pendente", "confirmado", "avisado", "no_local"];
const STATUS_ATIVOS = STATUS_ESPERA.concat(["lavando", "pronto"]);
const PAPEIS_GESTAO_FILA = ["patrao", "gerente"];

// Vínculo ativo de equipe (não cliente) ou null.
function vinculoEquipe(app, usuarioId, empresaId) {
  const v = acharVinculo(app, usuarioId, empresaId);
  if (!v || !v.getBool("ativo") || v.getString("papel") === "cliente") return null;
  return v;
}

// Patrão, gerente ou funcionário com "responsável pela fila".
function podeGerirFila(v) {
  if (!v || !v.getBool("ativo")) return false;
  const p = v.getString("papel");
  return PAPEIS_GESTAO_FILA.indexOf(p) >= 0 || (p === "funcionario" && v.getBool("responsavel_fila"));
}

function dataMs(record, campo) {
  const s = record.getString(campo);
  if (!s) return 0;
  const t = Date.parse(s.replace(" ", "T"));
  return isNaN(t) ? 0 : t;
}

function agoraISO() {
  return new Date().toISOString().replace("T", " ");
}

// ------------------------------------------------------------ simulação
// A fila é simulada com N vagas (carros lavados ao mesmo tempo). Cada carro, na
// ordem, ocupa a primeira vaga que liberar. Reserva nunca começa antes do horário.
const MIN = 60000;

function ordenar(v) {
  v.sort((a, b) => a - b);
  return v;
}

// itens: [{ id, dur, horario }] já na ordem da fila. Devolve { prev: {id: ms}, proxima: ms }.
function simular(vagasIniciais, itens) {
  const vagas = vagasIniciais.slice();
  const prev = {};
  for (const it of itens) {
    ordenar(vagas);
    const inicio = Math.max(vagas[0], it.horario || 0);
    prev[it.id] = inicio;
    vagas[0] = inicio + it.dur * MIN;
  }
  ordenar(vagas);
  return { prev: prev, proxima: vagas[0] };
}

function itemDaEntrada(r) {
  return {
    id: r.id,
    dur: r.getInt("duracao_min") || 30,
    horario: r.getString("origem") === "reserva" ? dataMs(r, "horario_reserva") : 0,
    reserva: r.getString("origem") === "reserva",
    ordem: r.getFloat("ordem"),
  };
}

// Estado atual da fila de uma empresa.
function carregarFila(app, empresa) {
  const agora = Date.now();
  const capacidade = Math.max(1, empresa.getInt("capacidade_simultanea") || 2);
  const ativos = Array.from(app.findRecordsByFilter(
    "fila_entradas",
    "empresa = {:e} && (" + STATUS_ATIVOS.map((s) => "status = '" + s + "'").join(" || ") + ")",
    "ordem", 0, 0, { e: empresa.id },
  ));
  const vagas = [];
  for (const r of ativos) {
    if (r.getString("status") !== "lavando") continue;
    const inicio = dataMs(r, "inicio_em") || agora;
    vagas.push(Math.max(agora, inicio + (r.getInt("duracao_min") || 30) * MIN));
  }
  while (vagas.length < capacidade) vagas.push(agora);
  ordenar(vagas);
  // Mais carros lavando que a capacidade: só as N vagas que liberam primeiro contam.
  vagas.splice(capacidade);
  const espera = ativos.filter((r) => STATUS_ESPERA.indexOf(r.getString("status")) >= 0);
  return { agora: agora, capacidade: capacidade, ativos: ativos, espera: espera, vagas: vagas };
}

function maiorOrdem(app, empresaId) {
  const ultima = app.findRecordsByFilter("fila_entradas", "empresa = {:e}", "-ordem", 1, 0, { e: empresaId });
  return ultima.length ? ultima[0].getFloat("ordem") : 0;
}

// Ordem entre duas posições da lista de espera (antes do índice p).
function ordemAntesDe(app, empresaId, lista, p) {
  if (p >= lista.length) return Math.floor(maiorOrdem(app, empresaId)) + 1;
  const depois = lista[p].ordem;
  const antes = p > 0 ? lista[p - 1].ordem : depois - 1;
  return (antes + depois) / 2;
}

// Onde entra um cliente novo: no fim da fila. A única exceção são reservas no fim
// da fila marcadas para mais tarde: o cliente novo passa na frente delas SÓ se
// isso não atrasar nenhuma reserva (ninguém fura a fila de verdade).
function posicaoNovaEntrada(estado, dur) {
  const lista = estado.espera.map(itemDaEntrada);
  let inicioBloco = lista.length;
  while (inicioBloco > 0 && lista[inicioBloco - 1].reserva) inicioBloco--;
  const novo = { id: "__novo__", dur: dur, horario: 0 };
  for (let p = inicioBloco; p <= lista.length; p++) {
    const tentativa = lista.slice(0, p).concat([novo], lista.slice(p));
    const sim = simular(estado.vagas, tentativa);
    let ok = true;
    for (const it of lista.slice(p)) {
      if (it.reserva && sim.prev[it.id] > it.horario + MIN) ok = false;
    }
    if (ok) return { p: p, lista: lista, previsao: sim.prev["__novo__"] };
  }
  const sim = simular(estado.vagas, lista.concat([novo]));
  return { p: lista.length, lista: lista, previsao: sim.prev["__novo__"] };
}

// Onde entra uma reserva: antes do primeiro carro cuja previsão já passa do horário.
function posicaoReserva(estado, horario, dur) {
  const lista = estado.espera.map(itemDaEntrada);
  const sim = simular(estado.vagas, lista);
  let p = lista.findIndex((it) => sim.prev[it.id] >= horario);
  if (p < 0) p = lista.length;
  const nova = { id: "__reserva__", dur: dur, horario: horario };
  const sim2 = simular(estado.vagas, lista.slice(0, p).concat([nova], lista.slice(p)));
  return { p: p, lista: lista, previsao: sim2.prev["__reserva__"] };
}

// Reposicionar um cliente atrasado: ele continua na fila, na primeira posição em
// que a previsão dele fica igual ou depois da nova hora de chegada.
// Nunca vai para a frente de onde estava.
function posicaoReposicionar(estado, entradaId, chegada) {
  const atual = estado.espera.findIndex((r) => r.id === entradaId);
  const lista = estado.espera.filter((r) => r.id !== entradaId).map(itemDaEntrada);
  const eu = itemDaEntrada(estado.espera[atual]);
  for (let p = atual; p <= lista.length; p++) {
    const sim = simular(estado.vagas, lista.slice(0, p).concat([eu], lista.slice(p)));
    if (sim.prev[eu.id] >= chegada - MIN || p === lista.length) {
      return { p: p, lista: lista, previsao: sim.prev[eu.id] };
    }
  }
}

// Hora em que o cliente deveria chegar: aviso + antecedência, horário da reserva
// ou a previsão gravada na confirmação.
function horaEsperada(r, empresa) {
  const avisado = dataMs(r, "avisado_em");
  if (avisado) return avisado + (empresa.getInt("aviso_min") || 0) * MIN;
  if (r.getString("chegada_prevista")) return dataMs(r, "chegada_prevista");
  if (r.getString("origem") === "reserva") return dataMs(r, "horario_reserva");
  return dataMs(r, "previsao_inicio");
}

// Minutos de atraso além da tolerância (0 = não está atrasado).
function minutosAtraso(r, empresa, agora) {
  const st = r.getString("status");
  if (st !== "confirmado" && st !== "avisado") return 0;
  const esperada = horaEsperada(r, empresa);
  if (!esperada) return 0;
  const tol = (empresa.getInt("tolerancia_min") || 0) * MIN;
  const atraso = agora - esperada - tol;
  return atraso > 0 ? Math.ceil(atraso / MIN) : 0;
}

function calcularPrevisoes(app, empresa) {
  const estado = carregarFila(app, empresa);
  const sim = simular(estado.vagas, estado.espera.map(itemDaEntrada));
  const nova = posicaoNovaEntrada(estado, 30);
  return {
    ativos: estado.ativos,
    previsoes: sim.prev,
    proximaVaga: nova.previsao,
    agora: estado.agora,
    estado: estado,
  };
}

// Avisa todos os celulares que a fila da empresa mudou (tempo real).
function sinalizarFila(app, empresaId) {
  try {
    let s;
    try {
      s = app.findFirstRecordByData("fila_sinais", "empresa", empresaId);
    } catch (_) {
      s = new Record(app.findCollectionByNameOrId("fila_sinais"));
      s.set("empresa", empresaId);
      s.set("versao", 0);
    }
    s.set("versao", s.getInt("versao") + 1);
    app.save(s);
  } catch (err) {
    console.log("[fila] falha ao sinalizar", empresaId, err);
  }
}

function prepararVeiculo(r) {
  const placa = String(r.getString("placa") || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  r.set("placa", placa);
  if (placa.length === 7) r.set("final_placa", placa.slice(-3));
  else r.set("final_placa", String(r.getString("final_placa") || "").toUpperCase().replace(/[^A-Z0-9]/g, ""));
  r.set("modelo", String(r.getString("modelo") || "").trim());
  r.set("cor", String(r.getString("cor") || "").trim());
}

// Dados de cliente de balcão/reserva. Se o celular for de um cliente cadastrado
// nesta empresa (e sem outra entrada ativa), a entrada fica ligada à conta dele.
function preencherDadosAvulsos(app, entrada, empresaId, d) {
  const nome = String(d.nome || "").trim().slice(0, 120);
  if (nome) entrada.set("nome_avulso", nome);
  entrada.set("celular_avulso", d.celular || "");
  if (d.final_placa) entrada.set("final_placa_avulsa", d.final_placa);
  const veic = String(d.veiculo_desc || "").trim().slice(0, 90);
  if (veic) entrada.set("veiculo_avulso", veic);
  const obs = String(d.observacao || "").trim().slice(0, 300);
  if (obs) entrada.set("observacao", obs);
  if (d.celular && !entrada.getString("cliente")) {
    try {
      const u = app.findFirstRecordByData("usuarios", "celular", d.celular);
      const v = acharVinculo(app, u.id, empresaId);
      const ativas = app.findRecordsByFilter(
        "fila_entradas",
        "empresa = {:e} && cliente = {:c} && (" + STATUS_ATIVOS.map((s) => "status = '" + s + "'").join(" || ") + ")",
        "", 1, 0, { e: empresaId, c: u.id },
      );
      if (v && v.getBool("ativo") && v.getString("papel") === "cliente" && ativas.length === 0) {
        entrada.set("cliente", u.id);
      }
    } catch (_) {}
  }
}

function resumoEntrada(r) {
  return { status: r.getString("status"), ordem: r.getFloat("ordem") };
}

// ---------------------------------------------------------------- vendas
const FORMAS_PAGAMENTO = ["cartao", "dinheiro", "pix"];

// Valida a lista [{produto, quantidade}] contra os produtos ativos da empresa.
// Junta linhas repetidas do mesmo produto.
function validarItens(app, empresaId, itens, maxQtd) {
  const lista = Array.isArray(itens) ? itens : [];
  if (lista.length > 30) throw new BadRequestError("Itens demais.");
  const porProduto = {};
  for (const it of lista) {
    const id = String((it && it.produto) || "");
    const qtd = parseInt(it && it.quantidade, 10);
    if (!id || !qtd || qtd < 1 || qtd > maxQtd) throw new BadRequestError("Quantidade inválida.");
    porProduto[id] = (porProduto[id] || 0) + qtd;
  }
  const saida = [];
  for (const id of Object.keys(porProduto)) {
    let p;
    try {
      p = app.findRecordById("produtos", id);
    } catch (_) {}
    if (!p || p.getString("empresa") !== empresaId) throw new BadRequestError("Produto não encontrado.");
    if (!p.getBool("ativo")) throw new BadRequestError("O produto " + p.getString("nome") + " não está disponível.");
    if (porProduto[id] > maxQtd) throw new BadRequestError("Quantidade inválida.");
    saida.push({ produto: p, quantidade: porProduto[id] });
  }
  return saida;
}

function arred(v) {
  return Math.round(v * 100) / 100;
}

function comissaoDoItem(produto, quantidade, preco, comissaoAtiva) {
  if (!comissaoAtiva) return 0;
  const tipo = produto.getString("comissao_tipo");
  const valor = produto.getFloat("comissao_valor");
  if (tipo === "fixo") return arred(valor * quantidade);
  if (tipo === "percentual") return arred((preco * quantidade * valor) / 100);
  return 0;
}

// Troca os itens da venda pelos novos e devolve { total, comissao }.
function gravarItensVenda(app, venda, itens, comissaoAtiva) {
  const antigos = app.findRecordsByFilter("vendas_itens", "venda = {:v}", "", 0, 0, { v: venda.id });
  for (const a of antigos) app.delete(a);
  const col = app.findCollectionByNameOrId("vendas_itens");
  let total = 0;
  let comissao = 0;
  for (const it of itens) {
    const preco = it.produto.getFloat("preco");
    const c = comissaoDoItem(it.produto, it.quantidade, preco, comissaoAtiva);
    const r = new Record(col);
    r.set("empresa", venda.getString("empresa"));
    r.set("venda", venda.id);
    r.set("produto", it.produto.id);
    r.set("produto_nome", it.produto.getString("nome"));
    r.set("quantidade", it.quantidade);
    r.set("preco_unitario", preco);
    r.set("comissao_calculada", c);
    app.save(r);
    total += preco * it.quantidade;
    comissao += c;
  }
  return { total: arred(total), comissao: arred(comissao) };
}

// Baixa (sinal -1) ou devolve (sinal +1) o estoque dos itens já gravados da venda.
function moverEstoqueDaVenda(app, vendaId, sinal) {
  const itens = app.findRecordsByFilter("vendas_itens", "venda = {:v}", "", 0, 0, { v: vendaId });
  for (const it of itens) {
    const p = app.findRecordById("produtos", it.getString("produto"));
    p.set("estoque", p.getInt("estoque") + sinal * it.getInt("quantidade"));
    app.saveNoValidate(p);
  }
}

// Fecha a venda: bloqueia, baixa o estoque e registra na auditoria.
function fecharVenda(tx, venda, empresa, authId) {
  if (!venda.getString("forma_pagamento")) throw new BadRequestError("Escolha a forma de pagamento.");
  const itens = tx.findRecordsByFilter("vendas_itens", "venda = {:v}", "", 0, 0, { v: venda.id });
  if (!itens.length) throw new BadRequestError("Adicione pelo menos um produto.");
  moverEstoqueDaVenda(tx, venda.id, -1);
  venda.set("status", "fechada");
  venda.set("fechada_em", agoraISO());
  tx.save(venda);
  auditar(tx, {
    empresa: empresa.id, usuario: authId, acao: "venda_fechar",
    entidade: "vendas", entidade_id: venda.id, depois: resumoVenda(tx, venda),
  });
}

function resumoVenda(app, venda) {
  const itens = app.findRecordsByFilter("vendas_itens", "venda = {:v}", "", 0, 0, { v: venda.id });
  return {
    status: venda.getString("status"),
    forma_pagamento: venda.getString("forma_pagamento"),
    total: venda.getFloat("total"),
    comissao_total: venda.getFloat("comissao_total"),
    itens: Array.from(itens).map((i) => ({ produto: i.getString("produto_nome"), quantidade: i.getInt("quantidade"), preco: i.getFloat("preco_unitario") })),
  };
}

// ---------------------------------------------------------------- painéis
// Brasil sem horário de verão: São Paulo = UTC−3.
const OFFSET_SP = 3 * 3600000;
const DIA = 86400000;

function inicioDiaSP(ms) {
  return Math.floor((ms - OFFSET_SP) / DIA) * DIA + OFFSET_SP;
}
function inicioSemanaSP(ms) {
  const dia = inicioDiaSP(ms);
  const dow = new Date(dia).getUTCDay(); // 0 = domingo
  return dia - ((dow + 6) % 7) * DIA; // segunda-feira
}
function inicioMesSP(ms) {
  const d = new Date(ms - OFFSET_SP);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) + OFFSET_SP;
}
function inicioMesSeguinteSP(ms) {
  const d = new Date(ms - OFFSET_SP);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) + OFFSET_SP;
}
function dataPB(ms) {
  return new Date(ms).toISOString().replace("T", " ");
}
// "2026-10" → [início, fim) do mês em São Paulo
function mesCompetencia(comp) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(comp || ""));
  if (!m) return null;
  const ini = Date.UTC(parseInt(m[1], 10), parseInt(m[2], 10) - 1, 1) + OFFSET_SP;
  return [ini, inicioMesSeguinteSP(ini)];
}

function buscar(app, col, filtro, params) {
  return Array.from(app.findRecordsByFilter(col, filtro, "", 0, 0, params));
}

function somar(lista, fn) {
  let s = 0;
  for (const x of lista) s += fn(x);
  return arred(s);
}

// Faturamento (serviços finalizados + vendas fechadas) num intervalo.
function faturamento(app, empresaId, de, ate) {
  const p = { e: empresaId, de: dataPB(de), ate: dataPB(ate) };
  const carros = buscar(app, "fila_entradas", "empresa = {:e} && status = 'finalizado' && finalizado_em >= {:de} && finalizado_em < {:ate}", p);
  const vendas = buscar(app, "vendas", "empresa = {:e} && (status = 'fechada' || status = 'corrigida') && fechada_em >= {:de} && fechada_em < {:ate}", p);
  const servicos = somar(carros, (r) => r.getFloat("preco_servico"));
  const produtos = somar(vendas, (r) => r.getFloat("total"));
  return { carros: carros, vendas: vendas, servicos: servicos, produtos: produtos, total: arred(servicos + produtos) };
}

function nomesDeUsuarios(app, ids) {
  const nomes = {};
  for (const id of ids) {
    if (!id || nomes[id] !== undefined) continue;
    try {
      nomes[id] = app.findRecordById("usuarios", id).getString("nome");
    } catch (_) {
      nomes[id] = "";
    }
  }
  return nomes;
}

function painelDaEmpresa(app, empresa, de, ate) {
  const agora = Date.now();
  const f = faturamento(app, empresa.id, de, ate);
  const p = { e: empresa.id, de: dataPB(de), ate: dataPB(ate) };

  // Caixa
  const lanc = buscar(app, "lancamentos_caixa", "empresa = {:e} && cancelado = false && data >= {:de} && data < {:ate}", p);
  const entradas = somar(lanc.filter((l) => l.getString("tipo") === "entrada"), (l) => l.getFloat("valor"));
  const saidas = somar(lanc.filter((l) => l.getString("tipo") === "saida"), (l) => l.getFloat("valor"));
  const gastosPorCategoria = {};
  for (const l of lanc) {
    if (l.getString("tipo") !== "saida") continue;
    const c = l.getString("categoria") || "Outros";
    gastosPorCategoria[c] = arred((gastosPorCategoria[c] || 0) + l.getFloat("valor"));
  }

  // Formas de pagamento (vendas de produtos)
  const porForma = { cartao: 0, dinheiro: 0, pix: 0 };
  for (const v of f.vendas) porForma[v.getString("forma_pagamento")] = arred((porForma[v.getString("forma_pagamento")] || 0) + v.getFloat("total"));

  // Ranking por funcionário: vendas e carros lavados
  const rank = {};
  const linha = (id) => (rank[id] = rank[id] || { usuario: id, vendas_total: 0, vendas_qtd: 0, carros: 0 });
  for (const v of f.vendas) {
    const r = linha(v.getString("funcionario"));
    r.vendas_total = arred(r.vendas_total + v.getFloat("total"));
    r.vendas_qtd++;
  }
  for (const c of f.carros) if (c.getString("lavado_por")) linha(c.getString("lavado_por")).carros++;
  const nomes = nomesDeUsuarios(app, Object.keys(rank));
  const rankingFuncionarios = Object.values(rank)
    .map((r) => Object.assign(r, { nome: nomes[r.usuario] || "—" }))
    .sort((a, b) => b.vendas_total - a.vendas_total || b.carros - a.carros);

  // Ranking por produto
  const porProduto = {};
  for (const v of f.vendas) {
    for (const it of buscar(app, "vendas_itens", "venda = {:v}", { v: v.id })) {
      const nome = it.getString("produto_nome");
      const r = (porProduto[nome] = porProduto[nome] || { nome: nome, quantidade: 0, total: 0 });
      r.quantidade += it.getInt("quantidade");
      r.total = arred(r.total + it.getInt("quantidade") * it.getFloat("preco_unitario"));
    }
  }
  const rankingProdutos = Object.values(porProduto).sort((a, b) => b.total - a.total);

  // Estoque baixo
  const estoqueBaixo = buscar(app, "produtos", "empresa = {:e} && ativo = true && estoque <= estoque_minimo", { e: empresa.id })
    .map((r) => ({ id: r.id, nome: r.getString("nome"), estoque: r.getInt("estoque"), minimo: r.getInt("estoque_minimo") }));

  // Fila agora
  const estado = carregarFila(app, empresa);
  const filaAgora = {
    esperando: estado.espera.length,
    pendentes: estado.espera.filter((r) => r.getString("status") === "pendente").length,
    lavando: estado.ativos.filter((r) => r.getString("status") === "lavando").length,
    prontos: estado.ativos.filter((r) => r.getString("status") === "pronto").length,
    clientes_atrasados: estado.espera.filter((r) => minutosAtraso(r, empresa, agora) > 0).length,
  };

  // Atrasos da fila (equipe começou depois da previsão confirmada)
  const tol = empresa.getInt("tolerancia_min") || 10;
  const comecados = buscar(app, "fila_entradas", "empresa = {:e} && inicio_em >= {:de} && inicio_em < {:ate} && previsao_inicio != ''", p);
  const atrasos = [];
  for (const r of comecados) {
    const min = Math.round((dataMs(r, "inicio_em") - dataMs(r, "previsao_inicio")) / MIN);
    if (min >= tol) {
      atrasos.push({ id: r.id, minutos: min, previsto: r.getString("previsao_inicio"), inicio: r.getString("inicio_em"), reserva: r.getString("origem") === "reserva" });
    }
  }
  atrasos.sort((a, b) => b.minutos - a.minutos);

  // Metas (sempre hoje e mês atual)
  const metas = {};
  for (const m of buscar(app, "metas", "empresa = {:e}", { e: empresa.id })) metas[m.getString("periodo")] = m.getFloat("valor");
  const hoje = faturamento(app, empresa.id, inicioDiaSP(agora), inicioDiaSP(agora) + DIA);
  const mes = faturamento(app, empresa.id, inicioMesSP(agora), inicioMesSeguinteSP(agora));

  return {
    periodo: { de: new Date(de).toISOString(), ate: new Date(ate).toISOString() },
    carros_lavados: f.carros.length,
    faturamento: { servicos: f.servicos, produtos: f.produtos, total: f.total },
    caixa: { entradas: entradas, saidas: saidas, gastos_por_categoria: gastosPorCategoria },
    saldo: arred(f.total + entradas - saidas),
    por_forma_pagamento: porForma,
    ranking_funcionarios: rankingFuncionarios,
    ranking_produtos: rankingProdutos,
    estoque_baixo: estoqueBaixo,
    fila_agora: filaAgora,
    atrasos: { total: atrasos.length, media_min: atrasos.length ? Math.round(atrasos.reduce((s, a) => s + a.minutos, 0) / atrasos.length) : 0, lista: atrasos.slice(0, 20) },
    metas: {
      dia: metas.dia || 0, mes: metas.mes || 0,
      realizado_dia: hoje.total, realizado_mes: mes.total,
    },
  };
}

// Área de uma pessoa da equipe num mês: carros, vendas, comissão, bônus estimado e vales.
// Relatório / dashboard (patrão e gerente): séries por dia, horário de pico, serviços,
// tempos de espera e de lavagem, clientes, avaliações e comparação com o período anterior.
function relatorioDaEmpresa(app, empresa, de, ate) {
  const eid = empresa.id;
  const p = { e: eid, de: dataPB(de), ate: dataPB(ate) };
  const f = faturamento(app, eid, de, ate);
  const ant = faturamento(app, eid, de - (ate - de), de);
  const carrosAnt = ant.carros.length;

  // Por dia (dias de São Paulo)
  const dias = [];
  const idx = {};
  for (let t = inicioDiaSP(de); t < ate; t += DIA) {
    const d = new Date(t - OFFSET_SP);
    const chave = d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
    idx[chave] = dias.length;
    dias.push({ dia: chave, carros: 0, servicos: 0, produtos: 0, total: 0 });
  }
  const diaDe = (ms) => {
    const d = new Date(ms - OFFSET_SP);
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  };
  const horas = [];
  for (let h = 0; h < 24; h++) horas.push({ hora: h, carros: 0 });
  const semana = [0, 0, 0, 0, 0, 0, 0];
  const porServico = {};
  const nomesServico = {};
  let somaEspera = 0, nEspera = 0, somaLavagem = 0, nLavagem = 0;
  const porCliente = {};

  for (const c of f.carros) {
    const fim = dataMs(c, "finalizado_em");
    const ini = dataMs(c, "inicio_em");
    const i = idx[diaDe(fim)];
    if (i !== undefined) {
      dias[i].carros++;
      dias[i].servicos = arred(dias[i].servicos + c.getFloat("preco_servico"));
    }
    const ref = new Date((ini || fim) - OFFSET_SP);
    horas[ref.getUTCHours()].carros++;
    semana[ref.getUTCDay()]++;
    const sid = c.getString("servico");
    if (!(sid in nomesServico)) {
      try {
        nomesServico[sid] = app.findRecordById("servicos", sid).getString("nome");
      } catch (_) {
        nomesServico[sid] = "Serviço";
      }
    }
    const sv = (porServico[sid] = porServico[sid] || { nome: nomesServico[sid], quantidade: 0, total: 0 });
    sv.quantidade++;
    sv.total = arred(sv.total + c.getFloat("preco_servico"));
    // Espera: do pedido até começar a lavar (reservas não contam: o horário é combinado).
    if (ini && c.getString("origem") !== "reserva") {
      const criado = dataMs(c, "created");
      if (criado && ini > criado) {
        somaEspera += ini - criado;
        nEspera++;
      }
    }
    const pronto = dataMs(c, "pronto_em") || fim;
    if (ini && pronto > ini) {
      somaLavagem += pronto - ini;
      nLavagem++;
    }
    if (c.getString("cliente")) porCliente[c.getString("cliente")] = (porCliente[c.getString("cliente")] || 0) + 1;
  }
  for (const v of f.vendas) {
    const i = idx[diaDe(dataMs(v, "fechada_em"))];
    if (i !== undefined) dias[i].produtos = arred(dias[i].produtos + v.getFloat("total"));
  }
  for (const d of dias) d.total = arred(d.servicos + d.produtos);

  // Formas de pagamento (produtos)
  const porForma = { cartao: 0, dinheiro: 0, pix: 0 };
  for (const v of f.vendas) porForma[v.getString("forma_pagamento")] = arred((porForma[v.getString("forma_pagamento")] || 0) + v.getFloat("total"));

  // Equipe: carros e vendas por pessoa
  const rank = {};
  const linha = (id) => (rank[id] = rank[id] || { usuario: id, carros: 0, vendas_total: 0, vendas_qtd: 0 });
  for (const c of f.carros) if (c.getString("lavado_por")) linha(c.getString("lavado_por")).carros++;
  for (const v of f.vendas) {
    const r = linha(v.getString("funcionario"));
    r.vendas_total = arred(r.vendas_total + v.getFloat("total"));
    r.vendas_qtd++;
  }
  const nomes = nomesDeUsuarios(app, Object.keys(rank));
  const equipe = Object.values(rank)
    .map((r) => Object.assign(r, { nome: nomes[r.usuario] || "—" }))
    .sort((a, b) => b.carros - a.carros || b.vendas_total - a.vendas_total);

  // Produtos mais vendidos
  const porProduto = {};
  for (const v of f.vendas) {
    for (const it of buscar(app, "vendas_itens", "venda = {:v}", { v: v.id })) {
      const nome = it.getString("produto_nome");
      const r = (porProduto[nome] = porProduto[nome] || { nome: nome, quantidade: 0, total: 0 });
      r.quantidade += it.getInt("quantidade");
      r.total = arred(r.total + it.getInt("quantidade") * it.getFloat("preco_unitario"));
    }
  }

  // Fila: o que entrou no período e como terminou
  const entradas = buscar(app, "fila_entradas", "empresa = {:e} && created >= {:de} && created < {:ate}", p);
  const fila = { total: entradas.length, app: 0, balcao: 0, reserva: 0, cancelados: 0, recusados: 0, finalizados: 0 };
  for (const r of entradas) {
    const o = r.getString("origem");
    if (o in fila) fila[o]++;
    const st = r.getString("status");
    if (st === "cancelado" || st === "substituido") fila.cancelados++;
    if (st === "recusado") fila.recusados++;
    if (st === "finalizado") fila.finalizados++;
  }

  // Clientes
  const novos = buscar(app, "vinculos", "empresa = {:e} && papel = 'cliente' && created >= {:de} && created < {:ate}", p).length;
  const atendidos = Object.keys(porCliente).length;
  const recorrentes = Object.values(porCliente).filter((n) => n >= 2).length;

  // Avaliações
  const avs = buscar(app, "avaliacoes", "empresa = {:e} && created >= {:de} && created < {:ate}", p);
  const media = (c) => (avs.length ? Math.round((avs.reduce((s, r) => s + r.getInt(c), 0) / avs.length) * 10) / 10 : 0);
  const notas = { funcionario: media("nota_funcionario"), atendimento: media("nota_atendimento"), ambiente: media("nota_ambiente") };

  // Caixa
  const lanc = buscar(app, "lancamentos_caixa", "empresa = {:e} && cancelado = false && data >= {:de} && data < {:ate}", p);
  const entradasCaixa = somar(lanc.filter((l) => l.getString("tipo") === "entrada"), (l) => l.getFloat("valor"));
  const saidasCaixa = somar(lanc.filter((l) => l.getString("tipo") === "saida"), (l) => l.getFloat("valor"));

  return {
    periodo: { de: new Date(de).toISOString(), ate: new Date(ate).toISOString() },
    resumo: {
      carros: f.carros.length,
      servicos: f.servicos,
      produtos: f.produtos,
      total: f.total,
      ticket_medio: f.carros.length ? arred(f.total / f.carros.length) : 0,
      espera_media_min: nEspera ? Math.round(somaEspera / nEspera / MIN) : 0,
      lavagem_media_min: nLavagem ? Math.round(somaLavagem / nLavagem / MIN) : 0,
    },
    anterior: { carros: carrosAnt, servicos: ant.servicos, produtos: ant.produtos, total: ant.total, ticket_medio: carrosAnt ? arred(ant.total / carrosAnt) : 0 },
    dias: dias,
    horas: horas,
    dias_semana: semana,
    servicos: Object.values(porServico).sort((a, b) => b.quantidade - a.quantidade),
    produtos: Object.values(porProduto).sort((a, b) => b.total - a.total),
    por_forma_pagamento: porForma,
    equipe: equipe,
    fila: fila,
    clientes: { novos: novos, atendidos: atendidos, recorrentes: recorrentes },
    avaliacoes: { total: avs.length, notas: notas, geral: avs.length ? Math.round(((notas.funcionario + notas.atendimento + notas.ambiente) / 3) * 10) / 10 : 0 },
    caixa: { entradas: entradasCaixa, saidas: saidasCaixa, saldo: arred(f.total + entradasCaixa - saidasCaixa) },
    por_tipo: porTipoNoPeriodo(f.carros),
    fidelizacao: fidelizacaoNoPeriodo(app, eid, de, ate, f.carros),
  };
}

// Carros e faturamento de serviço por tipo/tamanho do carro ("Padrão" = sem tipo).
function porTipoNoPeriodo(carros) {
  const m = {};
  for (const c of carros) {
    const nome = c.getString("tipo_veiculo_nome") || "Padrão";
    const x = (m[nome] = m[nome] || { nome: nome, carros: 0, total: 0 });
    x.carros++;
    x.total = arred(x.total + c.getFloat("preco_servico"));
  }
  return Object.keys(m).map((k) => m[k]).sort((a, b) => b.carros - a.carros);
}

// Planos, fidelidade, orçamentos, pedidos de horário e clientes sumidos no período.
function fidelizacaoNoPeriodo(app, eid, de, ate, carros) {
  const p = { e: eid, de: dataPB(de), ate: dataPB(ate) };
  const ativadas = buscar(app, "assinaturas", "empresa = {:e} && inicio >= {:de} && inicio < {:ate} && (status = 'ativa' || status = 'cancelada')", p);
  const ativasAgora = buscar(app, "assinaturas", "empresa = {:e} && status = 'ativa' && fim > {:a}", { e: eid, a: dataPB(Date.now()) });
  let lavagensPlano = 0, premios = 0, valorPlanoNaFila = 0;
  for (const c of carros) {
    if (c.getString("assinatura")) {
      lavagensPlano++;
      valorPlanoNaFila += c.getFloat("preco_tabela");
    }
    if (c.getBool("premio_fidelidade")) premios++;
  }
  const orcs = buscar(app, "orcamentos", "empresa = {:e} && created >= {:de} && created < {:ate}", p);
  const ags = buscar(app, "agendamentos", "empresa = {:e} && created >= {:de} && created < {:ate}", p);
  // Clientes que não voltam há 30+ dias (com pelo menos 1 lavagem).
  const corte = Date.now() - 30 * DIA;
  const ultima = {};
  for (const c of buscar(app, "fila_entradas", "empresa = {:e} && status = 'finalizado' && cliente != ''", { e: eid })) {
    const ms = dataMs(c, "finalizado_em");
    const k = c.getString("cliente");
    if (!ultima[k] || ms > ultima[k]) ultima[k] = ms;
  }
  const sumidos = Object.keys(ultima).filter((k) => ultima[k] < corte).length;
  return {
    planos_vendidos: ativadas.length,
    planos_valor: arred(somar(ativadas, (a) => a.getFloat("valor_pago"))),
    planos_ativos: ativasAgora.length,
    lavagens_plano: lavagensPlano,
    lavagens_plano_valor: arred(valorPlanoNaFila),
    premios_usados: premios,
    orcamentos_pedidos: orcs.length,
    orcamentos_aceitos: orcs.filter((o) => o.getString("status") === "aceito").length,
    orcamentos_valor_aceito: arred(somar(orcs.filter((o) => o.getString("status") === "aceito"), (o) => o.getFloat("valor"))),
    agendamentos_pedidos: ags.length,
    agendamentos_confirmados: ags.filter((a) => a.getString("status") === "confirmado").length,
    clientes_sumidos: sumidos,
  };
}

function areaDoFuncionario(app, empresa, usuarioId, mesIni, mesFim) {
  const agora = Date.now();
  const contar = (de, ate) =>
    buscar(app, "fila_entradas", "empresa = {:e} && lavado_por = {:u} && status = 'finalizado' && finalizado_em >= {:de} && finalizado_em < {:ate}",
      { e: empresa.id, u: usuarioId, de: dataPB(de), ate: dataPB(ate) }).length;
  const vendas = buscar(app, "vendas", "empresa = {:e} && funcionario = {:u} && (status = 'fechada' || status = 'corrigida') && fechada_em >= {:de} && fechada_em < {:ate}",
    { e: empresa.id, u: usuarioId, de: dataPB(mesIni), ate: dataPB(mesFim) });
  const carrosMes = contar(mesIni, mesFim);
  let regra = null;
  try {
    regra = app.findFirstRecordByData("regras_bonus", "empresa", empresa.id);
  } catch (_) {}
  const porCarro = regra && regra.getBool("ativo") ? regra.getFloat("valor_por_carro") : 0;
  const comissao = somar(vendas, (v) => v.getFloat("comissao_total"));
  const vales = buscar(app, "vales", "empresa = {:e} && funcionario = {:u} && cancelado = false && data >= {:de} && data < {:ate}",
    { e: empresa.id, u: usuarioId, de: dataPB(mesIni), ate: dataPB(mesFim) });
  const bonusCarros = arred(carrosMes * porCarro);
  const totalVales = somar(vales, (v) => v.getFloat("valor"));
  return {
    usuario: usuarioId,
    mes: { de: new Date(mesIni).toISOString(), ate: new Date(mesFim).toISOString() },
    carros: {
      hoje: contar(inicioDiaSP(agora), inicioDiaSP(agora) + DIA),
      semana: contar(inicioSemanaSP(agora), inicioDiaSP(agora) + DIA),
      mes: carrosMes,
    },
    vendas: { quantidade: vendas.length, total: somar(vendas, (v) => v.getFloat("total")), comissao: comissao },
    bonus: { valor_por_carro: porCarro, por_carros: bonusCarros, comissao: comissao, estimado: arred(bonusCarros + comissao) },
    vales: { quantidade: vales.length, total: totalVales },
    saldo_estimado: arred(bonusCarros + comissao - totalVales),
  };
}

// ------------------------------------------------------------------ avisos
const TEXTOS_PADRAO = {
  confirmada: "Sua vez no {empresa} foi confirmada! Previsão de início: {hora}.",
  aviso_vez: "Faltam {minutos} minutos para a sua vez no {empresa}. Se quiser, já pode vir, temos café esperando!",
  pronto: "Seu carro está pronto no {empresa}. Pode vir buscar!",
  avaliacao: "Como foi sua lavagem no {empresa}? Toque para avaliar.",
};

// "21/10 14:30" no horário de São Paulo.
function FMT_DATA_HORA_SP(ms) {
  const d = new Date(ms - OFFSET_SP);
  const p2 = (n) => String(n).padStart(2, "0");
  return p2(d.getUTCDate()) + "/" + p2(d.getUTCMonth() + 1) + " " + p2(d.getUTCHours()) + ":" + p2(d.getUTCMinutes());
}
const FMT_HORA_SP = (ms) => {
  const d = new Date(ms - OFFSET_SP);
  return String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0");
};

function textoDoAviso(empresa, chave, vars) {
  let textos = {};
  try {
    textos = JSON.parse(empresa.getString("textos_aviso") || "{}") || {};
  } catch (_) {}
  let t = String(textos[chave] || TEXTOS_PADRAO[chave] || "");
  const valores = Object.assign({ empresa: empresa.getString("nome"), minutos: String(empresa.getInt("aviso_min") || 15) }, vars || {});
  for (const k of Object.keys(valores)) t = t.split("{" + k + "}").join(valores[k]);
  return t;
}

// Par de chaves VAPID do servidor (gera na primeira vez).
function chavesPush(app) {
  try {
    const r = app.findFirstRecordByFilter("push_chaves", "id != ''");
    return { publica: r.getString("publica"), privada: r.getString("privada") };
  } catch (_) {}
  const nova = $lr.gerarChavesVapid();
  if (nova.erro) throw new Error(nova.erro);
  const r = new Record(app.findCollectionByNameOrId("push_chaves"));
  r.set("publica", nova.publica);
  r.set("privada", nova.privada);
  app.save(r);
  return { publica: nova.publica, privada: nova.privada };
}

// Manda a notificação para todos os aparelhos do usuário. Nunca lança erro.
// Inscrições expiradas (404/410) são apagadas.
function notificarUsuario(app, usuarioId, msg) {
  let enviados = 0;
  try {
    const inscricoes = app.findRecordsByFilter("push_inscricoes", "usuario = {:u}", "", 20, 0, { u: usuarioId });
    if (!inscricoes.length) return 0;
    const ch = chavesPush(app);
    const payload = JSON.stringify({ title: msg.titulo, body: msg.texto, url: msg.url || "/", tag: msg.tag || "" });
    for (const i of inscricoes) {
      const sub = JSON.stringify({ endpoint: i.getString("endpoint"), keys: { p256dh: i.getString("p256dh"), auth: i.getString("auth") } });
      const r = $lr.enviarPush(sub, payload, ch.publica, ch.privada, "mailto:contato@dnmltda.com.br", 3600);
      if (r.status >= 200 && r.status < 300) enviados++;
      else if (r.status === 404 || r.status === 410) app.delete(i);
      else console.log("[push] falhou", r.status, r.erro);
    }
  } catch (err) {
    console.log("[push] erro", err);
  }
  return enviados;
}

// Aviso de uma entrada da fila para o cliente dela (só uma vez por tipo).
//   tipo: confirmada | aviso_vez | pronto | avaliacao
function notificarEntrada(app, entrada, tipo, extra) {
  const cliente = entrada.getString("cliente");
  if (!cliente) return 0;
  const campo = { confirmada: "push_confirmado_em", aviso_vez: "push_aviso_em", pronto: "push_pronto_em", avaliacao: "push_avaliacao_em" }[tipo];
  if (!campo) return 0;
  if (entrada.getString(campo) && !(extra && extra.repetir)) return 0;
  let empresa;
  try {
    empresa = app.findRecordById("empresas", entrada.getString("empresa"));
  } catch (_) {
    return 0;
  }
  const slug = empresa.getString("slug");
  const prev = dataMs(entrada, "previsao_inicio");
  const titulos = { confirmada: "Vez confirmada ✅", aviso_vez: "Já pode vir! 🚗", pronto: "Carro pronto ✨", avaliacao: "Como foi sua lavagem?" };
  const enviados = notificarUsuario(app, cliente, {
    titulo: titulos[tipo] + " · " + empresa.getString("nome"),
    texto: textoDoAviso(empresa, tipo, { hora: prev ? FMT_HORA_SP(prev) : "" }),
    url: tipo === "avaliacao" ? "/" + slug + "/avaliar/" + entrada.id : "/" + slug,
    tag: tipo + "-" + entrada.id,
  });
  try {
    entrada.set(campo, agoraISO());
    app.unsafeWithoutHooks().save(entrada);
  } catch (err) {
    console.log("[push] não marcou", campo, err);
  }
  return enviados;
}

// ------------------------------------------------------------- câmeras
const TIPOS_CAMERA = ["app_fabricante", "imagem", "hls", "demonstracao"];
const PASSE_CAMERA_S = 600;

// Segredo do servidor guardado no banco (gera na primeira vez).
function segredoServidor(app, nome) {
  try {
    return app.findFirstRecordByData("servidor_segredos", "nome", nome).getString("valor");
  } catch (_) {}
  const r = new Record(app.findCollectionByNameOrId("servidor_segredos"));
  r.set("nome", nome);
  r.set("valor", $security.randomString(64));
  app.save(r);
  return r.getString("valor");
}

// Em produção o gateway precisa ser HTTPS e público (túnel). Endereços internos
// (localhost, 10.x, 192.168.x…) só com LR_CAMERAS_LOCAL=1 (testes e desenvolvimento).
function enderecoGatewayPermitido(url) {
  const m = /^(https?):\/\/(\[[^\]]+\]|[^\/:?#@]+)(:\d+)?(\/[^?#]*)?$/i.exec(String(url || ""));
  if (!m) return "Endereço do gateway inválido. Use algo como https://cameras.seudominio.com.br";
  if ($os.getenv("LR_CAMERAS_LOCAL") === "1") return "";
  if (m[1].toLowerCase() !== "https") return "Use um endereço https:// para o gateway (ex.: túnel da Cloudflare).";
  const host = m[2].toLowerCase().replace(/^\[|\]$/g, "");
  const interno =
    host === "localhost" || /\.localhost$/.test(host) || /\.local$/.test(host) || /\.internal$/.test(host) ||
    /^(127|10|0)\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    host.indexOf(":") >= 0 || /^\d+$/.test(host);
  if (interno) return "Use o endereço público do túnel (https://…), não o endereço interno da rede. Nunca abra a porta do DVR.";
  return "";
}

// Caminho dentro do gateway: sem "..", sem barra inicial, sem outro endereço.
function caminhoSeguro(c) {
  c = String(c || "");
  return !(c.indexOf("..") >= 0 || c.indexOf("\\") >= 0 || c.indexOf("://") >= 0 || /^\//.test(c) || /[\r\n]/.test(c));
}

function validarCamera(r) {
  const tipo = r.getString("tipo_integracao");
  if (TIPOS_CAMERA.indexOf(tipo) < 0) throw new BadRequestError("Escolha o tipo da câmera.");
  if (r.getString("nome").trim().length < 2) throw new BadRequestError("Dê um nome para a câmera (ex.: Box 1).");
  if (tipo === "app_fabricante") {
    if (!/^https:\/\//i.test(r.getString("link_app"))) throw new BadRequestError("Cole o link https:// do app ou da nuvem do fabricante.");
    return;
  }
  if (tipo === "demonstracao") return;
  const erro = enderecoGatewayPermitido(r.getString("endereco_stream"));
  if (erro) throw new BadRequestError(erro);
  const caminho = r.getString("caminho").replace(/^\/+/, "");
  r.set("caminho", caminho);
  if (!caminho) throw new BadRequestError(tipo === "hls" ? "Informe o caminho do vídeo (ex.: box1/index.m3u8)." : "Informe o caminho da imagem (ex.: api/frame.jpeg?src=box1).");
  if (!caminhoSeguro(caminho.split("?")[0])) throw new BadRequestError("Caminho inválido.");
}

function escaparXml(t) {
  return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Quadro da câmera de demonstração: relógio de São Paulo e um carro andando.
function quadroDemonstracao(nome, agora) {
  const d = new Date(agora - OFFSET_SP);
  const p2 = (n) => (n < 10 ? "0" : "") + n;
  const hora = p2(d.getUTCHours()) + ":" + p2(d.getUTCMinutes()) + ":" + p2(d.getUTCSeconds());
  const data = p2(d.getUTCDate()) + "/" + p2(d.getUTCMonth() + 1) + "/" + d.getUTCFullYear();
  const x = 40 + ((d.getUTCSeconds() * 1000 + (agora % 1000)) / 60000) * 460;
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">' +
    '<rect width="640" height="360" fill="#1d2a33"/>' +
    '<rect y="250" width="640" height="110" fill="#2c3a44"/>' +
    '<g fill="#3e5260"><rect x="0" y="296" width="640" height="4"/></g>' +
    '<g transform="translate(' + x.toFixed(0) + ',190)">' +
    '<rect x="0" y="22" width="140" height="40" rx="10" fill="#0e7490"/>' +
    '<rect x="26" y="0" width="80" height="34" rx="10" fill="#0e7490"/>' +
    '<rect x="36" y="6" width="28" height="20" rx="4" fill="#a5d8e6"/><rect x="70" y="6" width="28" height="20" rx="4" fill="#a5d8e6"/>' +
    '<circle cx="32" cy="62" r="14" fill="#111"/><circle cx="108" cy="62" r="14" fill="#111"/></g>' +
    '<rect x="16" y="16" width="220" height="34" rx="6" fill="rgba(0,0,0,.55)"/>' +
    '<circle cx="34" cy="33" r="7" fill="#e5484d"/>' +
    '<text x="50" y="39" font-family="sans-serif" font-size="17" font-weight="700" fill="#fff">AO VIVO · DEMONSTRAÇÃO</text>' +
    '<text x="624" y="40" text-anchor="end" font-family="monospace" font-size="22" fill="#fff">' + data + " " + hora + "</text>" +
    '<text x="16" y="340" font-family="sans-serif" font-size="20" font-weight="700" fill="#fff">' + escaparXml(nome) + "</text>" +
    "</svg>"
  );
}

// ---------------------------------------------------- sensor de movimento
const SENSOR_SEM_SINAL_MS = 5 * 60000;
const CAMPOS_SENSOR = ["chave_sensor", "ultimo_movimento_em", "ultimo_sinal_em", "alerta_parado_em", "alerta_desligado_em", "sensor_desde_em"];

function minutosDoTexto(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ""));
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
}

// Horário de funcionamento de hoje (São Paulo). null = horário não configurado.
//   { aberto: bool, abriuEm: ms }
function funcionamentoAgora(empresa, agora) {
  let h = null;
  try {
    h = JSON.parse(empresa.getString("horario_funcionamento") || "null");
  } catch (_) {}
  if (!h || h.length !== 7) return null;
  const d = new Date(agora - OFFSET_SP);
  const dia = h[d.getUTCDay()];
  const abre = dia && dia.aberto ? minutosDoTexto(dia.abre) : null;
  const fecha = dia && dia.aberto ? minutosDoTexto(dia.fecha) : null;
  if (abre === null || fecha === null) return { aberto: false, abriuEm: 0 };
  const agoraMin = d.getUTCHours() * 60 + d.getUTCMinutes();
  return { aberto: agoraMin >= abre && agoraMin < fecha, abriuEm: inicioDiaSP(agora) + abre * 60000 };
}

function eventoCamera(app, cam, tipo, minutos) {
  try {
    const r = new Record(app.findCollectionByNameOrId("camera_eventos"));
    r.set("empresa", cam.getString("empresa"));
    r.set("camera", cam.id);
    r.set("tipo", tipo);
    if (minutos) r.set("minutos", minutos);
    app.save(r);
  } catch (err) {
    console.log("[sensor] evento não gravado", cam.id, err);
  }
}

function avisarPatroes(app, empresa, msg) {
  const patroes = app.findRecordsByFilter("vinculos", "empresa = {:e} && papel = 'patrao' && ativo = true", "", 10, 0, { e: empresa.id });
  for (const v of patroes) notificarUsuario(app, v.getString("usuario"), msg);
}

// Sinal vindo do DVR/gateway. tipo: "movimento" ou "sinal".
function registrarSensor(app, cam, tipo, agora) {
  const iso = new Date(agora).toISOString().replace("T", " ");
  const sinalAntes = dataMs(cam, "ultimo_sinal_em");
  const estavaDesligado = dataMs(cam, "alerta_desligado_em") > sinalAntes && sinalAntes > 0;
  if (!sinalAntes || estavaDesligado) cam.set("sensor_desde_em", iso);
  cam.set("ultimo_sinal_em", iso);
  if (tipo === "movimento") {
    // Um registro por "período" de movimento (não um por segundo).
    if (agora - dataMs(cam, "ultimo_movimento_em") > 60000) eventoCamera(app, cam, "movimento");
    cam.set("ultimo_movimento_em", iso);
  }
  app.unsafeWithoutHooks().save(cam);
  if (estavaDesligado) {
    eventoCamera(app, cam, "religado");
    try {
      const empresa = app.findRecordById("empresas", cam.getString("empresa"));
      avisarPatroes(app, empresa, {
        titulo: "Sensor religado · " + cam.getString("nome"),
        texto: "O sensor de movimento da câmera voltou a funcionar.",
        url: "/" + empresa.getString("slug") + "/cameras",
        tag: "sensor-" + cam.id,
      });
    } catch (_) {}
  }
}

// Roda a cada minuto. Só alerta no horário de funcionamento e só para câmeras
// que já mandaram algum sinal (câmera sem detecção de movimento = não monitora).
function verificarSensores(app, agora) {
  const alertas = [];
  // Câmera de demonstração: o "sensor" é simulado e está sempre ligado.
  const demos = app.findRecordsByFilter("cameras", "ativo = true && monitorar_movimento = true && tipo_integracao = 'demonstracao'", "", 0, 0);
  for (const d of demos) {
    if (!dataMs(d, "sensor_desde_em")) d.set("sensor_desde_em", new Date(agora).toISOString().replace("T", " "));
    d.set("ultimo_sinal_em", new Date(agora).toISOString().replace("T", " "));
    app.unsafeWithoutHooks().save(d);
  }
  const cams = app.findRecordsByFilter("cameras", "ativo = true && monitorar_movimento = true && ultimo_sinal_em != ''", "", 0, 0);
  const empresas = {};
  for (const cam of cams) {
    try {
      const eid = cam.getString("empresa");
      if (!empresas[eid]) empresas[eid] = app.findRecordById("empresas", eid);
      const empresa = empresas[eid];
      if (!empresa.getBool("ativo")) continue;
      const func = funcionamentoAgora(empresa, agora);
      if (!func || !func.aberto) continue;
      const slug = empresa.getString("slug");
      const nome = cam.getString("nome");
      const sinal = dataMs(cam, "ultimo_sinal_em");
      const iso = new Date(agora).toISOString().replace("T", " ");

      if (agora - sinal > SENSOR_SEM_SINAL_MS) {
        if (dataMs(cam, "alerta_desligado_em") < sinal) {
          cam.set("alerta_desligado_em", iso);
          app.unsafeWithoutHooks().save(cam);
          eventoCamera(app, cam, "desligado");
          avisarPatroes(app, empresa, {
            titulo: "Sensor sem sinal · " + nome,
            texto: "O sensor de movimento parou de responder. Confira se o gateway e o DVR estão ligados.",
            url: "/" + slug + "/cameras",
            tag: "sensor-" + cam.id,
          });
          alertas.push({ camera: cam.id, tipo: "desligado" });
        }
        continue;
      }

      const limite = (cam.getInt("sem_movimento_min") || 10) * 60000;
      const desde = Math.max(dataMs(cam, "ultimo_movimento_em"), dataMs(cam, "sensor_desde_em"), func.abriuEm);
      if (agora - desde >= limite && dataMs(cam, "alerta_parado_em") < desde) {
        const minutos = Math.floor((agora - desde) / 60000);
        cam.set("alerta_parado_em", iso);
        app.unsafeWithoutHooks().save(cam);
        eventoCamera(app, cam, "parado", minutos);
        avisarPatroes(app, empresa, {
          titulo: "Sem movimento · " + nome,
          texto: "Ninguém se mexeu na área da câmera " + nome + " nos últimos " + minutos + " minutos.",
          url: "/" + slug + "/cameras",
          tag: "parado-" + cam.id,
        });
        alertas.push({ camera: cam.id, tipo: "parado", minutos: minutos });
      }
    } catch (err) {
      console.log("[sensor] erro", cam.id, err);
    }
  }
  return alertas;
}

// Histórico de um cliente numa empresa. comValores=false para o próprio cliente
// (sem dinheiro); true para o dono ou quem ele liberou (lista de clientes).
function historicoCliente(app, empresaId, clienteId, vinculo, comValores) {
  const visitas = Array.from(app.findRecordsByFilter(
    "fila_entradas", "empresa = {:e} && cliente = {:c} && status = 'finalizado'",
    "-finalizado_em", 0, 0, { e: empresaId, c: clienteId },
  ));
  const nomeServico = {};
  const servicoDe = (id) => {
    if (!(id in nomeServico)) {
      try {
        nomeServico[id] = app.findRecordById("servicos", id).getString("nome");
      } catch (_) {
        nomeServico[id] = "Serviço";
      }
    }
    return nomeServico[id];
  };
  const porServico = {};
  const porProduto = {};
  const lista = [];
  let gastoServicos = 0;
  let gastoProdutos = 0;
  for (let i = 0; i < visitas.length; i++) {
    const v = visitas[i];
    const servico = servicoDe(v.getString("servico"));
    porServico[servico] = (porServico[servico] || 0) + 1;
    gastoServicos += v.getFloat("preco_servico");
    // Produtos: só o que foi vendido de verdade (venda fechada ligada a esta lavagem).
    const produtos = {};
    let totalProdutos = 0;
    const vendas = app.findRecordsByFilter("vendas", "entrada = {:v} && (status = 'fechada' || status = 'corrigida')", "", 0, 0, { v: v.id });
    for (const venda of vendas) {
      totalProdutos += venda.getFloat("total");
      for (const it of app.findRecordsByFilter("vendas_itens", "venda = {:v}", "", 0, 0, { v: venda.id })) {
        const nome = it.getString("produto_nome");
        produtos[nome] = (produtos[nome] || 0) + it.getInt("quantidade");
        porProduto[nome] = (porProduto[nome] || 0) + it.getInt("quantidade");
      }
    }
    gastoProdutos += totalProdutos;
    if (i < 60) {
      const item = {
        id: v.id,
        data: v.getString("finalizado_em"),
        servico: servico,
        produtos: Object.keys(produtos).map((n) => ({ nome: n, quantidade: produtos[n] })),
      };
      if (comValores) item.valor = arred(v.getFloat("preco_servico") + totalProdutos);
      lista.push(item);
    }
  }
  const ordenar = (obj, campo) => Object.keys(obj).map((n) => ({ nome: n, [campo]: obj[n] })).sort((a, b) => b[campo] - a[campo]);
  const r = {
    cliente_desde: vinculo.getString("created"),
    total_visitas: visitas.length,
    ultima_visita: visitas.length ? visitas[0].getString("finalizado_em") : "",
    por_servico: ordenar(porServico, "vezes"),
    produtos: ordenar(porProduto, "quantidade"),
    visitas: lista,
  };
  if (comValores) r.gasto = { servicos: arred(gastoServicos), produtos: arred(gastoProdutos), total: arred(gastoServicos + gastoProdutos) };
  return r;
}

// Lista de clientes da empresa com visitas, última visita e gasto (dono ou liberado).
function listaClientes(app, empresaId) {
  const vinculos = Array.from(app.findRecordsByFilter("vinculos", "empresa = {:e} && papel = 'cliente'", "", 0, 0, { e: empresaId }));
  const porCliente = {};
  const visitas = Array.from(app.findRecordsByFilter("fila_entradas", "empresa = {:e} && status = 'finalizado' && cliente != ''", "", 0, 0, { e: empresaId }));
  const clienteDaEntrada = {};
  for (const v of visitas) {
    const c = v.getString("cliente");
    clienteDaEntrada[v.id] = c;
    const r = (porCliente[c] = porCliente[c] || { visitas: 0, ultima: 0, gasto: 0 });
    r.visitas++;
    r.ultima = Math.max(r.ultima, dataMs(v, "finalizado_em"));
    r.gasto += v.getFloat("preco_servico");
  }
  const vendas = app.findRecordsByFilter("vendas", "empresa = {:e} && entrada != '' && (status = 'fechada' || status = 'corrigida')", "", 0, 0, { e: empresaId });
  for (const v of vendas) {
    const c = clienteDaEntrada[v.getString("entrada")];
    if (c && porCliente[c]) porCliente[c].gasto += v.getFloat("total");
  }
  const lista = [];
  for (const vin of vinculos) {
    let u;
    try {
      u = app.findRecordById("usuarios", vin.getString("usuario"));
    } catch (_) {
      continue;
    }
    const a = porCliente[u.id] || { visitas: 0, ultima: 0, gasto: 0 };
    lista.push({
      usuario: u.id,
      nome: u.getString("nome"),
      celular: u.getString("celular"),
      aceita_promocoes: u.getBool("aceite_marketing"),
      email: u.getString("contato_email"),
      rede_social: u.getString("rede_social"),
      ativo: vin.getBool("ativo"),
      cliente_desde: vin.getString("created"),
      visitas: a.visitas,
      ultima_visita: a.ultima ? new Date(a.ultima).toISOString() : "",
      gasto_total: arred(a.gasto),
    });
  }
  lista.sort((x, y) => (y.ultima_visita || "").localeCompare(x.ultima_visita || "") || y.visitas - x.visitas || x.nome.localeCompare(y.nome));
  return lista;
}

// ------------------------------------------------- tipos de veículo e preço
// Cada empresa cria os tipos (ex.: Pequeno, Grande/SUV, Moto, Motorista de app, Convênio).
// "restrito" = só a equipe escolhe (o cliente não pode se colocar como Uber/convênio).
function tiposVeiculo(empresa) {
  try {
    const t = JSON.parse(empresa.getString("tipos_veiculo") || "[]");
    return Array.isArray(t) ? t : [];
  } catch (_) {
    return [];
  }
}
function acharTipo(empresa, id) {
  if (!id) return null;
  return tiposVeiculo(empresa).find((t) => t.id === id) || null;
}
function precoDoServico(servico, tipoId) {
  if (tipoId) {
    try {
      const p = JSON.parse(servico.getString("precos_tipo") || "{}");
      if (p && typeof p[tipoId] === "number" && p[tipoId] >= 0) return p[tipoId];
    } catch (_) {}
  }
  return servico.getFloat("preco");
}
const VALES_TIPO = ["pequeno", "medio", "grande", "moto", "caminhao", "transporte", "app"];
// Tipo do carro do cliente nesta empresa, sem o cliente escolher nada:
//  1. o que a equipe/dono já definiu para este carro;  2. o porte do cadastro do carro.
// Motorista de app NÃO entra sozinho (segurança, pedido do Diego): a 1ª lavagem de cada carro sai
// pelo preço normal, a equipe confere na hora e o dono aprova o carro; daí vale pelo item 1.
function tipoDoCarro(empresa, vinculo, veiculo) {
  try {
    const mapa = JSON.parse(vinculo.getString("tipos_veiculos") || "{}");
    const daEquipe = mapa && acharTipo(empresa, mapa[veiculo.id]);
    if (daEquipe) return daEquipe.id;
  } catch (_) {}
  const tipos = tiposVeiculo(empresa);
  const porVale = (v) => tipos.find((t) => t.vale === v);
  const porte = porteNaEmpresa(empresa, veiculo);
  if (porte && porVale(porte)) return porVale(porte).id;
  // Caminhão ou transporte sem preço próprio neste lava rápido: cobra como carro grande.
  const reserva = require(`${__hooks}/modelos.js`).PORTE_RESERVA[porte];
  if (reserva && porVale(reserva)) return porVale(reserva).id;
  return "";
}
// Tamanho do carro neste lava rápido: a tabela dele (ajustes do dono) > tamanho do cadastro.
function porteNaEmpresa(empresa, veiculo) {
  const modelos = require(`${__hooks}/modelos.js`);
  const achado = modelos.acharModelo(veiculo.getString("modelo"), modelos.listaDaEmpresa(empresa));
  return achado ? achado.porte : veiculo.getString("porte");
}
// Grava tipo + preço na entrada. tipoId inválido → sem tipo (preço normal).
function aplicarTipo(entrada, servico, empresa, tipoId) {
  const t = acharTipo(empresa, tipoId);
  entrada.set("tipo_veiculo", t ? t.id : "");
  entrada.set("tipo_veiculo_nome", t ? t.nome : "");
  entrada.set("preco_servico", precoDoServico(servico, t ? t.id : ""));
}
// Quem pode deixar um "cobrar como" gravado para um carro (privilégio do cliente): dono ou gerente.
// Motorista de app: só o dono.
function podeDefinirPrecoDoCarro(app, usuarioId, empresaId, tipoNovo, tipoAtual) {
  const v = vinculoEquipe(app, usuarioId, empresaId);
  if (!v) return "Só o dono ou o gerente definem como cobrar um carro.";
  const papel = v.getString("papel");
  if (papel !== "patrao" && papel !== "gerente") return "Só o dono ou o gerente deixam gravado como cobrar este carro. Nesta lavagem você pode mudar.";
  if (papel !== "patrao" && ((tipoNovo && tipoNovo.vale === "app") || (tipoAtual && tipoAtual.vale === "app"))) {
    return "Motorista de app: o desconto vale nesta lavagem. Para as próximas vezes, quem aprova o carro é o dono.";
  }
  return "";
}
// Avisa (push) quem tem um destes papéis na empresa. Ex.: ["patrao","gerente"].
// Funcionário só recebe se for responsável pela fila (quando "responsavel" está na lista).
function avisarEquipe(app, empresaId, papeis, msg) {
  const vs = app.findRecordsByFilter("vinculos", "empresa = {:e} && ativo = true", "", 200, 0, { e: empresaId });
  for (const v of vs) {
    const p = v.getString("papel");
    const ok = papeis.indexOf(p) >= 0 || (p === "funcionario" && v.getBool("responsavel_fila") && papeis.indexOf("responsavel") >= 0);
    if (ok) notificarUsuario(app, v.getString("usuario"), msg);
  }
}

// ------------------------------------------------------------ planos e fidelidade
// Plano ativo do cliente para este carro hoje (ou null). Vencido = fim < agora.
function assinaturaDoCarro(app, empresaId, clienteId, veiculoId) {
  const agora = new Date().toISOString().replace("T", " ");
  const l = app.findRecordsByFilter(
    "assinaturas", "empresa = {:e} && cliente = {:c} && veiculo = {:v} && status = 'ativa' && fim > {:a}",
    "fim", 10, 0, { e: empresaId, c: clienteId, v: veiculoId, a: agora },
  );
  for (const a of l) if (a.getInt("lavagens_usadas") < a.getInt("lavagens_total")) return a;
  return null;
}
// O serviço da entrada está no plano? (plano sem serviços marcados = qualquer serviço)
function planoCobreServico(app, assinatura, servicoId) {
  try {
    const plano = app.findRecordById("planos", assinatura.getString("plano"));
    const lista = plano.get("servicos") || [];
    return !lista.length || lista.indexOf(servicoId) >= 0;
  } catch (_) {
    return false;
  }
}
// Cartão fidelidade: a cada "meta" lavagens finalizadas (sem plano e sem prêmio), 1 prêmio.
function fidelidadeDoCliente(app, empresa, clienteId) {
  const meta = empresa.getInt("fidelidade_meta");
  if (!empresa.getBool("fidelidade_ativa") || meta < 1) return null;
  const feitas = app.findRecordsByFilter(
    "fila_entradas", "empresa = {:e} && cliente = {:c} && status = 'finalizado' && assinatura = '' && premio_fidelidade = false",
    "", 0, 0, { e: empresa.id, c: clienteId },
  ).length;
  const usados = app.findRecordsByFilter(
    "fila_entradas", "empresa = {:e} && cliente = {:c} && premio_fidelidade = true && status != 'cancelado' && status != 'recusado'",
    "", 0, 0, { e: empresa.id, c: clienteId },
  ).length;
  const ganhos = Math.floor(feitas / meta);
  return {
    meta: meta, premio: empresa.getString("fidelidade_premio"), feitas: feitas,
    disponiveis: Math.max(0, ganhos - usados), faltam: meta - (feitas % meta),
  };
}
// Cria a entrada da fila de um cliente com cadastro, já confirmada pela equipe.
//   horario > 0 → reserva naquele horário (encaixa pela previsão); senão, fim da fila agora.
//   valor/duracao (do orçamento aceito) substituem o preço e o tempo da tabela.
function criarEntradaConfirmada(tx, o) {
  const ativos = "(" + STATUS_ATIVOS.map((s) => "status = '" + s + "'").join(" || ") + ")";
  const doCliente = tx.findRecordsByFilter("fila_entradas", "empresa = {:e} && cliente = {:c} && " + ativos, "", 0, 0, { e: o.empresa.id, c: o.clienteId });
  const nomeCarro = o.veiculo.getString("modelo") || "…" + o.veiculo.getString("final_placa");
  const doCarro = doCliente.filter((x) => x.getString("veiculo") === o.veiculo.id);
  if (o.horario) {
    // Reserva para outro dia/horário: só não pode bater com outra vez do mesmo carro (3 h de folga).
    const JANELA = 3 * 3600000;
    const bate = doCarro.some((x) => {
      const h = x.getString("horario_reserva") ? Date.parse(x.getString("horario_reserva").replace(" ", "T")) : Date.now();
      return Math.abs(h - o.horario) < JANELA;
    });
    if (bate) throw new BadRequestError("O carro " + nomeCarro + " já tem vez perto desse horário.");
  } else {
    if (doCarro.length) throw new BadRequestError("O carro " + nomeCarro + " já está na fila.");
  }
  const dur = o.duracao || o.servico.getInt("duracao_media_min");
  const estado = carregarFila(tx, o.empresa);
  const pos = o.horario ? posicaoReserva(estado, o.horario, dur) : posicaoNovaEntrada(estado, dur);
  const en = new Record(tx.findCollectionByNameOrId("fila_entradas"));
  en.set("empresa", o.empresa.id);
  en.set("cliente", o.clienteId);
  en.set("veiculo", o.veiculo.id);
  en.set("servico", o.servico.id);
  en.set("duracao_min", dur);
  aplicarTipo(en, o.servico, o.empresa, tipoDoCarro(o.empresa, o.vinculo, o.veiculo));
  if (typeof o.valor === "number") {
    en.set("preco_tabela", en.getFloat("preco_servico"));
    en.set("preco_servico", o.valor);
  }
  en.set("origem", o.horario ? "reserva" : "app");
  en.set("status", "confirmado");
  en.set("confirmado_por", o.autor);
  en.set("confirmado_em", agoraISO());
  if (o.horario) {
    en.set("horario_reserva", new Date(o.horario).toISOString().replace("T", " "));
    en.set("previsao_inicio", new Date(pos.previsao).toISOString().replace("T", " "));
  }
  en.set("ordem", ordemAntesDe(tx, o.empresa.id, pos.lista, pos.p));
  en.set("observacao", String(o.observacao || "").slice(0, 300));
  tx.save(en);
  return en;
}
// Mapa {veiculoId: tipoId} que a equipe/dono definiu para os carros de um cliente nesta empresa.
function mapaTipos(vinculo) {
  try {
    return JSON.parse(vinculo.getString("tipos_veiculos") || "{}") || {};
  } catch (_) {
    return {};
  }
}
// E-mail e rede social do cliente (os dois opcionais). Rede: @usuario ou link.
function contatoLimpo(email, rede) {
  const em = String(email || "").trim().toLowerCase().slice(0, 120);
  if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) throw new BadRequestError("E-mail inválido. Ex.: nome@gmail.com");
  const rs = String(rede || "").trim().replace(/\s+/g, " ").slice(0, 80);
  return { email: em, rede_social: rs };
}
// Lê "tipos_veiculo" do corpo do pedido e grava a lista normalizada no registro.
function tiposDoCorpo(e) {
  const body = e.requestInfo().body || {};
  if (body.tipos_veiculo === undefined) return;
  let lista = body.tipos_veiculo;
  // campo JSON chega como bytes brutos no hook: converte para texto antes
  if (Array.isArray(lista) && lista.length && typeof lista[0] === "number") lista = toString(lista);
  if (typeof lista === "string") {
    try {
      lista = JSON.parse(lista || "[]");
    } catch (_) {
      throw new BadRequestError("Lista de tipos inválida.");
    }
  }
  e.record.set("tipos_veiculo", normalizarTipos(lista || []));
}
// Normaliza a lista de tipos digitada pelo dono.
function normalizarTipos(lista) {
  if (!Array.isArray(lista)) throw new BadRequestError("Lista de tipos inválida.");
  if (lista.length > 12) throw new BadRequestError("No máximo 12 tipos de veículo.");
  const vistos = {};
  const valesUsados = {};
  return lista.map((t, i) => {
    const nome = String((t && t.nome) || "").trim().replace(/\s+/g, " ").slice(0, 40);
    if (nome.length < 2) throw new BadRequestError("Dê um nome para cada tipo de veículo.");
    let id = String((t && t.id) || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 20);
    if (!id || vistos[id]) id = "t" + $security.randomStringWithAlphabet(7, "abcdefghijklmnopqrstuvwxyz0123456789");
    vistos[id] = true;
    // "vale": para qual carro o tipo entra sozinho (porte do cadastro ou motorista de app).
    let vale = VALES_TIPO.indexOf(String((t && t.vale) || "")) >= 0 ? String(t.vale) : "";
    if (vale && valesUsados[vale]) vale = "";
    if (vale) valesUsados[vale] = true;
    return { id: id, nome: nome, restrito: !!(t && t.restrito), vale: vale };
  });
}

// ------------------------------------------------------------ gastos fixos
// Lança no caixa os gastos fixos do mês que já venceram (um por mês, sem repetir).
function competenciaSP(ms) {
  const d = new Date(ms - OFFSET_SP);
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
}
function lancarGastosFixos(app, agora, empresaId) {
  const d = new Date(agora - OFFSET_SP);
  const hoje = d.getUTCDate();
  const comp = competenciaSP(agora);
  const filtro = "ativo = true && dia <= {:h}" + (empresaId ? " && empresa = {:e}" : "");
  const fixos = app.findRecordsByFilter("gastos_fixos", filtro, "", 0, 0, { h: hoje, e: empresaId || "" });
  let lancados = 0;
  for (const f of fixos) {
    try {
      app.findFirstRecordByFilter("lancamentos_caixa", "gasto_fixo = {:g} && competencia = {:c}", { g: f.id, c: comp });
      continue; // já lançado neste mês
    } catch (_) {}
    try {
      const r = new Record(app.findCollectionByNameOrId("lancamentos_caixa"));
      r.set("empresa", f.getString("empresa"));
      // data do vencimento (meio-dia em São Paulo)
      r.set("data", new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), f.getInt("dia"), 15)).toISOString().replace("T", " "));
      r.set("tipo", "saida");
      r.set("categoria", f.getString("categoria"));
      r.set("valor", f.getFloat("valor"));
      r.set("descricao", "Gasto fixo: " + f.getString("descricao"));
      r.set("criado_por", f.getString("criado_por"));
      r.set("gasto_fixo", f.id);
      r.set("competencia", comp);
      app.save(r);
      lancados++;
    } catch (err) {
      console.log("[gastos fixos] não lançou", f.id, err);
    }
  }
  return lancados;
}

// Fechamento do mês: faturamento, caixa (fixos x variáveis, por categoria), formas de
// pagamento dos produtos e conferência dos fechamentos do dia.
function fechamentoMes(app, empresaId, ini, fim, comVales) {
  const p = { e: empresaId, de: dataPB(ini), ate: dataPB(fim) };
  const f = faturamento(app, empresaId, ini, fim);
  const lanc = buscar(app, "lancamentos_caixa", "empresa = {:e} && cancelado = false && data >= {:de} && data < {:ate}", p);
  let entradas = 0, fixos = 0, variaveis = 0;
  const porCategoria = {};
  for (const l of lanc) {
    const v = l.getFloat("valor");
    if (l.getString("tipo") === "entrada") {
      entradas += v;
      continue;
    }
    if (l.getString("gasto_fixo")) fixos += v;
    else variaveis += v;
    const c = l.getString("categoria") || "Outros";
    porCategoria[c] = arred((porCategoria[c] || 0) + v);
  }
  const porForma = { cartao: 0, dinheiro: 0, pix: 0 };
  for (const v of f.vendas) porForma[v.getString("forma_pagamento")] = arred((porForma[v.getString("forma_pagamento")] || 0) + v.getFloat("total"));
  const diaIni = new Date(ini - OFFSET_SP).toISOString().slice(0, 10);
  const diaFim = new Date(fim - OFFSET_SP).toISOString().slice(0, 10);
  const fech = buscar(app, "fechamentos_dia", "empresa = {:e} && dia >= {:a} && dia < {:b}", { e: empresaId, a: diaIni, b: diaFim });
  const conferido = { cartao: 0, pix: 0, dinheiro: 0, dias: fech.length, anexos: 0 };
  for (const x of fech) {
    conferido.cartao += x.getFloat("cartao");
    conferido.pix += x.getFloat("pix");
    conferido.dinheiro += x.getFloat("dinheiro");
    conferido.anexos += (x.get("anexos") || []).length;
  }
  for (const k of ["cartao", "pix", "dinheiro"]) conferido[k] = arred(conferido[k]);
  const saidas = arred(fixos + variaveis);
  const r = {
    periodo: { de: new Date(ini).toISOString(), ate: new Date(fim).toISOString() },
    carros: f.carros.length,
    faturamento: { servicos: f.servicos, produtos: f.produtos, total: f.total },
    produtos_por_forma: porForma,
    caixa: {
      entradas: arred(entradas), saidas: saidas, fixos: arred(fixos), variaveis: arred(variaveis),
      por_categoria: Object.keys(porCategoria).map((c) => ({ categoria: c, valor: porCategoria[c] })).sort((a, b) => b.valor - a.valor),
    },
    saldo: arred(f.total + entradas - saidas),
    fechamentos_dia: conferido,
  };
  if (comVales) {
    const vales = buscar(app, "vales", "empresa = {:e} && cancelado = false && data >= {:de} && data < {:ate}", p);
    r.vales = arred(somar(vales, (v) => v.getFloat("valor")));
  }
  return r;
}

// Limpa os preços por tipo enviados no cadastro/edição de serviço.
function limparPrecosTipo(e) {
  const body = e.requestInfo().body || {};
  if (body.precos_tipo === undefined) return;
  let p = body.precos_tipo;
  // campo JSON chega como bytes brutos no hook: converte para texto antes
  if (Array.isArray(p) && p.length && typeof p[0] === "number") p = toString(p);
  if (typeof p === "string") {
    try {
      p = JSON.parse(p || "{}");
    } catch (_) {
      throw new BadRequestError("Preços por tipo inválidos.");
    }
  }
  const limpo = {};
  for (const k of Object.keys(p || {})) {
    const v = Number(p[k]);
    if (p[k] === "" || p[k] === null || isNaN(v)) continue;
    if (v < 0 || v > 100000) throw new BadRequestError("Preço por tipo inválido.");
    limpo[String(k).slice(0, 20)] = Math.round(v * 100) / 100;
  }
  e.record.set("precos_tipo", limpo);
}

// Privacidade (auditoria 24/10/2026, S1/S2): até quando a equipe pode ler este cliente e os carros dele
// sem a permissão "Lista de clientes". Atendimento aberto (fila ativa, pedido de horário, orçamento aberto,
// plano pedido/ativo) = sem prazo; senão, 24 h depois da última mexida na fila; senão, vazio.
// A mesma conta está na migração 1794000000 (para quem já existia).
const SEM_PRAZO_ATENDIMENTO = "2100-01-01 00:00:00.000Z";
function recalcularAtendimento(app, clienteId, empresaId) {
  if (!clienteId || !empresaId) return;
  const v = acharVinculo(app, clienteId, empresaId);
  if (!v || v.getString("papel") !== "cliente") return;
  const p = { c: clienteId, e: empresaId };
  const ativos = STATUS_ATIVOS.map((s) => "status = '" + s + "'").join(" || ");
  const tem = (col, filtro) => app.findRecordsByFilter(col, "cliente = {:c} && empresa = {:e} && (" + filtro + ")", "", 1, 0, p).length > 0;
  let ate = "";
  if (
    tem("fila_entradas", ativos) ||
    tem("agendamentos", "status = 'pedido'") ||
    tem("orcamentos", "status = 'pedido' || status = 'respondido' || status = 'aceito'") ||
    tem("assinaturas", "status = 'pedido' || status = 'ativa'")
  ) {
    ate = SEM_PRAZO_ATENDIMENTO;
  } else {
    const ultima = app.findRecordsByFilter("fila_entradas", "cliente = {:c} && empresa = {:e}", "-updated", 1, 0, p)[0];
    if (ultima) {
      const t = Date.parse(ultima.getString("updated").replace(" ", "T")) + 24 * 3600000;
      if (t > Date.now()) ate = new Date(t).toISOString().replace("T", " ");
    }
  }
  const antes = v.getString("atendimento_ate");
  if ((antes || "") === ate || (antes && ate && Date.parse(antes.replace(" ", "T")) === Date.parse(ate.replace(" ", "T")))) return;
  v.set("atendimento_ate", ate);
  app.unsafeWithoutHooks().save(v);
}

// O cliente pode ter quantos carros quiser na fila; isto é só uma trava técnica por pedido.
const MAX_CARROS_POR_PEDIDO = 30;

module.exports = {
  empresaAtiva,
  MAX_CARROS_POR_PEDIDO,
  recalcularAtendimento,
  porteNaEmpresa,
  limparPrecosTipo,
  competenciaSP,
  lancarGastosFixos,
  fechamentoMes,
  tiposVeiculo,
  acharTipo,
  precoDoServico,
  aplicarTipo,
  tipoDoCarro,
  tiposDoCorpo,
  contatoLimpo,
  mapaTipos,
  FMT_DATA_HORA_SP,
  criarEntradaConfirmada,
  avisarEquipe,
  assinaturaDoCarro,
  planoCobreServico,
  fidelidadeDoCliente,
  podeDefinirPrecoDoCarro,
  normalizarTipos,
  historicoCliente,
  listaClientes,
  ACESSOS,
  temAcesso,
  validarSenha,
  relatorioDaEmpresa,
  CAMPOS_SENSOR,
  funcionamentoAgora,
  registrarSensor,
  verificarSensores,
  TIPOS_CAMERA,
  PASSE_CAMERA_S,
  segredoServidor,
  enderecoGatewayPermitido,
  caminhoSeguro,
  validarCamera,
  quadroDemonstracao,
  TEXTOS_PADRAO,
  textoDoAviso,
  chavesPush,
  notificarUsuario,
  avisarPatroes,
  notificarEntrada,
  inicioDiaSP,
  inicioMesSP,
  inicioMesSeguinteSP,
  mesCompetencia,
  painelDaEmpresa,
  areaDoFuncionario,
  FORMAS_PAGAMENTO,
  validarItens,
  gravarItensVenda,
  moverEstoqueDaVenda,
  resumoVenda,
  fecharVenda,
  STATUS_ESPERA,
  STATUS_ATIVOS,
  vinculoEquipe,
  podeGerirFila,
  dataMs,
  agoraISO,
  calcularPrevisoes,
  carregarFila,
  simular,
  posicaoNovaEntrada,
  posicaoReserva,
  posicaoReposicionar,
  ordemAntesDe,
  minutosAtraso,
  sinalizarFila,
  resumoEntrada,
  preencherDadosAvulsos,
  prepararVeiculo,
  PAPEIS_EQUIPE,
  somenteDigitos,
  normalizarCelular,
  celularValido,
  acharEmpresaAtivaPorSlug,
  acharVinculo,
  ehPatraoAtivo,
  resumoVinculo,
  idUsuario,
  auditar,
};
