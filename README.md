# liiiiive

Transmissão ao vivo da **tenda_____00**, direto da câmera do celular, sem áudio e em preto e branco.

| Página | Para quem |
|---|---|
| <https://pacificadores.org/tenda_____00/> | quem assiste (título, vídeo, data e hora de Brasília, link do Instagram; durante a live, botão de áudio e chat) |
| `https://pacificadores.org/tenda_____00/<endereço secreto>#chave=…` | só quem transmite. O endereço e a chave **não ficam no repositório** (o repositório é público) |

## Como transmitir

1. No celular ou no Mac, abra o **link de controle completo** (com `#chave=` no final). Depois da primeira vez, o aparelho guarda a chave e basta abrir o endereço secreto, sem a parte `#chave=…`.
2. Permita a câmera. Ela abre em **prévia** (selo "Prévia · só você vê"): o público ainda não vê nada.
3. Escolha a câmera na lista. No Mac, o iPhone aparece pela **Câmera de Continuidade** (iPhone perto do Mac, mesma conta Apple, Wi-Fi e Bluetooth ligados); se ele não aparecer na hora, a lista se atualiza sozinha quando ele conectar. A última câmera escolhida fica guardada.
4. Toque em **Iniciar transmissão**. O selo vira "Ao vivo". Dá para trocar de câmera pela lista sem derrubar quem está assistindo.
   - **Rádio:** começa sozinha quando a live começa (de onde parou da última vez). **Pausar rádio** / **Continuar rádio** valem para todo mundo ao mesmo tempo.
   - **Microfone:** a live começa sem áudio. **Abrir microfone** manda a sua voz; **Fechar microfone** desliga o microfone de verdade. Com o microfone aberto, o selo mostra "Ao vivo · microfone aberto". Para acompanhar a página com som em outro aparelho por perto, use fone (senão dá microfonia).
   - **Chat:** aparece ao lado do vídeo. O que você escreve sai como **tenda_____00**, destacado. Em cada mensagem há **apagar** e **silenciar** (quem é silenciado continua vendo as próprias mensagens, mas ninguém mais vê).
5. Mantenha a página aberta e a tela ligada (a página pede para a tela não apagar). Se a câmera cair (o iPhone desconectou, o celular bloqueou a tela), a página tenta reabrir a mesma câmera; durante a live ela nunca troca sozinha para outra.
6. Para parar: **Encerrar** e tocar de novo para confirmar. Quem estiver assistindo vê "sem transmissão" (e volta sozinho quando a transmissão recomeçar); o chat é apagado, a rádio e o microfone param, e a câmera continua em prévia para você.

## Como funciona

```
celular (controle) ──vídeo direto (WebRTC)──▶ cada pessoa que assiste
        │                                          │
        └──── servidor de sinalização (PeerJS) ────┘   só para se encontrarem
```

- O vídeo sai **do próprio celular para cada espectador**. Não passa por servidor nosso, mas cada pessoa usa um pouco do envio (upload) do celular: com ~1,2 Mbps por pessoa, um 4G/Wi-Fi bom aguenta umas 10 a 20 pessoas. O teto está em `site/assets/js/config.js` (`maxEspectadores`, `bitrate`); quem chega com a sala cheia vê "lotado" e tenta de novo sozinho.
- Os dois aparelhos se encontram pelo servidor público e gratuito do PeerJS (`0.peerjs.com`). Algumas redes (sobretudo 4G de algumas operadoras) não deixam a conexão direta passar; se alguém ficar preso em "conectando", a saída é acrescentar um servidor TURN em `config.js`.
- **Só a transmissão oficial aparece.** A página de quem assiste só aceita vídeo de quem provar que tem a chave do link de controle (assinatura ECDSA conferida no navegador). Mesmo que alguém achasse a página de controle, sem a chave não consegue transmitir para o público.
- **Preto e branco:** filtro aplicado no vídeo das duas páginas.
- **Áudio:** a câmera é aberta sem microfone. A transmissão leva uma faixa de áudio em silêncio; abrir o microfone só troca o silêncio pela voz, sem derrubar ninguém. Do lado de quem assiste, o navegador só toca som depois de um toque, por isso o botão **Áudio off/on** (ele liga rádio e voz juntas; se o microfone abrir com o áudio desligado, o botão pisca avisando).
- **Rádio:** os MP3 ficam no próprio site. O controle conta a posição da rádio e manda para todos; cada pessoa toca o MP3 no mesmo ponto, então todo mundo ouve a mesma música ao mesmo tempo. Só toca durante a live.
- **Chat:** as mensagens vão de quem assiste para o aparelho que transmite e de lá para os outros (pela mesma conexão do vídeo). Nada fica guardado em servidor; ao encerrar, tudo some. Limites: nome até 24 caracteres, mensagem até 280, no máximo uma mensagem a cada 1,5 s (e 3 a cada 8 s) por pessoa. Nomes com "tenda" são reservados para a transmissão. **Pausar chat** trava o envio para todo mundo.
- **Data e hora:** do relógio de quem assiste, convertida para o horário de Brasília (`DD/MM/AAAA HH:MM:SS GMT-3`).

