'use strict';

const CFGDIR = '/data/adb/modules/targetedfix/config';
const TARGETS = CFGDIR + '/target.txt';
const FIX = CFGDIR + '/fix.prop';
const BACKUP = '/sdcard/Download';
const MODDIR = '/data/adb/modules/tf_companion';
const LABEL_CACHE = 'tfc_labels_v2';
const LIB_KEY = 'tfc_library_v1';

const $ = s => document.querySelector(s);
const shq = s => "'" + String(s).replace(/'/g, "'\\''") + "'";
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const basePkg = p => { const i = p.indexOf(':'); return i < 0 ? p : p.slice(0, i); };

const state = {
  targets: [],
  files: new Map(),
  apps: [],
  commonProps: null,
  includeSystem: false,
  search: '',
  loading: true,
  error: '',
};

const rootApi = () => (typeof window.ksu !== 'undefined' && window.ksu) ||
  (typeof window.kernelsu !== 'undefined' && window.kernelsu) || null;
const hasBridge = () => { const a = rootApi(); return !!(a && typeof a.exec === 'function'); };

function run(cmd, slow) {
  return new Promise(resolve => {
    const api = rootApi();
    if (!api || typeof api.exec !== 'function') { resolve({ errno: -9, stdout: '', stderr: 'root API missing' }); return; }
    let done = false, ta = null, tb = null;
    const finish = r => {
      if (done) return;
      done = true;
      clearTimeout(ta); clearTimeout(tb);
      resolve(r);
    };
    const norm = r => r && typeof r === 'object' && 'errno' in r
      ? { errno: Number(r.errno) || 0, stdout: r.stdout || '', stderr: r.stderr || '' }
      : { errno: 0, stdout: r == null ? '' : String(r), stderr: '' };
    const handle = r => {
      if (typeof r === 'string') { finish(norm(r)); return true; }
      if (r && typeof r.then === 'function') {
        r.then(v => finish(norm(v)), e => finish({ errno: -1, stdout: '', stderr: String(e && e.message || e) }));
        return true;
      }
      if (r && typeof r === 'object' && 'errno' in r) { finish(norm(r)); return true; }
      return false;
    };
    const trySync = () => {
      try { return handle(api.exec(cmd)); }
      catch (e) { return false; }
    };
    const tryAsync = () => {
      const cb = 'tf_' + Math.random().toString(36).slice(2);
      window[cb] = (errno, out, err) => {
        try { delete window[cb]; } catch (e) {}
        finish({ errno: Number(errno) || 0, stdout: out || '', stderr: err || '' });
      };
      try {
        const r = api.exec(cmd, '{}', cb);
        if (handle(r)) { try { delete window[cb]; } catch (e) {} return; }
      } catch (e) {
        try { delete window[cb]; } catch (e2) {}
        if (!trySync()) finish({ errno: -1, stdout: '', stderr: String(e && e.message || e) });
        return;
      }
      ta = setTimeout(() => {
        if (done) return;
        const cb2 = cb + 'b';
        window[cb2] = (errno, out, err) => {
          try { delete window[cb2]; } catch (e) {}
          finish({ errno: Number(errno) || 0, stdout: out || '', stderr: err || '' });
        };
        try { api.exec(cmd, cb2); } catch (e) {}
      }, 400);
      tb = setTimeout(() => {
        try { delete window[cb]; } catch (e) {}
        if (done) return;
        if (!trySync()) finish({ errno: -2, stdout: '', stderr: 'timeout' });
      }, slow ? 9000 : 12000);
    };
    if (slow) { tryAsync(); return; }
    if (trySync()) return;
    tryAsync();
  });
}

async function readText(file) {
  const r = await run('cat ' + shq(file) + ' 2>/dev/null');
  return r.stdout ? r.stdout.replace(/\r/g, '') : null;
}

async function writeText(file, text) {
  text = String(text).replace(/\r/g, '');
  if (text && !text.endsWith('\n')) text += '\n';
  const mark = 'E_' + Math.random().toString(36).slice(2);
  const r = await run('cat > ' + shq(file) + " << '" + mark + "'\n" + text + mark +
    '\nchmod 644 ' + shq(file) + '; chown 0:0 ' + shq(file) + ' 2>/dev/null; echo TFCB_OK');
  return r.errno === 0 && r.stdout.includes('TFCB_OK');
}

const removeFile = file => run('rm -f ' + shq(file));

const killApp = pkg => pkg ? run('am force-stop ' + shq(pkg) + ' 2>/dev/null; true') : Promise.resolve();

async function killAllTargeted() {
  const pkgs = [...new Set(state.targets.map(basePkg))];
  for (let i = 0; i < pkgs.length; i += 25)
    await run(pkgs.slice(i, i + 25).map(p => 'am force-stop ' + shq(p)).join('; ') + ' 2>/dev/null; true');
}

function parseProps(text) {
  const out = [];
  for (let line of String(text || '').split('\n')) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    out.push([line.slice(0, i).trim(), line.slice(i + 1)]);
  }
  return out;
}
const serializeProps = rows => rows.map(([k, v]) => k + '=' + v).join('\n');
const isTargeted = pkg => state.targets.some(t => t === pkg || t.startsWith(pkg + ':'));
const ownFilesFor = pkg => [...state.files.keys()].filter(k => k === pkg || k.startsWith(pkg + ':'));

