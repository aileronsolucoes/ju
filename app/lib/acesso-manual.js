// Bloqueio e liberação manual de acesso pelo painel (ex.: reembolso feito por fora da plataforma de vendas).
import { aplicarCompra, checarAcesso } from './access.js';

const EXTRAS = ['sustentar', 'pele_firme', 'cozinha_4s'];
const ACESSOS = ['principal', 'upsell1', ...EXTRAS, 'tudo'];

// Devolve { status, corpo } para a função responder.
export async function alterarAcesso(db, b = {}) {
  const email = String(b.email || '').trim().toLowerCase();
  const acesso = String(b.acesso || '');
  const ativo = b.ativo === true;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { status: 400, corpo: { erro: 'email_invalido', mensagem: 'Digite um e-mail válido.' } };
  if (!ACESSOS.includes(acesso) || (ativo && acesso === 'tudo')) return { status: 400, corpo: { erro: 'acesso_invalido', mensagem: 'Escolha o acesso.' } };
  const atual = await db.getCompradora(email);
  if (!atual && !ativo) return { status: 404, corpo: { erro: 'nao_encontrada', mensagem: 'Nenhuma compradora com esse e-mail.' } };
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
  const c = await db.upsertCompradora(mud);
  return { status: 200, corpo: { ok: true, compradora: { ...c, ju: checarAcesso(c, 'ju') } } };
}
