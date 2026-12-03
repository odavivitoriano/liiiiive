<?php
/**
 * tenda_____00 · publicação do site por HTTPS, feita pelo GitHub Actions (scripts/publicar.mjs).
 * Mesmo esquema do lira-site.
 *
 * Substitui o FTP, que na hospedagem atual não tem criptografia. Não há senha: cada pedido
 * traz um token OIDC que o próprio GitHub emite e assina para aquela execução do workflow.
 * Este arquivo confere a assinatura com as chaves públicas do GitHub e só aceita tokens do
 * repositório odavivitoriano/liiiiive, branch main, workflow deploy.yml.
 *
 * Pedidos (POST, JSON, cabeçalho "X-Tenda-Token: <token>"):
 *   {"acao":"comparar","manifesto":{"caminho":"sha256",...}}
 *       → {"ok":true,"faltam":[...],"sobram":[...]}
 *   {"acao":"enviar","sha256":"...","parte":0,"partes":3,"dados":"base64"}
 *       → guarda a parte em cache/recebendo/
 *   {"acao":"aplicar","manifesto":{...}}
 *       → monta e grava os arquivos que faltam (conferindo o sha256) e apaga os que sobram
 *
 * Só mexe dentro desta pasta, nunca em cache/ (a não ser para recriar a proteção dela).
 * Só apaga arquivos que foram publicados antes (por aqui ou pelo FTP); o que alguém colocar
 * na pasta à mão fica.
 */

require __DIR__ . '/_lib.php';

// Quem pode publicar --------------------------------------------------------------------
$OIDC_EMISSOR    = 'https://token.actions.githubusercontent.com';
$OIDC_JWKS       = 'https://token.actions.githubusercontent.com/.well-known/jwks';
$OIDC_PUBLICO    = 'https://pacificadores.org/tenda_____00';   // "audience" pedido pelo workflow
$REPO_ID         = '1480140406';                              // odavivitoriano/liiiiive
$REPO_DONO_ID    = '86158768';
$REPO_NOME       = 'odavivitoriano/liiiiive';
$WORKFLOW        = 'odavivitoriano/liiiiive/.github/workflows/deploy.yml@refs/heads/main';
$EVENTOS         = array('push', 'workflow_dispatch');

$PEDIDO_MAX      = 1536 * 1024;   // cada pedido leva no máximo uma parte de ~512 KB em base64
$PARTE_MAX       = 600 * 1024;
$ARQUIVO_MAX     = 30 * 1024 * 1024;   // MP3 da rádio: até ~30 MB (o envio é em até 64 partes de 512 KB)
$MANIFESTO_MAX   = 2000;
$EXTENSOES       = array('html', 'css', 'js', 'mjs', 'json', 'php', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico',
                         'woff', 'woff2', 'ttf', 'otf', 'txt', 'xml', 'webmanifest', 'pdf', 'map', 'mp3', 'mp4');

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function responde($codigo, $dados) {
    http_response_code($codigo);
    echo json_encode($dados, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function b64url($s) { return base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true); }

// Chave pública RSA (JWK n/e) → PEM, montando o DER à mão
function der_tam($n) {
    if ($n < 0x80) return chr($n);
    $b = ''; while ($n > 0) { $b = chr($n & 0xff) . $b; $n >>= 8; }
    return chr(0x80 | strlen($b)) . $b;
}
function der($tipo, $conteudo) { return chr($tipo) . der_tam(strlen($conteudo)) . $conteudo; }
function der_int($bytes) { if (ord($bytes[0]) > 0x7f) $bytes = "\x00" . $bytes; return der(0x02, $bytes); }
function jwk_pem($n, $e) {
    $rsa = der(0x30, der_int($n) . der_int($e));
    $alg = der(0x30, der(0x06, "\x2a\x86\x48\x86\xf7\x0d\x01\x01\x01") . "\x05\x00");
    $spki = der(0x30, $alg . der(0x03, "\x00" . $rsa));
    return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($spki), 64, "\n") . "-----END PUBLIC KEY-----\n";
}

