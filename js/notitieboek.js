/* ================= 📔 Notitieboek (#notities, #nbView; js/notitieboek.js, css/notitieboek.css, prefix nb) — v1.34, 26-12-2026 =================
   Wens Julian: "een algemeen blad, beetje hetzelfde als Word, met afbeeldingen". Ook als zijblad naast Repertoire en de bladmuziek (v1.35). Los van het 📓 Logboek (korte regels na het oefenen).
   - Bladen = {id, titel, html, made, upd (ms)} in een eigen IndexedDB 'notitieboek' (niet localStorage: afbeeldingen zijn te groot).
     Afbeeldingen staan als data-URL in html, verkleind tot max 1400 px.
   - Back-up en synchronisatie: veld 'notities' in het pakket (instellingen.js, sync.js). Ontbreekt dat veld (oudere back-up), dan
     blijven de bladen staan.
   - Opslaan: 500 ms na de laatste wijziging, en meteen bij wegklikken of van pagina wisselen (nbFlush).
   - Alles wat binnenkomt (plakken, opslag) gaat door nbClean: alleen een vaste lijst tags en stijlen. */
const NbDB = (function(){
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('notitieboek', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('bladen', { keyPath:'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = (mode, fn) => open().then(db => new Promise((res, rej) => {
    const t = db.transaction('bladen', mode), q = fn(t.objectStore('bladen'));
    t.oncomplete = () => res(q ? q.result : undefined); t.onerror = t.onabort = () => rej(t.error);
  }));
  return { all:() => tx('readonly', s => s.getAll()), put:o => tx('readwrite', s => s.put(o)), del:id => tx('readwrite', s => s.delete(id)),
    replaceAll:L => tx('readwrite', s => { s.clear(); L.forEach(o => s.put(o)); return null; }) };
})();

let nbL = [], nbCur = null, nbT = 0, nbVuil = false, nbImg = null, nbKlaar = false, nbQ = '';
const nbHL = 'rgba(163, 135, 251, 0.38)';
const nbTxt = h => { const d = new DOMParser().parseFromString(h || '', 'text/html'); d.querySelectorAll('p,div,li,h1,h2,h3,blockquote,br,td').forEach(e => e.after(' ')); return d.body.textContent.replace(/\s+/g, ' ').trim(); };
const nbNaam = b => (b.titel || '').trim() || nbTxt(b.html).slice(0, 40) || 'Naamloos blad';

/* ---------- waar staat het boek? ----------
   Eén boek (.nbraam), twee plekken: de eigen pagina #nbView, of het zijblad #nbSide naast Repertoire en de bladmuziek (v1.35).
   Openen verplaatst hetzelfde element, zodat tekst, cursor en opslaan overal gelijk werken. */
let nbZij = false;
const nbSmal = () => nbZij || innerWidth <= 800;
const nbActief = () => nbZij || view === 'notities';

