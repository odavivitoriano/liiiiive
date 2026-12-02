// tenda_____00 · publica a pasta site/ em pacificadores.org/tenda_____00/ por HTTPS, pelo publicar.php (sem FTP).
// Mesmo esquema do lira-site.
// O GitHub Actions emite um token OIDC para esta execução; o publicar.php confere esse token
// com as chaves públicas do GitHub. Nenhuma senha é usada.
//
// Uso no workflow (precisa de "permissions: id-token: write"):
//   node scripts/publicar.mjs
// Variáveis opcionais: TENDA_SITE (padrão https://pacificadores.org/tenda_____00/),
//                      TENDA_TOKEN (só para testes locais; no Actions o token é pedido ao GitHub).
// Primeira instalação numa pasta vazia: o publicar.php precisa chegar lá uma vez pelo FTP.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const SITE = (process.env.TENDA_SITE || "https://pacificadores.org/tenda_____00/").replace(/\/?$/, "/");
const PUBLICO = "https://pacificadores.org/tenda_____00";
const PASTA = path.resolve("site");
const PARTE = 512 * 1024;

async function token() {
  if (process.env.TENDA_TOKEN) return process.env.TENDA_TOKEN;
  const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, chave = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !chave) throw new Error("sem token OIDC (o workflow precisa de permissions: id-token: write)");
  const r = await fetch(`${url}&audience=${encodeURIComponent(PUBLICO)}`, { headers: { Authorization: `bearer ${chave}` } });
  if (!r.ok) throw new Error(`GitHub não emitiu o token (HTTP ${r.status})`);
  return (await r.json()).value;
}

async function arquivos(dir, base = "") {
  const lista = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (rel === "cache") continue; // cache/ é do servidor
    if (e.isDirectory()) lista.push(...(await arquivos(path.join(dir, e.name), rel)));
    else if (e.isFile()) lista.push(rel);
  }
  return lista;
}

let tk = "", tkQuando = 0;
async function pede(corpo) {
  if (!tk || Date.now() - tkQuando > 4 * 60 * 1000) { tk = await token(); tkQuando = Date.now(); }
  for (let tentativa = 1; ; tentativa++) {
    let r, texto;
    try {
      r = await fetch(`${SITE}publicar.php`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Tenda-Token": tk, "User-Agent": "tenda-publicar/1.0" },
        body: JSON.stringify(corpo),
      });
      texto = await r.text();
    } catch (e) {
      if (tentativa < 3) { await new Promise((ok) => setTimeout(ok, 2000 * tentativa)); continue; }
      throw e;
    }
    let dados = null;
    try { dados = JSON.parse(texto); } catch {}
    if (r.ok && dados && dados.ok) return dados;
    if ([502, 503, 504].includes(r.status) && tentativa < 3) { await new Promise((ok) => setTimeout(ok, 2000 * tentativa)); continue; }
    throw new Error(`${corpo.acao}: HTTP ${r.status} ${dados ? JSON.stringify(dados).slice(0, 300) : texto.slice(0, 200).replace(/\s+/g, " ")}`);
  }
}

const nomes = (await arquivos(PASTA)).sort();
const manifesto = {};
const conteudo = {};
for (const n of nomes) {
  const b = await fs.readFile(path.join(PASTA, n));
  manifesto[n] = crypto.createHash("sha256").update(b).digest("hex");
  conteudo[n] = b;
}

const { faltam, sobram } = await pede({ acao: "comparar", manifesto });
console.log(`${nomes.length} arquivos no site; ${faltam.length} para enviar; ${sobram.length} para apagar.`);
if (!faltam.length && !sobram.length) { console.log("Nada mudou."); process.exit(0); }

let bytes = 0;
for (const n of faltam) {
  const b = conteudo[n];
  const partes = Math.max(1, Math.ceil(b.length / PARTE));
  for (let i = 0; i < partes; i++) {
    await pede({ acao: "enviar", sha256: manifesto[n], parte: i, partes, dados: b.subarray(i * PARTE, (i + 1) * PARTE).toString("base64") });
  }
  bytes += b.length;
  console.log(`  enviado: ${n}`);
}
const fim = await pede({ acao: "aplicar", manifesto });
for (const n of fim.apagados) console.log(`  apagado: ${n}`);
console.log(`Publicado por HTTPS: ${fim.gravados.length} gravados (${Math.round(bytes / 1024)} KB), ${fim.apagados.length} apagados.`);
