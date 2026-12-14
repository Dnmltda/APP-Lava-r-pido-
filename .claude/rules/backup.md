# Backup

- Dentro do servidor: PocketBase faz `@auto_pb_backup...` todo dia às 06:00 UTC e guarda 7.
- Fora do servidor: workflow "Backup diário" (03:00 Brasília) roda `scripts/backup.mjs`, guarda o `.zip`
  e a contagem por coleção como artefato do GitHub por 90 dias.
- Rodízio dos `diario_*` no servidor: 7 diários + 1 por semana (5) + 1 por mês (12) (`rodizio-backup.mjs`).
- Trava de tamanho: backup novo com menos da metade do maior dos últimos 7 não apaga nada e deixa o
  workflow vermelho (código 3). Só passa com `PERMITIR_ENCOLHER=1`, e só depois de o Diego confirmar
  que a queda foi de propósito.
- Antes de mexer no banco de produção: gerar backup, baixar e conferir o tamanho e a contagem.
- Comparar dois backups sem restaurar: `node scripts/comparar-backups.mjs antigo.zip novo.zip`.
- Restaurar backup é destrutivo: só com OK do Diego. Restauração testada em `testar-backup.mjs`.
- Backups baixados ficam FORA do Git (ex.: `Documents\lava-rapido-backups`). Nunca coloque `.zip` de
  backup no repositório: tem dado pessoal.
- Situação em 14/12/2026: o backup diário falhava desde pelo menos 25/11; voltou a funcionar com o
  workflow novo. Produção tem 3 lava rápidos e nenhum movimento; o backup de 24/10 (2,42 MB) ainda está
  no servidor e a comparação com ele espera o Diego baixar o arquivo.