/* ---------- opschonen ---------- */
const NB_TAGS = new Set('P DIV BR H1 H2 H3 B STRONG I EM U S STRIKE DEL MARK UL OL LI BLOCKQUOTE HR IMG A SPAN CODE PRE SUB SUP TABLE TBODY THEAD TR TD TH'.split(' '));
const NB_WEG = new Set('SCRIPT STYLE TITLE META LINK HEAD IFRAME OBJECT EMBED SVG MATH FORM INPUT BUTTON SELECT TEXTAREA NOSCRIPT TEMPLATE VIDEO AUDIO CANVAS'.split(' '));
const NB_SRC = /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i;
function nbClean(html, plak){   // plak = van buiten: kleuren en achtergronden weg (anders zwarte tekst op zwart)
  const d = new DOMParser().parseFromString(html || '', 'text/html'); let mis = 0;
  (function loop(n){
    [...n.childNodes].forEach(c => {
      if (c.nodeType === 3) return;
      if (c.nodeType !== 1 || NB_WEG.has(c.nodeName.toUpperCase())){ c.remove(); return; }
      loop(c);
      if (!NB_TAGS.has(c.nodeName)){ c.replaceWith(...c.childNodes); return; }
      const st = c.style, a = {}, css = [];
      if (c.nodeName === 'IMG'){
        const src = c.getAttribute('src') || ''; if (!NB_SRC.test(src)){ mis++; c.remove(); return; }
        a.src = src; a.alt = (c.getAttribute('alt') || '').slice(0, 200);
        if (/^\d+(\.\d+)?%$/.test(st.width)) css.push('width:' + st.width);
      }
      if (c.nodeName === 'A' && /^(https?:|mailto:)/i.test(c.getAttribute('href') || '')){ a.href = c.getAttribute('href'); a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      if (/^(center|right|left)$/.test(st.textAlign)) css.push('text-align:' + st.textAlign);
      if (plak){ if (/^(bold|[6-9]00)$/.test(st.fontWeight) && c.nodeName === 'SPAN') css.push('font-weight:700'); if (st.fontStyle === 'italic' && c.nodeName === 'SPAN') css.push('font-style:italic'); }
      else { if (st.backgroundColor && st.backgroundColor !== 'transparent') css.push('background-color:' + nbHL); if (st.fontWeight) css.push('font-weight:' + (/^(bold|[6-9]00)$/.test(st.fontWeight) ? 700 : 400)); if (st.fontStyle === 'italic') css.push('font-style:italic'); if (/underline|line-through/.test(st.textDecoration)) css.push('text-decoration:' + (/line-through/.test(st.textDecoration) ? 'line-through' : 'underline')); }
      const cls = [...c.classList].filter(x => /^nb(ck|on|L|R)$/.test(x));
      [...c.attributes].forEach(x => c.removeAttribute(x.name));
      Object.entries(a).forEach(([k, v]) => c.setAttribute(k, v)); if (css.length) c.setAttribute('style', css.join(';')); if (cls.length) c.className = cls.join(' ');
    });
  })(d.body);
  return { html:d.body.innerHTML, mis };
}

/* ---------- opslaan ---------- */
let nbMeldTot = 0, nbMeldT = 0;   // een foutmelding blijft 6 s staan, ook als er intussen opgeslagen wordt
function nbStatus(t, bad){
  const e = $('nbStat'); if (!e) return;
  if (!bad && Date.now() < nbMeldTot){ clearTimeout(nbMeldT); nbMeldT = setTimeout(() => nbStatus(nbVuil ? 'Bezig…' : 'Opgeslagen'), nbMeldTot - Date.now() + 20); return; }
  if (bad) nbMeldTot = Date.now() + 6000;
  e.textContent = t; e.classList.toggle('bad', !!bad);
}
function nbWijzig(){ if (!nbCur) return; nbVuil = true; nbStatus('Bezig…'); clearTimeout(nbT); nbT = setTimeout(nbFlush, 500); }
function nbFlush(){
  clearTimeout(nbT); if (!nbVuil || !nbCur) return Promise.resolve(); nbVuil = false;
  const b = nbCur; b.titel = $('nbTitel').value.trim(); b.html = nbClean($('nbBlad').innerHTML).html; b.upd = Date.now();
  nbLijst();
  return NbDB.put(b).then(() => { if (!nbVuil) nbStatus('Opgeslagen'); }).catch(() => { nbVuil = true; nbStatus('Opslaan lukt niet. Kopieer je tekst voor de zekerheid.', true); });
}

/* ---------- lijst ---------- */
function nbLijst(){
  const q = nbQ.trim().toLowerCase(), L = nbL.slice().sort((a, b) => b.upd - a.upd).filter(b => !q || (b.titel + ' ' + nbTxt(b.html)).toLowerCase().includes(q));
  $('nbLijst').innerHTML = L.map(b => `<button class="nbrij${b === nbCur ? ' on' : ''}" data-id="${b.id}"><b data-noicon>${ptEsc(nbNaam(b))}</b><small>${new Date(b.upd).toLocaleDateString('nl-NL', { day:'numeric', month:'short' })}${/<img/i.test(b.html) ? ' · met afbeelding' : ''}</small></button>`).join('') || '<p class="muted">' + (q ? 'Niets gevonden.' : 'Nog geen bladen.') + '</p>';
}
async function nbOpen(id, focus){
  if (nbVuil) await nbFlush(); nbImgUit(); nbCur = nbL.find(b => b.id === id) || null;
  $('nbView').classList.toggle('nbopen', !!nbCur); $('nbLeeg').hidden = !!nbCur; $('nbVel').hidden = !nbCur;
  if (nbCur){
    $('nbTitel').value = nbCur.titel; $('nbBlad').innerHTML = nbClean(nbCur.html).html || '<p><br></p>'; nbStatus('Opgeslagen');
    const d = $('nbDel'); d.classList.remove('arm'); d.textContent = 'Blad verwijderen';
    if (focus) (nbCur.titel ? $('nbBlad') : $('nbTitel')).focus(); if (nbZij) $('nbSideIn').scrollTop = 0; else window.scrollTo(0, 0);
    try { localStorage.setItem('notitieboek-laatst', id); } catch(e){}
  }
  nbLijst();
}
async function nbNieuw(){
  if (nbVuil) await nbFlush();
  const b = { id:'b' + Date.now().toString(36), titel:'', html:'', made:Date.now(), upd:Date.now() };
  if (nbZij && ptCur){ b.stuk = ptCur.id; b.titel = ptNm(ptCur); }   // nieuw blad naast een stuk hoort bij dat stuk
  nbL.push(b); nbQ = $('nbZoek').value = '';
  const o = nbOpen(b.id, true);   // eerst openen (meteen kunnen typen), dan pas bewaren
  NbDB.put(b).catch(() => {});
  await o;
}

/* ---------- afbeeldingen ---------- */
function nbKlein(file){   // → data-URL, max 1400 px
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), i = new Image();
    i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('beeld')); };
    i.onload = () => {
      const f = Math.min(1, 1400 / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(i.naturalWidth * f)); c.height = Math.max(1, Math.round(i.naturalHeight * f));
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(i, 0, 0, c.width, c.height);
      let d = c.toDataURL('image/webp', .82);
      if (!d.startsWith('data:image/webp')){ x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); d = c.toDataURL('image/jpeg', .84); }
      URL.revokeObjectURL(u); res({ d, w:c.width });
    };
    i.src = u;
  });
}
let nbSel = null;   // laatste cursorplek in het blad (de bestandskiezer haalt de focus weg)
function nbHerstel(){ const e = $('nbBlad'); e.focus({ preventScroll:true }); const s = getSelection(); if (nbSel && e.contains(nbSel.startContainer)){ s.removeAllRanges(); s.addRange(nbSel); } else { s.selectAllChildren(e); s.collapseToEnd(); } }
async function nbBeelden(files){
  const F = [...files].filter(f => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name)); if (!F.length) return;
  const blad = nbCur; let mis = 0; nbStatus('Afbeelding toevoegen…');
  for (const f of F){
    try {
      const { d, w } = await nbKlein(f); if (nbCur !== blad) return;
      const br = Math.min(100, Math.max(20, Math.round(w / Math.max(300, $('nbBlad').clientWidth) * 100)));
      nbHerstel(); document.execCommand('insertHTML', false, `<img src="${d}" alt="" style="width:${br}%">`); nbOnthoud();
    } catch(e){ mis++; }
  }
  nbWijzig(); if (mis) nbStatus(mis === 1 ? 'Een afbeelding kon niet gelezen worden.' : mis + ' afbeeldingen konden niet gelezen worden.', true);
}
function nbImgPlek(){ if (!nbImg) return; if (!nbImg.isConnected) return nbImgUit();
  const r = nbImg.getBoundingClientRect(), w = $('nbWrap').getBoundingClientRect(), k = $('nbKader'); Object.assign(k.style, { left:r.left - w.left + 'px', top:r.top - w.top + 'px', width:r.width + 'px', height:r.height + 'px' });
  // werkbalkje boven de afbeelding, of erin als het anders achter de opmaakbalk verdwijnt
  const bar = k.querySelector('.nbimgbar');
  bar.style.left = Math.min(0, w.width - bar.offsetWidth - (r.left - w.left)) + 'px';   // niet buiten het blad
  if (innerWidth > 800) bar.style.top = Math.min(Math.max(-52, $('nbBalk').getBoundingClientRect().bottom + 8 - r.top), Math.max(-52, r.height - 50)) + 'px'; }
