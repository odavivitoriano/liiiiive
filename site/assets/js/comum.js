/* tenda_____00 · partes comuns: relógio de Brasília, chiado da tela sem sinal e o palco do vídeo. */
{
  // Relógio: data só em números e hora com segundos, sempre no horário de Brasília
  const fmt = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  let fuso = "GMT-3";
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", timeZoneName: "shortOffset" })
      .formatToParts(new Date()).find((x) => x.type === "timeZoneName");
    if (p && /^GMT[+-]\d/.test(p.value)) fuso = p.value;
  } catch (e) { /* navegador antigo: fica GMT-3 */ }

  const relogio = document.getElementById("relogio");
  const tique = () => {
    const agora = new Date();
    const p = {};
    for (const x of fmt.formatToParts(agora)) p[x.type] = x.value;
    const hora = p.hour === "24" ? "00" : p.hour;
    relogio.textContent = `${p.day}/${p.month}/${p.year} ${hora}:${p.minute}:${p.second} ${fuso}`;
    relogio.dateTime = agora.toISOString();
    setTimeout(tique, 1005 - agora.getMilliseconds());
  };
  if (relogio) tique();

  // Chiado (tela sem sinal), em tons de cinza
  const tela = document.getElementById("ruido");
  const ctx = tela && tela.getContext("2d", { alpha: false });
  const calmo = matchMedia("(prefers-reduced-motion: reduce)");
  let ligado = false, ultimo = 0, img = null;
  const pinta = () => {
    if (!img) img = ctx.createImageData(tela.width, tela.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = (Math.random() * 70) | 0;
      d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  };
  const quadro = (t) => {
    if (!ligado) return;
    if (t - ultimo > 80) { pinta(); ultimo = t; }
    if (!calmo.matches) requestAnimationFrame(quadro);
  };

  // Palco: estado (sem sinal, conectando, ao vivo...), aviso e proporção do vídeo
  const palco = document.getElementById("palco");
  const aviso = document.getElementById("aviso");
  const video = document.getElementById("video");
  const fundo = document.getElementById("fundo");
  const tocaFundo = (sim) => {
    if (!fundo) return;
    if (sim && !calmo.matches) { const p = fundo.play(); if (p && p.catch) p.catch(() => {}); }
    else fundo.pause();
  };
  if (fundo) {
    fundo.addEventListener("playing", () => { palco.dataset.fundo = "sim"; });
    fundo.addEventListener("loadeddata", () => { palco.dataset.fundo = "sim"; });
    fundo.addEventListener("error", () => { delete palco.dataset.fundo; });
    document.addEventListener("visibilitychange", () => tocaFundo(document.visibilityState === "visible" && palco.dataset.estado !== "aovivo"));
  }

  window.Palco = {
    estado(nome, titulo, texto) {
      palco.dataset.estado = nome;
      if (titulo !== undefined) {
        aviso.textContent = "";
        if (titulo) {
          const a = document.createElement("span"); a.textContent = titulo;
          aviso.append(a);
          if (texto) {
            const b = document.createElement("span"); b.className = "barras"; b.textContent = " ///////// ";
            const c = document.createElement("span"); c.textContent = texto;
            aviso.append(b, c);
          }
        }
      }
      const semVideo = nome !== "aovivo";
      tocaFundo(semVideo);
      if (ctx && semVideo && !ligado) { ligado = true; pinta(); requestAnimationFrame(quadro); }
      if (!semVideo) ligado = false;
    },
  };

  if (video) {
    video.addEventListener("resize", () => {
      if (video.videoWidth && video.videoHeight) palco.style.setProperty("--r", `${video.videoWidth} / ${video.videoHeight}`);
    });
  }

  // base64url <-> bytes (para a assinatura da transmissão)
  window.B64 = {
    de(bytes) {
      let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
      return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    },
    para(txt) {
      const s = atob(txt.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((txt.length + 3) % 4));
      return Uint8Array.from(s, (c) => c.charCodeAt(0));
    },
  };
  // Chat: desenha as mensagens (sempre como texto, nunca como HTML)
  window.Chat = (lista, opcoes = {}) => {
    const MAX = 120;
    const botao = (rotulo, acao) => {
      const b = document.createElement("button"); b.type = "button"; b.textContent = rotulo;
      b.addEventListener("click", acao); return b;
    };
    const busca = (id) => [...lista.children].find((li) => li.dataset.id === id);
    const desce = (forcar) => {
      const perto = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 80;
      if (forcar || perto) lista.scrollTop = lista.scrollHeight;
    };
    return {
      adiciona(m) {
        if (!m || typeof m.id !== "string" || busca(m.id)) return;
        const perto = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 80;
        const li = document.createElement("li");
        li.dataset.id = m.id;
        if (m.oficial) li.className = "oficial";
        const n = document.createElement("b"); n.textContent = String(m.nome || "").slice(0, 24);
        const t = document.createElement("span"); t.textContent = String(m.texto || "").slice(0, 280);
        li.append(n, " ", t);
        if (opcoes.moderar) {
          const a = document.createElement("span"); a.className = "acoes";
          a.append(botao("apagar", () => opcoes.moderar("apagar", m)));
          if (!m.oficial) a.append(botao("silenciar", () => opcoes.moderar("silenciar", m)));
          li.append(a);
        }
        lista.append(li);
        while (lista.children.length > MAX) lista.firstElementChild.remove();
        if (perto) lista.scrollTop = lista.scrollHeight;
      },
      aviso(texto) {
        const ultimo = lista.lastElementChild;
        if (ultimo && ultimo.className === "sistema" && ultimo.textContent === texto) return desce(true);
        const li = document.createElement("li"); li.className = "sistema"; li.textContent = texto;
        lista.append(li); desce(true);
      },
      apaga(id) { const li = busca(id); if (li) li.remove(); },
      limpa() { lista.textContent = ""; },
    };
  };

  // Nomes no chat: só letras latinas (com acento), números, espaço e . _ - '
  // (evita nomes que imitam o oficial com letras de outros alfabetos ou símbolos)
  window.limpaNome = (s) => String(s || "").normalize("NFKC")
    .replace(/[^\p{Script=Latin}\p{M}\p{N} ._'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 24);
  window.nomeReservado = (n) => n.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "").includes("tenda");

  // Rádio: lista de faixas (gerada no GitHub a partir dos MP3 da pasta assets/radio/)
  window.RADIO_BASE = "/tenda_____00/assets/radio/";
  window.carregaRadio = async () => {
    try {
      const r = await fetch(RADIO_BASE + "lista.json", { cache: "no-cache" });
      if (!r.ok) return null;
      const j = await r.json();
      const f = (Array.isArray(j.faixas) ? j.faixas : []).filter((x) =>
        x && typeof x.arquivo === "string" && /^[A-Za-z0-9_.-]+\.mp3$/.test(x.arquivo) && Number(x.duracao) > 1);
      return f.length ? f.map((x) => ({
        arquivo: x.arquivo + (typeof x.v === "string" && /^[a-f0-9]{8,40}$/.test(x.v) ? `?v=${x.v}` : ""),
        titulo: String(x.titulo || x.arquivo).slice(0, 80),
        duracao: Number(x.duracao),
      })) : null;
    } catch (e) { return null; }
  };
  // Posição da rádio (ms desde o começo da lista, que se repete) → faixa e segundo dentro dela
  window.localizaRadio = (faixas, ms) => {
    const total = faixas.reduce((s, f) => s + f.duracao, 0);
    let t = (((ms / 1000) % total) + total) % total;
    for (let i = 0; i < faixas.length; i++) {
      if (t < faixas[i].duracao) return { i, off: t };
      t -= faixas[i].duracao;
    }
    return { i: 0, off: 0 };
  };

  window.ALGORITMO = { name: "ECDSA", namedCurve: "P-256" };
  window.ASSINATURA = { name: "ECDSA", hash: "SHA-256" };
  window.mensagemDaProva = (nonce, quem) => new TextEncoder().encode(`tenda_____00|${nonce}|${quem}`);
}
