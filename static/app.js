const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const time = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
async function api(path, opt) {
  const r = await fetch('/api/projects' + path, opt);
  const body = await r.json().catch(() => ({}));
  if (r.status === 401) { location.href = '/join'; throw new Error('Not connected.'); }
  if (!r.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'The server refused that request.');
  return body;
}

// ---------- routing ----------
const views = ['home', 'record', 'busy', 'editor'];
let poll, stream;
function show(v) {
  views.forEach(x => $(x).hidden = x !== v);
  $('actions').hidden = v !== 'editor';
  if (v !== 'editor') { $('title').textContent = ''; $('saved').textContent = ''; $('vid').pause(); $('pop').hidden = true; }
}
async function route() {
  clearTimeout(poll); stopCamera();
  if ($('exp').open) $('exp').close();
  if (P) await flush();
  P = null;
  const id = location.hash.slice(1);
  if (id === 'record') return openRecorder();
  if (id) return openProject(id);
  show('home'); listProjects(); showCode();
}
addEventListener('hashchange', route);
async function showCode() {
  const r = await fetch('/api/pair').then(r => r.json()).catch(() => ({}));
  $('invite').hidden = !r.code;
  if (!r.code) return;
  $('ownCode').textContent = r.code; $('guestCode').textContent = r.guest_code;
  $('guestLink').textContent = r.link ?? 'this computer’s Wi-Fi address (connect to Wi-Fi, then reload)';
  $('qr').innerHTML = r.qr ?? ''; // SVG made by our own server
  $('guests').replaceChildren(...r.guests.map(g => el('li', {}, el('span', { textContent: g.name }), el('button', { textContent: 'Remove', ariaLabel: `Remove ${g.name}`, onclick: async () => {
    if (!confirm(`Disconnect ${g.name}? Their videos stay on this computer, but they’ll need the code to come back, and will start with an empty list.`)) return;
    await fetch('/api/guests/' + g.id, { method: 'DELETE' }); showCode();
  } }))));
}

async function listProjects() {
  let list;
  try { list = await api(''); } catch (e) { $('uploadError').textContent = 'Can’t reach the server. Is it still running?'; return; }
  if (location.hash.slice(1)) return;
  const ul = el('ul');
  for (const p of list) {
    const state = p.status === 'ready' ? time(p.duration) : p.status === 'failed' ? 'Failed' : `${p.live?.step ?? 'Waiting'} ${Math.round((p.live?.progress ?? 0) * 100)}%`;
    ul.append(el('li', {}, el('a', { href: '#' + p.id, textContent: p.name }), ...(p.by ? [el('span', { textContent: p.by })] : []), el('span', { textContent: state }),
      el('button', { textContent: 'Delete', ariaLabel: `Delete ${p.name}`, onclick: async () => {
        if (!confirm(`Delete “${p.name}”? This removes the video and its edits from this app.`)) return;
        try { await api('/' + p.id, { method: 'DELETE' }); } catch (e) { alert(e.message); }
        listProjects();
      } })));
  }
  $('projects').replaceChildren(...(list.length ? [el('h2', { textContent: 'Projects' }), ul] : []));
  if (list.some(p => p.status === 'processing')) { clearTimeout(poll); poll = setTimeout(listProjects, 1500); }
}

