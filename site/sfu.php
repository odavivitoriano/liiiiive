<?php
/**
 * tenda_____00 · ponte com a Cloudflare Realtime (vídeo pelo SFU + repasse TURN).
 *
 * O controle manda o vídeo UMA vez para a Cloudflare, que distribui para quem assiste.
 * Esta ponte guarda as chaves (App Secret e token do TURN ficam em _cf.php, gerado no GitHub a
 * partir dos Secrets; nunca no repositório) e decide quem pode fazer o quê:
 *
 *   POST ?acao=publicar   controle (assinado)  oferta SDP → publica vídeo e áudio na Cloudflare
 *   POST ?acao=vivo       controle (assinado)  "ainda ao vivo" a cada 20 s (sem isso, a live cai em 60 s)
 *   POST ?acao=encerrar   controle (assinado)  encerra a live
 *   POST ?acao=assistir   público              cria a sessão de quem assiste → oferta SDP da Cloudflare
 *   POST ?acao=responder  público (bilhete)    resposta SDP do navegador
 *   POST ?acao=camada     público (bilhete)    troca a qualidade: a = 1080p, b = 720p, c = 360p
 *   POST ?acao=turn       todos                credenciais temporárias do repasse (TURN)
 *
 * "Assinado" = assinatura ECDSA P-256 feita com a chave do link de controle (a mesma que o público
 * confere). Cada assinatura vale uma vez (horário sempre crescente) e por no máximo 5 minutos.
 * O estado público fica em estado.json (arquivo estático, barato de consultar).
 */
require __DIR__ . '/_lib.php';

// Metade pública da chave da transmissão (a mesma de assets/js/config.js)
const CHAVE_X = 'UQ7eYTDt7Dsey91cBFsGeec2CIf4DGQ34BM_7LqLvLI';
const CHAVE_Y = 'FBVG26JOvNCeCq35iuyGUKXIR8wx2HupGL2NR2qktr4';
const CF_BASE = 'https://rtc.live.cloudflare.com/v1';
const VALIDADE_VIVO = 90;          // s sem "vivo" até a live ser dada como encerrada
const MAX_ASSISTIR_POR_LIVE = 300; // sessões de público por live (teto de custo)
// Por endereço (IP), [quantas, em quantos segundos]. Folgado: no 4G muita gente divide o mesmo IP.
const LIMITES = array(
    'assistir' => array(30, 300),
    'camada'   => array(60, 300),
    'responder'=> array(60, 300),
    'turn'     => array(60, 600),
);

function responde($codigo, $dados) {
    http_response_code($codigo);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($dados, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}
function b64url_dec($s) { return base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true); }
function b64url_enc($b) { return rtrim(strtr(base64_encode($b), '+/', '-_'), '='); }

// ---- Configuração (chaves) --------------------------------------------------------------------
$CF = @include __DIR__ . '/_cf.php';
if (!is_array($CF) || empty($CF['app']) || empty($CF['secret'])) responde(503, array('erro' => 'sem-configuracao'));
$ORIGENS = isset($CF['origens']) && is_array($CF['origens']) ? $CF['origens'] : array('https://pacificadores.org');
$BASE = isset($CF['base']) ? $CF['base'] : CF_BASE; // 'base' só existe nos testes locais

// ---- Pedido ----------------------------------------------------------------------------------
$acao = isset($_GET['acao']) ? (string) $_GET['acao'] : '';
if (!in_array($acao, array('publicar', 'vivo', 'encerrar', 'assistir', 'responder', 'camada', 'turn'), true)) responde(404, array('erro' => 'acao'));
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { header('Allow: POST'); responde(405, array('erro' => 'metodo')); }
$origem = isset($_SERVER['HTTP_ORIGIN']) ? $_SERVER['HTTP_ORIGIN'] : '';
if ($origem !== '' && !in_array($origem, $ORIGENS, true)) responde(403, array('erro' => 'origem'));
$tam = isset($_SERVER['CONTENT_LENGTH']) ? (int) $_SERVER['CONTENT_LENGTH'] : 0;
if ($tam > 65536) responde(413, array('erro' => 'grande'));
$bruto = file_get_contents('php://input', false, null, 0, 65537);
if ($bruto === false || strlen($bruto) > 65536) responde(413, array('erro' => 'grande'));
$corpo = $bruto === '' ? array() : json_decode($bruto, true);
if (!is_array($corpo)) responde(400, array('erro' => 'json'));

