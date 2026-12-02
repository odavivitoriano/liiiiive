/* tenda_____00 · página de controle (só para quem transmite).
 * Abre a câmera do celular (sem áudio), abre a sala no servidor de sinalização e envia o vídeo
 * para cada pessoa que chega, depois de provar com a chave do link que é a transmissão oficial. */
{
  const CFG = window.TENDA;
  const $ = (id) => document.getElementById(id);
  const video = $("video"), barra = $("barra"), status = $("status"), contagem = $("contagem");
  const bIniciar = $("iniciar"), bTrocar = $("trocar"), bCopiar = $("copiar");
  const GUARDA = "tenda_____00-chave";
  const PARADO = ["Câmera desligada", "Toque em iniciar para transmitir."];

  let chave = null, stream = null, peer = null, frente = false, ligado = false;
  let tentativa = null, trava = null, confirma = null;
  const conexoes = new Map(); // id de quem assiste → { conn, call }

  const mostra = (texto, aoVivo) => { status.textContent = texto; barra.dataset.aovivo = aoVivo ? "sim" : "nao"; };
  const ativos = () => { let n = 0; for (const x of conexoes.values()) if (x.call) n++; return n; };
  const conta = () => { const n = ativos(); contagem.textContent = `${n} ${n === 1 ? "espectador" : "espectadores"}`; };

  const assina = async (nonce, quem) => B64.de(await crypto.subtle.sign(ASSINATURA, chave, mensagemDaProva(nonce, quem)));

  // Câmera ---------------------------------------------------------------------------
  async function abreCamera() {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: frente ? "user" : "environment" },
        width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 },
      },
    });
    const t = s.getVideoTracks()[0];
    try { t.contentHint = "motion"; } catch (e) {}
    t.addEventListener("ended", () => { if (ligado && stream && stream.getVideoTracks()[0] === t && document.visibilityState === "visible") recupera(); });
    return s;
  }

  function usa(novo) {
    stream = novo;
    video.srcObject = novo;
    const toca = video.play(); if (toca && toca.catch) toca.catch(() => {});
    video.classList.toggle("espelho", frente);
    const t = novo.getVideoTracks()[0];
    for (const x of conexoes.values()) {
      const pc = x.call && x.call.peerConnection;
      const s = pc && pc.getSenders().find((s) => !s.track || s.track.kind === "video");
      if (s) s.replaceTrack(t).catch(() => {});
    }
  }

  async function trocar() {
    if (!stream) return;
    bTrocar.disabled = true;
    stream.getTracks().forEach((t) => t.stop()); // alguns celulares não abrem as duas câmeras juntas
    frente = !frente;
    try { usa(await abreCamera()); }
    catch (e) {
      frente = !frente;
      try { usa(await abreCamera()); } catch (e2) { mostra("Câmera interrompida", false); }
    }
    bTrocar.disabled = false;
  }

  async function recupera() {
    const antigo = stream;
    try { usa(await abreCamera()); if (antigo) antigo.getTracks().forEach((t) => t.stop()); }
    catch (e) { mostra("Câmera interrompida — toque em trocar câmera", false); }
  }

  // Limite de qualidade por espectador (o vídeo sai do celular para cada um)
  async function limita(pc) {
    for (const s of pc.getSenders()) {
      if (!s.track || s.track.kind !== "video") continue;
      try {
        const p = s.getParameters();
        if (!p.encodings || !p.encodings.length) p.encodings = [{}];
        p.encodings[0].maxBitrate = CFG.bitrate;
        p.encodings[0].maxFramerate = 30;
        await s.setParameters(p);
      } catch (e) {}
    }
  }

  // Sala --------------------------------------------------------------------------------
  function sai(id, conn) {
    const x = conexoes.get(id);
    if (!x || x.conn !== conn) return;
    conexoes.delete(id);
    try { if (x.call) x.call.close(); } catch (e) {}
    try { x.conn.close(); } catch (e) {}
    conta();
  }

  function recebe(conn, p) {
    conn.on("data", async (m) => {
      if (!ligado || peer !== p || !m || typeof m !== "object") return;
      if (m.t === "oi" && typeof m.n === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(m.n)) {
        const antes = conexoes.get(conn.peer);
        if (antes && antes.conn !== conn) sai(conn.peer, antes.conn);
        if (ativos() >= CFG.maxEspectadores) {
          conn.send({ t: "lotado" });
          setTimeout(() => { try { conn.close(); } catch (e) {} }, 1000);
          return;
        }
        conexoes.set(conn.peer, { conn, call: null });
        conn.send({ t: "assinatura", s: await assina(m.n, conn.peer) });
      } else if (m.t === "pronto") {
        const x = conexoes.get(conn.peer);
        if (!x || x.conn !== conn || x.call || !stream) return;
        const call = p.call(conn.peer, stream);
        x.call = call;
        conta();
        call.on("close", () => sai(conn.peer, conn));
        call.on("error", () => sai(conn.peer, conn));
        const pc = call.peerConnection;
        if (pc) pc.addEventListener("iceconnectionstatechange", () => {
          const s = pc.iceConnectionState;
          if (s === "connected" || s === "completed") limita(pc);
          else if (s === "failed") sai(conn.peer, conn);
          else if (s === "disconnected") setTimeout(() => { if (pc.iceConnectionState === "disconnected") sai(conn.peer, conn); }, 8000);
        });
      }
    });
    conn.on("close", () => sai(conn.peer, conn));
    conn.on("error", () => sai(conn.peer, conn));
  }

  function abreSala() {
    clearTimeout(tentativa);
    if (peer) { try { peer.destroy(); } catch (e) {} }
    mostra("Conectando…", false);
    const p = new Peer(CFG.sala, CFG.peer);
    peer = p;
    p.on("open", () => { if (peer === p) mostra("Ao vivo", true); });
    p.on("connection", (conn) => recebe(conn, p));
    p.on("error", (e) => {
      if (peer !== p) return;
      if (e.type === "unavailable-id") {
        mostra("Sala ocupada por outro aparelho — tentando de novo…", false);
        p.destroy();
        tentativa = setTimeout(() => { if (ligado) abreSala(); }, 5000);
      } else if (["network", "server-error", "socket-error", "socket-closed"].includes(e.type)) {
        mostra("Sem conexão — tentando de novo…", false);
        clearTimeout(tentativa);
        tentativa = setTimeout(() => {
          if (!ligado || peer !== p) return;
          if (p.destroyed) abreSala(); else if (p.disconnected) p.reconnect();
        }, 5000);
      }
    });
    p.on("disconnected", () => {
      if (peer !== p || !ligado) return;
      mostra("Reconectando…", ativos() > 0);
      setTimeout(() => { if (peer === p && ligado && !p.destroyed && p.disconnected) p.reconnect(); }, 2000);
    });
  }

  // Tela acesa enquanto transmite
  async function segura() {
    try {
      if ("wakeLock" in navigator && !trava) {
        trava = await navigator.wakeLock.request("screen");
        trava.addEventListener("release", () => { trava = null; });
      }
    } catch (e) {}
  }
  const solta = () => { try { if (trava) trava.release(); } catch (e) {} trava = null; };

  // Ligar / desligar --------------------------------------------------------------------
  async function ligar() {
    bIniciar.disabled = true;
    mostra("Abrindo a câmera…", false);
    try { usa(await abreCamera()); }
    catch (e) {
      bIniciar.disabled = false;
      mostra("Desligado", false);
      Palco.estado("offline", "Sem acesso à câmera", "Libere a câmera para este site nas configurações do navegador.");
      return;
    }
    ligado = true;
    Palco.estado("aovivo");
    bIniciar.textContent = "Encerrar";
    bIniciar.dataset.ligado = "sim";
    bIniciar.disabled = false;
    bTrocar.disabled = false;
    segura();
    abreSala();
  }

  function desligar() {
    ligado = false;
    clearTimeout(tentativa);
    for (const x of conexoes.values()) { try { x.conn.send({ t: "fim" }); } catch (e) {} }
    const p = peer, lista = [...conexoes.values()];
    peer = null;
    conexoes.clear();
    conta();
    setTimeout(() => {
      for (const x of lista) { try { if (x.call) x.call.close(); } catch (e) {} try { x.conn.close(); } catch (e) {} }
      if (p) { try { p.destroy(); } catch (e) {} }
    }, 400);
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    video.srcObject = null;
    solta();
    bIniciar.textContent = "Iniciar transmissão";
    delete bIniciar.dataset.ligado;
    bTrocar.disabled = true;
    mostra("Desligado", false);
    Palco.estado("offline", ...PARADO);
  }

  bIniciar.addEventListener("click", () => {
    if (!ligado) return ligar();
    if (confirma) { clearTimeout(confirma); confirma = null; return desligar(); }
    bIniciar.textContent = "Tocar de novo para encerrar";
    confirma = setTimeout(() => { confirma = null; if (ligado) bIniciar.textContent = "Encerrar"; }, 3000);
  });
  bTrocar.addEventListener("click", trocar);
  bCopiar.addEventListener("click", async () => {
    const link = new URL("./", location.href).href;
    try { await navigator.clipboard.writeText(link); bCopiar.textContent = "Link copiado"; }
    catch (e) { bCopiar.textContent = link; bCopiar.style.textTransform = "none"; }
    setTimeout(() => { bCopiar.textContent = "Copiar link"; bCopiar.style.textTransform = ""; }, 4000);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !ligado) return;
    segura();
    const t = stream && stream.getVideoTracks()[0];
    if (!t || t.readyState === "ended") recupera();
    if (peer && !peer.destroyed && peer.disconnected) peer.reconnect();
  });
  addEventListener("beforeunload", (e) => { if (ligado) { e.preventDefault(); e.returnValue = ""; } });
  addEventListener("pagehide", () => {
    if (!ligado) return;
    for (const x of conexoes.values()) { try { x.conn.send({ t: "fim" }); } catch (e) {} }
  });

  // Chave do link de controle (#chave=...) -------------------------------------------------
  (async () => {
    bIniciar.disabled = true;
    bTrocar.disabled = true;
    conta();
    mostra("Desligado", false);
    let d = null;
    const h = location.hash.match(/^#chave=([A-Za-z0-9_-]{40,48})$/);
    if (h) {
      d = h[1];
      try { localStorage.setItem(GUARDA, d); } catch (e) {}
      history.replaceState(null, "", location.pathname + location.search);
    } else {
      try { d = localStorage.getItem(GUARDA); } catch (e) {}
    }
    if (!d) return Palco.estado("offline", "Link sem chave", "Use o link de controle completo, com a chave no final.");
    if (!window.isSecureContext || !navigator.mediaDevices || !crypto.subtle || !window.Peer) {
      return Palco.estado("offline", "Navegador sem suporte", "Abra este link no Safari ou no Chrome atualizado.");
    }
    let ok = false;
    try {
      chave = await crypto.subtle.importKey("jwk", { ...CFG.chavePublica, d, ext: true }, ALGORITMO, false, ["sign"]);
      const pub = await crypto.subtle.importKey("jwk", CFG.chavePublica, ALGORITMO, false, ["verify"]);
      const teste = mensagemDaProva("teste-da-chave", "controle");
      ok = await crypto.subtle.verify(ASSINATURA, pub, await crypto.subtle.sign(ASSINATURA, chave, teste), teste);
    } catch (e) { ok = false; }
    if (!ok) {
      try { localStorage.removeItem(GUARDA); } catch (e) {}
      return Palco.estado("offline", "Chave inválida", "Abra de novo o link de controle completo.");
    }
    Palco.estado("offline", ...PARADO);
    bIniciar.disabled = false;
  })();
}
