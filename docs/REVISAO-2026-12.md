# Revisão geral do DNM&LTDA Lava Rápido (dezembro de 2026)

Fase 1: auditoria. Nada foi alterado no app, no banco nem na produção. Este arquivo é o único criado.

- Data: 14/12/2026
- Código revisado: branch `main`, último commit `380c989` (24/10/2026)
- Produção: https://seagreen-cattle-355822.hostingersite.com (`/api/health` respondendo)
- Como foi feito: leitura dos documentos e do código, servidor do app ligado **no computador** com banco vazio
  (para ler as regras de acesso reais e rodar os testes), visita às telas públicas da produção em tamanho de celular.
  Não entrei com nenhuma senha na produção.

---

## 1. Inventário

### 1.1 Telas e rotas por perfil (`web/src/App.tsx`)

Endereço de cada lava rápido: `/<slug>` (ex.: `/dnmltda`, `/demo`). A página `/` abre o último lava rápido usado.

| Tela | Rota | Patrão | Gerente | Funcionário (resp. fila) | Funcionário | Cliente |
|---|---|---|---|---|---|---|
| Início / fila do cliente | `/:slug` | ✅ | ✅ | ✅ | ✅ | ✅ |
| Entrar / Cadastro | `/entrar`, `/cadastro` | todos | | | | |
| Minha conta | `/conta` | ✅ | ✅ | ✅ | ✅ | ✅ |
| Fila da equipe (OS) | `/fila` | ✅ | ✅ | ✅ | ✅ | ❌ |
| Vendas | `/vendas`, `/vendas/nova`, `/vendas/:id` | ✅ | ✅ | ✅ (só as suas) | ✅ (só as suas) | ❌ |
| Painel do dia | `/painel` | ✅ | ✅ | com acesso "valores" | com acesso "valores" | ❌ |
| Dashboard | `/dashboard` | ✅ | ✅ | com acesso "valores" | com acesso "valores" | ❌ |
| Caixa, Fechamento | `/caixa`, `/fechamento` | ✅ | consulta / fecha o dia | com acesso | com acesso | ❌ |
| Histórico, Clientes, Reativar | `/historico`, `/clientes`, `/reativar` | ✅ | com acesso | com acesso | com acesso | ❌ |
| Minha área | `/minha-area` | | ✅ | ✅ | ✅ | |
| Equipe e área de cada pessoa | `/equipe`, `/equipe/:usuario` | ✅ | ❌ | ❌ | ❌ | ❌ |
| Avaliações / Avaliar | `/avaliacoes`, `/avaliar/:entrada` | ✅ (com nome) | ✅ (sem nome) | ✅ | ✅ | avalia |
| Câmeras | `/cameras` | ✅ | se liberado | se liberado | se liberado | ❌ |
| Serviços, Produtos, Planos, Tamanhos | `/servicos`, `/produtos`, `/planos`, `/tamanhos` | ✅ | se liberado (catálogo) | se liberado | se liberado | vê planos |
| Agendar, Orçamentos | `/agendar`, `/orcamentos` | responde | responde | | | pede |
| Configurações, Cartaz, Modo TV | `/configuracoes`, `/cartaz`, `/tv` | ✅ | | | | |
| Privacidade (LGPD) | `/privacidade` | todos | | | | |
| Qualquer outro endereço | `/:slug/*` | abre o Início (sem aviso de página inexistente) | | | | |

### 1.2 Coleções do PocketBase e regras de acesso (lidas do servidor rodando as migrações)

"Só admin" = ninguém do app mexe direto; só pelas rotas `/api/lr/*` ou pelo administrador.

