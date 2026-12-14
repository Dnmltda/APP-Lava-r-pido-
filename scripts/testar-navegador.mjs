#!/usr/bin/env node
// Etapa 8 — Teste completo no navegador, um "celular" para cada perfil.
//
// Cria um lava rápido de teste, entra com patrão, gerente, funcionário, responsável
// pela fila e cliente (tela de celular) e confere:
//   - o que cada perfil vê no menu (tabela 1.3) e que link direto não abre tela proibida;
//   - o fluxo inteiro: cliente entra na fila → responsável confirma → funcionário lava e
//     dá baixa → cliente avalia → patrão vê a avaliação com o nome;
//   - todas as telas de cada perfil abrem sem erro de JavaScript.
//
//   APP_URL=http://127.0.0.1:5173 PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node scripts/testar-navegador.mjs [pasta-das-fotos]
//
// Precisa do Playwright (PLAYWRIGHT_MODULE aponta para ele, se não estiver instalado no projeto).

import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const PB = process.env.PB_URL || "http://127.0.0.1:8090";
const APP = (process.env.APP_URL || "http://127.0.0.1:5173").replace(/\/$/, "");
const { PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD } = process.env;
if (!PB_ADMIN_EMAIL || !PB_ADMIN_PASSWORD) {
  console.error("Defina PB_ADMIN_EMAIL e PB_ADMIN_PASSWORD.");
  process.exit(2);
}
const FOTOS = process.argv[2] || "";
if (FOTOS) fs.mkdirSync(FOTOS, { recursive: true });

