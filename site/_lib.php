<?php
/**
 * tenda_____00 · funções usadas pelo publicar.php (pasta cache/ e download seguro por HTTPS).
 * Adaptado do lira-site.
 */
if (basename($_SERVER['SCRIPT_FILENAME']) === '_lib.php') { http_response_code(404); exit; }

// Erros do PHP nunca aparecem para quem visita (não mostram caminhos do servidor)
@ini_set('display_errors', '0');
@ini_set('log_errors', '1');
header_remove('X-Powered-By');
header('X-Content-Type-Options: nosniff'); // os outros cabeçalhos de segurança vêm do .htaccess

$CACHE = __DIR__ . '/cache';

function sai($codigo, $texto) {
    http_response_code($codigo);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    echo $texto;
    exit;
}

/**
 * Baixa $url (só HTTPS, só dos endereços permitidos em $hosts) para o arquivo $destino,
 * parando se passar de $maxBytes. Devolve o código HTTP (0 se falhou).
 */
function baixa_para($url, $destino, $tempo, $maxBytes, $hosts = '/^token\.actions\.githubusercontent\.com$/') {
    $host = parse_url($url, PHP_URL_HOST);
    if (parse_url($url, PHP_URL_SCHEME) !== 'https' || !preg_match($hosts, (string) $host)) return 0;
    $f = @fopen($destino, 'wb');
    if (!$f) return 0;
    $codigo = 0;
    if (function_exists('curl_init')) {
        $c = curl_init($url);
        $opcoes = array(
            CURLOPT_FILE => $f,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 5,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => $tempo,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_USERAGENT => 'tenda_____00/1.0 (+https://pacificadores.org/tenda_____00/)',
            CURLOPT_NOPROGRESS => false,
            CURLOPT_PROGRESSFUNCTION => function ($r, $total, $recebido) use ($maxBytes) {
                return ($total > $maxBytes || $recebido > $maxBytes) ? 1 : 0; // != 0 interrompe
            },
        );
        if (defined('CURLOPT_PROTOCOLS')) {
            $opcoes[CURLOPT_PROTOCOLS] = CURLPROTO_HTTPS;
            $opcoes[CURLOPT_REDIR_PROTOCOLS] = CURLPROTO_HTTPS;
        }
        curl_setopt_array($c, $opcoes);
        $ok = curl_exec($c);
        $codigo = $ok === false ? 0 : (int) curl_getinfo($c, CURLINFO_HTTP_CODE);
        curl_close($c);
    } else {
        $ctx = stream_context_create(array(
            'http' => array('timeout' => $tempo, 'follow_location' => 1, 'max_redirects' => 5, 'ignore_errors' => true,
                            'user_agent' => 'tenda_____00/1.0'),
            'ssl' => array('verify_peer' => true, 'verify_peer_name' => true),
        ));
        $in = @fopen($url, 'rb', false, $ctx);
        if ($in) {
            $copiados = stream_copy_to_stream($in, $f, $maxBytes + 1);
            $meta = stream_get_meta_data($in);
            fclose($in);
            foreach ((array) (isset($meta['wrapper_data']) ? $meta['wrapper_data'] : array()) as $h) {
                if (preg_match('#^HTTP/\S+\s+(\d{3})#', $h, $m)) $codigo = (int) $m[1];
            }
            if ($copiados === false || $copiados > $maxBytes) $codigo = 0;
        }
    }
    fclose($f);
    if ($codigo !== 200 || @filesize($destino) > $maxBytes) { @unlink($destino); return $codigo === 200 ? 0 : $codigo; }
    return $codigo;
}
