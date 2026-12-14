#!/usr/bin/env node
// SÓ PARA O SERVIDOR DE TESTE (GitHub Actions ou computador). Muda o limite "*:auth"
// (tentativas de login por IP a cada 5 minutos). No teste, todos os scripts entram pelo
// mesmo endereço (127.0.0.1) e o limite de 10 travava o próprio administrador dos testes.
// O workflow sobe para 1000 no começo e volta para 10 antes da auditoria de segurança.
//
//   PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node scripts/ci-limite-login.mjs 1000
// Recusa qualquer servidor que não seja local.

const PB = process.env.PB_URL || "http://127.0.0.1:8090";
const { PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD } = process.env;
const limite = Number(process.argv[2]);
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(PB)) {
  console.error("Recusado: este script só roda contra um servidor local de teste.");
  process.exit(2);
}
if (!PB_ADMIN_EMAIL || !PB_ADMIN_PASSWORD || !(limite > 0)) {
  console.error("Uso: PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node scripts/ci-limite-login.mjs <limite>");
  process.exit(2);
}

async function api(method, path, token, body) {
  const res = await fetch(PB + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

// O próprio login do administrador pode estar bloqueado: espera a janela passar (até 6 min).
let login;
for (let i = 0; i < 72; i++) {
  login = await api("POST", "/api/collections/_superusers/auth-with-password", null, { identity: PB_ADMIN_EMAIL, password: PB_ADMIN_PASSWORD });
  if (login.status !== 429) break;
  await new Promise((r) => setTimeout(r, 5000));
}
if (login.status !== 200) {
  console.error(`Login do administrador falhou (${login.status}).`);
  process.exit(1);
}
const token = login.data.token;
const s = (await api("GET", "/api/settings", token)).data;
const regras = s.rateLimits.rules.map((r) => (r.label === "*:auth" ? { ...r, maxRequests: limite } : r));
const r = await api("PATCH", "/api/settings", token, { rateLimits: { ...s.rateLimits, rules: regras } });
if (r.status !== 200) {
  console.error("Não salvou o limite:", r.status);
  process.exit(1);
}
console.log(`Limite de login no servidor de teste: ${limite} a cada 5 minutos por IP.`);
