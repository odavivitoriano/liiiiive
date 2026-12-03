/* tenda_____00 · transmissão pela Cloudflare (Realtime SFU).
 * O controle manda o vídeo uma vez só para a Cloudflare, em três qualidades ao mesmo tempo
 * (a = 1080p, b = 720p, c = 360p), e a Cloudflare repassa para cada pessoa. Quem assiste
 * começa na melhor que cabe na tela e desce sozinho se a internet dele não aguentar.
 * Tudo passa pelo sfu.php (as chaves da Cloudflare ficam só no servidor). */
window.Sfu = (() => {
  const BASE = "/tenda_____00/";
  const NIVEIS = ["a", "b", "c"];

  async function pede(acao, corpo, keepalive = false) {
    const r = await fetch(`${BASE}sfu.php?acao=${acao}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo || {}),
      cache: "no-store", credentials: "omit", keepalive,
    });
    let j = null;
    try { j = await r.json(); } catch (e) {}
    if (!r.ok) {
      const e = new Error((j && typeof j.erro === "string" && j.erro) || `http-${r.status}`);
      e.status = r.status;
      e.detalhe = j && typeof j.detalhe === "string" ? j.detalhe : "";
      throw e;
    }
    return j || {};
  }

  // Está ao vivo? (arquivo estático; a validade é conferida com o relógio do servidor)
  async function estado() {
    try {
      const r = await fetch(`${BASE}estado.json?t=${Date.now()}`, { cache: "no-store", credentials: "omit" });
      if (r.status === 404) return { aoVivo: false, geracao: null };
      if (!r.ok) return null;
      const j = await r.json();
      const agora = Date.parse(r.headers.get("Date") || "") || Date.now();
      const vivo = !!j && j.aoVivo === true && typeof j.geracao === "string" && /^[a-f0-9]{16}$/.test(j.geracao)
        && Number(j.ate) * 1000 > agora;
      return { aoVivo: vivo, geracao: vivo ? j.geracao : null };
    } catch (e) { return null; } // sem resposta (rede)
  }

  // Servidores de conexão: STUN + repasse (TURN) temporário da Cloudflare, para quem está atrás de rede fechada
  const STUN = [{ urls: "stun:stun.cloudflare.com:3478" }];
  let ice = null, iceAte = 0, iceBuscando = null;
  function servidores() {
    if (ice && Date.now() < iceAte) return Promise.resolve(ice);
    if (iceBuscando) return iceBuscando;
    iceBuscando = (async () => {
      let lista = [];
      try { const j = await pede("turn"); if (Array.isArray(j.iceServers)) lista = j.iceServers; } catch (e) {}
      lista = lista.filter((s) => s && s.urls && !(Array.isArray(s.urls) ? s.urls : [s.urls]).every((u) => /^stun:/.test(u)));
      ice = [...STUN, ...lista];
      iceAte = Date.now() + (lista.length ? 3 * 3600e3 : 60e3);
      iceBuscando = null;
      return ice;
    })();
    return iceBuscando;
  }

  // Pedido assinado com a chave do link de controle (o servidor confere com a metade pública)
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
  let ultimoTs = 0;
  // Cada assinatura vale uma vez e o horário nunca volta (o servidor recusa repetidos).
  async function assina(acao, dados, chave) {
    const d = JSON.stringify(dados);
    const ts = Math.max(Date.now(), ultimoTs + 1);
    ultimoTs = ts;
    const h = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(d)));
    const s = B64.de(await crypto.subtle.sign(ASSINATURA, chave, new TextEncoder().encode(`tenda_____00|sfu|${acao}|${ts}|${h}`)));
    return { dados: d, ts, assinatura: s };
  }
  const assinado = async (acao, dados, chave) => pede(acao, await assina(acao, dados, chave));

  // ---- Controle: publica câmera + áudio -----------------------------------------------------
  // Qualidades a partir da altura real da câmera (1080p → 1080/720/360; 720p → 720/360/180)
  function camadas(altura, bits) {
    const alta = (altura || 720) >= 1000;
    return [
      { rid: "a", maxBitrate: bits.a, maxFramerate: 30, scaleResolutionDownBy: 1 },
      { rid: "b", maxBitrate: bits.b, maxFramerate: 30, scaleResolutionDownBy: alta ? 1.5 : 2 },
      { rid: "c", maxBitrate: bits.c, maxFramerate: 30, scaleResolutionDownBy: alta ? 3 : 4 },
    ];
  }

  // Devolve { geracao, mids, video, audio (remetentes), fecha() }. aoCair(): a conexão caiu.
  async function publica({ chave, trilhaVideo, trilhaAudio, bits, aoCair }) {
    const pc = new RTCPeerConnection({ iceServers: await servidores(), bundlePolicy: "max-bundle" });
    let fechado = false;
    try {
      const altura = trilhaVideo.getSettings ? trilhaVideo.getSettings().height : 720;
      const tv = pc.addTransceiver(trilhaVideo, { direction: "sendonly", sendEncodings: camadas(altura, bits) });
      const ta = pc.addTransceiver(trilhaAudio, { direction: "sendonly" });
      await pc.setLocalDescription(await pc.createOffer());
      const mids = { video: tv.mid, audio: ta.mid };
      const r = await assinado("publicar", { sdp: pc.localDescription.sdp, mids }, chave);
      await pc.setRemoteDescription(r.sessionDescription);
      let quedaT = null;
      pc.addEventListener("connectionstatechange", () => {
        const s = pc.connectionState;
        if (fechado) return;
        if (s === "failed") { fechado = true; aoCair(); }
        else if (s === "disconnected") {
          clearTimeout(quedaT);
          quedaT = setTimeout(() => { if (!fechado && pc.connectionState === "disconnected") { fechado = true; aoCair(); } }, 8000);
        }
      });
      return {
        geracao: r.geracao, mids, video: tv.sender, audio: ta.sender, pc,
        fecha() { fechado = true; clearTimeout(quedaT); try { pc.close(); } catch (e) {} },
      };
    } catch (e) {
      fechado = true;
      try { pc.close(); } catch (e2) {}
      throw e;
    }
  }

  // ---- Quem assiste ----------------------------------------------------------------------------
  // Devolve { fecha() } ou lança erro (e.status: 409 fora do ar, 429 limite/lotado, 503 ainda não).
  // aoVideo(stream) quando o vídeo chega; aoCair(motivo) quando a conexão cai ou trava.
  async function assiste({ palco, aoVideo, aoCair }) {
    const pedida = tetoDaTela(palco);
    const [r, servs] = await Promise.all([pede("assistir", { qualidade: pedida }), servidores()]);
    const pc = new RTCPeerConnection({ iceServers: servs, bundlePolicy: "max-bundle" });
    const sessao = { sessionId: r.sessionId, bilhete: r.bilhete };
    const midVideo = r.mids && r.mids.video;
    let fechado = false, avisou = false, quedaT = null, olho = null;
    const cai = (motivo) => { if (fechado) return; fecha(); aoCair(motivo); };
    function fecha() {
      fechado = true;
      clearTimeout(quedaT); clearInterval(olho);
      removeEventListener("resize", aoMudarTela);
      document.removeEventListener("visibilitychange", aoMudarTela);
      try { pc.close(); } catch (e) {}
    }

    const st = new MediaStream();
    pc.addEventListener("track", (e) => {
      if (!st.getTracks().includes(e.track)) st.addTrack(e.track);
      if (e.track.kind === "video" && !avisou) { avisou = true; aoVideo(st); }
    });
    pc.addEventListener("connectionstatechange", () => {
      const s = pc.connectionState;
      if (s === "failed") cai("falhou");
      else if (s === "disconnected") {
        clearTimeout(quedaT);
        quedaT = setTimeout(() => { if (pc.connectionState === "disconnected") cai("caiu"); }, 8000);
      }
    });

    async function responde(oferta) {
      await pc.setRemoteDescription(oferta);
      await pc.setLocalDescription(await pc.createAnswer());
      await pede("responder", { ...sessao, sdp: pc.localDescription.sdp });
    }
    try { await responde(r.sessionDescription); }
    catch (e) { fecha(); throw e; }

    // Qualidade: começa no teto da tela; desce com perda > 4% ou menos de 12 quadros por segundo
    // por 10 s; tenta subir depois de um tempo bom (que dobra se a subida não segurar).
    let nivel = 0, aplicado = NIVEIS.indexOf(pedida), trocando = false; // nivel: piso imposto pela rede
    let ruins = 0, bomDesde = performance.now(), paciencia = 60000, subiuEm = 0;
    let ant = null, parado = 0;
    const teto = () => (document.visibilityState === "hidden" ? 2 : NIVEIS.indexOf(tetoDaTela(palco)));
    async function aplica() {
      const alvo = Math.max(nivel, teto());
      if (alvo === aplicado || trocando || fechado || !midVideo) return;
      trocando = true;
      try {
        const j = await pede("camada", { ...sessao, mid: midVideo, rid: NIVEIS[alvo] });
        if (j.sessionDescription && j.sessionDescription.type === "offer") await responde(j.sessionDescription);
        aplicado = alvo;
      } catch (e) {
        if (e.status === 409) cai("fora");
      }
      trocando = false;
    }
    function aoMudarTela() { aplica(); }
    // Se a qualidade pedida ainda não estava saindo quando entrou, a Cloudflare manda outra:
    // depois de 10 s, pede de novo a certa
    setTimeout(() => { if (!fechado) { aplicado = -1; aplica(); } }, 10000);
    addEventListener("resize", aoMudarTela);
    document.addEventListener("visibilitychange", aoMudarTela);

    olho = setInterval(async () => {
      if (fechado) return;
      let v = null;
      try { (await pc.getStats()).forEach((s) => { if (s.type === "inbound-rtp" && (s.kind || s.mediaType) === "video") v = s; }); } catch (e) {}
      if (!v) return;
      const agora = performance.now();
      if (ant && document.visibilityState === "visible") {
        const rec = (v.packetsReceived || 0) - ant.packetsReceived, perd = Math.max(0, (v.packetsLost || 0) - ant.packetsLost);
        const perda = rec + perd > 0 ? perd / (rec + perd) : 0;
        const quadros = ((v.framesDecoded || 0) - ant.framesDecoded) / ((agora - ant.t) / 1000);
        // Vídeo parado (nenhum quadro em 20 s): reconecta
        parado = quadros > 0 ? 0 : parado + 1;
        if (parado >= 4) return cai("parado");
        const ruim = perda > 0.04 || (quadros > 0 && quadros < 12);
        if (ruim) { ruins++; bomDesde = agora; } else ruins = 0;
        if (ruins >= 2 && nivel < 2) {
          if (agora - subiuEm < 30000) paciencia = Math.min(paciencia * 2, 8 * 60000);
          nivel = Math.max(nivel, aplicado) + 1; ruins = 0; bomDesde = agora;
          aplica();
        } else if (!ruim && nivel > 0 && agora - bomDesde > paciencia) {
          nivel--; subiuEm = agora; bomDesde = agora;
          aplica();
        }
      }
      ant = { packetsReceived: v.packetsReceived || 0, packetsLost: v.packetsLost || 0, framesDecoded: v.framesDecoded || 0, t: agora };
    }, 5000);

    return { fecha };
  }

  // Melhor qualidade que faz diferença na tela: 1080p só se o vídeo aparece grande
  function tetoDaTela(palco) {
    const largura = (palco && palco.clientWidth) || innerWidth;
    return largura * Math.min(devicePixelRatio || 1, 2) > 1400 ? "a" : "b";
  }

  return { pede, estado, servidores, assina, assinado, publica, assiste };
})();
