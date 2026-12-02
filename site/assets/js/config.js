/* tenda_____00 · configuração da transmissão (vale para as duas páginas).
 *
 * salas         nomes fixos que o controle usa no servidor de sinalização do PeerJS; quem
 *               assiste procura nessa ordem. São três para que ninguém consiga travar a live
 *               ocupando um nome: o controle passa para o próximo e o público acha sozinho.
 * chavePublica  metade pública da chave da transmissão. Quem assiste só aceita vídeo de quem
 *               provar que tem a metade privada (que fica só no link de controle, nunca aqui).
 * maxEspectadores  o vídeo sai do próprio celular para cada pessoa; acima disso a página
 *               de quem chega mostra "lotado" e tenta de novo sozinha.
 * bitrate       teto por espectador, em bits por segundo (1 200 000 = 1,2 Mbps).
 */
window.TENDA = {
  salas: [
    "tenda00-pacificadores-d7cf24c451ba",
    "tenda00-pacificadores-d7cf24c451ba-b",
    "tenda00-pacificadores-d7cf24c451ba-c",
  ],
  chavePublica: {
    kty: "EC",
    crv: "P-256",
    x: "buQn9AlLjcLC2vh41xWkJgsXKdJYlY3enX_9hayWrDc",
    y: "goCHDAA-1FazFFqyrIQ_TMH7fNn1FJh3rooKxbBp_HA",
  },
  maxEspectadores: 20,
  bitrate: 1200000,
  peer: {
    host: "0.peerjs.com",
    port: 443,
    secure: true,
    path: "/",
    debug: 0,
    config: {
      iceServers: [
        { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
        { urls: "stun:stun.cloudflare.com:3478" },
      ],
    },
  },
};
