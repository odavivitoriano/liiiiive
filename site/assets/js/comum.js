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
  window.ALGORITMO = { name: "ECDSA", namedCurve: "P-256" };
  window.ASSINATURA = { name: "ECDSA", hash: "SHA-256" };
  window.mensagemDaProva = (nonce, quem) => new TextEncoder().encode(`tenda_____00|${nonce}|${quem}`);
}
