<?php
// tenda_____00 · página de controle, só no endereço secreto.
// O endereço não está no repositório: aqui fica só o resumo (SHA-256) dele, que não dá para desfazer.
// Qualquer outro endereço recebe 404, igual a uma página que não existe.
ini_set('display_errors', '0');
header_remove('X-Powered-By');

const RESUMO = 'a83e7a695c4d35af0eb09f02fe465c24d6792f1ba6c9334eb194176b5387c888';

$p = isset($_GET['p']) && is_string($_GET['p']) ? $_GET['p'] : '';
$teste = isset($_GET['t']) && $_GET['t'] === '-teste'; // <endereço>-teste: controle das páginas de teste (Cloudflare)
$metodo = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : '';
$certo = ($metodo === 'GET' || $metodo === 'HEAD')
    && preg_match('/^[a-z0-9]{28}$/', $p) === 1
    && hash_equals(RESUMO, hash('sha256', 'tenda_____00|controle|' . $p));

header('Cache-Control: no-store');
if (!$certo) {
    http_response_code(404);
    header('Content-Type: text/html; charset=utf-8');
    echo "<!DOCTYPE html><title>404 Not Found</title><h1>Not Found</h1>";
    exit;
}
header('Content-Type: text/html; charset=utf-8');
readfile(__DIR__ . ($teste ? '/_painel-teste.html' : '/_painel.html'));