| Coleção | Ler | Criar | Editar | Apagar |
|---|---|---|---|---|
| `empresas` | pública se ativa; patrão vê a desativada | só admin | patrão (sem mudar slug e ativo) | só admin |
| `usuarios` | a própria conta; equipe vê equipe; cliente só por patrão, acesso "clientes" ou em atendimento | só pela rota de cadastro | a própria (sem mudar celular) | só admin |
| `vinculos` | o próprio; patrão; equipe vê equipe | rotas | patrão (não promove a patrão, não mexe no próprio) | só admin |
| `auditoria` | só patrão | rotas/hooks | **ninguém, nem admin** | só empresas `teste-*` |
| `veiculos` | dono do carro; patrão; acesso "clientes"; em atendimento | o próprio cliente | o próprio (só cor/ativo; tamanho travado) | só admin |
| `servicos` | público se ativo; equipe | patrão ou acesso "catálogo" | idem | só admin |
| `produtos` | equipe | patrão ou acesso "catálogo" | idem | só admin |
| `fila_entradas`, `itens_pedido` | o cliente (os seus); equipe | só pelas rotas da fila | só pelas rotas | só admin |
| `fila_sinais` | público (só um número de versão) | só admin | só admin | só admin |
| `vendas`, `vendas_itens` | patrão, gerente, acesso "valores"; funcionário as suas | só pela rota | só pela rota | só admin |
| `lancamentos_caixa` | patrão, gerente, acesso "valores" | patrão | **patrão (inclusive o valor)** | só admin |
| `metas` | patrão, gerente, acesso "valores" | patrão | patrão | só admin |
| `regras_bonus` | só patrão | patrão | patrão | só admin |
| `vales`, `holerites` (arquivo protegido) | patrão; a própria pessoa | patrão | **patrão (inclusive valor e comprovante)** | só admin |
| `push_inscricoes` | o próprio | o próprio | só admin | o próprio |
| `push_chaves`, `servidor_segredos` | só admin | só admin | só admin | só admin |
| `avaliacoes` | o cliente (a sua); patrão (equipe lê pela rota, sem nome) | rota | só admin | só admin |
| `cameras` | patrão; acesso "câmeras" (sem endereço/token) | patrão | patrão | patrão |
| `camera_eventos` | patrão; acesso "câmeras" | só admin | só admin | só admin |
| `vistorias` (fotos protegidas) | cliente da entrada; equipe | patrão, gerente, resp. fila | só admin | só admin |
| `gastos_fixos` | patrão, gerente, acesso "valores" | patrão | patrão | só admin |
| `fechamentos_dia` (anexos protegidos) | patrão, gerente, acesso "valores" | patrão, gerente | **patrão e gerente (valores do dia)** | só admin |
| `planos` | logado (ativos); equipe | patrão | patrão | só admin |
| `assinaturas`, `agendamentos` | o cliente; equipe | rotas | rotas | só admin |
| `orcamentos` (fotos protegidas) | o cliente; equipe | o cliente (hook confere empresa, carro e serviço) | rotas | só admin |

Configurações do servidor: backup automático interno todo dia 03:00, guarda 7; limites por IP: API 600/min,
login 10 a cada 5 min (visitante), cadastro 20/hora, câmeras 900/min, sensor 600/min.

### 1.3 Rotas `/api/lr/*` (62 rotas e 6 tarefas agendadas)

- **Base**: `cadastro`, `entrar/{slug}`, `equipe`, `equipe/senha`, `modelos`, `meu-contato` (GET/POST)
- **Fila**: `fila-publica/{slug}`, `fila/entrar`, `fila/balcao`, `fila/reserva`, `fila/{id}/{acao}`, `fila/{id}/dados`,
  `fila/{id}/reposicionar`, `fila/{id}/substituir`, `fila/{id}/tipo`, `app-pendentes/{empresa}`, `app-aprovar`, `cliente-tipo`
- **Vendas**: `catalogo/{slug}`, `fila/{id}/produtos`, `itens/{id}/remover`, `itens/{id}/status`, `vendas`, `vendas/{id}/{acao}`
- **Painéis**: `painel/{empresa}`, `relatorio/{empresa}`, `minha-area/{empresa}`, `fechamento-mes/{empresa}`, `arquivo/{colecao}/{id}`
- **Avisos**: `push/chave`, `avaliar`, `avaliacao/{entrada}`, `avaliacao-pendente/{slug}`, `avaliacoes/{empresa}`, `meu-historico/{slug}`
- **Clientes**: `clientes/{empresa}`, `clientes/{empresa}/{usuario}`, `reativar/{empresa}` (GET/POST), `agendar`,
  `agendamentos/{id}/responder|cancelar`, `orcamentos/{id}/responder|decidir|cancelar`
- **Planos**: `planos/pedir`, `planos/{id}/decidir|cancelar`, `beneficio/{id}`, `beneficios/{empresa}`, `meus-planos/{slug}`
- **Câmeras**: `cameras/{id}/acesso`, `cameras/{id}/ver/{passe}/...`, `cameras/{id}/nova-chave`, `sensor/{chave}`, `sensor-verificar`
- **Tarefas agendadas**: aviso "já pode vir" (cada minuto), sensor de movimento (cada minuto), limpeza do sensor (diária),
  gastos fixos (06:10), backup interno (03:00)

