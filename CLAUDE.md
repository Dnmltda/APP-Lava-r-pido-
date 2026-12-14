# DNM&LTDA Lava Rápido: guia para o Claude Code

App de fila e gestão para lava rápidos, da DNM&LTDA (dono: Diego). Cada lava rápido tem o seu
endereço (`/<slug>`), a sua equipe e os seus clientes. Escreva sempre em **português simples**.

No ar: https://seagreen-cattle-355822.hostingersite.com (Hostinger, Node.js).
Lava rápidos na produção (14/12/2026): `claude-teste`, `demo`, `dnmltda`.

## Regras do Diego (ler antes de qualquer trabalho)

@.claude/rules/seguranca.md
@.claude/rules/backup.md
@.claude/rules/fila.md
@.claude/rules/visual.md

## Jeito de trabalhar

- Planeje primeiro e espere o OK do Diego antes de construir.
- Antes de cada alteração, explique em poucas linhas o que muda e por quê.
- Nunca remova algo que já funciona. Melhore por cima.
- Fatias pequenas: cada uma com código, teste, commit em português e explicação curta.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Enviar ao GitHub (`git push`) só com OK do Diego. Envio ao GitHub NÃO muda a produção.
- Rode os testes (`scripts/testar-*.mjs`) antes de cada envio. Teste quebrado: corrija antes de seguir.
- Tela que mudou: conferir na prévia em modo celular (~390 px).
- Mantenha este arquivo atualizado com as decisões. Depois de publicar, mande ao Diego o link e o que mudou.

## Peças do sistema

| Parte | Onde | Observação |
|---|---|---|
| App (telas) | `web/` | React + Vite 8 + TypeScript 7 + Tailwind, PWA |
| Servidor | `pocketbase/` | PocketBase 0.40.4 compilado com push (`deploy/hostinger/pocketbase/main.go`) |
| Regras e coleções | `pocketbase/pb_migrations/` | uma migração por mudança, sempre com o "desfazer" |
| Rotas e lógica | `pocketbase/pb_hooks/*.pb.js` | código compartilhado em `lib.js` |
| Testes e operação | `scripts/` | testes `testar-*.mjs`, backup, criar empresa, limpeza |
| Automação | `.github/workflows/` | testes a cada envio, backup diário, criar lava rápido |
| Publicação | `deploy/hostinger/` | ver "Publicar" abaixo |

Perfis: patrão (dono), gerente, funcionário (com opção "responsável pela fila") e cliente.
O patrão libera por pessoa: lista de clientes, valores, câmeras (só ver) e catálogo (`perm_*` no vínculo).

## Rodar no computador

O PocketBase do projeto é compilado com Go (`scripts/compilar-pocketbase.sh`); no Windows o binário
fica em `pocketbase/bin/pocketbase.exe` (fora do Git).

```
cd pocketbase
LR_CAMERAS_LOCAL=1 ./bin/pocketbase.exe serve --dir <pasta-de-dados> --migrationsDir ./pb_migrations \
  --hooksDir ./pb_hooks --publicDir ../web/dist --http 127.0.0.1:8099
```

- Use uma pasta de dados de teste (nunca a de produção). Superusuário local criado com
  `pocketbase superuser upsert`; a senha fica num arquivo fora do projeto e nunca aparece no chat.
- No Windows os hooks não recarregam sozinhos: reinicie o servidor depois de mudar `pb_hooks`.
- `migrate down` pede confirmação: `echo y | ./bin/pocketbase.exe migrate down 1 ...`.
  Desfazer usa o arquivo da migração como está AGORA: desfaça antes de mudar o arquivo.
- Mudar coleção pelo painel/API local gera migração automática em `pb_migrations`: apague esse arquivo
  (não vai para o Git).
- App: `cd web && npm ci && npm run build` (o build confere os tipos).

## Testes

Todos rodam contra um servidor local: `PB_URL=http://127.0.0.1:8099 PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node scripts/testar-X.mjs`.
No servidor local, suba o limite de login antes da bateria (`node scripts/ci-limite-login.mjs 1000`) e volte
para 10 no fim, como o CI faz; senão o próprio administrador dos testes é bloqueado.