// Chaves públicas do GitHub, guardadas por 1 hora (busca de novo se aparecer uma chave nova)
function jwks_json($CACHE, $OIDC_JWKS, $forcar) {
    $arq = $CACHE . '/oidc-jwks.json';
    if (!$forcar && is_file($arq) && time() - filemtime($arq) < 3600) return (string) @file_get_contents($arq);
    $tentativa = $CACHE . '/oidc-jwks.tentativa';
    if ($forcar && is_file($tentativa) && time() - filemtime($tentativa) < 60) return is_file($arq) ? (string) @file_get_contents($arq) : '';
    @touch($tentativa);
    $tmp = $arq . '.' . getmypid() . '.tmp';
    if (baixa_para($OIDC_JWKS, $tmp, 15, 256 * 1024, '/^token\.actions\.githubusercontent\.com$/') === 200) {
        $j = json_decode((string) @file_get_contents($tmp), true);
        if (is_array($j) && isset($j['keys'])) @rename($tmp, $arq);
    }
    @unlink($tmp);
    return is_file($arq) ? (string) @file_get_contents($arq) : '';
}

function confere_token($token) {
    global $CACHE, $OIDC_EMISSOR, $OIDC_JWKS, $OIDC_PUBLICO, $REPO_ID, $REPO_DONO_ID, $REPO_NOME, $WORKFLOW, $EVENTOS;
    $partes = explode('.', $token);
    if (count($partes) !== 3) return 'token mal formado';
    $cab = json_decode((string) b64url($partes[0]), true);
    $dados = json_decode((string) b64url($partes[1]), true);
    $assinatura = b64url($partes[2]);
    if (!is_array($cab) || !is_array($dados) || $assinatura === false) return 'token mal formado';
    if (!isset($cab['alg']) || $cab['alg'] !== 'RS256' || empty($cab['kid']) || !is_string($cab['kid'])) return 'algoritmo não aceito';

    $chave = null;
    foreach (array(false, true) as $forcar) {
        $jwks = json_decode(jwks_json($CACHE, $OIDC_JWKS, $forcar), true);
        foreach ((isset($jwks['keys']) && is_array($jwks['keys'])) ? $jwks['keys'] : array() as $k) {
            if (is_array($k) && isset($k['kid'], $k['kty'], $k['n'], $k['e']) && $k['kid'] === $cab['kid'] && $k['kty'] === 'RSA') { $chave = $k; break 2; }
        }
    }
    if (!$chave) return 'chave desconhecida';
    $n = b64url($chave['n']); $e = b64url($chave['e']);
    if ($n === false || $e === false || strlen($n) < 256) return 'chave inválida';
    if (openssl_verify($partes[0] . '.' . $partes[1], $assinatura, jwk_pem($n, $e), OPENSSL_ALGO_SHA256) !== 1) return 'assinatura inválida';

    $agora = time();
    $exige = array(
        'iss' => $OIDC_EMISSOR, 'aud' => $OIDC_PUBLICO,
        'repository' => $REPO_NOME, 'repository_id' => $REPO_ID, 'repository_owner_id' => $REPO_DONO_ID,
        'ref' => 'refs/heads/main', 'workflow_ref' => null,
    );
    foreach ($exige as $campo => $valor) {
        if (!isset($dados[$campo])) return 'falta ' . $campo;
        if ($valor !== null && (string) $dados[$campo] !== $valor) return $campo . ' não autorizado';
    }
    if (strpos((string) $dados['workflow_ref'], $WORKFLOW) !== 0) return 'workflow não autorizado';
    if (!isset($dados['event_name']) || !in_array($dados['event_name'], $EVENTOS, true)) return 'evento não autorizado';
    if (!isset($dados['exp'], $dados['iat']) || $dados['exp'] < $agora - 30 || $dados['iat'] > $agora + 120 || $dados['exp'] - $dados['iat'] > 3600) return 'token vencido';
    return '';
}

// Caminho relativo seguro dentro desta pasta (nunca cache/, nunca "..")
function caminho_ok($c) {
    global $EXTENSOES;
    if (!is_string($c) || strlen($c) > 200 || !preg_match('#^(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+$#', $c)) return false;
    foreach (explode('/', $c) as $seg) if ($seg === '.' || $seg === '..' || $seg === '') return false;
    if (strpos($c, 'cache/') === 0 || $c === 'cache') return false;
    $nome = basename($c);
    if ($nome === '.htaccess') return true;
    if ($nome[0] === '.') return false;
    $ext = strtolower(pathinfo($nome, PATHINFO_EXTENSION));
    return in_array($ext, $EXTENSOES, true);
}

