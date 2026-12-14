#!/usr/bin/env node
// Trava de segredo (regra 2 do Diego): roda antes de o Claude escrever um arquivo ou rodar um
// comando neste projeto. Se o texto parecer senha, chave ou token de verdade, bloqueia e explica.
// Os valores de TESTE do projeto (servidor local e CI) são permitidos.
// Segredo de verdade vai no painel da Hostinger, nos Secrets do GitHub ou no .env.local (fora do Git).

import fs from "node:fs";

// Valores de teste e de exemplo que já estão no projeto. Senha de teste começa com "Teste-".
const PERMITIDOS = ["SenhaCI-123456", "senha12345", "SenhaForte123", "ci@teste.local", "local@teste.local", "Teste-"];

const PADROES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "chave privada"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/, "token do GitHub"],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}\b/, "token do GitHub"],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{30,}\b/, "chave de API"],
  [/\bAKIA[0-9A-Z]{16}\b/, "chave da AWS"],
  [/\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}/, "token de login (JWT)"],
  [/\bBearer\s+[A-Za-z0-9._-]{30,}/, "token de acesso"],
  [/\bfo1_[A-Za-z0-9_-]{30,}/, "token do Fly.io"],
  // NOME_DO_SEGREDO=valor (ou : "valor") com valor escrito por extenso
  [
    /\b[A-Z0-9_]*(?:PASSWORD|PASSWD|SENHA|SECRET|TOKEN|API_KEY|PRIVATE_KEY)\b["']?\s*[:=]\s*["']?(?!\$|process\.env|<|\.\.\.|\*\*\*)([^\s"'`,;)]{8,})/,
    "senha ou token escrito por extenso",
  ],
];

let entrada = "";
try {
  entrada = fs.readFileSync(0, "utf8");
} catch {
  process.exit(0);
}
let dados;
try {
  dados = JSON.parse(entrada);
} catch {
  process.exit(0);
}
const t = dados.tool_input || {};
const textos = [t.content, t.new_string, t.command, ...(Array.isArray(t.edits) ? t.edits.map((x) => x.new_string) : [])].filter((x) => typeof x === "string");

for (const texto of textos) {
  for (const [re, tipo] of PADROES) {
    // Confere TODAS as ocorrências (um valor de teste no começo não libera um segredo depois).
    const suspeito = [...texto.matchAll(new RegExp(re.source, re.flags + "g"))].find((m) => !PERMITIDOS.some((p) => (m[1] || m[0]).includes(p)));
    if (!suspeito) continue;
    process.stderr.write(
      `Bloqueado pela trava de segredo do projeto: parece ${tipo}. ` +
        "Não escreva senha, chave ou token no código, no chat, em commit ou em log. " +
        "Peça ao Diego para colar o segredo no lugar certo (Hostinger, Secrets do GitHub ou .env.local fora do Git).\n",
    );
    process.exit(2);
  }
}
process.exit(0);