function nbImgAan(i){ nbImg = i; $('nbKader').hidden = false; nbImgPlek(); }
function nbImgUit(){ nbImg = null; const k = $('nbKader'); if (k) k.hidden = true; }
function nbImgDoe(a){
  const i = nbImg; if (!i) return;
  if (a === 'weg'){ i.remove(); nbImgUit(); nbWijzig(); return; }
  if (/^\d+$/.test(a)) i.style.width = a + '%';
  else { i.classList.remove('nbL', 'nbR'); if (a !== 'mid'){ i.classList.add(a); if (parseFloat(i.style.width || 100) > 60) i.style.width = '45%'; } }
  if (!i.className) i.removeAttribute('class');
  requestAnimationFrame(nbImgPlek); nbWijzig();
}

/* ---------- opmaak ---------- */
function nbOnthoud(){ const s = getSelection(); if (s.rangeCount && $('nbBlad').contains(s.anchorNode)) nbSel = s.getRangeAt(0).cloneRange(); }
const nbIn = sel => { const s = getSelection(); let n = s.anchorNode; if (!n || !$('nbBlad').contains(n)) return null; if (n.nodeType === 3) n = n.parentElement; const e = n.closest(sel); return e && $('nbBlad').contains(e) ? e : null; };
function nbDoe(c){
  nbHerstel(); const x = (k, v) => document.execCommand(k, false, v);
  if (c === 'hl'){ x('styleWithCSS', true); x('hiliteColor', nbIn('[style*="background-color"]') ? 'transparent' : nbHL); x('styleWithCSS', false); }
  else if (c === 'ck'){
    const u = nbIn('ul');
    if (u && u.classList.contains('nbck')) x('insertUnorderedList');   // alleen deze regel eruit; de rest blijft een afvinklijst
    else { if (!u) x('insertUnorderedList'); const n = nbIn('ul'); if (n) n.classList.add('nbck'); }
  }
  else if (c === 'ul'){ const u = nbIn('ul.nbck'); if (u) u.classList.remove('nbck'); else x('insertUnorderedList'); }
  else x({ b:'bold', i:'italic', u:'underline', s:'strikeThrough', ol:'insertOrderedList', l:'justifyLeft', c:'justifyCenter', undo:'undo', redo:'redo', hr:'insertHorizontalRule' }[c]);
  nbOnthoud(); nbKnoppen(); nbWijzig(); nbImgPlek();
}
function nbKnoppen(){
  if (!$('nbBlad').contains(getSelection().anchorNode)) return;
  const q = k => { try { return document.queryCommandState(k); } catch(e){ return false; } }, ck = !!nbIn('ul.nbck');
  const on = { b:q('bold'), i:q('italic'), u:q('underline'), s:q('strikeThrough'), ul:!ck && !!nbIn('ul'), ck, ol:!!nbIn('ol'), c:q('justifyCenter'), hl:!!nbIn('[style*="background-color"]') };
  document.querySelectorAll('#nbBalk [data-c]').forEach(b => b.classList.toggle('on', !!on[b.dataset.c]));
  const h = nbIn('h1,h2,h3,blockquote'); $('nbStijl').value = h ? h.nodeName : 'P';
}