### 1.4 Workflows do GitHub

| Workflow | Quando | O que faz | Observação |
|---|---|---|---|
| `testar-e-publicar.yml` | push no `main`, PR, manual | build, oxlint, 17 testes, navegador (Playwright), backup, auditoria | a parte "publicar" é para o **Fly.io**, que não é usado; a Hostinger é publicada à mão |
| `backup-diario.yml` | 03:00, manual | `scripts/backup.mjs` → artefato de 90 dias | depende dos secrets `PB_ADMIN_*` e da variável `APP_URL` (ver item 4) |
| `criar-empresa.yml` | manual | cria lava rápido e patrão | escreve a senha inicial do patrão no resumo da execução |

### 1.5 Scripts (`scripts/`)

- Testes: `testar-isolamento`, `-fila`, `-regras-fila`, `-vendas`, `-paineis`, `-avisos`, `-cameras`, `-sensor`, `-permissoes`,
  `-novidades`, `-acessos`, `-financeiro`, `-fidelizacao`, `-tamanhos`, `-privacidade-clientes`, `-privacidade-cameras`,
  `-backup`, `-navegador` (Playwright) e `auditar-seguranca.mjs`.
- Operação: `backup.mjs`, `criar-empresa.mjs`, `popular-demo.mjs`, `limpar-producao.mjs`, `empacotar-hostinger.sh`,
  `enviar-pacote-hostinger.sh`, `compilar-pocketbase.sh`, `baixar-pocketbase.sh`, `pb-reiniciar.sh`.

---

## 2. Comparação com o planejamento

Prova = teste automático rodado hoje no computador contra o servidor local (resultado na seção 2.4).

### 2.1 Permissões (seção 1.3 do planejamento)

| Item | Situação | Prova |
|---|---|---|
| Fila completa só para a equipe; cliente vê a pública | ✅ | regras de `fila_entradas`; `testar-permissoes` |
| Fila pública (primeiro nome + 3 últimos da placa, "Reservado") | ✅ | rota `fila-publica`; `testar-fila` |
| Entrar na fila só cliente; 1 entrada ativa por empresa | ✅ | `testar-fila` |
| Confirmar/recusar, cancelar, substituir, reposicionar, reservas: patrão, gerente, resp. fila | ✅ | `testar-regras-fila`, `testar-permissoes` |
| OS, baixa e venda por toda a equipe | ✅ | `testar-vendas`, `testar-permissoes` |
| Corrigir venda só o patrão, com motivo | ✅ | `testar-vendas` |
| Valores, metas, caixa: patrão e gerente | ✅ (e quem o patrão liberar: decisão do Diego) | `testar-acessos` |
| Ranking: funcionário vê só as próprias vendas | ✅ | regras de `vendas` |
| Avaliações: equipe sem nome, patrão com nome | ✅ | `testar-avisos` |
| Bônus, vales, holerites de todos só o patrão; cada um vê os seus | ✅ | `testar-paineis` |
| Câmeras só patrão | ⚠️ parcial de propósito: o patrão pode liberar "ver câmeras" (decisão do Diego); a configuração continua só dele | `testar-cameras`, `testar-privacidade-cameras` |
| Usuários e senhas só patrão | ✅ | `testar-isolamento` |
| Serviços, preços, produtos: só patrão | ⚠️ parcial de propósito: o patrão pode liberar "catálogo" | `testar-acessos` |
| "Gerente nunca altera nada dos outros" | ⚠️ o gerente edita o **fechamento do dia** que outra pessoa lançou (fica na auditoria) | regra de `fechamentos_dia` |
| Toda ação importante na auditoria | ✅ | hooks de auditoria |

### 2.2 Funcionalidades da Fase 1 (seção 1.4)

