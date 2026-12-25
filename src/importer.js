/*
 * Importação de fatura de cartão e extrato bancário.
 * Lê PDF (texto), CSV e OFX e devolve linhas { date, desc, value } (value com sinal do arquivo).
 */
import { db } from './db.js';
import { today, addDays, daysBetween } from './fmt.js';

const MESES = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12,
  feb: 2, apr: 4, may: 5, aug: 8, sep: 9, oct: 10, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

/** "1.234,56" | "1234.56" | "-R$ 45,90" | "45,90 D" | "(45,90)" -> número */
export function parseNum(raw) {
  if (raw == null) return NaN;
  let s = String(raw).replace(/\u2212|\u2013/g, '-').replace(/\s+/g, ' ').trim();
  let neg = /^-|^\(|-$|\sD$|^R\$\s*-/.test(s) || /^-\s*R\$/.test(s);
  if (/\sC$/.test(s)) neg = false;
  s = s.replace(/R\$|[()\sDC+-]/g, '');
  if (!/\d/.test(s)) return NaN;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc >= 0 && ld >= 0) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (lc >= 0) s = s.replace(/\./g, '').replace(',', '.');
  else if (ld >= 0 && (s.match(/\./g) || []).length > 1) s = s.replace(/\./g, ''); // 1.234.567
  const n = parseFloat(s);
  return isNaN(n) ? NaN : neg ? -n : n;
}

/** ano para datas sem ano: a mais recente que não passe muito de hoje */
function comAno(d, m, ref = today()) {
  let y = +ref.slice(0, 4);
  const iso = (yy) => `${yy}-${pad(m)}-${pad(d)}`;
  if (iso(y) > addDays(ref, 45)) y--;
  return iso(y);
}
const valida = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1990 && y < 2100;

/** reconhece uma data no começo do texto; devolve [iso, tamanho] */
export function parseDate(s, ref) {
  s = String(s || '').trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return valida(+m[1], +m[2], +m[3]) ? [`${m[1]}-${m[2]}-${m[3]}`, m[0].length] : null;
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?!\d)/))) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return valida(y, +m[2], +m[1]) ? [`${y}-${pad(m[2])}-${pad(m[1])}`, m[0].length] : null;
  }
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?![\d/.-])/))) return +m[2] <= 12 && +m[1] <= 31 ? [comAno(+m[1], +m[2], ref), m[0].length] : null;
  if ((m = s.match(/^(\d{1,2})[\s/.-]*(jan|fev|feb|mar|abr|apr|mai|may|jun|jul|ago|aug|set|sep|out|oct|nov|dez|dec)[a-zç.]*(?:[\s/.-]+(\d{4}|\d{2})(?!\d))?/i))) {
    const mes = MESES[m[2].toLowerCase()];
    if (m[3]) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return [`${y}-${pad(mes)}-${pad(m[1])}`, m[0].length]; }
    return [comAno(+m[1], mes, ref), m[0].length];
  }
  return null;
}

/** tira final do cartão (•••• 1234), espaços e pontuação solta */
const limpaDesc = (d) => String(d || '').replace(/[•*·]{2,}\s*\d{4}/g, ' ').replace(/^(final|cart[aã]o)\s*\d{4}\b/i, ' ').replace(/^[-–:•·\s]+|[-–:•·\s]+$/g, '').replace(/\s{2,}/g, ' ').trim();

const VALOR = /(?:-\s*)?(?:R\$\s*)?-?\s?\(?\d{1,3}(?:\.\d{3})*,\d{2}\)?(?:\s?[DC](?![a-zA-Z]))?|(?:-\s*)?(?:R\$\s*)?-?\d+,\d{2}(?:\s?[DC](?![a-zA-Z]))?/g;
const IGNORAR = /^(total|subtotal|saldo|limite|vencimento|pagamento m[ií]nimo|melhor dia|fatura anterior|valor (da|total)|encargos financeiros|juros|cet|iof sobre|taxa de juros|resumo|lan[çc]amentos|data|per[ií]odo)/i;