/* ---------- pagina ---------- */
function nbKopH(){ const h = document.querySelector('body > header, header'), r = h && h.getBoundingClientRect(); $('nbView').style.setProperty('--nbtop', (r && /sticky|fixed/.test(getComputedStyle(h).position) ? Math.round(r.height) : 0) + 'px'); }
async function nbOnRoute(){
  if (nbZij && view !== 'partituren') nbZijblad(false);
  if (!nbActief()){ if (nbKlaar) { nbFlush(); nbImgUit(); } return; }
  if (nbZij) return;
  if (!nbKlaar) nbInit();
  nbKopH();
  if (nbCur) return;
  if (!(await nbLaad())) return;
  nbStart();
}
async function nbLaad(){
  try { nbL = ((await NbDB.all()) || []).filter(b => b && b.id); } catch(e){ $('nbLeeg').hidden = false; $('nbLeeg').textContent = 'Notities bewaren lukt niet in deze browser.'; return false; }
  return true;
}
function nbStart(){
  let l = null; try { l = localStorage.getItem('notitieboek-laatst'); } catch(e){}
  if (!nbSmal() && nbL.length) nbOpen(nbL.some(b => b.id === l) ? l : nbL.slice().sort((a, b) => b.upd - a.upd)[0].id);
  else { $('nbLeeg').hidden = nbL.length > 0; $('nbVel').hidden = true; nbLijst(); }
}
function nbInit(){
  nbKlaar = true; const v = $('nbView'), k = (c, l, t) => `<button data-c="${c}" title="${t}" aria-label="${t}">${l}</button>`;
  const S = p => `<svg viewBox="0 0 24 24" class="ico" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${p}"/></svg>`;
  v.innerHTML = `<div class="nbraam"><aside class="nbzij"><div class="nbkop"><h2>Notitieboek</h2><button id="nbNieuw" class="primary">＋ Nieuw blad</button></div>
      <input id="nbZoek" type="search" placeholder="Zoeken in je notities" aria-label="Zoeken in je notities"><div id="nbLijst" class="nblijst"></div></aside>
    <section class="nbhoofd"><div id="nbLeeg" class="nbleeg" hidden><b>Een leeg schrift voor alles rond muziek</b><p>Schrijf vrij, maak kopjes en lijstjes, en plak of sleep er afbeeldingen in.</p><button class="primary" id="nbEerste">Eerste blad maken</button></div>
      <div id="nbVel" hidden><div id="nbBalk" class="nbbalk" role="toolbar" aria-label="Opmaak"><button id="nbTerug" title="Alle bladen" aria-label="Alle bladen">←</button>
        <select id="nbStijl" aria-label="Tekststijl"><option value="P">Tekst</option><option value="H1">Grote kop</option><option value="H2">Kop</option><option value="H3">Kleine kop</option><option value="BLOCKQUOTE">Citaat</option></select>
        <span>${k('b', '<b>B</b>', 'Vet (Ctrl+B)')}${k('i', '<i>I</i>', 'Cursief (Ctrl+I)')}${k('u', '<u>U</u>', 'Onderstrepen (Ctrl+U)')}${k('s', '<s>S</s>', 'Doorhalen')}${k('hl', '<mark>A</mark>', 'Markeren')}</span>
        <span>${k('ul', S('M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01'), 'Opsomming')}${k('ol', S('M10 6h10M10 12h10M10 18h10M4 5l1.5-1v5M4 14.5c.5-1 2.5-1 2.5.3 0 1-2.5 1.700-2.500 3.200H6.500'), 'Genummerde lijst')}${k('ck', S('M3 6l1.500 1.500L7 5M3 16l1.500 1.500L7 15M11 6.500h9M11 16.500h9'), 'Afvinklijst')}${k('c', S('M4 6h16M7 12h10M5 18h14'), 'Midden')}${k('l', S('M4 6h16M4 12h10M4 18h14'), 'Links')}${k('hr', S('M4 12h16'), 'Lijn')}</span>
        <button id="nbBeeld" class="nbbeeld" title="Afbeelding toevoegen (of plakken met Ctrl+V)">${S('M4 5h16v14H4zM4 16l5-5 4 4 2.500-2.500L20 17M15.500 9h.01')} Afbeelding</button><input type="file" id="nbFile" accept="image/*" multiple hidden>
        <span>${k('undo', S('M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'), 'Ongedaan maken (Ctrl+Z)')}${k('redo', S('M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3'), 'Opnieuw (Ctrl+Y)')}</span></div>
      <article class="nbpapier"><input id="nbTitel" maxlength="120" placeholder="Titel" aria-label="Titel"><div id="nbWrap" class="nbwrap"><div id="nbBlad" class="nbblad" contenteditable="true" data-noicon role="textbox" aria-multiline="true" aria-label="Blad" data-leeg="Begin met typen, of plak een afbeelding"></div>
        <div id="nbKader" class="nbkader" hidden><div class="nbimgbar"><button data-i="25">Klein</button><button data-i="50">Half</button><button data-i="100">Vol</button><i></i><button data-i="nbL" title="Links, met tekst ernaast">Links</button><button data-i="mid" title="Op een eigen regel">Los</button><button data-i="nbR" title="Rechts, met tekst ernaast">Rechts</button><i></i><button data-i="weg">Weg</button></div><span class="nbgreep" title="Sleep om groter of kleiner te maken"></span></div></div></article>
      <div class="nbvoet"><span id="nbStat" role="status"></span><button id="nbPrint">Printen of PDF</button><button id="nbDel">Blad verwijderen</button></div></div></section></div>`;
  const blad = $('nbBlad');
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch(e){}
  $('nbNieuw').onclick = $('nbEerste').onclick = nbNieuw;
  $('nbZoek').oninput = () => { nbQ = $('nbZoek').value; nbLijst(); };
  $('nbLijst').onclick = e => { const b = e.target.closest('[data-id]'); if (b) nbOpen(b.dataset.id); };
  $('nbTerug').onclick = async () => { await nbFlush(); await nbOpen(null); $('nbLeeg').hidden = nbL.length > 0; };
  $('nbTitel').oninput = nbWijzig; $('nbTitel').onkeydown = e => { if (e.key === 'Enter'){ e.preventDefault(); nbSel = null; blad.focus(); } };
  const balk = $('nbBalk');
  balk.addEventListener('mousedown', e => { if (e.target.closest('[data-c]')) e.preventDefault(); });   // selectie in het blad houden
  balk.addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (b) nbDoe(b.dataset.c); });
  $('nbStijl').onchange = () => { const s = $('nbStijl').value; nbHerstel(); if (nbIn('blockquote') && s !== 'BLOCKQUOTE') document.execCommand('outdent'); document.execCommand('formatBlock', false, s); nbOnthoud(); nbWijzig(); };
  $('nbBeeld').onclick = () => $('nbFile').click();
  $('nbFile').onchange = async e => { const F = [...e.target.files]; e.target.value = ''; await nbBeelden(F); };
  document.addEventListener('selectionchange', () => { if (nbActief() && nbCur && blad.contains(getSelection().anchorNode)){ nbOnthoud(); nbKnoppen(); } });
  blad.addEventListener('input', () => { if (!blad.firstChild) blad.innerHTML = '<p><br></p>'; nbWijzig(); nbImgPlek(); });
  blad.addEventListener('paste', e => {
    e.preventDefault(); const c = e.clipboardData, F = [...c.files].filter(f => f.type.startsWith('image/')), h = c.getData('text/html'), t = c.getData('text/plain');
    if (F.length && !t.trim()){ nbBeelden(F); return; }
    if (h){ const r = nbClean(h, true); document.execCommand('insertHTML', false, r.html); nbWijzig(); if (r.mis) setTimeout(() => nbStatus((r.mis === 1 ? 'Eén afbeelding kwam niet mee.' : r.mis + ' afbeeldingen kwamen niet mee.') + ' Kopieer die apart, of voeg ze toe als bestand.', true), 900); }
    else document.execCommand('insertText', false, t);
  });
  blad.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')){ e.preventDefault(); v.classList.add('nbsleep'); } });
  blad.addEventListener('dragleave', () => v.classList.remove('nbsleep'));
  blad.addEventListener('drop', e => {
    v.classList.remove('nbsleep'); if (!e.dataTransfer.files.length) { if (!nbImg) e.preventDefault(); return; }
    e.preventDefault(); let r = null;
    if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(e.clientX, e.clientY); else if (document.caretPositionFromPoint){ const p = document.caretPositionFromPoint(e.clientX, e.clientY); if (p){ r = document.createRange(); r.setStart(p.offsetNode, p.offset); } }
    if (r && blad.contains(r.startContainer)) nbSel = r; nbBeelden(e.dataTransfer.files);
  });
  blad.addEventListener('dragstart', e => { if (e.target.nodeName === 'IMG') e.preventDefault(); });
  blad.addEventListener('click', e => {
    if (e.target.nodeName === 'IMG') return nbImgAan(e.target); nbImgUit();
    const a = e.target.closest('a[href]'); if (a && (e.ctrlKey || e.metaKey)){ window.open(a.href, '_blank', 'noopener'); return; }
    const li = e.target.closest('ul.nbck > li'); if (li && e.clientX < li.getBoundingClientRect().left + 2){ li.classList.toggle('nbon'); nbWijzig(); }
  });
  blad.addEventListener('keydown', e => {
    if (nbImg && (e.key === 'Delete' || e.key === 'Backspace')){ e.preventDefault(); nbImgDoe('weg'); return; }
    if (nbImg) nbImgUit();
    if (e.key === 'Tab' && nbIn('li')){ e.preventDefault(); document.execCommand(e.shiftKey ? 'outdent' : 'indent'); }
    if (e.key === 'Enter' && !e.shiftKey) setTimeout(() => { const li = nbIn('ul.nbck > li'); if (li && !li.textContent.trim()) li.classList.remove('nbon'); if (li && !li.className) li.removeAttribute('class'); }, 0);
  });
  $('nbKader').addEventListener('mousedown', e => e.preventDefault());
  $('nbKader').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) nbImgDoe(b.dataset.i); });
  const g = v.querySelector('.nbgreep');
  g.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation(); if (!nbImg) return; g.setPointerCapture(e.pointerId);
    const x0 = e.clientX, w0 = nbImg.getBoundingClientRect().width, W = nbImg.parentElement.getBoundingClientRect().width;
    const mv = ev => { if (nbImg){ nbImg.style.width = Math.max(8, Math.min(100, Math.round((w0 + ev.clientX - x0) / W * 100))) + '%'; nbImgPlek(); } };
    const up = () => { g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); nbWijzig(); };
    g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  });
  document.addEventListener('pointerdown', e => { if (nbImg && !e.target.closest('#nbKader') && e.target !== nbImg) nbImgUit(); });
  addEventListener('resize', () => { nbKopH(); nbImgPlek(); }); addEventListener('scroll', nbImgPlek, { passive:true });
  $('nbDel').onclick = async () => {
    const d = $('nbDel'); if (!d.classList.contains('arm')){ d.classList.add('arm'); d.textContent = 'Zeker? Tik nog eens'; setTimeout(() => { d.classList.remove('arm'); d.textContent = 'Blad verwijderen'; }, 4000); return; }
    const b = nbCur; clearTimeout(nbT); nbVuil = false;
    try { await NbDB.del(b.id); } catch(e){ return nbStatus('Verwijderen lukt niet.', true); }
    nbL = nbL.filter(x => x !== b); nbCur = null; nbOpen(null);
  };
  $('nbPrint').onclick = () => { nbImgUit(); nbFlush(); document.body.classList.add('nbprinting'); const uit = () => document.body.classList.remove('nbprinting'); addEventListener('afterprint', uit, { once:true }); window.print(); setTimeout(uit, 60000); };
}
/* ---------- zijblad naast Repertoire en de bladmuziek ----------
   Op een breed scherm schuiven de noten op (class nbzijopen op #ptView), zodat het blad niets bedekt; speelde het stuk, dan
   gaat het op dezelfde plek verder. Naast een stuk opent het blad dat bij dat stuk hoort (b.stuk). */
