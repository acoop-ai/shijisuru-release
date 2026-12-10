// シジスル 第44版: 画面（GitHub Pages）と窓口（GAS の doPost）をつなぐ。ログイン・アプリの札（7日）・google.script.run の写し・版の確かめ。
//   信頼境界: だれか・何ができるかは、毎回 窓口が札から決める。ここで覚える役割は、ボタンの出し分けの表示だけ（窓口が同じ操作を断る）。
//   端末に置くのは、アプリの札と、その札で窓口が答えた役割・店だけ。Google の札は置かない（窓口に渡したら捨てる）。
//   窓口から届く文字（店名・メッセージ）は textContent で出す。
(function () {
  'use strict';
  var CFG = window.APP_CONFIG || {};
  var GAS_URL = String(CFG.gasUrl || '');
  var GAS_OK = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(GAS_URL);
  var REDIRECT_URI = String(CFG.oauthRedirectUri || '');
  var SESSION_KEY = 'shijisuru-session-v1';
  var RELOADED_KEY = 'shijisuru-reloaded-v1';
  var GIVEUP_MS = 390000; // 窓口の上限（6分）＋往復。待ちの印と「もう一度」は index.html の読む・書くの決まりのまま
  var VER_EVERY_MS = 20 * 60 * 1000;
  var ROLE_LABEL = { PO: '管理者', HQ: '本部（見るだけ）', STORE: '店' };
  var MSG = {
    lead: '会社の Google アカウントでログインしてください。',
    relogin: 'ログインの期限が切れました。同じアカウントでもう一度ログインすると、続きから保存します。',
    offline: '通信できませんでした。通信を確かめて、もう一度お試しください（入れた物は消えません）。',
    timeout: '時間内に返事がありませんでした。通信を確かめて、もう一度お試しください（入れた物は消えません）。',
    unread: '窓口の返事を読めませんでした。少し待ってから、もう一度お試しください。',
    setup: '窓口の接続先が、まだ設定されていません。'
  };
  var HELP = {
    redirect_going: 'Google のログイン画面へ移ります…', redirect_slow: '画面が移らないときは、もう一度押してください。',
    redirect_failed: 'ログインできませんでした。もう一度お試しください。', redirect_denied: 'ログインが取り消されました。',
    redirect_state: 'ログインをやり直してください。', popup_closed: 'ログインの窓が閉じられました。もう一度押してください。',
    popup_failed_to_open: 'ログインの窓が開けません。窓を止める設定を確かめてください。', gis_missing: 'ログインの部品を読み込めません。通信を確かめてください。',
    slow: '時間がかかっています。もう一度押してください。', unknown: 'ログインできませんでした。もう一度お試しください。'
  };
  var L = window.SjLogin;
  var st = { session: null, principal: null, clientId: '', boot: null, held: [], relogin: false, loggingIn: false, start: null,
             tokenClient: null, tokenJob: null, gis: null, touched: false, fromLogin: false, reloading: false, verTimer: 0 };

  function $(id) { return document.getElementById(id); }
  function err(message, code) { var e = new Error(message); e.code = code || 'ERROR'; return e; }
  function store() { try { return window.localStorage; } catch (e) { return null; } }
  var noStore = { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} };
  function isStandalone() { try { return window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches; } catch (e) { return false; } }

  // ---- 札（アプリの札・7日）----------------------------------------------------------------
  function cleanPrincipal(p) {
    if (!p || typeof p !== 'object' || !Object.prototype.hasOwnProperty.call(ROLE_LABEL, p.role) || typeof p.email !== 'string') return null;
    return { email: p.email.slice(0, 254), role: p.role, roleLabel: ROLE_LABEL[p.role], store: typeof p.store === 'string' ? p.store.slice(0, 80) : '', region: typeof p.region === 'string' ? p.region.slice(0, 20) : '' };
  }
  function readSession() {
    try {
      var o = JSON.parse((store() || noStore).getItem(SESSION_KEY) || 'null');
      if (!o || typeof o.t !== 'string' || !o.e || Date.now() > Number(o.e) - 60000) return null;
      var p = cleanPrincipal(o.p); if (!p) return null;
      return { t: o.t, e: Number(o.e), p: p };
    } catch (e) { return null; }
  }
  function saveSession(o) { st.session = o; try { store().setItem(SESSION_KEY, JSON.stringify(o)); } catch (e) { /* 覚えられない端末は、このタブの間だけ */ } }
  function clearSession(sent) {
    if (sent && st.session && st.session.t !== sent) return; // 返事を待つ間に入り直した＝新しい札は消さない
    st.session = null; try { store().removeItem(SESSION_KEY); } catch (e) { }
  }

  // ---- 窓口への1往復 ---------------------------------------------------------------------------
  function post(bodyText) {
    if (!GAS_OK) return Promise.reject(err(MSG.setup, 'SETUP'));
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, gaveUp = false;
    var tm = ctl ? setTimeout(function () { gaveUp = true; ctl.abort(); }, GIVEUP_MS) : 0;
    return fetch(GAS_URL, { method: 'POST', mode: 'cors', redirect: 'follow', cache: 'no-store', credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: bodyText, signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        if (!r.ok) throw err('通信に失敗しました（' + r.status + '）。少し待ってから、もう一度お試しください。', 'NETWORK');
        return r.text().then(function (raw) { try { return JSON.parse(raw); } catch (e) { throw err(MSG.unread, 'NETWORK'); } });
      }, function () { throw err(gaveUp ? MSG.timeout : MSG.offline, 'NETWORK'); })
      .then(function (res) { clearTimeout(tm); return res; }, function (e) { clearTimeout(tm); throw e; });
  }
  function postJson(obj) { return post(JSON.stringify(obj)); }

  // ---- google.script.run の写し（index.html の呼び方はそのまま。引数は呼んだときに写す＝本物と同じ）----
  function call(action, args, ok, ng, uo) {
    var job = { action: action, argsJson: JSON.stringify(args), ok: ok, ng: ng, uo: uo };
    if (!st.session || st.relogin) { hold(job); return; }
    send(job);
  }
  function send(job) {
    var sent = st.session.t;
    post('{"action":' + JSON.stringify(job.action) + ',"session":' + JSON.stringify(sent) + ',"args":' + job.argsJson + '}').then(function (res) {
      if (res && res.ok === true) { noteWho(res); if (job.ok) job.ok(res.data, job.uo); return; }
      var code = (res && typeof res.code === 'string') ? res.code : 'ERROR';
      if (code === 'SESSION') {
        if (st.session && st.session.t !== sent) { send(job); return; } // 待つ間に入り直した＝新しい札で送り直す
        clearSession(sent); hold(job); return;                           // 呼び出し元へは返さない（お知らせを2つ出さない）。入り直したら送る
      }
      if (job.ng) job.ng(err((res && typeof res.message === 'string') ? res.message : '処理を完了できませんでした。', code), job.uo);
    }, function (e) { if (job.ng) job.ng(e, job.uo); });
  }
  function runner(ok, ng, uo) {
    return new Proxy({}, { get: function (_, p) {
      if (p === 'withSuccessHandler') return function (h) { return runner(h, ng, uo); };
      if (p === 'withFailureHandler') return function (h) { return runner(ok, h, uo); };
      if (p === 'withUserObject') return function (u) { return runner(ok, ng, u); };
      if (typeof p !== 'string' || p === 'then') return undefined;
      return function () { call(p, Array.prototype.slice.call(arguments), ok, ng, uo); };
    } });
  }
  function installRun() { window.google = window.google || {}; if (!window.google.script) window.google.script = { run: runner(null, null, undefined) }; }
  installRun();

  // 名簿で役割・店が変わった（返事ごとに窓口が書く）→ 覚えを直して読み直す（保存を待ってから・1回だけ）
  function noteWho(res) {
    var w = res && res.who, p = st.principal;
    if (!w || !p || st.reloading) return;
    if (w.role === p.role && (w.store || '') === (p.store || '')) return;
    var np = cleanPrincipal({ email: p.email, role: w.role, store: w.store || '', region: '' });
    if (!np || !st.session) return;
    st.reloading = true;
    saveSession({ t: st.session.t, e: st.session.e, p: np });
    reloadAfterSave();
  }
  function reloadAfterSave() { var go = function () { location.reload(); }; if (typeof window.flushThen === 'function') window.flushThen(go); else go(); }

  // ---- ログインの画面 ---------------------------------------------------------------------------
  function setBtn(on, label) { var b = $('sjLoginBtn'); if (!b) return; b.disabled = !on; b.textContent = label; }
  function setHelp(t) { var h = $('sjLoginHelp'); if (h) h.textContent = t || ''; }
  function showLogin(message, relogin) {
    var box = $('sjLogin'); if (!box) return;
    box.classList.toggle('is-relogin', !!relogin);
    $('sjLoginLead').textContent = relogin ? MSG.relogin : MSG.lead;
    var adv = L ? L.inAppAdvice(L.detectBrowser(navigator.userAgent, isStandalone())) : null, ia = $('sjInApp');
    if (adv) { ia.hidden = false; ia.textContent = adv.text + ' ' + location.origin + location.pathname; } else ia.hidden = true;
    box.hidden = false;
    setHelp(message || '');
    ensureBootstrap();
  }
  function hideLogin() { var box = $('sjLogin'); if (box) box.hidden = true; }
  function showChip() {
    var p = st.principal, a = $('sjAcct'); if (!p || !a) return;
    $('sjWho').textContent = '👤 ' + p.email + '（' + p.roleLabel + (p.store ? '・' + p.store : '') + '）';
    a.hidden = false;
  }
  function hold(job) {
    st.held.push(job);
    if (st.relogin) return;
    st.relogin = true;
    showLogin('', true);
  }

  function ensureBootstrap() {
    if (!GAS_OK) { setBtn(false, 'ログインの準備中'); setHelp('窓口の設定が終わると、ログインできます。'); return; }
    if (st.clientId) { if (!st.loggingIn) setBtn(true, 'Googleでログイン'); return; }
    if (st.boot) return;
    setBtn(false, 'ログインの準備中');
    st.boot = postJson({ action: 'bootstrap' }).then(function (res) {
      var id = res && res.ok === true && res.data ? String(res.data.clientId || '') : '';
      if (!/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(id)) throw err('boot');
      st.clientId = id; st.boot = null; if (!st.loggingIn) setBtn(true, 'Googleでログイン');
    }).catch(function () { st.boot = null; setBtn(true, 'もう一度つなぐ'); setHelp('接続先を確かめられません。少し待ってから、もう一度押してください。'); });
  }
  function beginLogin() {
    if (st.loggingIn) return;
    if (!st.clientId) { setHelp(''); ensureBootstrap(); return; }
    var choice = L ? L.chooseMode({ ua: navigator.userAgent, standalone: isStandalone(), redirectUri: REDIRECT_URI, origin: location.origin, hasUnsaved: st.relogin }) : { mode: 'popup' };
    if (choice.mode === 'redirect') {
      var s; try { s = L.randomState(window.crypto); L.rememberState(store(), s, Date.now()); } catch (e) { setHelp(HELP.redirect_failed); return; }
      setBtn(false, 'Googleへ移動しています…'); setHelp(HELP.redirect_going);
      location.assign(L.buildRedirectUrl(st.clientId, REDIRECT_URI, s));
      setTimeout(function () { setBtn(true, 'Googleでログイン'); setHelp(HELP.redirect_slow); }, 15000);
    } else startPopupLogin();
  }
  function loadGis() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
    if (st.gis) return st.gis;
    st.gis = new Promise(function (resolve, reject) {
      var s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = function () { installRun(); resolve(); }; s.onerror = function () { st.gis = null; reject(err('gis')); };
      document.head.appendChild(s);
    });
    return st.gis;
  }
  function startPopupLogin() {
    setBtn(false, 'ログインの窓を開いています…'); setHelp('');
    loadGis().then(function () {
      if (!st.tokenClient) st.tokenClient = google.accounts.oauth2.initTokenClient({ client_id: st.clientId, scope: 'openid email profile', prompt: 'select_account',
        callback: function (r) { if (st.tokenJob) st.tokenJob.onResponse(r); }, error_callback: function (e) { if (st.tokenJob) st.tokenJob.onError(e); } });
      var slow = setTimeout(function () { setBtn(true, 'Googleでログイン'); setHelp(HELP.slow); }, 20000);
      st.tokenJob = {
        onResponse: function (r) { clearTimeout(slow); st.tokenJob = null; if (r && r.access_token) finishLogin(r.access_token); else { setBtn(true, 'Googleでログイン'); setHelp(r && r.error === 'access_denied' ? HELP.redirect_denied : HELP.unknown); } },
        onError: function (e) { var type = (e && e.type) || 'unknown'; setBtn(true, 'Googleでログイン'); if (type === 'popup_closed') { setHelp(HELP.popup_closed); return; } clearTimeout(slow); st.tokenJob = null; setHelp(HELP[type] || HELP.unknown); }
      };
      try { st.tokenClient.requestAccessToken(); } catch (e) { clearTimeout(slow); st.tokenJob = null; setBtn(true, 'Googleでログイン'); setHelp(HELP.unknown); }
    }, function () { setBtn(true, 'Googleでログイン'); setHelp(HELP.gis_missing); });
  }
  /** Google の札を窓口に確かめてもらい、アプリの札を受け取る（Google の札はここで捨てる） */
  function finishLogin(accessToken) {
    st.loggingIn = true; setBtn(false, 'ログインしています…'); setHelp('');
    postJson({ action: 'startSession', data: { accessToken: accessToken } }).then(function (res) {
      if (!res || res.ok !== true || !res.data || typeof res.data.session !== 'string') throw err((res && typeof res.message === 'string') ? res.message : HELP.unknown, (res && res.code) || 'LOGIN');
      var p = cleanPrincipal(res.data.principal); if (!p) throw err(HELP.unknown, 'LOGIN');
      var before = st.principal;
      saveSession({ t: res.data.session, e: Number(res.data.expiresAt) || (Date.now() + 7 * 86400000), p: p });
      st.loggingIn = false;
      if (st.relogin) {
        if (before && before.email === p.email) { st.relogin = false; hideLogin(); var q = st.held; st.held = []; q.forEach(send); }
        else { st.held = []; st.reloading = true; location.reload(); } // ほかのアカウント＝前の人の作業の続きは送らない
        return;
      }
      st.principal = p; hideLogin(); showChip();
      var go = st.start; st.start = null; if (go) go();
    }).catch(function (e) { st.loggingIn = false; setBtn(true, 'Googleでログイン'); setHelp(e && e.message && e.code !== 'ERROR' ? e.message : HELP.unknown); });
  }
  function logout() {
    var go = function () { clearSession(); st.principal = null; st.reloading = true; location.reload(); };
    if (typeof window.flushThen === 'function') window.flushThen(go); else go();
  }

  // ---- 版の確かめ（GitHub Pages は index.html を最大10分覚える。ver.js だけを毎回ちがうアドレスで読む）----
  function verBanner(now, next) {
    var b = $('sjVer');
    if (!b) { b = document.createElement('div'); b.id = 'sjVer'; b.className = 'sj-ver'; b.setAttribute('role', 'status'); document.body.appendChild(b); }
    b.textContent = '新しい版があります（いま ' + now + ' → 新 ' + next + '）';
    var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn btn-sm'; btn.textContent = '読み直す';
    btn.addEventListener('click', reloadAfterSave); b.appendChild(btn);
  }
  window.__sjVer = function (v) {
    var now = typeof window.UI_BUILD === 'string' ? window.UI_BUILD : '';
    v = String(v || '');
    if (!now || !/^[0-9A-Za-z._-]{1,40}$/.test(v) || v === now) return;
    var seen = null; try { seen = window.sessionStorage.getItem(RELOADED_KEY); } catch (e) { }
    if (!st.touched && !st.fromLogin && seen !== v && !st.relogin) {
      var ok = false; try { window.sessionStorage.setItem(RELOADED_KEY, v); ok = true; } catch (e) { }
      if (ok) { location.reload(); return; }
    }
    verBanner(now, v);
  };
  function checkVer() { var s = document.createElement('script'); s.src = 'ver.js?t=' + Date.now(); s.onload = s.onerror = function () { s.remove(); }; document.head.appendChild(s); }
  function startVerWatch() {
    checkVer();
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') checkVer(); });
    st.verTimer = setInterval(checkVer, VER_EVERY_MS);
  }
  ['pointerdown', 'keydown'].forEach(function (t) { window.addEventListener(t, function () { st.touched = true; }, { capture: true, once: true }); });

  // ---- 入口: ログインが済んでから index.html の始まり（appStart）を呼ぶ --------------------------
  var wired = false;
  function wire() {
    if (wired) return; wired = true;
    var b = $('sjLoginBtn'); if (b) b.addEventListener('click', beginLogin);
    var o = $('sjLogout'); if (o) o.addEventListener('click', logout);
  }
  function gate(start) {
    wire();
    st.start = start;
    var hash = window.__sjOauthHash; window.__sjOauthHash = null;
    var redirect = (L && hash) ? L.consumeRedirect(hash, store() || noStore, Date.now()) : null;
    if (hash) st.fromLogin = true;
    startVerWatch();
    if (redirect && redirect.accessToken) { showLogin('', false); finishLogin(redirect.accessToken); return; }
    var s = readSession();
    if (s) { st.session = s; st.principal = s.p; showChip(); st.start = null; start(); return; }
    clearSession();
    showLogin(redirect && redirect.error ? (HELP[redirect.error] || HELP.unknown) : '', false);
  }

  var SJ = { gate: gate, logout: logout };
  Object.defineProperty(SJ, 'principal', { get: function () { return st.principal ? { email: st.principal.email, role: st.principal.role, roleLabel: st.principal.roleLabel, store: st.principal.store, region: st.principal.region } : null; } });
  window.SJ = Object.freeze(SJ);
})();
