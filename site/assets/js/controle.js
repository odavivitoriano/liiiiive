/* tenda_____00 · página de controle (só para quem transmite).
 * 1. Prévia: a câmera abre só aqui, ninguém mais vê. Dá para escolher a câmera na lista
 *    (no Mac aparece o iPhone pela Câmera de Continuidade). A escolha fica guardada.
 * 2. Iniciar: abre a sala no servidor de sinalização e envia o vídeo (sem áudio) para cada
 *    pessoa que chega, depois de provar com a chave do link de controle que é a transmissão oficial. */
{
  const CFG = window.TENDA;
  const $ = (id) => document.getElementById(id);
  const palco = $("palco"), video = $("video"), barra = $("barra"), status = $("status"), contagem = $("contagem");
  const bIniciar = $("iniciar"), bCopiar = $("copiar"), lista = $("camera");
  const GUARDA = "tenda_____00-chave", GUARDA_CAMERA = "tenda_____00-camera";
  const DESLIGADA = ["Câmera desligada", "Toque em ligar câmera para ver a prévia."];

  let chave = null, stream = null, peer = null, ligado = false, abrindo = false;
  let tentativa = null, trava = null, confirma = null, escolhida = null;
  const conexoes = new Map(); // id de quem assiste → { conn, call }
  try { escolhida = localStorage.getItem(GUARDA_CAMERA); } catch (e) {}

  const mostra = (texto, aoVivo) => { status.textContent = texto; barra.dataset.aovivo = aoVivo ? "sim" : "nao"; };
  const ativos = () => { let n = 0; for (const x of conexoes.values()) if (x.call) n++; return n; };
  const conta = () => { const n = ativos(); contagem.textContent = `${n} ${n === 1 ? "espectador" : "espectadores"}`; };
  const modo = (m) => { palco.dataset.modo = m; }; // "", "previa" ou "aovivo" (selo sobre o vídeo)

  function botoes() {
    if (ligado) { bIniciar.textContent = confirma ? "Tocar de novo para encerrar" : "Encerrar"; bIniciar.dataset.ligado = "sim"; }
    else { bIniciar.textContent = stream ? "Iniciar transmissão" : "Ligar câmera"; delete bIniciar.dataset.ligado; }
    bIniciar.disabled = !chave || abrindo;
    lista.disabled = !stream || abrindo || lista.options.length < 2;
  }

  const assina = async (nonce, quem) => B64.de(await crypto.subtle.sign(ASSINATURA, chave, mensagemDaProva(nonce, quem)));

  // Câmeras ---------------------------------------------------------------------------
  async function abreCamera(id) {
    const v = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };
    if (id) v.deviceId = { exact: id }; else v.facingMode = { ideal: "environment" };
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: v });
    const t = s.getVideoTracks()[0];
    try { t.contentHint = "motion"; } catch (e) {}
    t.addEventListener("ended", () => { if (stream && stream.getVideoTracks()[0] === t) caiu(); });
    return s;
  }

  function usa(novo) {
    const antigo = stream;
    stream = novo;
    video.srcObject = novo;
    const toca = video.play(); if (toca && toca.catch) toca.catch(() => {});
    const t = novo.getVideoTracks()[0];
    for (const x of conexoes.values()) {
      const pc = x.call && x.call.peerConnection;
      const s = pc && pc.getSenders().find((s) => !s.track || s.track.kind === "video");
      if (s) s.replaceTrack(t).catch(() => {});
    }
    if (antigo && antigo !== novo) antigo.getTracks().forEach((x) => x.stop());
    const id = t.getSettings && t.getSettings().deviceId;
    if (id) { escolhida = id; try { localStorage.setItem(GUARDA_CAMERA, id); } catch (e) {} }
    Palco.estado("aovivo");
    modo(ligado ? "aovivo" : "previa");
  }

  async function atualizaLista() {
    let cams = [];
    try { cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"); } catch (e) {}
    const atual = stream && stream.getVideoTracks()[0].getSettings().deviceId;
    lista.textContent = "";
    cams.forEach((d, i) => {
      const o = document.createElement("option");
      o.value = d.deviceId;
      o.textContent = d.label || `Câmera ${i + 1}`;
      lista.append(o);
    });
    if (!cams.length) { const o = document.createElement("option"); o.textContent = "Nenhuma câmera"; lista.append(o); }
    if (atual && cams.some((d) => d.deviceId === atual)) lista.value = atual;
    botoes();
  }

  // Liga a prévia (tenta a câmera guardada; se ela não estiver conectada, abre a padrão)
  async function ligaCamera() {
    abrindo = true; botoes();
    mostra("Abrindo a câmera…", false);
    try {
      let s = null;
      if (escolhida) { try { s = await abreCamera(escolhida); } catch (e) { s = null; } }
      usa(s || (await abreCamera(null)));
      mostra("Prévia — ainda não está ao vivo", false);
    } catch (e) {
      mostra("Desligado", false);
      Palco.estado("offline", "Sem acesso à câmera", "Libere a câmera para este site nas configurações do navegador.");
    }
    abrindo = false;
    await atualizaLista();
  }

  // Troca pela câmera escolhida na lista (vale na prévia e durante a transmissão)
  async function trocaPara(id) {
    if (!id || !stream) return;
    const atual = stream.getVideoTracks()[0].getSettings().deviceId;
    if (id === atual) return;
    abrindo = true; botoes();
    stream.getTracks().forEach((t) => t.stop()); // alguns aparelhos não abrem duas câmeras juntas
    try { usa(await abreCamera(id)); }
    catch (e) {
      try { usa(await abreCamera(atual)); } catch (e2) { caiu(); }
      mostra("Não foi possível abrir essa câmera", ligado);
      setTimeout(() => { if (stream) mostra(ligado ? "Ao vivo" : "Prévia — ainda não está ao vivo", ligado); }, 3000);
    }
    abrindo = false;
    await atualizaLista();
  }

  // A câmera caiu (iPhone desconectou do Mac, celular bloqueou a tela...): tenta reabrir a mesma.
  // Durante a transmissão nunca troca sozinha por outra câmera.
  let reabrindo = false;
  async function caiu() {
    if (reabrindo) return;
    reabrindo = true;
    for (let i = 0; i < 5 && document.visibilityState === "visible"; i++) {
      try { usa(await abreCamera(escolhida)); reabrindo = false; mostra(ligado ? "Ao vivo" : "Prévia — ainda não está ao vivo", ligado); return atualizaLista(); }
      catch (e) { await new Promise((ok) => setTimeout(ok, 2000)); }
    }
    reabrindo = false;
    if (stream && stream.getVideoTracks()[0].readyState === "ended") {
      mostra(ligado ? "Câmera desconectada — escolha outra na lista" : "Câmera desconectada", false);
      if (!ligado) {
        stream = null;
        video.srcObject = null;
        modo("");
        Palco.estado("offline", "Câmera desconectada", "Toque em ligar câmera ou escolha outra.");
      }
    }
    atualizaLista();
  }

  // Limite de qualidade por espectador (o vídeo sai daqui para cada um)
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

  // Iniciar / encerrar a transmissão (a câmera continua em prévia depois de encerrar) -------
  function iniciar() {
    if (!stream) return;
    ligado = true;
    modo("aovivo");
    segura();
    abreSala();
    botoes();
  }

  function encerrar() {
    ligado = false;
    clearTimeout(tentativa);
    for (const x of conexoes.values()) { try { x.conn.send({ t: "fim" }); } catch (e) {} }
    const p = peer, todas = [...conexoes.values()];
    peer = null;
    conexoes.clear();
    conta();
    setTimeout(() => {
      for (const x of todas) { try { if (x.call) x.call.close(); } catch (e) {} try { x.conn.close(); } catch (e) {} }
      if (p) { try { p.destroy(); } catch (e) {} }
    }, 400);
    solta();
    modo(stream ? "previa" : "");
    mostra(stream ? "Prévia — ainda não está ao vivo" : "Desligado", false);
    botoes();
  }

  bIniciar.addEventListener("click", () => {
    if (!stream && !ligado) return ligaCamera();
    if (!ligado) return iniciar();
    if (confirma) { clearTimeout(confirma); confirma = null; return encerrar(); }
    confirma = setTimeout(() => { confirma = null; botoes(); }, 3000);
    botoes();
  });
  lista.addEventListener("change", () => trocaPara(lista.value));
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", () => atualizaLista());
  }
  bCopiar.addEventListener("click", async () => {
    const link = new URL("./", location.href).href;
    try { await navigator.clipboard.writeText(link); bCopiar.textContent = "Link copiado"; }
    catch (e) { bCopiar.textContent = link; bCopiar.style.textTransform = "none"; }
    setTimeout(() => { bCopiar.textContent = "Copiar link"; bCopiar.style.textTransform = ""; }, 4000);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const t = stream && stream.getVideoTracks()[0];
    if (t && t.readyState === "ended") caiu();
    if (!ligado) return;
    segura();
    if (peer && !peer.destroyed && peer.disconnected) peer.reconnect();
  });
  addEventListener("beforeunload", (e) => { if (ligado) { e.preventDefault(); e.returnValue = ""; } });
  addEventListener("pagehide", () => {
    if (!ligado) return;
    for (const x of conexoes.values()) { try { x.conn.send({ t: "fim" }); } catch (e) {} }
  });

  // Chave do link de controle (#chave=...) e prévia automática ------------------------------
  (async () => {
    conta();
    modo("");
    mostra("Desligado", false);
    botoes();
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
      const k = await crypto.subtle.importKey("jwk", { ...CFG.chavePublica, d, ext: true }, ALGORITMO, false, ["sign"]);
      const pub = await crypto.subtle.importKey("jwk", CFG.chavePublica, ALGORITMO, false, ["verify"]);
      const teste = mensagemDaProva("teste-da-chave", "controle");
      ok = await crypto.subtle.verify(ASSINATURA, pub, await crypto.subtle.sign(ASSINATURA, k, teste), teste);
      if (ok) chave = k;
    } catch (e) { ok = false; }
    if (!ok) {
      try { localStorage.removeItem(GUARDA); } catch (e) {}
      return Palco.estado("offline", "Chave inválida", "Abra de novo o link de controle completo.");
    }
    Palco.estado("offline", ...DESLIGADA);
    botoes();
    ligaCamera();
  })();
}