// ---- Estado (um arquivo na pasta cache/, sempre com trava) ------------------------------------
function com_estado($f) {
    global $CACHE;
    if (!is_dir($CACHE)) @mkdir($CACHE, 0750, true);
    $h = @fopen($CACHE . '/sfu-estado.json', 'c+');
    if (!$h) responde(500, array('erro' => 'estado'));
    flock($h, LOCK_EX);
    $txt = stream_get_contents($h);
    $e = $txt ? json_decode($txt, true) : null;
    if (!is_array($e)) $e = array('sessao' => null, 'geracao' => null, 'ate' => 0, 'ultimoTs' => 0, 'assistencias' => 0, 'ips' => array());
    $r = $f($e);
    ftruncate($h, 0); rewind($h);
    fwrite($h, json_encode($e, JSON_UNESCAPED_SLASHES));
    fflush($h); flock($h, LOCK_UN); fclose($h);
    return $r;
}
function no_ar($e) { return !empty($e['sessao']) && $e['ate'] > time(); }
function estado_publico($e) {
    $p = array('aoVivo' => no_ar($e), 'geracao' => no_ar($e) ? $e['geracao'] : null, 'ate' => no_ar($e) ? $e['ate'] : 0);
    $tmp = __DIR__ . '/.estado.tmp';
    if (@file_put_contents($tmp, json_encode($p)) !== false) @rename($tmp, __DIR__ . '/estado.json');
}

// Endereço de quem pediu (atrás do nginx da hospedagem, o IP verdadeiro vem no X-Real-IP), guardado só como resumo
function ip_resumo() {
    $ip = isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '';
    $privado = !filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE);
    if ($privado) {
        $r = isset($_SERVER['HTTP_X_REAL_IP']) ? trim($_SERVER['HTTP_X_REAL_IP']) : '';
        if (!filter_var($r, FILTER_VALIDATE_IP) && isset($_SERVER['HTTP_X_FORWARDED_FOR'])) {
            $r = trim(explode(',', $_SERVER['HTTP_X_FORWARDED_FOR'])[0]);
        }
        if (filter_var($r, FILTER_VALIDATE_IP)) $ip = $r;
    }
    global $CF;
    return substr(hash_hmac('sha256', $ip, 'ip|' . $CF['secret']), 0, 16);
}
function limita(&$e, $acao) {
    $lim = LIMITES;
    if (!array_key_exists($acao, $lim)) return true;
    list($max, $janela) = $lim[$acao];
    $agora = time();
    $k = $acao . ':' . ip_resumo();
    $lista = isset($e['ips'][$k]) ? array_values(array_filter($e['ips'][$k], function ($t) use ($agora, $janela) { return $t > $agora - $janela; })) : array();
    if (count($lista) >= $max) { $e['ips'][$k] = $lista; return false; }
    $lista[] = $agora;
    $e['ips'][$k] = $lista;
    // limpeza: tira endereços sem uso há mais de 1 hora
    foreach ($e['ips'] as $c => $v) if (!$v || max($v) < $agora - 3600) unset($e['ips'][$c]);
    return true;
}

// ---- Assinatura do controle (ECDSA P-256, formato do navegador: r||s) --------------------------
function pem_publica() {
    $pt = "\x04" . b64url_dec(CHAVE_X) . b64url_dec(CHAVE_Y);
    $der = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $pt;
    return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n";
}
function der_int_ec($b) {
    $b = ltrim($b, "\x00");
    if ($b === '' || ord($b[0]) > 0x7f) $b = "\x00" . $b;
    return "\x02" . chr(strlen($b)) . $b;
}
function confere_assinatura($texto, $assinatura) {
    $raw = b64url_dec((string) $assinatura);
    if ($raw === false || strlen($raw) !== 64) return false;
    $seq = der_int_ec(substr($raw, 0, 32)) . der_int_ec(substr($raw, 32));
    $der = "\x30" . chr(strlen($seq)) . $seq;
    return openssl_verify($texto, $der, pem_publica(), OPENSSL_ALGO_SHA256) === 1;
}
// Devolve os dados do pedido assinado (ou recusa). O horário tem de ser recente e maior que o último.
function dados_assinados($acao, $corpo) {
    $d = isset($corpo['dados']) ? $corpo['dados'] : null;
    $ts = isset($corpo['ts']) ? $corpo['ts'] : null;
    $s = isset($corpo['assinatura']) ? $corpo['assinatura'] : null;
    if (!is_string($d) || !is_int($ts) || !is_string($s) || strlen($d) > 60000) responde(400, array('erro' => 'assinatura'));
    if (abs($ts - (int) round(microtime(true) * 1000)) > 300000) responde(401, array('erro' => 'horario'));
    if (!confere_assinatura('tenda_____00|sfu|' . $acao . '|' . $ts . '|' . hash('sha256', $d), $s)) responde(401, array('erro' => 'assinatura'));
    $ok = com_estado(function (&$e) use ($ts) { if ($ts <= $e['ultimoTs']) return false; $e['ultimoTs'] = $ts; return true; });
    if (!$ok) responde(401, array('erro' => 'repetido'));
    $dados = json_decode($d, true);
    if (!is_array($dados)) responde(400, array('erro' => 'json'));
    return $dados;
}

