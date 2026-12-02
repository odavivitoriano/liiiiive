/* tenda_____00 · página de quem assiste.
 * Procura a sala do celular, confere a assinatura (só aceita vídeo de quem tem a chave do
 * link de controle) e mostra o vídeo, sem áudio. Se a transmissão cair, tenta de novo sozinha. */
{
  const CFG = window.TENDA;
  const video = document.getElementById("video");
  const SEM_SINAL = ["Sem transmissão", "A transmissão terminou ou não está ativa no momento."];

  let peer = null, conn = null, chamada = null, verificado = false, nonce = "";
  let espera = null, prazo = null, chavePublica = null;

  const agenda = (ms) => { clearTimeout(espera); espera = setTimeout(tenta, ms); };

  const limpa = () => {
    clearTimeout(prazo);
    verificado = false;
    if (chamada) { const c = chamada; chamada = null; try { c.close(); } catch (e) {} }
    if (conn) { const c = conn; conn = null; try { c.close(); } catch (e) {} }
  };

  const semSinal = (ms = 4000) => {
    limpa();
    video.srcObject = null;
    Palco.estado("offline", ...SEM_SINAL);
    agenda(ms);
  };

  const vigia = (pc) => {
    if (!pc) return;
    pc.addEventListener("iceconnectionstatechange", () => {
      const s = pc.iceConnectionState;
      if (s === "failed" || s === "closed") { if (chamada && chamada.peerConnection === pc) semSinal(); }
      else if (s === "disconnected") setTimeout(() => {
        if (pc.iceConnectionState === "disconnected" && chamada && chamada.peerConnection === pc) semSinal();
      }, 6000);
    });
  };

  const confere = async (assinatura) => {
    try {
      if (!chavePublica) chavePublica = await crypto.subtle.importKey("jwk", CFG.chavePublica, ALGORITMO, false, ["verify"]);
      return await crypto.subtle.verify(ASSINATURA, chavePublica, B64.para(assinatura), mensagemDaProva(nonce, peer.id));
    } catch (e) { return false; }
  };

  function tenta() {
    if (!peer || peer.destroyed) return comeca();
    if (peer.disconnected) { peer.reconnect(); return agenda(4000); }
    limpa();
    const c = peer.connect(CFG.sala, { reliable: true, serialization: "json" });
    conn = c;
    prazo = setTimeout(() => { if (conn === c && !verificado) semSinal(); }, 15000);
    c.on("open", () => {
      nonce = B64.de(crypto.getRandomValues(new Uint8Array(24)));
      c.send({ t: "oi", n: nonce });
    });
    c.on("data", async (m) => {
      if (conn !== c || !m || typeof m !== "object") return;
      if (m.t === "assinatura" && typeof m.s === "string" && m.s.length < 200) {
        if (await confere(m.s)) { verificado = true; c.send({ t: "pronto" }); }
        else semSinal(15000);
      } else if (m.t === "lotado") {
        limpa();
        Palco.estado("offline", "Transmissão lotada", "Tentando de novo em instantes.");
        agenda(15000);
      } else if (m.t === "fim") semSinal(5000);
    });
    c.on("close", () => { if (conn === c) semSinal(); });
    c.on("error", () => { if (conn === c) semSinal(); });
  }

  function comeca() {
    if (peer) { try { peer.destroy(); } catch (e) {} }
    peer = new Peer(CFG.peer);
    peer.on("open", () => tenta());
    peer.on("call", (c) => {
      if (c.peer !== CFG.sala || !verificado || !conn || conn.peer !== c.peer) { try { c.close(); } catch (e) {} return; }
      clearTimeout(prazo);
      if (chamada) { try { chamada.close(); } catch (e) {} }
      chamada = c;
      c.answer();
      vigia(c.peerConnection);
      c.on("stream", (s) => {
        if (chamada !== c) return;
        video.srcObject = s;
        const toca = video.play();
        if (toca && toca.catch) toca.catch(() => {});
        Palco.estado("aovivo");
      });
      c.on("close", () => { if (chamada === c) semSinal(); });
      c.on("error", () => { if (chamada === c) semSinal(); });
    });
    peer.on("error", (e) => {
      if (e.type === "peer-unavailable") semSinal(5000);
      else if (["network", "server-error", "socket-error", "socket-closed", "browser-incompatible"].includes(e.type)) {
        limpa();
        if (!video.srcObject) Palco.estado("offline", ...SEM_SINAL);
        clearTimeout(espera);
        espera = setTimeout(comeca, 8000);
      }
    });
    peer.on("disconnected", () => setTimeout(() => { if (peer && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 3000));
  }

  Palco.estado("offline", "Conectando", "Procurando a transmissão.");
  if (!window.Peer || !window.crypto || !crypto.subtle) Palco.estado("offline", ...SEM_SINAL);
  else comeca();

  // Ao voltar para a aba depois de muito tempo, confere se ainda está conectado
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !chamada) agenda(300);
  });
  addEventListener("pagehide", () => { limpa(); clearTimeout(espera); if (peer) peer.destroy(); });
  addEventListener("pageshow", (e) => { if (e.persisted) { Palco.estado("offline", ...SEM_SINAL); comeca(); } });
}