async function loadConfig() {
  const [tTxt, dirOut] = await Promise.all([
    readText(TARGETS),
    run('ls -1 ' + shq(CFGDIR) + ' 2>/dev/null'),
  ]);
  state.targets = (tTxt || '').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  state.files.clear();
  const names = (dirOut.stdout || '').split('\n').map(l => l.trim()).filter(Boolean);
  const propNames = names.filter(n => n.endsWith('.prop') && n !== 'fix.prop');
  const reads = await Promise.all(propNames.map(n => readText(CFGDIR + '/' + n)));
  propNames.forEach((n, i) => {
    const process = n.slice(0, -5);
    state.files.set(process, { file: CFGDIR + '/' + n, process, props: parseProps(reads[i]) });
  });
  const fixTxt = await readText(FIX);
  state.commonProps = fixTxt === null ? null : parseProps(fixTxt);
}

let saveChain = Promise.resolve();
function saveTargets() {
  saveChain = saveChain.then(() => writeText(TARGETS, state.targets.join('\n') + (state.targets.length ? '\n' : '')));
  return saveChain;
}

const LIB_DEFAULT = [
  { name: 'Pixel 9 Pro', values: {
    MANUFACTURER: 'Google', BRAND: 'google', MODEL: 'Pixel 9 Pro', DEVICE: 'caiman', PRODUCT: 'caiman',
    ID: 'BP4A.250905.014', INCREMENTAL: '13008108',
    FINGERPRINT: 'google/caiman/caiman:15/BP4A.250905.014/13008108:user/release-keys',
    SECURITY_PATCH: '2026-01-05', FIRST_API_LEVEL: '35', TYPE: 'user', TAGS: 'release-keys' } },
  { name: 'Pixel 8', values: {
    MANUFACTURER: 'Google', BRAND: 'google', MODEL: 'Pixel 8', DEVICE: 'shiba', PRODUCT: 'shiba',
    ID: 'UD1A.230803.041', INCREMENTAL: '11784938',
    FINGERPRINT: 'google/shiba/shiba:14/UD1A.230803.041/11784938:user/release-keys',
    SECURITY_PATCH: '2025-08-05', FIRST_API_LEVEL: '34', TYPE: 'user', TAGS: 'release-keys' } },
  { name: 'Galaxy S25', values: {
    MANUFACTURER: 'samsung', BRAND: 'samsung', MODEL: 'SM-S931B', DEVICE: 's931b', PRODUCT: 's931bxxx',
    ID: 'AP3A.260105.014', INCREMENTAL: 'S931BXXU3AYA6',
    FINGERPRINT: 'samsung/s931b/s931b:16/AP3A.260105.014/S931BXXU3AYA6:user/release-keys',
    SECURITY_PATCH: '2026-02-01', FIRST_API_LEVEL: '35', TYPE: 'user', TAGS: 'release-keys' } },
  { name: 'Xiaomi 15', values: {
    MANUFACTURER: 'Xiaomi', BRAND: 'Xiaomi', MODEL: '24129PN74G', DEVICE: 'dada', PRODUCT: 'dada_global',
    ID: 'UKQ1.250103.001', INCREMENTAL: 'V816.0.4.0',
    FINGERPRINT: 'Xiaomi/dada/dada:15/UKQ1.250103.001/V816.0.4.0:user/release-keys',
    SECURITY_PATCH: '2026-01-01', FIRST_API_LEVEL: '35', TYPE: 'user', TAGS: 'release-keys' } },
  { name: 'OnePlus 13', values: {
    MANUFACTURER: 'OnePlus', BRAND: 'OnePlus', MODEL: 'CPH2695', DEVICE: 'OP5E25L1', PRODUCT: 'CPH2695',
    ID: 'AP3A.260105.014', INCREMENTAL: '202601051234',
    FINGERPRINT: 'OnePlus/CPH2695/OP5E25L1:16/AP3A.260105.014/202601051234:user/release-keys',
    SECURITY_PATCH: '2026-02-05', FIRST_API_LEVEL: '35', TYPE: 'user', TAGS: 'release-keys' } },
  { name: 'Nothing Phone (3)', values: {
    MANUFACTURER: 'Nothing', BRAND: 'Nothing', MODEL: 'A059', DEVICE: 'PacMan', PRODUCT: 'PacMan',
    ID: 'BP3A.260105.014', INCREMENTAL: '2601051050',
    FINGERPRINT: 'Nothing/PacMan/PacMan:16/BP3A.260105.014/2601051050:user/release-keys',
    SECURITY_PATCH: '2026-02-01', FIRST_API_LEVEL: '35', TYPE: 'user', TAGS: 'release-keys' } },
];