/** linhas de texto (PDF colado ou extraído) -> lançamentos */
export function parseLines(lines, ref) {
  const out = [];
  for (let raw of lines) {
    const line = raw.replace(/\u2212|\u2013/g, '-').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    // uma linha pode ter mais de um lançamento (faturas em duas colunas)
    let rest = line;
    let guard = 0;
    while (rest && guard++ < 4) {
      const dt = parseDate(rest, ref);
      if (!dt) {
        // data pode não estar no começo: procura a primeira
        const idx = rest.search(/\d{1,2}[/.-]\d{1,2}|\d{1,2}\s+(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)/i);
        if (idx <= 0) break;
        rest = rest.slice(idx);
        continue;
      }
      const after = rest.slice(dt[1]);
      VALOR.lastIndex = 0;
      const vm = VALOR.exec(after);
      if (!vm) break;
      // pega o primeiro valor seguido de nova data ou do fim
      let desc = after.slice(0, vm.index).trim();
      const value = parseNum(vm[0]);
      rest = after.slice(vm.index + vm[0].length).trim();
      desc = limpaDesc(desc);
      if (!desc || IGNORAR.test(desc) || isNaN(value) || value === 0) continue;
      if (/^\d+$/.test(desc)) continue;
      out.push({ date: dt[0], desc, value });
    }
  }
  return out;
}

// ------------------------------------------------------------------ CSV
function splitCSV(text) {
  const head = text.split(/\r?\n/, 1)[0];
  const sep = [';', ',', '\t', '|'].map((s) => [s, head.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      if (row.some((c) => c)) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c)) rows.push(row);
  return rows;
}

export function parseCSV(text, ref) {
  const rows = splitCSV(text);
  if (rows.length < 1) return [];
  const nCols = Math.max(...rows.map((r) => r.length));
  const head = rows[0].map((h) => h.toLowerCase());
  const temHeader = head.some((h) => /data|date|descri|valor|amount|title|hist|lan[çc]amento|estabelecimento/.test(h));
  const body = temHeader ? rows.slice(1) : rows;
  const score = (fn) => Array.from({ length: nCols }, (_, c) => body.filter((r) => r[c] && fn(r[c])).length / (body.length || 1));
  const sData = score((v) => !!parseDate(v, ref) && parseDate(v, ref)[1] >= v.trim().length - 9);
  const sNum = score((v) => /^[\s(R$+-]*[\d.,]+\)?\s?[DC]?$/.test(v) && !isNaN(parseNum(v)) && !parseDate(v, ref));
  const byName = (re) => head.findIndex((h) => re.test(h));
  let cData = temHeader && byName(/^data|date/) >= 0 ? byName(/^data|date/) : sData.indexOf(Math.max(...sData));
  const credito = byName(/cr[eé]dito|entrada/), debito = byName(/d[eé]bito|sa[ií]da/);
  let cValor = byName(/valor|amount|value|quantia/);
  if (cValor < 0 || sNum[cValor] < 0.5) cValor = sNum.map((s, i) => (i === cData ? -1 : s)).reduce((b, s, i, a) => (s > a[b] ? i : b), 0);
  let cDesc = byName(/descri|title|t[ií]tulo|hist[oó]rico|estabelecimento|lan[çc]amento|memo|detalhe/);
  if (cDesc < 0 || cDesc === cData || cDesc === cValor) {
    const len = Array.from({ length: nCols }, (_, c) => (c === cData || c === cValor ? -1 : body.reduce((s, r) => s + (r[c]?.length || 0), 0)));
    cDesc = len.indexOf(Math.max(...len));
  }
  const out = [];
  for (const r of body) {
    const dt = parseDate(r[cData], ref);
    let value = parseNum(r[cValor]);
    if (temHeader && credito >= 0 && debito >= 0 && (r[credito] || r[debito])) value = (parseNum(r[credito]) || 0) - Math.abs(parseNum(r[debito]) || 0);
    const desc = limpaDesc(r[cDesc]);
    if (!dt || isNaN(value) || !value || IGNORAR.test(desc)) continue;
    out.push({ date: dt[0], desc: desc || 'Sem descrição', value });
  }
  return out;
}

