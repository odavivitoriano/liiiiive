/* tenda_____00 · página de quem assiste.
 * Procura a sala da transmissão, confere a assinatura (só aceita vídeo de quem tem a chave do
 * link de controle) e mostra o vídeo. Durante a live: botão de áudio (rádio + voz quando o
 * microfone do controle está aberto) e chat. Tudo some quando a transmissão acaba.
 * Com CFG.sfu, o vídeo vem pela Cloudflare (sfu.js) e a sala só leva chat, rádio e microfone. */
{
  const CFG = window.TENDA;
  const $ = (id) => document.getElementById(id);
  const video = $("video"), som = $("som"), radio = $("radio");
  const painelChat = $("chat"), envio = $("envio"), inNome = $("nome"), inTexto = $("texto"), quem = $("quem");
  const conteudo = $("conteudo");
  const SEM_SINAL = ["Sem transmissão", "A transmissão terminou ou não está ativa no momento."];
  const GUARDA_NOME = "tenda_____00-nome";

  const SFU = !!CFG.sfu;
  let peer = null, conn = null, chamada = null, verificado = false, nonce = "";
  let sfu = null, vez = null, geracao = null, entrando = false, olhaT = null; // vídeo pela Cloudflare
  let espera = null, prazo = null, chavePublica = null;
  let iSala = 0, salaBoa = 0, chatPausado = false;
  let aoVivo = false, somLigado = false, micAberto = false, faixas = null;
  const R = { tocando: false, pos: 0, recebido: 0 };
  let meuNome = "";
  try { meuNome = localStorage.getItem(GUARDA_NOME) || ""; } catch (e) {}

  const chat = Chat($("mensagens"));
  carregaRadio().then((f) => { faixas = f; });

  // Áudio (rádio + voz) ------------------------------------------------------------------
  function desenhaSom() {
    som.textContent = somLigado ? "Áudio on" : micAberto ? "Áudio off · toque para ouvir" : "Áudio off";
    som.setAttribute("aria-pressed", somLigado ? "true" : "false");
    som.dataset.chama = !somLigado && micAberto ? "sim" : "nao";
  }

  function sincronizaRadio() {
    if (!faixas || !aoVivo || !somLigado || !R.tocando) { if (!radio.paused) radio.pause(); return; }
    const agora = () => localizaRadio(faixas, R.pos + (performance.now() - R.recebido));
    const { i, off } = agora();
    if (radio.dataset.i !== String(i)) {
      radio.dataset.i = String(i);
      radio.src = RADIO_BASE + faixas[i].arquivo;
      radio.addEventListener("loadedmetadata", () => {
        const a = agora();
        if (a.i === i) radio.currentTime = a.off;
        if (somLigado && R.tocando) radio.play().catch(() => {});
      }, { once: true });
      radio.load();
      return;
    }
    if (radio.readyState >= 1 && Math.abs(radio.currentTime - off) > 2) radio.currentTime = off;
    if (radio.paused) radio.play().catch(() => {});
  }
  setInterval(sincronizaRadio, 1000);
  radio.addEventListener("ended", sincronizaRadio);

  som.addEventListener("click", () => {
    somLigado = !somLigado;
    video.muted = !somLigado;
    if (somLigado) {
      const p = video.play(); if (p && p.catch) p.catch(() => {});
      // destrava o áudio no celular (precisa acontecer dentro do toque)
      if (faixas) {
        const { i } = localizaRadio(faixas, R.pos + (performance.now() - R.recebido));
        if (radio.dataset.i !== String(i)) { radio.dataset.i = String(i); radio.src = RADIO_BASE + faixas[i].arquivo; }
        radio.play().then(() => { if (!R.tocando) radio.pause(); sincronizaRadio(); }).catch(() => {});
      }
    } else radio.pause();
    desenhaSom();
  });

  // Chat ---------------------------------------------------------------------------------
  function desenhaNome() {
    inNome.hidden = !!meuNome;
    quem.hidden = !meuNome;
    if (meuNome) quem.querySelector("b").textContent = meuNome;
  }
  quem.querySelector("button").addEventListener("click", () => {
    meuNome = ""; try { localStorage.removeItem(GUARDA_NOME); } catch (e) {}
    desenhaNome(); inNome.focus();
  });
  envio.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!meuNome) {
      const n = limpaNome(inNome.value);
      if (!n) { inNome.value = ""; inNome.focus(); return; }
      if (nomeReservado(n)) { chat.aviso("Esse nome não pode ser usado. Escolha outro."); inNome.focus(); return; }
      meuNome = n; try { localStorage.setItem(GUARDA_NOME, n); } catch (e2) {}
      desenhaNome();
    }
    const texto = inTexto.value.replace(/\s+/g, " ").trim().slice(0, 280);
    if (!texto) { inTexto.focus(); return; }
    if (!conn || !verificado || !aoVivo || chatPausado) return;
    conn.send({ t: "msg", nome: meuNome, texto });
    inTexto.value = "";
  });
  desenhaNome();

  function pausaChat(sim) {
    chatPausado = !!sim;
    inTexto.disabled = chatPausado;
    envio.querySelector('button[type="submit"]').disabled = chatPausado;
    inTexto.placeholder = chatPausado ? "Chat pausado" : "Mensagem";
  }

  // Ao vivo / sem sinal ------------------------------------------------------------------
  function ficaAoVivo(sim) {
    aoVivo = sim;
    conteudo.dataset.aovivo = sim ? "sim" : "nao";
    painelChat.hidden = !sim;
    som.hidden = !sim;
    if (!sim) { chat.limpa(); micAberto = false; R.tocando = false; radio.pause(); pausaChat(false); }
    desenhaSom();
    sincronizaRadio();
  }

  const agenda = (ms) => { clearTimeout(espera); espera = setTimeout(tenta, ms); };

  const limpa = () => {
    clearTimeout(prazo);
    verificado = false;
    if (chamada) { const c = chamada; chamada = null; try { c.close(); } catch (e) {} }
    if (conn) { const c = conn; conn = null; try { c.close(); } catch (e) {} }
  };

  // Modo Cloudflare: a sala só leva o chat; se ela cair, o vídeo continua e a sala é procurada de novo
  const perdeSala = (ms) => {
    const tinha = verificado;
    limpa();
    if (!aoVivo) return;
    if (tinha) { iSala = salaBoa; return agenda(ms); }
    iSala = (iSala + 1) % CFG.salas.length;
    agenda(iSala === salaBoa ? Math.max(ms, 4000) : 300);
  };

  const semSinal = (ms = 4000) => {
    if (SFU) return perdeSala(ms);
    const estavaAoVivo = aoVivo;
    limpa();
    video.srcObject = null;
    ficaAoVivo(false);
    Palco.estado("offline", ...SEM_SINAL);
    if (estavaAoVivo) { iSala = salaBoa; return agenda(ms); }
    // Esta sala não tinha a transmissão: tenta a próxima; depois de todas, espera um pouco
    iSala = (iSala + 1) % CFG.salas.length;
    agenda(iSala === salaBoa ? Math.max(ms, 4000) : 300);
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

  const estadoRadio = (r) => {
    if (!r || typeof r !== "object") return;
    R.tocando = !!r.tocando;
    R.pos = Number(r.pos) || 0;
    R.recebido = performance.now();
    sincronizaRadio();
  };

  // Mensagens da transmissão (só depois de conferida a assinatura)
  async function recebe(c, m) {
    if (conn !== c || !m || typeof m !== "object") return;
    if (m.t === "assinatura" && typeof m.s === "string" && m.s.length < 200) {
      if (await confere(m.s)) { verificado = true; if (SFU) { salaBoa = iSala; clearTimeout(prazo); } c.send({ t: "pronto" }); }
      else semSinal(15000);
      return;
    }
    if (!verificado) return; // nada vale antes de a transmissão provar quem é
    if (m.t === "lotado" && SFU) {
      limpa();
      chat.aviso("Chat lotado — tentando entrar de novo em instantes.");
      agenda(30000);
      return;
    }
    if (m.t === "lotado") {
      limpa();
      Palco.estado("offline", "Transmissão lotada", "Tentando de novo em instantes.");
      agenda(15000);
      return;
    }
    switch (m.t) {
      case "fim": if (SFU) { perdeSala(5000); olhaJa(); } else semSinal(5000); break;
      case "estado":
        chat.limpa();
        if (Array.isArray(m.historico)) m.historico.slice(-60).forEach((x) => chat.adiciona(x));
        micAberto = !!m.mic;
        pausaChat(m.chatPausado);
        estadoRadio(m.radio);
        desenhaSom();
        break;
      case "chat": chat.adiciona(m.m); break;
      case "apagar": if (typeof m.id === "string") chat.apaga(m.id); break;
      case "radio": estadoRadio(m); break;
      case "mic": micAberto = !!m.aberto; desenhaSom(); break;
      case "chat-pausado": pausaChat(m.sim); chat.aviso(m.sim ? "O chat foi pausado." : "O chat voltou."); break;
      case "recusado":
        if (m.motivo === "nome") {
          meuNome = ""; try { localStorage.removeItem(GUARDA_NOME); } catch (e) {}
          desenhaNome();
          chat.aviso("Esse nome não pode ser usado. Escolha outro.");
        } else if (m.motivo === "rapido") chat.aviso("Calma: espere uns segundos para mandar de novo.");
        else if (m.motivo === "pausado") pausaChat(true);
        break;
    }
  }

  function tenta() {
    if (SFU && !aoVivo) return;
    if (!peer || peer.destroyed) return comeca();
    if (peer.disconnected) { peer.reconnect(); return agenda(4000); }
    limpa();
    const c = peer.connect(CFG.salas[iSala], { reliable: true, serialization: "json" });
    conn = c;
    prazo = setTimeout(() => { if (conn === c && !verificado) semSinal(); }, 12000);
    c.on("open", () => {
      nonce = B64.de(crypto.getRandomValues(new Uint8Array(24)));
      c.send({ t: "oi", n: nonce });
    });
    let fila = Promise.resolve();
    c.on("data", (m) => { fila = fila.then(() => recebe(c, m)).catch(() => {}); });
    c.on("close", () => { if (conn === c) semSinal(); });
    c.on("error", () => { if (conn === c) semSinal(); });
  }

  async function comeca() {
    if (peer) { try { peer.destroy(); } catch (e) {} }
    peer = null;
    let op = CFG.peer;
    if (SFU) {
      if (!aoVivo) return;
      // repasse (TURN) também para o chat: entra mesmo em rede fechada
      const ice = await Sfu.servidores();
      if (!aoVivo || peer) return;
      op = { ...CFG.peer, config: { ...CFG.peer.config, iceServers: [...CFG.peer.config.iceServers, ...ice] } };
    }
    peer = new Peer(op);
    peer.on("open", () => tenta());
    peer.on("call", (c) => {
      if (SFU) { try { c.close(); } catch (e) {} return; }
      if (!CFG.salas.includes(c.peer) || !verificado || !conn || conn.peer !== c.peer) { try { c.close(); } catch (e) {} return; }
      salaBoa = iSala;
      clearTimeout(prazo);
      if (chamada) { try { chamada.close(); } catch (e) {} }
      chamada = c;
      c.answer();
      vigia(c.peerConnection);
      c.on("stream", (s) => {
        if (chamada !== c) return;
        video.muted = !somLigado;
        video.srcObject = s;
        const toca = video.play();
        if (toca && toca.catch) toca.catch(() => { video.muted = true; somLigado = false; desenhaSom(); video.play().catch(() => {}); });
        Palco.estado("aovivo");
        ficaAoVivo(true);
      });
      c.on("close", () => { if (chamada === c) semSinal(); });
      c.on("error", () => { if (chamada === c) semSinal(); });
    });
    peer.on("error", (e) => {
      if (e.type === "peer-unavailable") semSinal(5000);
      else if (["network", "server-error", "socket-error", "socket-closed", "browser-incompatible"].includes(e.type)) {
        limpa();
        if (!SFU && !video.srcObject) { ficaAoVivo(false); Palco.estado("offline", ...SEM_SINAL); }
        clearTimeout(espera);
        espera = setTimeout(comeca, 8000);
      }
    });
    peer.on("disconnected", () => setTimeout(() => { if (peer && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 3000));
  }

  // Vídeo pela Cloudflare --------------------------------------------------------------------
  // estado.json diz se está ao vivo (e qual live); a cada live nova, entra de novo.
  let avisoFora = "";
  function mostraFora(titulo) { // só redesenha se mudou (o aviso é lido por leitores de tela)
    if (avisoFora === titulo[0]) return;
    avisoFora = titulo[0];
    Palco.estado("offline", ...titulo);
  }
  function saiSfu() { vez = null; if (sfu) { const s = sfu; sfu = null; s.fecha(); } geracao = null; }
  function foraDoAr(titulo = SEM_SINAL) {
    saiSfu();
    limpa(); clearTimeout(espera);
    if (peer) { try { peer.destroy(); } catch (e) {} peer = null; }
    video.srcObject = null;
    ficaAoVivo(false);
    mostraFora(titulo);
  }
  const olhaDepois = (ms) => { clearTimeout(olhaT); olhaT = setTimeout(olha, ms); };
  const olhaJa = () => olhaDepois(300);
  async function olha() {
    clearTimeout(olhaT);
    if (entrando) return olhaDepois(2000);
    const e = await Sfu.estado();
    if (e === null) return olhaDepois(8000); // sem rede: tenta de novo
    if (!e.aoVivo) {
      if (aoVivo || sfu) foraDoAr();
      else mostraFora(SEM_SINAL);
      return olhaDepois(5000);
    }
    if (!sfu || e.geracao !== geracao) await entra(e.geracao);
    olhaDepois(10000);
  }
  async function entra(g) {
    entrando = true;
    saiSfu();
    geracao = g;
    const esta = {}; // identifica esta entrada (o vídeo pode chegar antes de assiste() terminar)
    vez = esta;
    try {
      const s = await Sfu.assiste({
        palco: $("palco"),
        aoVideo(st) {
          if (vez !== esta) return;
          video.muted = !somLigado;
          video.srcObject = st;
          const toca = video.play();
          if (toca && toca.catch) toca.catch(() => { video.muted = true; somLigado = false; desenhaSom(); video.play().catch(() => {}); });
          Palco.estado("aovivo");
          avisoFora = "";
          const novo = !aoVivo;
          ficaAoVivo(true);
          if (novo || !peer) { iSala = salaBoa; comeca(); }
          else if (!conn) agenda(300);
        },
        aoCair() { if (vez === esta) { vez = null; sfu = null; geracao = null; olhaDepois(1500); } },
      });
      if (vez === esta) sfu = s; else s.fecha();
    } catch (err) {
      if (vez === esta) { vez = null; geracao = null; }
      if (err.status === 409) foraDoAr();
      else if (err.status === 429 && err.message === "lotado") { foraDoAr(["Transmissão lotada", "Tentando de novo em instantes."]); olhaDepois(30000); }
      else olhaDepois(err.status === 503 ? 3000 : 8000); // ainda começando, ou erro passageiro
    }
    entrando = false;
  }

  ficaAoVivo(false);
  Palco.estado("offline", "Conectando", "Procurando a transmissão.");
  if (!window.Peer || !window.crypto || !crypto.subtle || (SFU && !window.RTCPeerConnection)) Palco.estado("offline", ...SEM_SINAL);
  else if (SFU) olha();
  else comeca();

  // Ao voltar para a aba depois de muito tempo, confere se ainda está conectado
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (SFU) { olhaJa(); if (aoVivo && !verificado) agenda(300); }
    else if (!chamada) agenda(300);
  });
  addEventListener("pagehide", () => { limpa(); clearTimeout(espera); clearTimeout(olhaT); saiSfu(); if (peer) peer.destroy(); });
  addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    ficaAoVivo(false); Palco.estado("offline", ...SEM_SINAL);
    if (SFU) olha(); else comeca();
  });
}