function getLibrary() {
  try {
    const lib = JSON.parse(localStorage.getItem(LIB_KEY) || 'null');
    if (Array.isArray(lib) && lib.length) return lib;
  } catch (e) {}
  return LIB_DEFAULT;
}

const RAND_BRANDS = [
  ['Google', 'Pixel 9a'], ['Samsung', 'Galaxy A56'], ['Xiaomi', 'Redmi Note 15'],
  ['OnePlus', 'Nord 6'], ['Nothing', 'CMF Phone 3'], ['Motorola', 'Edge 70'],
  ['Sony', 'Xperia 10 VII'], ['realme', 'GT 8'], ['Honor', 'Magic 8 Lite'],
  ['OPPO', 'Reno 15'],
];

function randomIdentity() {
  const [brand, model] = RAND_BRANDS[Math.floor(Math.random() * RAND_BRANDS.length)];
  const dev = 'dev' + Math.random().toString(36).slice(2, 6);
  const sdk = String(33 + Math.floor(Math.random() * 3));
  const yy = 25 + Math.floor(Math.random() * 2);
  const mm = String(1 + Math.floor(Math.random() * 12)).padStart(2, '0');
  const dd = String(1 + Math.floor(Math.random() * 27)).padStart(2, '0');
  const id = 'TP' + yy + 'A.' + mm + dd + '.014';
  const inc = String(Math.floor(Math.random() * 90000000) + 10000000);
  const and = sdk === '33' ? '13' : sdk === '34' ? '14' : '15';
  const brandPath = brand.toLowerCase().replace(/\s+/g, '');
  return {
    MANUFACTURER: brand, BRAND: brand, MODEL: model, DEVICE: dev, PRODUCT: dev,
    ID: id, INCREMENTAL: inc,
    FINGERPRINT: brandPath + '/' + dev + '/' + dev + ':' + and + '/' + id + '/' + inc + ':user/release-keys',
    SECURITY_PATCH: '20' + yy + '-' + mm + '-05',
    FIRST_API_LEVEL: sdk, TYPE: 'user', TAGS: 'release-keys',
  };
}

function decodeB64Utf8(b64) {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  } catch (e) { return ''; }
}

