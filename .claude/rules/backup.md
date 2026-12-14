# Backup

- Dentro do servidor: PocketBase faz `@auto_pb_backup...` todo dia às 06:00 UTC e guarda 7.
- Fora do servidor: workflow "Backup diário" (03:00 Brasília) roda `scripts/backup.mjs`, guarda o `.zip`
  e a contagem por coleção como artefato do GitHub por 90 dias.
- Rodízio dos `diario_*` no servidor: 7 diários + 1 por semana (5) + 1 por mês (12) (`rodizio-backup.mjs`).
- Trava de tamanho: compara só os DADOS (`data.db` dentro do zip), não o zip inteiro. O zip leva junto o
  histórico de acessos (`auxiliary.db`), que o PocketBase apaga sozinho e faz o tamanho variar muito.
  Dados novos com menos da metade do maior dos últimos 7: nada é apagado e o workflow fica vermelho
  (código 3). Só passa com `PERMITIR_ENCOLHER=1`, depois de o Diego confirmar que a queda foi de propósito.
- Antes de mexer no banco de produção: gerar backup, baixar e conferir o tamanho e a contagem.
- Comparar dois backups sem restaurar: `node scripts/comparar-backups.mjs antigo.zip novo.zip`.
- Restaurar backup é destrutivo: só com OK do Diego. Restauração testada em `testar-backup.mjs`.
- Backups baixados ficam FORA do Git (ex.: `Documents\lava-rapido-backups`). Nunca coloque `.zip` de
  backup no repositório: tem dado pessoal.
- 14/12/2026: o backup diário falhava desde pelo menos 25/11; voltou com o workflow novo. A "queda" de
  2,42 MB (24/10) para 0,25 MB foi só o histórico de acessos: os dados são iguais (0,68 MB) e hoje há mais
  registros. Cópias de 24/10 e 14/12 guardadas em `Documents\lava-rapido-backups`.