// ------------------------------------------------------------------ OFX
export function parseOFX(text) {
  const out = [];
  const tag = (blk, t) => (blk.match(new RegExp(`<${t}>([^<\\r\\n]*)`, 'i')) || [])[1]?.trim() || '';
  for (const blk of text.split(/<STMTTRN>/i).slice(1)) {
    const d = tag(blk, 'DTPOSTED');
    const value = parseFloat(tag(blk, 'TRNAMT').replace(',', '.'));
    if (!/^\d{8}/.test(d) || isNaN(value) || !value) continue;
    const desc = limpaDesc(tag(blk, 'MEMO') || tag(blk, 'NAME')) || 'Sem descrição';
    out.push({ date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, desc, value, fitid: tag(blk, 'FITID') });
  }
  return out;
}
export const ofxIsCard = (text) => /CREDITCARDMSGSRS|<CCSTMTRS>/i.test(text);

// ------------------------------------------------------------------ PDF
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
let pdfjs = null;
export async function pdfLines(buf, password) {
  if (!pdfjs) {
    pdfjs = await import(/* @vite-ignore */ PDFJS + 'pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), password }).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const { items } = await page.getTextContent();
    // agrupa pedaços de texto pela altura (mesma linha)
    const rows = [];
    for (const it of items) {
      if (!it.str?.trim()) continue;
      const y = it.transform[5], x = it.transform[4];
      let r = rows.find((r) => Math.abs(r.y - y) < 3);
      if (!r) rows.push((r = { y, parts: [] }));
      r.parts.push({ x, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y).forEach((r) => lines.push(r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(' ')));
  }
  return lines;
}

/** lê o arquivo que o usuário escolheu */
export async function readFile(file, password) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    const lines = await pdfLines(await file.arrayBuffer(), password);
    return { rows: parseLines(lines), kind: 'pdf', card: lines.some((l) => /fatura|cart[aã]o de cr[eé]dito|limite dispon/i.test(l)) };
  }
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buf);
  if (/<OFX>|OFXHEADER/i.test(text)) return { rows: parseOFX(text), kind: 'ofx', card: ofxIsCard(text) };
  if (name.endsWith('.csv') || /[;,\t]/.test(text.split('\n')[0])) {
    const rows = parseCSV(text);
    if (rows.length) return { rows, kind: 'csv', card: null };
  }
  return { rows: parseLines(text.split(/\r?\n/)), kind: 'texto', card: null };
}

// ------------------------------------------------------------------ categoria automática
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/parcela\s*\d+\s*(de|\/)\s*\d+|\d{1,2}\/\d{1,2}|\*|[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const REGRAS = [
  [/ifood|rappi|restaurante|lanchonete|padaria|pizza|burger|mcdonald|bk |subway|outback|habib|spoleto|cafe|starbucks|bar |churrasc|aiqfome|ze delivery|confeitaria|sorvete|acai/, 'Alimentação'],
  [/mercado|supermerc|carrefour|assai|atacad|guanabara|prezunic|pao de acucar|extra |zona sul|hortifruti|mundial|sams club|makro|dia /, 'Mercado'],
  [/uber|99 ?app|99 ?pop|99taxi|cabify|posto|shell|ipiranga|petrobras|br mania|combust|estacion|sem parar|conectcar|veloe|metro|riocard|bilhete|onibus|pedagio|gasolina/, 'Transporte'],
  [/farmacia|drogaria|raia|drogasil|pacheco|venancio|pague menos|hospital|clinica|laborat|odonto|medic|unimed|amil|sulamerica|hapvida/, 'Saúde'],
  [/netflix|spotify|disney|prime video|amazon prime|hbo|max |globoplay|youtube|apple\.com|icloud|google (one|storage|play)|deezer|paramount|crunchyroll|chatgpt|openai|claude|anthropic|microsoft|xbox|playstation|psn/, 'Assinaturas'],
  [/light|enel|cedae|naturgy|comgas|claro|vivo|tim |oi |nio |net |sky |internet|telefon|condominio|aluguel/, 'Contas da casa'],
  [/amazon|mercado ?livre|mercadopago|shopee|shein|aliexpress|magalu|magazine|americanas|casas bahia|renner|riachuelo|c ?& ?a|zara|centauro|netshoes|leroy|kabum/, 'Compras'],
  [/salao|barbear|cabelei|manicure|estetica|boticario|natura|sephora|perfum/, 'Beleza'],
  [/petz|cobasi|pet ?shop|veterin|racao/, 'Pets'],
  [/escola|faculdade|curso|udemy|alura|livraria|colegio|puc|universidade|mensalidade/, 'Educação'],
  [/cinema|ingresso|sympla|eventim|show|teatro|steam|parque|viagem|hotel|airbnb|booking|decolar|latam|gol |azul /, 'Lazer'],
  [/iof|anuidade|tarifa|imposto|ipva|iptu|darf|multa/, 'Impostos e taxas'],
];
let aprendido = null;
/** mapa descrição -> categoria a partir do que você já lançou */
function memoria() {
  if (aprendido) return aprendido;
  aprendido = new Map();
  [...db.d.txs].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).forEach((t) => {
    if (t.catId && t.desc && !t.kind) aprendido.set(t.type + ':' + norm(t.desc), t.catId);
  });
  return aprendido;
}
export const esquecerMemoria = () => (aprendido = null);
export function guessCat(desc, type) {
  const n = norm(desc);
  const mem = memoria();
  if (mem.has(type + ':' + n)) return mem.get(type + ':' + n);
  // mesma primeira palavra relevante de algo já lançado
  const p = n.split(' ').find((w) => w.length > 3);
  if (p) for (const [k, v] of mem) if (k.startsWith(type + ':' + p)) return v;
  const cats = db.d.categories.filter((c) => c.type === type && !c.archived);
  if (type === 'expense') for (const [re, nome] of REGRAS) if (re.test(' ' + n + ' ')) { const c = cats.find((c) => c.name === nome); if (c) return c.id; }
  if (type === 'income') {
    const nome = /estorno|reembolso|cashback|devolu/.test(n) ? 'Reembolso' : /salario|folha|proventos|pagamento de salario|holerite/.test(n) ? 'Salário'
      : /rendimento|juros|dividend|resgate|cdb|tesouro/.test(n) ? 'Investimentos' : /freela|servico prestado/.test(n) ? 'Freelance' : null;
    const c = nome && cats.find((c) => c.name === nome);
    if (c) return c.id;
  }
  return (cats.find((c) => /^outr/i.test(c.name)) || cats[0])?.id || null;
}