// Arquivos que já foram publicados (por aqui ou pelo FTP): só esses podem ser apagados
function publicados_antes($raiz, $cache) {
    $nomes = array('.ftp-deploy-sync-state.json' => true);
    $m = json_decode((string) @file_get_contents($cache . '/manifesto-publicado.json'), true);
    if (is_array($m)) foreach ($m as $c => $h) $nomes[$c] = true;
    $ftp = json_decode((string) @file_get_contents($raiz . '/.ftp-deploy-sync-state.json'), true);
    if (is_array($ftp) && isset($ftp['data']) && is_array($ftp['data'])) {
        foreach ($ftp['data'] as $d) if (is_array($d) && isset($d['type'], $d['name']) && $d['type'] === 'file' && is_string($d['name'])) $nomes[strpos($d['name'], './') === 0 ? substr($d['name'], 2) : $d['name']] = true;
    }
    return $nomes;
}
function sobram($raiz, $cache, $manifesto) {
    $antes = publicados_antes($raiz, $cache);
    $lista = array();
    foreach (arquivos_no_servidor($raiz) as $rel => $abs) if (!isset($manifesto[$rel]) && isset($antes[$rel])) $lista[$rel] = $abs;
    return $lista;
}

// Todos os arquivos desta pasta (fora cache/)
function arquivos_no_servidor($raiz) {
    $lista = array();
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($raiz, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
        if (!$f->isFile()) continue;
        $rel = str_replace('\\', '/', substr($f->getPathname(), strlen($raiz) + 1));
        if ($rel === 'cache' || strpos($rel, 'cache/') === 0) continue;
        $lista[$rel] = $f->getPathname();
    }
    return $lista;
}

function manifesto_valido($m) {
    global $MANIFESTO_MAX;
    if (!is_array($m) || !$m || count($m) > $MANIFESTO_MAX) return false;
    foreach ($m as $c => $h) if (!caminho_ok($c) || !is_string($h) || !preg_match('/^[0-9a-f]{64}$/', $h)) return false;
    return isset($m['index.html'], $m['publicar.php'], $m['.htaccess']); // nunca publica um site sem o essencial
}

// Pedido ---------------------------------------------------------------------------------
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { header('Allow: POST'); responde(405, array('ok' => false, 'erro' => 'use POST')); }
$tamanho = isset($_SERVER['CONTENT_LENGTH']) ? (int) $_SERVER['CONTENT_LENGTH'] : 0;
if ($tamanho <= 0 || $tamanho > $PEDIDO_MAX) responde(413, array('ok' => false, 'erro' => 'tamanho do pedido'));

// Cabeçalho próprio (o "Authorization" costuma ser descartado no caminho até o PHP)
$token = isset($_SERVER['HTTP_X_TENDA_TOKEN']) ? trim((string) $_SERVER['HTTP_X_TENDA_TOKEN']) : '';
if (!preg_match('/^([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/', $token, $m) || strlen($token) > 8192) responde(401, array('ok' => false, 'erro' => 'sem token'));
if (!is_dir($CACHE)) @mkdir($CACHE, 0755, true);
$motivo = confere_token($m[1]);
if ($motivo !== '') { error_log('tenda_____00 publicar: recusado: ' . $motivo); responde(403, array('ok' => false, 'erro' => 'não autorizado')); }

$pedido = json_decode((string) file_get_contents('php://input', false, null, 0, $PEDIDO_MAX), true);
if (!is_array($pedido) || !isset($pedido['acao'])) responde(400, array('ok' => false, 'erro' => 'pedido inválido'));

$RAIZ = __DIR__;
$RECEBENDO = $CACHE . '/recebendo';
if (!is_dir($RECEBENDO)) @mkdir($RECEBENDO, 0755, true);
// A proteção de cache/ é recriada sempre (ela nunca vem pelo manifesto)
if (!is_file($CACHE . '/.htaccess')) {
    @file_put_contents($CACHE . '/.htaccess', "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Deny from all\n</IfModule>\n");
}