async function loadLabels() {
  const r = await run('CLASSPATH=' + shq(MODDIR + '/labeldex.jar') + ' app_process /system/bin TfLabels 2>/dev/null', true);
  const map = {};
  for (const line of (r.stdout || '').split('\n')) {
    const i = line.indexOf('\t');
    if (i < 1) continue;
    const pkg = line.slice(0, i).trim();
    const label = decodeB64Utf8(line.slice(i + 1).trim());
    if (pkg && label) map[pkg] = label;
  }
  return map;
}

async function loadApps(forceLabels) {
  state.loading = true;
  state.error = '';
  renderApps();
  try {
    let labels = null;
    if (!forceLabels) {
      try {
        const c = JSON.parse(localStorage.getItem(LABEL_CACHE) || 'null');
        if (c && c.map && Date.now() - c.ts < 86400000) labels = c.map;
      } catch (e) {}
    }
    const [pmAll, pmUser, fresh] = await Promise.all([
      run('pm list packages 2>/dev/null', true),
      run('pm list packages -3 2>/dev/null', true),
      labels ? Promise.resolve(null) : loadLabels(),
    ]);
    const parse = r => (r.stdout || '').split('\n').map(l => l.trim().replace(/^package:/, '')).filter(Boolean);
    const all = new Set(parse(pmAll));
    const user = new Set(parse(pmUser));
    if (!all.size) state.error = 'pm list packages returned nothing';
    if (fresh) {
      labels = fresh;
      if (Object.keys(fresh).length) {
        try { localStorage.setItem(LABEL_CACHE, JSON.stringify({ ts: Date.now(), map: fresh })); } catch (e) {}
      }
    }
    labels = labels || {};
    state.apps = [...all]
      .map(pkg => ({ pkg, label: labels[pkg] || pkg, sys: !user.has(pkg) }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
    state.loading = false;
    renderApps();
  } catch (e) {
    state.loading = false;
    state.error = String(e && e.message || e);
    renderApps();
  }
}

let toastTimer = null;
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (isErr ? ' err' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

function visibleApps() {
  const q = state.search.trim().toLowerCase();
  return state.apps.filter(a => {
    if (a.sys && !state.includeSystem) return false;
    return !q || a.label.toLowerCase().includes(q) || a.pkg.toLowerCase().includes(q);
  });
}

function updateCount() {
  const el = $('#count');
  const targeted = new Set(state.targets.map(basePkg)).size;
  const shown = visibleApps().length;
  el.textContent = targeted + ' targeted / ' + shown + ' app' + (shown > 1 ? 's' : '');
}

function renderApps() {
  const list = $('#applist');
  const empty = $('#apps-empty');
  const q = state.search.trim();
  const setEmpty = html => { list.innerHTML = ''; empty.hidden = false; empty.innerHTML = html; };

  if (state.loading) {
    $('#count').textContent = 'Loading…';
    setEmpty('<p>Loading apps…</p>');
    return;
  }
  if (state.error) {
    setEmpty('<p>' + esc(state.error) + '</p><p class="hint">Check root in the manager.</p>');
    return;
  }
  const apps = visibleApps();
  updateCount();
  if (!apps.length) {
    setEmpty(q ? '<p>No app matches “' + esc(q) + '”.</p>' : '<p>No apps found.</p>');
    return;
  }
  empty.hidden = true;
  const frag = document.createDocumentFragment();
  for (const app of apps) {
    const on = isTargeted(app.pkg);
    const own = ownFilesFor(app.pkg).length > 0;
    const el = document.createElement('div');
    el.className = 'item' + (on ? ' on' : '');
    el.dataset.pkg = app.pkg;
    el.innerHTML =
      '<input class="chk" type="checkbox"' + (on ? ' checked' : '') + '>' +
      '<div class="meta">' +
        '<div class="name">' + esc(app.label) + '</div>' +
        '<div class="pkg">' + esc(app.pkg) + (app.sys ? ' · system' : '') + '</div>' +
      '</div>' +
      (own ? '<span class="own">own profile</span>' : '') +
      '<button class="more" type="button" aria-label="Details">⋯</button>';
    frag.appendChild(el);
  }
  list.innerHTML = '';
  list.appendChild(frag);
}

function setRowState(pkg, on) {
  for (const el of document.querySelectorAll('.item')) {
    if (el.dataset.pkg !== pkg) continue;
    el.classList.toggle('on', on);
    const c = el.querySelector('.chk');
    if (c) c.checked = on;
  }
}

async function setTargeted(pkg, checked) {
  if (checked) {
    if (!isTargeted(pkg)) state.targets.push(pkg);
  } else {
    state.targets = state.targets.filter(t => t !== pkg && !t.startsWith(pkg + ':'));
  }
  updateCount();
  let created = false;
  if (checked && state.commonProps === null) {
    const rows = Object.entries(randomIdentity());
    if (await writeText(FIX, serializeProps(rows) + '\n')) {
      state.commonProps = rows;
      created = true;
    }
  }
  if (!await saveTargets()) {
    toast('Write failed', true);
    await loadConfig();
    renderApps();
    return;
  }
  if (created) toast('Common profile created');
}

function setupViewport() {
  const vv = window.visualViewport;
  const apply = () => {
    document.documentElement.style.setProperty('--vv-height', Math.round((vv ? vv.height : window.innerHeight)) + 'px');
    document.documentElement.style.setProperty('--vv-top', Math.round(vv ? vv.offsetTop : 0) + 'px');
  };
  if (vv) {
    vv.addEventListener('resize', apply);
    vv.addEventListener('scroll', apply);
  }
  window.addEventListener('resize', apply);
  apply();
}

document.addEventListener('focusin', e => {
  const modal = e.target.closest && e.target.closest('.modal');
  if (!modal) return;
  setTimeout(() => {
    try { e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    catch (err) { try { e.target.scrollIntoView(); } catch (e2) {} }
  }, 280);
});

function openModal(html, onOpen) {
  const ov = $('#overlay');
  const m = $('#modal');
  m.innerHTML = html;
  ov.hidden = false;
  document.body.style.overflow = 'hidden';
  ov.onclick = e => { if (e.target === ov) closeModal(); };
  if (onOpen) onOpen(m);
}

function closeModal() {
  $('#overlay').hidden = true;
  document.body.style.overflow = '';
  $('#modal').innerHTML = '';
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#overlay').hidden) closeModal();
});

const modalHead = (title, sub) =>
  '<div class="mh"><h2>' + esc(title) + '</h2>' + (sub ? '<p class="hint">' + esc(sub) + '</p>' : '') + '</div>';

function openEditor({ file, title, initialRows, killPkg, killAll, onSaved }) {
  let rows = initialRows.map(([k, v]) => [k, v]);
  let filter = '';
  openModal(
    modalHead(title, 'One field per line: KEY=value.') +
    '<div class="toolbar">' +
      '<select id="ed-lib"></select>' +
      '<button id="ed-libfill" class="btn small" type="button">Fill</button>' +
      '<button id="ed-random" class="btn small" type="button">Random</button>' +
      '<button id="ed-add" class="btn small" type="button">Add</button>' +
    '</div>' +
    '<div class="mrow"><input id="ed-filter" type="search" placeholder="Filter fields" autocomplete="off"></div>' +
    '<div id="ed-rows" class="proptable"></div>' +
    '<div class="foot"><button id="ed-save" class="btn primary" type="button">Save</button>' +
    '<button id="ed-cancel" class="btn" type="button">Cancel</button></div>',
    m => {
      const libSel = m.querySelector('#ed-lib');
      libSel.innerHTML = '<option value="">Choose a template</option>' +
        getLibrary().map((d, i) => '<option value="' + i + '">' + esc(d.name) + '</option>').join('');
      const rowsEl = m.querySelector('#ed-rows');
      const draw = () => {
        rowsEl.innerHTML = '';
        const f = filter.toLowerCase();
        rows.forEach(([k, v], i) => {
          if (f && !k.toLowerCase().includes(f) && !v.toLowerCase().includes(f)) return;
          const r = document.createElement('div');
          r.className = 'prow';
          r.innerHTML =
            '<input class="key" type="text" value="' + esc(k) + '" placeholder="KEY" spellcheck="false">' +
            '<input class="val" type="text" value="' + esc(v) + '" placeholder="value" spellcheck="false">' +
            '<button class="del" type="button" title="Delete">✕</button>';
          r.querySelector('.key').addEventListener('change', e => { rows[i][0] = e.target.value.trim(); });
          r.querySelector('.val').addEventListener('change', e => { rows[i][1] = e.target.value; });
          r.querySelector('.del').addEventListener('click', () => { rows.splice(i, 1); draw(); });
          rowsEl.appendChild(r);
        });
        if (!rowsEl.children.length)
          rowsEl.innerHTML = '<p class="hint">' + (f ? 'No matching fields.' : 'No fields.') + '</p>';
      };
      m.querySelector('#ed-filter').addEventListener('input', e => { filter = e.target.value; draw(); });
      m.querySelector('#ed-add').addEventListener('click', () => {
        rows.push(['', '']);
        filter = '';
        m.querySelector('#ed-filter').value = '';
        draw();
        const inputs = rowsEl.querySelectorAll('.key');
        if (inputs.length) inputs[inputs.length - 1].focus();
      });
      m.querySelector('#ed-libfill').addEventListener('click', () => {
        const d = getLibrary()[Number(libSel.value)];
        if (!d) { toast('Pick a template', true); return; }
        rows = Object.entries(d.values);
        draw();
      });
      m.querySelector('#ed-random').addEventListener('click', () => {
        rows = Object.entries(randomIdentity());
        draw();
      });
      m.querySelector('#ed-cancel').addEventListener('click', closeModal);
      m.querySelector('#ed-save').addEventListener('click', async () => {
        const clean = rows.filter(([k]) => k.trim() && !/[\s=]/.test(k.trim())).map(([k, v]) => [k.trim(), v]);
        if (!clean.length) { toast('Profile is empty', true); return; }
        if (!await writeText(file, serializeProps(clean) + '\n')) { toast('Write failed', true); return; }
        closeModal();
        await loadConfig();
        renderApps();
        if (!$('#page-common').hidden) refreshCommon();
        if (killPkg) await killApp(killPkg);
        if (killAll) await killAllTargeted();
        toast(killPkg ? 'Saved, app stopped' : killAll ? 'Saved, targeted apps stopped' : 'Saved');
        if (onSaved) onSaved();
      });
      draw();
    });
}

function openAppDetail(pkg) {
  const app = state.apps.find(a => a.pkg === pkg) || { pkg, label: pkg, sys: false };
  let procs = state.targets.filter(t => t === pkg || t.startsWith(pkg + ':'));
  const targeted = procs.length > 0;
  const ownKeys = ownFilesFor(pkg);

  openModal(
    modalHead(app.label, app.pkg) +
    '<div class="section"><h3>Targeted processes</h3>' +
      (targeted
        ? '<div id="d-procs"></div>' +
          '<div class="mrow"><input id="d-new" type="text" placeholder="' + esc(pkg) + ':process" autocomplete="off" spellcheck="false">' +
          '<button id="d-add" class="btn small" type="button">Add</button></div>'
        : '<p class="hint">Not targeted. Check it in the list to enable it.</p>') +
    '</div>' +
    '<div class="section"><h3>Profile</h3><div id="d-profile"></div></div>' +
    '<div class="foot">' +
      '<button id="d-stop" class="btn" type="button">Stop app</button>' +
      '<button id="d-close" class="btn" type="button">Close</button>' +
    '</div>',
    m => {
      const drawProcs = () => {
        const el = m.querySelector('#d-procs');
        if (!el) return;
        el.innerHTML = procs.map(t =>
          '<div class="mrow"><input type="text" value="' + esc(t) + '" disabled>' +
          '<button class="btn small danger" type="button" data-rm="' + esc(t) + '">✕</button></div>'
        ).join('');
        for (const b of el.querySelectorAll('[data-rm]')) {
          b.addEventListener('click', async () => {
            const t = b.dataset.rm;
            procs = procs.filter(x => x !== t);
            state.targets = state.targets.filter(x => x !== t);
            await saveTargets();
            setRowState(pkg, isTargeted(pkg));
            updateCount();
            if (!procs.length) { closeModal(); renderApps(); toast(app.label + ' removed'); return; }
            drawProcs();
          });
        }
      };
      if (targeted) drawProcs();

      const addBtn = m.querySelector('#d-add');
      if (addBtn) addBtn.addEventListener('click', async () => {
        const v = m.querySelector('#d-new').value.trim();
        if (!v) return;
        if (v === pkg) { toast('Main process is already targeted', true); return; }
        if (!/^[A-Za-z][\w.]*(:[\w.]+)?$/.test(v)) { toast('Invalid process name', true); return; }
        if (state.targets.includes(v) || procs.includes(v)) { toast('Already targeted', true); return; }
        procs.push(v);
        state.targets.push(v);
        await saveTargets();
        m.querySelector('#d-new').value = '';
        drawProcs();
      });

      const profEl = m.querySelector('#d-profile');
      const drawProfile = () => {
        const f = ownKeys.length ? state.files.get(ownKeys[0]) : null;
        if (!f) {
          profEl.innerHTML =
            '<p class="hint">Uses the common profile <code>fix.prop</code>.</p>' +
            '<div class="row"><button id="d-create" class="btn primary" type="button">Create own profile</button></div>';
          profEl.querySelector('#d-create').addEventListener('click', () => {
            openEditor({
              file: CFGDIR + '/' + pkg + '.prop',
              title: 'Profile — ' + app.label,
              initialRows: Object.entries(randomIdentity()),
              killPkg: pkg,
              onSaved: () => { ownKeys.push(pkg); drawProfile(); },
            });
          });
          return;
        }
        profEl.innerHTML =
          '<p class="hint">File <code>' + esc(f.file.split('/').pop()) + '</code> — ' + f.props.length + ' fields.</p>' +
          '<div class="row"><button id="d-edit" class="btn primary" type="button">Edit</button>' +
          '<button id="d-rm" class="btn danger" type="button">Delete</button></div>';
        profEl.querySelector('#d-edit').addEventListener('click', () => {
          openEditor({
            file: f.file,
            title: 'Profile — ' + app.label,
            initialRows: f.props,
            killPkg: pkg,
            onSaved: () => renderApps(),
          });
        });
        profEl.querySelector('#d-rm').addEventListener('click', async () => {
          await removeFile(f.file);
          ownKeys.length = 0;
          state.files.delete(f.process);
          toast('Profile deleted');
          drawProfile();
          renderApps();
        });
      };
      drawProfile();

      m.querySelector('#d-stop').addEventListener('click', async () => {
        await killApp(pkg);
        toast(app.label + ' stopped');
      });
      m.querySelector('#d-close').addEventListener('click', () => { closeModal(); renderApps(); });
    });
}

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('.tab')) t.classList.remove('active');
    tab.classList.add('active');
    for (const p of document.querySelectorAll('.page')) p.hidden = true;
    $('#page-' + tab.dataset.page).hidden = false;
    if (tab.dataset.page === 'common') refreshCommon();
    if (tab.dataset.page === 'settings') refreshBackupInfo();
  });
});