| Teste | O que garante |
|---|---|
| isolamento | lava rápido A nunca vê o B |
| fila, regras-fila | fila e as regras da seção 3.3 |
| vendas, paineis, financeiro | vendas, estoque, painéis, caixa, vales, holerites |
| avisos, novidades | avisos, avaliação, push |
| cameras, sensor, privacidade-cameras | câmeras, sensor e segredos das câmeras |
| permissoes, acessos | o que cada perfil pode fazer |
| fidelizacao, tamanhos | planos, agenda, orçamento, tamanhos dos carros |
| privacidade-clientes | equipe só vê cliente com permissão ou em atendimento |
| login-celular | 10 senhas erradas por celular bloqueiam 15 min |
| salvar-so-mudou | editar não desfaz o que outra pessoa salvou |
| empresa-desativada | lava rápido desativado fechado pela API |
| limpeza | travas do `limpar-producao.mjs` |
| rodizio-backup | rodízio e trava de tamanho (sem servidor) |
| backup | backup e restauração num servidor novo |
| navegador | fluxo completo no navegador, um celular por perfil (Playwright, roda no CI) |
| auditar-seguranca | regras exigem login, limites ligados, backup ligado |

Resultado em 14/12/2026: todos passando no computador e no GitHub.

## Publicar (Hostinger)

1. Testes verdes no GitHub ("Testar e publicar"). Sem isso, não publica.
2. Backup da produção antes, com tamanho e contagem conferidos (`backup.md`).
3. `./scripts/empacotar-hostinger.sh` gera `dist-hostinger/lava-rapido.zip` (Go, gcc e Node).
4. Pela API da Hostinger: gerar endereço de envio, enviar o pacote e iniciar o build Node.js
   (`entry_file=server.js`, Node 22). Ver `deploy/hostinger/README.md`.
5. Conferir `/api/health`, `/demo` nos 5 perfis e `/dnmltda`.
6. Mudou variável de ambiente: reimplantar (ver regra 5). Nunca mexer em `PB_DATA_DIR`.

O passo "publicar" do workflow é do Fly.io (alternativa, sem token configurado): ele pula sozinho.

## Decisões registradas

- 20/10/2026: repositório próprio; cliente entra pelo link/QR do lava rápido; empresa nova e primeiro
  patrão criados pela DNM&LTDA (`criar-empresa.mjs` ou workflow "Criar lava rápido"); demo em `/demo`.
- Slug e `ativo` da empresa só a DNM&LTDA muda. Remover alguém da equipe = desativar.
- Pagamento sempre no balcão, nunca no app.
- 14/12/2026 (revisão, Fase 2, lista aprovada):
  - limite de login por celular; limpeza da produção trancada (MANTER obrigatório, backup antes,
    conta ligada a lava rápido real nunca é apagada);
  - backup com rodízio diário/semanal/mensal, trava de tamanho e contagem por coleção;
  - editar manda só o que mudou e avisa conflito (`web/src/lib/salvar.ts`);
  - lava rápido desativado fechado pela API;
  - chave do sensor oculta e filtro disfarçado no tempo real barrado;
  - workflows no Ubuntu 24.04 e ações v7 (Node 24); limite de login folgado só no servidor de teste.

## Pendências (ver `docs/REVISAO-2026-12.md`, seção 7)

- Diego: baixar `diario_202610242015.zip` para comparar com o backup atual; dizer qual logo é a oficial
  (com ou sem frase) e se o tema escuro vira o padrão; autorizar (ou não) a leitura/instalação do Claude
  Security, da skill de auditoria da Cloudflare e do Playwright no computador.
- Médio: 10 edição de valores financeiros vira cancelar e lançar de novo; 11 estados das telas (404 com a
  marca, mensagens em português); 12 `criar-empresa.yml` mostra a senha inicial no resumo (trocar por link
  de primeiro acesso); 13 fontes no próprio servidor (LGPD); 14 visual novo DNM&LTDA em todas as telas.
- Baixo: 15 textos (travessões em Câmeras e Vitrine); 16 manifest com tipo errado; 17 README, checklist
  e ideias futuras.
- Antes de publicar na Hostinger: backup + conferência.
