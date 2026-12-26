/* ================= Indeling van Repertoire en de speler (js/indeling.js, prefix ix) — v1.31, 26-12-2026 =================
   Wens Julian: "een beetje een onhandig systeem". Alleen indeling: knoppen worden verplaatst, id's en werking blijven gelijk
   (partituren.js, plekken.js, opnames.js en vraag.js vullen ze nog steeds). De cursorlogica is niet aangeraakt.
   - Bovenbalk: ← titel | oefenblok-knop (#ptPlekBtn) | ⏮ ▶ tempo | Focus · Lus · ✏️ · ⛶ · ⋯ Meer.
   - Oefenblok-knop → #ixBlk: Hele stuk, maat … – …, aanwijzen, bewaren en de lijst met blokken (#ptPlekBox).
   - ⋯ Meer → #ixMeer: zoom, 💬, 🎬, meescrollen, printen, uitleg, instellingen (.ptright).
   - Blokbalk (#ptStrip): ‹ › vorige/volgende blok, ✗ Te snel en ✓ Gelukt als duidelijke knoppen.
   - Telefoon (≤ 700 px): #ptDock onderaan met ▶, tempo en ✗ ✓, binnen duimbereik; blijft staan tijdens het spelen. */
(function(){
  const v = $('ptView'), bar = v && v.querySelector('.ptone'); if (!bar) return;
  const mk = (tag, cls, id, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (id) e.id = id; if (html != null) e.innerHTML = html; return e; };
  const el = {}, g = id => el[id] || (el[id] = $(id)), lab = id => g(id).closest('label');
  // verwijzingen vooraf ophalen: tijdens het verplaatsen staan knoppen even los van de pagina
  ['ptAll', 'ptSelBtn', 'ptPasNew', 'ptPlekBox', 'ptFsBtn', 'ptAnnBtn', 'ptPlekBtn', 'ptSelHint', 'ptPasName', 'ptRound', 'ptStrip', 'ptTooFast', 'ptOk'].forEach(g);
  const play = mk('span', 'ixplay', 'ixPlay'), tools = mk('span', 'ixtools');
  const right = bar.querySelector('.ptright'), zoom = bar.querySelector('.ptzoom'), blk = bar.querySelector('.ptblk');
  play.append(g('ptBegin'), g('ptPlay'), bar.querySelector('.pttempo'));
  // oefenblok
  const pop = mk('div', 'ixpop', 'ixBlk'); pop.hidden = true;
  const r1 = mk('div', 'ixrow'); r1.append(g('ptAll'), blk);
  const r2 = mk('div', 'ixrow'); r2.append(g('ptSelBtn'), g('ptPasNew'));
  g('ptPasNew').textContent = '＋ Bewaar als blok'; g('ptSelBtn').textContent = '⬚ Aanwijzen in de noten';
  ['ptPasNew', 'ptSelBtn'].forEach(i => g(i).classList.remove('ptic'));
  pop.append(r1, r2, g('ptPlekBox'));
  // meer
  const meer = mk('div', 'ixpop', 'ixMeer'); meer.hidden = true;
  const fs = g('ptFsBtn'), meerBtn = mk('button', 'ptsmall ptic', 'ixMeerBtn', '⋯');
  meerBtn.title = 'Meer: zoom, opnames, printen, instellingen'; meerBtn.setAttribute('aria-expanded', 'false');
  tools.append(lab('ptFocus'), lab('ptLoop'), g('ptAnnBtn'), fs, meerBtn);
  meer.append(zoom, right);
  // regel onder de balk: aanwijzen en naam geven (de menu's zijn dan dicht)
  const sub = mk('div', 'ixsub', 'ixSub'), stop = mk('button', 'ptsmall', 'ptSelStop', 'Stoppen'); stop.hidden = true;
  stop.onclick = () => ptSelCancel();
  sub.append(g('ptSelHint'), stop, g('ptPasName'));
  bar.querySelectorAll('.ptsep, .ptgap').forEach(e => e.remove());
  bar.append(g('ptPlekBtn'), g('ptRound'), play, tools, pop, meer);
  bar.after(sub);
  // blokbalk
  const okBox = mk('span', 'ixok'), row = g('ptStrip').querySelector('.ptsrow');
  okBox.append(g('ptTooFast'), g('ptOk')); row.append(okBox);
  const nav = mk('span', 'ixnav', 'ixNav', '<button data-d="-1" title="Vorige blok">‹</button><button data-d="1" title="Volgende blok">›</button>');
  row.prepend(nav);
  nav.onclick = e => { const b = e.target.closest('button'); if (!b) return; b.blur();
    const L = ptBlkSorted(), c = ptPasCur(), k = c ? L.findIndex(p => p.id === c.id) + +b.dataset.d : 0; if (L[k]) ptPasLoad(L[k].id); };
  const dock = mk('div', 'ptdock', 'ptDock'); v.querySelector('.ptplayer').append(dock);

  /* menu's open en dicht */
  const setBlk = on => { ptBlkOpen = on; pop.hidden = !on; ptBlkUI(); g('ptPlekBtn').setAttribute('aria-expanded', on); };
  const setMeer = on => { meer.hidden = !on; meerBtn.classList.toggle('on', on); meerBtn.setAttribute('aria-expanded', on); };
  const shut = () => { if (!pop.hidden) setBlk(false); if (!meer.hidden) setMeer(false); };
  g('ptPlekBtn')._init = false; ptBlkInit();
  document.addEventListener('DOMContentLoaded', () => { g('ptPlekBtn').onclick = e => { e.currentTarget.blur(); const on = pop.hidden; shut(); setBlk(on); }; });
  meerBtn.onclick = e => { e.currentTarget.blur(); const on = meer.hidden; shut(); setMeer(on); };
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.ixpop, #ptPlekBtn, #ixMeerBtn, .ptemopop')) shut(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && (!pop.hidden || !meer.hidden) && !e.target.closest('.ptblkedit')){ e.preventDefault(); e.stopImmediatePropagation(); shut(); } }, true);
  pop.addEventListener('click', e => { if (e.target.closest('#ptAll, #ptSelBtn, #ptPasNew, .ptplekgo, .ptblknew')) setTimeout(shut, 0); });
  right.addEventListener('click', e => { const b = e.target.closest('button'); if (b && b.id !== 'ptFollowBtn') setTimeout(shut, 0); });
  const play0 = ptPlay; ptPlay = function(){ shut(); return play0.apply(this, arguments); };

  /* telefoon: speelknoppen onderaan */
  const mq = matchMedia('(max-width:700px)');
  const place = () => {
    if (mq.matches){ dock.append(play, okBox); right.prepend(g('ptAnnBtn'), fs); }
    else { bar.insertBefore(play, tools); row.append(okBox); tools.insertBefore(g('ptAnnBtn'), meerBtn); tools.insertBefore(fs, meerBtn); }
    v.classList.toggle('ix-dock', mq.matches);
  };
  mq.addEventListener('change', place); place();
  const ui0 = ptPasUI;
  ptPasUI = function(){
    ui0.apply(this, arguments); const c = ptPasCur(); okBox.hidden = !c;
    if (c){ const L = ptBlkSorted(), k = L.findIndex(p => p.id === c.id), b = nav.children; b[0].disabled = k <= 0; b[1].disabled = k >= L.length - 1; }
  };

  /* Repertoire: zoekveld naast "Stuk toevoegen" */
  const z = mk('input', 'ixzoek', 'ixZoek'); z.type = 'search'; z.placeholder = 'Zoek een stuk, componist of blok'; z.setAttribute('aria-label', z.placeholder);
  let zt = 0; z.oninput = () => { clearTimeout(zt); zt = setTimeout(() => { ptLibQ = z.value; ptRenderList(); }, 120); };
  z.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape'){ z.value = ptLibQ = ''; z.blur(); ptRenderList(); } });
  v.querySelector('.ptlibhead').prepend(z);
  const w = v.querySelector('.ptlibbox > .ptwhere');
  if (w){ const d = mk('details', 'ixwaar', '', '<summary>Waar vind ik bladmuziek voor de app?</summary>'); w.replaceWith(d); d.append(w); }
})();