## Teste: vídeo pela Cloudflare (para 20 a 60 pessoas)

Páginas de teste, iguais às oficiais: <https://pacificadores.org/tenda_____00/teste> (público) e o endereço secreto do controle com `-teste` no final (controle; usa a chave já guardada no aparelho). Elas usam `config-teste.js` (`sfu: true`) e salas de chat próprias, então nunca se misturam com a live oficial.

```
computador (controle) ──1 envio: 1080p + 720p + 360p──▶ Cloudflare Realtime ──▶ cada pessoa
        └──── chat, rádio e microfone pela sala (PeerJS + repasse TURN) ────▶ cada pessoa
```

- O computador manda o vídeo **uma vez só** (~4 Mbps de envio), em três qualidades ao mesmo tempo; a Cloudflare repassa para todo mundo. Cada pessoa recebe a melhor que faz diferença na tela dela (celular: 720p), desce sozinha se a internet não aguentar (perda > 4% ou menos de 12 quadros/s) e tenta subir depois; com a aba escondida, 360p.
- `site/sfu.php` fala com a Cloudflare. As chaves ficam nos Secrets do GitHub (`CF_APP_ID`, `CF_APP_SECRET`, `CF_TURN_ID`, `CF_TURN_TOKEN`); a cada publicação o `scripts/chaves.mjs` grava `_cf.php` no servidor (não abre pelo navegador, nunca entra no repositório e nunca vai pelo FTP).
- Só o controle com a chave consegue iniciar, manter e encerrar (pedido assinado, que vale uma vez só e por 5 minutos). O controle avisa a cada 20 s que continua no ar; sem aviso por 90 s, a live é dada como encerrada. Se a página do controle fechar de repente, um "encerrar" já assinado sai junto.
- Quem assiste ganha um bilhete por sessão; limites por endereço e no máximo 300 entradas por live (teto de custo). `estado.json` (escrito pelo `sfu.php`) diz se está ao vivo.
- Cota gratuita da Cloudflare: 1.000 GB por mês. Em 1080p cada pessoa gasta ~1,1 GB por hora (720p: ~0,5 GB): 30 pessoas por 1 hora ≈ 35 GB.
- Para virar a página oficial: colocar `sfu: true` e `camadas` no `config.js` (e subir `maxEspectadores`, que passa a ser só o limite do chat).

## Pastas

