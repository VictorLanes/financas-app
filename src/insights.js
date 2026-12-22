/*
 * Telas de análise: calendário financeiro, "para onde foi meu dinheiro" (fluxo),
 * pontuação de saúde financeira e simulador "E se...".
 */
import { db } from './db.js';
import { esc, r2, money, brl, today, ym, monthDays, shiftMonth, isHidden } from './fmt.js';
import { analyze } from './analysis.js';

const SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const curto = (v) => (isHidden() ? '•••' : v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1).replace('.', ',') + 'k' : Math.round(v).toString());

// ====================================================================== calendário
export function calendarData(k) {
  const [ini, fim] = monthDays(k);
  const dias = {};
  for (const t of db.monthTxs(k)) {
    if (t.type === 'transfer') continue;
    const d = (dias[t.date] ??= { inc: 0, exp: 0, pend: 0, list: [] });
    d.list.push(t);
    if (!db.isStat(t)) continue;
    if (t.type === 'income') d.inc += t.amount;
    else d.exp += t.amount;
    if (!t.paid && !t.cardId) d.pend++;
  }
  const first = new Date(ini + 'T12:00').getDay();
  const dim = +fim.slice(8);
  const maxExp = Math.max(1, ...Object.values(dias).map((d) => d.exp));
  return { dias, first, dim, maxExp };
}

export function calendarHTML(k, sel) {
  const { dias, first, dim, maxExp } = calendarData(k);
  const hoje = today();
  const cells = [];
  for (let i = 0; i < first; i++) cells.push('<span class="cal-cell vazio"></span>');
  for (let n = 1; n <= dim; n++) {
    const date = `${k}-${String(n).padStart(2, '0')}`;
    const d = dias[date];
    const heat = d ? Math.min(1, d.exp / maxExp) : 0;
    cells.push(`<button class="cal-cell${date === hoje ? ' hoje' : ''}${date === sel ? ' sel' : ''}" data-cal-day="${date}" style="--heat:${heat.toFixed(2)};--i:${n}">
      <b>${n}</b>${d?.inc ? `<span class="cal-in">+${curto(d.inc)}</span>` : ''}${d?.exp ? `<span class="cal-out">−${curto(d.exp)}</span>` : ''}${d?.pend ? '<i class="cal-pend"></i>' : ''}</button>`);
  }
  return `<div class="cal-week">${SEMANA.map((s) => `<span>${s}</span>`).join('')}</div><div class="cal-grid">${cells.join('')}</div>
    <div class="cal-leg small muted"><span><i class="cal-pend"></i> pendente</span><span><i class="cal-heat"></i> quanto mais forte, mais gasto no dia</span></div>`;
}
export const dayList = (k, date) => (calendarData(k).dias[date]?.list || []).slice().sort((a, b) => (a.type === b.type ? b.amount - a.amount : a.type === 'income' ? -1 : 1));

