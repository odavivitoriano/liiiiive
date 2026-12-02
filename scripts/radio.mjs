// tenda_____00 · monta a lista da rádio a partir dos MP3 da pasta site/assets/radio/.
// Roda no GitHub antes de publicar (workflow deploy.yml) e grava site/assets/radio/lista.json
// com a ordem (pelo nome do arquivo), o título (da etiqueta do MP3 ou do nome), a duração e
// uma versão de cada arquivo (para o navegador não usar cópia velha se o MP3 for trocado).
//
// Sem dependências de propósito: este passo roda no mesmo trabalho que tem o token de
// publicação, então nenhum pacote de fora entra aqui.
//
// Uso: node scripts/radio.mjs [pasta]
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const PASTA = path.resolve(process.argv[2] || "site/assets/radio");
const NOME_OK = /^[A-Za-z0-9_.-]+\.mp3$/;

// ---- ID3v2: tamanho da etiqueta e título (TIT2) -------------------------------------------
const seguro = (b, i) => ((b[i] & 0x7f) << 21) | ((b[i + 1] & 0x7f) << 14) | ((b[i + 2] & 0x7f) << 7) | (b[i + 3] & 0x7f);
const temId3 = (b) => b.length >= 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33;
const tamanhoId3 = (b) => (temId3(b) ? 10 + seguro(b, 6) + (b[5] & 0x10 ? 10 : 0) : 0);

function texto(d) {
  const cod = d[0];
  let r = d.subarray(1), s = "";
  if (cod === 0) s = r.toString("latin1");
  else if (cod === 3) s = r.toString("utf8");
  else if (cod === 1 || cod === 2) {
    let be = cod === 2;
    if (r[0] === 0xff && r[1] === 0xfe) { r = r.subarray(2); be = false; }
    else if (r[0] === 0xfe && r[1] === 0xff) { r = r.subarray(2); be = true; }
    r = Buffer.from(r.subarray(0, r.length - (r.length % 2)));
    if (be) r.swap16();
    s = r.toString("utf16le");
  }
  return s.split("\u0000")[0].replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim();
}

function tituloId3(b) {
  if (!temId3(b)) return "";
  const versao = b[3], flags = b[5];
  if (versao < 3 || flags & 0x80) return ""; // ID3v2.2 ou "unsynchronisation": usa o nome do arquivo
  const fim = Math.min(b.length, 10 + seguro(b, 6));
  let i = 10;
  if (flags & 0x40) i += versao === 4 ? seguro(b, 10) : b.readUInt32BE(10) + 4;
  while (i + 10 <= fim) {
    const id = b.toString("latin1", i, i + 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const tam = versao === 4 ? seguro(b, i + 4) : b.readUInt32BE(i + 4);
    if (tam <= 0 || i + 10 + tam > fim) break;
    if (id === "TIT2") return texto(b.subarray(i + 10, i + 10 + tam));
    i += 10 + tam;
  }
  return "";
}

// ---- Duração do MP3 (cabeçalho Xing/Info/VBRI; sem ele, taxa constante) --------------------
const KBPS = { 3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
const HZ = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

function quadro(b, i) {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const versao = (b[i + 1] >> 3) & 3, camada = (b[i + 1] >> 1) & 3;
  const bi = (b[i + 2] >> 4) & 15, si = (b[i + 2] >> 2) & 3, extra = (b[i + 2] >> 1) & 1;
  if (versao === 1 || camada !== 1 || bi === 0 || bi === 15 || si === 3) return null; // só MPEG Layer III
  const kbps = KBPS[versao === 3 ? 3 : 2][bi], hz = HZ[versao][si];
  return { versao, kbps, hz, amostras: versao === 3 ? 1152 : 576, tam: Math.floor(((versao === 3 ? 144 : 72) * kbps * 1000) / hz) + extra, mono: ((b[i + 3] >> 6) & 3) === 3 };
}

function duracao(b) {
  for (let i = tamanhoId3(b); i + 4 < b.length; i++) {
    const q = quadro(b, i);
    if (!q || !quadro(b, i + q.tam)) continue; // confirma com o quadro seguinte
    const xing = i + 4 + (q.versao === 3 ? (q.mono ? 17 : 32) : (q.mono ? 9 : 17));
    const tag = b.toString("latin1", xing, xing + 4);
    if ((tag === "Xing" || tag === "Info") && b.readUInt32BE(xing + 4) & 1) return (b.readUInt32BE(xing + 8) * q.amostras) / q.hz;
    if (b.toString("latin1", i + 36, i + 40) === "VBRI") return (b.readUInt32BE(i + 36 + 14) * q.amostras) / q.hz;
    let fim = b.length;
    if (fim > 128 && b.toString("latin1", fim - 128, fim - 125) === "TAG") fim -= 128;
    return ((fim - i) * 8) / (q.kbps * 1000);
  }
  return 0;
}

// ---- Lista ---------------------------------------------------------------------------------
let nomes = [];
try { nomes = (await fs.readdir(PASTA)).filter((n) => n.toLowerCase().endsWith(".mp3")).sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true })); }
catch { console.log("Sem pasta da rádio."); }

const ruins = nomes.filter((n) => !NOME_OK.test(n));
if (ruins.length) {
  console.log(`::error::Renomeie estes arquivos da rádio (só letras sem acento, números, "-", "_" e ".mp3"; sem espaços): ${ruins.join(", ")}`);
  process.exit(1);
}

const doNome = (nome) => nome.replace(/\.mp3$/i, "").replace(/^\d+\s*[-_. ]\s*/, "").replace(/[-_]+/g, " ").trim() || nome;

const faixas = [];
for (const arquivo of nomes) {
  const b = await fs.readFile(path.join(PASTA, arquivo));
  const seg = Math.round(duracao(b) * 1000) / 1000;
  if (seg < 2) { console.log(`::warning::Ignorado (não parece um MP3 válido): ${arquivo}`); continue; }
  faixas.push({
    arquivo,
    titulo: (tituloId3(b) || doNome(arquivo)).slice(0, 80),
    duracao: seg,
    v: crypto.createHash("sha256").update(b).digest("hex").slice(0, 12),
  });
}

const destino = path.join(PASTA, "lista.json");
if (faixas.length) {
  await fs.writeFile(destino, JSON.stringify({ faixas }, null, 1));
  const total = faixas.reduce((s, f) => s + f.duracao, 0);
  console.log(`Rádio: ${faixas.length} faixas, ${Math.round(total / 60)} min.`);
  for (const f of faixas) console.log(`  ${f.arquivo} · ${f.titulo} · ${f.duracao.toFixed(1)} s`);
} else {
  await fs.rm(destino, { force: true });
  console.log("Rádio: nenhuma faixa (a rádio não aparece no controle).");
}
