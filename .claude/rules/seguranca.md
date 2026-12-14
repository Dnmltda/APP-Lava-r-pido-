# Regras de segurança (decididas pelo Diego, valem sempre)

1. Trabalhe só na pasta deste projeto. Não abra, altere nem apague nada de outros projetos
   (APP OBRA, Central, Asta, Woltrix, Navarro) nem pastas pessoais.
2. Nunca escreva senha, chave, token ou segredo no código, no chat, em commit, em log ou em arquivo.
   Quando precisar de um segredo, pare e peça para o Diego colar no lugar certo: painel da Hostinger,
   Secrets do GitHub ou `.env.local` fora do Git. A trava `.claude/hooks/bloquear-segredo.mjs` bloqueia
   o que parece segredo; senha de teste começa com `Teste-` (ou é uma das do CI).
3. Nada destrutivo sem o OK do Diego: apagar arquivo, apagar registro, migração que remove campo ou
   coleção, `git push --force` (proibido no settings), restaurar backup,
   `scripts/limpar-producao.mjs --executar`.
4. Produção só depois de testar. Antes de qualquer mudança no banco de produção, gere um backup e confira
   o tamanho dele (ver `backup.md`).
5. Hostinger: salvar uma variável de ambiente NÃO reinicia o site. Depois de mudar variável:
   Implantações → Reimplantar → "Usar arquivos anteriores" → Salvar e reimplantar. Não mexa em `PB_DATA_DIR`.
6. Não instale plugin, skill, extensão ou pacote novo sem ler antes o que ele roda (hooks, scripts de
   instalação), a licença e quando foi atualizado. Mostre o resumo ao Diego e espere o OK.
7. LGPD: o mínimo de dados, nada de dado pessoal em URL ou log (celular aparece só com os 4 últimos
   dígitos), e uma política de privacidade por lava rápido.
8. Nenhum pagamento dentro do app. Decisão fixa do Diego: tudo é pago no balcão.

## Como a segurança do app funciona (não desfazer)
- Toda coleção ligada a um lava rápido filtra por empresa e por papel nas regras da API. A empresa A nunca
  vê a B (`testar-isolamento.mjs`).
- Lava rápido desativado (`empresas.ativo = false`) fica fechado para todos pela API: toda regra das
  coleções com `empresa` termina com `&& empresa.ativo = true` (migração 1794100000). Coleção nova com
  campo `empresa` precisa da mesma condição.
- Mudanças da fila só pelas rotas `/api/lr/fila/*`. Auditoria não pode ser editada nem apagada.
- Login: 10 tentativas a cada 5 min por IP (Hostinger não deixa IP falso passar, conferido em 14/12/2026)
  e 10 senhas erradas por celular a cada 15 min, mesmo trocando de IP (`seguranca.pb.js`).
- Câmeras: o token do gateway nunca sai do servidor; a chave do sensor é campo oculto (só o dono recebe);
  filtros por campos de câmera são barrados também no tempo real, já decodificados.
- Função escrita fora de um handler de hook não é vista dentro dele: código compartilhado vai em `lib.js`.
- Em hook JSVM, `field.type` é função: use `f.type()`.
- Campo oculto (`hidden`) é ignorado quando enviado por quem não é administrador: não oculte campo que o
  dono precisa gravar.