// ====================================================================== fluxo (sankey)
export function flowHTML(k) {
  const m = db.monthStats(k);
  if (!m.income && !m.expense) return '<div class="empty">🌊<p>Sem receitas nem despesas neste mês.</p></div>';
  const agrupa = (list, max) => {
    if (list.length <= max) return list;
    const resto = list.slice(max - 1).reduce((s, x) => s + x.v, 0);
    return [...list.slice(0, max - 1), { cat: { name: 'Outros', icon: '📦', color: '#94a3b8' }, v: r2(resto) }];
  };
  const left = agrupa(db.byCategory(m.list, 'income'), 5).map((x) => ({ name: x.cat.name, icon: x.cat.icon, color: x.cat.color, v: x.v }));
  const right = agrupa(db.byCategory(m.list, 'expense'), 7).map((x) => ({ name: x.cat.name, icon: x.cat.icon, color: x.cat.color, v: x.v }));
  const sobra = r2(m.income - m.expense);
  if (sobra > 0) right.push({ name: 'Sobrou', icon: '💰', color: '#22c55e', v: sobra, sobra: true });
  if (sobra < 0) left.push({ name: 'Faltou (do saldo)', icon: '⚠️', color: '#ef4444', v: -sobra, falta: true });
  const total = Math.max(m.income, m.expense);
  const W = 360, GAP = 6, NW = 10;
  const H = Math.max(240, Math.max(left.length, right.length) * 30);
  const escala = (lado) => (H - GAP * (lado.length - 1)) / total;
  const sL = escala(left), sR = escala(right), sC = Math.min(sL, sR);
  const cx = 175, cH = total * sC, cY = (H - cH) / 2;
  const nodes = (lado, s, x) => {
    let y = 0;
    return lado.map((n) => { const h = Math.max(2, n.v * s); const o = { ...n, x, y, h }; y += h + GAP; return o; });
  };
  const L = nodes(left, sL, 0), R = nodes(right, sR, W - NW);
  const fita = (x1, y1, h1, x2, y2, h2, cor, i) => {
    const mx = (x1 + x2) / 2;
    return `<path class="fita" style="--i:${i}" fill="${cor}" d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2} L${x2},${y2 + h2} C${mx},${y2 + h2} ${mx},${y1 + h1} ${x1},${y1 + h1} Z"/>`;
  };
  let yc = cY, fitas = '';
  L.forEach((n, i) => { const h = n.v * sC; fitas += fita(NW, n.y, n.h, cx, yc, h, n.color, i); yc += h; });
  yc = cY;
  R.forEach((n, i) => { const h = n.v * sC; fitas += fita(cx + NW, yc, h, n.x, n.y, n.h, n.color, i + L.length); yc += h; });
  const pct = (v) => Math.round((v / total) * 100) + '%';
  // rótulos sem encavalar: no mínimo 26px entre um e outro
  const espalha = (lista) => {
    const ys = lista.map((n) => n.y + n.h / 2);
    for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + 26);
    const passou = ys.length ? ys[ys.length - 1] - (H - 12) : 0;
    if (passou > 0) for (let i = ys.length - 1; i >= 0; i--) ys[i] = Math.min(ys[i] - passou, i < ys.length - 1 ? ys[i + 1] - 26 : ys[i] - passou);
    lista.forEach((n, i) => (n.ly = Math.max(10, ys[i])));
  };
  espalha(L);
  espalha(R);
  const rot = (n, lado) => {
    const y = n.ly;
    const x = lado === 'L' ? NW + 6 : n.x - 6;
    const anc = lado === 'L' ? 'start' : 'end';
    return `<text class="fl-lbl" x="${x}" y="${y - 2}" text-anchor="${anc}">${esc(n.icon)} ${esc(n.name)}</text><text class="fl-val" x="${x}" y="${y + 11}" text-anchor="${anc}">${isHidden() ? '•••' : brl(n.v)} · ${pct(n.v)}</text>`;
  };
  const svg = `<svg class="flow" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
    <g opacity=".38">${fitas}</g>
    ${L.map((n) => `<rect class="fl-node" x="0" y="${n.y}" width="${NW}" height="${n.h}" rx="3" fill="${n.color}"/>`).join('')}
    <rect class="fl-node" x="${cx}" y="${cY}" width="${NW}" height="${cH}" rx="3" fill="var(--primary)"/>
    ${R.map((n) => `<rect class="fl-node" x="${n.x}" y="${n.y}" width="${NW}" height="${n.h}" rx="3" fill="${n.color}"/>`).join('')}
    ${L.map((n) => rot(n, 'L')).join('')}${R.map((n) => rot(n, 'R')).join('')}</svg>`;
  const cada100 = m.income > 0 ? right.slice(0, 4).map((n) => `<b>${isHidden() ? '•••' : brl((n.v / m.income) * 100)}</b> ${n.sobra ? 'sobraram' : 'em ' + esc(n.name.toLowerCase())}`).join(', ') : '';
  return `<div class="kpis"><div class="kpi"><small>Entrou</small><b class="income">${money(m.income)}</b></div><div class="kpi"><small>Saiu</small><b class="expense">${money(m.expense)}</b></div>
      <div class="kpi"><small>${sobra >= 0 ? 'Sobrou' : 'Faltou'}</small><b class="${sobra >= 0 ? 'income' : 'expense'}">${money(Math.abs(sobra))}</b></div></div>
    <section class="card-box flow-box">${svg}</section>
    ${cada100 ? `<div class="info-box small"><span>💡 A cada <b>R$ 100</b> que entraram: ${cada100}.</span></div>` : ''}`;
}

