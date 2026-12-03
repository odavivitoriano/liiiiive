#!/usr/bin/env bash
# tenda_____00 · auditoria do site no ar (só leitura: nada é alterado). Uso: bash scripts/auditoria.sh
B="https://pacificadores.org/tenda_____00"
st() { printf '%-62s ' "$1"; curl -s -o /dev/null -m 30 -w '%{http_code} | %{content_type} | %{size_download} B | redir=%{redirect_url}\n' "${@:2}" "$1"; }
h()  { echo "== $1"; curl -s -D - -o /dev/null -m 30 "${@:2}" "$1" | grep -viE '^(date|set-cookie|expires|last-modified|etag|content-length|accept-ranges|vary|connection|keep-alive):'; }
lista() { printf '%-62s ' "$1"; curl -s -m 30 "$1" | grep -qiE '<title>Index of|Index of /' && echo "LISTAGEM ABERTA" || echo "sem listagem"; }

echo "######## Cabeçalhos"
h "$B/"
h "$B/painel.php"
h "$B/assets/js/config.js?v=4"
h "$B/assets/fonts/geist-mono-latin-400-normal.woff2"
h "$B/naoexiste.html"
echo "######## HTTP -> HTTPS e rotas"
st "http://pacificadores.org/tenda_____00/"
st "http://pacificadores.org/tenda_____00/controle"   # esperado: 301 para HTTPS e depois 404
st "$B"
st "$B/controle"        # esperado 404 (endereço antigo)
st "$B/controle.html"   # esperado 404
st "$B/_painel.html"    # esperado 403
st "$B/aaaaaaaaaaaaaaaaaaaaaaaaaaaa"   # esperado 404 (formato certo, endereço errado)
echo "######## Arquivos e pastas que não deveriam abrir"
for p in _lib.php .htaccess .ftp-deploy-sync-state.json cache/ cache/.htaccess cache/manifesto-publicado.json cache/publicacao.log cache/oidc-jwks.json cache/recebendo/ README.md .git/config .env scripts/publicar.mjs index.html~ assets/ assets/js/ assets/css/ assets/fonts/ assets/radio/ assets/radio/lista.json; do st "$B/$p"; done
echo "######## Listagem de pastas"
for p in "" assets/ assets/js/ assets/fonts/ assets/radio/ cache/; do lista "$B/$p"; done
echo "######## publicar.php (só o GitHub pode publicar: esperado 405, 401, 403, 413)"
st "$B/publicar.php"
st "$B/publicar.php" -X POST -H "Content-Type: application/json" -d '{"acao":"comparar"}'
st "$B/publicar.php" -X POST -H "X-Tenda-Token: eyJhbGciOiJSUzI1NiIsImtpZCI6IngifQ.eyJyZXBvc2l0b3J5IjoieCJ9.eA" -d '{"acao":"comparar"}'
st "$B/publicar.php" -X POST -H "X-Tenda-Token: a.b.c" -H "Content-Length: 99999999" -d 'x'
echo "-- corpo de uma recusa (não pode mostrar caminho do servidor nem versão do PHP):"
curl -s -m 30 -X POST "$B/publicar.php" -H "X-Tenda-Token: a.b.c" -d '{"acao":["x"]}' | head -c 300; echo
curl -s -m 30 "$B/_lib.php" | head -c 200; echo
echo "######## Ponte com a Cloudflare (sfu.php): esperado 405, 403, 400, 404 e _cf.php fechado"
st "$B/sfu.php?acao=turn"
st "$B/sfu.php?acao=turn" -X POST -H "Origin: https://exemplo.com" -d '{}'
st "$B/sfu.php?acao=publicar" -X POST -H "Content-Type: application/json" -d '{}'
st "$B/sfu.php?acao=xyz" -X POST -d '{}'
st "$B/_cf.php"
st "$B/.estado.tmp"
h "$B/estado.json"
h "$B/teste"
st "$B/teste-controle"   # esperado 404 (o controle de teste também fica no endereço secreto)
echo "######## Métodos"
st "$B/" -X TRACE
st "$B/" -X OPTIONS
st "$B/index.html" -X PUT -d x
st "$B/index.html" -X DELETE
echo "######## Servidor de sinalização (PeerJS)"
st "https://0.peerjs.com/peerjs/id"
echo "######## Mesmo endereço (origem) que outras páginas do pacificadores.org"
curl -s -m 30 -D - -o /tmp/raiz.html "https://pacificadores.org/" | grep -iE '^(server|x-powered-by|content-security-policy|link):' | cut -c1-160
grep -oiE '<meta name="generator"[^>]*>|wp-content|wp-json' /tmp/raiz.html | sort | uniq -c | head
echo "######## TLS do pacificadores.org"
for v in tls1 tls1_1 tls1_2 tls1_3; do printf '%-8s ' $v; echo | timeout 10 openssl s_client -connect pacificadores.org:443 -servername pacificadores.org -$v -cipher 'DEFAULT:@SECLEVEL=0' 2>/dev/null | grep -E '^ *Protocol *:|Cipher is' | tr '\n' ' '; echo; done
echo | timeout 10 openssl s_client -connect pacificadores.org:443 -servername pacificadores.org 2>/dev/null | openssl x509 -noout -subject -issuer -enddate