// ---------- upload ----------
function send(file, name) {
  return new Promise((ok, bad) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/projects?name=' + encodeURIComponent(name));
    x.upload.onprogress = e => $('busyBar').value = e.loaded / e.total;
    x.onload = () => { let b = {}; try { b = JSON.parse(x.response); } catch {} x.status < 300 ? ok(b.id) : bad(new Error(b.detail || 'Upload failed.')); };
    x.onerror = () => bad(new Error('Upload failed. Check that the server is running and try again.'));
    x.send(file);
  });
}
async function upload(files) { // [[file, name]]
  if (!files.length) return;
  const errors = files.length > 10 ? ['Only the first 10 videos were added.'] : [];
  files = files.slice(0, 10);
  clearTimeout(poll); $('uploadError').textContent = '';
  show('busy'); $('busyNote').textContent = 'Keep this page open until the upload finishes.'; $('busyBar').hidden = false;
  let id;
  for (const [i, [file, name]] of files.entries()) {
    $('busyStep').textContent = files.length > 1 ? `Uploading ${i + 1} of ${files.length}` : 'Uploading'; $('busyBar').value = 0;
    try { id = await send(file, name); } catch (e) { errors.push(`${name}: ${e.message}`); }
  }
  if (files.length === 1 && id) { location.hash = id; return; }
  if (location.hash) goHome(); else { show('home'); listProjects(); }
  $('uploadError').textContent = errors.join(' ');
}
function goHome() { location.hash = ''; }
const named = list => [...list].map(f => [f, f.name]);
$('pick').onclick = () => $('file').click();
// browsers only allow in-page recording on secure pages, so over Wi-Fi use the phone's own camera
$('rec').onclick = () => navigator.mediaDevices ? location.hash = 'record' : $('camera').click();
$('camera').onchange = e => { const [f] = e.target.files; e.target.value = ''; if (f) upload([[f, `Recording ${new Date().toLocaleString('sv').replace(/:/g, '.')}.${f.name.split('.').pop() || 'mp4'}`]]); };
$('file').onchange = e => { const f = named(e.target.files); e.target.value = ''; upload(f); };
$('drop').ondragover = e => { e.preventDefault(); $('drop').classList.add('over'); };
$('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = e => { e.preventDefault(); $('drop').classList.remove('over'); upload(named(e.dataTransfer.files)); };

// ---------- recorder ----------
let recorder, scroll = 0;
async function openRecorder() {
  show('record'); $('camError').textContent = ''; $('recGo').textContent = 'Start recording'; $('recGo').disabled = true; $('prompt').textContent = $('script').value;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: true });
    if (location.hash !== '#record') return s.getTracks().forEach(t => t.stop());
    stream = s; $('cam').srcObject = s; $('recGo').disabled = false;
  } catch { $('camError').textContent = 'No camera access. Allow camera and microphone in your browser, then reopen this page.'; }
}
function stopCamera() {
  if (recorder?.state === 'recording') { recorder.onstop = null; recorder.stop(); }
  recorder = null; stream?.getTracks().forEach(t => t.stop()); stream = null;
}
$('script').oninput = () => $('prompt').textContent = $('script').value;
$('recBack').onclick = () => location.hash = '';
$('recGo').onclick = () => {
  if (recorder?.state === 'recording') return recorder.stop();
  const type = ['video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t));
  const parts = [];
  recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8e6 });
  recorder.ondataavailable = e => parts.push(e.data);
  recorder.onstop = () => {
    stopCamera();
    upload([[new Blob(parts, { type }), `Recording ${new Date().toLocaleString('sv').replace(/:/g, '.')}.${type.includes('mp4') ? 'mp4' : 'webm'}`]]);
  };
  recorder.start(1000); $('recGo').textContent = 'Stop and edit';
  scroll = 0; let last = performance.now();
  const mine = recorder;
  (function roll(t) {
    if (recorder !== mine || mine.state !== 'recording') return;
    scroll += Math.max(0, t - last) / 1000 * $('speed').value; last = t; $('prompt').scrollTop = scroll; requestAnimationFrame(roll);
  })(last);
};

// ---------- editor state ----------
let P = null, S, plan, found = [], history = [], dirty = false, timer, saving = Promise.resolve();
const video = $('vid');

