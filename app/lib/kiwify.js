// Kiwify: assinatura dos webhooks (HMAC-SHA1 do corpo bruto com o token do webhook).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from './config.js';

// Tokens dos webhooks da Kiwify, separados por vírgula (variável KIWIFY_WEBHOOK_TOKENS na Vercel).
export const tokensKiwify = () => env('KIWIFY_WEBHOOK_TOKENS').split(',').map((t) => t.trim()).filter(Boolean);

// Lê o corpo bruto da requisição quando ele ainda não foi consumido pela Vercel.
export async function lerCorpoBruto(req, ms = 3000) {
  if (Buffer.isBuffer(req?.rawBody)) return req.rawBody;
  if (typeof req?.rawBody === 'string') return Buffer.from(req.rawBody, 'utf8');
  if (!req || typeof req.on !== 'function' || !req.readable || req.readableEnded) return null;
  return new Promise((resolve) => {
    const partes = [];
    let feito = false;
    const fim = (v) => { if (!feito) { feito = true; clearTimeout(t); resolve(v); } };
    const t = setTimeout(() => fim(partes.length ? Buffer.concat(partes) : null), ms);
    req.on('data', (c) => partes.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => fim(partes.length ? Buffer.concat(partes) : null));
    req.on('error', () => fim(null));
  });
}

// Versões do corpo sobre as quais a assinatura pode ter sido calculada (o bruto vem primeiro).
export function corposParaAssinatura(raw, body) {
  const lista = [];
  if (raw && raw.length) lista.push(raw);
  if (body && typeof body === 'object') {
    const s = JSON.stringify(body);
    lista.push(s, s.replace(/\//g, '\\/'));
  } else if (typeof body === 'string' && body) lista.push(body);
  return lista;
}

export function assinaturaKiwifyValida(corpos, signature, tokens = tokensKiwify()) {
  if (typeof signature !== 'string' || !/^[0-9a-f]{40}$/i.test(signature) || !tokens.length) return false;
  const recebida = Buffer.from(signature.toLowerCase(), 'hex');
  return corpos.some((c) => tokens.some((tok) => {
    const esperada = createHmac('sha1', tok).update(c).digest();
    return esperada.length === recebida.length && timingSafeEqual(esperada, recebida);
  }));
}

export function assinaturaRecebida(req) {
  const q = req?.query?.signature;
  if (typeof q === 'string' && q) return q;
  try { return new URL(req?.url || '/', 'http://x').searchParams.get('signature'); } catch { return null; }
}

// Envio de teste do painel da Kiwify ("Testar webhook"): produto e cliente fictícios.
export const ehTesteKiwify = (b) =>
  !!b && typeof b === 'object' && (b?.Product?.product_name === 'Example product'
    || String(b?.Customer?.email || '').trim().toLowerCase() === 'johndoe@example.com');
