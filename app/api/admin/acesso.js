// Bloqueio e liberação manual de acesso (ex.: reembolso feito por fora da plataforma de vendas).
import { json, metodo, exigirAdmin, bodyOf } from '../../lib/http.js';
import { aplicarCompra, checarAcesso } from '../../lib/access.js';

const EXTRAS = ['sustentar', 'pele_firme', 'cozinha_4s'];
const ACESSOS = ['principal', 'upsell1', ...EXTRAS, 'tudo'];

export default async function handler(req, res) {
  if (!metodo(req, res, 'POST')) return;
  const deps = exigirAdmin(req, res);
  if (!deps) return;
  const b = bodyOf(req);
  const email = String(b.email || '').trim().toLowerCase();
  const acesso = String(b.acesso || '');
  const ativo = b.ativo === true;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res, 400, { erro: 'email_invalido', mensagem: 'Digite um e-mail válido.' });
  if (!ACESSOS.includes(acesso) || (ativo && acesso === 'tudo')) return json(res, 400, { erro: 'acesso_invalido', mensagem: 'Escolha o acesso.' });
  try {
    const atual = await deps.db.getCompradora(email);
    if (!atual && !ativo) return json(res, 404, { erro: 'nao_encontrada', mensagem: 'Nenhuma compradora com esse e-mail.' });
    const mud = { email };
    if (ativo) {
      if (acesso === 'principal' || acesso === 'upsell1') {
        const ap = aplicarCompra(atual, acesso, new Date());
        Object.assign(mud, { principal: ap.principal, upsell1: ap.upsell1, upsell1_desde: ap.upsell1_desde });
      } else {
        mud.outros_produtos = [...new Set([...(atual?.outros_produtos || []), acesso])];
      }
    } else if (acesso === 'tudo') {
      Object.assign(mud, { principal: false, upsell1: false, outros_produtos: [] });
    } else if (acesso === 'principal') mud.principal = false;
    else if (acesso === 'upsell1') mud.upsell1 = false;
    else mud.outros_produtos = (atual.outros_produtos || []).filter((p) => p !== acesso);
    const c = await deps.db.upsertCompradora(mud);
    json(res, 200, { ok: true, compradora: { ...c, ju: checarAcesso(c, 'ju') } });
  } catch (e) {
    console.error('[admin/acesso]', e);
    json(res, 500, { erro: 'interno', mensagem: e.message });
  }
}
