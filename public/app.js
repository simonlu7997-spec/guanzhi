(function () {
  'use strict';

  var STORAGE_KEY = 'dingpan.read.v1';
  var stateEl = document.getElementById('state');
  var demoBanner = document.getElementById('demo-banner');
  var metaEl = document.getElementById('issue-meta');
  var introEl = document.getElementById('intro');
  var heroEl = document.getElementById('hero');
  var storiesEl = document.getElementById('stories');
  var endMetaEl = document.getElementById('end-meta');
  var markReadBtn = document.getElementById('mark-read');
  var correctionsEl = document.getElementById('corrections');
  var readerEl = document.getElementById('reader');
  var tabEls = {
    today: document.getElementById('tab-today'),
    compare: document.getElementById('tab-compare'),
    deep: document.getElementById('tab-deep'),
    me: document.getElementById('tab-me')
  };
  var navButtons = document.querySelectorAll('.nav-item');

  var CATEGORY_MAP = { '国际': '世界', '世界': '世界', '中国': '中国', '科技': '科技', '科学': '科技', '社会': '社会', '财经': '财经', '文化': '娱乐', '娱乐': '娱乐', '八卦': '八卦', '娱乐八卦': '八卦', '观点': '观点', '体育': '体育', '综合': '世界' };
  var ALL_CATEGORIES = ['世界', '中国', '财经', '科技', '社会', '观点', '体育', '娱乐', '八卦'];
  var CATEGORY_LIMIT = 20;
  var RECOMMEND_TAB = '推荐';
  var catNavEl = document.getElementById('cat-nav');
  var endFooterEl = document.querySelector('#tab-today .end');
  var activeCat = RECOMMEND_TAB;

  var currentEdition = null;
  var latestIndex = null;
  var activeTab = 'today';
  var readerStoryId = null;
  var readerSourceIndex = null;
  var loadToken = 0;
  var lastFocusedEl = null;
  var readerReturnScrollY = null;
  var commentCounts = {};

  // 自己接管返回时的滚动恢复（停在刚读标题），避免浏览器默认恢复覆盖。
  try { if (window.history && 'scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'; } catch (e) { /* ignore */ }

  function safeHref(value) {
    var s = String(value || '').trim();
    return /^https?:\/\//i.test(s) ? s : null;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function readDates() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter(function (x) { return typeof x === 'string'; }) : [];
    } catch (e) { return []; }
  }

  function writeDates(list) {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch (e) { /* 静默降级 */ }
  }

  function isRead(date) { return readDates().indexOf(date) !== -1; }

  function markRead(date) {
    var list = readDates();
    if (list.indexOf(date) === -1) { list.push(date); writeDates(list); }
  }

  var STORY_READ_KEY = 'dingpan.read.stories.v1';

  function readStories() {
    try {
      var raw = window.localStorage.getItem(STORY_READ_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter(function (x) { return typeof x === 'string'; }) : [];
    } catch (e) { return []; }
  }

  function storyReadKey(storyId) {
    return ((currentEdition && currentEdition.date) || '') + ':' + storyId;
  }

  function isStoryRead(storyId) {
    return readStories().indexOf(storyReadKey(storyId)) !== -1;
  }

  function markStoryRead(storyId) {
    var key = storyReadKey(storyId);
    if (!key) return;
    var list = readStories();
    if (list.indexOf(key) === -1) {
      list.push(key);
      try { window.localStorage.setItem(STORY_READ_KEY, JSON.stringify(list)); } catch (e) { /* ignore */ }
    }
  }

  function todayShanghai() {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch (e) {
      var now = new Date();
      var utc = now.getTime() + now.getTimezoneOffset() * 60000;
      var sh = new Date(utc + 8 * 3600000);
      return sh.getFullYear() + '-' + String(sh.getMonth() + 1).padStart(2, '0') + '-' + String(sh.getDate()).padStart(2, '0');
    }
  }

  function showState(text) {
    stateEl.textContent = text;
    stateEl.hidden = false;
    ['today', 'compare', 'deep', 'me'].forEach(function (k) { tabEls[k].hidden = true; });
    readerEl.hidden = true;
    readerStoryId = null;
  }

  function fetchJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
  }

  function categoryOf(story) {
    return story.category || CATEGORY_MAP[story.section] || story.section || '综合';
  }

  function readingMinutes(story) {
    var chars = (story.body || []).join('').length;
    if (!chars) chars = (story.summary || '').length + (story.why_it_matters || '').length;
    return Math.max(1, Math.round(chars / 350));
  }

  function sourceById(story) {
    var map = {};
    (story.sources || []).forEach(function (s) { map[s.id] = s; });
    return map;
  }

  function renderComparison(story) {
    if (!Array.isArray(story.comparison) || story.comparison.length === 0) return null;
    var count = (story.sources || []).length;
    var label = count >= 3 ? '三源对照' : count === 2 ? '两源对照' : '来源对照';
    var map = sourceById(story);
    var box = document.createElement('div');
    box.className = 'comparison';
    var title = document.createElement('p');
    title.className = 'comparison-title';
    title.textContent = label + ' · 按事实点对读';
    box.appendChild(title);
    story.comparison.forEach(function (point) {
      var wrap = document.createElement('div');
      wrap.className = 'cmp-point';
      var head = document.createElement('div');
      head.className = 'cmp-head';
      var pointTitle = document.createElement('span');
      pointTitle.className = 'cmp-point-title';
      pointTitle.textContent = point.point || '';
      var badge = document.createElement('span');
      badge.className = 'badge' + (point.assessment === '一致' ? ' agree' : point.assessment === '有冲突' ? ' conflict' : point.assessment === '仅一家提及' ? ' one' : '');
      badge.textContent = point.assessment || '待核实';
      head.appendChild(pointTitle); head.appendChild(badge); wrap.appendChild(head);
      var table = document.createElement('table');
      table.className = 'cmp-evidence';
      var tbody = document.createElement('tbody');
      (point.evidence || []).forEach(function (ev) {
        var tr = document.createElement('tr');
        var th = document.createElement('th');
        var src = map[ev.source_id];
        var href = src && safeHref(src.url);
        if (href) {
          var a = document.createElement('a');
          a.href = href;
          a.textContent = src.name || ev.source_id;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          th.appendChild(a);
        } else {
          th.textContent = src ? src.name : ev.source_id;
        }
        var td = document.createElement('td');
        td.textContent = ev.note || '';
        tr.appendChild(th); tr.appendChild(td); tbody.appendChild(tr);
      });
      table.appendChild(tbody); wrap.appendChild(table); box.appendChild(wrap);
    });
    return box;
  }

  function renderSourceNote(story) {
    var sources = story.sources || [];
    var p = document.createElement('p');
    p.className = 'source-note';
    if (!sources.length) return p;
    p.appendChild(document.createTextNode('来源：'));
    sources.forEach(function (src, i) {
      if (i > 0) p.appendChild(document.createTextNode('、'));
      var href = src && safeHref(src.url);
      if (href) {
        var a = document.createElement('a');
        a.href = href;
        a.textContent = (src && src.name) || href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        p.appendChild(a);
      } else {
        p.appendChild(document.createTextNode((src && src.name) || '来源'));
      }
    });
    return p;
  }

  function commentCount(storyId) { return commentCounts[storyId] || 0; }

  function makeCommentButton(story) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'story-comment';
    btn.setAttribute('data-comment-story', story.id);
    var n = commentCount(story.id);
    btn.textContent = n > 0 ? '评论 ' + n : '评论';
    btn.addEventListener('click', function (event) {
      event.stopPropagation();
      openReader(story.id, { focusComments: true });
    });
    return btn;
  }

  function refreshCommentButtons() {
    var buttons = document.querySelectorAll('[data-comment-story]');
    for (var i = 0; i < buttons.length; i++) {
      var id = buttons[i].getAttribute('data-comment-story');
      var n = commentCounts[id] || 0;
      buttons[i].textContent = n > 0 ? '评论 ' + n : '评论';
    }
  }

  function loadCommentSummary(date) {
    commentCounts = {};
    fetch('api/comments/summary?date=' + encodeURIComponent(date), { cache: 'no-store' })
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(function (data) {
        if (!currentEdition || currentEdition.date !== date) return;
        commentCounts = (data && data.counts) || {};
        refreshCommentButtons();
      })
      .catch(function () { /* 评论服务不可用时静默降级 */ });
  }

  /* ---------- 今日 ---------- */

  function renderHero(story, edition) {
    heroEl.innerHTML = '';
    if (!story) return;
    var cover = edition && edition.cover;
    if (cover && cover.image) {
      var fig = document.createElement('figure');
      fig.className = 'hero-cover';
      var img = document.createElement('img');
      img.src = cover.image;
      img.alt = cover.caption || story.title || '';
      img.loading = 'eager';
      img.addEventListener('error', function () { fig.hidden = true; });
      fig.appendChild(img);
      if (cover.caption) {
        var cap = document.createElement('figcaption');
        cap.textContent = '▲ ' + cover.caption;
        fig.appendChild(cap);
      }
      heroEl.appendChild(fig);
    }
    var eyebrow = document.createElement('div');
    eyebrow.className = 'eyebrow';
    eyebrow.textContent = '头版 · ' + categoryOf(story) + (isStoryRead(story.id) ? ' · 已读' : '');
    var h1 = document.createElement('h1');
    h1.textContent = story.title || '';
    if (isStoryRead(story.id)) h1.classList.add('is-read-title');
    var summary = document.createElement('p');
    summary.className = 'summary';
    summary.textContent = story.summary || '';
    var why = document.createElement('p');
    why.className = 'why';
    why.textContent = story.why_it_matters || '';
    heroEl.appendChild(eyebrow);
    heroEl.appendChild(h1);
    heroEl.appendChild(summary);
    heroEl.appendChild(why);
    if (story.time) {
      var time = document.createElement('div');
      time.className = 'dateline';
      time.textContent = story.time;
      heroEl.appendChild(time);
    }
    var actions = document.createElement('div');
    actions.className = 'hero-actions';
    var readBtn = document.createElement('button');
    readBtn.type = 'button';
    readBtn.className = 'btn-primary';
    var readLabel = !(story.body && story.body.length) ? '阅读摘要' : (story.body_truncated ? '阅读节译' : '阅读全文');
    readBtn.textContent = readLabel + ' · 约 ' + readingMinutes(story) + ' 分钟';
    readBtn.addEventListener('click', function () { openReader(story.id); });
    actions.appendChild(readBtn);
    actions.appendChild(makeCommentButton(story));
    heroEl.appendChild(actions);
    heroEl.appendChild(renderSourceNote(story));
  }

  function renderStory(story, number) {
    var article = document.createElement('article');
    article.className = 'story';
    article.setAttribute('data-story-id', story.id);
    if (isStoryRead(story.id)) article.classList.add('is-read');

    var head = document.createElement('div');
    head.className = 'story-head';
    var cat = document.createElement('span');
    cat.className = 'cat-pill cat-' + categoryOf(story);
    cat.textContent = categoryOf(story);
    var no = document.createElement('span');
    no.className = 'story-no';
    no.textContent = String(number).padStart(2, '0');
    var title = document.createElement('h2');
    title.className = 'story-title';
    title.textContent = story.title || '';
    head.appendChild(cat); head.appendChild(no); head.appendChild(title);
    if (isStoryRead(story.id)) {
      var readMark = document.createElement('span');
      readMark.className = 'read-mark';
      readMark.textContent = '已读';
      head.appendChild(readMark);
    }
    article.appendChild(head);
    var summary = document.createElement('p');
    summary.className = 'story-summary';
    summary.textContent = story.summary || '';
    article.appendChild(summary);

    var foot = document.createElement('div');
    foot.className = 'story-foot';
    var meta = document.createElement('span');
    meta.className = 'story-meta';
    meta.textContent = '约 ' + readingMinutes(story) + ' 分钟 · ' + (story.sources || []).map(function (s) { return s.name; }).join('、');
    var open = document.createElement('button');
    open.type = 'button';
    open.className = 'story-open';
    open.textContent = '阅读全文';
    open.addEventListener('click', function () { openReader(story.id); });
    var actions = document.createElement('span');
    actions.className = 'story-actions';
    actions.appendChild(makeCommentButton(story));
    actions.appendChild(open);
    foot.appendChild(meta); foot.appendChild(actions);
    article.appendChild(foot);

    article.addEventListener('click', function (event) {
      if (event.target && event.target.closest && event.target.closest('button')) return;
      openReader(story.id);
    });
    return article;
  }

  function recommendedStories(edition) {
    var all = (edition && edition.stories) || [];
    if (edition && Array.isArray(edition.recommended) && edition.recommended.length) {
      var map = {};
      all.forEach(function (s) { map[s.id] = s; });
      return edition.recommended.map(function (id) { return map[id]; }).filter(Boolean);
    }
    return all;
  }

  function categoryStories(edition, cat) {
    var list = ((edition && edition.stories) || []).filter(function (s) { return categoryOf(s) === cat; });
    return list.slice(0, CATEGORY_LIMIT);
  }

  function renderCatNav() {
    if (!catNavEl) return;
    catNavEl.innerHTML = '';
    [RECOMMEND_TAB].concat(ALL_CATEGORIES).forEach(function (name) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-btn' + (activeCat === name ? ' active' : '');
      btn.setAttribute('data-cat', name);
      btn.setAttribute('aria-pressed', activeCat === name ? 'true' : 'false');
      btn.textContent = name;
      btn.addEventListener('click', function () { setActiveCat(name); });
      catNavEl.appendChild(btn);
    });
    var on = catNavEl.querySelector('.cat-btn.active');
    if (on && on.scrollIntoView) {
      try { on.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { /* ignore */ }
    }
  }

  function setActiveCat(name) {
    if (activeCat === name) return;
    activeCat = name;
    if (currentEdition) renderToday(currentEdition);
    try { window.history.replaceState({}, '', buildUrl({})); } catch (e) { /* ignore */ }
  }

  function renderCorrections(edition) {
    correctionsEl.innerHTML = '';
    var list = Array.isArray(edition.corrections) ? edition.corrections : [];
    if (!list.length) { correctionsEl.hidden = true; return; }
    var title = document.createElement('div');
    title.textContent = '更正记录';
    correctionsEl.appendChild(title);
    list.forEach(function (c) {
      var p = document.createElement('p');
      p.textContent = String(c.at || '') + ' · ' + String(c.note || '');
      correctionsEl.appendChild(p);
    });
    correctionsEl.hidden = false;
  }

  function renderToday(edition) {
    renderCatNav();
    var isRecommend = activeCat === RECOMMEND_TAB;
    if (isRecommend) {
      var stories = recommendedStories(edition);
      introEl.textContent = edition.intro || '';
      introEl.hidden = !edition.intro;
      renderHero(stories[0], edition);
      storiesEl.innerHTML = '';
      stories.slice(1).forEach(function (story, i) { storiesEl.appendChild(renderStory(story, i + 2)); });
      if (endFooterEl) endFooterEl.hidden = false;

      var count = stories.length;
      var total = (edition.stories || []).length;
      var readAlready = isRead(edition.date);
      endMetaEl.textContent = '本期推荐 ' + count + ' 条 · 分类文章 ' + total + ' 条 · 发布于 ' + (edition.published_at || '') + (readAlready ? ' · 本机已读' : '');
      markReadBtn.disabled = readAlready;
      markReadBtn.textContent = readAlready ? '本期已读' : '标记本期已读';

      correctionsEl.innerHTML = '';
      correctionsEl.hidden = true;
    } else {
      introEl.textContent = '';
      introEl.hidden = true;
      heroEl.innerHTML = '';
      storiesEl.innerHTML = '';
      var list = categoryStories(edition, activeCat);
      if (!list.length) {
        var empty = document.createElement('p');
        empty.className = 'state';
        empty.textContent = activeCat + ' 今日暂无文章。';
        storiesEl.appendChild(empty);
      } else {
        list.forEach(function (story, i) { storiesEl.appendChild(renderStory(story, i + 1)); });
      }
      if (endFooterEl) endFooterEl.hidden = true;
    }
  }

  /* ---------- 对照 ---------- */

  function renderCompare(edition) {
    var el = tabEls.compare;
    el.innerHTML = '';
    var head = document.createElement('div');
    head.className = 'panel-head';
    head.innerHTML = '<h2>专题</h2><p>每天精选几组热点专题，逐来源对照：左边看原文，右边看中文译文。</p>';
    el.appendChild(head);
    var stories = (edition.stories || []).filter(function (s) { return Array.isArray(s.comparison) && s.comparison.length; });
    if (!stories.length) {
      var empty = document.createElement('p');
      empty.className = 'state';
      empty.textContent = '本期暂无专题。';
      el.appendChild(empty);
      return;
    }
    stories.forEach(function (story) {
      var card = document.createElement('article');
      card.className = 'compare-card';
      card.setAttribute('data-story-id', story.id);
      if (isStoryRead(story.id)) card.classList.add('is-read');
      var cat = document.createElement('span');
      cat.className = 'cat-pill cat-' + categoryOf(story);
      cat.textContent = categoryOf(story);
      var t = document.createElement('h3');
      t.textContent = story.title || '';
      t.className = 'compare-title';
      if (isStoryRead(story.id)) t.classList.add('is-read-title');
      var ttl = document.createElement('div');
      ttl.className = 'compare-head';
      ttl.setAttribute('role', 'button');
      ttl.setAttribute('tabindex', '0');
      ttl.appendChild(cat); ttl.appendChild(t);
      ttl.addEventListener('click', function () { openReader(story.id); });
      ttl.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openReader(story.id); }
      });
      card.appendChild(ttl);
      var srcList = document.createElement('div');
      srcList.className = 'topic-sources';
      (story.sources || []).forEach(function (src, si) {
        var row = document.createElement('div');
        row.className = 'topic-source-row';
        var origHref = safeHref(src.url);
        if (origHref) {
          var orig = document.createElement('a');
          orig.href = origHref;
          orig.target = '_blank';
          orig.rel = 'noopener noreferrer';
          orig.className = 'topic-source-orig';
          orig.textContent = (src.name || '来源') + ' · 原文 ↗';
          row.appendChild(orig);
        } else {
          var origSpan = document.createElement('span');
          origSpan.className = 'topic-source-orig';
          origSpan.textContent = src.name || '来源';
          row.appendChild(origSpan);
        }
        var zh = document.createElement('button');
        zh.type = 'button';
        zh.className = 'topic-source-zh';
        zh.textContent = '中文译文 →';
        zh.addEventListener('click', function () { openReader(story.id, { sourceIndex: si }); });
        row.appendChild(zh);
        srcList.appendChild(row);
      });
      card.appendChild(srcList);
      var cmp = renderComparison(story);
      if (cmp) card.appendChild(cmp);
      card.appendChild(renderSourceNote(story));
      var cmpActions = document.createElement('div');
      cmpActions.className = 'story-actions';
      cmpActions.appendChild(makeCommentButton(story));
      card.appendChild(cmpActions);
      el.appendChild(card);
    });
  }

  /* ---------- 深读 ---------- */

  function renderDeep(edition) {
    var el = tabEls.deep;
    el.innerHTML = '';
    var head = document.createElement('div');
    head.className = 'panel-head';
    head.innerHTML = '<h2>深读</h2><p>每天两篇长文，来自杂志与深度报道。</p>';
    el.appendChild(head);
    var deepList = Array.isArray(edition.deep_reads) ? edition.deep_reads : [];
    if (deepList.length === 0) {
      var emptyDeep = document.createElement('p');
      emptyDeep.className = 'state';
      emptyDeep.textContent = '本期暂无深读。';
      el.appendChild(emptyDeep);
      return;
    }
    deepList.forEach(function (story, i) {
      var card = document.createElement('article');
      card.className = 'deep-card';
      card.setAttribute('data-story-id', story.id);
      if (isStoryRead(story.id)) card.classList.add('is-read');
      card.innerHTML = '';
      var top = document.createElement('div');
      top.className = 'deep-top';
      var cat = document.createElement('span');
      cat.className = 'cat-pill cat-' + categoryOf(story);
      cat.textContent = categoryOf(story);
      var no = document.createElement('span');
      no.className = 'story-no';
      no.textContent = String(i + 1).padStart(2, '0');
      top.appendChild(cat); top.appendChild(no);
      card.appendChild(top);
      var t = document.createElement('h3');
      t.textContent = story.title || '';
      if (isStoryRead(story.id)) t.classList.add('is-read-title');
      card.appendChild(t);
      var excerpt = document.createElement('p');
      excerpt.className = 'deep-excerpt';
      excerpt.textContent = ((story.body && story.body[0]) || story.summary || '').slice(0, 110);
      card.appendChild(excerpt);
      var foot = document.createElement('div');
      foot.className = 'deep-foot';
      var meta = document.createElement('span');
      meta.textContent = '约 ' + readingMinutes(story) + ' 分钟' + (story.body && story.body.length ? (story.body_truncated ? ' · 节译' : ' · 全文') : ' · 摘要');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'story-open';
      btn.textContent = '开始阅读';
      btn.addEventListener('click', function () { openReader(story.id); });
      var deepActions = document.createElement('span');
      deepActions.className = 'story-actions';
      deepActions.appendChild(makeCommentButton(story));
      deepActions.appendChild(btn);
      foot.appendChild(meta); foot.appendChild(deepActions);
      card.appendChild(foot);
      card.addEventListener('click', function (ev) {
        if (ev.target && ev.target.closest && ev.target.closest('button')) return;
        openReader(story.id);
      });
      el.appendChild(card);
    });
  }

  /* ---------- 我的 ---------- */

  function renderMe() {
    var el = tabEls.me;
    el.innerHTML = '';
    var editions = latestIndex ? latestIndex.editions.slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }) : [];
    var readCount = editions.filter(function (e) { return isRead(e.date); }).length;

    var head = document.createElement('div');
    head.className = 'panel-head';
    head.innerHTML = '<h2>我的</h2><p>只记录你读过什么，不做推荐。</p>';
    el.appendChild(head);

    var stats = document.createElement('div');
    stats.className = 'stats';
    var items = [
      ['已读期数', readCount + ' / ' + editions.length],
      ['本期', currentEdition && isRead(currentEdition.date) ? '已读' : '未读'],
      ['今日', todayShanghai().replace(/-/g, '.')]
    ];
    items.forEach(function (pair) {
      var box = document.createElement('div');
      box.className = 'stat';
      var v = document.createElement('strong');
      v.textContent = pair[1];
      var k = document.createElement('span');
      k.textContent = pair[0];
      box.appendChild(v); box.appendChild(k);
      stats.appendChild(box);
    });
    el.appendChild(stats);

    var h3 = document.createElement('h3');
    h3.className = 'section-title';
    h3.textContent = '往期';
    el.appendChild(h3);

    var list = document.createElement('ol');
    list.className = 'archive-list';
    list.id = 'archive-list';
    editions.slice(0, 30).forEach(function (item) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.className = 'archive-item';
      a.href = './?date=' + encodeURIComponent(item.date);
      a.addEventListener('click', function (event) {
        event.preventDefault();
        navigateTo(item.date);
        switchTab('today', true);
      });
      var left = document.createElement('span');
      left.textContent = item.date.replace(/-/g, '.') + ' · 第 ' + String(item.edition_no || '—').padStart(3, '0') + ' 期';
      if (currentEdition && item.date === currentEdition.date) left.style.fontWeight = '600';
      a.appendChild(left);
      var right = document.createElement('span');
      if (item.demo) {
        var d = document.createElement('span');
        d.className = 'demo-tag';
        d.textContent = '演示';
        right.appendChild(d);
      }
      if (isRead(item.date)) {
        var r = document.createElement('span');
        r.className = 'read';
        r.textContent = '已读';
        right.appendChild(r);
      }
      a.appendChild(right);
      li.appendChild(a);
      list.appendChild(li);
    });
    el.appendChild(list);
  }

  /* ---------- 阅读器 ---------- */

  function openReader(storyId, opts) {
    var edition = currentEdition;
    if (!edition) return;
    var allStories = (edition.stories || []).concat(Array.isArray(edition.deep_reads) ? edition.deep_reads : []);
    var story = allStories.find(function (s) { return s.id === storyId; });
    if (!story) return;
    var sourceIndex = opts && typeof opts.sourceIndex === 'number' ? opts.sourceIndex : null;
    if (readerEl.hidden) readerReturnScrollY = window.scrollY;
    markStoryRead(storyId);
    readerStoryId = storyId;
    readerSourceIndex = sourceIndex;
    try { lastFocusedEl = document.activeElement; } catch (e) { /* ignore */ }
    ['today', 'compare', 'deep', 'me'].forEach(function (k) { tabEls[k].hidden = true; });
    readerEl.hidden = false;
    readerEl.innerHTML = '';

    var back = document.createElement('button');
    back.type = 'button';
    back.className = 'reader-back';
    back.textContent = '← 返回';
    back.addEventListener('click', function () { closeReader(); });
    readerEl.appendChild(back);

    if (sourceIndex !== null) {
      var src = (story.sources || [])[sourceIndex];
      if (!src) {
        sourceIndex = null;
        readerSourceIndex = null;
      } else {
        var tEyebrow = document.createElement('div');
        tEyebrow.className = 'eyebrow';
        tEyebrow.textContent = '专题 · 中文译文 · ' + (src.name || '来源');
        readerEl.appendChild(tEyebrow);
        var tTitle = document.createElement('h1');
        tTitle.className = 'reader-title';
        tTitle.textContent = story.title || '';
        readerEl.appendChild(tTitle);
        var tHint = document.createElement('p');
        tHint.className = 'topic-reader-hint';
        var origHref = safeHref(src.url);
        if (origHref) {
          var origLink = document.createElement('a');
          origLink.href = origHref;
          origLink.target = '_blank';
          origLink.rel = 'noopener noreferrer';
          origLink.textContent = (src.name || '来源') + ' · 查看原文 ↗';
          tHint.appendChild(origLink);
        } else {
          tHint.textContent = src.name || '';
        }
        readerEl.appendChild(tHint);
        var tBody = document.createElement('div');
        tBody.className = 'reader-body';
        if (Array.isArray(src.body) && src.body.length) {
          src.body.forEach(function (para) {
            var tp = document.createElement('p');
            tp.textContent = para;
            tBody.appendChild(tp);
          });
          if (src.body_truncated) {
            var truncNote = document.createElement('p');
            truncNote.className = 'reader-note';
            truncNote.textContent = '原文较长，以上为前 12 段译文。';
            tBody.appendChild(truncNote);
          }
        } else {
          var missing = document.createElement('p');
          missing.className = 'reader-note';
          missing.textContent = '这条来源暂无中文译文，可点击上方链接查看原文。';
          tBody.appendChild(missing);
        }
        readerEl.appendChild(tBody);
        try { back.focus(); } catch (e) { /* ignore */ }
        readerEl.scrollIntoView({ block: 'start' });
        if (!opts || opts.pushState !== false) {
          try { window.history.pushState({ dingpan: 'story', story: storyId, src: sourceIndex }, '', buildUrl({ story: storyId, src: sourceIndex })); } catch (e) { /* ignore */ }
        }
        return;
      }
    }

    var eyebrow = document.createElement('div');
    eyebrow.className = 'eyebrow';
    var dateText = (edition.date || '').replace(/-/g, '.');
    eyebrow.textContent = categoryOf(story) + ' · ' + dateText + ' · 约 ' + readingMinutes(story) + ' 分钟';
    readerEl.appendChild(eyebrow);

    var h1 = document.createElement('h1');
    h1.className = 'reader-title';
    h1.textContent = story.title || '';
    readerEl.appendChild(h1);

    if (story.image) {
      var heroImg = document.createElement('img');
      heroImg.className = 'reader-image';
      heroImg.src = story.image;
      heroImg.alt = story.title || '';
      heroImg.loading = 'lazy';
      heroImg.addEventListener('error', function () { heroImg.hidden = true; });
      readerEl.appendChild(heroImg);
    }

    if (story.summary) {
      var summary = document.createElement('p');
      summary.className = 'reader-summary';
      summary.textContent = story.summary;
      readerEl.appendChild(summary);
    }
    if (story.why_it_matters) {
      var why = document.createElement('p');
      why.className = 'reader-why';
      why.textContent = '为什么重要：' + story.why_it_matters;
      readerEl.appendChild(why);
    }

    var body = document.createElement('div');
    body.className = 'reader-body';
    if (Array.isArray(story.body) && story.body.length) {
      story.body.forEach(function (para) {
        var p = document.createElement('p');
        p.textContent = para;
        body.appendChild(p);
      });
    } else {
      var note = document.createElement('p');
      note.className = 'reader-note';
      note.textContent = '本期为摘要版，暂无全文。';
      body.appendChild(note);
    }
    readerEl.appendChild(body);
    readerEl.appendChild(renderSourceNote(story));
    readerEl.appendChild(renderComments(story));

    try { back.focus(); } catch (e) { /* ignore */ }
    if (opts && opts.focusComments) {
      var commentsEl = document.getElementById('comments');
      if (commentsEl && commentsEl.scrollIntoView) commentsEl.scrollIntoView({ block: 'start' });
    } else {
      readerEl.scrollIntoView({ block: 'start' });
    }
    if (!opts || opts.pushState !== false) {
      try { window.history.pushState({ dingpan: 'story', story: storyId }, '', buildUrl({ story: storyId })); } catch (e) { /* ignore */ }
    }
  }

  function restoreReadingPosition(storyId) {
    var target = null;
    if (storyId) {
      var nodes = document.querySelectorAll('[data-story-id]');
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].getAttribute('data-story-id') === storyId) { target = nodes[i]; break; }
      }
    }
    if (target) {
      // 标题停在页面中上方（约视口 30% 处），避免贴顶被导航栏遮挡。
      var top = target.getBoundingClientRect().top + window.scrollY - Math.round(window.innerHeight * 0.3);
      try { window.scrollTo(0, Math.max(0, top)); } catch (e) { /* ignore */ }
    } else if (readerReturnScrollY != null) {
      try { window.scrollTo(0, readerReturnScrollY); } catch (e) { /* ignore */ }
    }
    readerReturnScrollY = null;
  }

  function closeReaderView(storyId) {
    readerEl.hidden = true;
    readerStoryId = null;
    readerSourceIndex = null;
    showTab(activeTab);
    if (lastFocusedEl && lastFocusedEl.focus) {
      try { lastFocusedEl.focus(); } catch (e) { /* ignore */ }
    }
    lastFocusedEl = null;
    restoreReadingPosition(storyId);
  }

  function closeReader() {
    if (window.history.state && window.history.state.dingpan === 'story') {
      window.history.back();
      return;
    }
    try { window.history.replaceState({}, '', buildUrl({ story: null })); } catch (e) { /* ignore */ }
    closeReaderView(readerStoryId);
  }

  /* ---------- 评论 ---------- */

  function renderComments(story) {
    var section = document.createElement('section');
    section.className = 'comments';
    section.id = 'comments';

    var heading = document.createElement('h3');
    heading.className = 'comments-title';
    heading.textContent = '评论 ';
    var countEl = document.createElement('span');
    countEl.className = 'comments-count';
    countEl.textContent = String(commentCount(story.id));
    heading.appendChild(countEl);
    section.appendChild(heading);

    var listEl = document.createElement('div');
    listEl.className = 'comment-list';
    listEl.textContent = '正在加载评论…';
    section.appendChild(listEl);

    var form = document.createElement('form');
    form.className = 'comment-form';
    var authorInput = document.createElement('input');
    authorInput.type = 'text';
    authorInput.className = 'comment-author-input';
    authorInput.placeholder = '昵称（可选）';
    authorInput.maxLength = 40;
    var textArea = document.createElement('textarea');
    textArea.className = 'comment-text-input';
    textArea.placeholder = '写下你的评论…';
    textArea.maxLength = 1000;
    textArea.rows = 3;
    var submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'btn-primary comment-submit';
    submit.textContent = '发表评论';
    var tip = document.createElement('span');
    tip.className = 'comment-tip';
    form.appendChild(authorInput);
    form.appendChild(textArea);
    form.appendChild(submit);
    form.appendChild(tip);
    section.appendChild(form);

    var date = (currentEdition && currentEdition.date) || '';

    function setList(items) {
      listEl.innerHTML = '';
      countEl.textContent = String(items.length);
      if (!items.length) {
        var empty = document.createElement('p');
        empty.className = 'comment-empty';
        empty.textContent = '还没有评论，来写第一条吧。';
        listEl.appendChild(empty);
        return;
      }
      items.forEach(function (item) {
        var row = document.createElement('div');
        row.className = 'comment-item';
        var head = document.createElement('div');
        head.className = 'comment-meta';
        var who = document.createElement('span');
        who.className = 'comment-author';
        who.textContent = item.author || '匿名';
        var at = document.createElement('span');
        at.className = 'comment-time';
        at.textContent = item.at || '';
        head.appendChild(who); head.appendChild(at);
        var body = document.createElement('p');
        body.className = 'comment-body';
        body.textContent = item.text || '';
        row.appendChild(head); row.appendChild(body);
        listEl.appendChild(row);
      });
    }

    function refresh() {
      fetch('api/comments?date=' + encodeURIComponent(date) + '&storyId=' + encodeURIComponent(story.id), { cache: 'no-store' })
        .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
        .then(function (data) {
          var items = (data && data.items) || [];
          commentCounts[story.id] = items.length;
          setList(items);
          refreshCommentButtons();
        })
        .catch(function () { listEl.textContent = '评论加载失败，请稍后重试。'; });
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var text = textArea.value.trim();
      if (!text) { tip.textContent = '请先填写评论内容'; return; }
      submit.disabled = true;
      tip.textContent = '发送中…';
      fetch('api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: date, storyId: story.id, author: authorInput.value.trim(), text: text })
      })
        .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
        .then(function (data) {
          textArea.value = '';
          tip.textContent = '评论已发表';
          if (data && typeof data.count === 'number') commentCounts[story.id] = data.count;
          refresh();
        })
        .catch(function () { tip.textContent = '发表失败，请稍后重试'; })
        .then(function () { submit.disabled = false; });
    });

    refresh();
    return section;
  }

  /* ---------- Tab 切换 ---------- */

  function showTab(tab) {
    activeTab = tab;
    ['today', 'compare', 'deep', 'me'].forEach(function (k) {
      tabEls[k].hidden = k !== tab;
    });
    navButtons.forEach(function (btn) {
      var on = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-current', on ? 'page' : 'false');
    });
    if (!currentEdition) return;
    if (tab === 'today') renderToday(currentEdition);
    if (tab === 'compare') renderCompare(currentEdition);
    if (tab === 'deep') renderDeep(currentEdition);
    if (tab === 'me') renderMe();
  }

  function switchTab(tab, silent) {
    readerEl.hidden = true;
    readerStoryId = null;
    readerSourceIndex = null;
    if (!silent) {
      try { window.history.replaceState({}, '', buildUrl({ tab: tab })); } catch (e) { /* ignore */ }
    }
    showTab(tab);
  }

  function buildUrl(opts) {
    var params = new URLSearchParams(window.location.search);
    var date = params.get('date');
    var tab = opts && opts.tab !== undefined ? opts.tab : (activeTab !== 'today' ? activeTab : null);
    var story = opts && opts.story !== undefined ? opts.story : readerStoryId;
    if (!tab) params.delete('tab'); else params.set('tab', tab);
    if (!story) params.delete('story'); else params.set('story', story);
    var src = opts && opts.src !== undefined ? opts.src : readerSourceIndex;
    if (src === null || src === undefined || src === '') params.delete('src'); else params.set('src', String(src));
    var cat = null;
    if ((tab || activeTab) === 'today') {
      cat = opts && opts.cat !== undefined ? opts.cat : activeCat;
      if (!cat || cat === RECOMMEND_TAB) cat = null;
    }
    if (!cat) params.delete('cat'); else params.set('cat', cat);
    var q = params.toString();
    return './' + (q ? '?' + q : '');
  }

  function getParams() {
    var out = { date: null, tab: 'today', story: null, src: null, cat: RECOMMEND_TAB };
    try {
      var params = new URLSearchParams(window.location.search);
      var d = params.get('date');
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) out.date = d;
      var t = params.get('tab');
      if (t && tabEls[t]) out.tab = t;
      var c = params.get('cat');
      if (c && (c === RECOMMEND_TAB || ALL_CATEGORIES.indexOf(c) !== -1)) out.cat = c;
      out.story = params.get('story');
      var sr = params.get('src');
      out.src = (sr !== null && /^\d+$/.test(sr)) ? parseInt(sr, 10) : null;
    } catch (e) { /* ignore */ }
    return out;
  }

  function renderEdition(edition) {
    currentEdition = edition;
    stateEl.hidden = true;
    var count = recommendedStories(edition).length;
    var dateText = (edition.date || '').replace(/-/g, '.');
    var parts = [dateText, '第 ' + String(edition.edition_no || 1).padStart(3, '0') + ' 期'];
    var todayDate = todayShanghai();
    var hasToday = false;
    var latestDate = edition.date;
    if (latestIndex && Array.isArray(latestIndex.editions) && latestIndex.editions.length) {
      latestDate = latestIndex.editions.map(function (e) { return String(e.date || ''); }).sort().pop();
      hasToday = latestIndex.editions.some(function (e) { return e.date === todayDate; });
    }
    if (!hasToday && edition.date === latestDate) parts.push('今日尚未出刊');
    metaEl.textContent = parts.join(' · ');
    demoBanner.hidden = !edition.demo;
    document.title = '观止 · ' + dateText;

    var p = getParams();
    activeTab = p.tab || 'today';
    activeCat = p.cat || RECOMMEND_TAB;
    renderToday(edition);
    renderCompare(edition);
    renderDeep(edition);
    renderMe();
    showTab(activeTab);
    readerEl.hidden = true;
    readerStoryId = null;
    readerSourceIndex = null;
    loadCommentSummary(edition.date);
    if (p.story) {
      openReader(p.story, { pushState: false, sourceIndex: p.src });
    }
  }

  function navigateTo(date) {
    try { window.history.pushState({ date: date }, '', './?date=' + encodeURIComponent(date)); } catch (e) { /* ignore */ }
    load(date);
  }

  function load(forcedDate) {
    var params = getParams();
    var requestedDate = forcedDate || params.date;
    var myToken = ++loadToken;
    if (!latestIndex) showState('正在加载…');
    fetchJson('data/index.json?t=' + Date.now())
      .then(function (index) {
        if (myToken !== loadToken) return null;
        latestIndex = index;
        var editions = Array.isArray(index.editions) ? index.editions.slice().sort(function (a, b) {
          return String(b.date).localeCompare(String(a.date));
        }) : [];
        if (editions.length === 0) { showState('暂无刊物'); return null; }
        var target = null;
        if (requestedDate) {
          target = editions.find(function (item) { return item.date === requestedDate; });
          if (!target) { showState('指定期次不存在：' + requestedDate); return null; }
        } else {
          var real = editions.find(function (item) { return !item.demo; });
          target = real || editions[0];
        }
        return fetchJson('data/' + target.path + '?t=' + Date.now()).then(function (edition) {
          if (myToken !== loadToken) return;
          edition.date = edition.date || target.date;
          edition.edition_no = edition.edition_no || target.edition_no;
          renderEdition(edition);
        });
      })
      .catch(function (err) {
        if (myToken !== loadToken) return;
        showState('数据加载失败，请稍后刷新重试');
        if (window.console) console.error(err);
      });
  }

  markReadBtn.addEventListener('click', function () {
    if (!currentEdition) return;
    markRead(currentEdition.date);
    renderToday(currentEdition);
    renderMe();
  });

  navButtons.forEach(function (btn) {
    btn.addEventListener('click', function () { switchTab(btn.getAttribute('data-tab')); });
  });

  window.addEventListener('popstate', function () {
    var p = getParams();
    if (p.date && (!currentEdition || p.date !== currentEdition.date)) { load(p.date); return; }
    if (!currentEdition) { load(); return; }
    if (p.story) {
      var wantSrc = p.src === undefined ? null : p.src;
      if (p.story !== readerStoryId || wantSrc !== readerSourceIndex) {
        openReader(p.story, { pushState: false, sourceIndex: wantSrc });
      }
      return;
    }
    if (!readerEl.hidden || readerStoryId) {
      var closedStory = readerStoryId;
      readerEl.hidden = true;
      readerStoryId = null;
      readerSourceIndex = null;
      showTab(activeTab);
      restoreReadingPosition(closedStory);
      return;
    }
    activeTab = p.tab || 'today';
    activeCat = p.cat || RECOMMEND_TAB;
    showTab(activeTab);
  });

  // 数据契约（分类等）由发布端生成，前端优先使用；缺失时回退内置默认值
  fetchJson('data/contract.json?t=' + Date.now())
    .then(function (contract) {
      if (contract && Array.isArray(contract.categories) && contract.categories.length) {
        ALL_CATEGORIES = contract.categories.slice();
        if (ALL_CATEGORIES.indexOf(activeCat) === -1) activeCat = RECOMMEND_TAB;
      }
      if (contract && Number(contract.max_per_category) > 0) {
        CATEGORY_LIMIT = Number(contract.max_per_category);
      }
    })
    .catch(function () { /* 回退内置分类 */ })
    .then(function () { load(null); });
})();