async function openProject(id) {
  let p;
  try { p = await api('/' + id); } catch (e) { show('home'); listProjects(); $('uploadError').textContent = e.message; return; }
  if (location.hash.slice(1) !== id) return;
  if (p.status !== 'ready') {
    show('busy');
    const failed = p.status === 'failed';
    $('busyStep').textContent = failed ? 'Couldn’t edit this video' : p.live?.step ?? 'Waiting to start';
    $('busyBar').hidden = failed; $('busyBar').value = p.live?.progress ?? 0;
    $('busyNote').textContent = failed ? p.error : 'You can leave this page. Work continues.';
    if (!failed) poll = setTimeout(() => openProject(id), 700);
    return;
  }
  $('busyBar').hidden = false;
  P = p; plan = p.plan; history = []; dirty = false; $('undo').disabled = true;
  S = { settings: p.settings, manual: {}, text: {}, kept_gaps: p.kept_gaps, clip: p.clip ?? null };
  found = []; $('hlNote').hidden = true;
  p.words.forEach((w, i) => { if (w.manual != null) S.manual[i] = w.manual; });
  show('editor'); $('title').textContent = p.name; $('orig').checked = false;
  video.src = `/api/projects/${id}/proxy.mp4`;
  buildWords(); render();
  if (plan.segments[0]) video.currentTime = plan.segments[0][0] + .001;
  if (p.export.status === 'running') watchExport();
}

function change(fn, key) {
  const last = history.at(-1);
  // dragging one slider is a single undo step
  if (!(key && last?.key === key && Date.now() - last.t < 1000)) history.push({ state: JSON.stringify(S), key, t: Date.now() }); else last.t = Date.now();
  fn(); commit();
}
function commit() {
  $('undo').disabled = !history.length; dirty = true; $('saved').textContent = 'Saving…';
  clearTimeout(timer); timer = setTimeout(flush, 80); syncForm(); layout();
}
function flush() {
  clearTimeout(timer);
  return saving = saving.then(async () => {
    if (!dirty || !P) return;
    dirty = false; const p = P;
    try {
      const next = await api('/' + p.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(S) });
      if (P === p && !dirty) { plan = next; $('saved').textContent = 'Saved'; render(); }
    } catch (e) { dirty = true; $('saved').textContent = 'Not saved: ' + e.message; }
  });
}
function undo() {
  const h = history.pop(); if (!h) return;
  const texts = S.text; S = JSON.parse(h.state);
  for (const i in texts) if (!(i in S.text)) S.text[i] = P.words[i].text; // put original text back on the server
  commit(); buildWords(); render();
}
$('undo').onclick = undo;

// ---------- transcript ----------
let spans = [], sel = null;
function buildWords() {
  spans = P.words.map((w, i) => { const s = el('span', { className: 'w', textContent: S.text[i] ?? w.text }); s.dataset.i = i; return s; });
  const out = [];
  out.push(el('span', { className: 'slot' }));
  spans.forEach(s => out.push(s, ' ', el('span', { className: 'slot' })));
  $('words').replaceChildren(...out); hidePop();
}
const outside = i => !!S.clip && (i < S.clip[0] || i > S.clip[1]);
function render() {
  const why = { filler: 'Filler word', soft: 'Filler phrase', retake: 'Said again later' };
  spans.forEach((s, i) => { const out = outside(i); s.classList.toggle('out', out); s.classList.toggle('cut', plan.cut[i] && !out); s.title = out ? 'Not in this highlight' : plan.cut[i] ? (S.manual[i] ? 'You cut this' : why[P.words[i].auto] ?? '') : ''; });
  const slots = $('words').querySelectorAll('.slot'); slots.forEach(s => s.replaceChildren());
  for (const g of plan.gaps) {
    if (!S.settings.pauses) break;
    slots[g.after + 1].append(el('button', { className: 'gap' + (g.trimmed ? ' trimmed' : ''), textContent: g.duration.toFixed(1) + 's', title: g.trimmed ? 'Pause trimmed. Click to keep it.' : 'Pause kept. Click to trim it.',
      onclick: () => change(() => { S.kept_gaps = g.trimmed ? [...S.kept_gaps, g.after] : S.kept_gaps.filter(x => x !== g.after); }) }));
  }
  const n = a => P.words.filter(w => w.auto === a).length;
  $('nPause').value = plan.gaps.length || ''; $('nFiller').value = n('filler') || ''; $('nSoft').value = n('soft') || '';
  $('nRetake').value = n('retake') ? n('retake') + ' words' : '';
  const saved = P.duration - plan.duration;
  $('stats').replaceChildren(el('b', { textContent: time(P.duration) }), S.clip ? ' video, highlight is ' : ' is now ', el('b', { textContent: time(plan.duration) }), saved >= 1 && !S.clip ? `, ${Math.round(saved / P.duration * 100)}% shorter. ` : '. ', 'Click a word to cut it or bring it back.');
  $('export').disabled = !plan.segments.length;
  renderHighlights(); syncForm(); layout(); drawLine(); tick();
}

