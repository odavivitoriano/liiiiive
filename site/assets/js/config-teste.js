/* tenda_____00 · configuração das páginas de TESTE (/teste e o endereço secreto do controle com -teste).
 * Igual à oficial, mas o vídeo vai pela Cloudflare (sfu: true) e as salas do chat têm outro nome,
 * para o teste nunca se misturar com a live oficial.
 *
 * sfu           true = o vídeo sai uma vez para a Cloudflare, que repassa para todos (sfu.php)
 * pagina        endereço que o botão "Copiar link" copia
 * camadas       teto de cada qualidade, em bits por segundo: a = 1080p, b = 720p, c = 360p
 * maxEspectadores  aqui é o limite do chat (o vídeo não sai mais do computador para cada um)
 */
window.TENDA = {
  sfu: true,
  pagina: "teste",
  salas: [
    "tenda00-pacificadores-d7cf24c451ba-teste",
    "tenda00-pacificadores-d7cf24c451ba-teste-b",
    "tenda00-pacificadores-d7cf24c451ba-teste-c",
  ],
  chavePublica: {
    kty: "EC",
    crv: "P-256",
    x: "UQ7eYTDt7Dsey91cBFsGeec2CIf4DGQ34BM_7LqLvLI",
    y: "FBVG26JOvNCeCq35iuyGUKXIR8wx2HupGL2NR2qktr4",
  },
  maxEspectadores: 60,
  camadas: { a: 2500000, b: 1200000, c: 400000 },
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