async function nbZijblad(on){
  const v = $('ptView'), side = $('nbSide'); if (on === undefined) on = !nbZij; if (on === nbZij) return;
  if (!nbKlaar) nbInit();
  await nbFlush(); nbImgUit(); nbZij = on; nbSel = null;
  const raam = document.querySelector('.nbraam');
  if (on){
    try { if (v.classList.contains('pnlopen')) Paneel.set('ptView', false); } catch(e){}
    if (v.classList.contains('pvopen')) pvOpen(false); if (v.classList.contains('poopen')) poOpen(false); if (v.classList.contains('lbopen')) lbOpen(false);
    $('nbSideIn').append(raam);
  } else $('nbView').append(raam);
  v.classList.toggle('nbzijopen', on); document.querySelectorAll('.nbknop').forEach(b => b.classList.toggle('on', on)); side.setAttribute('aria-hidden', !on);
  if (on){ if (await nbLaad()) nbBijStuk(); } else { nbCur = null; $('nbView').classList.remove('nbopen'); }
  nbNotenPassen();
}
function nbBijStuk(){   // het blad bij het open stuk, anders de lijst
  const b = ptCur && nbL.filter(x => x.stuk === ptCur.id).sort((a, b) => b.upd - a.upd)[0];
  if (b) return nbOpen(b.id);
  return nbOpen(null).then(() => { $('nbLeeg').hidden = nbL.length > 0; });
}
async function nbNotenPassen(){
  if (!ptCur || !ptSteps.length || ptFsOn || Math.abs($('ptSheet').clientWidth - ptW) < 40) return;
  const it = ptCur, was = !!ptRun; if (was) ptPause();
  await ptShowSheet();
  if (ptCur !== it) return;
  if (ptPausedAt != null){ if (was) ptPlay(true); else ptMarkAt(ptPausedAt, true); }
}
(function(){
  const v = $('ptView'), meer = $('ixMeerBtn'), right = v && v.querySelector('.ptright'); if (!meer || !right) return;
  const side = document.createElement('aside'); side.id = 'nbSide'; side.className = 'nbside'; side.setAttribute('aria-label', 'Notitieboek'); side.setAttribute('aria-hidden', 'true');
  side.innerHTML = '<div class="pvhead"><b>📔 Notitieboek</b><span class="pvscope"></span><button id="nbSideX" class="pvx" title="Sluiten (Esc)" aria-label="Sluiten">✕</button></div><div id="nbSideIn" class="nbsidein"></div>';
  v.append(side); $('nbSideX').onclick = () => nbZijblad(false);
  const knop = (id, cls, html) => { const b = document.createElement('button'); b.id = id; b.className = cls + ' nbknop'; b.innerHTML = html; b.title = 'Notitieboek ernaast openen'; b.onclick = () => { b.blur(); nbZijblad(); }; return b; };
  const sp = knop('nbBtn', 'ptsmall ptic', '📔'), mq = matchMedia('(max-width:700px)');
  const zet = () => { if (mq.matches) right.prepend(sp); else meer.before(sp); }; mq.addEventListener('change', zet); zet();
  $('lbLib').before(knop('nbLib', 'lblib', '📔 <span>Notities</span>'));
  // typen bedient de speler niet; Esc sluit eerst het zijblad
  side.addEventListener('keydown', e => { if (e.key === 'Escape'){ e.preventDefault(); if (nbImg) nbImgUit(); else nbZijblad(false); } if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) e.stopPropagation(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && nbZij && !ptFsOn && !side.contains(e.target)){ e.preventDefault(); e.stopImmediatePropagation(); nbZijblad(false); } }, true);
  $('nbSideIn').addEventListener('scroll', nbImgPlek, { passive:true });
  new MutationObserver(() => { const c = v.classList; if (nbZij && ['pnlopen', 'pvopen', 'poopen', 'lbopen'].some(x => c.contains(x))) nbZijblad(false); }).observe(v, { attributes:true, attributeFilter:['class'] });
  // ander stuk openen terwijl het zijblad open staat: het blad van dat stuk
  let laatst = null; const open0 = ptOpen;
  ptOpen = async function(){ const r = await open0.apply(this, arguments); if (nbZij && ptCur && ptCur.id !== laatst){ laatst = ptCur.id; await nbFlush(); if (nbL.some(b => b.stuk === ptCur.id) || !nbCur) nbBijStuk(); } return r; };
})();
// meteen bewaren bij wegklikken (staat vóór de luisteraar van sync.js, die dan het nieuwe blad meeneemt)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') nbFlush(); });
addEventListener('pagehide', nbFlush);
if (typeof view !== 'undefined' && view === 'notities') nbOnRoute();   // direct geopend via #notities
