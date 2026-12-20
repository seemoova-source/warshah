/* الورشة — محرك فحص الموقع. بيشتغل في المتصفح بالكامل، بدون أي مفتاح وبدون سيرفر. */
(function (global) {
  'use strict';

  const T = (ms) => new Promise((r) => setTimeout(r, ms));

  function withTimeout(promise, ms, label) {
    let t;
    const timeout = new Promise((_, rej) => {
      t = setTimeout(() => rej(new Error('انتهى الوقت (' + (label || '') + ')')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
  }

  async function fetchPage(url, opts = {}) {
    const started = performance.now();
    const res = await withTimeout(fetch(url, {
      method: opts.method || 'GET',
      cache: 'no-store',
      redirect: 'follow',
      headers: opts.headers || {}
    }), opts.timeout || 20000, url);
    let body = '';
    if ((opts.method || 'GET') === 'GET') {
      body = await res.text();
    }
    return { res, body, ms: Math.round(performance.now() - started) };
  }

  function normUrl(href, base) {
    try {
      const u = new URL(href, base);
      u.hash = '';
      return u.href;
    } catch (e) { return null; }
  }

  async function checkLink(url, timeout) {
    try {
      let r = await fetchPage(url, { method: 'HEAD', timeout });
      if (r.res.status === 405 || r.res.status === 403 || r.res.status === 501) {
        r = await fetchPage(url, { method: 'GET', timeout });
      }
      return { url, status: r.res.status, ok: r.res.ok, ms: r.ms };
    } catch (e) {
      return { url, status: 0, ok: false, error: String(e.message || e) };
    }
  }

  async function pool(items, worker, limit) {
    const out = new Array(items.length);
    let i = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await worker(items[idx], idx);
      }
    });
    await Promise.all(runners);
    return out;
  }

  const SEV = { error: 'خطأ', warn: 'تنبيه', info: 'معلومة' };

  function issue(list, severity, code, message, detail) {
    list.push({ severity, code, message, detail: detail || '' });
  }

  async function auditPage(url, options = {}) {
    const maxLinks = options.maxLinks || 40;
    const issues = [];
    const stats = { url };

    let page;
    try {
      page = await fetchPage(url);
    } catch (e) {
      issue(issues, 'error', 'unreachable', 'الصفحة مش بتفتح خالص', String(e.message || e));
      return { url, ok: false, status: 0, issues, stats, score: 0 };
    }

    const res = page.res;
    stats.status = res.status;
    stats.ms = page.ms;
    stats.bytes = new Blob([page.body]).size;

    if (!res.ok) {
      issue(issues, 'error', 'http-status', 'الصفحة بترجّع كود ' + res.status, res.statusText || '');
      return { url, ok: false, status: res.status, issues, stats, score: 0 };
    }

    const doc = new DOMParser().parseFromString(page.body, 'text/html');
    const q = (s) => doc.querySelector(s);
    const qa = (s) => Array.from(doc.querySelectorAll(s));

    const title = (q('title') && q('title').textContent || '').trim();
    const desc = (q('meta[name="description"]') || {}).content || '';
    const htmlLang = (doc.documentElement.getAttribute('lang') || '').trim();
    const htmlDir = (doc.documentElement.getAttribute('dir') || '').trim();
    const viewport = (q('meta[name="viewport"]') || {}).content || '';
    const canonical = (q('link[rel="canonical"]') || {}).href || '';
    const ogTitle = (q('meta[property="og:title"]') || {}).content || '';
    const ogImage = (q('meta[property="og:image"]') || {}).content || '';
    const imgs = qa('img');
    const noAlt = imgs.filter((i) => !i.getAttribute('alt') || !i.getAttribute('alt').trim());
    const links = qa('a[href]');
    const scripts = qa('script[src]');
    const inlineScripts = qa('script:not([src])');
    const h1 = qa('h1');
    const charset = (q('meta[charset]') || {}).getAttribute ? (q('meta[charset]').getAttribute('charset') || '') : '';

    stats.title = title;
    stats.links = links.length;
    stats.images = imgs.length;
    stats.scripts = scripts.length;

    if (!title) issue(issues, 'error', 'no-title', 'الصفحة ملهاش عنوان (title)', 'العنوان هو اللي بيظهر في نتيجة جوجل وفي تاب المتصفح');
    else if (title.length > 70) issue(issues, 'warn', 'long-title', 'العنوان طويل (' + title.length + ' حرف)', 'الأفضل أقل من ٦٠ حرف عشان ما يتقصّش في جوجل');

    if (!desc) issue(issues, 'warn', 'no-desc', 'مفيش وصف للصفحة (meta description)', 'الوصف هو السطر اللي بيظهر تحت العنوان في جوجل');
    else if (desc.length > 170) issue(issues, 'warn', 'long-desc', 'الوصف طويل (' + desc.length + ' حرف)', '');

    if (!htmlLang) issue(issues, 'warn', 'no-lang', 'مفيش لغة محددة للصفحة (lang)', 'المفروض <html lang="ar">');
    else if (!/^ar/i.test(htmlLang)) issue(issues, 'info', 'lang-not-ar', 'لغة الصفحة "' + htmlLang + '" مش عربي', '');

    if (!htmlDir) issue(issues, 'warn', 'no-dir', 'مفيش اتجاه محدد (dir)', 'المفروض <html dir="rtl"> للمحتوى العربي');
    else if (htmlDir.toLowerCase() !== 'rtl') issue(issues, 'warn', 'dir-not-rtl', 'اتجاه الصفحة "' + htmlDir + '" مش من اليمين', '');

    if (!viewport) issue(issues, 'warn', 'no-viewport', 'مفيش ضبط للعرض على الموبايل (viewport)', 'من غيرها الصفحة بتظهر مصغّرة على الموبايل');

    if (noAlt.length) {
      issue(issues, 'warn', 'img-no-alt', noAlt.length + ' صورة من ' + imgs.length + ' من غير وصف (alt)', 'الوصف بيفيد محركات البحث وقارئ الشاشة');
    }
    if (!ogTitle && !ogImage) issue(issues, 'info', 'no-og', 'مفيش وسوم مشاركة (og:title / og:image)', 'لما حد يشارك اللينك مش هيظهر له كارت بصورة');
    if (h1.length === 0) issue(issues, 'warn', 'no-h1', 'مفيش عنوان رئيسي (h1)', '');
    if (h1.length > 1) issue(issues, 'info', 'multi-h1', 'في ' + h1.length + ' عناوين h1', 'الأفضل واحد بس');
    if (!charset) issue(issues, 'info', 'no-charset', 'مفيش تحديد ترميز (charset)', '');
    if (stats.bytes > 1.5 * 1024 * 1024) issue(issues, 'warn', 'heavy', 'الصفحة تقيلة (' + (stats.bytes / 1024 / 1024).toFixed(1) + ' ميجا)', 'الصفحة الخفيفة بتفتح أسرع على الموبايل');
    if (scripts.length > 8) issue(issues, 'info', 'many-scripts', 'الصفحة بتحمّل ' + scripts.length + ' ملف جافاسكريبت', 'كل ملف زيادة = وقت تحميل زيادة');

    // links
    const origin = new URL(url).origin;
    const seen = new Set();
    const internal = [];
    const external = [];
    let httpLinks = 0;
    for (const a of links) {
      const raw = a.getAttribute('href') || '';
      if (/^(mailto:|tel:|javascript:|#)/i.test(raw)) continue;
      const abs = normUrl(raw, url);
      if (!abs) continue;
      if (/^http:\/\//i.test(abs) && /^https:/i.test(url)) httpLinks++;
      if (abs.startsWith(origin)) { if (!seen.has(abs)) { seen.add(abs); internal.push(abs); } }
      else if (!seen.has(abs)) { seen.add(abs); external.push(abs); }
    }
    stats.internalLinks = internal.length;
    stats.externalLinks = external.length;

    if (httpLinks) issue(issues, 'error', 'mixed-http', httpLinks + ' لينك بيفتح بـ http غير آمن', 'لما الصفحة https واللينك http، المتصفح بيحذّر أو بيمنع');

    const toCheck = internal.slice(0, maxLinks);
    const results = await pool(toCheck, (u) => checkLink(u, 15000), 5);
    const broken = results.filter((r) => !r.ok);
    stats.checkedLinks = results.length;
    stats.brokenLinks = broken.length;
    if (broken.length) {
      issue(issues, 'error', 'broken-links', broken.length + ' لينك مكسور من ' + results.length + ' اتفحصوا',
        broken.slice(0, 8).map((b) => b.url.replace(origin, '') + ' → ' + (b.status || b.error)).join(' | '));
    }

    // score
    let score = 100;
    for (const i of issues) {
      if (i.severity === 'error') score -= 18;
      else if (i.severity === 'warn') score -= 7;
      else score -= 2;
    }
    score = Math.max(0, Math.min(100, score));

    return {
      url, ok: true, status: res.status, score,
      issues, stats,
      linkResults: results,
      discovered: internal,
      missing: {
        title: !title,
        desc: !desc,
        lang: !htmlLang || !/^ar/i.test(htmlLang),
        dir: !htmlDir || htmlDir.toLowerCase() !== 'rtl',
        og: !ogTitle && !ogImage,
        h1: h1.length === 0,
        imgAlt: noAlt.length > 0,
        viewport: !viewport
      },
      meta: { title, desc, htmlLang, htmlDir, ogTitle, ogImage }
    };
  }

  async function auditSite(urls, options = {}) {
    const onProgress = options.onProgress || (() => {});
    const pages = [];
    for (let i = 0; i < urls.length; i++) {
      onProgress({ phase: 'start', index: i, total: urls.length, url: urls[i] });
      const r = await auditPage(urls[i], options);
      pages.push(r);
      onProgress({ phase: 'done', index: i, total: urls.length, url: urls[i], score: r.score });
      await T(options.gap || 150);
    }
    const scored = pages.filter((p) => p.ok);
    const avg = scored.length ? Math.round(scored.reduce((a, p) => a + p.score, 0) / scored.length) : 0;
    const counts = { error: 0, warn: 0, info: 0 };
    pages.forEach((p) => p.issues.forEach((i) => counts[i.severity]++));
    return { pages, summary: { pages: pages.length, avgScore: avg, ...counts } };
  }

  async function sitemapUrls(siteUrl) {
    const base = siteUrl.replace(/\/?$/, '/');
    const candidates = [base + 'sitemap.xml'];
    for (const c of candidates) {
      try {
        const r = await fetchPage(c, { timeout: 15000 });
        if (!r.res.ok) continue;
        const xml = new DOMParser().parseFromString(r.body, 'application/xml');
        const locs = Array.from(xml.querySelectorAll('loc')).map((l) => l.textContent.trim()).filter(Boolean);
        if (locs.length) return locs;
      } catch (e) { /* ignore */ }
    }
    // fallback: links من الصفحة الرئيسية
    const r = await fetchPage(base, { timeout: 15000 });
    const doc = new DOMParser().parseFromString(r.body, 'text/html');
    const origin = new URL(base).origin;
    const out = new Set([base]);
    Array.from(doc.querySelectorAll('a[href]')).forEach((a) => {
      const u = normUrl(a.getAttribute('href'), base);
      if (u && u.startsWith(origin) && !/\.(png|jpg|jpeg|webp|svg|pdf|zip|apk|mp3|mp4)$/i.test(u)) out.add(u);
    });
    return Array.from(out);
  }

/* ===================== فحص الموقع كله ===================== */

  async function auditWholeSite(baseUrl, options = {}) {
    const onProgress = options.onProgress || (() => {});
    const maxPages = options.maxPages || 40;
    const maxLinksToCheck = options.maxLinksToCheck || 80;
    const origin = new URL(baseUrl).origin;
    const skip = /\.(png|jpe?g|webp|gif|svg|pdf|zip|apk|mp3|mp4|ico|woff2?|ttf|eot)$/i;

    const seen = new Set();
    const queue = [];
    const push = (u) => {
      if (!u) return;
      u = String(u).split('#')[0];
      if (!/^https?:/i.test(u)) return;
      if (!u.startsWith(origin)) return;
      if (skip.test(u)) return;
      if (seen.has(u)) return;
      seen.add(u);
      queue.push(u);
    };

    let seed = [];
    try { seed = await sitemapUrls(baseUrl); } catch (e) { seed = []; }
    (options.seeds || []).forEach((u) => seed.push(u));
    seed.forEach(push);
    push(baseUrl);
    const seededFromSitemap = seed.length;

    const pages = [];
    while (queue.length && pages.length < maxPages) {
      const url = queue.shift();
      onProgress({ phase: 'page', index: pages.length, total: Math.min(maxPages, pages.length + queue.length), url });
      const r = await auditPage(url, { maxLinks: 0 });
      pages.push(r);
      (r.discovered || []).forEach(push);
      await T(options.gap || 120);
    }

    // فحص اللينكات اللي مش صفحات متفحوصة
    const auditedUrls = new Set(pages.filter((p) => p.ok).map((p) => p.url));
    const toCheck = Array.from(seen).filter((u) => !auditedUrls.has(u)).slice(0, maxLinksToCheck);
    onProgress({ phase: 'links', total: toCheck.length });
    const linkChecks = await pool(toCheck, (u) => checkLink(u, 15000), 5);
    const broken = linkChecks.filter((r) => !r.ok);

    // تجميع التقرير
    const okPages = pages.filter((p) => p.ok);
    const slow = okPages.slice().sort((a, b) => (b.stats.ms || 0) - (a.stats.ms || 0)).slice(0, 8);
    const heavy = okPages.slice().sort((a, b) => (b.stats.bytes || 0) - (a.stats.bytes || 0)).slice(0, 8);
    const totalBytes = okPages.reduce((a, p) => a + (p.stats.bytes || 0), 0);
    const avgMs = okPages.length ? Math.round(okPages.reduce((a, p) => a + (p.stats.ms || 0), 0) / okPages.length) : 0;

    const missingTags = [];
    okPages.forEach((p) => {
      const m = p.missing || {};
      const gaps = [];
      if (m.title) gaps.push('title');
      if (m.desc) gaps.push('meta description');
      if (m.lang) gaps.push('lang=ar');
      if (m.dir) gaps.push('dir=rtl');
      if (m.og) gaps.push('og tags');
      if (m.h1) gaps.push('h1');
      if (m.imgAlt) gaps.push('alt للصور');
      if (m.viewport) gaps.push('viewport');
      if (gaps.length) missingTags.push({ url: p.url, gaps });
    });

    const perPage = okPages.map((p) => ({
      url: p.url,
      score: p.score,
      ms: p.stats.ms || 0,
      kb: Math.round((p.stats.bytes || 0) / 1024),
      issues: p.issues.length,
      title: p.stats.title || ''
    })).sort((a, b) => a.score - b.score);

    const avg = okPages.length ? Math.round(okPages.reduce((a, p) => a + p.score, 0) / okPages.length) : 0;
    const counts = { error: 0, warn: 0, info: 0 };
    pages.forEach((p) => p.issues.forEach((i) => counts[i.severity]++));

    return {
      baseUrl,
      created: new Date().toISOString(),
      summary: {
        pages: pages.length,
        okPages: okPages.length,
        failedPages: pages.length - okPages.length,
        fromSitemap: seededFromSitemap,
        linksChecked: linkChecks.length,
        brokenLinks: broken.length,
        avgScore: avg,
        avgMs,
        totalKb: Math.round(totalBytes / 1024),
        ...counts
      },
      pages: perPage,
      slow, heavy, broken,
      missingTags,
      raw: pages
    };
  }

/* ===================== فهرس الروايات (Gemini) ===================== */

  const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
  const PREFERRED_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest', 'gemini-flash-lite-latest'];

  async function geminiModels(key) {
    const r = await fetch(GEMINI_BASE + '/models?key=' + encodeURIComponent(key) + '&pageSize=200');
    if (!r.ok) {
      const t = await r.text();
      throw new Error('المفتاح مش مقبول أو الخدمة مش متاحة (' + r.status + ') ' + t.slice(0, 200));
    }
    const j = await r.json();
    return (j.models || []).map((m) => (m.name || '').replace('models/', '')).filter(Boolean);
  }

  const DEAD_MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro'];

  function orderCandidates(available) {
    const out = [];
    PREFERRED_MODELS.forEach(function (p) { if (available.indexOf(p) !== -1 && out.indexOf(p) === -1) out.push(p); });
    available.forEach(function (m) {
      if (DEAD_MODELS.indexOf(m) !== -1) return;
      if (/flash/i.test(m) && !/image|tts|live|transcribe|embedding|aqa|nano/i.test(m) && out.indexOf(m) === -1) out.push(m);
    });
    if (!out.length) out.push.apply(out, PREFERRED_MODELS);
    return out;
  }

  async function pickModel(key) {
    try {
      const list = await geminiModels(key);
      const models = orderCandidates(list);
      return { model: models[0], list: list, models: models };
    } catch (e) {
      return { model: PREFERRED_MODELS[0], warning: e.message, models: PREFERRED_MODELS.slice() };
    }
  }

  /* نداء واحد بيجرّب الموديلات بالترتيب لو واحد رجّع 404 */
  async function geminiGenerate(opts) {
    const key = opts.key;
    const candidates = (opts.models && opts.models.length) ? opts.models : (await pickModel(key)).models;
    let lastErr = null;
    for (let i = 0; i < candidates.length; i++) {
      const model = candidates[i];
      const body = { contents: [{ role: 'user', parts: [{ text: opts.prompt }] }] };
      if (opts.systemInstruction) body.systemInstruction = { parts: [{ text: opts.systemInstruction }] };
      body.generationConfig = {};
      if (opts.temperature != null) body.generationConfig.temperature = opts.temperature;
      if (opts.maxOutputTokens) body.generationConfig.maxOutputTokens = opts.maxOutputTokens;
      if (opts.schema) { body.generationConfig.responseMimeType = 'application/json'; body.generationConfig.responseSchema = opts.schema; }
      let r, txt;
      try {
        r = await fetch(GEMINI_BASE + '/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: opts.signal
        });
        txt = await r.text();
      } catch (e) { lastErr = e; break; }
      if (r.status === 404 || (r.status === 400 && /not found|not supported|no longer available/i.test(txt))) {
        lastErr = new Error('الموديل ' + model + ' مش متاح');
        continue;
      }
      if (!r.ok) { const e = new Error('HTTP ' + r.status + ': ' + txt.slice(0, 200)); e.status = r.status; throw e; }
      const j = JSON.parse(txt);
      const c0 = j.candidates && j.candidates[0];
      const out = c0 && c0.content && c0.content.parts && c0.content.parts.map(function (p) { return p.text || ''; }).join('');
      if (!out) {
        const e = new Error('رد فاضي من الموديل' + (c0 && c0.finishReason ? ' (' + c0.finishReason + ')' : ''));
        e.status = 0; lastErr = e; continue;
      }
      return { text: out.trim(), model: model };
    }
    throw lastErr || new Error('مفيش موديل متاح');
  }

  function splitChapters(raw, fileName) {
    try {
      const j = JSON.parse(raw);
      if (j && Array.isArray(j.chapters) && j.chapters.length && typeof j.chapters[0] === 'object') {
        return {
          title: j.title || fileName || 'رواية',
          chapters: j.chapters.map((c, i) => {
            const vals = Object.values(c || {}).filter((v) => typeof v === 'string');
            const longest = vals.slice().sort((a, b) => b.length - a.length)[0] || '';
            return {
              n: i + 1,
              title: (c.title || c.name || c.t || c.chapter || ('الفصل ' + (i + 1))).toString().trim(),
              text: (c.text || c.content || c.body || c.x || longest || '').toString()
            };
          }).filter((c) => c.text.length > 40)
        };
      }
    } catch (e) { /* مش JSON */ }

    const text = raw.replace(/\r/g, '');
    const re = /^[ \t]*(?:#{1,3}[ \t]*)?((?:ال)?فصل\s+[^\n]{0,60}|مقدمة[^\n]{0,40})$/gm;
    const marks = [];
    let m;
    while ((m = re.exec(text)) !== null) marks.push({ at: m.index, title: m[1].trim() });
    let chapters = [];
    if (marks.length >= 2) {
      for (let i = 0; i < marks.length; i++) {
        const end = i + 1 < marks.length ? marks[i + 1].at : text.length;
        chapters.push({ title: marks[i].title, text: text.slice(marks[i].at, end).trim() });
      }
    } else {
      const size = 9000;
      for (let i = 0; i < text.length; i += size) {
        chapters.push({ title: 'جزء ' + (chapters.length + 1), text: text.slice(i, i + size) });
      }
    }
    chapters = chapters.map((c, i) => ({ n: i + 1, title: c.title, text: c.text })).filter((c) => c.text.length > 40);
    var guessed = (text.split('\n').map(function (x) { return x.trim(); }).filter(Boolean)[0] || '');
    var t = fileName ? fileName.replace(/\.[a-z]+$/i, '') : (guessed.length && guessed.length < 60 ? guessed : 'رواية');
    return { title: t, chapters: chapters };
  }

  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      characters: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        name: { type: 'STRING' }, role: { type: 'STRING' }, note: { type: 'STRING' } }, required: ['name'] } },
      places: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        name: { type: 'STRING' }, note: { type: 'STRING' } }, required: ['name'] } },
      events: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        summary: { type: 'STRING' }, importance: { type: 'STRING' } }, required: ['summary'] } }
    },
    required: ['characters', 'places', 'events']
  };

  function buildPrompt(chapter, novelTitle) {
    return [
      'أنت تفهرس رواية عربية اسمها «' + novelTitle + '».',
      'النص التالي هو: ' + chapter.title + '.',
      '',
      'استخرج منه بدقة:',
      '1) الشخصيات: كل اسم شخصية يظهر في النص، ودورها (بطل/خصم/ثانوي) ووصف قصير من النص نفسه.',
      '2) الأماكن: كل مكان مذكور، ووصف قصير.',
      '3) الأحداث: أهم الأحداث اللي بتحصل، كل حدث في جملة أو جملتين.',
      '',
      'قواعد صارمة:',
      '- ما تخترعش حاجة مش موجودة في النص.',
      '- استخدم نفس الاسم زي ما هو مكتوب في النص.',
      '- لو النص مافيهوش شخصيات أو أماكن جديدة، رجّع مصفوفة فاضية.',
      '- ممنوع أي كلام خارج JSON.',
      '',
      'النص:',
      chapter.text.slice(0, 24000)
    ].join('\n');
  }

  async function geminiExtract(key, model, prompt, models, signal) {
    const res = await geminiGenerate({
      key: key, prompt: prompt, models: models, signal: signal,
      temperature: 0.15, schema: SCHEMA
    });
    return JSON.parse(res.text);
  }

  function normName(s) { return (s || '').trim().replace(/\s+/g, ' ').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه'); }

  function mergeIndex(results, chapters) {
    const chars = new Map(), places = new Map(), events = [];
    results.forEach((res, idx) => {
      const ch = chapters[idx];
      const tag = { n: ch.n, title: ch.title };
      (res.characters || []).forEach((c) => {
        if (!c || !c.name) return;
        const k = normName(c.name);
        if (!chars.has(k)) chars.set(k, { name: c.name.trim(), role: c.role || '', note: c.note || '', chapters: [] });
        const item = chars.get(k);
        if (!item.chapters.some((x) => x.n === tag.n)) item.chapters.push(tag);
        if (!item.role && c.role) item.role = c.role;
        if ((c.note || '').length > (item.note || '').length) item.note = c.note;
      });
      (res.places || []).forEach((p) => {
        if (!p || !p.name) return;
        const k = normName(p.name);
        if (!places.has(k)) places.set(k, { name: p.name.trim(), note: p.note || '', chapters: [] });
        const item = places.get(k);
        if (!item.chapters.some((x) => x.n === tag.n)) item.chapters.push(tag);
        if ((p.note || '').length > (item.note || '').length) item.note = p.note;
      });
      (res.events || []).forEach((e) => {
        if (!e || !e.summary) return;
        events.push({ summary: e.summary.trim(), importance: e.importance || '', chapter: tag });
      });
    });
    const byChapter = (a, b) => a.n - b.n;
    const list = [...chars.values()].map((c) => ({ ...c, chapters: c.chapters.sort(byChapter), count: c.chapters.length }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ar'));
    const plist = [...places.values()].map((c) => ({ ...c, chapters: c.chapters.sort(byChapter), count: c.chapters.length }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ar'));
    events.sort((a, b) => a.chapter.n - b.chapter.n);
    return { characters: list, places: plist, events };
  }


  /* ---------- محرك محلي: Ollama ---------- */

  function normBase(b) { return (b || 'http://localhost:11434').replace(/\/+$/, ''); }

  async function ollamaModels(base) {
    const r = await fetch(normBase(base) + '/api/tags', { cache: 'no-store' });
    if (!r.ok) throw new Error('Ollama مش بيرد (' + r.status + ')');
    const j = await r.json();
    return (j.models || []).map((m) => m.name).filter(Boolean);
  }

  async function ollamaExtract(base, model, prompt) {
    const r = await fetch(normBase(base) + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        options: { temperature: 0.15, num_ctx: 8192 },
        messages: [
          { role: 'system', content: 'انت بتفهرس روايات عربية وترجع JSON بس، من غير أي كلام تاني.' },
          { role: 'user', content: prompt }
        ]
      })
    });
    const txt = await r.text();
    if (!r.ok) { const e = new Error('Ollama: ' + txt.slice(0, 240)); e.status = r.status; throw e; }
    const j = JSON.parse(txt);
    const content = (j.message && j.message.content) || '';
    if (!content) throw new Error('رد فاضي من الموديل المحلي');
    let parsed;
    try { parsed = JSON.parse(content); }
    catch (e) {
      const m = content.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('رد الموديل مش JSON');
      parsed = JSON.parse(m[0]);
    }
    return {
      characters: parsed.characters || [], places: parsed.places || [], events: parsed.events || []
    };
  }

  async function indexNovel(opts) {
    const { chapters, title, onProgress, resume = {} } = opts;
    const engine = opts.engine || 'gemini';
    let model = opts.model || '';
    let key = opts.key || '';
    let ollama = opts.ollama || '';
    let models = null;
    if (engine === 'gemini') {
      const modelInfo = await pickModel(key);
      models = modelInfo.models;
      model = model || modelInfo.model;
    } else {
      if (!model) {
        const list = await ollamaModels(ollama);
        if (!list.length) throw new Error('مفيش موديلات في Ollama');
        model = list[0];
      }
    }
    const gap = opts.gap != null ? opts.gap : (engine === 'gemini' ? 1400 : 0);
    const results = [];
    const errors = [];
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      if (resume[i]) { results[i] = resume[i]; continue; }
      onProgress({ phase: 'chapter', index: i, total: chapters.length, chapter: ch, model });
      let attempt = 0, ok = false;
      while (attempt < 3 && !ok) {
        try { results[i] = await geminiExtract(key, model, buildPrompt(ch, title), models); ok = true; }
        catch (e) {
          attempt++;
          const retryable = e.status === 429 || e.status === 500 || e.status === 503 || !e.status;
          if (attempt >= 3 || !retryable) { errors.push({ chapter: ch.n, message: e.message }); results[i] = { characters: [], places: [], events: [] }; ok = true; }
          else { onProgress({ phase: 'retry', index: i, attempt, message: e.message }); await T(8000 * attempt); }
        }
      }
      onProgress({ phase: 'saved', index: i, partial: results[i] });
      if (i < chapters.length - 1) await T(gap);
    }
    const index = mergeIndex(results, chapters);
    return { title, model, engine, chapters: chapters.map((c) => ({ n: c.n, title: c.title })), ...index, errors, created: new Date().toISOString() };
  }

  /* ---------- سؤال مباشر لـGemini ---------- */

  async function geminiAsk(opts) {
    var key = (opts.key || '').trim();
    if (!key) throw new Error('محتاج مفتاح Gemini في الإعدادات');
    var ctx = (opts.context || '').slice(0, 60000);
    var prompt = (ctx ? 'المحتوى اللي هسألك عنه:\n\n' + ctx + '\n\n' : '') + (opts.question || '').trim();
    var res = await geminiGenerate({
      key: key,
      prompt: prompt,
      models: opts.models,
      signal: opts.signal,
      temperature: 0.4,
      maxOutputTokens: 2048,
      systemInstruction: 'أنت مساعد عربي بيساعد روائي في شغل رواياته ومواقعه. جاوب بالعربي المصري البسيط، ومختصر من غير حشو. لو المعلومة مش في المحتوى قول كده صراحةً.'
    });
    return res.text;
  }

/* ===================== صفحة الفهرس (HTML مستقل) ===================== */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function buildIndexHtml(index) {
    const data = JSON.stringify(index).replace(/</g, '\\u003c');
    return `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>فهرس ${esc(index.title)}</title>
<style>
:root{--gold:#c9a227;--gold-l:#f3e2a8;--bg:#07070a;--txt:#ece7dc;--dim:#a49c8c;--line:rgba(201,162,39,.22)}
*{box-sizing:border-box;margin:0;padding:0}
body{background:radial-gradient(900px 420px at 80% -10%,rgba(201,162,39,.10),transparent 60%),var(--bg);color:var(--txt);font-family:"Segoe UI","Noto Sans Arabic",Tahoma,sans-serif;line-height:1.7}
.wrap{max-width:1080px;margin:0 auto;padding:32px 22px 70px}
header{border-bottom:1px solid var(--line);padding-bottom:18px;margin-bottom:22px}
h1{font-size:27px;background:linear-gradient(180deg,#fff8e4,var(--gold-l) 45%,var(--gold));-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{color:var(--dim);font-size:13px;margin-top:6px}
.stats{display:flex;gap:22px;flex-wrap:wrap;margin:18px 0 6px;font-size:13px;color:var(--dim)}
.stats b{color:var(--gold-l);font-size:17px}
.tabs{display:flex;gap:8px;margin:22px 0 14px;flex-wrap:wrap}
.tab{font-family:inherit;font-size:13px;padding:8px 18px;border-radius:999px;cursor:pointer;color:var(--dim);background:rgba(255,255,255,.02);border:1px solid rgba(255,255,255,.08)}
.tab.on{color:#14110a;background:linear-gradient(180deg,var(--gold-l),var(--gold));font-weight:700;border-color:rgba(243,226,168,.5)}
.search{width:100%;padding:11px 15px;border-radius:11px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.08);color:var(--txt);font-family:inherit;font-size:14px;margin-bottom:16px;outline:none}
.card{background:linear-gradient(170deg,#111118,#0a0a0f);border:1px solid rgba(255,255,255,.07);border-radius:14px;padding:15px 17px;margin-bottom:10px}
.card h3{font-size:16px;color:#f2ede1;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.card p{font-size:13.4px;color:#b6ad9c;margin-top:6px}
.badge{font-size:11px;padding:2px 9px;border-radius:999px;background:rgba(201,162,39,.12);border:1px solid var(--line);color:var(--gold-l)}
.chap{display:inline-block;font-size:11px;color:var(--gold);border:1px solid var(--line);border-radius:6px;padding:0 6px;margin:3px 3px 0 0}
.empty{color:var(--dim);font-size:13.5px;padding:20px 0}
footer{margin-top:36px;padding-top:14px;border-top:1px solid var(--line);color:#6f695d;font-size:11.5px}
</style></head><body><div class="wrap">
<header><h1>فهرس ${esc(index.title)}</h1>
<div class="sub">شخصيات وأماكن وأحداث، وكل عنصر مكتوب جنبه رقم الفصل اللي جت منه</div>
<div class="stats" id="stats"></div></header>
<div class="tabs" id="tabs">
  <button class="tab on" data-t="characters">الشخصيات</button>
  <button class="tab" data-t="places">الأماكن</button>
  <button class="tab" data-t="events">الأحداث</button>
  <button class="tab" data-t="chapters">الفصول</button>
</div>
<input class="search" id="q" placeholder="دوّر بالاسم أو بالكلمة…">
<div id="list"></div>
<footer>اتعمل في «الورشة»</footer>
</div>
<script>
const DATA = ${data};
let tab = 'characters';
const stats = document.getElementById('stats');
stats.innerHTML = '<div><b>'+DATA.characters.length+'</b> شخصية</div><div><b>'+DATA.places.length+'</b> مكان</div><div><b>'+DATA.events.length+'</b> حدث</div><div><b>'+DATA.chapters.length+'</b> فصل</div>';
function chapList(cs){ return cs.map(c=>'<span class="chap">'+c.n+' · '+c.title.replace(/^الفصل\\s+/,'').slice(0,22)+'</span>').join(''); }
function render(){
  const q=(document.getElementById('q').value||'').trim();
  const hit=(s)=>!q || String(s).includes(q);
  let html='';
  if(tab==='characters'){
    const rows=DATA.characters.filter(c=>hit(c.name)||hit(c.note)||hit(c.role));
    html = rows.length? rows.map(c=>'<div class="card"><h3>'+c.name+(c.role?'<span class="badge">'+c.role+'</span>':'')+'<span class="badge">'+c.count+' فصل</span></h3>'+(c.note?'<p>'+c.note+'</p>':'')+'<div>'+chapList(c.chapters)+'</div></div>').join('') : '<div class="empty">مفيش نتايج</div>';
  } else if(tab==='places'){
    const rows=DATA.places.filter(c=>hit(c.name)||hit(c.note));
    html = rows.length? rows.map(c=>'<div class="card"><h3>'+c.name+'<span class="badge">'+c.count+' فصل</span></h3>'+(c.note?'<p>'+c.note+'</p>':'')+'<div>'+chapList(c.chapters)+'</div></div>').join('') : '<div class="empty">مفيش نتايج</div>';
  } else if(tab==='events'){
    const rows=DATA.events.filter(e=>hit(e.summary));
    html = rows.length? rows.map(e=>'<div class="card"><h3>'+e.chapter.title+'</h3><p>'+e.summary+'</p></div>').join('') : '<div class="empty">مفيش نتايج</div>';
  } else {
    html = DATA.chapters.map(c=>'<div class="card"><h3>'+c.n+' · '+c.title+'</h3></div>').join('');
  }
  document.getElementById('list').innerHTML = html;
}
document.getElementById('tabs').addEventListener('click',e=>{
  const b=e.target.closest('.tab'); if(!b) return;
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('on',t===b));
  tab=b.dataset.t; render();
});
document.getElementById('q').addEventListener('input',render);
render();
</script></body></html>`;
  }

  global.Workshop = { auditPage, auditSite, auditWholeSite, sitemapUrls, splitChapters, indexNovel, pickModel, mergeIndex, buildIndexHtml, ollamaModels, ollamaExtract, geminiAsk, SEV };
})(window);