$('#search').addEventListener('input', e => {
  state.search = e.target.value;
  $('#clear-search').hidden = !state.search;
  renderApps();
});

$('#clear-search').addEventListener('click', () => {
  state.search = '';
  $('#search').value = '';
  $('#clear-search').hidden = true;
  renderApps();
  $('#search').focus();
});

$('#sys-toggle').addEventListener('click', () => {
  state.includeSystem = !state.includeSystem;
  $('#sys-toggle').setAttribute('aria-pressed', state.includeSystem ? 'true' : 'false');
  renderApps();
});

$('#applist').addEventListener('click', e => {
  const item = e.target.closest('.item');
  if (!item) return;
  const pkg = item.dataset.pkg;
  if (e.target.closest('.more')) { openAppDetail(pkg); return; }
  if (e.target.classList.contains('chk')) return;
  const chk = item.querySelector('.chk');
  chk.checked = !chk.checked;
  setRowState(pkg, chk.checked);
  setTargeted(pkg, chk.checked);
});

$('#applist').addEventListener('change', e => {
  if (!e.target.classList.contains('chk')) return;
  const item = e.target.closest('.item');
  if (!item) return;
  setRowState(item.dataset.pkg, e.target.checked);
  setTargeted(item.dataset.pkg, e.target.checked);
});