let extending = false;
function hidePop() { $('pop').hidden = true; extending = false; sel = null; spans.forEach(s => s.classList.remove('sel')); }
function openPop(a, b) {
  extending = false; $('popMore').textContent = 'Select to…'; $('popMore').hidden = !matchMedia('(pointer: coarse)').matches;
  sel = [a, b]; spans.forEach((s, i) => s.classList.toggle('sel', i >= a && i <= b));
  const allCut = plan.cut.slice(a, b + 1).every(Boolean);
  const ext = outside(a) || outside(b);
  $('popCut').textContent = ext ? 'Extend highlight to here' : allCut ? 'Bring back' : 'Cut'; $('popCut').dataset.cut = allCut || ext ? '' : '1'; $('popEdit').hidden = a !== b;
  const pop = $('pop'); pop.hidden = false;
  const r = spans[a].getBoundingClientRect(), box = pop.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - box.width - 8)) + 'px';
  pop.style.top = (r.top - box.height - 6 > 8 ? r.top - box.height - 6 : r.bottom + 6) + 'px';
}
$('words').addEventListener('pointerup', e => setTimeout(() => {
  if (e.target.isContentEditable || e.target.closest('.gap')) return;
  const g = getSelection();
  if (!g.isCollapsed && g.rangeCount) {
    const hit = spans.flatMap((s, i) => g.containsNode(s, true) ? [i] : []);
    g.removeAllRanges();
    if (hit.length) return openPop(hit[0], hit.at(-1));
  }
  const w = e.target.closest('.w'); if (!w) return hidePop();
  const i = +w.dataset.i;
  if ((e.shiftKey || extending) && sel) return openPop(Math.min(sel[0], i), Math.max(sel[1], i));
  openPop(i, i); if (video.paused) video.currentTime = P.words[i].start + .001;
}));
$('paper').addEventListener('scroll', hidePop);
addEventListener('pointerdown', e => { if (!e.target.closest('#pop,#words')) hidePop(); });
function setCut(on) {
  if (!sel) return; const [a, b] = sel;
  if (outside(a) || outside(b)) {
    if (!on) change(() => S.clip = [Math.min(a, S.clip[0]), Math.max(b, S.clip[1])]);
    return hidePop();
  }
  change(() => { for (let i = a; i <= b; i++) S.manual[i] = on; }); hidePop();
}
$('popCut').onclick = () => setCut(!!$('popCut').dataset.cut);
$('popMore').onclick = () => { extending = true; $('popMore').textContent = 'Now tap the last word'; };
$('popPlay').onclick = () => { const i = sel[0]; hidePop(); if (plan.cut[i]) $('orig').checked = true; video.currentTime = P.words[i].start + .001; video.play(); };
$('popEdit').onclick = () => {
  const i = sel[0], s = spans[i], before = s.textContent; hidePop();
  s.contentEditable = 'true'; s.focus(); getSelection().selectAllChildren(s);
  s.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); s.blur(); } if (e.key === 'Escape') { s.textContent = before; s.blur(); } };
  s.onblur = () => {
    s.removeAttribute('contenteditable'); s.onblur = s.onkeydown = null;
    const t = s.textContent.replace(/\s+/g, ' ').trim(); s.textContent = t || before;
    if (t && t !== before) change(() => S.text[i] = t);
  };
};
addEventListener('keydown', e => {
  if (!P || $('editor').hidden || $('exp').open || e.target.isContentEditable) return;
  if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); undo(); }
  else if (e.key === 'Escape') hidePop();
  else if ((e.key === 'Backspace' || e.key === 'Delete') && sel) { e.preventDefault(); setCut(true); }
  else if (e.key === ' ' && !/BUTTON|INPUT|A/.test(e.target.tagName)) { e.preventDefault(); toggle(); }
});