| Item | Situação |
|---|---|
| Cadastro por celular com veículo (placa inteira ou 3 últimos) | ✅ |
| Fila pública + entrar com serviço e carrinho (sem pagamento) | ✅ |
| Pedido de busca (leva e traz) | ✅ |
| OS automática | ✅ |
| Confirmar, recusar, cancelar, cancelar e substituir, reposicionar | ✅ |
| Reservas com previsão | ✅ |
| Aviso por notificação + botão de WhatsApp | ✅ (iPhone só com o app na Tela de Início) |
| Baixa com quem lavou | ✅ |
| Venda por funcionário, bloqueio, estoque baixando | ✅ (ver problema A1: o formulário de produto pode desfazer a baixa do estoque) |
| Avaliação (funcionário, atendimento, ambiente) | ✅ |
| Painel do patrão, do gerente, área do funcionário | ✅ |
| Gestão da equipe, bônus, comissão, vales, holerites | ✅ |
| Câmeras (só visualização) | ✅ (falta testar com um DVR de verdade) |
| Configuração por empresa (logo, cor, capacidade, tolerância, textos) | ✅ |
| Fase 2 já adiantada: planos, fidelidade, reativar clientes, agendamento, orçamento, fotos antes/depois | ✅ (feito a pedido do Diego) |
| Fase 2 pendente: foto automática na baixa, WhatsApp automático, código por SMS | ❌ guardado em `IDEIAS-FUTURAS.md` |

### 2.3 Regras da fila (seção 3.3)

| Regra | Situação | Prova |
|---|---|---|
| 1. Ordem de entrada | ✅ | `testar-fila` |
| 2. Ninguém fura a fila | ✅ | `testar-regras-fila` (15 chegadas) |
| 3. Capacidade N | ✅ | `testar-regras-fila` |
| 4. Tempo por serviço → previsão | ✅ | `testar-regras-fila` |
| 5. Reservas encaixadas, público vê "Reservado" | ✅ | `testar-regras-fila` |
| 6. Fila atrasada pela equipe mantém a sequência | ✅ | `testar-regras-fila` |
| 7. Tolerância e "próximo que está no local" | ✅ | `testar-regras-fila` |
| 8. Reposicionar sem punir | ✅ | `testar-regras-fila` |
| 9. Cancelar: todos sobem | ✅ | `testar-regras-fila` |
| 10. Cancelar e substituir só no momento | ✅ | `testar-regras-fila` |
| 11. Auditoria de substituição e reposicionamento | ✅ | `testar-regras-fila` |

### 2.4 Testes rodados hoje (servidor local, banco vazio)

**17 testes, 1.036 verificações, todas passaram.**

| Teste | Resultado | Teste | Resultado |
|---|---|---|---|
| isolamento | 78/78 | permissões (tabela 1.3) | 163/163 |
| fila | 57/57 | novidades | 68/68 |
| regras da fila | 49/49 | acessos | 49/49 |
| vendas | 53/53 | financeiro | 100/100 |
| painéis | 59/59 | fidelização | 64/64 |
| avisos | 31/31 | tamanhos | 34/34 |
| câmeras | 60/60 | privacidade dos clientes | 45/45 |
| sensor | 41/41 | privacidade das câmeras | 37/37 |
| backup e restauração | 8/8 | | |

Os testes passam, mas **não cobrem** os problemas das seções 3 e 5 (por exemplo, o estoque sobrescrito e o
cabeçalho de IP). Cada correção da Fase 2 vai ganhar o seu teste.

O teste no navegador (`testar-navegador.mjs`, Playwright) não foi rodado hoje: precisa instalar o Playwright e o
Chromium no computador (pacote novo, ver regra 6). Ele roda no GitHub a cada push.

---

## 3. Os 10 erros que já se repetiram nos apps da DNM&LTDA