async function refreshCommon() {
  const txt = await readText(FIX);
  state.commonProps = txt === null ? null : parseProps(txt);
  renderCommon();
  return state.commonProps;
}

function renderCommon() {
  const rows = state.commonProps ? state.commonProps.length : null;
  $('#common-info').innerHTML =
    '<div>Targeted processes: <strong>' + state.targets.length + '</strong>' +
      (state.files.size ? ' — ' + state.files.size + ' with own profile' : '') + '</div>' +
    (rows !== null
      ? '<div>fix.prop: <strong>' + rows + '</strong> fields</div>'
      : '<div>fix.prop: <strong>missing</strong></div>');
}

$('#edit-common').addEventListener('click', () => {
  openEditor({
    file: FIX,
    title: 'Common profile — fix.prop',
    initialRows: state.commonProps || Object.entries(randomIdentity()),
    killAll: true,
  });
});

$('#new-common').addEventListener('click', () => {
  openEditor({ file: FIX, title: 'Common profile — fix.prop', initialRows: Object.entries(randomIdentity()), killAll: true });
});

async function refreshBackupInfo() {
  const r = await run('ls -1d ' + shq(BACKUP) + '/TFBackup-* 2>/dev/null | tail -n 3');
  const lines = (r.stdout || '').split('\n').filter(Boolean);
  $('#backup-info').innerHTML = lines.length
    ? lines.map(l => '<div>' + esc(l.replace(BACKUP + '/', '')) + '</div>').join('')
    : '<div>No backups.</div>';
}

