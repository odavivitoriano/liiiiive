// tenda_____00 · monta a lista da rádio a partir dos MP3 da pasta site/assets/radio/.
// Roda no GitHub antes de publicar (workflow deploy.yml): grava site/assets/radio/lista.json
// com a ordem (pelo nome do arquivo), o título (da etiqueta do MP3 ou do nome) e a duração.
//
// Uso: node scripts/radio.mjs [pasta]   (precisa do pacote music-metadata)
import fs from "node:fs/promises";
import path from "node:path";
import { parseFile } from "music-metadata";

const PASTA = path.resolve(process.argv[2] || "site/assets/radio");
const NOME_OK = /^[A-Za-z0-9_.-]+\.mp3$/;

let nomes = [];
try { nomes = (await fs.readdir(PASTA)).filter((n) => n.toLowerCase().endsWith(".mp3")).sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true })); }
catch { console.log("Sem pasta da rádio."); }

const ruins = nomes.filter((n) => !NOME_OK.test(n));
if (ruins.length) {
  console.log(`::error::Renomeie estes arquivos da rádio (só letras sem acento, números, "-", "_" e ".mp3"; sem espaços): ${ruins.join(", ")}`);
  process.exit(1);
}

const titulo = (nome) => nome.replace(/\.mp3$/i, "").replace(/^\d+\s*[-_. ]\s*/, "").replace(/[-_]+/g, " ").trim() || nome;

const faixas = [];
for (const arquivo of nomes) {
  const meta = await parseFile(path.join(PASTA, arquivo), { duration: true });
  const duracao = Math.round((meta.format.duration || 0) * 1000) / 1000;
  if (duracao < 2) { console.log(`Ignorado (sem duração): ${arquivo}`); continue; }
  const t = (meta.common.title || "").replace(/\s+/g, " ").trim();
  faixas.push({ arquivo, titulo: (t || titulo(arquivo)).slice(0, 80), duracao });
}

const destino = path.join(PASTA, "lista.json");
if (faixas.length) {
  await fs.writeFile(destino, JSON.stringify({ faixas }, null, 1));
  const total = faixas.reduce((s, f) => s + f.duracao, 0);
  console.log(`Rádio: ${faixas.length} faixas, ${Math.round(total / 60)} min.`);
  for (const f of faixas) console.log(`  ${f.arquivo} · ${f.titulo} · ${Math.round(f.duracao)} s`);
} else {
  await fs.rm(destino, { force: true });
  console.log("Rádio: nenhuma faixa (o botão de rádio não aparece).");
}
