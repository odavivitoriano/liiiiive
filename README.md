# liiiiive

Transmissão ao vivo da **tenda_____00**, direto da câmera do celular, sem áudio e em preto e branco.

| Página | Para quem |
|---|---|
| <https://pacificadores.org/tenda_____00/> | quem assiste (título, vídeo, data e hora de Brasília, link do Instagram) |
| `https://pacificadores.org/tenda_____00/controle#chave=…` | só quem transmite. O link completo, com a chave, **não fica no repositório** |

## Como transmitir

1. No celular ou no Mac, abra o **link de controle completo** (com `#chave=` no final). Depois da primeira vez, o aparelho guarda a chave e basta abrir `pacificadores.org/tenda_____00/controle`.
2. Permita a câmera. Ela abre em **prévia** (selo "Prévia · só você vê"): o público ainda não vê nada.
3. Escolha a câmera na lista. No Mac, o iPhone aparece pela **Câmera de Continuidade** (iPhone perto do Mac, mesma conta Apple, Wi-Fi e Bluetooth ligados); se ele não aparecer na hora, a lista se atualiza sozinha quando ele conectar. A última câmera escolhida fica guardada.
4. Toque em **Iniciar transmissão**. O selo vira "Ao vivo". Dá para trocar de câmera pela lista sem derrubar quem está assistindo.
5. Mantenha a página aberta e a tela ligada (a página pede para a tela não apagar). Se a câmera cair (o iPhone desconectou, o celular bloqueou a tela), a página tenta reabrir a mesma câmera; durante a live ela nunca troca sozinha para outra.
6. Para parar: **Encerrar** e tocar de novo para confirmar. Quem estiver assistindo vê "sem transmissão" (e volta sozinho quando a transmissão recomeçar); a câmera continua em prévia para você.

## Como funciona

```
celular (controle) ──vídeo direto (WebRTC)──▶ cada pessoa que assiste
        │                                          │
        └──── servidor de sinalização (PeerJS) ────┘   só para se encontrarem
```

- O vídeo sai **do próprio celular para cada espectador**. Não passa por servidor nosso, mas cada pessoa usa um pouco do envio (upload) do celular: com ~1,2 Mbps por pessoa, um 4G/Wi-Fi bom aguenta umas 10 a 20 pessoas. O teto está em `site/assets/js/config.js` (`maxEspectadores`, `bitrate`); quem chega com a sala cheia vê "lotado" e tenta de novo sozinho.
- Os dois aparelhos se encontram pelo servidor público e gratuito do PeerJS (`0.peerjs.com`). Algumas redes (sobretudo 4G de algumas operadoras) não deixam a conexão direta passar; se alguém ficar preso em "conectando", a saída é acrescentar um servidor TURN em `config.js`.
- **Só a transmissão oficial aparece.** A página de quem assiste só aceita vídeo de quem provar que tem a chave do link de controle (assinatura ECDSA conferida no navegador). Se alguém abrir `/controle` sem a chave, não consegue transmitir para o público.
- **Preto e branco:** filtro aplicado no vídeo das duas páginas.
- **Sem áudio:** a câmera é aberta sem microfone; nenhum som sai do celular.
- **Data e hora:** do relógio de quem assiste, convertida para o horário de Brasília (`DD/MM/AAAA HH:MM:SS GMT-3`).

## Pastas

| Caminho | O que é |
|---|---|
| `site/index.html` | página de quem assiste |
| `site/controle.html` | página de controle (aberta em `/controle`) |
| `site/assets/js/config.js` | sala, chave pública, limite de espectadores, qualidade e servidores |
| `site/assets/js/assistir.js` · `controle.js` · `comum.js` | lógica das páginas |
| `site/assets/js/peerjs.min.js` | PeerJS 1.5.5 (licença MIT, incluída) |
| `site/assets/fonts/` | Geist Mono (licença OFL, incluída) |
| `site/.htaccess` | HTTPS, rota `/controle`, cabeçalhos de segurança (só a página de controle pode pedir a câmera) |
| `site/publicar.php`, `site/_lib.php`, `scripts/publicar.mjs` | publicação por HTTPS, igual ao lira-site |
| `.github/workflows/deploy.yml` | envio automático para a Locaweb a cada alteração em `site/` |

## Publicação na Locaweb

Mesmo esquema do `lira-site`: cada envio para a branch `main` publica a pasta `site/` em `pacificadores.org/tenda_____00/` **por HTTPS, sem senha** (o `publicar.php` confere o token que o GitHub emite e só aceita este repositório, branch `main`, workflow `deploy.yml`).

**Primeiro envio (uma vez só):** a pasta no servidor ainda está vazia, então o primeiro envio tem de ser por FTP, para o `publicar.php` chegar lá.

1. GitHub → este repositório → **Settings → Secrets and variables → Actions → Secrets**: criar `FTP_SERVER`, `FTP_USERNAME` e `FTP_PASSWORD` com os mesmos valores do lira-site.
2. Se no lira-site existe a variável `FTP_DIR` (aba *Variables*), criar aqui `FTP_DIR` = `/tenda_____00/` (quando o usuário FTP já entra dentro de `public_html`). Sem ela, o padrão é `/public_html/tenda_____00/`.
3. **Actions → Publicar na Locaweb → Run workflow.**
4. Conferir que <https://pacificadores.org/tenda_____00/> abriu. A partir do próximo envio a publicação já sai por HTTPS; aí é só **apagar os Secrets `FTP_*`** deste repositório.

## Trocar a chave de controle

Se o link de controle vazar: gere um novo par de chaves ECDSA P-256, coloque a parte pública (`x`, `y`) em `chavePublica` no `config.js` e monte o novo link com a parte privada: `…/tenda_____00/controle#chave=<d>`. O link antigo deixa de valer assim que o site for publicado de novo. Nos celulares que já tinham a chave antiga guardada, basta abrir o link novo uma vez.