$('#backup-btn').addEventListener('click', async () => {
  const ts = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').slice(0, 12);
  const r = await run('mkdir -p ' + shq(BACKUP + '/TFBackup-' + ts) + ' && cp -a ' + shq(CFGDIR) +
    '/. ' + shq(BACKUP + '/TFBackup-' + ts) + '/ 2>&1 && echo OK');
  if (r.stdout.includes('OK')) { toast('Backed up'); refreshBackupInfo(); }
  else toast('Backup failed', true);
});

$('#restore-btn').addEventListener('click', async () => {
  const r = await run('ls -1d ' + shq(BACKUP) + '/TFBackup-* 2>/dev/null | tail -n 1');
  const src = (r.stdout || '').trim().split('\n')[0];
  if (!src) { toast('No backup found', true); return; }
  const c = await run('cp -a ' + shq(src) + '/. ' + shq(CFGDIR) + '/ 2>&1 && echo OK');
  if (!c.stdout.includes('OK')) { toast('Restore failed', true); return; }
  await loadConfig();
  renderApps();
  if (!$('#page-common').hidden) refreshCommon();
  toast('Restored');
});

$('#library-btn').addEventListener('click', () => {
  openModal(
    modalHead('Device library', 'JSON: each entry has a name and values.') +
    '<div class="mrow"><textarea id="lib-json" spellcheck="false" style="min-height:220px">' +
      esc(JSON.stringify(getLibrary(), null, 2)) + '</textarea></div>' +
    '<div class="foot"><button id="lib-save" class="btn primary" type="button">Save</button>' +
    '<button id="lib-cancel" class="btn" type="button">Cancel</button></div>',
    m => {
      m.querySelector('#lib-cancel').addEventListener('click', closeModal);
      m.querySelector('#lib-save').addEventListener('click', () => {
        try {
          const parsed = JSON.parse(m.querySelector('#lib-json').value);
          if (!Array.isArray(parsed)) throw new Error('array expected');
          localStorage.setItem(LIB_KEY, JSON.stringify(parsed));
          closeModal();
          toast('Library saved');
        } catch (e) { toast('Invalid JSON', true); }
      });
    });
});

$('#library-reset').addEventListener('click', () => {
  localStorage.removeItem(LIB_KEY);
  toast('Library reset');
});

(async function init() {
  setupViewport();
  if (!hasBridge()) { state.loading = false; renderApps(); return; }
  await run('mkdir -p ' + shq(CFGDIR) + ' 2>/dev/null');
  state.loading = true;
  renderApps();
  await loadConfig();
  await loadApps(false);
  if (!$('#page-common').hidden) refreshCommon();
})();
