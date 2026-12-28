/* ================= Synchroniseren tussen apparaten (website én artifact) =================
   Inloggen met een e-mailcode (Supabase Auth). Na inloggen gaat hetzelfde pakket als de back-up
   (localStorage + Repertoire uit IndexedDB) naar de tabel sync_versies; per gebruiker blijven 10 versies.
   - Wijzigingen: localStorage-schrijfacties en PtDB.put/del/replaceAll zetten "vuil"; 30 s na de laatste
     wijziging (of als je de app wegklikt) wordt geüpload. Ongewijzigd (zelfde hash) = niets versturen.
   - Bij openen: staat er online een nieuwere versie (van een ander apparaat) en is hier sinds de vorige
     sync niets veranderd, dan wordt die opgehaald (en de pagina herladen). Allebei veranderd = vragen.
   - Vangnet: een pakket dat veel kleiner is dan het vorige wordt pas na bevestiging geüpload.
   - Vóór elke upload: heeft een ander apparaat intussen iets nieuwers opgeslagen, dan eerst kiezen (nooit stil overschrijven).
   - Twee opslagplekken met dezelfde vier functies (laatste/lijst/haal/bewaar):
     opslagSite  = Supabase, website, inloggen met e-mail;
     opslagClaude = de db van het artifact (v1.38), privé onder data/users/<id>, ingelogd via het Claude-account.
     De twee zijn los van elkaar: website en artifact delen geen gegevens (het artifact kan geen externe servers bereiken).
   Sleutels die niet meegaan: 'sb-…' (inlogsessie) en 'sync-…' (deze module). */
