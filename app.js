/* الورشة — منطق الواجهة */
(function () {
  'use strict';
  var W = window.Workshop;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('workshop.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('workshop.' + k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('workshop.' + k); } catch (e) {} }
  };
  var settings = Object.assign({ geminiKey: '', ollama: 'http://localhost:11434', engine: 'auto' }, store.get('settings', {}));
  function saveSettings() { store.set('settings', settings); }

  var home = document.getElementById('view-home');
  var taskView = document.getElementById('view-task');

  function showHome() { taskView.hidden = true; home.hidden = false; window.scrollTo(0, 0); }
  function showTask(html) { home.hidden = true; taskView.hidden = false; taskView.innerHTML = html; window.scrollTo(0, 0); }

  function download(name, text, type) {
    var blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }

  function taskHeader(title, sub) {
    return '<div class="taskhead"><button class="back" id="btn-back">← رجوع</button><h2>' + esc(title) + '</h2></div>' +
      (sub ? '<div class="hint" style="margin:-10px 0 16px">' + esc(sub) + '</div>' : '');
  }
  function wireBack() { var b = $('#btn-back'); if (b) b.onclick = showHome; }

  /* ================= الإعدادات ================= */
  function openSettings() {
    showTask(
      taskHeader('الإعدادات', 'المفتاح بيتخزن على جهازك بس — مش بيتبعت لأي حد.') +
      '<div class="panel">' +
      '<h3>مفتاح Gemini</h3>' +
      '<div class="hint">مجاني من Google AI Studio. بيتستخدم في فهرس الروايات. لو سِبته فاضي، الورشة هتشتغل بالموديل المحلي لو موجود.</div>' +
      '<label class="lbl">المفتاح</label>' +
      '<input class="f" id="set-key" type="password" placeholder="AIza…" value="' + esc(settings.geminiKey) + '">' +
      '<div class="row"><button class="btn sm line" id="btn-test-key">اختبر المفتاح</button><span class="logline" id="key-msg"></span></div>' +
      '</div>' +
      '<div class="panel">' +
      '<h3>موديل محلي (Ollama)</h3>' +
      '<div class="hint">لو عندك Ollama على الجهاز، الفهرس هيشتغل من غير إنترنت خالص. العنوان الافتراضي: http://localhost:11434</div>' +
      '<label class="lbl">عنوان Ollama</label>' +
      '<input class="f" id="set-ollama" value="' + esc(settings.ollama) + '" dir="ltr">' +
      '<div class="row"><button class="btn sm line" id="btn-test-ollama">دوّر على الموديلات</button><span class="logline" id="ollama-msg"></span></div>' +
      '</div>' +
      '<div class="row"><button class="btn" id="btn-save-settings">حفظ</button></div>'
    );
    wireBack();
    $('#btn-save-settings').onclick = function () {
      settings.geminiKey = $('#set-key').value.trim();
      settings.ollama = $('#set-ollama').value.trim() || 'http://localhost:11434';
      saveSettings();
      $('#key-msg').textContent = 'اتحفظ على جهازك.';
    };
    $('#btn-test-key').onclick = async function () {
      var k = $('#set-key').value.trim();
      var msg = $('#key-msg');
      if (!k) { msg.textContent = 'مفيش مفتاح.'; return; }
      msg.textContent = 'بجرّب…';
      try {
        var r = await W.pickModel(k);
        if (r.warning) { msg.textContent = 'المفتاح مش شغال: ' + r.warning; }
        else { msg.textContent = 'المفتاح شغال. الموديل: ' + r.model + ' (متاح ' + (r.list || []).length + ' موديل)'; }
      } catch (e) { msg.textContent = 'فشل: ' + e.message; }
    };
    $('#btn-test-ollama').onclick = async function () {
      var msg = $('#ollama-msg');
      msg.textContent = 'بجرّب…';
      try {
        var list = await W.ollamaModels($('#set-ollama').value.trim());
        msg.textContent = list.length ? ('لقيت ' + list.length + ' موديل: ' + list.slice(0, 4).join(', ')) : 'Ollama شغال بس مفيش موديلات محمّلة.';
      } catch (e) { msg.textContent = 'مش لاقي Ollama: ' + e.message + ' — (لو شغال، محتاج تسمح للصفحة: OLLAMA_ORIGINS=*)'; }
    };
  }

  /* ================= فهرس الروايات ================= */
  var indexState = { novel: null, raw: '', fileName: '', result: null, running: false };

  function openIndex() {
    var saved = store.get('indexDraft', null);
    showTask(
      taskHeader('فهرس الروايات', 'رواية واحدة في المرة. الفهرس بيتحفظ، ولو قفلت ترجع تكمّل من نفس المكان.') +
      '<div class="panel">' +
      '<h3>١) الرواية</h3>' +
      '<div class="hint">ملف نصي (.txt) أو ملف فصول (.json) زي ملفات موقعك، أو الزق النص هنا.</div>' +
      '<input type="file" id="idx-file" accept=".txt,.json,.md" hidden>' +
      '<div class="row" style="margin-top:0"><button class="btn sm line" id="idx-pick">اختار ملف</button><span class="logline" id="idx-fname">مفيش ملف مختار</span></div>' +
      '<label class="lbl">أو النص</label>' +
      '<textarea class="f" id="idx-text" placeholder="الزق نص الرواية هنا…" style="min-height:120px">' + (saved ? esc(saved) : '') + '</textarea>' +
      '<div class="kv" id="idx-info"><span>لسه مفيش نص</span></div>' +
      '</div>' +
      '<div class="panel">' +
      '<h3>٢) المحرك</h3>' +
      '<div class="hint">Gemini أسرع وأدق. الموديل المحلي بيشتغل من غير إنترنت بس أبطأ.</div>' +
      '<select class="f" id="idx-engine">' +
      '<option value="auto">تلقائي (المحلي لو موجود، وإلا Gemini)</option>' +
      '<option value="gemini">Gemini (محتاج مفتاح)</option>' +
      '<option value="ollama">موديل محلي Ollama</option>' +
      '</select>' +
      '<div class="row"><button class="btn" id="idx-start">ابدأ الفهرس</button><button class="btn sm line" id="idx-reset">مسح التقدّم</button></div>' +
      '<div class="prog"><i id="idx-bar"></i></div>' +
      '<div class="logline" id="idx-log"></div>' +
      '</div>' +
      '<div id="idx-out"></div>'
    );
    wireBack();
    var ta = $('#idx-text'), info = $('#idx-info');
    function refresh() {
      var raw = ta.value || '';
      if (raw.trim().length < 60) { info.innerHTML = '<span>لسه مفيش نص كفاية</span>'; indexState.novel = null; return; }
      try {
        indexState.novel = W.splitChapters(raw, indexState.fileName || '');
        info.innerHTML = '<span>الرواية: <b>' + esc(indexState.novel.title) + '</b></span><span>الفصول: <b>' + indexState.novel.chapters.length + '</b></span><span>الحروف: <b>' + raw.length.toLocaleString('ar-EG') + '</b></span>';
      } catch (e) { info.innerHTML = '<span>مش عارف أقرا النص: ' + esc(e.message) + '</span>'; }
    }
    ta.oninput = function () { store.set('indexDraft', ta.value.slice(0, 400000)); refresh(); };
    refresh();
    $('#idx-pick').onclick = function () { $('#idx-file').click(); };
    $('#idx-file').onchange = function (ev) {
      var f = ev.target.files[0]; if (!f) return;
      $('#idx-fname').textContent = f.name;
      indexState.fileName = f.name;
      var rd = new FileReader();
      rd.onload = function () { ta.value = String(rd.result || ''); refresh(); };
      rd.readAsText(f, 'utf-8');
    };
    $('#idx-reset').onclick = function () { store.del('indexProgress'); $('#idx-log').textContent = 'اتمسح التقدّم.'; };
    $('#idx-start').onclick = startIndex;
  }

  async function startIndex() {
    if (indexState.running) return;
    var novel = indexState.novel;
    if (!novel || !novel.chapters.length) { $('#idx-log').textContent = 'محتاج نص فيه فصول الأول.'; return; }
    var mode = $('#idx-engine').value;
    var key = (settings.geminiKey || '').trim();
    var engine = mode;
    if (mode === 'auto') {
      engine = 'gemini';
      try { var list = await W.ollamaModels(settings.ollama); if (list.length) engine = 'ollama'; } catch (e) { engine = 'gemini'; }
      if (engine === 'gemini' && !key) { engine = 'ollama'; }
    }
    if (engine === 'gemini' && !key) {
      $('#idx-log').innerHTML = 'محتاج مفتاح Gemini — حطه في <b>الإعدادات</b>، أو شغّل Ollama على جهازك.';
      return;
    }
    var progKey = 'indexProgress:' + novel.title + ':' + novel.chapters.length;
    var resume = store.get(progKey, {});
    indexState.running = true;
    $('#idx-start').disabled = true;
    var bar = $('#idx-bar'), log = $('#idx-log');
    try {
      var res = await W.indexNovel({
        engine: engine, key: key, ollama: settings.ollama,
        chapters: novel.chapters, title: novel.title, resume: resume,
        onProgress: function (p) {
          if (p.phase === 'chapter') {
            bar.style.width = Math.round((p.index / p.total) * 100) + '%';
            log.textContent = 'بيشتغل على ' + (p.index + 1) + ' من ' + p.total + ': ' + p.chapter.title;
          } else if (p.phase === 'saved') {
            resume[p.index] = p.partial; store.set(progKey, resume);
            bar.style.width = Math.round(((p.index + 1) / p.total) * 100) + '%';
          } else if (p.phase === 'retry') {
            log.textContent = 'استنى شوية… إعادة محاولة (' + p.attempt + ')';
          }
        }
      });
      indexState.result = res;
      bar.style.width = '100%';
      log.textContent = 'خلص.';
      renderIndexResult(res);
      var box = $('#idx-out'); if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
      store.del(progKey);
    } catch (e) {
      log.textContent = 'وقفت: ' + e.message;
    } finally {
      indexState.running = false;
      $('#idx-start').disabled = false;
    }
  }

  function renderIndexResult(res) {
    var out = $('#idx-out');
    var errs = (res.errors || []).length;
    out.innerHTML =
      '<div class="panel">' +
      '<h3>الفهرس جاهز</h3>' +
      '<div class="kv"><span>شخصيات: <b>' + res.characters.length + '</b></span><span>أماكن: <b>' + res.places.length + '</b></span><span>أحداث: <b>' + res.events.length + '</b></span><span>فصول: <b>' + res.chapters.length + '</b></span><span>المحرك: <b>' + (res.engine === 'ollama' ? 'موديل محلي' : 'Gemini') + '</b></span>' + (errs ? '<span style="color:#e6a29b">فصول فيها مشاكل: <b>' + errs + '</b></span>' : '') + '</div>' +
      '<div class="row">' +
      '<button class="btn sm" id="idx-dl-html">تنزيل صفحة الفهرس</button>' +
      '<button class="btn sm line" id="idx-dl-json">تنزيل JSON</button>' +
      '<button class="btn sm line" id="idx-preview">معاينة هنا</button>' +
      '</div>' +
      '<div id="idx-frame" style="margin-top:14px"></div>' +
      '</div>';
    $('#idx-dl-html').onclick = function () { download('فهرس-' + res.title + '.html', W.buildIndexHtml(res), 'text/html;charset=utf-8'); };
    $('#idx-dl-json').onclick = function () { download('فهرس-' + res.title + '.json', JSON.stringify(res, null, 2), 'application/json;charset=utf-8'); };
    $('#idx-preview').onclick = function () {
      var html = W.buildIndexHtml(res);
      var box = $('#idx-frame');
      box.innerHTML = '<iframe style="width:100%;height:620px;border:1px solid rgba(255,255,255,.1);border-radius:12px;background:#07070a" srcdoc="' + html.replace(/"/g, '&quot;') + '"></iframe>';
    };
  }


  /* ================= فحص الموقع ================= */
  var siteState = { urls: [], result: null, running: false };

  function openSite() {
    var saved = store.get('siteUrls', null);
    var def = (saved && saved.length ? saved : ['https://seemoova-source.github.io/siraj-web/']).join('\n');
    showTask(
      taskHeader('فحص الموقع', 'بيفتح كل صفحة ويقولك إيه اللي مكسور أو ناقص. مفيش مفتاح ولا تسجيل.') +
      '<div class="panel">' +
      '<h3>الصفحات</h3>' +
      '<div class="hint">سطر لكل صفحة. أو اكتب رابط الموقع ودوس «جيب صفحات موقفي» — هيقرا sitemap.xml.</div>' +
      '<textarea class="f" id="site-urls" dir="ltr" style="min-height:120px">' + esc(def) + '</textarea>' +
      '<div class="row">' +
      '<button class="btn" id="site-run">افحص</button>' +
      '<button class="btn sm line" id="site-sitemap">جيب صفحات موقفي</button>' +
      '<input class="f" id="site-base" dir="ltr" style="max-width:320px" value="https://seemoova-source.github.io/siraj-web/">' +
      '</div>' +
      '<div class="prog"><i id="site-bar"></i></div>' +
      '<div class="logline" id="site-log"></div>' +
      '</div>' +
      '<div id="site-out"></div>'
    );
    wireBack();
    $('#site-sitemap').onclick = async function () {
      var base = $('#site-base').value.trim();
      var log = $('#site-log');
      log.textContent = 'بجيب الصفحات…';
      try {
        var urls = await W.sitemapUrls(base);
        $('#site-urls').value = urls.join('\n');
        log.textContent = 'لقيت ' + urls.length + ' صفحة.';
      } catch (e) { log.textContent = 'فشل: ' + e.message; }
    };
    $('#site-run').onclick = runSite;
  }

  async function runSite() {
    if (siteState.running) return;
    var urls = $('#site-urls').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!urls.length) { $('#site-log').textContent = 'محتاج صفحة واحدة على الأقل.'; return; }
    store.set('siteUrls', urls);
    siteState.running = true;
    $('#site-run').disabled = true;
    var bar = $('#site-bar'), log = $('#site-log'), out = $('#site-out');
    out.innerHTML = '';
    var started = Date.now();
    try {
      var res = await W.auditSite(urls, {
        maxLinks: 25,
        onProgress: function (p) {
          if (p.phase === 'start') {
            bar.style.width = Math.round((p.index / p.total) * 100) + '%';
            log.textContent = 'بفحص ' + (p.index + 1) + ' من ' + p.total + ': ' + p.url;
          } else if (p.phase === 'done') {
            bar.style.width = Math.round(((p.index + 1) / p.total) * 100) + '%';
          }
        }
      });
      siteState.result = res;
      bar.style.width = '100%';
      log.textContent = 'خلص في ' + Math.round((Date.now() - started) / 1000) + ' ثانية.';
      renderSiteResult(res);
      var sbox = $('#site-out'); if (sbox) sbox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      log.textContent = 'وقفت: ' + e.message;
    } finally {
      siteState.running = false;
      $('#site-run').disabled = false;
    }
  }

  function scoreClass(n) { return n >= 90 ? 's-good' : (n >= 70 ? 's-mid' : 's-bad'); }

  function renderSiteResult(res) {
    var out = $('#site-out');
    var html = '<div class="panel"><h3>النتيجة</h3><div class="kv">' +
      '<span>صفحات: <b>' + res.summary.pages + '</b></span>' +
      '<span>متوسط: <b>' + res.summary.avgScore + '/100</b></span>' +
      '<span>أخطاء: <b>' + res.summary.error + '</b></span>' +
      '<span>تنبيهات: <b>' + res.summary.warn + '</b></span>' +
      '<span>ملاحظات: <b>' + res.summary.info + '</b></span>' +
      '</div><div class="row"><button class="btn sm" id="site-dl">تنزيل التقرير (JSON)</button></div></div>';
    res.pages.forEach(function (p) {
      var name = p.url.replace(/^https?:\/\//, '');
      html += '<div class="panel"><div class="res-row" style="margin:0">' +
        '<span class="score ' + scoreClass(p.score) + '">' + p.score + '</span>' +
        '<span class="u">' + esc(name) + '</span>' +
        '<span style="font-size:12px;color:#a49c8c">' + (p.issues.length ? p.issues.length + ' ملاحظة' : 'نضيفة') + '</span>' +
        '</div>';
      if (p.issues.length) {
        p.issues.forEach(function (i) {
          var cls = i.severity === 'error' ? 'err' : (i.severity === 'warn' ? 'warn' : '');
          html += '<div class="issue ' + cls + '">' + esc(i.message) + (i.detail ? '<div class="d">' + esc(i.detail) + '</div>' : '') + '</div>';
        });
      }
      html += '</div>';
    });
    out.innerHTML = html;
    $('#site-dl').onclick = function () { download('فحص-الموقع.json', JSON.stringify(res, null, 2), 'application/json;charset=utf-8'); };
  }

  /* ================= فحص الأمان ================= */
  var secState = { result: null, running: false };

  function openSecurity() {
    var saved = store.get('secRepo', null) || { owner: 'seemoova-source', repo: 'siraj-web', branch: 'main' };
    showTask(
      taskHeader('فحص الأمان', 'بيدوّر على أسرار مكتوبة بالغلط في كود موقعك، وملفات حساسة، وروابط غير آمنة، وشهادة الموقع.') +
      '<div class="panel">' +
      '<h3>الريبو</h3>' +
      '<div class="hint">بيقرا ملفات الريبو من GitHub مباشرة. مفيش أي تعديل — قراءة بس.</div>' +
      '<div class="row" style="margin-top:0">' +
      '<input class="f" id="sec-owner" dir="ltr" style="max-width:220px" value="' + esc(saved.owner) + '" placeholder="owner">' +
      '<input class="f" id="sec-repo" dir="ltr" style="max-width:220px" value="' + esc(saved.repo) + '" placeholder="repo">' +
      '<input class="f" id="sec-branch" dir="ltr" style="max-width:140px" value="' + esc(saved.branch) + '" placeholder="main">' +
      '</div>' +
      '<label class="lbl">روابط تتفحص شهادتها (اختياري)</label>' +
      '<textarea class="f" id="sec-urls" dir="ltr" style="min-height:70px">https://seemoova-source.github.io/siraj-web/</textarea>' +
      '<div class="row"><button class="btn" id="sec-run">افحص</button></div>' +
      '<div class="prog"><i id="sec-bar"></i></div>' +
      '<div class="logline" id="sec-log"></div>' +
      '</div>' +
      '<div id="sec-out"></div>'
    );
    wireBack();
    $('#sec-run').onclick = runSecurity;
  }

  var SECRET_PATTERNS = [
    { re: /AIza[0-9A-Za-z_\-]{35}/g, name: 'مفتاح Google API' },
    { re: /sk-[A-Za-z0-9]{20,}/g, name: 'مفتاح OpenAI' },
    { re: /gh[pousr]_[A-Za-z0-9]{30,}/g, name: 'توكن GitHub' },
    { re: /AKIA[0-9A-Z]{16}/g, name: 'مفتاح AWS' },
    { re: /-----BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY-----/g, name: 'مفتاح خاص (private key)' },
    { re: /xox[baprs]-[A-Za-z0-9\-]{10,}/g, name: 'توكن Slack' },
    { re: /(?:password|passwd|pwd)\s*[:=]\s*["'][^"']{6,}["']/gi, name: 'كلمة سر مكتوبة في الكود' }
  ];

  async function runSecurity() {
    if (secState.running) return;
    var owner = $('#sec-owner').value.trim(), repo = $('#sec-repo').value.trim(), branch = $('#sec-branch').value.trim() || 'main';
    var urls = $('#sec-urls').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!owner || !repo) { $('#sec-log').textContent = 'اكتب اسم الحساب والريبو.'; return; }
    store.set('secRepo', { owner: owner, repo: repo, branch: branch });
    secState.running = true;
    $('#sec-run').disabled = true;
    var bar = $('#sec-bar'), log = $('#sec-log'), out = $('#sec-out');
    out.innerHTML = '';
    var findings = [];
    function add(sev, title, detail, where) { findings.push({ severity: sev, title: title, detail: detail || '', where: where || '' }); }
    try {
      log.textContent = 'بقرا ملفات الريبو…';
      bar.style.width = '12%';
      var api = 'https://api.github.com/repos/' + owner + '/' + repo;
      var tr = await fetch(api + '/git/trees/' + branch + '?recursive=1');
      if (!tr.ok) {
        var msg = tr.status === 404 ? 'الريبو مش موجود أو الاسم غلط' : (tr.status === 403 ? 'GitHub رافض الطلبات دلوقتي (حد أقصى للمحاولات) — استنى شوية' : 'فشل قراءة الريبو (' + tr.status + ')');
        throw new Error(msg);
      }
      var tree = await tr.json();
      var files = (tree.tree || []).filter(function (f) { return f.type === 'blob'; });
      bar.style.width = '30%';
      log.textContent = 'لقيت ' + files.length + ' ملف. بفحص الأسماء…';

      var risky = [
        { re: /(^|\/)\.env(\.|$)/i, name: 'ملف .env (مفاتيح البيئة)' },
        { re: /(^|\/)(id_rsa|id_dsa|id_ecdsa|id_ed25519)$/i, name: 'مفتاح SSH خاص' },
        { re: /\.(pem|key|pfx|p12)$/i, name: 'ملف مفتاح/شهادة' },
        { re: /\.(jks|keystore)$/i, name: 'ملف keystore' },
        { re: /(^|\/)(\.htpasswd|\.htaccess)$/i, name: 'ملف حماية قديم' },
        { re: /\.(sql|bak|dump|old|backup)$/i, name: 'نسخة احتياطية/قاعدة بيانات' },
        { re: /(^|\/)(secrets?|credentials?|passwords?)\.(json|ya?ml|txt)$/i, name: 'ملف أسرار' }
      ];
      var riskyHits = 0;
      files.forEach(function (f) {
        risky.forEach(function (r) {
          if (r.re.test(f.path)) { riskyHits++; if (riskyHits <= 20) add('error', 'ملف حساس مكشوف: ' + r.name, f.path, f.path); }
        });
      });
      if (files.some(function (f) { return f.path.indexOf('.git/') === 0; })) add('error', 'مجلد .git مكشوف في الموقع', 'ده معناه إن كودك كله وتاريخه متاح لأي حد', '.git/');

      bar.style.width = '45%';
      var textExt = /\.(js|html|css|json|md|txt|yml|yaml|env|xml|ts|kt|java|py|dart|gradle|properties)$/i;
      var scanList = files.filter(function (f) { return textExt.test(f.path) && f.size < 300000; });
      var maxScan = Math.min(scanList.length, 60);
      var scanned = 0;
      for (var i = 0; i < maxScan; i++) {
        var f = scanList[i];
        log.textContent = 'بفحص محتوى ' + (i + 1) + ' من ' + maxScan + ': ' + f.path;
        bar.style.width = (45 + Math.round((i / maxScan) * 35)) + '%';
        try {
          var raw = await fetch('https://raw.githubusercontent.com/' + owner + '/' + repo + '/' + branch + '/' + f.path);
          if (!raw.ok) continue;
          var text = await raw.text(); scanned++;
          SECRET_PATTERNS.forEach(function (p) {
            var m = text.match(p.re);
            if (m) add('error', 'يمكن يكون فيه ' + p.name, m.length + ' مطابقة — أول واحدة: ' + String(m[0]).slice(0, 12) + '…', f.path);
          });
          if (/\.html?$/i.test(f.path)) {
            var httpLinks = (text.match(/href=["']http:\/\//gi) || []).length;
            if (httpLinks) add('warn', httpLinks + ' لينك http غير آمن', 'الصفحة شغالة https واللينك http', f.path);
          }
        } catch (e) { /* skip file */ }
      }

      bar.style.width = '85%';
      for (var u = 0; u < urls.length; u++) {
        log.textContent = 'بفحص شهادة ' + urls[u];
        try {
          await fetch(urls[u], { mode: 'cors', cache: 'no-store' });
          add('info', 'الشهادة سليمة: ' + urls[u].replace(/^https?:\/\//, ''), 'المتصفح قبل شهادة الموقع وفتحه', urls[u]);
        } catch (e) {
          add('error', 'مشكلة في شهادة أو الوصول: ' + urls[u].replace(/^https?:\/\//, ''), String(e.message || e), urls[u]);
        }
      }
      bar.style.width = '100%';
      log.textContent = 'خلص.';
      secState.result = { owner: owner, repo: repo, branch: branch, files: files.length, scanned: scanned, findings: findings, created: new Date().toISOString() };
      renderSecResult(secState.result);
      var cbox = $('#sec-out'); if (cbox) cbox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      log.textContent = 'وقفت: ' + e.message;
    } finally {
      secState.running = false;
      $('#sec-run').disabled = false;
    }
  }

  function renderSecResult(res) {
    var out = $('#sec-out');
    var errs = res.findings.filter(function (f) { return f.severity === 'error'; }).length;
    var warns = res.findings.filter(function (f) { return f.severity === 'warn'; }).length;
    var html = '<div class="panel"><h3>النتيجة</h3><div class="kv">' +
      '<span>ملفات في الريبو: <b>' + res.files + '</b></span><span>اتفحص محتواها: <b>' + res.scanned + '</b></span>' +
      '<span>مشاكل: <b style="color:#e6a29b">' + errs + '</b></span>' +
      '<span>تنبيهات: <b>' + warns + '</b></span>' +
      '<span>ملاحظات: <b>' + (res.findings.length - errs - warns) + '</b></span>' +
      '</div><div class="row"><button class="btn sm" id="sec-dl">تنزيل التقرير (JSON)</button></div></div>';
    if (!res.findings.length) html += '<div class="panel"><div class="issue">مفيش أي حاجة مقلقة في الفحص ده.</div></div>';
    res.findings.forEach(function (f) {
      var cls = f.severity === 'error' ? 'err' : (f.severity === 'warn' ? 'warn' : '');
      html += '<div class="issue ' + cls + '">' + esc(f.title) + (f.detail ? '<div class="d">' + esc(f.detail) + '</div>' : '') + (f.where ? '<div class="d" dir="ltr" style="text-align:left;font-family:Consolas,monospace">' + esc(f.where) + '</div>' : '') + '</div>';
    });
    out.innerHTML = html;
    $('#sec-dl').onclick = function () { download('فحص-الأمان.json', JSON.stringify(res, null, 2), 'application/json;charset=utf-8'); };
  }


  /* ================= اسأل Gemini ================= */
  function openAsk() {
    showTask(
      taskHeader('اسأل Gemini', 'سؤال مباشر لموديل Gemini بمفتاحك المجاني. لو لزقت نص، هيسأل عنه هو.') +
      '<div class="panel">' +
      '<label class="lbl">السؤال</label>' +
      '<textarea class="f" id="ask-q" placeholder="مثال: لخّص الفصل ده في ٥ سطور" style="min-height:80px"></textarea>' +
      '<label class="lbl">نص تسأل عنه (اختياري)</label>' +
      '<textarea class="f" id="ask-ctx" placeholder="الزق فصل من روايتك هنا…" style="min-height:130px"></textarea>' +
      '<div class="row"><button class="btn" id="ask-run">اسأل</button><button class="btn sm line" id="ask-copy" hidden>نسخ الرد</button><span class="logline" id="ask-log"></span></div>' +
      '</div>' +
      '<div class="panel" id="ask-out" hidden><h3>الرد</h3><div id="ask-text" style="white-space:pre-wrap;font-size:14px;line-height:1.95;color:#e9e3d6"></div></div>'
    );
    wireBack();
    $('#ask-run').onclick = async function () {
      var q = $('#ask-q').value.trim();
      var log = $('#ask-log');
      if (!q) { log.textContent = 'اكتب سؤال الأول.'; return; }
      var key = (settings.geminiKey || '').trim();
      if (!key) { log.innerHTML = 'محتاج مفتاح Gemini — حطه في <b>الإعدادات</b>.'; return; }
      $('#ask-run').disabled = true;
      log.textContent = 'بيسأل…';
      try {
        var ans = await W.geminiAsk({ key: key, question: q, context: $('#ask-ctx').value });
        $('#ask-text').textContent = ans;
        $('#ask-out').hidden = false;
        $('#ask-copy').hidden = false;
        log.textContent = '';
      } catch (e) {
        log.textContent = 'فشل: ' + e.message;
      } finally {
        $('#ask-run').disabled = false;
      }
    };
    $('#ask-copy').onclick = async function () {
      try { await navigator.clipboard.writeText($('#ask-text').textContent); $('#ask-log').textContent = 'اتنسخ.'; }
      catch (e) { $('#ask-log').textContent = 'المتصفح منع النسخ — اختار النص بإيدك.'; }
    };
  }

  /* ================= عن البرنامج ================= */
  function openAbout() {
    var rows = [
      ['النسخة', '٠.٣'],
      ['بيعمل إيه', 'أربع مهام على رواياتك ومواقعك: فهرس الروايات، فحص الموقع، فحص الأمان، واسأل Gemini.'],
      ['بيشتغل إزاي', 'تفتح «الورشة.bat» في نافذة مستقلة (كروم أو إيدج). مفيش تثبيت ولا تعديل على النظام.'],
      ['الخصوصية', 'المفتاح بيتخزن على جهازك بس، ومفيش أي إرسال لحد غير لخدمة Gemini اللي إنت بتستخدمها.'],
      ['التكلفة', 'مجاني بالكامل. مفيش اشتراك ولا رصيد ولا تنزيلات كبيرة.'],
      ['مين عمله', 'حمدي خالد.']
    ];
    showTask(
      taskHeader('عن البرنامج') +
      '<div class="panel">' +
      '<div class="about-name">الورشة</div>' +
      '<div class="about-credit">فكرة وإنشاء وتصميم: حمدي خالد</div>' +
      '<div class="about-sub">ورشة عربية خفيفة على ويندوز</div>' +
      rows.map(function (r) { return '<div class="about-row"><b>' + esc(r[0]) + '</b><span>' + esc(r[1]) + '</span></div>'; }).join('') +
      '</div>'
    );
    wireBack();
  }

  /* ================= التوجيه ================= */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-open]');
    if (!b) return;
    var t = b.getAttribute('data-open');
    if (t === 'index') openIndex();
    else if (t === 'ask') openAsk();
    else if (t === 'site') openSite();
    else if (t === 'security') openSecurity();
  });
  var gear = document.getElementById('btn-settings');
  if (gear) gear.onclick = openSettings;
  var about = document.getElementById('btn-about');
  if (about) about.onclick = openAbout;

  window.WorkshopUI = { openIndex: openIndex, openAsk: openAsk, openSite: openSite, openSecurity: openSecurity, openSettings: openSettings, openAbout: openAbout, showHome: showHome, settings: function () { return settings; } };
})();