// Bilhete de quem assiste: prova que a sessão foi criada por esta ponte, nesta live
function bilhete($sessao, $geracao) {
    global $CF;
    return b64url_enc(substr(hash_hmac('sha256', $sessao . '|' . $geracao, 'bilhete|' . $CF['secret'], true), 0, 24));
}

// ---- Chamada à Cloudflare -----------------------------------------------------------------------
function cf($metodo, $caminho, $dados = null, $token = null, $url = null, $tolerante = false) {
    global $CF, $BASE;
    $url = $url ? $url : $BASE . '/apps/' . rawurlencode($CF['app']) . $caminho;
    $c = curl_init($url);
    $cab = array('Authorization: Bearer ' . ($token ? $token : $CF['secret']), 'Content-Type: application/json');
    $op = array(
        CURLOPT_CUSTOMREQUEST => $metodo, CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $cab,
        CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_TIMEOUT => 20, CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_USERAGENT => 'tenda_____00/1.0',
    );
    if ($dados !== null) $op[CURLOPT_POSTFIELDS] = json_encode($dados, JSON_UNESCAPED_SLASHES);
    elseif ($metodo === 'POST') $op[CURLOPT_POSTFIELDS] = '';
    curl_setopt_array($c, $op);
    $txt = curl_exec($c);
    $cod = $txt === false ? 0 : (int) curl_getinfo($c, CURLINFO_HTTP_CODE);
    curl_close($c);
    $j = $txt ? json_decode($txt, true) : null;
    if ($cod < 200 || $cod >= 300 || !is_array($j) || !empty($j['errorCode'])) {
        $erro = is_array($j) && !empty($j['errorCode']) ? $j['errorCode'] : ('http-' . $cod);
        error_log('tenda_____00 sfu: ' . $metodo . ' ' . preg_replace('/[a-f0-9]{32,}/i', '…', $caminho) . ' → ' . $erro);
        if ($tolerante) return null;
        responde(502, array('erro' => 'cloudflare', 'detalhe' => substr(preg_replace('/[^A-Za-z0-9_ .:-]/', '', (string) $erro), 0, 80)));
    }
    return $j;
}
// Primeiro erro por faixa, no formato "faixa:código:descrição" (sem nada que não seja texto simples)
function erro_nas_faixas($j) {
    if (!empty($j['tracks'])) foreach ($j['tracks'] as $t) if (!empty($t['errorCode'])) {
        $txt = (isset($t['trackName']) ? $t['trackName'] : '?') . ':' . $t['errorCode'] . ':' . (isset($t['errorDescription']) ? $t['errorDescription'] : '');
        error_log('tenda_____00 sfu: faixa → ' . $txt);
        return substr(preg_replace('/[^A-Za-z0-9_ .:-]/', '', (string) $txt), 0, 160);
    }
    return null;
}
function sdp_ok($s) { return is_string($s) && strlen($s) < 60000 && strncmp($s, 'v=0', 3) === 0; }
function mid_ok($m) { return is_string($m) && preg_match('/^[A-Za-z0-9_-]{1,16}$/', $m); }
function sessao_ok($s) { return is_string($s) && preg_match('/^[A-Za-z0-9_-]{8,128}$/', $s); }