| Caminho | O que é |
|---|---|
| `site/index.html` | página de quem assiste |
| `site/_painel.html`, `site/painel.php` | página de controle; o `painel.php` só a entrega no endereço secreto (guarda apenas o resumo SHA-256 dele) e responde 404 para qualquer outro |
| `site/assets/js/config.js` | sala, chave pública, limite de espectadores, qualidade e servidores |
| `site/assets/js/assistir.js` · `controle.js` · `comum.js` | lógica das páginas |
| `site/assets/js/peerjs.min.js` | PeerJS 1.5.5 (licença MIT, incluída) |
| `site/assets/fonts/` | Geist Mono (licença OFL, incluída) |
| `scripts/auditoria.sh`, `.github/workflows/auditoria.yml` | auditoria de segurança do site no ar (só leitura) |
| `site/assets/radio/` | MP3 da rádio (ver *Rádio* abaixo); `lista.json` é montado no GitHub |
| `scripts/radio.mjs` | monta `lista.json` (ordem, título e duração dos MP3) antes de publicar |
| `site/.htaccess` | HTTPS, rota do endereço secreto, cabeçalhos de segurança (só a página de controle pode pedir a câmera) |
| `site/publicar.php`, `site/_lib.php`, `scripts/publicar.mjs` | publicação por HTTPS, igual ao lira-site |
| `site/teste.html`, `site/_painel-teste.html`, `site/assets/js/config-teste.js` | páginas de teste com o vídeo pela Cloudflare |
| `site/sfu.php`, `site/assets/js/sfu.js`, `scripts/chaves.mjs` | ponte com a Cloudflare Realtime e chaves vindas dos Secrets |
| `.github/workflows/deploy.yml` | envio automático para a Locaweb a cada alteração em `site/` |

## Publicação na Locaweb

Mesmo esquema do `lira-site`: cada envio para a branch `main` publica a pasta `site/` em `pacificadores.org/tenda_____00/` **por HTTPS, sem senha** (o `publicar.php` confere o token que o GitHub emite e só aceita este repositório, branch `main`, workflow `deploy.yml`).

**Primeiro envio (uma vez só):** a pasta no servidor ainda está vazia, então o primeiro envio tem de ser por FTP, para o `publicar.php` chegar lá.

1. GitHub → este repositório → **Settings → Secrets and variables → Actions → Secrets**: criar `FTP_SERVER`, `FTP_USERNAME` e `FTP_PASSWORD` com os mesmos valores do lira-site.
2. Se no lira-site existe a variável `FTP_DIR` (aba *Variables*), criar aqui `FTP_DIR` = `/tenda_____00/` (quando o usuário FTP já entra dentro de `public_html`). Sem ela, o padrão é `/public_html/tenda_____00/`.
3. **Actions → Publicar na Locaweb → Run workflow.**
4. Conferir que <https://pacificadores.org/tenda_____00/> abriu. A partir do próximo envio a publicação já sai por HTTPS; aí é só **apagar os Secrets `FTP_*`** deste repositório.

## Rádio: colocar ou trocar as músicas

1. No GitHub, abra a pasta `site/assets/radio/` → **Add file → Upload files** e solte os MP3 (royalty free ou da banda).
2. Nomes só com letras sem acento, números, `-` e `_`, sem espaços, numerados na ordem: `01-abertura.mp3`, `02-...`. Até 30 MB cada.
3. Confirme (**Commit changes**). O GitHub monta a lista e publica sozinho; a rádio aparece no controle na próxima live.
4. O título no controle vem da etiqueta do MP3; sem etiqueta, do nome do arquivo. Para tirar uma faixa, apague o arquivo da pasta.

## Segurança

Auditoria feita em 02/12/2026. Para repetir os testes no site no ar (só leitura): **Actions → Auditoria de segurança → Run workflow** (`scripts/auditoria.sh`).

**Servidor (Locaweb)**
- Só HTTPS (TLS 1.2 e 1.3); HTTP redireciona. Arquivos que começam com `.` ou `_`, a pasta `cache/` e as pastas sem `index.html` não abrem (403), e não há listagem de pastas.
- Cabeçalhos em tudo: política de conteúdo (só arquivos do próprio site + o servidor de sinalização), Trusted Types (bloqueia injeção de HTML por script), `nosniff`, HSTS, `Cross-Origin-Opener-Policy` e `Cross-Origin-Resource-Policy`.
- A página de controle só abre no endereço secreto (28 letras e números sorteados; `/controle` não existe mais) e não pode ser aberta dentro de outra página (nem do próprio pacificadores.org), fica fora dos buscadores e é a única que pode pedir câmera e microfone.
- `publicar.php` só aceita o GitHub Actions deste repositório (token OIDC assinado pelo GitHub, branch `main`, `deploy.yml`) e não mostra erros do PHP.