switch ($pedido['acao']) {
case 'comparar':
    $m = isset($pedido['manifesto']) ? $pedido['manifesto'] : null;
    if (!manifesto_valido($m)) responde(400, array('ok' => false, 'erro' => 'manifesto inválido'));
    $faltam = array();
    foreach ($m as $c => $h) {
        $f = $RAIZ . '/' . $c;
        if (!is_file($f) || hash_file('sha256', $f) !== $h) $faltam[] = $c;
    }
    $sobram = array_keys(sobram($RAIZ, $CACHE, $m));
    responde(200, array('ok' => true, 'faltam' => $faltam, 'sobram' => $sobram));

case 'enviar':
    $h = isset($pedido['sha256']) ? $pedido['sha256'] : '';
    $parte = isset($pedido['parte']) ? $pedido['parte'] : -1;
    $partes = isset($pedido['partes']) ? $pedido['partes'] : 0;
    if (!is_string($h) || !preg_match('/^[0-9a-f]{64}$/', $h) || !is_int($parte) || !is_int($partes)
        || $partes < 1 || $partes > 64 || $parte < 0 || $parte >= $partes || !isset($pedido['dados']) || !is_string($pedido['dados'])) {
        responde(400, array('ok' => false, 'erro' => 'parte inválida'));
    }
    $bytes = base64_decode($pedido['dados'], true);
    if ($bytes === false || strlen($bytes) > $PARTE_MAX) responde(400, array('ok' => false, 'erro' => 'dados inválidos'));
    $destino = $RECEBENDO . '/' . $h . '.' . $partes . '.' . $parte;
    if (@file_put_contents($destino . '.tmp', $bytes) === false || !@rename($destino . '.tmp', $destino)) responde(500, array('ok' => false, 'erro' => 'não foi possível guardar'));
    responde(200, array('ok' => true));

case 'aplicar':
    $m = isset($pedido['manifesto']) ? $pedido['manifesto'] : null;
    if (!manifesto_valido($m)) responde(400, array('ok' => false, 'erro' => 'manifesto inválido'));
    $gravados = array(); $erros = array();
    // 1) monta e confere cada arquivo que mudou, antes de trocar qualquer coisa
    $prontos = array();
    foreach ($m as $c => $h) {
        $f = $RAIZ . '/' . $c;
        if (is_file($f) && hash_file('sha256', $f) === $h) continue;
        $pedacos = glob($RECEBENDO . '/' . $h . '.*.*');
        $partes = 0;
        foreach ((array) $pedacos as $p) if (preg_match('/\.(\d+)\.(\d+)$/', $p, $mm)) $partes = max($partes, (int) $mm[1]);
        if ($partes < 1) { $erros[] = $c . ': não recebido'; continue; }
        $tmp = $RECEBENDO . '/' . $h . '.montado';
        $saida = @fopen($tmp, 'wb'); $total = 0;
        for ($i = 0; $i < $partes && $saida; $i++) {
            $p = $RECEBENDO . '/' . $h . '.' . $partes . '.' . $i;
            if (!is_file($p)) { fclose($saida); $saida = null; break; }
            $total += fwrite($saida, (string) file_get_contents($p));
            if ($total > $ARQUIVO_MAX) { fclose($saida); $saida = null; break; }
        }
        if (!$saida) { @unlink($tmp); $erros[] = $c . ': partes incompletas'; continue; }
        fclose($saida);
        if (hash_file('sha256', $tmp) !== $h) { @unlink($tmp); $erros[] = $c . ': conteúdo não confere'; continue; }
        $prontos[$c] = $tmp;
    }
    if ($erros) responde(409, array('ok' => false, 'erro' => 'arquivos incompletos', 'detalhes' => $erros));
    // 2) troca os arquivos (cada um de uma vez, por rename)
    foreach ($prontos as $c => $tmp) {
        $f = $RAIZ . '/' . $c;
        $dir = dirname($f);
        if (!is_dir($dir)) @mkdir($dir, 0755, true);
        $novo = $f . '.novo-' . getmypid();
        if (@copy($tmp, $novo)) @chmod($novo, 0644);
        if (is_file($novo) && @rename($novo, $f)) $gravados[] = $c;
        else { @unlink($novo); $erros[] = $c . ': não gravado'; }
        @unlink($tmp);
    }
    // 3) apaga o que não faz mais parte do site (e pastas que ficaram vazias)
    $apagados = array();
    if (!$erros) {
        foreach (sobram($RAIZ, $CACHE, $m) as $rel => $abs) {
            if (@unlink($abs)) $apagados[] = $rel;
            $d = dirname($abs);
            while ($d !== $RAIZ && strpos($d, $RAIZ . '/') === 0 && @rmdir($d)) $d = dirname($d);
        }
    }
    if (!$erros) @file_put_contents($CACHE . '/manifesto-publicado.json', json_encode($m, JSON_UNESCAPED_SLASHES));
    // 4) limpa as partes recebidas
    foreach ((array) glob($RECEBENDO . '/*') as $p) @unlink($p);
    @file_put_contents($CACHE . '/publicacao.log', gmdate('c') . ' gravados=' . count($gravados) . ' apagados=' . count($apagados) . ' erros=' . count($erros) . "\n", FILE_APPEND);
    responde($erros ? 500 : 200, array('ok' => !$erros, 'gravados' => $gravados, 'apagados' => $apagados, 'erros' => $erros));

default:
    responde(400, array('ok' => false, 'erro' => 'ação desconhecida'));
}