// =================================================================================================
switch ($acao) {

case 'publicar': {
    $d = dados_assinados($acao, $corpo);
    if (!sdp_ok(isset($d['sdp']) ? $d['sdp'] : null) || !isset($d['mids']['video'], $d['mids']['audio'])
        || !mid_ok($d['mids']['video']) || !mid_ok($d['mids']['audio'])) responde(400, array('erro' => 'dados'));
    $s = cf('POST', '/sessions/new');
    if (!isset($s['sessionId']) || !sessao_ok($s['sessionId'])) responde(502, array('erro' => 'cloudflare', 'detalhe' => 'sessao'));
    $sessao = $s['sessionId'];
    $t = cf('POST', '/sessions/' . rawurlencode($sessao) . '/tracks/new', array(
        'sessionDescription' => array('type' => 'offer', 'sdp' => $d['sdp']),
        'tracks' => array(
            array('location' => 'local', 'mid' => $d['mids']['video'], 'trackName' => 'video'),
            array('location' => 'local', 'mid' => $d['mids']['audio'], 'trackName' => 'audio'),
        ),
    ));
    if ($erro = erro_nas_faixas($t)) responde(502, array('erro' => 'cloudflare', 'detalhe' => $erro));
    if (empty($t['sessionDescription']['sdp'])) responde(502, array('erro' => 'cloudflare', 'detalhe' => 'sem-resposta'));
    $geracao = bin2hex(random_bytes(8));
    com_estado(function (&$e) use ($sessao, $geracao) {
        $e['sessao'] = $sessao; $e['geracao'] = $geracao; $e['desde'] = time(); $e['ate'] = time() + VALIDADE_VIVO; $e['assistencias'] = 0;
        estado_publico($e);
    });
    responde(200, array('sessionDescription' => $t['sessionDescription'], 'geracao' => $geracao));
}

case 'vivo': {
    $d = dados_assinados($acao, $corpo);
    $r = com_estado(function (&$e) use ($d) {
        $minha = isset($d['geracao']) && $d['geracao'] === $e['geracao'];
        if (no_ar($e) && !$minha) return 'outra'; // outra página de controle começou depois: ela fica
        if (!no_ar($e) || !$minha) return 'fora';
        $e['ate'] = time() + VALIDADE_VIVO;
        estado_publico($e);
        return 'ok';
    });
    if ($r === 'outra') responde(409, array('erro' => 'outra-live'));
    if ($r !== 'ok') responde(409, array('erro' => 'fora-do-ar'));
    responde(200, array('ok' => true));
}

case 'encerrar': {
    $d = dados_assinados($acao, $corpo);
    $sessao = com_estado(function (&$e) use ($d) {
        if (!isset($d['geracao']) || $d['geracao'] !== $e['geracao']) return null;
        $s = $e['sessao'];
        $e['sessao'] = null; $e['geracao'] = null; $e['ate'] = 0;
        estado_publico($e);
        return $s;
    });
    if ($sessao && isset($d['mids']['video'], $d['mids']['audio']) && mid_ok($d['mids']['video']) && mid_ok($d['mids']['audio'])) {
        // fecha as faixas na Cloudflare (quem assiste para de receber na hora)
        cf('PUT', '/sessions/' . rawurlencode($sessao) . '/tracks/close', array(
            'tracks' => array(array('mid' => $d['mids']['video']), array('mid' => $d['mids']['audio'])), 'force' => true), null, null, true);
    }
    responde(200, array('ok' => true));
}

case 'assistir': {
    $qualidade = isset($corpo['qualidade']) && in_array($corpo['qualidade'], array('a', 'b', 'c'), true) ? $corpo['qualidade'] : 'a';
    $r = com_estado(function (&$e) {
        if (!limita($e, 'assistir')) return 'limite';
        if (!no_ar($e)) return 'fora';
        if ($e['assistencias'] >= MAX_ASSISTIR_POR_LIVE) return 'lotado';
        $e['assistencias']++;
        return array($e['sessao'], $e['geracao']);
    });
    if ($r === 'limite') responde(429, array('erro' => 'limite'));
    if ($r === 'fora') responde(409, array('erro' => 'fora-do-ar'));
    if ($r === 'lotado') responde(429, array('erro' => 'lotado'));
    list($pub, $geracao) = $r;
    $s = cf('POST', '/sessions/new');
    if (!isset($s['sessionId']) || !sessao_ok($s['sessionId'])) responde(502, array('erro' => 'cloudflare', 'detalhe' => 'sessao'));
    $sessao = $s['sessionId'];
    $simulcast = array('preferredRid' => $qualidade, 'priorityOrdering' => 'asciibetical', 'ridNotAvailable' => 'asciibetical');
    $t = cf('POST', '/sessions/' . rawurlencode($sessao) . '/tracks/new', array('tracks' => array(
        array('location' => 'remote', 'sessionId' => $pub, 'trackName' => 'video', 'kind' => 'video', 'simulcast' => $simulcast),
        array('location' => 'remote', 'sessionId' => $pub, 'trackName' => 'audio', 'kind' => 'audio'),
    )));
    if ($erro = erro_nas_faixas($t)) responde(503, array('erro' => 'ainda-nao', 'detalhe' => $erro));
    if (empty($t['sessionDescription']['sdp'])) responde(502, array('erro' => 'cloudflare', 'detalhe' => 'sem-oferta'));
    $mids = array();
    foreach ($t['tracks'] as $f) if (isset($f['trackName'], $f['mid'])) $mids[$f['trackName']] = $f['mid'];
    responde(200, array(
        'sessionId' => $sessao, 'bilhete' => bilhete($sessao, $geracao), 'geracao' => $geracao,
        'sessionDescription' => $t['sessionDescription'], 'mids' => $mids,
    ));
}

case 'responder':
case 'camada': {
    $sessao = isset($corpo['sessionId']) ? $corpo['sessionId'] : null;
    $b = isset($corpo['bilhete']) ? (string) $corpo['bilhete'] : '';
    if (!sessao_ok($sessao)) responde(400, array('erro' => 'dados'));
    $r = com_estado(function (&$e) use ($acao) {
        if (!limita($e, $acao)) return 'limite';
        if (!no_ar($e)) return 'fora';
        return array($e['sessao'], $e['geracao']);
    });
    if ($r === 'limite') responde(429, array('erro' => 'limite'));
    if ($r === 'fora') responde(409, array('erro' => 'fora-do-ar'));
    list($pub, $geracao) = $r;
    if (!hash_equals(bilhete($sessao, $geracao), $b)) responde(403, array('erro' => 'bilhete'));
    if ($acao === 'responder') {
        if (!sdp_ok(isset($corpo['sdp']) ? $corpo['sdp'] : null)) responde(400, array('erro' => 'dados'));
        cf('PUT', '/sessions/' . rawurlencode($sessao) . '/renegotiate', array('sessionDescription' => array('type' => 'answer', 'sdp' => $corpo['sdp'])));
        responde(200, array('ok' => true));
    }
    $mid = isset($corpo['mid']) ? $corpo['mid'] : null;
    $rid = isset($corpo['rid']) ? $corpo['rid'] : null;
    if (!mid_ok($mid) || !in_array($rid, array('a', 'b', 'c'), true)) responde(400, array('erro' => 'dados'));
    $t = cf('PUT', '/sessions/' . rawurlencode($sessao) . '/tracks/update', array('tracks' => array(array(
        'location' => 'remote', 'sessionId' => $pub, 'trackName' => 'video', 'mid' => $mid,
        'simulcast' => array('preferredRid' => $rid, 'priorityOrdering' => 'asciibetical', 'ridNotAvailable' => 'asciibetical'),
    ))));
    if ($erro = erro_nas_faixas($t)) responde(502, array('erro' => 'cloudflare', 'detalhe' => $erro));
    $resp = array('ok' => true);
    if (!empty($t['requiresImmediateRenegotiation']) && !empty($t['sessionDescription'])) $resp['sessionDescription'] = $t['sessionDescription'];
    responde(200, $resp);
}

case 'turn': {
    if (empty($CF['turn_id']) || empty($CF['turn_token'])) responde(200, array('iceServers' => array()));
    $ok = com_estado(function (&$e) { return limita($e, 'turn'); });
    if (!$ok) responde(429, array('erro' => 'limite'));
    $base = isset($CF['base_turn']) ? $CF['base_turn'] : CF_BASE;
    $j = cf('POST', '', array('ttl' => 14400), $CF['turn_token'], $base . '/turn/keys/' . rawurlencode($CF['turn_id']) . '/credentials/generate-ice-servers');
    $lista = isset($j['iceServers']) ? $j['iceServers'] : array();
    if (isset($lista['urls'])) $lista = array($lista); // a Cloudflare pode devolver um objeto só
    $limpa = array();
    foreach ($lista as $s) {
        if (!is_array($s) || empty($s['urls'])) continue;
        $urls = array_values(array_filter((array) $s['urls'], function ($u) {
            return is_string($u) && preg_match('/^(stun|turn|turns):[A-Za-z0-9.-]+(:\d+)?(\?transport=(udp|tcp))?$/', $u) && !preg_match('/:53(\?|$)/', $u);
        }));
        if (!$urls) continue;
        $item = array('urls' => $urls);
        if (isset($s['username'], $s['credential'])) { $item['username'] = (string) $s['username']; $item['credential'] = (string) $s['credential']; }
        $limpa[] = $item;
    }
    responde(200, array('iceServers' => $limpa));
}
}