**Publicação (GitHub)**
- O trabalho que publica não instala nenhum pacote de fora: só roda `scripts/radio.mjs` e `scripts/publicar.mjs`, que não têm dependências. Ações de terceiros fixadas pelo commit.
- Quem pode enviar para este repositório pode publicar no site: manter a verificação em duas etapas ligada na conta do GitHub e não adicionar colaboradores sem necessidade.
- Depois que o HTTPS funcionou, apagar os Secrets `FTP_*` deste repositório e trocar a senha do FTP na Locaweb (o FTP da hospedagem não tem criptografia).

**Transmissão**
- Só a transmissão oficial aparece: quem assiste confere uma assinatura feita com a chave do link de controle (ECDSA P-256, com um número sorteado a cada conexão; não dá para reaproveitar).
- A chave fica no aparelho como chave do navegador **não extraível** (IndexedDB): nenhum script consegue ler o texto dela, nem outras páginas do pacificadores.org. O link com a chave some da barra de endereço assim que a página abre. **Esquecer a chave neste aparelho** apaga.
- Três salas: se alguém ocupar o nome da sala, o controle confere (sem a chave, é intruso) e passa para a próxima; o público acha sozinho. Uma segunda página de controle com a chave não abre live paralela.
- O aparelho que transmite aceita no máximo `maxEspectadores + 5` conexões ao mesmo tempo, derruba quem não termina de entrar em 20 s e quem manda pacotes demais.

**Chat**
- Mensagens sempre exibidas como texto (nunca como HTML). Nomes só com letras latinas, números, espaço e `. _ - '` (nada de letras de outros alfabetos ou símbolos que imitem o oficial); nomes com "tenda" são reservados; só o controle marca mensagem oficial (●).
- Limite de envio por pessoa, **apagar**, **silenciar** e **pausar chat** no controle. Nada fica guardado; ao encerrar, tudo some.

**O que não dá para fechar só com código (riscos conhecidos)**
- **Endereço IP:** como o vídeo vai direto do aparelho para cada pessoa, os dois lados ficam sabendo o IP público um do outro (dá para ter uma ideia da cidade/operadora). Para esconder, é preciso um servidor TURN só de repasse (pago ou com cota gratuita) e ligar `iceTransportPolicy: "relay"`.
- **Mesmo endereço que o WordPress:** o pacificadores.org principal é WordPress. Uma falha num plugin de lá rodaria no mesmo "endereço" destas páginas; a chave não pode ser copiada, mas poderia ser usada enquanto essa página estivesse aberta no mesmo navegador. O isolamento completo seria publicar em um subdomínio próprio (ex.: `tenda.pacificadores.org`). Até lá: abra o controle num navegador em que você não fica logado no painel do WordPress.
- **Servidor de sinalização público (PeerJS):** só apresenta os aparelhos (o vídeo e o chat não passam por ele), mas é um serviço de terceiros: se cair, ninguém novo consegue entrar.

## Trocar o link de controle

Última troca: 03/12/2026. Se o link de controle vazar:

1. Sorteie um endereço novo (28 caracteres de `a-z` e `0-9`) e coloque em `RESUMO`, no `painel.php`, o SHA-256 de `tenda_____00|controle|<endereço>`. O endereço em si não entra no repositório.
2. Gere um novo par de chaves ECDSA P-256 e coloque a parte pública (`x`, `y`) em `chavePublica` no `config.js` e no `config-teste.js`, e em `CHAVE_X`/`CHAVE_Y` no `sfu.php` (e suba o `?v=` do `config.js` no `index.html`, `teste.html`, `_painel.html` e `_painel-teste.html`, para ninguém ficar com a chave velha em cache).
3. Monte o link novo: `https://pacificadores.org/tenda_____00/<endereço>#chave=<d>`. O link antigo deixa de valer assim que o site for publicado de novo. Nos celulares que já tinham a chave antiga guardada, basta abrir o link novo uma vez.