// ---------- highlights ----------
async function setClip(clip) {
  video.pause(); change(() => S.clip = clip); await flush();
  if (!P || dirty || !plan.segments[0]) return;
  $('orig').checked = false; video.currentTime = plan.segments[0][0] + .001;
  if (clip) { spans[clip[0]].scrollIntoView({ block: innerWidth > 860 ? 'center' : 'nearest' }); video.play().catch(() => {}); }
}
function renderHighlights() {
  $('hlWhole').hidden = !S.clip;
  $('hlList').replaceChildren(...found.map(h => {
    const b = el('button', { type: 'button', ariaPressed: String(!!S.clip && S.clip[0] <= h.first && S.clip[1] >= h.last), onclick: () => setClip([h.first, h.last]) },
      el('span', { textContent: h.title }), el('time', { textContent: time(h.duration) }), el('small', { textContent: h.why.join(', ') }));
    return el('li', {}, b);
  }));
}
$('hlFind').onclick = async () => {
  const p = P, longest = $('hlLen').value; await flush();
  let r; try { r = await api(`/${p.id}/highlights?longest=${longest}`); } catch (e) { r = { error: e.message, found: [] }; }
  if (P !== p) return;
  found = r.found; $('hlNote').hidden = found.length > 0;
  $('hlNote').textContent = r.error ?? (r.short ? `The edited video is already under ${longest} seconds.` : 'No clear highlights. Try a longer length.');
  renderHighlights();
};
$('hlWhole').onclick = () => setClip(null);

// ---------- settings ----------
const form = $('settings');
form.onsubmit = e => e.preventDefault();
form.oninput = e => {
  const t = e.target, k = t.name; if (!k) return;
  change(() => S.settings = { ...S.settings, [k]: t.type === 'checkbox' ? t.checked : t.type === 'range' ? +t.value : t.value }, t.type === 'checkbox' ? null : k);
};
function choice(id, key, options) {
  $(id).append(...options.map(([v, label]) => { const b = el('button', { type: 'button', textContent: label, onclick: () => change(() => S.settings = { ...S.settings, [key]: v }) }); b.dataset.v = v; return b; }));
}
choice('capStyle', 'caption', [['bold', 'Bold'], ['clean', 'Clean'], ['box', 'Boxed'], ['none', 'Off']]);
choice('aspect', 'aspect', [['original', 'Original'], ['9:16', '9:16'], ['4:5', '4:5'], ['1:1', '1:1'], ['16:9', '16:9']]);
function syncForm() {
  const s = S.settings;
  for (const i of form.elements) if (i.name) i.type === 'checkbox' ? i.checked = s[i.name] : i.value = s[i.name];
  $('vPause').value = s.max_pause.toFixed(1) + 's';
  for (const [id, k] of [['capStyle', 'caption'], ['aspect', 'aspect']]) for (const b of $(id).children) b.ariaPressed = String(b.dataset.v === s[k]);
  form.elements.max_pause.disabled = !s.pauses;
  form.elements.caption_y.disabled = s.caption === 'none'; form.elements.accent.disabled = !P.styles[s.caption]?.highlight;
  const [w, h] = shape(); $('sizeRow').hidden = Math.min(P.info.width, P.info.height) <= 1080; $('focusRow').hidden = !(P.info.width / P.info.height > w / h + .01);
}