// ====================================================================== saúde financeira
export function healthScore(k = ym(today())) {
  const meses = [0, 1, 2].map((i) => db.monthStats(shiftMonth(k, -i))).filter((x) => x.income || x.expense);
  const renda = meses.length ? meses.reduce((s, x) => s + x.income, 0) / meses.length : 0;
  const gasto = meses.length ? meses.reduce((s, x) => s + x.expense, 0) / meses.length : 0;
  const parts = [];
  // 1. quanto sobra da renda
  const taxa = renda > 0 ? (renda - gasto) / renda : 0;
  parts.push({ id: 'poupa', nome: 'Quanto sobra da renda', icon: '💰', max: 25, pts: Math.max(0, Math.min(25, (taxa / 0.2) * 25)),
    info: renda ? `${Math.round(taxa * 100)}% da renda sobra por mês` : 'Cadastre suas receitas',
    dica: taxa < 0.1 ? 'Tente guardar pelo menos 10% do que entra. O ideal é 20%.' : taxa < 0.2 ? 'Bom! Chegar a 20% da renda guardada dá nota máxima aqui.' : '' });
  // 2. reserva de emergência (meses de gastos cobertos pelo saldo + metas)
  const guardado = db.totalBalance() + db.d.goals.reduce((s, g) => s + db.goalSaved(g), 0);
  const mesesRes = gasto > 0 ? Math.max(0, guardado) / gasto : guardado > 0 ? 6 : 0;
  parts.push({ id: 'reserva', nome: 'Reserva de emergência', icon: '🛟', max: 25, pts: Math.min(25, (mesesRes / 6) * 25),
    info: `Cobre ${mesesRes.toFixed(1).replace('.', ',')} ${mesesRes >= 0.95 && mesesRes < 1.05 ? 'mês' : 'meses'} de gastos`,
    dica: mesesRes < 3 ? 'Junte o equivalente a 3 a 6 meses de gastos para imprevistos. Uma meta ajuda.' : mesesRes < 6 ? 'Falta pouco para 6 meses de reserva.' : '' });
  // 3. dívidas: parcelas do mês sobre a renda
  const [ini, fim] = monthDays(k);
  const parcelas = db.d.debts.filter((x) => x.kind !== 'emprestei').flatMap((x) => x.schedule).filter((p) => p.due >= ini && p.due <= fim).reduce((s, p) => s + p.amount, 0);
  const peso = renda > 0 ? parcelas / renda : parcelas > 0 ? 1 : 0;
  parts.push({ id: 'divida', nome: 'Peso das dívidas', icon: '🤝', max: 20, pts: peso <= 0.1 ? 20 : peso >= 0.4 ? 0 : 20 * (1 - (peso - 0.1) / 0.3),
    info: parcelas ? `Parcelas = ${Math.round(peso * 100)}% da renda` : 'Nenhuma parcela de empréstimo este mês',
    dica: peso > 0.3 ? 'As parcelas pesam muito. Veja no simulador quanto economiza quitando antes.' : peso > 0.1 ? 'Evite novas dívidas até as parcelas caírem abaixo de 10% da renda.' : '' });
  // 4. contas em dia
  const vencidas = db.dues({ until: today() }).filter((d) => d.dir === 'out' && d.due < today()).length;
  parts.push({ id: 'dia', nome: 'Contas em dia', icon: '📅', max: 15, pts: Math.max(0, 15 - vencidas * 5),
    info: vencidas ? `${vencidas} conta${vencidas > 1 ? 's' : ''} vencida${vencidas > 1 ? 's' : ''}` : 'Nenhuma conta vencida',
    dica: vencidas ? 'Pague as contas vencidas primeiro: juros de atraso custam caro.' : '' });
  // 5. orçamentos
  const bud = db.budgetStatus(k);
  const dentro = bud.filter((b) => b.pct <= 1).length;
  parts.push({ id: 'orc', nome: 'Orçamentos cumpridos', icon: '📊', max: 15, pts: bud.length ? (dentro / bud.length) * 15 : 6,
    info: bud.length ? `${dentro} de ${bud.length} dentro do limite` : 'Nenhum orçamento definido',
    dica: !bud.length ? 'Defina orçamentos para as categorias em que mais gasta.' : dentro < bud.length ? 'Algumas categorias passaram do limite este mês.' : '' });
  parts.forEach((p) => (p.pts = Math.round(p.pts)));
  const nota = parts.reduce((s, p) => s + p.pts, 0);
  const nivel = nota >= 80 ? ['Excelente', '#16a34a'] : nota >= 60 ? ['Bom', '#65a30d'] : nota >= 40 ? ['Regular', '#d97706'] : ['Atenção', '#dc2626'];
  return { nota, nivel: nivel[0], cor: nivel[1], parts };
}

