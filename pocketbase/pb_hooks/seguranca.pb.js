/// <reference path="../pb_data/types.d.ts" />
// ETAPA 8 — Cabeçalhos de segurança em todas as respostas.
// As telas do app (fora de /api/ e /_/) também recebem uma política de conteúdo (CSP):
// só carregam scripts, estilos e dados do próprio endereço.
routerUse((e) => {
  const h = e.response.header();
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if (e.request.tls || e.request.header.get("X-Forwarded-Proto") === "https") {
    h.set("Strict-Transport-Security", "max-age=31536000");
  }
  const caminho = e.request.url.path;
  if (caminho.indexOf("/api/") !== 0 && caminho.indexOf("/_/") !== 0) {
    h.set("X-Frame-Options", "SAMEORIGIN");
    h.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; " +
        "font-src 'self' data: https://fonts.gstatic.com; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; " +
        "manifest-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'"
    );
  }
  return e.next();
});

// Revisão 12/2026: limite de senhas erradas POR CELULAR, além do limite por IP.
// Quem tenta adivinhar a senha de alguém trocando de internet (ou de IP) também é barrado.
// 10 senhas erradas em 15 minutos bloqueiam aquele celular por 15 minutos. Acertar zera.
onRecordAuthWithPasswordRequest((e) => {
  const LIMITE = 10;
  const JANELA_MS = 15 * 60 * 1000;
  const celular = String(e.identity || "").replace(/[^0-9]/g, "");
  if (!celular) return e.next();
  const chave = "lr_login_falhas_" + celular;
  const loja = $app.store();
  const agora = Date.now();
  let reg = loja.get(chave);
  if (reg && agora - reg.desde > JANELA_MS) {
    loja.remove(chave);
    reg = null;
  }
  if (reg && reg.n >= LIMITE) {
    throw new TooManyRequestsError("Muitas tentativas com este celular. Aguarde 15 minutos e tente de novo.");
  }
  try {
    e.next();
  } catch (err) {
    const atual = loja.get(chave);
    loja.set(chave, { n: (atual ? atual.n : 0) + 1, desde: atual ? atual.desde : agora });
    throw err;
  }
  loja.remove(chave);
}, "usuarios");
