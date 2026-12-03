/* tenda_____00 · página de controle (só para quem transmite).
 * 1. Prévia: a câmera abre só aqui, ninguém mais vê. Dá para escolher a câmera na lista
 *    (no Mac aparece o iPhone pela Câmera de Continuidade). A escolha fica guardada.
 * 2. Iniciar: abre a sala no servidor de sinalização e envia o vídeo para cada pessoa que chega,
 *    depois de provar com a chave do link de controle que é a transmissão oficial.
 * 3. Durante a live: microfone (abre e fecha), rádio (pausa e continua, igual para todos)
 *    e chat. O chat passa por aqui e não fica guardado em lugar nenhum: some ao encerrar.
 * Com CFG.sfu, o vídeo vai uma vez só para a Cloudflare (sfu.js), que repassa para todos;
 * a sala continua levando chat, rádio e microfone para cada pessoa. */
{
  const CFG = window.TENDA;
  const SFU = !!CFG.sfu;
  const $ = (id) => document.getElementById(id);
  const palco = $("palco"), video = $("video"), barra = $("barra"), status = $("status"), contagem = $("contagem");
  const bIniciar = $("iniciar"), bCopiar = $("copiar"), lista = $("camera"), bMic = $("mic");
  const linhaRadio = $("linha-radio"), faixaAtual = $("faixa"), bRadio = $("bradio");
  const conteudo = $("conteudo"), painelChat = $("chat"), envio = $("envio"), inTexto = $("texto"), bChat = $("bchat");
  const bEsquecer = $("esquecer");
  const GUARDA = "tenda_____00-chave", GUARDA_CAMERA = "tenda_____00-camera", GUARDA_RADIO = "tenda_____00-radio";
  const DESLIGADA = ["Câmera desligada", "Toque em ligar câmera para ver a prévia."];
  const NOME_OFICIAL = "tenda_____00";

  let chave = null, stream = null, peer = null, ligado = false, abrindo = false;
  let tentativa = null, trava = null, confirma = null, escolhida = null;
  let mic = null, ctxAudio = null, silencio = null, faixas = null;
  const conexoes = new Map(); // id de quem assiste → { conn, call, oi, pronto, lotado, envios, pacotes }
  const MAX_CONEXOES = CFG.maxEspectadores + 5; // inclui quem ainda está se conectando
  let mensagens = [], seq = 0, chatPausado = false, publica_ = null;
  const silenciados = new Set();
  const radio = { tocando: false, base: 0, marco: 0 };
  // Cloudflare: tx = publicação ativa; sfuTexto/salaTexto = avisos de cada parte (vazio = tudo certo)
  let tx = null, publicando = false, republicaT = null, preEncerrar = null, sfuTexto = "", salaTexto = "", opPeer = CFG.peer;
  try { escolhida = localStorage.getItem(GUARDA_CAMERA); } catch (e) {}

  const mostra = (texto, aoVivo) => { status.textContent = texto; barra.dataset.aovivo = aoVivo ? "sim" : "nao"; };
  // Situação da sala (chat). No modo Cloudflare ela não decide se está ao vivo: só complementa.
  function atualizaStatus() {
    if (!ligado) return;
    if (sfuTexto) return mostra(sfuTexto, false);
    mostra(salaTexto ? `Ao vivo · chat: ${salaTexto}` : "Ao vivo", true);
  }
  function mostraSala(texto, ok) {
    if (!SFU) return mostra(texto, ok);
    salaTexto = ok ? "" : texto.charAt(0).toLowerCase() + texto.slice(1);
    atualizaStatus();
  }
  function mostraNormal() {
    if (!ligado) return mostra("Prévia — ainda não está ao vivo", false);
    if (SFU) atualizaStatus(); else mostra("Ao vivo", true);
  }
  const ativos = () => { let n = 0; for (const x of conexoes.values()) if (SFU ? x.pronto : x.call) n++; return n; };
  const conta = () => { const n = ativos(); contagem.textContent = `${n} ${n === 1 ? "espectador" : "espectadores"}`; };
  const modo = (m) => { palco.dataset.modo = m; }; // "", "previa" ou "aovivo" (selo sobre o vídeo)
  const enviaTodos = (msg) => { for (const x of conexoes.values()) if (x.pronto) { try { x.conn.send(msg); } catch (e) {} } };

  function botoes() {
    if (ligado) { bIniciar.textContent = confirma ? "Tocar de novo para encerrar" : "Encerrar"; bIniciar.dataset.ligado = "sim"; }
    else { bIniciar.textContent = stream ? "Iniciar transmissão" : "Ligar câmera"; delete bIniciar.dataset.ligado; }
    bIniciar.disabled = !chave || abrindo;
    lista.disabled = !stream || abrindo || lista.options.length < 2;
    bMic.disabled = !ligado;
    bChat.textContent = chatPausado ? "Abrir chat" : "Pausar chat";
    if (chatPausado) bChat.dataset.pausado = "sim"; else delete bChat.dataset.pausado;
    bEsquecer.hidden = !chave || ligado;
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
    // Pela Cloudflare a câmera abre em 1080p (o envio é um só); direto (P2P), em 720p
    const v = SFU ? { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } }
      : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };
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
    if (tx) tx.video.replaceTrack(t).catch(() => {});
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
      setTimeout(() => { if (stream) mostraNormal(); }, 3000);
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
      try { usa(await abreCamera(escolhida)); reabrindo = false; mostraNormal(); return atualizaLista(); }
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
    if (tx) tx.audio.replaceTrack(t).catch(() => {});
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
      setTimeout(() => { if (ligado) mostraNormal(); }, 3000);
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
    const nome = limpaNome(m.nome), texto = limpaTexto(m.texto, 280);
    if (!nome || nomeReservado(nome)) return conn.send({ t: "recusado", motivo: "nome" });
    if (!texto) return;
    if (chatPausado) return conn.send({ t: "recusado", motivo: "pausado" });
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

  bChat.addEventListener("click", () => {
    if (!ligado) return;
    chatPausado = !chatPausado;
    enviaTodos({ t: "chat-pausado", sim: chatPausado });
    chat.aviso(chatPausado ? "Chat pausado: ninguém do público consegue mandar mensagem." : "Chat aberto de novo.");
    botoes();
  });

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
    const fecha = () => { try { conn.close(); } catch (e) {} };
    // Só conversa no formato combinado, e com um número limitado de conexões ao mesmo tempo
    if (conn.serialization !== "json" || !ligado) { conn.on("open", fecha); setTimeout(fecha, 1500); return; }
    const antes = conexoes.get(conn.peer);
    if (antes) sai(conn.peer, antes.conn);
    if (conexoes.size >= MAX_CONEXOES) { conn.on("open", fecha); setTimeout(fecha, 1500); return; }
    const x = { conn, call: null, oi: false, pronto: false, lotado: false, envios: [], pacotes: [] };
    conexoes.set(conn.peer, x);
    // Quem não termina de entrar em 20 s sai (não fica ocupando lugar)
    setTimeout(() => { if (conexoes.get(conn.peer) === x && !x.pronto) sai(conn.peer, conn); }, 20000);

    conn.on("data", async (m) => {
      if (!ligado || peer !== p || conexoes.get(conn.peer) !== x) return;
      const agora = Date.now();
      x.pacotes = x.pacotes.filter((t) => agora - t < 10000);
      x.pacotes.push(agora);
      if (x.pacotes.length > 30) return sai(conn.peer, conn); // enxurrada de pacotes: derruba
      if (!m || typeof m !== "object") return;
      if (m.t === "oi" && !x.oi && typeof m.n === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(m.n)) {
        x.oi = true;
        conn.send({ t: "assinatura", s: await assina(m.n, conn.peer) });
        if (ativos() >= CFG.maxEspectadores) {
          x.lotado = true;
          conn.send({ t: "lotado" });
          setTimeout(() => sai(conn.peer, conn), 1000);
        }
        return;
      }
      if (SFU && m.t === "pronto" && x.oi && !x.lotado && !x.pronto) {
        x.pronto = true; // o vídeo vai pela Cloudflare; aqui só chat, rádio e microfone
        conn.send({ t: "estado", mic: !!mic, chatPausado, radio: estadoRadio(), historico: mensagens.slice(-60).map(publica) });
        conta();
        return;
      }
      if (!SFU && m.t === "pronto" && x.oi && !x.lotado && !x.call && stream) {
        x.pronto = true;
        conn.send({ t: "estado", mic: !!mic, chatPausado, radio: estadoRadio(), historico: mensagens.slice(-60).map(publica) });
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
      } else if (m.t === "msg" && x.pronto && (SFU || x.call)) {
        msgDeQuemAssiste(conn, x, m);
      }
    });
    conn.on("close", () => sai(conn.peer, conn));
    conn.on("error", () => sai(conn.peer, conn));
  }

  // Confere quem está numa sala: true se for outra página de controle (prova que tem a chave)
  function provaSala(id) {
    return new Promise((ok) => {
      let fim = false;
      const p = new Peer(CFG.peer);
      const acaba = (v) => { if (fim) return; fim = true; clearTimeout(t); try { p.destroy(); } catch (e) {} ok(v); };
      const t = setTimeout(() => acaba(false), 10000);
      p.on("error", () => acaba(false));
      p.on("open", () => {
        const n = B64.de(crypto.getRandomValues(new Uint8Array(24)));
        const c = p.connect(id, { reliable: true, serialization: "json" });
        c.on("open", () => c.send({ t: "oi", n }));
        c.on("data", async (m) => {
          if (!m || m.t !== "assinatura" || typeof m.s !== "string" || m.s.length > 200) return;
          let v = false;
          try { v = await crypto.subtle.verify(ASSINATURA, publica_, B64.para(m.s), mensagemDaProva(n, p.id)); } catch (e) {}
          acaba(v);
        });
        c.on("close", () => acaba(false));
      });
    });
  }

  function abreSala(i = 0) {
    clearTimeout(tentativa);
    if (peer) { try { peer.destroy(); } catch (e) {} }
    mostraSala("Conectando…", false);
    const p = new Peer(CFG.salas[i], opPeer);
    peer = p;
    p.on("open", () => { if (peer === p) mostraSala("Ao vivo", true); });
    p.on("connection", (conn) => { if (peer === p) recebe(conn, p); else { try { conn.close(); } catch (e) {} } });
    p.on("error", (e) => {
      if (peer !== p) return;
      if (e.type === "unavailable-id") {
        p.destroy();
        peer = null;
        mostraSala("Conferindo a sala…", false);
        provaSala(CFG.salas[i]).then((outraPagina) => {
          if (!ligado || peer) return;
          if (outraPagina) {
            mostraSala("Já tem uma transmissão aberta em outra página de controle — tentando de novo…", false);
            tentativa = setTimeout(() => { if (ligado && !peer) abreSala(i); }, 8000);
            return;
          }
          // Sala ocupada por alguém sem a chave (ou que caiu há pouco): passa para a próxima
          const prox = (i + 1) % CFG.salas.length;
          if (prox === 0) {
            mostraSala("Salas ocupadas — tentando de novo…", false);
            tentativa = setTimeout(() => { if (ligado && !peer) abreSala(0); }, 8000);
          } else abreSala(prox);
        });
      } else if (["network", "server-error", "socket-error", "socket-closed"].includes(e.type)) {
        mostraSala("Sem conexão — tentando de novo…", false);
        clearTimeout(tentativa);
        tentativa = setTimeout(() => {
          if (!ligado || peer !== p) return;
          if (p.destroyed) abreSala(); else if (p.disconnected) p.reconnect();
        }, 5000);
      }
    });
    p.on("disconnected", () => {
      if (peer !== p || !ligado) return;
      if (SFU) mostraSala("Reconectando…", false); else mostra("Reconectando…", ativos() > 0);
      setTimeout(() => { if (peer === p && ligado && !p.destroyed && p.disconnected) p.reconnect(); }, 2000);
    });
  }

  // Cloudflare ------------------------------------------------------------------------------
  function republica(ms, texto) {
    sfuTexto = texto;
    atualizaStatus();
    clearTimeout(republicaT);
    republicaT = setTimeout(() => { if (ligado && !tx) publicaSfu(); }, ms);
  }
  // Deixa pronto um "encerrar" assinado, para mandar mesmo se a página fechar de repente
  async function preparaEncerrar() {
    const t = tx;
    if (!t) return;
    try { const c = await Sfu.assina("encerrar", { geracao: t.geracao, mids: t.mids }, chave); if (tx === t) preEncerrar = c; } catch (e) {}
  }
  async function publicaSfu() {
    if (!ligado || publicando || tx || !stream) return;
    publicando = true;
    clearTimeout(republicaT);
    sfuTexto = sfuTexto || "Conectando à transmissão…";
    atualizaStatus();
    let t = null;
    try {
      t = await Sfu.publica({
        chave, trilhaVideo: stream.getVideoTracks()[0], trilhaAudio: mic || trilhaSilenciosa(), bits: CFG.camadas,
        aoCair: () => { if (tx === t) { tx = null; preEncerrar = null; t.fecha(); republica(1500, "Conexão caiu — reconectando…"); } },
      });
    } catch (e) {
      publicando = false;
      if (!ligado) return;
      if (e.status === 401 && e.message === "horario") return republica(15000, "O relógio deste aparelho está errado — acerte a data e a hora");
      if (e.status === 503) return republica(30000, "A transmissão pela Cloudflare está desligada no servidor");
      return republica(5000, "Não conectou — tentando de novo…");
    }
    publicando = false;
    if (!ligado) { encerraTx(t); return; } // encerrou enquanto conectava
    tx = t;
    sfuTexto = "";
    // câmera ou microfone podem ter mudado enquanto conectava
    if (stream) t.video.replaceTrack(stream.getVideoTracks()[0]).catch(() => {});
    t.audio.replaceTrack(mic || trilhaSilenciosa()).catch(() => {});
    atualizaStatus();
    preparaEncerrar();
  }
  function encerraTx(t) {
    if (!t) return;
    Sfu.assinado("encerrar", { geracao: t.geracao, mids: t.mids }, chave).catch(() => {}).finally(() => t.fecha());
  }
  // A cada 20 s avisa o servidor que continua no ar (sem aviso por 90 s, a live é dada como encerrada)
  setInterval(async () => {
    const t = tx;
    if (!SFU || !ligado || !t) return;
    try { await Sfu.assinado("vivo", { geracao: t.geracao }, chave); preparaEncerrar(); }
    catch (e) {
      if (e.status !== 409 || tx !== t) return;
      tx = null; preEncerrar = null; t.fecha();
      if (e.message === "outra-live") { // a live foi iniciada em outro aparelho: este para, sem brigar
        encerrar();
        mostra("A live foi iniciada em outra página de controle — esta parou", false);
      } else republica(500, "Reconectando…");
    }
  }, 20000);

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
    mensagens = []; seq = 0; silenciados.clear(); chat.limpa(); chatPausado = false;
    radioComeca();
    modo("aovivo");
    segura();
    if (SFU) {
      sfuTexto = ""; salaTexto = "";
      publicaSfu();
      // a sala do chat também usa o repasse (TURN), para quem está em rede fechada conseguir entrar
      Sfu.servidores().then((ice) => {
        opPeer = { ...CFG.peer, config: { ...CFG.peer.config, iceServers: [...CFG.peer.config.iceServers, ...ice] } };
        if (ligado && !peer) abreSala();
      });
    } else abreSala();
    botoes();
  }

  function encerrar() {
    if (mic) fechaMic();
    if (faixas && radio.tocando) radioPara();
    ligado = false;
    clearTimeout(tentativa);
    if (SFU) { clearTimeout(republicaT); const t = tx; tx = null; preEncerrar = null; sfuTexto = ""; salaTexto = ""; encerraTx(t); }
    for (const x of conexoes.values()) { try { x.conn.send({ t: "fim" }); } catch (e) {} }
    const p = peer, todas = [...conexoes.values()];
    peer = null;
    conexoes.clear();
    conta();
    setTimeout(() => {
      for (const x of todas) { try { if (x.call) x.call.close(); } catch (e) {} try { x.conn.close(); } catch (e) {} }
      if (p) { try { p.destroy(); } catch (e) {} }
    }, 400);
    mensagens = []; silenciados.clear(); chat.limpa(); chatPausado = false;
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
    const link = new URL(CFG.pagina || "./", location.href).href;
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
    if (SFU && !tx && !publicando) publicaSfu();
  });
  addEventListener("beforeunload", (e) => { if (ligado) { e.preventDefault(); e.returnValue = ""; } });
  addEventListener("pagehide", () => {
    if (!ligado) return;
    if (faixas && radio.tocando) guardaRadio();
    if (SFU && preEncerrar) { Sfu.pede("encerrar", preEncerrar, true).catch(() => {}); preEncerrar = null; }
    for (const x of conexoes.values()) { try { x.conn.send({ t: "fim" }); } catch (e) {} }
  });

  // Chave do link de controle --------------------------------------------------------------
  // A chave chega uma vez pelo link (#chave=...) e fica guardada no aparelho como chave do
  // navegador que não pode ser copiada (IndexedDB, "não extraível"): nenhum script consegue
  // ler o texto dela, nem outras páginas do pacificadores.org. Nunca fica em texto no aparelho.
  const Cofre = {
    db: null,
    abre() {
      if (this.db) return Promise.resolve(this.db);
      return new Promise((ok, erro) => {
        const r = indexedDB.open("tenda_____00", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("chaves");
        r.onsuccess = () => { this.db = r.result; ok(r.result); };
        r.onerror = () => erro(r.error);
        r.onblocked = () => erro(new Error("bloqueado"));
      });
    },
    async faz(modo, f) {
      const db = await this.abre();
      return new Promise((ok, erro) => {
        const tx = db.transaction("chaves", modo);
        const pedido = f(tx.objectStore("chaves"));
        tx.oncomplete = () => ok(pedido ? pedido.result : undefined);
        tx.onerror = () => erro(tx.error);
        tx.onabort = () => erro(tx.error);
      });
    },
    le(k) { return this.faz("readonly", (s) => s.get(k)); },
    grava(k, v) { return this.faz("readwrite", (s) => s.put(v, k)); },
    apaga(k) { return this.faz("readwrite", (s) => s.delete(k)); },
  };
  const importaChave = (d) => crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: CFG.chavePublica.x, y: CFG.chavePublica.y, d }, ALGORITMO, false, ["sign"]);

  bEsquecer.addEventListener("click", async () => {
    if (ligado) return;
    try { await Cofre.apaga("controle"); } catch (e) {}
    try { localStorage.removeItem(GUARDA); } catch (e) {}
    location.reload();
  });

  (async () => {
    conta();
    modo("");
    mostra("Desligado", false);
    botoes();
    carregaRadio().then((f) => { faixas = f; desenhaRadio(); });
    const h = location.hash.match(/^#chave=([A-Za-z0-9_-]{40,48})$/);
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
    if (!window.isSecureContext || !navigator.mediaDevices || !crypto.subtle || !window.Peer || !window.indexedDB) {
      return Palco.estado("offline", "Navegador sem suporte", "Abra este link no Safari ou no Chrome atualizado.");
    }
    let k = null, deTexto = null;
    try { publica_ = await crypto.subtle.importKey("jwk", CFG.chavePublica, ALGORITMO, false, ["verify"]); } catch (e) {}
    try {
      if (h) k = await importaChave(h[1]);
      else {
        k = await Cofre.le("controle").catch(() => null);
        // versão anterior guardava em texto: converte uma vez e apaga o texto
        if (!k) { try { deTexto = localStorage.getItem(GUARDA); } catch (e) {} if (deTexto) k = await importaChave(deTexto); }
      }
    } catch (e) { k = null; }
    try { localStorage.removeItem(GUARDA); } catch (e) {}
    if (!k && h) return Palco.estado("offline", "Chave inválida", "Abra de novo o link de controle completo.");
    if (!k) return Palco.estado("offline", "Link sem chave", "Use o link de controle completo, com a chave no final.");
    let ok = false;
    try {
      const teste = mensagemDaProva("teste-da-chave", "controle");
      ok = await crypto.subtle.verify(ASSINATURA, publica_, await crypto.subtle.sign(ASSINATURA, k, teste), teste);
    } catch (e) { ok = false; }
    if (!ok) {
      try { await Cofre.apaga("controle"); } catch (e) {}
      return Palco.estado("offline", "Chave inválida", "Abra de novo o link de controle completo.");
    }
    chave = k;
    try { await Cofre.grava("controle", k); } catch (e) {}
    Palco.estado("offline", ...DESLIGADA);
    botoes();
    ligaCamera();
  })();
}