export function healthHTML() {
  const h = healthScore();
  const arco = 251.3; // comprimento do semicírculo r=80
  const dicas = h.parts.filter((p) => p.dica).sort((a, b) => a.pts / a.max - b.pts / b.max);
  return `<section class="card-box score-box">
      <svg viewBox="0 0 200 116" class="gauge"><path d="M20,100 A80,80 0 0 1 180,100" class="g-bg"/>
        <path d="M20,100 A80,80 0 0 1 180,100" class="g-val" stroke="${h.cor}" style="--alvo:${(arco * (1 - h.nota / 100)).toFixed(1)}"/></svg>
      <div class="score-num"><b data-count="${h.nota}">${h.nota}</b><span style="color:${h.cor}">${h.nivel}</span></div>
      <p class="muted small center">Calculada com seus últimos 3 meses</p></section>
    ${h.parts.map((p) => `<div class="card-box score-part"><div class="row"><span class="big-emoji sm">${p.icon}</span><span class="grow"><b>${p.nome}</b><span class="muted small">${esc(p.info)}</span></span><b>${p.pts}<span class="muted small">/${p.max}</span></b></div>
      <div class="prog"><i style="width:${(p.pts / p.max) * 100}%;background:${p.pts / p.max >= 0.7 ? '#16a34a' : p.pts / p.max >= 0.4 ? '#d97706' : '#dc2626'}"></i></div></div>`).join('')}
    ${dicas.length ? `<h2 class="section">Como melhorar</h2>${dicas.map((p) => `<div class="info-box small">${p.icon} ${esc(p.dica)}</div>`).join('')}` : '<div class="info-box small">🎉 Tudo certo! Continue assim.</div>'}`;
}

// ====================================================================== simulador
export function avgByCategory(k = ym(today())) {
  const meses = [1, 2, 3].map((i) => db.monthStats(shiftMonth(k, -i)));
  const usados = meses.filter((m) => m.expense > 0).length || 1;
  const soma = {};
  meses.forEach((m) => db.byCategory(m.list).forEach((c) => (soma[c.id] = (soma[c.id] || 0) + c.v)));
  return Object.entries(soma).map(([id, v]) => ({ id, cat: db.cat(id) || { name: 'Sem categoria', icon: '❔' }, v: r2(v / usados) })).sort((a, b) => b.v - a.v);
}

/** montante de aportes mensais com rendimento mensal r */
export const juntar = (mensal, meses, r) => (r > 0 ? mensal * ((Math.pow(1 + r, meses) - 1) / r) : mensal * meses);

export function simDebt(id) {
  const x = db.debt(id);
  if (!x) return null;
  const open = x.schedule.filter((p) => !p.paid);
  if (!open.length) return null;
  const restante = r2(open.reduce((s, p) => s + p.amount, 0));
  const saldo = r2(open[0].balance + open[0].amort);
  return { nome: x.name, parcelas: open.length, restante, saldo, economia: r2(Math.max(0, restante - saldo)), parcela: open[0].amount };
}

export function analysisToday() {
  return analyze(ym(today()));
}
