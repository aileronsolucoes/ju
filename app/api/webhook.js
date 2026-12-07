// Webhook genérico de vendas (Cakto, Kiwify, Hotmart e parecidos).
// URL: https://SEU-APP.vercel.app/api/webhook?secret=SEU_WEBHOOK_SECRET
// Kiwify: além do secret, confere a assinatura (?signature=) com os tokens de KIWIFY_WEBHOOK_TOKENS.
import { json, bodyOf, igualSeguro } from '../lib/http.js';
import { env } from '../lib/config.js';
import { getDeps } from '../lib/deps.js';
import { lerWebhook, segredoRecebido, detectarPlataforma, normalizar } from '../lib/webhook-parse.js';
import { lerCorpoBruto, corposParaAssinatura, assinaturaKiwifyValida, assinaturaRecebida, tokensKiwify, ehTesteKiwify } from '../lib/kiwify.js';
import { aplicarCompra } from '../lib/access.js';

export async function processarWebhook(db, body, headers = {}) {
  const w = lerWebhook(body, headers);
  const registrarDesconhecido = async (motivo) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    await db.addSolicitacao({
      email: w.email || 'desconhecido',
      tipo: 'outro',
      produto: w.produtoNome || w.produtoId || null,
      mensagem: `Webhook não processado (${motivo}; plataforma: ${w.plataforma}; evento: ${w.eventoBruto || '?'}). Conteúdo: ${raw.slice(0, 1500)}`,
    });
    return { ok: true, acao: 'registrado_para_revisao', motivo };
  };

  if (w.evento === 'ignorado') return { ok: true, acao: 'ignorado', evento: w.eventoBruto };
  if (w.evento === 'desconhecido') return registrarDesconhecido('evento não identificado');
  if (!w.email) return registrarDesconhecido('e-mail não encontrado');
  if (!w.acesso) return registrarDesconhecido('produto não mapeado');

  const atual = await db.getCompradora(w.email);
  const extras = ['sustentar', 'pele_firme', 'cozinha_4s'];

  if (w.evento === 'aprovado') {
    let novo = { email: w.email };
    if (!atual?.nome && w.nome) novo.nome = w.nome;
    if (w.acesso === 'principal' || w.acesso === 'upsell1') {
      const ap = aplicarCompra(atual, w.acesso, w.dataCompra || new Date());
      novo = { ...novo, principal: ap.principal, upsell1: ap.upsell1, upsell1_desde: ap.upsell1_desde };
    } else if (extras.includes(w.acesso)) {
      novo.outros_produtos = [...new Set([...(atual?.outros_produtos || []), w.acesso])];
    }
    await db.upsertCompradora(novo);
    return { ok: true, acao: 'liberado', acesso: w.acesso, email: w.email };
  }

  // revogado (reembolso / chargeback)
  if (!atual) return { ok: true, acao: 'nada_a_revogar', email: w.email };
  const mud = { email: w.email };
  if (w.acesso === 'principal') mud.principal = false;
  else if (w.acesso === 'upsell1') mud.upsell1 = false;
  else mud.outros_produtos = (atual.outros_produtos || []).filter((p) => p !== w.acesso);
  await db.upsertCompradora(mud);
  // Chargeback: deixa registrado no painel para acompanhar a cliente.
  const b = typeof body === 'object' && body ? body : {};
  if (/(charge|contest|dispute)/.test(normalizar(`${w.eventoBruto || ''} ${b.order_status || ''} ${b.data?.status || ''}`))) {
    try {
      await db.addSolicitacao({
        email: w.email, tipo: 'outro', produto: w.produtoNome || w.acesso,
        mensagem: `Chargeback recebido (${w.plataforma}${b.order_id ? `, pedido ${b.order_id}` : ''}). Acesso a ${w.acesso} revogado.`,
      });
    } catch (e) { console.error('[webhook] chargeback', e); }
  }
  return { ok: true, acao: 'revogado', acesso: w.acesso, email: w.email };
}

// Registro de auditoria de cada envio (sem segredo nem token).
function auditar(dados) {
  try { console.log('[webhook]', JSON.stringify(dados)); } catch { /* ok */ }
}

export default async function handler(req, res) {
  if (req.method === 'GET') return json(res, 200, { ok: true, mensagem: 'Webhook ativo. Envie as vendas por POST.' });
  if (req.method !== 'POST') return json(res, 405, { erro: 'metodo_nao_permitido' });
  const segredo = env('WEBHOOK_SECRET');
  // Corpo bruto primeiro (a assinatura da Kiwify é calculada sobre ele); se a Vercel já leu, usa o corpo pronto.
  const raw = await lerCorpoBruto(req);
  let body;
  if (raw && raw.length) {
    const t = raw.toString('utf8');
    try { body = JSON.parse(t); } catch { body = t; }
  } else {
    body = bodyOf(req);
  }
  const b = typeof body === 'object' && body ? body : {};
  const base = {
    plataforma: detectarPlataforma(b, req.headers || {}),
    pedido: b.order_id || b.data?.id || null,
    evento: b.webhook_event_type || b.event || null,
    status: b.order_status || b.data?.status || null,
    produto: b.Product?.product_id || b.data?.product?.id || null,
    email: b.Customer?.email || b.data?.customer?.email || null,
  };
  if (!segredo || !segredoRecebido(req, body).some((s) => igualSeguro(s, segredo))) {
    auditar({ ...base, resultado: 'segredo_invalido' });
    return json(res, 401, { erro: 'segredo_invalido' });
  }
  let assinatura = 'nao_se_aplica';
  if (base.plataforma === 'kiwify') {
    const tokens = tokensKiwify();
    if (!tokens.length) assinatura = 'sem_tokens_configurados';
    else if (assinaturaKiwifyValida(corposParaAssinatura(raw, body), assinaturaRecebida(req), tokens)) assinatura = 'valida';
    else {
      auditar({ ...base, assinatura: 'invalida', resultado: 'recusado', corpo: (raw ? raw.toString('utf8') : JSON.stringify(body)).slice(0, 3000) });
      return json(res, 401, { erro: 'assinatura_invalida' });
    }
    if (ehTesteKiwify(b)) {
      auditar({ ...base, assinatura, resultado: 'teste_ignorado' });
      return json(res, 200, { ok: true, acao: 'ignorado', motivo: 'envio de teste da Kiwify', assinatura });
    }
  }
  try {
    const r = await processarWebhook(getDeps().db, body, req.headers || {});
    auditar({ ...base, assinatura, resultado: r.acao, acesso: r.acesso || null, motivo: r.motivo || null, corpo: (raw ? raw.toString('utf8') : JSON.stringify(body)).slice(0, 3000) });
    json(res, 200, base.plataforma === 'kiwify' ? { ...r, assinatura } : r);
  } catch (e) {
    console.error('[webhook]', e);
    auditar({ ...base, assinatura, resultado: 'erro', erro: String(e?.message || e).slice(0, 300) });
    // 500 faz a plataforma tentar de novo mais tarde.
    json(res, 500, { erro: 'interno' });
  }
}
