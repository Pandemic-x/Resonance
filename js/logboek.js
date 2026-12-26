/* ================= 📓 Logboek (js/logboek.js, css/logboek.css, prefix lb) — v1.33, 26-12-2026 =================
   Wens Julian: een logboek / aantekeningenboek in Resonance. Bewust klein, dezelfde regels als op papier (viool-oefensysteem).
   - Zijvenster #lbBox in #ptView, te openen vanuit Repertoire (knop bovenaan) en de speler (⋯ → Logboek).
   - Twee soorten: 'oef' (goed, fout, morgen) en 'not' (vrije notitie, tekst in goed).
   - "Morgen eerst" van de laatste oefensessie staat als kaart #lbNu bovenaan Repertoire tot je op ✓ tikt.
   - Opslag: localStorage 'logboek' = [{id, d, soort, stuk (id of ''), naam, pas, waar, goed, fout, morgen, klaar}], dus vanzelf in back-up en sync.
     naam = titel op dat moment, zodat een regel leesbaar blijft als het stuk weg is. */
const LB_KEY = 'logboek';
let lbL = [], lbSoort = 'oef', lbEdit = null, lbAlles = false, lbQ = '';
const lbLoad = () => { try { const o = JSON.parse(localStorage.getItem(LB_KEY)); lbL = Array.isArray(o) ? o.filter(x => x && x.id) : []; } catch(e){ lbL = []; } };
const lbSave = () => { try { localStorage.setItem(LB_KEY, JSON.stringify(lbL)); return true; } catch(e){ return false; } };
lbLoad();
const lbSorted = () => lbL.map((e, i) => [e, i]).sort((a, b) => b[0].d.localeCompare(a[0].d) || b[1] - a[1]).map(x => x[0]);
const lbNaam = e => { const it = e.stuk && ptList.find(x => x.id === e.stuk); return it ? ptNm(it) : e.naam || 'Los'; };
const lbDag = d => { const n = ptDaysSince(d); if (n === 0) return 'Vandaag'; if (n === 1) return 'Gisteren'; return new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday:'short', day:'numeric', month:'short' }); };
function lbNext(stuk){ const e = lbSorted().find(x => x.soort === 'oef' && (!stuk || x.stuk === stuk)); return e && e.morgen && !e.klaar ? e : null; }
function lbTekst(L){   // leesbare tekst, om te plakken in een gesprek met Claude
  return L.slice().reverse().map(e => [e.d + ' · ' + lbNaam(e) + (e.waar ? ' · ' + e.waar : '')].concat(e.soort === 'not' ? ['Notitie: ' + e.goed] : [e.goed && 'Goed: ' + e.goed, e.fout && 'Fout: ' + e.fout, e.morgen && 'Morgen eerst: ' + e.morgen].filter(Boolean)).join('\n')).join('\n\n');
}
function lbMsg(t){ const m = $('lbMsg'); m.textContent = t || ''; }
function lbNuUI(){   // kaart in Repertoire
  const el = $('lbNu'); if (!el) return;
  const e = lbNext(); el.hidden = !e; if (!e) return;
  const it = ptList.find(x => x.id === e.stuk);
  el.innerHTML = `<div class="lbnutxt"><small>Nu eerst · ${ptEsc([lbNaam(e), e.waar].filter(Boolean).join(' · '))}</small><b data-noicon>${ptEsc(e.morgen)}</b></div><span class="lbnub">${it ? `<button class="ptsmall primary" data-open="${e.id}">Openen</button>` : ''}<button class="ptsmall" data-klaar="${e.id}">✓ Gedaan</button></span>`;
}
function lbList(){
  const cur = ptCur && !lbAlles ? ptCur.id : null, q = lbQ.trim().toLowerCase();
  return lbSorted().filter(e => (!cur || e.stuk === cur) && (!q || [lbNaam(e), e.waar, e.goed, e.fout, e.morgen].join(' ').toLowerCase().includes(q)));
}
function lbRender(){
  const L = lbList(), nx = lbNext(ptCur ? ptCur.id : null);
  $('lbScope').hidden = !ptCur; $('lbScope').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.a === '1') === lbAlles));
  $('lbVorig').hidden = !nx || !!lbEdit; $('lbVorig').innerHTML = nx ? '<small>Dit wilde je nu eerst doen</small><b data-noicon>' + ptEsc(nx.morgen) + '</b><button class="ptsmall" data-klaar="' + nx.id + '">✓ Gedaan</button>' : '';
  $('lbCopy').hidden = !L.length; $('lbZoek').hidden = lbL.length < 5;
  let dag = '';
  $('lbItems').innerHTML = L.length ? L.map(e => {
    const h = e.d !== dag ? '<div class="lbdag">' + lbDag(e.d) + '</div>' : ''; dag = e.d;
    const r = (k, v) => v ? `<div class="lbr"><span>${k}</span><p data-noicon>${ptEsc(v)}</p></div>` : '';
    return h + `<article class="lbitem" data-id="${e.id}"><div class="lbkop"><b>${ptEsc(lbNaam(e))}</b>${e.waar ? '<small>' + ptEsc(e.waar) + '</small>' : ''}<button class="pox" data-ed="${e.id}" title="Aanpassen">✎</button><button class="pox podel" data-del="${e.id}" title="Verwijderen (twee keer tikken)">🗑</button></div>`
      + (e.soort === 'not' ? `<p class="lbnot" data-noicon>${ptEsc(e.goed)}</p>` : r('Goed', e.goed) + r('Fout', e.fout) + r('Morgen', e.morgen)) + '</article>';
  }).join('') : '<p class="muted">' + (lbQ.trim() ? 'Niets gevonden.' : 'Nog niets geschreven. Eén zin per regel is genoeg.') + '</p>';
}
function lbForm(e){   // formulier vullen: e = bestaande regel, of leeg voor een nieuwe
  lbEdit = e ? e.id : null; if (e) lbSoort = e.soort;
  const p = ptCur && ptPasCur(), s = ptCur && ptCur.s;
  $('lbStuk').innerHTML = '<option value="">Los (toonladder, etude, iets anders)</option>' + ptList.map(it => `<option value="${it.id}">${ptEsc(ptNm(it))}</option>`).join('') + (e && e.stuk && !ptList.some(x => x.id === e.stuk) ? `<option value="${ptEsc(e.stuk)}">${ptEsc(e.naam)}</option>` : '');
  $('lbStuk').value = e ? e.stuk : ptCur ? ptCur.id : '';
  $('lbWaar').value = e ? e.waar || '' : p ? p.naam + ' · m. ' + p.from + '–' + p.to : s && (s.from > ptMinM() || s.to < ptMaxM()) ? 'm. ' + s.from + '–' + s.to : '';
  $('lbGoed').value = e ? e.goed || '' : ''; $('lbFout').value = e ? e.fout || '' : ''; $('lbMorgen').value = e ? e.morgen || '' : '';
  $('lbSaveBtn').textContent = e ? 'Wijziging opslaan' : 'Opslaan'; $('lbCancel').hidden = !e;
  lbSoortUI();
}
function lbSoortUI(){
  const n = lbSoort === 'not';
  $('lbSoort').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.s === lbSoort));
  $('lbBox').classList.toggle('lbnotitie', n);
  $('lbGoedL').textContent = n ? 'Notitie' : 'Goed'; $('lbGoed').rows = n ? 5 : 1;
  $('lbGoed').placeholder = n ? 'Schrijf wat je wilt onthouden' : 'Wat ging er goed?';
}
const lbDirty = () => ['lbGoed', 'lbFout', 'lbMorgen'].some(i => $(i).value.trim());
function lbStore(){
  const v = i => $(i).value.trim(), n = lbSoort === 'not';
  if (n ? !v('lbGoed') : !lbDirty()){ lbMsg('Schrijf eerst iets op.'); $('lbGoed').focus(); return; }
  const it = ptList.find(x => x.id === $('lbStuk').value), old = lbEdit && lbL.find(x => x.id === lbEdit), p = ptCur && ptPasCur();
  const e = old || { id:'l' + Date.now().toString(36), d:ptToday(), pas:it && p && ptCur.id === it.id ? p.id : '' };
  if (old && old.stuk !== $('lbStuk').value) e.pas = '';
  if (old && old.morgen !== v('lbMorgen')) e.klaar = 0;
  Object.assign(e, { soort:lbSoort, stuk:$('lbStuk').value, naam:it ? ptNm(it) : e.naam && $('lbStuk').value ? e.naam : 'Los', waar:v('lbWaar'), goed:v('lbGoed'), fout:n ? '' : v('lbFout'), morgen:n ? '' : v('lbMorgen') });
  if (!old) lbL.push(e);
  const ok = lbSave(); lbForm(); lbRender(); lbNuUI();
  lbMsg(ok ? '✓ Opgeslagen' : 'Opslaan lukt niet in deze browser.');
}
function lbOpen(on){
  const v = $('ptView'), is = v.classList.contains('lbopen'); if (on === undefined) on = !is; if (on === is) return;
  if (on){
    try { if (v.classList.contains('pnlopen')) Paneel.set('ptView', false); } catch(e){}
    if (v.classList.contains('pvopen')) pvOpen(false);
    if (v.classList.contains('poopen')) poOpen(false);
    lbLoad(); lbMsg(''); if (!lbDirty()) lbForm(); lbRender();
  }
  v.classList.toggle('lbopen', on); $('lbBtn').classList.toggle('on', on);
}
(function(){
  const v = $('ptView'), right = v && v.querySelector('.ptright'); if (!right) return;
  const mk = (t, c, id, h) => { const e = document.createElement(t); e.className = c; e.id = id; e.innerHTML = h; return e; };
  const btn = mk('button', 'ptsmall ptic', 'lbBtn', '📓'); btn.title = 'Logboek: wat ging goed, wat niet, wat eerst'; right.prepend(btn); btn.onclick = () => lbOpen();
  const lib = mk('button', 'lblib', 'lbLib', '📓 <span>Logboek</span>'); lib.title = 'Logboek'; v.querySelector('.ptlibhead .ptadd').before(lib); lib.onclick = () => lbOpen();
  const nu = mk('div', 'lbnu', 'lbNu', ''); nu.hidden = true; $('ptToday').before(nu);
  const box = mk('aside', 'pobox lbbox', 'lbBox', `<div class="pvhead"><b>📓 Logboek</b><span class="pvscope"></span><button id="lbClose" class="pvx" title="Sluiten (Esc)">✕</button></div>
    <div class="lbscroll"><div id="lbVorig" class="lbvorig" hidden></div>
    <div class="lbform"><div class="ptseg" id="lbSoort"><button data-s="oef">Oefensessie</button><button data-s="not">Notitie</button></div>
      <label><span>Stuk</span><select id="lbStuk"></select></label>
      <label><span>Waar</span><input id="lbWaar" maxlength="80" placeholder="bv. maat 4–5 (mag leeg)"></label>
      <label><span id="lbGoedL">Goed</span><textarea id="lbGoed" rows="1"></textarea></label>
      <label class="lboef"><span>Fout</span><textarea id="lbFout" rows="1" placeholder="Wat, en waar precies?"></textarea></label>
      <label class="lboef"><span>Morgen eerst</span><textarea id="lbMorgen" rows="1" placeholder="Eén ding"></textarea></label>
      <div class="lbbtns"><span id="lbMsg" class="muted" role="status"></span><button id="lbCancel" class="ptsmall" hidden>Annuleren</button><button id="lbSaveBtn" class="ptsmall primary">Opslaan</button></div></div>
    <div class="lbbar"><div class="ptseg" id="lbScope"><button data-a="0">Dit stuk</button><button data-a="1">Alles</button></div><input id="lbZoek" type="search" placeholder="Zoeken" aria-label="Zoeken in je logboek"><button id="lbCopy" class="ptsmall" title="Kopieert de laatste 7 dagen, om in een gesprek met Claude te plakken">Kopieer week</button></div>
    <div id="lbItems" class="lbitems"></div></div>`);
  v.appendChild(box);
  $('lbClose').onclick = () => lbOpen(false); $('lbSaveBtn').onclick = lbStore; $('lbCancel').onclick = () => { lbForm(); lbRender(); };
  $('lbSoort').onclick = e => { const b = e.target.closest('button'); if (b){ lbSoort = b.dataset.s; lbSoortUI(); } };
  $('lbScope').onclick = e => { const b = e.target.closest('button'); if (b){ lbAlles = b.dataset.a === '1'; lbRender(); } };
  $('lbZoek').oninput = () => { lbQ = $('lbZoek').value; lbRender(); };
  $('lbCopy').onclick = async () => {
    const L = lbList().filter(e => ptDaysSince(e.d) < 7); if (!L.length) return lbMsg('De laatste 7 dagen staat er niets.');
    const t = lbTekst(L); let ok = false;
    try { await navigator.clipboard.writeText(t); ok = true; } catch(e){
      const a = document.createElement('textarea'); a.value = t; box.append(a); a.select(); try { ok = document.execCommand('copy'); } catch(x){} a.remove(); }
    const b = $('lbCopy'); b.textContent = ok ? '✓ Gekopieerd' : 'Kopiëren lukt niet'; setTimeout(() => { b.textContent = 'Kopieer week'; }, 2500);
  };
  const klaar = id => { const e = lbL.find(x => x.id === id); if (e){ e.klaar = 1; lbSave(); lbNuUI(); lbRender(); } };
  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.klaar) klaar(b.dataset.klaar);
    else if (b.dataset.ed){ lbForm(lbL.find(x => x.id === b.dataset.ed)); lbRender(); box.querySelector('.lbscroll').scrollTop = 0; $('lbGoed').focus(); }
    else if (b.dataset.del){
      if (!b.classList.contains('arm')){ b.classList.add('arm'); b.textContent = 'Zeker?'; setTimeout(() => { if (b.isConnected){ b.classList.remove('arm'); b.textContent = '🗑'; } }, 4000); return; }
      lbL = lbL.filter(x => x.id !== b.dataset.del); lbSave(); if (lbEdit === b.dataset.del) lbForm(); lbRender(); lbNuUI();
    }
  });
  nu.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.klaar) return klaar(b.dataset.klaar);
    const x = lbL.find(y => y.id === b.dataset.open), it = x && ptList.find(y => y.id === x.stuk); if (it) ptOpen(it.id, (it.pas || []).some(p => p.id === x.pas) ? x.pas : undefined); };
  // typen in het logboek bedient de speler niet; Esc sluit alleen het venster
  box.addEventListener('keydown', e => { if (e.key === 'Escape'){ e.preventDefault(); lbOpen(false); } e.stopPropagation(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && v.classList.contains('lbopen') && !box.contains(e.target)){ e.preventDefault(); e.stopImmediatePropagation(); lbOpen(false); } }, true);
  // andere vensters open → logboek dicht; ander stuk → lijst en (leeg) formulier mee
  new MutationObserver(() => { const c = v.classList; if (c.contains('lbopen') && (c.contains('pnlopen') || c.contains('pvopen') || c.contains('poopen'))) lbOpen(false); }).observe(v, { attributes:true, attributeFilter:['class'] });
  const show0 = ptShow; ptShow = function(){ show0.apply(this, arguments); lbOpen(false); };
  const list0 = ptRenderList; ptRenderList = async function(){ await list0.apply(this, arguments); lbNuUI(); };
  if (typeof ptInited !== 'undefined' && ptInited && !ptCur) ptRenderList();
})();
