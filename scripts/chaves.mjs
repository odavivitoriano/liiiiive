// tenda_____00 · grava site/_cf.php com as chaves da Cloudflare (vindas dos Secrets do GitHub).
// O arquivo vai para o servidor junto com o site, mas não abre pelo navegador (começa com "_") e
// nunca entra no repositório (.gitignore). Sem as chaves, a transmissão pela Cloudflare fica desligada.
import fs from "node:fs/promises";

const DESTINO = "site/_cf.php";
const ler = (n) => (process.env[n] || "").trim();
const app = ler("CF_APP_ID"), secret = ler("CF_APP_SECRET"), turnId = ler("CF_TURN_ID"), turnToken = ler("CF_TURN_TOKEN");
const OK = /^[A-Za-z0-9_-]{8,200}$/;

if (!app || !secret) {
  await fs.rm(DESTINO, { force: true });
  console.log("Cloudflare: sem CF_APP_ID/CF_APP_SECRET — a transmissão pela Cloudflare fica desligada.");
  process.exit(0);
}
for (const [nome, v] of [["CF_APP_ID", app], ["CF_APP_SECRET", secret], ["CF_TURN_ID", turnId], ["CF_TURN_TOKEN", turnToken]]) {
  if (v && !OK.test(v)) { console.log(`::error::${nome} tem caracteres inesperados (cole só o valor, sem espaços ou aspas).`); process.exit(1); }
}
const linha = (k, v) => `  '${k}' => '${v}',\n`; // valores já conferidos: só letras, números, "-" e "_"
await fs.writeFile(DESTINO,
  "<?php\n// Gerado no GitHub a cada publicação (scripts/chaves.mjs). Não abre pelo navegador. Não versionar.\nreturn array(\n" +
  linha("app", app) + linha("secret", secret) + (turnId && turnToken ? linha("turn_id", turnId) + linha("turn_token", turnToken) : "") + ");\n",
  { mode: 0o600 });
console.log(`Cloudflare: chaves gravadas (app ${app.length} caracteres, TURN ${turnId && turnToken ? "sim" : "não"}).`);