// ---------- preview ----------
const shape = () => S.settings.aspect === 'original' ? [P.info.width, P.info.height] : S.settings.aspect.split(':').map(Number);
function layout() {
  const [a, b] = shape(), narrow = innerWidth <= 860;
  const maxW = narrow ? innerWidth - 24 : $('screen').parentElement.clientWidth, maxH = innerHeight * (narrow ? .36 : .46);
  const k = Math.min(maxW / a, maxH / b), w = a * k, h = b * k;
  Object.assign($('screen').style, { width: w + 'px', height: h + 'px' });
  const c = Math.max(w / P.info.width, h / P.info.height), vw = P.info.width * c, vh = P.info.height * c;
  Object.assign(video.style, { width: vw + 'px', height: vh + 'px', left: (w - vw) * S.settings.focus + 'px', top: (h - vh) / 2 + 'px' });
  // zoom around the middle of the visible crop, as the export does
  video.style.transformOrigin = `${w / 2 + (vw - w) * S.settings.focus}px ${h * .4 + (vh - h) / 2}px`;
  const st = P.styles[S.settings.caption]; $('cap').hidden = !st;
  if (st) {
    const size = st.size * Math.min(w, h);
    Object.assign($('cap').style, { fontSize: size + 'px', top: S.settings.caption_y * 100 + '%' });
    $('cap').style.setProperty('--edge', size * .22 + 'px'); $('cap').className = st.box ? 'box' : '';
  }
  capKey = null;
}
addEventListener('resize', () => { if (P) { layout(); drawLine(); tick(); } });

function toOutput(t) { let o = 0; for (const [a, b] of plan.segments) { if (t < a) return o; if (t < b) return o + t - a; o += b - a; } return o; }
let capKey, nowWord = -1;
function tick() {
  if (!P) return;
  const t = video.currentTime, segs = plan.segments, orig = $('orig').checked;
  let i = segs.findIndex(([, b]) => t < b - .012);
  if (!orig && !video.seeking && !video.paused) {
    if (i < 0) { video.pause(); if (segs[0]) video.currentTime = segs[0][0] + .001; }
    else if (t < segs[i][0] - .02) video.currentTime = segs[i][0] + .001;
  }
  const out = toOutput(t);
  $('clock').textContent = orig ? `${time(t)} / ${time(P.duration)}` : `${time(out)} / ${time(plan.duration)}`;
  video.style.transform = S.settings.punch && !orig && i % 2 === 1 ? 'scale(1.12)' : '';
  const st = P.styles[S.settings.caption], inside = i >= 0 && t >= segs[i][0] - .02;
  const c = st && inside ? plan.captions.find(c => out >= c.start - .001 && out < c.end) : null;
  const hot = c && st.highlight ? c.words.findLastIndex((w, k) => k === 0 || out >= w.start - .001) : -1;
  const key = c ? c.start + '/' + hot : '';
  if (key !== capKey) {
    capKey = key;
    $('cap').replaceChildren(...(c ? [el('span', { className: 't' }, ...c.words.flatMap((w, k) => {
      const s = el('span', { textContent: st.upper ? w.text.toUpperCase() : w.text }); if (k === hot) s.style.color = S.settings.accent; return k ? [' ', s] : [s];
    }))] : []));
  }
  const n = P.words.findIndex(w => t >= w.start && t < w.end);
  if (n !== nowWord) { spans[nowWord]?.classList.remove('now'); spans[n]?.classList.add('now'); nowWord = n;
    if (n >= 0 && !video.paused && innerWidth > 860) { const r = spans[n].getBoundingClientRect(), p = $('paper').getBoundingClientRect(); if (r.bottom > p.bottom - 40 || r.top < p.top) spans[n].scrollIntoView({ block: 'center' }); } }
  drawHead();
}
(function loop() { if (P && !video.paused) tick(); requestAnimationFrame(loop); })();
video.onseeked = tick; video.onloadeddata = tick;
video.onplay = () => $('play').textContent = 'Pause'; video.onpause = () => { $('play').textContent = 'Play'; tick(); };
function toggle() { if (!video.paused) return video.pause(); if (video.ended) video.currentTime = 0; video.play(); }
$('play').onclick = toggle; $('orig').onchange = tick;