| # | Erro | Situação | O que encontrei |
|---|---|---|---|
| 1 | Permissão só na tela | ✅ ok | Toda permissão está nas regras do PocketBase ou nas rotas. `web/src/lib/permissoes.ts` é só espelho para a tela. |
| 2 | Financeiro ou histórico apagável/editável | ⚠️ parcial | Ninguém apaga pela API e a auditoria é imutável. Mas o **patrão edita o valor** de lançamentos de caixa, vales e holerites (pode trocar o comprovante do vale sem que o arquivo antigo fique guardado), e **patrão e gerente editam** o fechamento do dia. Fica na auditoria, mas o planejamento diz "cancela, não apaga". Por fora da API, o administrador apaga tudo (é o que o `limpar-producao.mjs` faz). |
| 3 | Relação com registro de outra empresa/pessoa | ✅ ok | Regras conferem `@request.body.empresa` e o vínculo; orçamento confere carro e serviço; vales/holerites conferem que o funcionário é da empresa. |
| 4 | Teste sem banco real / publicação sem teste | ⚠️ parcial | Os testes usam um PocketBase de verdade (bom). Mas a **publicação na Hostinger é manual** e não exige os testes verdes; a parte automática do workflow publica no Fly.io, que não é usado. |
| 5 | Limite de login confiando em cabeçalho de IP | ❌ **risco** | O servidor confia nos cabeçalhos `X-Real-IP`, `X-Forwarded-For`, `CF-Connecting-IP` e `Fly-Client-IP` (migração `1792500001`). Se a CDN da Hostinger não apagar esses cabeçalhos quando vêm do celular, qualquer um troca o "IP" a cada tentativa e o limite de 10 logins a cada 5 min deixa de valer. **Precisa de um teste controlado** para confirmar. |
| 6 | Campo secreto filtrável | ⚠️ parcial | `gateway_token`, `chave_sensor` e `endereco_stream` das câmeras são campos comuns, protegidos por uma **lista de palavras proibidas** no filtro e no tempo real. Funciona nos testes, mas é frágil: no tempo real o filtro vai dentro de um JSON, onde dá para escrever letras com código (`gateway_token`) e a lista não pega. Só afeta quem tem "ver câmeras". A correção certa é marcar os campos como ocultos. A confirmar com teste. |
| 7 | Erro cru, carregando infinito, sem 404 | ⚠️ parcial | Há estados de carregando, vazio, erro e sem internet. Mas: rota `/api/lr/qualquer-coisa` devolve a página do app (código 200) em vez de erro; `/<slug>/endereco-errado` abre o Início sem avisar; a página "Lava rápido não encontrado" não tem a marca; mensagens do PocketBase em inglês podem aparecer cruas; Cartaz, Modo TV e Privacidade não mostram erro se a carga falhar. |
| 8 | Acesso que não acaba | ⚠️ parcial | Pessoa desativada perde o acesso na hora (as regras olham `vinculo.ativo`) ✅. Convite só pelo patrão ✅. Mas **empresa desativada** só some para visitante e cliente novo: a equipe continua usando a API normalmente (as regras não olham `empresa.ativo`). |
| 9 | Backup que não existe de fato | ❌ **risco** | Ver item 4. O backup interno fica no mesmo servidor dos dados. A cópia fora (GitHub) depende de secrets que, pelo `CHECKLIST-PRONTO.md`, ainda não foram cadastrados, e há indício de que ela não roda (o backup de 24/10 ainda está no painel). |
| 10 | Gravar o registro inteiro e desfazer a mudança de outra pessoa | ❌ **encontrado** | A tela de **Produtos** grava o estoque inteiro do formulário: se uma venda baixou o estoque enquanto o patrão editava o preço, salvar volta o estoque antigo. O mesmo tipo de problema em **Fechamento do dia** (patrão e gerente sobrescrevem um ao outro), **Configurações** (textos de aviso) e **Tamanhos** (tabela inteira). |

---

## 4. Backup

### 4.1 Backup de 03/11 (~250 KB) contra o de 24/10 (~2,4 MB)

**Não consegui abrir os arquivos**: eles ficam na pasta de dados do servidor (fora da pasta pública) e o conector da
Hostinger só lista a pasta pública. Para baixar pelo painel `/_/` eu precisaria da senha do administrador, que não
devo pedir no chat. Por isso a confirmação depende de um passo seu (seção 8).

O que o código mostra, e por que a suspeita faz sentido:

1. `scripts/popular-demo.mjs` cria **30 dias de movimento fictício** na demo (fila, vendas, avaliações, caixa). É isso
   que deixa o banco grande.
2. `scripts/limpar-producao.mjs --executar` apaga esse movimento da demo, apaga as empresas `teste-*` e **apaga todas
   as contas, menos uma lista de celulares** (`MANTER`). Quando apaga uma conta, o PocketBase apaga junto os vínculos,
   os carros e as inscrições de aviso dela (apagamento em cascata).
3. A lista `MANTER` padrão é `11920000001` a `11920000005`. Os celulares da demo no README são `11900000001` a
   `11900000005`. Ou seja: se o script rodou com a lista padrão, **apagou também as contas da demo** e qualquer conta
   real que existisse, com os carros delas. (A demo pode ter sido recriada depois.)
4. A auditoria não é apagada (regra do sistema), então ela continua mostrando o que existia.

Conclusão provável: a queda de tamanho veio da limpeza, que apagou dados fictícios **e** contas. Para confirmar, comparo
a quantidade de registros por coleção nos dois arquivos, sem restaurar nada.

