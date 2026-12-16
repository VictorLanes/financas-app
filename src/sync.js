/*
 * Sincronização com o banco de dados no Supabase.
 *
 * Cada item (lançamento, conta, cartão...) guarda "u" = quando foi alterado.
 * Itens apagados ficam em "deleted" (id -> quando). Na sincronização os dois lados
 * são juntados item por item: vale a versão mais recente. Assim o celular e o
 * computador podem ser usados ao mesmo tempo, até sem internet.
 */
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { db, SYNC_COLLS } from './db.js';

const listeners = new Set();
export const status = { state: 'off', last: 0, error: '' };
const setStatus = (p) => {
  Object.assign(status, p);
  listeners.forEach((fn) => fn(status));
};
export const onStatus = (fn) => listeners.add(fn);

export function cfg() {
  return db.s.sync || {};
}
export function configured() {
  const c = cfg();
  return c.enabled !== false && !!c.key && (c.provider === 'supabase' || isOld(c));
}
/** aparelho que ainda aponta para a planilha do Google (versão antiga) */
const isOld = (c) => c.provider !== 'supabase' && /^https:\/\/script\.google(usercontent)?\.com\//.test(c.url || '');
export const migrating = () => configured() && isOld(cfg());

/** Junta dois documentos item a item (o mais recente vence). */
export function mergeDocs(a, b) {
  if (!a) return b;
  if (!b) return a;
  const deleted = { ...(a.deleted || {}) };
  for (const [id, t] of Object.entries(b.deleted || {})) if (!deleted[id] || deleted[id] < t) deleted[id] = t;
  const out = { deleted };
  for (const c of SYNC_COLLS) {
    const map = new Map();
    for (const it of a[c] || []) map.set(it.id, it);
    for (const it of b[c] || []) {
      const cur = map.get(it.id);
      if (!cur || (it.u || 0) > (cur.u || 0)) map.set(it.id, it);
    }
    out[c] = [...map.values()].filter((it) => !(deleted[it.id] && deleted[it.id] >= (it.u || 0)));
  }
  const bu = (b.budgetsU || 0) > (a.budgetsU || 0);
  out.budgets = bu ? b.budgets || {} : a.budgets || {};
  out.budgetsU = Math.max(a.budgetsU || 0, b.budgetsU || 0);
  // apaga lembranças de exclusão muito antigas (mais de 1 ano)
  const old = Date.now() - 365 * 864e5;
  for (const [id, t] of Object.entries(out.deleted)) if (t < old) delete out.deleted[id];
  return out;
}

const hasData = (doc) => doc && (doc.txs?.length || doc.cards?.length || doc.debts?.length || doc.goals?.length);
const canon = (doc) => JSON.stringify([SYNC_COLLS.map((c) => (doc[c] || []).map((x) => x.id + ':' + (x.u || 0)).sort()), doc.budgetsU || 0, Object.keys(doc.deleted || {}).length]);

async function request(url, opts, quem) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const r = await fetch(url, { method: 'POST', ...opts, signal: ctrl.signal });
    const txt = await r.text();
    let j = null;
    try {
      j = JSON.parse(txt);
    } catch {}
    if (!r.ok) throw new Error(j?.message || `${quem} respondeu com erro ${r.status}.`);
    if (!j) throw new Error(`Resposta inválida: ${quem}.`);
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`${quem} demorou demais para responder.`);
    if (e instanceof TypeError) throw new Error('Sem conexão com a internet.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const rpc = (fn, args) => request(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
  headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
  body: JSON.stringify(args),
}, 'O banco de dados');