// ---------- timeline ----------
const line = $('line'), g = line.getContext('2d'); let cache;
function drawLine() {
  const d = devicePixelRatio || 1, w = line.width = line.clientWidth * d, h = line.height = line.clientHeight * d;
  if (!w) return;
  const inSeg = t => plan.segments.some(([a, b]) => t >= a && t < b);
  g.fillStyle = '#f8dfda'; g.fillRect(0, 0, w, h); g.fillStyle = '#fbfcfb';
  for (const [a, b] of plan.segments) g.fillRect(a / P.duration * w, 0, (b - a) / P.duration * w, h);
  const step = 3 * d;
  for (let x = 0; x < w; x += step) {
    const p = P.peaks[Math.floor(x / w * P.peaks.length)] ** 2, bar = Math.max(2 * d, p * h * .8);
    g.fillStyle = inSeg(x / w * P.duration) ? '#17211d' : '#d98a7e'; g.fillRect(x, (h - bar) / 2, 2 * d, bar);
  }
  cache = g.getImageData(0, 0, w, h);
}
function drawHead() {
  if (!cache) return; g.putImageData(cache, 0, 0);
  const d = devicePixelRatio || 1; g.fillStyle = '#1c5fc4'; g.fillRect(video.currentTime / P.duration * line.width - d, 0, 2 * d, line.height);
}
const seek = e => { const r = line.getBoundingClientRect(); video.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * P.duration; };
line.onpointerdown = e => { line.setPointerCapture(e.pointerId); seek(e); }; line.onpointermove = e => { if (e.buttons) seek(e); };

// ---------- export ----------
$('export').onclick = async () => {
  video.pause(); await flush();
  if (dirty) return;
  try { await api(`/${P.id}/export`, { method: 'POST' }); watchExport(); } catch (e) { $('saved').textContent = e.message; }
};
const howToSave = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  ? 'To put it in Photos: when it has downloaded, open it from Safari’s downloads, tap Share, then Save Video.'
  : /Android/.test(navigator.userAgent) ? 'It goes to your Downloads, and usually shows up in your gallery too.' : '';
async function watchExport() {
  const id = P?.id; if (!id) return;
  if (!$('exp').open) $('exp').showModal();
  let p; try { p = await api('/' + id); } catch { p = null; }
  if (P?.id !== id || !$('exp').open) return;
  const st = p?.export.status;
  $('expGet').hidden = st !== 'done'; $('expHow').hidden = st !== 'done' || !howToSave; $('expBar').hidden = st === 'done' || st === 'failed';
  if (st === 'done') { $('expTitle').textContent = 'Your video is ready'; $('expNote').textContent = `${time(plan.duration)} long, MP4.`; $('expGet').href = `/api/projects/${id}/export.mp4`; $('expHow').textContent = howToSave; }
  else if (st === 'failed') { $('expTitle').textContent = 'Export failed'; $('expNote').textContent = p.export.error; }
  else { $('expTitle').textContent = p?.live?.step ?? 'Exporting'; $('expBar').value = p?.live?.progress ?? 0; $('expNote').textContent = 'You can close this. The export keeps going.'; setTimeout(watchExport, 600); }
}
$('expClose').onclick = () => $('exp').close();

route();