**Risco sério do script**: ele não gera backup antes, a lista padrão está errada e ele apaga contas de qualquer
empresa, inclusive de lava rápidos reais como o `/dnmltda`. Proposta: só rodar com backup recém-feito, com a lista
`MANTER` obrigatória e **nunca** apagar conta que tenha vínculo com empresa que não seja `teste-*` ou `demo`.

### 4.2 Proteção do rodízio (`scripts/backup.mjs`)

Hoje: guarda os 7 `diario_*` mais recentes e apaga o resto, sem olhar tamanho. Um banco esvaziado por engano empurra
os backups bons para fora em 7 dias. Além disso, o PocketBase guarda outros 7 backups automáticos próprios, no mesmo disco.

Proposta (as duas juntas):

1. **Rodízio avô-pai-filho**: manter os 7 diários + 1 por semana (últimas 5) + 1 por mês (últimos 12).
2. **Trava de tamanho**: se o backup novo tiver menos da metade do maior dos últimos 7, não apagar nada, marcar o
   workflow como "atenção" (falha amarela) e avisar. O Diego decide.
3. Mostrar no resumo do workflow o tamanho de cada backup e a contagem de registros por coleção.

### 4.3 Avisos do GitHub Actions

- As actions `checkout@v4`, `setup-node@v4`, `setup-go@v5` e `upload-artifact@v4` rodam em Node 20, que foi
  descontinuado. Atualizar para as versões que rodam em Node 24 (conferir a versão mais nova de cada uma na hora).
- `runs-on: ubuntu-latest` vai mudar sozinho para o Ubuntu 26. Fixar `ubuntu-24.04` agora e testar o 26 num PR separado.
- `superfly/flyctl-actions/setup-flyctl@master` usa a versão "do dia" de terceiros. Fixar numa versão, ou retirar o
  job de publicação no Fly, que não é usado.
- `backup-diario.yml` usa por padrão um endereço do Fly.io se a variável `APP_URL` não existir. Melhor falhar com
  mensagem clara.

---

## 5. Segurança

### 5.1 Ferramentas pedidas

- **Plugin Claude Security (`/claude-security`)**: não está instalado neste computador. Precisa da sua autorização
  para instalar (regra 6). Por enquanto fiz a revisão manual abaixo.
- **Security Audit da Cloudflare (`cloudflare/security-audit-skill`)**: não instalei. Antes de instalar, leio o que
  ela roda, a licença e a data da última atualização e mostro o resumo.

### 5.2 Achados da revisão manual, por gravidade

**Crítico**
- S1. Limite de login pode ser burlado trocando o cabeçalho de IP (erro 5). A confirmar com teste controlado.
- S2. `limpar-producao.mjs` apaga contas reais e histórico sem backup e com a lista padrão errada (item 4.1).
- S3. Cópia de backup fora do servidor provavelmente não está rodando (erro 9).

**Alto**
- S4. Empresa desativada continua acessível pela equipe (erro 8).
- S5. Segredos das câmeras protegidos por lista de palavras (erro 6), com possível desvio pelo tempo real.
- S6. Formulários que sobrescrevem dados de outras pessoas, principalmente o estoque (erro 10).
- S7. Publicação na Hostinger sem exigir testes verdes (erro 4).

**Médio**
- S8. Valores financeiros editáveis pelo patrão (e fechamento pelo gerente), comprovante de vale trocável (erro 2).
- S9. `criar-empresa.yml` escreve a senha inicial do patrão no resumo do GitHub (regra 2: nada de senha em log).
  Melhor: o patrão cria a senha no primeiro acesso, com um link de uso único.
- S10. Fontes carregadas do Google: o IP de cada cliente vai para o Google (LGPD). Melhor hospedar as fontes no app.
- S11. A senha da demo (`demo12345`) está no README e no workflow. Na demo tudo bem, mas conferir que nenhuma conta
  demo tem vínculo com lava rápido real.
- S12. Política de privacidade marcada como "revisar com advogado antes de vender em escala" (checklist).

**Baixo**
- S13. `/api/lr/rota-que-nao-existe` responde 200 com a página do app (deveria ser erro 404).
- S14. O `manifest.webmanifest` sai como `text/plain`; o registro do app instalável (`sw.js`) falhou uma vez no
  navegador de teste. A confirmar num celular.

