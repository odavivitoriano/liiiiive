/* tenda_____00 · página de controle (só para quem transmite).
 * 1. Prévia: a câmera abre só aqui, ninguém mais vê. Dá para escolher a câmera na lista
 *    (no Mac aparece o iPhone pela Câmera de Continuidade). A escolha fica guardada.
 * 2. Iniciar: abre a sala no servidor de sinalização e envia o vídeo para cada pessoa que chega,
 *    depois de provar com a chave do link de controle que é a transmissão oficial.
 * 3. Durante a live: microfone (abre e fecha), rádio (pausa e continua, igual para todos)
 *    e chat. O chat passa por aqui e não fica guardado em lugar nenhum: some ao encerrar. */
{
  const CFG = window.TENDA;
  const $ = (id) => document.getElementById(id);
  const palco = $("palco"), video = $("video"), barra = $("barra"), status = $("status"), contagem = $("contagem");
  const bIniciar = $("iniciar"), bCopiar = $("copiar"), lista = $("camera"), bMic = $("mic");
  const linhaRadio = $("linha-radio"), faixaAtual = $("faixa"), bRadio = $("bradio");
  const conteudo = $("conteudo"), painelChat = $("chat"), envio = $("envio"), inTexto = $("texto");
  const GUARDA = "tenda_____00-chave", GUARDA_CAMERA = "tenda_____00-camera", GUARDA_RADIO = "tenda_____00-radio";
  const DESLIGADA = ["Câmera desligada", "Toque em ligar câmera para ver a prévia."];
  const NOME_OFICIAL = "tenda_____00";

  let chave = null, stream = null, peer = null, ligado = false, abrindo = false;
  let tentativa = null, trava = null, confirma = null, escolhida = null;
  let mic = null, ctxAudio = null, silencio = null, faixas = null;
  const conexoes = new Map(); // id de quem assiste → { conn, call, pronto, envios }
  let mensagens = [], seq = 0;
  const silenciados = new Set();
  const radio = { tocando: false, base: 0, marco: 0 };
  try { escolhida = localStorage.getItem(GUARDA_CAMERA); } catch (e) {}

  const mostra = (texto, aoVivo) => { status.textContent = texto; barra.dataset.aovivo = aoVivo ? "sim" : "nao"; };
  const ativos = () => { let n = 0; for (const x of conexoes.values()) if (x.call) n++; return n; };
  const conta = () => { const n = ativos(); contagem.textContent = `${n} ${n === 1 ? "espectador" : "espectadores"}`; };
  const modo = (m) => { palco.dataset.modo = m; }; // "", "previa" ou "aovivo" (selo sobre o vídeo)
  const enviaTodos = (msg) => { for (const x of conexoes.values()) if (x.pronto) { try { x.conn.send(msg); } catch (e) {} } };

  function botoes() {
    if (ligado) { bIniciar.textContent = confirma ? "Tocar de novo para encerrar" : "Encerrar"; bIniciar.dataset.ligado = "sim"; }
    else { bIniciar.textContent = stream ? "Iniciar transmissão" : "Ligar câmera"; delete bIniciar.dataset.ligado; }
    bIniciar.disabled = !chave || abrindo;
    lista.disabled = !stream || abrindo || lista.options.length < 2;
    bMic.disabled = !ligado;
    bMic.textContent = mic ? "Fechar microfone" : "Abrir microfone";
    if (mic) bMic.dataset.aberto = "sim"; else delete bMic.dataset.aberto;
    palco.dataset.mic = mic ? "sim" : "nao";
    conteudo.dataset.aovivo = ligado ? "sim" : "nao";
    painelChat.hidden = !ligado;
    desenhaRadio();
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

  const remetente = (pc, tipo) => pc && pc.getSenders().find((s) => (s.track ? s.track.kind === tipo : false));

  function usa(novo) {
    const antigo = stream;
    stream = novo;
    video.srcObject = novo;
    const toca = video.play(); if (toca && toca.catch) toca.catch(() => {});
    const t = novo.getVideoTracks()[0];
    for (const x of conexoes.values()) {
      const s = remetente(x.call && x.call.peerConnection, "video");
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

  // Microfone --------------------------------------------------------------------------
  // A transmissão sempre leva uma faixa de áudio; fechada, ela é silêncio. Abrir o microfone
  // só troca o silêncio pela voz, sem derrubar ninguém.
  function trilhaSilenciosa() {
    if (!silencio || silencio.readyState === "ended") {
      if (!ctxAudio) ctxAudio = new (window.AudioContext || window.webkitAudioContext)();
      silencio = ctxAudio.createMediaStreamDestination().stream.getAudioTracks()[0];
    }
    return silencio;
  }
  const trocaAudio = (t) => {
    for (const x of conexoes.values()) {
      const s = remetente(x.call && x.call.peerConnection, "audio");
      if (s) s.replaceTrack(t).catch(() => {});
    }
  };
  async function abreMic() {
    if (!ligado || mic) return;
    bMic.disabled = true;
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false,
      });
      mic = s.getAudioTracks()[0];
      mic.addEventListener("ended", () => { if (mic) fechaMic(); });
      trocaAudio(mic);
      enviaTodos({ t: "mic", aberto: true });
    } catch (e) {
      mostra("Sem acesso ao microfone", true);
      setTimeout(() => { if (ligado) mostra("Ao vivo", true); }, 3000);
    }
    botoes();
  }
  function fechaMic() {
    const t = mic; mic = null;
    if (t) { trocaAudio(trilhaSilenciosa()); t.stop(); }
    enviaTodos({ t: "mic", aberto: false });
    botoes();
  }

  // Rádio ------------------------------------------------------------------------------
  // A posição é contada aqui e mandada para todos; cada pessoa toca o MP3 no mesmo ponto.
  const posRadio = () => (radio.tocando ? radio.base + (performance.now() - radio.marco) : radio.base);
  const estadoRadio = () => (faixas ? { tocando: radio.tocando, pos: Math.round(posRadio()) } : null);
  const guardaRadio = () => { try { localStorage.setItem(GUARDA_RADIO, String(Math.round(posRadio()))); } catch (e) {} };
  function enviaRadio() { const e = estadoRadio(); if (e) enviaTodos({ t: "radio", ...e }); desenhaRadio(); }
  function desenhaRadio() {
    linhaRadio.hidden = !faixas || !ligado;
    if (!faixas) return;
    const { i } = localizaRadio(faixas, posRadio());
    faixaAtual.textContent = `${radio.tocando ? "Tocando" : "Pausada"} · ${faixas[i].titulo}`;
    bRadio.textContent = radio.tocando ? "Pausar rádio" : "Continuar rádio";
    if (radio.tocando) bRadio.dataset.tocando = "sim"; else delete bRadio.dataset.tocando;
  }
  function radioComeca() {
    if (!faixas) return;
    let base = 0;
    try { base = Number(localStorage.getItem(GUARDA_RADIO)) || 0; } catch (e) {}
    radio.base = base; radio.marco = performance.now(); radio.tocando = true;
  }
  function radioPara() { radio.base = posRadio(); radio.marco = performance.now(); radio.tocando = false; guardaRadio(); }
  bRadio.addEventListener("click", () => {
    if (!ligado || !faixas) return;
    if (radio.tocando) radioPara(); else { radio.marco = performance.now(); radio.tocando = true; }
    enviaRadio();
  });
  setInterval(() => { if (ligado && faixas) { enviaRadio(); if (radio.tocando) guardaRadio(); } }, 10000);
  setInterval(desenhaRadio, 1000);

  // Chat -------------------------------------------------------------------------------
  const limpaTexto = (s, max) => String(s || "").normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .replace(/\s+/g, " ").trim().slice(0, max);
  const reservado = (n) => n.toLowerCase().replace(/[^a-z0-9]/g, "").includes("tenda");
  const chave_ = (n) => n.toLowerCase().replace(/\s+/g, "");
  const publica = (m) => ({ id: m.id, nome: m.nome, texto: m.texto, oficial: !!m.oficial });

  const chat = Chat($("mensagens"), {
    moderar(acao, m) {
      const orig = mensagens.find((x) => x.id === m.id);
      mensagens = mensagens.filter((x) => x.id !== m.id);
      enviaTodos({ t: "apagar", id: m.id });
      chat.apaga(m.id);
      if (acao === "silenciar") {
        silenciados.add(chave_(m.nome));
        if (orig && orig.de) silenciados.add(orig.de);
        chat.aviso(`${m.nome} foi silenciado (só ele continua vendo as próprias mensagens).`);
      }
    },
  });

  function publicaMensagem(m) {
    mensagens.push(m);
    if (mensagens.length > 120) mensagens = mensagens.slice(-120);
    chat.adiciona(publica(m));
    enviaTodos({ t: "chat", m: publica(m) });
  }

  function msgDeQuemAssiste(conn, x, m) {
    const nome = limpaTexto(m.nome, 24), texto = limpaTexto(m.texto, 280);
    if (!nome || !texto) return;
    if (reservado(nome)) return conn.send({ t: "recusado", motivo: "nome" });
    const agora = Date.now();
    x.envios = (x.envios || []).filter((t) => agora - t < 8000);
    if (x.envios.length >= 3 || (x.envios.length && agora - x.envios[x.envios.length - 1] < 1500)) {
      return conn.send({ t: "recusado", motivo: "rapido" });
    }
    x.envios.push(agora);
    const msg = { id: `m${++seq}`, nome, texto, de: conn.peer };
    // Silenciado: a mensagem volta só para quem mandou
    if (silenciados.has(conn.peer) || silenciados.has(chave_(nome))) {
      silenciados.add(conn.peer);
      return conn.send({ t: "chat", m: publica(msg) });
    }
    publicaMensagem(msg);
  }

  envio.addEventListener("submit", (e) => {
    e.preventDefault();
    const texto = limpaTexto(inTexto.value, 280);
    if (!texto || !ligado) return;
    publicaMensagem({ id: `m${++seq}`, nome: NOME_OFICIAL, texto, oficial: true });
    inTexto.value = "";
  });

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
        conexoes.set(conn.peer, { conn, call: null, pronto: false, envios: [] });
        conn.send({ t: "assinatura", s: await assina(m.n, conn.peer) });
        return;
      }
      const x = conexoes.get(conn.peer);
      if (!x || x.conn !== conn) return;
      if (m.t === "pronto" && !x.call && stream) {
        x.pronto = true;
        conn.send({ t: "estado", mic: !!mic, radio: estadoRadio(), historico: mensagens.slice(-60).map(publica) });
        const saida = new MediaStream([stream.getVideoTracks()[0], mic || trilhaSilenciosa()]);
        const call = p.call(conn.peer, saida);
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
      } else if (m.t === "msg" && x.pronto) {
        msgDeQuemAssiste(conn, x, m);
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
    trilhaSilenciosa(); // precisa nascer dentro do toque (iPhone)
    if (ctxAudio && ctxAudio.state === "suspended") ctxAudio.resume().catch(() => {});
    ligado = true;
    mensagens = []; seq = 0; silenciados.clear(); chat.limpa();
    radioComeca();
    modo("aovivo");
    segura();
    abreSala();
    botoes();
  }

  function encerrar() {
    if (mic) fechaMic();
    if (faixas && radio.tocando) radioPara();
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
    mensagens = []; silenciados.clear(); chat.limpa();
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
  bMic.addEventListener("click", () => (mic ? fechaMic() : abreMic()));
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
    if (ctxAudio && ctxAudio.state === "suspended") ctxAudio.resume().catch(() => {});
    if (peer && !peer.destroyed && peer.disconnected) peer.reconnect();
  });
  addEventListener("beforeunload", (e) => { if (ligado) { e.preventDefault(); e.returnValue = ""; } });
  addEventListener("pagehide", () => {
    if (!ligado) return;
    if (faixas && radio.tocando) guardaRadio();
    for (const x of conexoes.values()) { try { x.conn.send({ t: "fim" }); } catch (e) {} }
  });

  // Chave do link de controle (#chave=...) e prévia automática ------------------------------
  (async () => {
    conta();
    modo("");
    mostra("Desligado", false);
    botoes();
    carregaRadio().then((f) => { faixas = f; desenhaRadio(); });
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
