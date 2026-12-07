// Compradoras: busca por e-mail ou nome (GET) e bloqueio/liberação manual de acesso (POST).
import { json, metodo, exigirAdmin, bodyOf } from '../../lib/http.js';
import { checarAcesso } from '../../lib/access.js';
import { alterarAcesso } from '../../lib/acesso-manual.js';

export default async function handler(req, res) {
  if (!metodo(req, res, 'GET', 'POST')) return;
  const deps = exigirAdmin(req, res);
  if (!deps) return;
  try {
    if (req.method === 'POST') {
      const r = await alterarAcesso(deps.db, bodyOf(req));
      return json(res, r.status, r.corpo);
    }
    const rows = await deps.db.searchCompradoras(String(req.query?.q || ''), 100);
    json(res, 200, { compradoras: rows.map((c) => ({ ...c, ju: checarAcesso(c, 'ju') })) });
  } catch (e) {
    console.error('[admin/compradoras]', e);
    json(res, 500, { erro: 'interno', mensagem: e.message });
  }
}