const Sync = (function(){
  const URL_ = 'https://suzymhbriqfpawppvnal.supabase.co';
  const KEY_ = 'sb_publishable_tI7mw7qO71Zs5o-1XLMHaQ_9c2ozF4i';
  const T = 'sync_versies';
  const META = 'sync-meta', PTD = 'sync-ptdirty';
  const skip = k => !k || k.startsWith('sb-') || k.startsWith('sync-');
  const ls = window.localStorage;

  // eenvoudige, snelle hash (FNV-1a 32 bit) van een tekst
  function hash(s){ let h = 0x811c9dc5; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + ':' + s.length; }
  function lsData(){
    const d = {};
    try { const ks = []; for (let i = 0; i < ls.length; i++){ const k = ls.key(i); if (!skip(k)) ks.push(k); } ks.sort().forEach(k => d[k] = ls.getItem(k)); } catch(e){}
    return d;   // vaste volgorde, zodat dezelfde inhoud dezelfde hash geeft
  }
  const lsHash = () => { const d = lsData(); return hash(JSON.stringify(Object.keys(d).sort().map(k => [k, d[k]]))); };
  const getMeta = () => { try { return JSON.parse(ls.getItem(META)) || null; } catch(e){ return null; } };
  const setMeta = m => { try { ls.setItem(META, JSON.stringify(m)); } catch(e){} };

  // vóór de rest van de app: was er sinds de vorige sync iets veranderd? (opstart-schrijfacties tellen dan nog niet mee)
  const meta0 = getMeta();
  const leegBegin = !Object.keys(lsData()).length;      // nog nooit gebruikt op dit apparaat
  let dirtyAtStart = !!meta0 && (meta0.ls !== lsHash() || ls.getItem(PTD) === '1');

  // vanaf nu: elke wijziging in localStorage = vuil
  let dirty = false, telling = 0, upT = null, client = null, opslag = null, user = null, busy = false, ready = false, inClaude = false;
  function plan(){ clearTimeout(upT); upT = setTimeout(() => upload(), inClaude ? 10000 : 30000); }
  function markDirty(){ dirty = true; telling++; if (user && ready) plan(); }
  const P = Storage.prototype, oSet = P.setItem, oRem = P.removeItem, oClr = P.clear;
  P.setItem = function(k, v){ const r = oSet.apply(this, arguments); if (this === ls && !skip(k)) markDirty(); return r; };
  P.removeItem = function(k){ const r = oRem.apply(this, arguments); if (this === ls && !skip(k)) markDirty(); return r; };
  P.clear = function(){ const keep = this === ls ? Object.entries(lsAll(k => skip(k))) : []; const r = oClr.apply(this, arguments); keep.forEach(([k, v]) => oSet.call(this, k, v)); if (this === ls) markDirty(); return r; };
  function lsAll(pred){ const d = {}; for (let i = 0; i < ls.length; i++){ const k = ls.key(i); if (pred(k)) d[k] = ls.getItem(k); } return d; }

  async function pakket(){
    let stukken = [];
    try { if (typeof PtDB !== 'undefined') stukken = (await PtDB.all()) || []; } catch(e){}
    let notities; try { await nbFlush(); notities = (await NbDB.all()) || []; } catch(e){}   // niet te lezen = weglaten, dan blijft het op het andere apparaat staan
    return { app:'complete-ear-trainer', v:2, datum:new Date().toLocaleDateString('sv'), data:lsData(), stukken, notities };
  }
  function apparaat(){
    const u = navigator.userAgent;
    const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac/.test(u) ? 'Mac' : 'Apparaat';
    const br = /Edg\//.test(u) ? 'Edge' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : '';
    return os + (br ? ' · ' + br : '') + (matchMedia('(display-mode: standalone)').matches ? ' (app)' : '');
  }
  const wanneer = t => { const d = new Date(t); return d.toLocaleDateString('nl', { day:'numeric', month:'short' }) + ' ' + d.toLocaleTimeString('nl', { hour:'2-digit', minute:'2-digit' }); };
  const kb = n => n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' kB' : (n / 1024 / 1024).toFixed(1) + ' MB';

  // pakket inpakken als tekst: gzip + base64 ('gz:…'), of gewone JSON als de browser geen CompressionStream heeft
  async function inpakken(txt){
    try {
      if (typeof CompressionStream === 'undefined') return txt;
      const buf = await new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      const b = new Uint8Array(buf); let bin = '';
      for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
      return 'gz:' + btoa(bin);
    } catch(e){ return txt; }
  }
  async function uitpakken(v){
    if (v && typeof v === 'object') return v;                       // oude jsonb-rij
    if (typeof v === 'string' && v.startsWith('gz:')){
      const bin = atob(v.slice(3)), b = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
      return JSON.parse(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
    }
    return JSON.parse(v);
  }

  /* ---------- opslagplekken ---------- */
  const KOL = 'id,grootte,apparaat,gemaakt_op';
  const opslagSite = {
    async lijst(n){ const { data, error } = await client.from(T).select(KOL).order('id', { ascending:false }).limit(n); if (error) throw error; return data; },
    async haal(id){ const { data, error } = await client.from(T).select('id,data,grootte').eq('id', id).single(); if (error) throw error; return data; },
    async bewaar(data, grootte, app){ const { data:row, error } = await client.from(T).insert({ data, grootte, apparaat:app }).select('id').single(); if (error) throw error; return row.id; },
    async houVast(){}
  };
  /* Artifact: data/users/<id>/v<tijd> = kop {grootte, apparaat, gemaakt_op, delen, opslag, vast}; de inhoud staat in stukken onder
     …/v<tijd>/delen/<n> (een document mag max. 256 kB zijn). De kop komt als laatste: een afgebroken upload telt dus niet mee. */
  function maakOpslagClaude(db, uid){
    const BEZIG = 'sync-bezig', kol = db.collection('data/users/' + uid), delen = id => kol.doc(id).collection('delen');
    const wacht = ms => new Promise(r => setTimeout(r, ms));
    async function probeer(fn){
      for (let i = 0; ; i++){
        try { return await fn(); }
        catch(e){ if (i >= 3 || !e || (e.code !== 'unavailable' && e.code !== 'resource_exhausted')) throw e; await wacht(600 * (i + 1) + Math.random() * 500); }
      }
    }
    async function wis(id, n){ for (let i = 0; i < n; i++) await probeer(() => delen(id).doc(String(i)).delete()); }
    const koppen = async () => (await probeer(() => kol.orderBy('nr', 'desc').get())).docs.map(d => ({ id:d.id, ...d.data() }));
    // bewaren: de 4 nieuwste, 3 vastgehouden (bij een keuze tussen twee apparaten) en de laatste van 6 eerdere dagen; samen max. 60 MB
    async function opruimen(){
      const dagen = new Set(); let vast = 0, som = 0;
      for (const [i, k] of (await koppen()).entries()){
        const dag = new Date(k.gemaakt_op).toDateString();
        let ja = i < 4;
        if (!ja && k.vast && vast < 3){ ja = true; vast++; }
        if (!ja && !dagen.has(dag) && dagen.size < 7) ja = true;
        dagen.add(dag);
        if (ja && i > 0 && som + k.opslag > 60e6) ja = false;
        if (ja){ som += k.opslag; continue; }
        await probeer(() => kol.doc(k.id).delete());
        await wis(k.id, k.delen);
      }
    }
    return {
      async lijst(n){ return (await koppen()).slice(0, n); },
      async haal(id){
        const kop = (await probeer(() => kol.doc(id).get())).data();
        if (!kop) throw new Error('versie bestaat niet meer');
        let t = '';
        for (let i = 0; i < kop.delen; i++){
          const d = (await probeer(() => delen(id).doc(String(i)).get())).data();
          if (!d) throw new Error('versie is niet compleet');
          t += d.t;
        }
        return { id, data:t, grootte:kop.grootte };
      },
      async bewaar(data, grootte, app, vast){
        try { const b = JSON.parse(ls.getItem(BEZIG)); if (b) await wis(b.id, b.n); } catch(e){}   // rest van een afgebroken upload
        const maat = data.startsWith('gz:') ? 200000 : 40000, n = Math.ceil(data.length / maat);
        const top = (await koppen())[0], nr = Math.max(Date.now(), top ? top.nr + 1 : 0);           // altijd hoger, ook als de klokken verschillen
        const id = 'v' + nr + '-' + Math.random().toString(36).slice(2, 6);
        oSet.call(ls, BEZIG, JSON.stringify({ id, n }));
        for (let i = 0; i < n; i++) await probeer(() => delen(id).doc(String(i)).set({ t:data.slice(i * maat, (i + 1) * maat) }));
        await probeer(() => kol.doc(id).set({ nr, grootte, apparaat:app, gemaakt_op:new Date().toISOString(), delen:n, opslag:data.length, vast:!!vast }));
        oRem.call(ls, BEZIG);
        opruimen().catch(() => {});
        return id;
      },
      async houVast(id){ try { await probeer(() => kol.doc(id).update({ vast:true })); } catch(e){} }
    };
  }

  /* ---------- keuzevenster ---------- */
  function vraag(titel, tekst, knoppen, app){
    return new Promise(res => {
      const o = document.createElement('div'); o.className = 'syncover';
      o.innerHTML = '<div class="syncdlg" role="dialog" aria-modal="true"><h3></h3><p></p><div class="syncbtns"></div></div>';
      o.querySelector('h3').textContent = titel; o.querySelector('p').innerHTML = tekst;
      if (app) o.querySelector('.syapp').textContent = app;
      knoppen.forEach(([lbl, val, cls]) => { const b = document.createElement('button'); b.textContent = lbl; if (cls) b.className = cls; b.onclick = () => { o.remove(); res(val); }; o.querySelector('.syncbtns').appendChild(b); });
      document.body.appendChild(o);
    });
  }

  /* ---------- toepassen (zoals Terugzetten, maar de inlogsessie blijft) ---------- */
  async function toepassen(o, row){
    if (!o || o.app !== 'complete-ear-trainer' || typeof o.data !== 'object') throw new Error('ongeldig pakket');
    const keep = lsAll(k => skip(k));
    oClr.call(ls);
    Object.entries(keep).forEach(([k, v]) => oSet.call(ls, k, v));
    Object.entries(o.data).forEach(([k, v]) => { if (!skip(k)) oSet.call(ls, k, v); });
    if (Array.isArray(o.stukken) && typeof PtDB !== 'undefined') await PtDB.replaceAll(o.stukken.filter(s => s && s.id));
    if (Array.isArray(o.notities)) await NbDB.replaceAll(o.notities.filter(b => b && b.id));
    oRem.call(ls, PTD);
    setMeta({ id:row.id, ls:lsHash(), h:hash(JSON.stringify(await pakket())), size:row.grootte });
    dirty = false; dirtyAtStart = false;
  }

  /* ---------- uploaden ---------- */
  async function upload(opts){
    opts = opts || {};
    if (!user || !opslag) return;
    if (busy){ if (dirty) plan(); return; }
    clearTimeout(upT);
    busy = true; status('Bezig met opslaan…');
    let anders = false;
    try {
      const o = await pakket(), n0 = telling, lh = lsHash(), txt = JSON.stringify(o), h = hash(txt), m = getMeta() || {};
      const klaar = () => { if (telling === n0){ dirty = false; oRem.call(ls, PTD); } else plan(); dirtyAtStart = false; };   // tijdens het versturen verder geoefend = blijft vuil
      if (h === m.h && !opts.force){ klaar(); status(); return; }
      if (!opts.force && m.id){
        const r = (await opslag.lijst(1))[0];
        if (r && r.id !== m.id){ anders = true; return; }        // ander apparaat was eerder: eerst kiezen
      }
      if (m.size > 20000 && txt.length < m.size * 0.5 && !opts.force){
        const ok = await vraag('Veel minder gegevens dan vorige keer',
          'Wat er nu op dit apparaat staat (' + kb(txt.length) + ') is veel kleiner dan de vorige online versie (' + kb(m.size) + '). Misschien is er hier iets gewist. Wil je dit toch online opslaan? De vorige versie blijft bij <b>Versies</b> bewaard.',
          [['Niet opslaan', false], ['Toch opslaan', true, 'primary']]);
        if (!ok){ status('Niet opgeslagen. Kijk bij Versies of zet een eerdere versie terug.', true); return; }
        await opslag.houVast(m.id);
      }
      const id = await opslag.bewaar(await inpakken(txt), txt.length, apparaat());
      setMeta({ id, ls:lh, h, size:txt.length });
      klaar(); status();
    } catch(e){
      status(e && e.code === 'quota_exceeded' ? 'De online opslag is vol. Maak ruimte (bijvoorbeeld grote afbeeldingen in je Notitieboek).'
        : 'Opslaan lukte niet (' + ((e && e.message) || 'geen verbinding') + '). Ik probeer het later opnieuw.', true);
      dirty = true;
    }
    finally { busy = false; if (anders) await controleer(false); }
  }

  /* ---------- vergelijken met online ---------- */
  async function controleer(eersteKeer){
    if (!user || !opslag || busy) return;
    busy = true;
    try {
      const r = (await opslag.lijst(1))[0], m = getMeta();
      if (!r){ busy = false; await upload({ force:true }); return; }         // nog niets online: dit apparaat is het begin
      if (m && m.id === r.id){ busy = false; if (dirty || dirtyAtStart) await upload(); else status(); return; }  // niemand anders heeft iets geüpload
      let hierVeranderd = !m ? true : (eersteKeer ? dirtyAtStart : (dirty || dirtyAtStart));
      if (!m && leegBegin){                                                  // nieuw apparaat zonder gegevens: niets te kiezen
        const o = await pakket();
        if (!o.stukken.length && !(o.notities || []).length) hierVeranderd = false;
      }
      if (!hierVeranderd){ busy = false; await haalOp(r.id, true); return; }
      const keuze = await vraag(m ? 'Op twee apparaten geoefend' : 'Gegevens online gevonden',
        (m ? 'Sinds de vorige keer is er hier én op een ander apparaat iets veranderd. ' : 'Er staan al gegevens van je online. ')
        + 'Welke wil je gebruiken?<br><small>Online: <span class="syapp"></span>, ' + wanneer(r.gemaakt_op) + ' (' + kb(r.grootte) + '). De andere blijft bij <b>Versies</b> bewaard.</small>',
        [['Die van dit apparaat', 'hier'], ['Die van online', 'online', 'primary']], r.apparaat || 'ander apparaat');
      if (keuze === 'hier'){ await opslag.houVast(r.id); busy = false; await upload({ force:true }); return; }
      // online gekozen: eerst bewaren wat hier staat, daarna de online versie weer als nieuwste neerzetten
      status('Bezig met wisselen…');
      const rij = await opslag.haal(r.id), pak = await uitpakken(rij.data);
      const o = await pakket(), txt = JSON.stringify(o);
      const eigen = await opslag.bewaar(await inpakken(txt), txt.length, apparaat(), true);
      setMeta({ id:eigen, ls:lsHash(), h:hash(txt), size:txt.length });
      const id = await opslag.bewaar(rij.data, rij.grootte, r.apparaat || 'ander apparaat');
      await toepassen(pak, { id, grootte:rij.grootte });
      status('Bijgewerkt. De app laadt opnieuw…'); setTimeout(() => location.reload(), 600);
    } catch(e){ status('Geen verbinding met de online opslag. Je kunt gewoon verder; ik synchroniseer later.', true); }
    finally { busy = false; }
  }
  async function haalOp(id, herlaad){
    busy = true; status('Ophalen…');
    try {
      const row = await opslag.haal(id);
      await toepassen(await uitpakken(row.data), row);
      if (herlaad){ status('Bijgewerkt. De app laadt opnieuw…'); setTimeout(() => location.reload(), 600); }
      return true;
    } catch(e){ status('Ophalen lukte niet (' + ((e && e.message) || 'fout') + ').', true); return false; }
    finally { busy = false; }
  }

  /* ---------- versies ---------- */
  async function versies(){
    const box = document.getElementById('syVersies'); if (!box) return;
    box.innerHTML = '<span class="muted">Laden…</span>';
    let rows; try { rows = await opslag.lijst(15); } catch(e){ box.textContent = 'Laden lukte niet.'; return; }
    const m = getMeta() || {};
    box.innerHTML = rows.length ? '' : '<span class="muted">Nog geen versies.</span>';
    rows.forEach(r => {
      const d = document.createElement('div'); d.className = 'syver';
      d.innerHTML = '<span><b></b> <span class="muted"></span></span>';
      d.querySelector('b').textContent = wanneer(r.gemaakt_op);
      d.querySelector('.muted').textContent = (r.apparaat || '') + ' · ' + kb(r.grootte) + (r.id === m.id ? ' · nu in gebruik' : '');
      if (r.id !== m.id){
        const b = document.createElement('button'); b.textContent = 'Terugzetten';
        b.onclick = async () => {
          const ok = await vraag('Deze versie terugzetten?', 'Alles op dit apparaat wordt vervangen door de versie van <b>' + wanneer(r.gemaakt_op) + '</b>. Wat er nu staat blijft als versie bewaard.', [['Annuleren', false], ['Terugzetten', true, 'primary']]);
          if (!ok) return;
          await upload();                       // huidige stand eerst bewaren
          if (!await haalOp(r.id, false)) return;
          await upload({ force:true });         // de teruggezette versie wordt de nieuwste
          status('Teruggezet. De app laadt opnieuw…'); setTimeout(() => location.reload(), 600);
        };
        d.appendChild(b);
      }
      box.appendChild(d);
    });
  }

  /* ---------- scherm in Instellingen ---------- */
  const $ = id => document.getElementById(id);
  function status(t, bad){
    const el = $('syStatus'); if (!el) return;
    if (t == null){ const m = getMeta(); t = m ? '✓ Alles opgeslagen' + (dirty ? ' (wijzigingen worden zo opgeslagen)' : '') : ''; }
    el.textContent = t; el.style.color = bad ? 'var(--bad, #f87171)' : '';
  }
  function toon(){
    const uit = $('syUit'), aan = $('syAan'); if (!aan) return;
    if (uit) uit.hidden = !!user; aan.hidden = !user;
    if (user){ if ($('syWie')) $('syWie').textContent = user.email || ''; status(); }
  }
  function koppelScherm(){
    const sec = $('sySec'); if (!sec) return;
    sec.hidden = false;
    $('syNow').onclick = async () => { await controleer(false); };
    $('syVerBtn').onclick = () => { const b = $('syVersies'); b.hidden = !b.hidden; if (!b.hidden) versies(); };
    if (!$('syUit')) return;                      // artifact: geen inloggen of uitloggen nodig
    let email = '';
    $('sySend').onclick = async () => {
      email = $('syEmail').value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) return msg('Vul een geldig e-mailadres in.', true);
      $('sySend').disabled = true; msg('Code versturen…');
      const { error } = await client.auth.signInWithOtp({ email, options:{ shouldCreateUser:true, emailRedirectTo:location.origin + location.pathname } });
      $('sySend').disabled = false;
      if (error) return msg(error.status === 429 ? 'Te veel pogingen. Wacht een paar minuten.' : 'Versturen lukte niet: ' + error.message, true);
      $('syCodeRow').hidden = false; $('syCode').focus();
      msg('Kijk in je mail (ook bij spam). Vul de code in, of klik op de link in de mail.');
    };
    $('syEmail').onkeydown = e => { if (e.key === 'Enter') $('sySend').click(); e.stopPropagation(); };
    $('syCode').onkeydown = e => { if (e.key === 'Enter') $('syLogin').click(); e.stopPropagation(); };
    $('syLogin').onclick = async () => {
      const token = $('syCode').value.replace(/\s/g, '');
      if (!/^\d{6,10}$/.test(token)) return msg('Vul de cijfercode uit de mail in.', true);
      msg('Inloggen…');
      const { error } = await client.auth.verifyOtp({ email, token, type:'email' });
      if (error) return msg('Die code klopt niet of is verlopen. Vraag een nieuwe aan.', true);
      msg('');
    };
    $('syOut').onclick = async () => {
      const ok = await vraag('Uitloggen?', 'Je gegevens blijven op dit apparaat staan, maar synchroniseren stopt tot je weer inlogt.', [['Annuleren', false], ['Uitloggen', true, 'primary']]);
      if (!ok) return;
      if (dirty) await upload();
      await client.auth.signOut(); oRem.call(ls, META);
    };
    function msg(t, bad){ const el = $('syMsg'); el.textContent = t; el.style.color = bad ? 'var(--bad, #f87171)' : ''; }
  }

  /* ---------- start ---------- */
  // Repertoire en Notitieboek (IndexedDB) ook als wijziging tellen
  function volgDB(){
    [typeof PtDB !== 'undefined' ? PtDB : null, typeof NbDB !== 'undefined' ? NbDB : null].forEach(D => D && ['put', 'del', 'replaceAll'].forEach(f => {
      const o = D[f]; D[f] = function(){ try { oSet.call(ls, PTD, '1'); } catch(e){} markDirty(); return o.apply(this, arguments); };
    }));
  }
  // wegklikken = meteen opslaan; terugkomen na een tijdje = kijken of een ander apparaat iets nieuws heeft.
  // Ook bij focus: op een laptop blijft het venster vaak zichtbaar terwijl je op je telefoon verder oefent.
  function volgVenster(){
    let weg = 0;
    const heen = () => { if (!user) return; weg = weg || Date.now(); if (dirty) upload(); };
    const terug = () => { const t = weg; weg = 0; if (user && t && Date.now() - t > 60000) controleer(false); };
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' ? heen() : terug());
    window.addEventListener('blur', () => { weg = weg || Date.now(); });
    window.addEventListener('focus', terug);
  }
  // artifact: wachten tot Claude de opslag aanbiedt
  async function startClaude(){
    if (!$('syUitleg')) return;                   // website zonder Supabase-script: niets doen
    inClaude = true; koppelScherm(); volgDB(); volgVenster();
    const t0 = Date.now(), uitleg = t => { $('syUitleg').textContent = t; };
    uitleg('Verbinden…');
    for (let i = 0; i < 40 && !(window.claude && typeof window.claude.use === 'function'); i++) await new Promise(r => setTimeout(r, 250));
    let db = null, id = null;
    try {
      const [d, u] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      db = d; id = u ? await u.id() : null;
    } catch(e){}
    if (!db || !id){ uitleg('Synchroniseren lukt nu niet: ik krijg geen verbinding met je Claude-account. Alles wordt gewoon op dit apparaat bewaard. Open de app later opnieuw.'); return; }
    uitleg('');
    opslag = maakOpslagClaude(db, id); user = { id }; ready = true; toon();
    await controleer(Date.now() - t0 < 8000);     // duurde verbinden lang, dan tellen wijzigingen van nu ook mee
    if (dirty) plan();
  }
  function start(){
    if (!window.supabase){ startClaude(); return; }
    if (window.claude || location.protocol !== 'https:' && location.hostname !== 'localhost') return;
    try {
      client = window.supabase.createClient(URL_, KEY_, { auth:{ flowType:'pkce', persistSession:true, autoRefreshToken:true, detectSessionInUrl:true } });
    } catch(e){ return; }
    koppelScherm();
    opslag = opslagSite; volgDB(); volgVenster();
    let gestart = false;
    client.auth.onAuthStateChange((ev, session) => {
      const was = user; user = session ? session.user : null; toon();
      if (user && !gestart){ gestart = true; ready = true; setTimeout(() => controleer(true), 300); }
      if (!user){ gestart = false; ready = false; }
      if (user && !was && ev === 'SIGNED_IN' && location.search.includes('code=')) history.replaceState(null, '', location.pathname + location.hash);
    });
  }
  document.addEventListener('DOMContentLoaded', start);
  return { upload, controleer };
})();
