# Fila (coração do app, seção 3.3 do planejamento)

Status: `pendente` → `confirmado` → (`avisado`) → `no_local` → `lavando` → `pronto` → `finalizado`.
Saídas: `recusado` (só de `pendente`) e `cancelado` (de qualquer status de espera).
Espera = pendente, confirmado, avisado, no_local. Ativos = espera + lavando + pronto.

Regras que não podem quebrar (testadas em `testar-fila.mjs` e `testar-regras-fila.mjs`):
- Ninguém fura a fila: cliente novo entra no fim. Exceção: passa na frente de reserva marcada para mais
  tarde só se isso não atrasar a reserva.
- Reserva encaixa antes do primeiro carro cuja previsão passa do horário e nunca começa antes dele.
  O público vê só "Reservado".
- Fila atrasada pela equipe: a ordem não muda; o app recalcula a previsão.
- Tolerância (padrão 10 min): passou, o cartão fica "Atrasado X min" e o próximo que está no local pode
  começar sem alerta. O atrasado continua na vez dele.
- Reposicionar ("chega em X min") mostra antes de aplicar e nunca leva ninguém para a frente.
- Cancelar: a vaga some. Cancelar e substituir: só no momento, por um cliente que está no local.
- Iniciar um carro com outros na frente pede confirmação e vai para a auditoria.
- Cliente de balcão entra confirmado, no fim. Cliente com app: 1 entrada ativa por lava rápido.
- Visão pública: primeiro nome, 3 últimos da placa, posição, status e previsão. Nada além disso.
- Tempo real: o proxy da Hostinger bloqueia SSE, então as telas atualizam a cada 10 s.
- Tudo pelas rotas `/api/lr/fila/*` e registrado na auditoria (antes, depois, motivo, quem).