const sufixo = Date.now().toString().slice(-6);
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
async function api(method, p, { token, body } = {}, tentativa = 0) {
  const res = await fetch(PB + p, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  // Na produção o limite de pedidos pode mandar esperar: espera e tenta de novo
  // (senão a limpeza do final deixa sobras).
  if (res.status === 429 && tentativa < 15) {
    await new Promise((r) => setTimeout(r, 5000));
    return api(method, p, { token, body }, tentativa + 1);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
}

const MENU = ["Fila", "Vendas", "Dashboard", "Painel do dia", "Caixa", "Avaliações", "Minha área", "Clientes", "Equipe", "Serviços", "Produtos", "Cartaz", "Configurações", "Câmeras", "Tamanho dos carros"];
// O que cada perfil deve ver no menu (tabela 1.3)
const VE = {
  patrao: ["Fila", "Vendas", "Dashboard", "Painel do dia", "Caixa", "Avaliações", "Clientes", "Equipe", "Serviços", "Produtos", "Cartaz", "Configurações", "Câmeras", "Tamanho dos carros"],
  gerente: ["Fila", "Vendas", "Dashboard", "Painel do dia", "Caixa", "Avaliações", "Minha área"],
  funcionario: ["Fila", "Vendas", "Avaliações", "Minha área"],
  responsavel: ["Fila", "Vendas", "Avaliações", "Minha área"],
  cliente: [],
};
const ROTA = {
  Fila: "fila", Vendas: "vendas", Dashboard: "dashboard", "Painel do dia": "painel", Caixa: "caixa", Avaliações: "avaliacoes", "Minha área": "minha-area", Clientes: "clientes",
  Equipe: "equipe", Serviços: "servicos", Produtos: "produtos", Cartaz: "cartaz", Configurações: "configuracoes", Câmeras: "cameras", "Tamanho dos carros": "tamanhos",
};

async function main() {
  const adm = await api("POST", "/api/collections/_superusers/auth-with-password", { body: { identity: PB_ADMIN_EMAIL, password: PB_ADMIN_PASSWORD } });
  if (adm.status !== 200) throw new Error("Login do admin falhou");
  const ADM = adm.data.token;
  const criados = { empresas: [], usuarios: [] };
  const criar = async (col, body) => {
    const r = await api("POST", `/api/collections/${col}/records`, { token: ADM, body });
    if (r.status !== 200) throw new Error(`Falha ao criar ${col}: ${JSON.stringify(r.data)}`);
    if (criados[col]) criados[col].push(r.data.id);
    return r.data;
  };
  const HORARIO = [0, 1, 2, 3, 4, 5, 6].map(() => ({ aberto: true, abre: "00:00", fecha: "23:59" }));
  const A = await criar("empresas", { nome: "Lava Teste Navegador", slug: "teste-nav-" + sufixo, ativo: true, capacidade_simultanea: 2, horario_funcionamento: HORARIO, cor_principal: "#0E7490" });
  await criar("servicos", { empresa: A.id, nome: "Lavagem simples", preco: 40, duracao_media_min: 30, ativo: true });
  await criar("produtos", { empresa: A.id, nome: "Cheirinho", preco: 10, estoque: 50, estoque_minimo: 1, comissao_tipo: "nenhuma", comissao_valor: 0, ativo: true });
  await criar("cameras", { empresa: A.id, nome: "Box 1", tipo_integracao: "demonstracao", ativo: true });
  let seq = 0;
  const pessoas = {};
  for (const [chave, nome, papel, extra] of [
    ["patrao", "Paulo Patrão", "patrao", {}],
    ["gerente", "Gina Gerente", "gerente", {}],
    ["funcionario", "Fábio Lavador", "funcionario", {}],
    ["responsavel", "Rita Responsável", "funcionario", { responsavel_fila: true }],
    ["cliente", "Carla Navegadora", "cliente", {}],
  ]) {
    const celular = "119" + sufixo + String(seq++).padStart(2, "0");
    const u = await criar("usuarios", { nome, celular, password: "senha12345", passwordConfirm: "senha12345" });
    await criar("vinculos", { usuario: u.id, empresa: A.id, papel, ativo: true, ...extra });
    pessoas[chave] = { ...u, celular };
  }
  await criar("veiculos", { cliente: pessoas.cliente.id, placa: "NAV1A23", final_placa: "A23", modelo: "Fusca Rebaixado", cor: "Prata", ativo: true });

  const navegador = await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
  const erros = {};
  const paginas = {};
  const foto = async (p, nome) => FOTOS && (await paginas[p].screenshot({ path: path.join(FOTOS, `${nome}.png`), fullPage: true }));

  try {
    console.log("Login de cada perfil (tela de celular)");
    for (const p of Object.keys(pessoas)) {
      const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
      const page = await ctx.newPage();
      erros[p] = [];
      page.on("pageerror", (e) => erros[p].push(String(e)));
      page.on("console", (m) => m.type() === "error" && !/Failed to load resource|ERR_|favicon/.test(m.text()) && erros[p].push(m.text()));
      // Tempo real e servidor: nenhuma resposta de erro inesperada.
      page.on("response", (r) => (r.status() >= 500 || (r.url().includes("/api/realtime") && r.status() >= 400)) && erros[p].push(`${r.status()} ${r.url()}`));
      await page.goto(`${APP}/${A.slug}/entrar`);
      await page.fill('input[type="tel"]', pessoas[p].celular);
      await page.fill('input[type="password"]', "senha12345");
      await page.click('button[type="submit"]');
      await page.getByText("Minha conta").waitFor({ timeout: 15000 });
      paginas[p] = page;
      checar(`${p}: entra com celular e senha`, true);
    }

    console.log("\nCadastro de cliente novo pela tela");
    {
      const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
      const novo = await ctx.newPage();
      const errosNovo = [];
      novo.on("pageerror", (e) => errosNovo.push(String(e)));
      await novo.goto(`${APP}/${A.slug}/entrar`);
      await novo.getByRole("link", { name: "Criar meu cadastro" }).click();
      const celNovo = "118" + sufixo + "99";
      await novo.getByLabel("Seu nome").fill("Nova Testadora");
      await novo.getByLabel("Celular").fill(celNovo);
      await novo.getByLabel("Crie uma senha").fill("12345678");
      await novo.getByLabel("Placa").fill("TST1E23");
      await novo.getByLabel("Modelo do carro").fill("HB20 1.0");
      await novo.getByLabel("Cor do carro").fill("Branco");
      await novo.getByLabel("Instagram ou outra rede social (opcional)").fill("@nova.testadora");
      await novo.getByText("HB20 · Carro pequeno ✓").waitFor({ timeout: 10000 }).catch(() => {});
      checar("cadastro já sabe o tamanho pelo modelo (HB20 = carro pequeno), sem perguntar", (await novo.getByText("HB20 · Carro pequeno ✓").count()) === 1 && (await novo.getByRole("radio", { name: /^Pequeno/ }).count()) === 0);
      await novo.getByRole("button", { name: "Criar cadastro" }).click();
      await novo.getByText(/fácil de adivinhar/).waitFor({ timeout: 10000 }).catch(() => {});
      checar("cadastro recusa senha fácil com mensagem clara", await novo.getByText(/fácil de adivinhar/).isVisible());
      await novo.getByLabel("Crie uma senha").fill("Lavagem2026");
      await novo.getByRole("button", { name: "Mostrar" }).click();
      checar("botão Mostrar revela a senha digitada", (await novo.getByLabel("Crie uma senha").getAttribute("type")) === "text");
      await novo.getByRole("button", { name: "Criar cadastro" }).click();
      await novo.getByRole("button", { name: "Entrar na fila" }).waitFor({ timeout: 20000 }).catch(() => {});
      checar("cliente novo se cadastra e já entra no app", await novo.getByRole("button", { name: "Entrar na fila" }).isVisible());
      const u = await api("GET", `/api/collections/usuarios/records?filter=${encodeURIComponent(`celular="${celNovo}"`)}`, { token: ADM });
      if (u.data.items[0]) criados.usuarios.push(u.data.items[0].id);
      checar("conta gravada no banco como cliente deste lava rápido", u.data.items.length === 1);
      const vNovo = u.data.items[0] && (await api("GET", `/api/collections/veiculos/records?filter=${encodeURIComponent(`cliente="${u.data.items[0].id}"`)}`, { token: ADM })).data.items[0];
      checar("carro gravado já com o tamanho certo", vNovo?.porte === "pequeno" && vNovo?.modelo === "HB20 1.0", vNovo);
      await novo.getByRole("link", { name: "Minha conta" }).click();
      await novo.getByRole("button", { name: "Sair do app" }).click();
      await novo.waitForURL(/\/entrar$/, { timeout: 10000 }).catch(() => {});
      checar("depois de sair, o login já vem com o celular preenchido", (await novo.getByLabel("Celular").inputValue()).replace(/\D/g, "") === celNovo);
      checar("cadastro sem erro de JavaScript", errosNovo.length === 0, errosNovo);
      await ctx.close();
    }

    console.log("\nMenu de cada perfil (tabela 1.3)");
    for (const p of Object.keys(pessoas)) {
      const page = paginas[p];
      const visiveis = [];
      for (const item of MENU) {
        if (await page.locator(`a[href="/${A.slug}/${ROTA[item]}"]`).count()) visiveis.push(item);
      }
      checar(`${p}: vê exatamente ${VE[p].length ? VE[p].join(", ") : "nada da equipe"}`, JSON.stringify(visiveis) === JSON.stringify(VE[p]), visiveis);
      await foto(p, `menu-${p}`);
    }

    console.log("\nLink direto para tela proibida volta para o início");
    const proibidas = { gerente: ["equipe", "cameras", "configuracoes", "servicos", "planos", "tamanhos"], funcionario: ["painel", "caixa", "fechamento", "cameras", "equipe", "planos", "orcamentos", "reativar", "tamanhos"], cliente: ["fila", "vendas", "painel", "cameras", "avaliacoes", "tamanhos"] };
    for (const [p, rotas] of Object.entries(proibidas)) {
      for (const r of rotas) {
        await paginas[p].goto(`${APP}/${A.slug}/${r}`);
        // Espera o app conferir o perfil e voltar para o início (até 10 s em rede lenta).
        await paginas[p].waitForURL((u) => !u.pathname.endsWith("/" + r), { timeout: 10000 }).catch(() => {});
        const url = new URL(paginas[p].url()).pathname;
        const dados = await paginas[p].locator("body").innerText();
        checar(`${p}: /${r} não abre`, url === `/${A.slug}` || url === `/${A.slug}/` || /permiss|não tem acesso|só (o )?patr/i.test(dados), url);
      }
    }

    console.log("\nFluxo completo: fila → confirmar → lavar → baixa → avaliar");
    const cli = paginas.cliente;
    await cli.goto(`${APP}/${A.slug}`);
    // Vitrine: separa um produto antes de entrar na fila (vai junto)
    await cli.getByRole("heading", { name: "Produtos" }).waitFor({ timeout: 15000 });
    await cli.getByRole("listitem").filter({ hasText: "Cheirinho" }).getByRole("button", { name: "Reservar" }).click();
    await cli.getByRole("button", { name: /Pôr no carrinho/ }).click();
    checar("cliente vê a vitrine e põe produto no carrinho antes de entrar", await cli.getByText(/1 produto/).isVisible());
    await cli.getByRole("button", { name: "Entrar na fila" }).click();
    await cli.getByText("Lavagem simples").first().click();
    await cli.getByRole("button", { name: "Conferir antes de entrar" }).click();
    await cli.getByRole("heading", { name: "Confira antes de entrar" }).waitFor({ timeout: 10000 }).catch(() => {});
    const txtConf = await cli.getByRole("dialog").innerText();
    checar("antes de confirmar, o cliente confere o carro, o serviço, o valor e os produtos", /Lavagem simples/.test(txtConf) && /R\$\s40,00/.test(txtConf) && /Cheirinho/.test(txtConf), txtConf.slice(0, 300));
    await foto("cliente", "0-conferir");
    await cli.getByRole("button", { name: "Confirmar e entrar na fila" }).click();
    await cli.waitForTimeout(1500);
    await foto("cliente", "1-cliente-na-fila");
    const naFila = await api("GET", `/api/collections/fila_entradas/records?filter=${encodeURIComponent(`empresa="${A.id}" && cliente="${pessoas.cliente.id}"`)}`, { token: ADM });
    const entrada = naFila.data.items[0];
    checar("cliente entra na fila pelo app (pendente)", entrada && entrada.status === "pendente", entrada && entrada.status);
    const itensDe = async () => (await api("GET", `/api/collections/itens_pedido/records?filter=${encodeURIComponent(`entrada="${entrada.id}"`)}`, { token: ADM })).data.items;
    checar("o produto do carrinho foi junto para o pedido", (await itensDe()).length === 1);
    // Já na fila, reserva mais um pela vitrine
    await cli.getByRole("listitem").filter({ hasText: "Cheirinho" }).getByRole("button", { name: "Reservar" }).click();
    await cli.getByRole("button", { name: /^Reservar/ }).last().click();
    await cli.waitForTimeout(1200);
    const qtdCheirinho = (await itensDe()).reduce((t, i) => t + i.quantidade, 0);
    checar("já na fila, reserva mais produto pela vitrine", qtdCheirinho === 2, qtdCheirinho);

    const resp = paginas.responsavel;
    await resp.goto(`${APP}/${A.slug}/fila`);
    await resp.getByText("Carla").first().waitFor({ timeout: 15000 });
    await foto("responsavel", "2-responsavel-ve-pendente");
    await resp.getByRole("button", { name: "Confirmar", exact: true }).first().click();
    await resp.waitForTimeout(1500);
    let st = (await api("GET", `/api/collections/fila_entradas/records/${entrada.id}`, { token: ADM })).data.status;
    checar("responsável pela fila confirma na tela", st === "confirmado", st);

    const func = paginas.funcionario;
    await func.goto(`${APP}/${A.slug}/fila`);
    await func.getByText("Carla").first().waitFor({ timeout: 15000 });
    checar("funcionário não vê botão de confirmar/recusar", (await func.getByRole("button", { name: "Recusar" }).count()) === 0);
    await func.getByRole("button", { name: "Iniciar lavagem" }).first().click();
    const mesmoAssim = func.getByRole("button", { name: "Iniciar mesmo assim" });
    if (await mesmoAssim.isVisible().catch(() => false)) await mesmoAssim.click();
    await func.waitForTimeout(1500);
    st = (await api("GET", `/api/collections/fila_entradas/records/${entrada.id}`, { token: ADM })).data.status;
    checar("funcionário inicia a lavagem", st === "lavando", st);
    await func.getByRole("button", { name: "Dar baixa" }).first().click();
    await func.getByRole("radio", { name: /Fábio/ }).click();
    await func.getByRole("button", { name: "Confirmar: carro lavado" }).click();
    await func.waitForTimeout(1500);
    const fin = (await api("GET", `/api/collections/fila_entradas/records/${entrada.id}`, { token: ADM })).data;
    checar("funcionário dá baixa registrando quem lavou", fin.status === "finalizado" && fin.lavado_por === pessoas.funcionario.id, fin.status);
    await foto("funcionario", "3-funcionario-deu-baixa");

    await cli.goto(`${APP}/${A.slug}/avaliar/${entrada.id}`);
    await cli.getByRole("radiogroup").first().waitFor({ timeout: 15000 });
    for (const grupo of await cli.getByRole("radiogroup").all()) await grupo.getByRole("radio", { name: "5 estrelas" }).click();
    await cli.locator("textarea").fill("Atendimento nota 10, teste do navegador");
    await cli.getByRole("button", { name: "Enviar avaliação" }).click();
    await cli.waitForTimeout(1500);
    await foto("cliente", "4-cliente-avaliou");
    const av = await api("GET", `/api/collections/avaliacoes/records?filter=${encodeURIComponent(`entrada="${entrada.id}"`)}`, { token: ADM });
    checar("cliente avalia com estrelas e comentário", av.data.items.length === 1 && av.data.items[0].nota_funcionario === 5, av.data.items);

    await cli.goto(`${APP}/${A.slug}`);
    await cli.getByRole("link", { name: /Meu histórico/ }).click();
    await cli.getByText("Suas visitas").waitFor({ timeout: 20000 }).catch(() => {});
    const txtHist = await cli.locator("body").innerText();
    checar("cliente vê no histórico: 1 vez, o serviço e o produto comprado", txtHist.includes("1 vez") && txtHist.includes("Lavagem simples") && !txtHist.includes("R$"), txtHist.slice(0, 300));
    await foto("cliente", "5-historico");

    await paginas.patrao.goto(`${APP}/${A.slug}/avaliacoes`);
    await paginas.patrao.getByText("teste do navegador").first().waitFor({ timeout: 10000 }).catch(() => {});
    const txtPatrao = await paginas.patrao.locator("body").innerText();
    checar("patrão vê a avaliação com o nome do cliente", txtPatrao.includes("teste do navegador") && txtPatrao.includes("Carla"), txtPatrao.slice(0, 300));
    await paginas.gerente.goto(`${APP}/${A.slug}/avaliacoes`);
    await paginas.gerente.getByText("teste do navegador").first().waitFor({ timeout: 10000 }).catch(() => {});
    const txtGerente = await paginas.gerente.locator("body").innerText();
    checar("gerente vê a avaliação sem o nome do cliente", txtGerente.includes("teste do navegador") && !txtGerente.includes("Carla"), txtGerente.slice(0, 300));

    console.log("\nDono libera acesso pela tela de Equipe");
    {
      const pat = paginas.patrao;
      await pat.goto(`${APP}/${A.slug}/clientes`);
      await pat.getByText("Carla").first().waitFor({ timeout: 15000 }).catch(() => {});
      checar("dono vê a lista de clientes com a Carla", (await pat.locator("body").innerText()).includes("Carla Navegadora"));
      await pat.getByText("Carla Navegadora").first().click();
      await pat.getByText("Gasto total").waitFor({ timeout: 10000 }).catch(() => {});
      checar("dono abre o cliente: visitas e gasto", await pat.getByText("Gasto total").isVisible());
      await pat.goto(`${APP}/${A.slug}/equipe`);
      await pat.getByText("Gina Gerente").first().click();
      await pat.getByRole("switch", { name: /Lista de clientes/ }).click();
      await pat.getByRole("button", { name: "Salvar", exact: true }).click();
      await pat.waitForTimeout(1500);
      const ger = paginas.gerente;
      await ger.goto(`${APP}/${A.slug}`);
      await ger.locator(`a[href="/${A.slug}/clientes"]`).waitFor({ timeout: 15000 }).catch(() => {});
      checar("gerente liberado passa a ter o atalho Clientes", (await ger.locator(`a[href="/${A.slug}/clientes"]`).count()) === 1);
      await ger.goto(`${APP}/${A.slug}/clientes`);
      await ger.getByText("Carla Navegadora").first().waitFor({ timeout: 15000 }).catch(() => {});
      checar("e abre a lista de clientes", (await ger.locator("body").innerText()).includes("Carla Navegadora"));
    }

    console.log("\nTipos de veículo, fotos antes/depois, fechamento do dia e gastos fixos");
    {
      const PNG = { name: "foto.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") };
      const pat = paginas.patrao;
      await pat.goto(`${APP}/${A.slug}/servicos`);
      await pat.getByRole("button", { name: /Criar tipos/ }).click();
      await pat.getByRole("button", { name: "+ Adicionar tipo" }).click();
      await pat.getByRole("button", { name: "+ Adicionar tipo" }).click();
      await pat.getByLabel("Tipo 1").fill("Carro grande");
      await pat.getByLabel("Tipo 2").fill("Uber");
      await pat.getByRole("radiogroup", { name: /Carro grande/ }).getByRole("radio", { name: "Carro grande" }).click();
      await pat.getByRole("radiogroup", { name: /Uber/ }).getByRole("radio", { name: "Motorista de app" }).click();
      await pat.getByRole("button", { name: "Salvar tipos" }).click();
      await pat.waitForTimeout(1500);
      const tipos = (await api("GET", `/api/collections/empresas/records/${A.id}`, { token: ADM })).data.tipos_veiculo || [];
      const grande = tipos.find((t) => t.nome === "Carro grande");
      const uber = tipos.find((t) => t.nome === "Uber");
      checar("dono cria os tipos e diz para qual carro cada um vale", tipos.length === 2 && grande?.vale === "grande" && uber?.vale === "app", tipos);
      await pat.getByRole("button", { name: /^Lavagem simples R\$/ }).click();
      await pat.getByLabel("Carro grande (R$)").fill("60");
      await pat.getByRole("button", { name: "Salvar", exact: true }).click();
      await pat.waitForTimeout(1500);
      const sv = (await api("GET", `/api/collections/servicos/records?filter=${encodeURIComponent(`empresa="${A.id}"`)}`, { token: ADM })).data.items[0];
      checar("dono põe preço do carro grande no serviço", sv.precos_tipo?.[grande?.id] === 60, sv.precos_tipo);
      await pat.getByRole("button", { name: /Pausar Lavagem simples/ }).click();
      await pat.waitForTimeout(1200);
      checar("dono pausa um serviço com um toque", (await api("GET", `/api/collections/servicos/records/${sv.id}`, { token: ADM })).data.ativo === false);
      await pat.getByRole("button", { name: /Voltar a oferecer Lavagem simples/ }).click();
      await pat.waitForTimeout(1200);
      checar("e volta a oferecer", (await api("GET", `/api/collections/servicos/records/${sv.id}`, { token: ADM })).data.ativo === true);

      await cli.goto(`${APP}/${A.slug}`);
      await cli.getByRole("button", { name: "Entrar na fila" }).click();
      await cli.getByText(/lava rápido confere/).first().waitFor({ timeout: 10000 }).catch(() => {});
      checar("cliente não escolhe tamanho nem tipo: modelo fora da lista fica para a equipe conferir", (await cli.getByRole("radio", { name: /^Grande|Uber/ }).count()) === 0 && (await cli.getByText(/lava rápido confere/).count()) > 0);
      checar("sem busca de carro quando a empresa não oferece", (await cli.getByText(/busquem meu carro/).count()) === 0);
      await cli.getByText("Lavagem simples").first().click();
      await cli.getByRole("button", { name: "Conferir antes de entrar" }).click();
      await cli.getByRole("button", { name: "Confirmar e entrar na fila" }).click();
      await cli.waitForTimeout(1500);
      const filtroCli = encodeURIComponent(`empresa="${A.id}" && cliente="${pessoas.cliente.id}" && status="pendente"`);
      const nova = (await api("GET", `/api/collections/fila_entradas/records?filter=${filtroCli}`, { token: ADM })).data.items[0];
      checar("até a equipe conferir, preço padrão", nova && !nova.tipo_veiculo && nova.preco_servico === 40, nova && [nova.tipo_veiculo_nome, nova.preco_servico]);

      const ger = paginas.gerente;
      await ger.goto(`${APP}/${A.slug}/fila`);
      await ger.getByText("Carla").first().waitFor({ timeout: 15000 });
      await ger.getByRole("button", { name: "Modelo fora da lista: conferir tamanho" }).first().click();
      await ger.getByRole("radio", { name: "Carro grande" }).click();
      await ger.getByRole("checkbox", { name: /Cobrar sempre assim/ }).check();
      await ger.getByRole("button", { name: "Salvar", exact: true }).click();
      await ger.waitForTimeout(1500);
      let conferida = (await api("GET", `/api/collections/fila_entradas/records/${nova.id}`, { token: ADM })).data;
      checar("gerente confere o tamanho e o preço muda", conferida.tipo_veiculo_nome === "Carro grande" && conferida.preco_servico === 60, [conferida.tipo_veiculo_nome, conferida.preco_servico]);
      const vincGrav = (await api("GET", `/api/collections/vinculos/records?filter=${encodeURIComponent(`usuario="${pessoas.cliente.id}"`)}`, { token: ADM })).data.items[0];
      checar("e grava para as próximas vezes deste carro", Object.values(vincGrav.tipos_veiculos || {}).includes(grande?.id), vincGrav.tipos_veiculos);
      await ger.getByRole("button", { name: "Tipo: Carro grande" }).first().click();
      await ger.getByRole("radio", { name: "Uber" }).click();
      await ger.getByRole("button", { name: "Salvar", exact: true }).click();
      await ger.waitForTimeout(1500);
      const trocada = (await api("GET", `/api/collections/fila_entradas/records/${nova.id}`, { token: ADM })).data;
      checar("gerente confere e dá o preço de Uber só nesta lavagem", trocada.tipo_veiculo_nome === "Uber" && trocada.preco_servico === 40, [trocada.tipo_veiculo_nome, trocada.preco_servico]);
      let vincCli = (await api("GET", `/api/collections/vinculos/records?filter=${encodeURIComponent(`usuario="${pessoas.cliente.id}"`)}`, { token: ADM })).data.items[0];
      checar("gerente não aprova o carro para as próximas vezes (só o dono)", !Object.values(vincCli.tipos_veiculos || {}).includes(uber?.id), vincCli.tipos_veiculos);
      await pat.goto(`${APP}/${A.slug}`);
      await pat.getByRole("heading", { name: /Motorista de app para aprovar/ }).waitFor({ timeout: 15000 }).catch(() => {});
      checar("dono vê o carro para aprovar na tela inicial", (await pat.getByRole("heading", { name: /Motorista de app para aprovar \(1\)/ }).count()) === 1);
      await pat.getByRole("button", { name: "Aprovar" }).click();
      await pat.getByRole("heading", { name: /Motorista de app para aprovar/ }).waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
      vincCli = (await api("GET", `/api/collections/vinculos/records?filter=${encodeURIComponent(`usuario="${pessoas.cliente.id}"`)}`, { token: ADM })).data.items[0];
      checar("dono aprova e o app lembra o Uber deste carro", Object.values(vincCli.tipos_veiculos || {}).includes(uber?.id), vincCli.tipos_veiculos);

      await ger.getByRole("button", { name: "Fotos antes/depois" }).first().click();
      await ger.locator('input[type="file"]').setInputFiles(PNG);
      await ger.getByLabel(/Avarias/).fill("risco na porta");
      await ger.getByRole("button", { name: "Salvar fotos" }).click();
      await ger.getByText(/Avarias: risco na porta/).waitFor({ timeout: 15000 }).catch(() => {});
      const vist = (await api("GET", `/api/collections/vistorias/records?filter=${encodeURIComponent(`entrada="${nova.id}"`)}`, { token: ADM })).data.items;
      checar("gerente tira foto de antes com avarias", vist.length === 1 && vist[0].momento === "antes" && vist[0].avarias === "risco na porta", vist);
      await foto("gerente", "fotos-antes");
      await paginas.funcionario.goto(`${APP}/${A.slug}/fila`);
      await paginas.funcionario.getByText("Carla").first().waitFor({ timeout: 15000 });
      await paginas.funcionario.getByRole("button", { name: /Fotos \(1\)/ }).first().click();
      await paginas.funcionario.getByRole("img", { name: /Foto de antes/ }).first().waitFor({ timeout: 10000 }).catch(() => {});
      checar("funcionário vê as fotos, mas não tem botão de tirar", (await paginas.funcionario.getByRole("img", { name: /Foto de antes/ }).count()) === 1 && (await paginas.funcionario.getByText("Tirar fotos").count()) === 0);

      await cli.goto(`${APP}/${A.slug}`);
      await cli.getByRole("button", { name: /Ver fotos do seu carro \(1\)/ }).waitFor({ timeout: 15000 }).catch(() => {});
      checar("cliente vê o botão com as fotos do carro dele", await cli.getByRole("button", { name: /Ver fotos do seu carro \(1\)/ }).isVisible());
      await cli.getByRole("button", { name: /Ver fotos do seu carro/ }).click();
      await cli.getByRole("img", { name: /Foto de antes/ }).first().waitFor({ timeout: 10000 }).catch(() => {});
      await cli.waitForFunction(() => [...document.querySelectorAll("img")].some((i) => /Foto de antes/.test(i.alt) && i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => {});
      checar("e a foto carrega de verdade", await cli.evaluate(() => [...document.querySelectorAll("img")].some((i) => /Foto de antes/.test(i.alt) && i.naturalWidth > 0)));
      await foto("cliente", "fotos-do-carro");

      await ger.goto(`${APP}/${A.slug}/fechamento`);
      await ger.getByLabel("Cartão (R$)").fill("30,50");
      await ger.getByLabel("Dinheiro (R$)").fill("20");
      await ger.locator('input[type="file"]').setInputFiles(PNG);
      await ger.getByRole("button", { name: "Fechar o dia" }).click();
      await ger.getByText(/Fechamento salvo/).waitFor({ timeout: 15000 }).catch(() => {});
      const fd = (await api("GET", `/api/collections/fechamentos_dia/records?filter=${encodeURIComponent(`empresa="${A.id}"`)}`, { token: ADM })).data.items;
      checar("gerente fecha o dia com valores e a nota anexada", fd.length === 1 && fd[0].cartao === 30.5 && fd[0].dinheiro === 20 && fd[0].anexos.length === 1, fd);
      await foto("gerente", "fechamento-dia");
      await pat.goto(`${APP}/${A.slug}/fechamento`);
      await pat.getByText("Notas do dia (1)").waitFor({ timeout: 15000 }).catch(() => {});
      checar("dono acompanha o fechamento e a nota", await pat.getByText("Notas do dia (1)").isVisible());
      await pat.waitForFunction(() => [...document.querySelectorAll("img")].some((i) => i.alt === "Nota anexada" && i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => {});
      checar("e a foto da nota carrega", await pat.evaluate(() => [...document.querySelectorAll("img")].some((i) => i.alt === "Nota anexada" && i.naturalWidth > 0)));

      await pat.goto(`${APP}/${A.slug}/caixa`);
      await pat.getByRole("button", { name: "+ Gasto fixo" }).click();
      await pat.getByLabel("O que é").fill("Aluguel do galpão");
      await pat.getByLabel("Valor (R$)").fill("1000");
      await pat.getByLabel("Vence todo dia").fill("1");
      await pat.getByRole("button", { name: "Salvar", exact: true }).click();
      await pat.waitForTimeout(2000);
      const lanc = (await api("GET", `/api/collections/lancamentos_caixa/records?filter=${encodeURIComponent(`empresa="${A.id}" && gasto_fixo!=""`)}`, { token: ADM })).data.items;
      checar("gasto fixo do dono já entra no caixa do mês", lanc.length === 1 && lanc[0].valor === 1000, lanc);
      checar("caixa mostra o fechamento do mês", await pat.getByText("Saldo do mês").isVisible());
      await foto("patrao", "caixa-mes");
      await ger.goto(`${APP}/${A.slug}/caixa`);
      await ger.getByText("Aluguel do galpão").first().waitFor({ timeout: 15000 }).catch(() => {});
      checar("gerente acompanha os gastos fixos (sem botão de criar)", (await ger.getByText("Aluguel do galpão").count()) > 0 && (await ger.getByRole("button", { name: "+ Gasto fixo" }).count()) === 0);
    }

    console.log("\nDois carros do mesmo cliente: cada um com o seu valor, sem somar");
    {
      await criar("veiculos", { cliente: pessoas.cliente.id, final_placa: "B01", modelo: "HB20", cor: "Branco", porte: "pequeno", ativo: true });
      await criar("veiculos", { cliente: pessoas.cliente.id, final_placa: "B02", modelo: "Hilux", cor: "Preta", porte: "grande", ativo: true });
      await cli.goto(`${APP}/${A.slug}`);
      await cli.getByRole("button", { name: "+ Colocar outro carro na fila" }).click();
      await cli.getByRole("checkbox", { name: /HB20/ }).click();
      await cli.getByRole("checkbox", { name: /Hilux/ }).click();
      await cli.getByRole("dialog").getByText("Lavagem simples").first().click();
      const linhas = await cli.getByRole("radio", { name: /Lavagem simples/ }).innerText();
      checar("na escolha do serviço, um preço por carro (HB20 R$ 40 / Hilux R$ 60)", /HB20[\s\S]*R\$\s40,00/.test(linhas) && /Hilux[\s\S]*R\$\s60,00/.test(linhas), linhas);
      await cli.getByRole("button", { name: "Conferir antes de entrar" }).click();
      await cli.getByRole("heading", { name: "Confira antes de entrar" }).waitFor({ timeout: 10000 }).catch(() => {});
      const conf = await cli.getByRole("dialog").innerText();
      checar("conferência mostra cada carro separado e não mostra total", /HB20[\s\S]*R\$\s40,00/.test(conf) && /Hilux[\s\S]*R\$\s60,00/.test(conf) && !/R\$\s100,00/.test(conf) && !/total/i.test(conf), conf.slice(0, 400));
      await foto("cliente", "conferir-2-carros");
      await cli.getByRole("button", { name: "Confirmar e colocar os 2 carros na fila" }).click();
      await cli.waitForTimeout(2000);
      const doCli = (await api("GET", `/api/collections/fila_entradas/records?filter=${encodeURIComponent(`empresa="${A.id}" && cliente="${pessoas.cliente.id}" && status="pendente"`)}`, { token: ADM })).data.items;
      checar("os 2 carros entram na fila, cada um com o seu valor", doCli.length === 3 && doCli.some((x) => x.preco_servico === 40) && doCli.filter((x) => x.preco_servico === 60).length >= 1, doCli.map((x) => x.preco_servico));
      await cli.goto(`${APP}/${A.slug}`);
      await cli.getByText("Valor deste carro (paga no fim)").first().waitFor({ timeout: 10000 }).catch(() => {});
      checar("cliente vê um cartão por carro, cada um com o seu valor", (await cli.getByText("Valor deste carro (paga no fim)").count()) === 3);
      await foto("cliente", "tres-carros");
      await paginas.funcionario.goto(`${APP}/${A.slug}/fila`);
      await paginas.funcionario.getByText("A pagar por este carro").first().waitFor({ timeout: 15000 }).catch(() => {});
      checar("funcionário vê quanto cada carro vai pagar", (await paginas.funcionario.getByText("A pagar por este carro").count()) >= 3);
      await foto("funcionario", "a-pagar");
    }

    console.log("\nPlanos, agendamento e orçamento pelas telas");
    {
      const pat = paginas.patrao;
      const ger = paginas.gerente;
      // Dono cria o plano
      await pat.goto(`${APP}/${A.slug}/planos`);
      await pat.getByRole("button", { name: "+ Novo plano" }).click();
      await pat.getByLabel("Nome").fill("Mensal 2 lavagens");
      await pat.getByLabel("Preço (R$)").fill("70");
      await pat.getByLabel("Lavagens").fill("2");
      await pat.getByLabel("Validade (dias)").fill("30");
      await pat.getByRole("button", { name: "Salvar plano" }).click();
      await pat.getByText("Mensal 2 lavagens").first().waitFor({ timeout: 10000 }).catch(() => {});
      const planosA = (await api("GET", `/api/collections/planos/records?filter=${encodeURIComponent(`empresa="${A.id}"`)}`, { token: ADM })).data.items;
      checar("dono cria o plano pela tela", planosA.length === 1 && planosA[0].preco === 70, planosA);
      // Cliente vê e pede
      await cli.goto(`${APP}/${A.slug}/planos`);
      await cli.getByText("Mensal 2 lavagens").first().waitFor({ timeout: 10000 }).catch(() => {});
      await cli.getByRole("button", { name: "Quero este plano" }).click();
      await cli.getByRole("dialog").getByRole("radio").first().click();
      await cli.getByRole("button", { name: "Pedir este plano" }).click();
      await cli.getByText("Esperando o lava rápido").waitFor({ timeout: 10000 }).catch(() => {});
      checar("cliente vê o plano e pede (fica esperando o lava rápido)", await cli.getByText("Esperando o lava rápido").isVisible());
      // Dono ativa
      await pat.goto(`${APP}/${A.slug}/planos`);
      await pat.getByRole("button", { name: "Ativar ou recusar" }).click();
      await pat.getByRole("radio", { name: "Pix" }).click();
      await pat.getByRole("button", { name: "Recebi: ativar o plano" }).click();
      await pat.getByRole("heading", { name: /Planos ativos \(1\)/ }).waitFor({ timeout: 10000 }).catch(() => {});
      checar("dono ativa depois de receber", (await pat.getByRole("heading", { name: /Planos ativos \(1\)/ }).count()) === 1);
      await foto("patrao", "planos-dono");
      // Agendamento pelo cliente
      await cli.goto(`${APP}/${A.slug}/agendar`);
      await cli.getByRole("checkbox", { name: /HB20/ }).waitFor({ timeout: 10000 }).catch(() => {});
      const livre = cli.getByRole("checkbox").first();
      await livre.click();
      await cli.getByRole("radio", { name: /Lavagem simples/ }).click();
      await cli.getByRole("button", { name: "Conferir antes de enviar" }).click();
      await cli.getByRole("button", { name: "Enviar pedido de horário" }).click();
      await cli.getByText("Esperando a resposta do lava rápido").waitFor({ timeout: 10000 }).catch(() => {});
      checar("cliente pede um horário (confere antes de enviar)", await cli.getByText("Esperando a resposta do lava rápido").isVisible());
      await foto("cliente", "agendar");
      await ger.goto(`${APP}/${A.slug}/fila`);
      await ger.getByRole("heading", { name: /Pedidos de horário \(1\)/ }).waitFor({ timeout: 15000 }).catch(() => {});
      checar("o pedido chega na fila da equipe", (await ger.getByRole("heading", { name: /Pedidos de horário \(1\)/ }).count()) === 1);
      await ger.getByRole("heading", { name: /Pedidos de horário/ }).locator("xpath=..").getByRole("button").first().click();
      await ger.getByRole("button", { name: "Confirmar no horário pedido" }).click();
      await ger.waitForTimeout(1500);
      const ags = (await api("GET", `/api/collections/agendamentos/records?filter=${encodeURIComponent(`empresa="${A.id}"`)}`, { token: ADM })).data.items;
      checar("gerente confirma e vira reserva na fila", ags.length === 1 && ags[0].status === "confirmado" && ags[0].entradas.length === 1, ags);
      // Orçamento
      await cli.goto(`${APP}/${A.slug}/orcamentos`);
      await cli.getByRole("button", { name: "Pedir orçamento" }).click();
      await cli.getByRole("dialog").getByRole("radio").first().click();
      await cli.getByLabel("O que você quer").fill("Polimento completo, riscos na porta");
      await cli.getByRole("button", { name: "Enviar pedido de orçamento" }).click();
      await cli.getByText("Esperando o lava rápido").first().waitFor({ timeout: 10000 }).catch(() => {});
      checar("cliente pede orçamento", (await cli.getByText("Polimento completo, riscos na porta").count()) > 0);
      await ger.goto(`${APP}/${A.slug}/orcamentos`);
      await ger.getByRole("button", { name: "Responder valor" }).click();
      await ger.getByLabel("Valor (R$)").fill("350");
      await ger.getByRole("button", { name: "Enviar orçamento ao cliente" }).click();
      await ger.waitForTimeout(1500);
      await cli.goto(`${APP}/${A.slug}/orcamentos`);
      await cli.getByRole("button", { name: "Aceitar" }).waitFor({ timeout: 10000 }).catch(() => {});
      const txtOrc = await cli.locator("body").innerText();
      checar("cliente vê o valor respondido pela equipe", /350,00/.test(txtOrc), txtOrc.slice(0, 200));
      await cli.getByRole("button", { name: "Aceitar" }).click();
      await cli.getByRole("link", { name: "Pedir o horário" }).waitFor({ timeout: 10000 }).catch(() => {});
      checar("aceito, o cliente segue para pedir o horário", (await cli.getByRole("link", { name: "Pedir o horário" }).count()) === 1);
      await foto("cliente", "orcamento");
      // Reativar (lista abre para gerente)
      await ger.goto(`${APP}/${A.slug}/reativar`);
      await ger.getByText(/dias/).first().waitFor({ timeout: 10000 }).catch(() => {});
      checar("gerente abre a tela de reativar clientes", new URL(ger.url()).pathname.endsWith("/reativar"));
    }

    console.log("\nModo TV (sem login, tela grande)");
    {
      const ctx = await navegador.newContext({ viewport: { width: 1920, height: 1080 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
      const tv = await ctx.newPage();
      const errosTv = [];
      tv.on("pageerror", (e) => errosTv.push(String(e)));
      await tv.goto(`${APP}/${A.slug}/tv`);
      await tv.getByRole("heading", { name: "Lava Teste Navegador" }).waitFor({ timeout: 15000 }).catch(() => {});
      await tv.getByText("Carla").first().waitFor({ timeout: 15000 }).catch(() => {});
      const txt = await tv.locator("body").innerText();
      checar("Modo TV abre sem login e mostra a fila", /próximos/i.test(txt) && txt.includes("Carla") && new URL(tv.url()).pathname.endsWith("/tv"), txt.slice(0, 200));
      checar("Modo TV não mostra sobrenome, celular nem valores", !txt.includes("Navegadora") && !txt.includes("R$"));
      checar("Modo TV tem o QR Code para entrar na fila", (await tv.locator('[role="img"] svg').count()) === 1);
      checar("Modo TV sem erro de JavaScript", errosTv.length === 0, errosTv);
      if (FOTOS) await tv.screenshot({ path: path.join(FOTOS, "modo-tv.png") });
      await ctx.close();
    }

    console.log("\nLava rápido novo começa com a tabela de referência");
    {
      const B = await criar("empresas", { nome: "Lava Teste Tabela", slug: "teste-tab-" + sufixo, ativo: true, capacidade_simultanea: 2, horario_funcionamento: HORARIO });
      const cel = "117" + sufixo + "01";
      const dono = await criar("usuarios", { nome: "Dono Tabela", celular: cel, password: "senha12345", passwordConfirm: "senha12345" });
      await criar("vinculos", { usuario: dono.id, empresa: B.id, papel: "patrao", ativo: true });
      const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
      const p = await ctx.newPage();
      await p.goto(`${APP}/${B.slug}/entrar`);
      await p.fill('input[type="tel"]', cel);
      await p.fill('input[type="password"]', "senha12345");
      await p.click('button[type="submit"]');
      await p.getByText("Minha conta").waitFor({ timeout: 15000 });
      await p.goto(`${APP}/${B.slug}/servicos`);
      await p.getByRole("button", { name: "Usar a tabela de referência" }).click();
      await p.getByRole("button", { name: "Usar a tabela de referência" }).waitFor({ state: "detached", timeout: 30000 }).catch(() => {});
      const svs = (await api("GET", `/api/collections/servicos/records?filter=${encodeURIComponent(`empresa="${B.id}"`)}`, { token: ADM })).data.items;
      const emp = (await api("GET", `/api/collections/empresas/records/${B.id}`, { token: ADM })).data;
      const suv = (emp.tipos_veiculo || []).find((t) => t.nome === "Sedan / SUV");
      const completa = svs.find((x) => x.nome === "Lavagem completa");
      checar("dono cria 7 serviços e 6 tipos (3 portes + moto, caminhão, van/ônibus) com um toque", svs.length === 7 && (emp.tipos_veiculo || []).length === 6, [svs.length, emp.tipos_veiculo]);
      checar("cada serviço já vem com preço por porte", completa?.preco === 75 && completa?.precos_tipo?.[suv?.id] === 100, completa && completa.precos_tipo);
      const idDe = (vale) => (emp.tipos_veiculo || []).find((t) => t.vale === vale)?.id;
      checar(
        "moto, caminhão e van/ônibus começam com o valor de hoje (moto 75 = padrão; caminhão e van 125 = caminhonete)",
        completa?.precos_tipo?.[idDe("moto")] === 75 && completa?.precos_tipo?.[idDe("caminhao")] === 125 && completa?.precos_tipo?.[idDe("transporte")] === 125,
        completa && completa.precos_tipo,
      );
      checar("o botão some quando já há serviços", (await p.getByRole("button", { name: "Usar a tabela de referência" }).count()) === 0);
      checar("com os tipos completos, não oferece acrescentar", (await p.getByRole("button", { name: /Acrescentar/ }).count()) === 0);

      // Lava rápido antigo (só pequeno/médio/grande): acrescenta moto, caminhão e van/ônibus num toque.
      const C = await criar("empresas", {
        nome: "Lava Teste Antigo", slug: "teste-ant-" + sufixo, ativo: true, capacidade_simultanea: 2, horario_funcionamento: HORARIO,
        tipos_veiculo: [{ nome: "Pequeno", vale: "pequeno" }, { nome: "Grande", vale: "grande" }],
      });
      await criar("vinculos", { usuario: dono.id, empresa: C.id, papel: "patrao", ativo: true });
      const tiposC = (await api("GET", `/api/collections/empresas/records/${C.id}`, { token: ADM })).data.tipos_veiculo;
      const gC = tiposC.find((t) => t.vale === "grande").id;
      const svC = await criar("servicos", { empresa: C.id, nome: "Lavagem", preco: 50, duracao_media_min: 30, ativo: true, precos_tipo: { [gC]: 90 } });
      await p.goto(`${APP}/${C.slug}/servicos`);
      await p.getByRole("button", { name: "Acrescentar estes tipos" }).click();
      await p.getByRole("button", { name: "Acrescentar estes tipos" }).waitFor({ state: "detached", timeout: 30000 }).catch(() => {});
      const empC = (await api("GET", `/api/collections/empresas/records/${C.id}`, { token: ADM })).data;
      const svC2 = (await api("GET", `/api/collections/servicos/records/${svC.id}`, { token: ADM })).data;
      const idC = (vale) => (empC.tipos_veiculo || []).find((t) => t.vale === vale)?.id;
      checar("lava rápido antigo ganha moto, caminhão e van/ônibus", (empC.tipos_veiculo || []).length === 5 && idC("moto") && idC("caminhao") && idC("transporte"), empC.tipos_veiculo);
      checar(
        "valores iniciais: moto 50 (padrão), caminhão e van 90 (carro grande); os de antes não mudam",
        svC2.precos_tipo?.[idC("moto")] === 50 && svC2.precos_tipo?.[idC("caminhao")] === 90 && svC2.precos_tipo?.[idC("transporte")] === 90 && svC2.precos_tipo?.[gC] === 90 && svC2.preco === 50,
        svC2.precos_tipo,
      );
      await ctx.close();
    }

    console.log("\nVárias contas no mesmo celular (celular emprestado)");
    {
      const D = await criar("empresas", { nome: "Lava Teste Contas", slug: "teste-cnt-" + sufixo, ativo: true, capacidade_simultanea: 2, horario_funcionamento: HORARIO });
      const celDono = "118" + sufixo + "01";
      const celAmigo = "118" + sufixo + "02";
      const dono = await criar("usuarios", { nome: "Dono Celular", celular: celDono, password: "senha12345", passwordConfirm: "senha12345" });
      const amigo = await criar("usuarios", { nome: "Amigo Emprestado", celular: celAmigo, password: "senha12345", passwordConfirm: "senha12345" });
      await criar("vinculos", { usuario: dono.id, empresa: D.id, papel: "cliente", ativo: true });
      await criar("vinculos", { usuario: amigo.id, empresa: D.id, papel: "cliente", ativo: true });
      const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
      const p = await ctx.newPage();
      const erros = [];
      p.on("pageerror", (e) => erros.push(String(e)));
      const emCasa = () => p.getByText("Minha conta").first().waitFor({ timeout: 15000 }).then(() => true, () => false);
      const sairDoApp = async () => {
        await p.goto(`${APP}/${D.slug}/conta`);
        await p.getByRole("button", { name: "Sair do app" }).click();
        await p.waitForURL(/\/entrar$/, { timeout: 15000 });
      };
      await p.goto(`${APP}/${D.slug}/entrar`);
      const chave = p.getByRole("switch", { name: /Salvar a senha neste celular/ });
      checar("primeira conta do celular: 'Salvar a senha' já vem ligado", (await chave.getAttribute("aria-checked")) === "true");
      await p.fill('input[type="tel"]', celDono);
      await p.fill('input[type="password"]', "senha12345");
      await p.click('button[type="submit"]');
      checar("dono entra", await emCasa());
      await sairDoApp();
      await p.getByRole("button", { name: /^Dono Celular/ }).click();
      checar("depois de sair, o dono entra só tocando no nome (senha salva)", await emCasa());

      await p.goto(`${APP}/${D.slug}/conta`);
      await p.getByRole("button", { name: "Entrar com outra conta" }).click();
      await p.waitForURL(/\/entrar$/, { timeout: 15000 });
      checar("celular emprestado: para a segunda conta 'Salvar a senha' vem desligado", (await p.getByRole("switch", { name: /Salvar a senha neste celular/ }).getAttribute("aria-checked")) === "false");
      await p.fill('input[type="tel"]', celAmigo);
      await p.fill('input[type="password"]', "senha12345");
      await p.click('button[type="submit"]');
      checar("amigo entra na conta dele no celular do dono", await emCasa());
      await p.goto(`${APP}/${D.slug}/conta`);
      const linhaDono = p.locator("li", { hasText: "Dono Celular" });
      await linhaDono.getByRole("button", { name: "Entrar" }).click();
      await p.waitForURL((u) => u.pathname === `/${D.slug}`, { timeout: 15000 }).catch(() => {});
      checar("em Minha conta, volta para a conta do dono num toque", await emCasa());
      const sessao = await p.evaluate(() => JSON.parse(localStorage.getItem("pocketbase_auth") || "{}").record?.nome);
      checar("a conta aberta agora é a do dono", sessao === "Dono Celular", sessao);

      await sairDoApp();
      // Espera a tela de entrada montar a lista depois de sair (no GitHub isso às vezes leva um instante).
      checar("o amigo aparece na lista, mas pede a senha", await p.getByRole("button", { name: /^Amigo Emprestado.*pede a senha/ }).waitFor({ timeout: 10000 }).then(() => true, () => false));
      await p.getByRole("button", { name: /^Amigo Emprestado/ }).click();
      checar("tocar no amigo preenche o celular dele e pede só a senha", (await p.locator('input[type="tel"]').inputValue()).replace(/\D/g, "") === celAmigo);
      await p.getByRole("button", { name: "Esquecer Amigo Emprestado" }).click();
      checar("o amigo tira a conta dele do celular", (await p.getByRole("button", { name: /^Amigo Emprestado/ }).count()) === 0);

      await api("PATCH", `/api/collections/usuarios/records/${dono.id}`, { token: ADM, body: { password: "outraSenha987", passwordConfirm: "outraSenha987" } });
      await p.getByRole("button", { name: /^Dono Celular/ }).click();
      await p.getByText(/venceu ou a senha mudou/).waitFor({ timeout: 15000 }).catch(() => {});
      checar("senha trocada: o acesso salvo deixa de valer e o app pede a senha nova", (await p.getByText(/venceu ou a senha mudou/).count()) === 1 && (await p.getByText("Minha conta").count()) === 0);
      const guardado = await p.evaluate(() => localStorage.getItem("lr_contas") || "");
      checar("a senha escrita nunca fica guardada no celular", !guardado.includes("senha12345") && !guardado.includes("outraSenha987"));
      checar("sem erros de JavaScript nas contas salvas", erros.length === 0, erros);
      await ctx.close();
    }

    console.log("\nTodas as telas de cada perfil abrem sem erro");
    for (const p of ["patrao", "gerente", "funcionario", "responsavel"]) {
      const page = paginas[p];
      for (const item of VE[p]) {
        await page.goto(`${APP}/${A.slug}/${ROTA[item]}`);
        await page.waitForTimeout(1500);
        const corpo = await page.locator("body").innerText();
        const quebrou = /Algo deu errado|Não foi possível carregar/i.test(corpo);
        checar(`${p}: ${item}`, !quebrou && new URL(page.url()).pathname.endsWith(ROTA[item]), corpo.slice(0, 200));
        await foto(p, `tela-${p}-${ROTA[item]}`);
      }
      for (const extra of ["conta"]) {
        await page.goto(`${APP}/${A.slug}/${extra}`);
        await page.waitForTimeout(800);
      }
    }
    await cli.goto(`${APP}/${A.slug}/conta`);
    await cli.getByRole("link", { name: "Política de privacidade" }).click();
    await cli.getByText("Quem cuida dos seus dados").waitFor({ timeout: 10000 }).catch(() => {});
    checar("cliente abre a política de privacidade", (await cli.locator("body").innerText()).includes("Lava Teste Navegador"));
    await paginas.patrao.goto(`${APP}/${A.slug}/cartaz`);
    await paginas.patrao.locator('[role="img"] svg').waitFor({ timeout: 10000 }).catch(() => {});
    checar("patrão gera o cartaz com QR Code do lava rápido", (await paginas.patrao.locator('[role="img"] svg').count()) === 1 && (await paginas.patrao.locator("body").innerText()).includes(`/${A.slug}`));
    await foto("patrao", "cartaz");
    for (const p of Object.keys(pessoas)) checar(`${p}: nenhum erro de JavaScript`, erros[p].length === 0, erros[p]);
  } finally {
    await navegador.close();
    // Empresa primeiro (leva junto lavagens, vendas e histórico do teste), depois as pessoas.
    for (const id of criados.empresas) await api("DELETE", `/api/collections/empresas/records/${id}`, { token: ADM });
    for (const id of criados.usuarios) await api("DELETE", `/api/collections/usuarios/records/${id}`, { token: ADM });
  }

  console.log(`\n${total - falhas}/${total} verificações passaram.`);
  process.exit(falhas ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
