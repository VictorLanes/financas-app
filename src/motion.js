/*
 * Movimento da interface: arrastar lançamentos (pagar / excluir) e cartão de crédito 3D.
 */
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { db } from './db.js';
import { excluirLancamento } from './forms.js';
import { toast } from './ui.js';

const TH = 84; // distância para confirmar o gesto
const vibrar = () => Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});

export function initMotion() {
  // ---------- arrastar lançamento: → pago/pendente, ← excluir ----------
  let s = null;
  let engoleClique = false;
  document.addEventListener('pointerdown', (e) => {
    const w = e.target.closest('.swipe');
    if (!w || e.button > 0) return;
    s = { w, row: w.querySelector('.tx-row'), x0: e.clientX, y0: e.clientY, dx: 0, on: false, id: e.pointerId, armed: false };
  });
  document.addEventListener('pointermove', (e) => {
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x0, dy = e.clientY - s.y0;
    if (!s.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return void (s = null); // é rolagem
      if (Math.abs(dx) < 10) return;
      s.on = true;
      s.w.classList.add('dragging');
    }
    let d = dx;
    if (d > 0 && s.w.dataset.podepagar !== '1') d = Math.min(d, 40) * 0.4; // não dá para pagar: só resiste
    s.dx = d;
    s.row.style.transform = `translateX(${d}px)`;
    s.w.dataset.dir = d > 0 ? 'pay' : 'del';
    const armed = Math.abs(d) >= TH;
    if (armed !== s.armed) { s.armed = armed; if (armed) vibrar(); }
    s.w.classList.toggle('armed', armed);
  });
  const fim = async (e) => {
    if (!s || e.pointerId !== s.id) return;
    const { w, row, dx, on } = s;
    s = null;
    if (!on) return;
    engoleClique = true;
    setTimeout(() => (engoleClique = false), 350);
    row.style.transition = 'transform .28s cubic-bezier(.2,.8,.2,1)';
    const id = w.dataset.sw;
    const t = db.tx(id);
    const limpa = () => setTimeout(() => { w.classList.remove('dragging', 'armed'); row.style.transition = ''; }, 300);
    if (dx >= TH && w.dataset.podepagar === '1' && t) {
      row.style.transform = 'translateX(0)';
      limpa();
      const pago = !t.paid;
      db.setPaid(id, pago);
      toast(pago ? (t.type === 'income' ? 'Marcado como recebido ✓' : 'Marcado como pago ✓') : 'Voltou para pendente');
    } else if (dx <= -TH && t) {
      row.style.transform = 'translateX(-105%)';
      const ok = await excluirLancamento(t);
      if (!ok) { row.style.transform = 'translateX(0)'; limpa(); }
    } else {
      row.style.transform = 'translateX(0)';
      limpa();
    }
  };
  document.addEventListener('pointerup', fim);
  document.addEventListener('pointercancel', fim);
  // depois de arrastar, o toque não abre os detalhes
  document.addEventListener('click', (e) => {
    if (engoleClique && e.target.closest('.swipe')) { e.stopPropagation(); e.preventDefault(); engoleClique = false; }
  }, true);

  // ---------- cartão de crédito 3D ----------
  let atual = null;
  const solta = (c) => { c.classList.remove('tilting'); c.style.removeProperty('--rx'); c.style.removeProperty('--ry'); };
  const inclina = (c, x, y) => {
    const r = c.getBoundingClientRect();
    const px = Math.min(1, Math.max(0, (x - r.left) / r.width)), py = Math.min(1, Math.max(0, (y - r.top) / r.height));
    c.classList.add('tilting');
    c.style.setProperty('--rx', ((0.5 - py) * 16).toFixed(2) + 'deg');
    c.style.setProperty('--ry', ((px - 0.5) * 20).toFixed(2) + 'deg');
    c.style.setProperty('--gx', (px * 100).toFixed(1) + '%');
    c.style.setProperty('--gy', (py * 100).toFixed(1) + '%');
  };
  document.addEventListener('pointermove', (e) => {
    const c = e.target.closest?.('.cc');
    if (atual && atual !== c) { solta(atual); atual = null; }
    if (!c || e.pointerType !== 'mouse') return;
    atual = c;
    inclina(c, e.clientX, e.clientY);
  });
  document.addEventListener('mouseleave', () => { if (atual) solta(atual); atual = null; });
  // no celular: ao tocar, o cartão inclina para o lado do dedo
  document.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('.cc');
    if (c && e.pointerType !== 'mouse') { atual = c; inclina(c, e.clientX, e.clientY); }
  });
  const soltaToque = (e) => { if (atual && e.pointerType !== 'mouse') { solta(atual); atual = null; } };
  document.addEventListener('pointerup', soltaToque);
  document.addEventListener('pointercancel', soltaToque);
}

/** Tela de entrada com o logo animado; devolve a função que a fecha */
export function splash(logo) {
  const el = document.createElement('div');
  el.className = 'splash';
  el.innerHTML = `<div class="sp-glow"></div><div class="sp-logo-wrap"><span class="sp-ring"></span><span class="sp-ring r2"></span><img class="sp-logo" src="${logo}" alt=""></div>
    <b class="sp-name">Minhas Finanças</b><span class="sp-bar"><i></i></span>`;
  document.body.appendChild(el);
  const t0 = Date.now();
  return () => {
    const espera = Math.max(0, 1300 - (Date.now() - t0));
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 600);
    }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : espera);
  };
}