**O que está bom** (para não mexer): auditoria imutável, arquivos protegidos com passe próprio, câmeras com passe de
10 minutos, cabeçalhos de segurança (CSP, HSTS, anti-clickjacking), senha fraca recusada, coleção `users` padrão
removida, isolamento entre empresas testado.

---

## 6. Visual (comparado com o padrão DNM&LTDA)

Telas públicas vistas na produção em 375 px: página inicial, Entrar, Cadastro e endereço inexistente.

| Ponto do padrão | Situação |
|---|---|
| Nome com "DNM&LTDA" | ✅ "DNM&LTDA Lava Rápido" |
| Assinatura "Developed by DNM&LTDA Technology" | ✅ (`componentes/Marca.tsx`) |
| Logo oficial | ⚠️ o app usa a versão **"com frase"** (Tecnologia & Soluções Digitais). A pasta oficial tem também a versão **sem frase** (de 22/23/10). Preciso que você diga qual é a de 23/10 para guardar no repositório. |
| Paleta marinho, dourado, creme | ⚠️ as cores existem, mas o fundo padrão é cinza-azulado `#ECEEF4`, o botão principal é **azul royal** (não dourado) e o status "cancelado" é cinza `#6B7280`. |
| Tema escuro padrão | ❌ o padrão é claro. (O planejamento de 19/10 dizia "claro padrão"; o padrão novo diz "escuro". Decisão sua.) |
| Fontes Playfair Display + Montserrat | ✅ |
| Pílulas douradas, cartões pergaminho, coroinha | ⚠️ coroa 3D girando no "carregando" ✅; campos em creme ✅; pílulas e cartões pergaminho pouco usados |
| Animação só onde ajuda e respeitando "reduzir movimento" | ✅ (`lib/animacao.ts`, `index.css`) |
| Página 404 com a marca | ❌ texto simples em fundo cinza |
| Sem "cara de IA" | ✅ sem Inter/Arial, sem roxo-azul, sem animação em tudo. ⚠️ cinza sobre fundo claro em textos de apoio; alguns cards dentro de cards no Dashboard (a conferir tela a tela) |
| Textos sem travessão | ⚠️ 6 textos na tela têm travessão (Câmeras 4, Vitrine 1, Câmeras/placeholder 1) |
| White-label do lava rápido | ✅ logo e cor da empresa; moldura e assinatura da DNM&LTDA |

---

## 7. Lista de correções em ordem de prioridade

Tempo = trabalho do Claude com teste. Risco = chance de atrapalhar o que já funciona.

### Crítico
| # | Correção | Tempo | Risco |
|---|---|---|---|
| 1 | Confirmar e corrigir o limite de login: confiar só no cabeçalho que a Hostinger realmente define (ou contar tentativas também por celular) | 2 h | baixo |
| 2 | Comparar os backups de 24/10 e 03/11 (com os arquivos que você baixar) e relatar | 1 h | nenhum |
| 3 | Backup: rodízio diário/semanal/mensal + trava de tamanho + resumo com contagem; conferir que a cópia no GitHub roda de verdade | 3 h | baixo |
| 4 | Trancar o `limpar-producao.mjs`: backup antes, `MANTER` obrigatório, nunca tocar contas de empresas reais | 1 h | baixo |

### Alto
| # | Correção | Tempo | Risco |
|---|---|---|---|
| 5 | Estoque e outros formulários: gravar só o que mudou e recusar se outra pessoa mudou antes ("alguém alterou, recarregue") | 4 h | médio |
| 6 | Empresa desativada: equipe e clientes perdem o acesso na API | 3 h | médio (mexe em muitas regras; os testes cobrem) |
| 7 | Câmeras: campos secretos ocultos de verdade | 2 h | baixo |
| 8 | Workflows: Node 24, Ubuntu fixo, tirar Fly.io, publicação na Hostinger só com testes verdes | 3 h | baixo |
| 9 | `CLAUDE.md`, `.claude/rules/*.md`, hook anti-segredo e `.claude/settings.json` (seção 5 do pedido) | 2 h | nenhum |

### Médio
| # | Correção | Tempo | Risco |
|---|---|---|---|
| 10 | Financeiro: valor não se edita, só se cancela e lança de novo; comprovante antigo fica guardado | 3 h | médio |
| 11 | Estados de tela completos: 404 com a marca, rota de API inexistente com erro, mensagens do servidor em português, erro em Cartaz/TV/Privacidade | 4 h | baixo |
| 12 | Senha inicial do patrão fora do log do GitHub (link de primeiro acesso) | 3 h | baixo |
| 13 | Fontes hospedadas no próprio app (LGPD) | 1 h | baixo |
| 14 | Visual DNM&LTDA novo em todas as telas (tema escuro padrão, botão dourado, pílulas, cartões pergaminho, logo oficial) | 3 a 5 dias | médio (muitas telas; testar perfil por perfil) |