/** junta os dados do aparelho com os do banco e grava o resultado */
async function exchange(key) {
  let remote = await rpc('mf_ler', { p_chave: key });
  if (!remote.existe) throw new Error('Banco de dados não encontrado para esta chave.');
  // aparelho novo/vazio: recebe o que está no banco (não envia os dados de exemplo)
  if (db.pristine) {
    if (hasData(remote.doc)) await db.applySync(remote.doc);
    return;
  }
  let final = null;
  for (let i = 0; i < 5 && !final; i++) {
    const merged = mergeDocs(db.syncDoc(), remote.doc);
    if (remote.doc && canon(merged) === canon(remote.doc)) final = merged;
    else {
      const res = await rpc('mf_gravar', { p_chave: key, p_doc: merged, p_rev: remote.rev });
      if (res.ok) final = merged;
      else remote = res; // outro aparelho gravou no meio: junta de novo
    }
  }
  if (!final) throw new Error('Outro aparelho está gravando agora. Tente de novo.');
  // aplica só se algo mudou em relação ao que está no aparelho
  const local = db.syncDoc();
  const latest = mergeDocs(local, final);
  if (canon(latest) !== canon(local)) await db.applySync(latest);
}

async function setCfg(c) {
  db.d.settings.sync = c;
  await db.save();
}

/** Cria um banco novo na nuvem com os dados deste aparelho */
export async function createCloud() {
  const key = randomKey();
  await rpc('mf_criar', { p_chave: key });
  await setCfg({ provider: 'supabase', key, enabled: true });
}

/** Conecta com o código de outro aparelho (MF2 = Supabase, MF1 = planilha antiga) */
export async function connectCode(code) {
  const c = parseConfigCode(code);
  if (c.url) {
    await migrate(c);
    return;
  }
  const r = await rpc('mf_ler', { p_chave: c.key });
  if (!r.existe) throw new Error('Este código não existe no banco de dados.');
  await setCfg({ provider: 'supabase', key: c.key, enabled: true });
}

// ---------- mudança da planilha do Google para o Supabase (uma vez por aparelho) ----------
/** mesma planilha + mesma chave = mesmo banco novo em todos os aparelhos */
async function derivedKey({ url, key }) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${url.trim()}|${key}`));
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
}
/** lê a planilha pela última vez, junta com o aparelho e passa a usar o Supabase */
export async function migrate(old = cfg(), { skipSheet = false } = {}) {
  if (!skipSheet) {
    const j = await request(old.url, {
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'pull', key: old.key }),
      redirect: 'follow',
    }, 'A planilha antiga');
    if (!j.ok) throw new Error('Planilha antiga: ' + (j.error || 'erro'));
    if (db.pristine) {
      if (hasData(j.doc)) await db.applySync(j.doc);
    } else if (j.doc) await db.applySync(mergeDocs(db.syncDoc(), j.doc));
  }
  const key = await derivedKey(old);
  await rpc('mf_criar', { p_chave: key });
  await setCfg({ provider: 'supabase', key, enabled: true });
}

let running = null;
let again = false;
export async function syncNow() {
  if (!configured()) return false;
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    setStatus({ state: 'syncing', error: '' });
    try {
      if (migrating()) await migrate();
      const { key } = cfg();
      await exchange(key);
      if (cfg().key === key) await setCfg({ ...cfg(), last: Date.now() });
      setStatus({ state: 'ok', last: Date.now() });
      return true;
    } catch (e) {
      console.warn('sync', e);
      setStatus({ state: 'error', error: e.message || String(e) });
      return false;
    }
  })();
  const r = await running;
  running = null;
  if (again) {
    again = false;
    setTimeout(() => syncNow(), 500);
  }
  return r;
}

let timer = null;
/** agenda uma sincronização logo após uma alteração local */
export function scheduleSync(ms = 2500) {
  if (!configured()) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow(), ms);
}

// ---------- código de configuração (para passar do computador para o celular) ----------
export function configCode() {
  return 'MF2:' + cfg().key;
}
export function parseConfigCode(code) {
  const s = String(code || '').trim();
  const novo = s.match(/MF2:([A-Za-z0-9]{18,})/);
  if (novo) return { key: novo[1] };
  const m = s.match(/MF1:([A-Za-z0-9+/=]+)/);
  if (!m) throw new Error('Código inválido. Ele começa com MF2: (ou MF1:, na versão antiga).');
  let j;
  try {
    j = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
  } catch {
    throw new Error('Código incompleto.');
  }
  if (!j.k || !isOld({ url: j.u })) throw new Error('Código incompleto.');
  return { url: j.u, key: j.k };
}
export function randomKey() {
  const a = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(a, (b) => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 55]).join('');
}