// ------------------------------------------------------------------ montar a revisão
const PAGAMENTO = /pagamento (recebido|efetuado|de fatura|fatura)|pgto|pag fatura|pagto|pagamento - |pagamento$/i;
/**
 * Transforma as linhas do arquivo em lançamentos a revisar para um destino
 * dest = { cardId } ou { accountId }
 */
export function buildReview(rows, dest, kind) {
  const isCard = !!dest.cardId;
  // no cartão, o sinal das compras é o mais comum no arquivo (sem contar pagamentos da fatura)
  const semPag = rows.filter((r) => !PAGAMENTO.test(r.desc));
  const pos = semPag.filter((r) => r.value > 0).length, neg = semPag.length - pos;
  const compra = pos === neg ? (kind === 'ofx' ? -1 : 1) : pos > neg ? 1 : -1;
  return rows.map((r, i) => {
    let type, skip = '', on = true;
    if (isCard) {
      if (Math.sign(r.value) === compra) type = 'expense';
      else if (PAGAMENTO.test(r.desc)) { type = 'income'; skip = 'pagamento da fatura'; on = false; }
      else type = 'income';
    } else type = r.value < 0 ? 'expense' : 'income';
    const amount = Math.round(Math.abs(r.value) * 100) / 100;
    const dup = acharDuplicado({ ...dest, date: r.date, amount, type, desc: r.desc, fitid: r.fitid });
    if (dup) { on = false; skip = skip || 'já lançado'; }
    return { i, on, date: r.date, desc: r.desc, amount, type, catId: guessCat(r.desc, type), skip, fitid: r.fitid || null };
  });
}

function acharDuplicado({ cardId, accountId, date, amount, type, desc, fitid }) {
  const n = norm(desc).split(' ')[0];
  return db.d.txs.find((t) => {
    if (fitid && t.fitid === fitid) return true;
    if (t.type !== type || Math.abs(t.amount - amount) > 0.009) return false;
    if (cardId ? t.cardId !== cardId : t.accountId !== accountId || t.cardId) return false;
    if (Math.abs(daysBetween(t.date, date)) > 3) return false;
    return !n || !t.desc || norm(t.desc).includes(n) || norm(desc).includes(norm(t.desc).split(' ')[0] || '#');
  });
}