### Baixo
| # | Correção | Tempo | Risco |
|---|---|---|---|
| 15 | Revisão de textos (sem travessão, tom DNM&LTDA) | 3 h | baixo |
| 16 | Manifest com tipo certo e conferência do app instalável no celular | 1 h | baixo |
| 17 | Atualizar README, CHECKLIST e IDEIAS-FUTURAS (WhatsApp oficial, vídeo de lançamento, fidelização) | 2 h | nenhum |

---

## 8. O que preciso do Diego

1. **Aprovar esta lista** (ou mudar a ordem).
2. **Backups**: no painel `/_/` → Settings → Backups, baixar `diario_202610242015.zip` e o de 03/11 e colocar numa
   pasta (ex.: `Documents\lava-rapido-backups`, fora do Git). Eu comparo sem restaurar.
3. **GitHub**: abrir Actions → "Backup diário" e me dizer se as últimas execuções estão verdes ou vermelhas
   (o conector do GitHub falhou ao conectar nesta sessão).
4. **Logo**: qual arquivo é o oficial de 23/10: o "com frase" ou o sem frase?
5. **Tema**: escuro como padrão (padrão novo) ou claro (planejamento antigo)?
6. **Instalações**: autoriza eu ler e depois instalar o plugin Claude Security e a skill da Cloudflare? E o Playwright no
   computador, para rodar o teste de navegador antes de cada publicação?

---

## 9. Andamento da Fase 2 (lista aprovada pelo Diego em 14/12/2026)

| # | Item | Situação | Prova |
|---|---|---|---|
| 1 | Limite de login | ✅ feito. Na produção o limite por IP **resiste** a cabeçalho falso (11ª tentativa com IP falso bloqueada, conferido em 14/12). Foi acrescentado um limite por celular: 10 senhas erradas em 15 min bloqueiam aquele celular, mesmo trocando de IP | `testar-login-celular.mjs` 7/7 |
| 2 | Comparar backups 24/10 e 03/11 | ⏳ esperando os arquivos. Ferramenta pronta: `scripts/comparar-backups.mjs` (só lê, não restaura) | testada com dois backups locais |
| 3 | Backup: rodízio, trava, resumo | ✅ feito no código; vale no GitHub depois do envio | `testar-rodizio-backup.mjs` 15/15 + trava conferida num servidor local |
| 4 | Trancar `limpar-producao.mjs` | ✅ feito | `testar-limpeza.mjs` 14/14 |

Todos os 20 testes passaram no servidor local depois das mudanças (1.072 verificações), e o build do app também.
Observação: um backup de banco **vazio** gerado no computador tem cerca de 0,46 MB. O de 03/11 na produção
tem cerca de 250 KB, menos que um banco vazio. A comparação do item 2 vai mostrar se ele está incompleto.

### 9.1 Conferido no GitHub em 14/12/2026

- **Backup diário**: falhou todo dia (pelo menos de 25/11 a 13/12). Rodado à mão com o workflow novo, **funcionou**:
  `diario_20261214170855.zip` com 0,25 MB, guardado como artefato por 90 dias. A trava avisou corretamente
  que ele tem menos da metade do maior dos últimos 7 (2,42 MB), e nada foi apagado no servidor.
  Contagem na produção hoje: 3 lava rápidos, 11 usuários, 13 vínculos, 11 serviços, 4 produtos, 1 câmera,
  32 eventos de câmera e **nenhuma** venda, fila, caixa, vale ou holerite.
- **Testar e publicar**: vermelho desde antes da revisão, sempre no passo "Acessos". Causa: no servidor de teste todos
  os scripts entram pelo mesmo IP e o limite de 10 logins a cada 5 minutos travava o administrador dos testes.
  Corrigido no servidor de teste apenas (`scripts/ci-limite-login.mjs`), produção sem mudança.
- O passo "publicar" do workflow ainda aponta para o Fly.io (item 8 da lista). A Hostinger só recebe versão nova
  quando o Claude empacota e envia pela API, então um envio ao GitHub não muda a produção.
