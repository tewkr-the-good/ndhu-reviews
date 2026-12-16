/* NDHU Course Review App */
(function () {
  'use strict';

  const CFG = window.NDHU_CONFIG || {};
  const $ = (s, p) => (p || document).querySelector(s);
  const $$ = (s, p) => [...(p || document).querySelectorAll(s)];

  const scoreMap = { 'A+': 5, A: 5, 'A-': 5, 'B+': 4, B: 4, 'B-': 4, 'C+': 3, C: 3, 'C-': 3, 'D+': 2, D: 2, 'D-': 2, 'E+': 1, E: 1 };
  const recLabels = { 5: '大推', 4: '推', 3: '普通', 2: '不推', 1: '很不推' };
  const hardLabels = { 5: '很難', 4: '難', 3: '普通', 2: '簡單', 1: '很簡單' };

  let courses = [];
  let supabase = null;
  let user = null;
  let currentPage = 1;
  const PAGE_SIZE = 20;

  // Persistent home filter state
  const homeState = {
    query: '',
    dept: '',
    preset: 'all', // 'all' | 'top_rec' | 'easy'
    sort: 'reviews', // 'reviews' | 'recommend' | 'easy' | 'hard' | 'name'
  };

  // SVG icons
  const heartSVG = (filled) => `<svg class="heart-icon ${filled ? 'filled' : 'empty'}" viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 000-7.78z" fill="currentColor"/></svg>`;
  const starSVG = (filled) => `<svg class="star-icon ${filled ? 'filled' : 'empty'}" viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 22 12 18.56 5.82 22 7 14.14l-5-4.87 6.91-1.01L12 2z" fill="currentColor"/></svg>`;

  function hearts(val, size) {
    const n = Math.round(val);
    const cls = size === 'lg' ? 'hearts hearts-lg' : 'hearts';
    return `<span class="${cls}">${[1, 2, 3, 4, 5].map(i => heartSVG(i <= n)).join('')}</span>`;
  }

  function stars(val, size) {
    const n = Math.round(val);
    const cls = size === 'lg' ? 'stars stars-lg' : 'stars';
    return `<span class="${cls}">${[1, 2, 3, 4, 5].map(i => starSVG(i <= n)).join('')}</span>`;
  }

  function letterToNum(letter) { return scoreMap[letter] || 0; }
  function numToLetter(n) { return { 5: 'A', 4: 'B', 3: 'C', 2: 'D', 1: 'E' }[n] || ''; }

  function formatDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  }

  // Toast
  function toast(msg, type) {
    const el = document.createElement('div');
    el.className = `toast toast-${type || 'success'}`;
    el.textContent = msg;
    $('#toast-container').appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  // Data loading & localStorage cache (15 min TTL to save Supabase egress)
  const COURSES_CACHE_KEY = 'ndhu-courses-cache-v1';
  const COURSES_CACHE_TTL = 15 * 60 * 1000;

  function readCoursesCache() {
    try {
      const raw = localStorage.getItem(COURSES_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.courses) || !parsed.courses.length) return null;
      if (Date.now() - (parsed.ts || 0) > COURSES_CACHE_TTL) return null;
      return parsed.courses.map(c => ({ ...c, reviews: [] }));
    } catch (e) {
      return null;
    }
  }

  function saveCoursesCache(list) {
    try {
      const compact = list.map(c => ({
        id: c.id,
        name: c.name,
        teacher: c.teacher,
        department: c.department,
        reviewCount: c.reviewCount,
        avgRecommend: c.avgRecommend,
        avgHard: c.avgHard,
      }));
      localStorage.setItem(COURSES_CACHE_KEY, JSON.stringify({ ts: Date.now(), courses: compact }));
    } catch (e) {
      // Ignore storage quota or private browsing errors
    }
  }

  async function loadData() {
    if (supabase) {
      const cached = readCoursesCache();
      if (cached) {
        courses = cached;
        console.log(`Loaded ${courses.length} courses from cache`);
        return;
      }
      try {
        let all = [];
        let from = 0;
        const batch = 1000;
        while (true) {
          const { data, error } = await supabase.from('course_stats').select('*')
            .order('review_count', { ascending: false }).range(from, from + batch - 1);
          if (error || !data) break;
          all = all.concat(data);
          if (data.length < batch) break;
          from += batch;
        }
        if (all.length > 0) {
          courses = all.map(c => ({
            id: c.id, name: c.name, teacher: c.teacher,
            department: c.department,
            reviewCount: c.review_count || 0,
            avgRecommend: c.avg_recommend ? +c.avg_recommend : null,
            avgHard: c.avg_difficulty ? +c.avg_difficulty : null,
            reviews: [],
          }));
          saveCoursesCache(courses);
          console.log(`Loaded ${courses.length} courses from Supabase`);
          return;
        }
      } catch (e) {
        console.warn('Supabase load failed, falling back to seed.json:', e);
      }
    }
    try {
      const res = await fetch('seed.json');
      courses = await res.json();
    } catch (e) {
      console.error('Failed to load seed data:', e);
      courses = [];
    }
  }

  async function loadCourseReviews(courseId) {
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('reviews')
          .select('*')
          .eq('course_id', courseId)
          .order('created_at', { ascending: false });
        if (!error && data) {
          const reviewIds = data.map(r => r.id);
          const repliesByReview = new Map();
          if (reviewIds.length > 0) {
            const { data: replyRows, error: replyErr } = await supabase
              .from('replies')
              .select('*')
              .in('review_id', reviewIds)
              .order('created_at', { ascending: true });
            if (!replyErr && replyRows) {
              for (const rp of replyRows) {
                if (!repliesByReview.has(rp.review_id)) repliesByReview.set(rp.review_id, []);
                repliesByReview.get(rp.review_id).push({
                  id: rp.id,
                  user_id: rp.user_id,
                  comment: rp.comment,
                  timestamp: rp.created_at,
                });
              }
            }
          }
          return data.map(r => ({
            id: r.id,
            user_id: r.user_id,
            recommend: numToLetter(r.recommend),
            hard: numToLetter(r.difficulty),
            comment: r.comment,
            year: r.year,
            timestamp: r.created_at,
            views: r.views,
            restricted: r.restricted,
            replies: repliesByReview.get(r.id) || [],
          }));
        }
      } catch (e) {
        console.warn('Failed to load reviews from Supabase');
      }
    }
    const course = courses.find(c => c.id === courseId);
    return course?.reviews || [];
  }

  async function refreshCourseStats(courseId) {
    if (!supabase) return;
    try {
      const { data, error } = await supabase
        .from('course_stats')
        .select('*')
        .eq('id', courseId)
        .single();
      if (!error && data) {
        const idx = courses.findIndex(c => c.id === courseId);
        if (idx !== -1) {
          courses[idx] = {
            ...courses[idx],
            reviewCount: data.review_count || 0,
            avgRecommend: data.avg_recommend ? +data.avg_recommend : null,
            avgHard: data.avg_difficulty ? +data.avg_difficulty : null,
          };
          saveCoursesCache(courses);
        }
      }
    } catch (e) {
      console.warn('Failed to refresh course stats');
    }
  }

  // Router
  function getHash() { return location.hash.slice(1) || '/'; }
  function navigate(path) { location.hash = path; }

  async function route() {
    const path = getHash();
    const app = $('#app');

    $$('.mobile-nav-item').forEach(el => {
      el.classList.toggle('active', el.getAttribute('href') === '#' + path || (path.startsWith('/course/') && el.dataset.page === 'home'));
    });

    if (path === '/' || path === '') {
      currentPage = 1;
      renderHome(app);
    } else if (path === '/search') {
      renderSearch(app);
    } else if (path.startsWith('/course/')) {
      const id = parseInt(path.split('/')[2]);
      renderCourse(app, id);
    } else if (path === '/add') {
      renderAddReview(app);
    } else if (path.startsWith('/add/')) {
      const id = parseInt(path.split('/')[2]);
      renderAddReview(app, id);
    } else if (path === '/profile') {
      renderProfile(app);
    } else {
      app.innerHTML = '<div class="container-narrow empty-state"><p>找不到頁面</p></div>';
    }
  }

  // Compute sorted department list with counts
  function getDepartmentStats() {
    const map = new Map();
    for (const c of courses) {
      if (!c.department) continue;
      map.set(c.department, (map.get(c.department) || 0) + 1);
    }
    return [...map.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hant-TW'));
  }

  // Home view (Editorial Magazine + Dcard Campus Forum)
  function renderHome(app) {
    const totalReviews = courses.reduce((s, c) => s + c.reviewCount, 0);
    const deptStats = getDepartmentStats();

    app.innerHTML = `
      <div class="container">
        <header class="masthead">
          <div class="masthead-inner">
            <div>
              <div class="masthead-eyebrow">${esc(CFG.eyebrow || 'NATIONAL DONG HWA UNIVERSITY')}</div>
              <h1>${esc(CFG.siteName || '東華推課高清無碼')}</h1>
              <p class="masthead-sub">${esc(CFG.subtitle || 'TWERK · OPEN COURSE REVIEWS FOR NDHU')}</p>
            </div>
            <div class="masthead-stats">
              <div class="masthead-stat"><b>${courses.length.toLocaleString()}</b><span>門課程</span></div>
              <div class="masthead-stat"><b>${totalReviews.toLocaleString()}</b><span>則評價</span></div>
              <div class="masthead-stat"><b>${deptStats.length}</b><span>個看板</span></div>
            </div>
          </div>
        </header>

        <div class="forum-layout">
          <aside class="forum-sidebar">
            <div class="sidebar-section-title">精選看板</div>
            <div class="board-quick-list" id="board-presets">
              <button type="button" class="board-item ${homeState.preset === 'all' && !homeState.dept ? 'active' : ''}" data-preset="all">
                <span>📚 全部課程</span>
                <span class="board-item-count">${courses.length}</span>
              </button>
              <button type="button" class="board-item ${homeState.preset === 'top_rec' ? 'active' : ''}" data-preset="top_rec">
                <span>❤️ 高推薦精選</span>
                <span class="board-item-count">≥ 4.5</span>
              </button>
              <button type="button" class="board-item ${homeState.preset === 'easy' ? 'active' : ''}" data-preset="easy">
                <span>🍃 輕鬆好過</span>
                <span class="board-item-count">≤ 2.2</span>
              </button>
            </div>
            <div class="sidebar-dept-wrap">
              <div class="sidebar-section-title">系所 / 通識看板</div>
              <input type="text" class="sidebar-dept-filter" id="sidebar-dept-filter" placeholder="篩選看板名稱...">
              <div class="sidebar-dept-list" id="sidebar-dept-list">
                ${renderDeptButtons(deptStats, '')}
              </div>
            </div>
          </aside>

          <section class="forum-feed">
            <div class="feed-toolbar">
              <div class="search-box">
                <svg class="icon search-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M16 16l4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
                <input class="search-input" id="search-input" type="text" value="${esc(homeState.query)}" placeholder="搜尋課程名稱、授課老師或系所...">
                <div class="search-suggestions" id="search-suggestions"></div>
              </div>
              <div class="sort-tabs" id="sort-tabs">
                <button type="button" class="sort-tab ${homeState.sort === 'reviews' ? 'active' : ''}" data-sort="reviews">熱門討論</button>
                <button type="button" class="sort-tab ${homeState.sort === 'recommend' ? 'active' : ''}" data-sort="recommend">最高推薦</button>
                <button type="button" class="sort-tab ${homeState.sort === 'easy' ? 'active' : ''}" data-sort="easy">最簡單</button>
                <button type="button" class="sort-tab ${homeState.sort === 'hard' ? 'active' : ''}" data-sort="hard">最困難</button>
                <button type="button" class="sort-tab ${homeState.sort === 'name' ? 'active' : ''}" data-sort="name">名稱排序</button>
              </div>
            </div>

            <div class="info-bar">
              <span id="result-count"></span>
              <div id="active-chips"></div>
            </div>

            <div class="course-feed-list" id="course-list"></div>
            <div id="load-more-wrap"></div>
          </section>
        </div>
      </div>
    `;

    const navSearch = $('#nav-search-input');
    if (navSearch) navSearch.value = homeState.query;

    filterAndRender();
    bindHomeEvents(deptStats);
  }

  function renderDeptButtons(deptStats, filterText) {
    const q = filterText.trim().toLowerCase();
    const list = q ? deptStats.filter(d => d.name.toLowerCase().includes(q)) : deptStats;
    if (!list.length) return '<div style="padding:8px;font-size:.78rem;color:var(--text-muted)">無符合看板</div>';
    return list.map(d => `
      <button type="button" class="board-item ${homeState.dept === d.name ? 'active' : ''}" data-dept="${esc(d.name)}">
        <span>${esc(d.name)}</span>
        <span class="board-item-count">${d.count}</span>
      </button>
    `).join('');
  }

  function renderCourseList(list, append) {
    const start = append ? (currentPage - 1) * PAGE_SIZE : 0;
    const end = currentPage * PAGE_SIZE;
    const slice = list.slice(start, end);
    const container = $('#course-list');
    if (!container) return;

    if (!append && slice.length === 0) {
      container.innerHTML = '<div class="empty-state" style="border:none"><p>找不到符合條件的課程</p></div>';
    } else {
      const html = slice.map(c => courseCard(c)).join('');
      if (append) {
        container.insertAdjacentHTML('beforeend', html);
      } else {
        container.innerHTML = html;
      }
    }

    const wrap = $('#load-more-wrap');
    if (wrap) {
      if (end < list.length) {
        wrap.innerHTML = `<button class="load-more" id="load-more-btn">載入更多課程（還有 ${list.length - end} 門）</button>`;
        $('#load-more-btn').onclick = () => {
          currentPage++;
          renderCourseList(list, true);
        };
      } else {
        wrap.innerHTML = '';
      }
    }
  }

  function courseCard(c) {
    const rec = c.avgRecommend;
    const diff = c.avgHard;
    return `
      <article class="course-card" onclick="location.hash='/course/${c.id}'">
        <div class="cc-top">
          <div class="cc-meta-left">
            ${c.department ? `<span class="cc-badge">${esc(c.department)}</span>` : ''}
            <span class="cc-teacher">${esc(c.teacher)}</span>
          </div>
          <span class="cc-count">💬 ${c.reviewCount}</span>
        </div>
        <div class="cc-name">${esc(c.name)}</div>
        <div class="cc-bottom">
          <div class="cc-scores">
            ${rec ? `<span class="cc-score">${hearts(rec)} <span class="score-val">${rec}</span> 推薦</span>` : ''}
            ${diff ? `<span class="cc-score">${stars(diff)} <span class="score-val">${diff}</span> 難度</span>` : ''}
          </div>
          <span class="cc-read-hint">查看討論 →</span>
        </div>
      </article>
    `;
  }

  function bindHomeEvents(deptStats) {
    const input = $('#search-input');
    const sugBox = $('#search-suggestions');
    const navInput = $('#nav-search-input');

    const updateSuggestions = (q) => {
      if (!sugBox) return;
      if (q.length < 1) {
        sugBox.classList.remove('active');
        return;
      }
      const matches = courses.filter(c =>
        c.name.toLowerCase().includes(q) ||
        c.teacher.toLowerCase().includes(q) ||
        (c.department && c.department.toLowerCase().includes(q))
      ).slice(0, 8);

      if (matches.length) {
        sugBox.innerHTML = matches.map(c => `
          <div class="search-suggestion" data-id="${c.id}">
            <div class="ss-course">${esc(c.name)}</div>
            <div class="ss-teacher">${esc(c.teacher)}${c.department ? ` · ${esc(c.department)}` : ''}</div>
          </div>
        `).join('');
        sugBox.classList.add('active');
        $$('.search-suggestion', sugBox).forEach(el => {
          el.onclick = () => {
            sugBox.classList.remove('active');
            navigate('/course/' + el.dataset.id);
          };
        });
      } else {
        sugBox.classList.remove('active');
      }
    };

    if (input) {
      let debounce;
      input.addEventListener('input', () => {
        homeState.query = input.value.trim();
        if (navInput) navInput.value = homeState.query;
        clearTimeout(debounce);
        debounce = setTimeout(() => {
          updateSuggestions(homeState.query.toLowerCase());
          filterAndRender();
        }, 180);
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          if (sugBox) sugBox.classList.remove('active');
          filterAndRender();
        }
      });
    }

    document.addEventListener('click', (e) => {
      if (sugBox && input && !sugBox.contains(e.target) && e.target !== input) {
        sugBox.classList.remove('active');
      }
    });

    // Presets
    const presetWrap = $('#board-presets');
    if (presetWrap) {
      presetWrap.addEventListener('click', (e) => {
        const btn = e.target.closest('.board-item');
        if (!btn) return;
        homeState.preset = btn.dataset.preset;
        if (homeState.preset === 'all') homeState.dept = '';
        updateSidebarActive();
        filterAndRender();
      });
    }

    // Department filter & click
    const deptFilterInp = $('#sidebar-dept-filter');
    const deptListEl = $('#sidebar-dept-list');
    if (deptFilterInp && deptListEl) {
      deptFilterInp.addEventListener('input', () => {
        deptListEl.innerHTML = renderDeptButtons(deptStats, deptFilterInp.value);
      });
    }
    if (deptListEl) {
      deptListEl.addEventListener('click', (e) => {
        const btn = e.target.closest('.board-item');
        if (!btn) return;
        const clicked = btn.dataset.dept;
        homeState.dept = homeState.dept === clicked ? '' : clicked;
        if (homeState.dept) homeState.preset = 'all';
        updateSidebarActive();
        filterAndRender();
      });
    }

    // Sort tabs
    const sortTabs = $('#sort-tabs');
    if (sortTabs) {
      sortTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('.sort-tab');
        if (!btn) return;
        homeState.sort = btn.dataset.sort;
        $$('.sort-tab', sortTabs).forEach(el => el.classList.toggle('active', el === btn));
        filterAndRender();
      });
    }
  }

  function updateSidebarActive() {
    $$('#board-presets .board-item').forEach(el => {
      const isAll = el.dataset.preset === 'all';
      el.classList.toggle('active', isAll ? (homeState.preset === 'all' && !homeState.dept) : el.dataset.preset === homeState.preset);
    });
    $$('#sidebar-dept-list .board-item').forEach(el => {
      el.classList.toggle('active', el.dataset.dept === homeState.dept);
    });
  }

  function filterAndRender() {
    const q = homeState.query.trim().toLowerCase();
    let filtered = [...courses];

    if (q) {
      filtered = filtered.filter(c =>
        c.name.toLowerCase().includes(q) ||
        c.teacher.toLowerCase().includes(q) ||
        (c.department && c.department.toLowerCase().includes(q))
      );
    }
    if (homeState.dept) {
      filtered = filtered.filter(c => c.department === homeState.dept);
    }
    if (homeState.preset === 'top_rec') {
      filtered = filtered.filter(c => c.avgRecommend && c.avgRecommend >= 4.5 && c.reviewCount >= 2);
    } else if (homeState.preset === 'easy') {
      filtered = filtered.filter(c => c.avgHard && c.avgHard <= 2.2 && c.reviewCount >= 2);
    }

    switch (homeState.sort) {
      case 'recommend': filtered.sort((a, b) => (b.avgRecommend || 0) - (a.avgRecommend || 0) || b.reviewCount - a.reviewCount); break;
      case 'easy': filtered.sort((a, b) => (a.avgHard || 6) - (b.avgHard || 6) || b.reviewCount - a.reviewCount); break;
      case 'hard': filtered.sort((a, b) => (b.avgHard || 0) - (a.avgHard || 0) || b.reviewCount - a.reviewCount); break;
      case 'name': filtered.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant-TW')); break;
      default: filtered.sort((a, b) => b.reviewCount - a.reviewCount);
    }

    const countEl = $('#result-count');
    if (countEl) countEl.textContent = `共 ${filtered.length.toLocaleString()} 門課程`;

    const chipsEl = $('#active-chips');
    if (chipsEl) {
      const chips = [];
      if (homeState.dept) chips.push(`<span class="active-filter-chip">看板：${esc(homeState.dept)} <button type="button" data-clear="dept" title="清除">×</button></span>`);
      if (homeState.preset === 'top_rec') chips.push(`<span class="active-filter-chip">高推薦 ≥ 4.5 <button type="button" data-clear="preset" title="清除">×</button></span>`);
      if (homeState.preset === 'easy') chips.push(`<span class="active-filter-chip">輕鬆好過 ≤ 2.2 <button type="button" data-clear="preset" title="清除">×</button></span>`);
      if (homeState.query) chips.push(`<span class="active-filter-chip">搜尋：${esc(homeState.query)} <button type="button" data-clear="query" title="清除">×</button></span>`);
      chipsEl.innerHTML = chips.join(' ');
      $$('button[data-clear]', chipsEl).forEach(btn => {
        btn.onclick = () => {
          const what = btn.dataset.clear;
          if (what === 'dept') homeState.dept = '';
          if (what === 'preset') homeState.preset = 'all';
          if (what === 'query') {
            homeState.query = '';
            const si = $('#search-input');
            const ni = $('#nav-search-input');
            if (si) si.value = '';
            if (ni) ni.value = '';
          }
          updateSidebarActive();
          filterAndRender();
        };
      });
    }

    currentPage = 1;
    renderCourseList(filtered);
  }

  // Search page (mobile)
  function renderSearch(app) {
    app.innerHTML = `
      <div class="container-narrow">
        <h2 class="page-title">搜尋課程</h2>
        <div class="search-box" style="margin-bottom:16px">
          <svg class="icon search-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M16 16l4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
          <input class="search-input" id="mobile-search" type="text" placeholder="搜尋課程名稱、老師、系所..." autofocus>
        </div>
        <div class="course-feed-list" id="mobile-search-results" style="display:none"></div>
        <div id="mobile-search-empty"></div>
      </div>
    `;
    const inp = $('#mobile-search');
    let debounce;
    inp.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        const q = inp.value.trim().toLowerCase();
        const results = $('#mobile-search-results');
        const empty = $('#mobile-search-empty');
        if (q.length < 1) {
          results.style.display = 'none';
          results.innerHTML = '';
          empty.innerHTML = '';
          return;
        }
        const matches = courses.filter(c =>
          c.name.toLowerCase().includes(q) ||
          c.teacher.toLowerCase().includes(q) ||
          (c.department && c.department.toLowerCase().includes(q))
        ).slice(0, 30);
        if (matches.length) {
          results.style.display = 'flex';
          results.innerHTML = matches.map(c => courseCard(c)).join('');
          empty.innerHTML = '';
        } else {
          results.style.display = 'none';
          results.innerHTML = '';
          empty.innerHTML = '<div class="empty-state"><p>找不到相關課程</p></div>';
        }
      }, 180);
    });
  }

  // Course detail view
  async function renderCourse(app, id) {
    const course = courses.find(c => c.id === id);
    if (!course) {
      app.innerHTML = '<div class="container-narrow empty-state"><p>找不到課程</p></div>';
      return;
    }
    const reviews = supabase ? await loadCourseReviews(id) : (course.reviews || []);
    course.reviews = reviews;

    // Recompute live course averages from fetched reviews so header & home cache stay in sync
    if (supabase) {
      const recNums = reviews.map(r => letterToNum(r.recommend)).filter(Boolean);
      const diffNums = reviews.map(r => letterToNum(r.hard)).filter(Boolean);
      const nextRec = recNums.length ? Math.round((recNums.reduce((s, v) => s + v, 0) / recNums.length) * 10) / 10 : null;
      const nextDiff = diffNums.length ? Math.round((diffNums.reduce((s, v) => s + v, 0) / diffNums.length) * 10) / 10 : null;
      if (course.reviewCount !== reviews.length || course.avgRecommend !== nextRec || course.avgHard !== nextDiff) {
        course.reviewCount = reviews.length;
        course.avgRecommend = nextRec;
        course.avgHard = nextDiff;
        saveCoursesCache(courses);
      }
    }

    const rec = course.avgRecommend;
    const diff = course.avgHard;
    const recN = rec ? Math.round(rec) : 0;
    const diffN = diff ? Math.round(diff) : 0;

    // Assign stable chronological floor numbers (oldest = B1)
    const chrono = [...reviews].sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));
    const floorMap = new Map();
    chrono.forEach((r, idx) => floorMap.set(r.id, idx + 1));

    let reviewSort = 'newest'; // 'newest' | 'oldest' | 'high_rec'

    app.innerHTML = `
      <div class="course-header">
        <div class="course-header-inner">
          <a class="back-btn" href="#/">
            <svg class="icon" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>
            返回課程看板
          </a>
          <div>${course.department ? `<span class="ch-dept-pill">${esc(course.department)}</span>` : ''}</div>
          <h1>${esc(course.name)}</h1>
          <div class="ch-teacher">${esc(course.teacher)} · 共 ${reviews.length} 則評價</div>
          <div class="ch-bottom-bar">
            <div class="ch-scores-row">
              ${rec ? `
              <div class="ch-score-box">
                ${hearts(rec, 'lg')}
                <div>
                  <div class="score-num">${rec}</div>
                  <div class="score-label">推薦 ${recLabels[recN] || ''}</div>
                </div>
              </div>` : ''}
              ${diff ? `
              <div class="ch-score-box">
                ${stars(diff, 'lg')}
                <div>
                  <div class="score-num">${diff}</div>
                  <div class="score-label">難度 ${hardLabels[diffN] || ''}</div>
                </div>
              </div>` : ''}
            </div>
            <button type="button" class="ch-write-cta" onclick="location.hash='/add/${course.id}'">
              ✍️ 寫這門課的評論
            </button>
          </div>
        </div>
      </div>

      <div class="container-narrow">
        <div class="course-thread-bar">
          <div class="section-title">討論串（${reviews.length}）</div>
          <div class="course-sort-pills" id="course-sort-pills">
            <button type="button" class="course-sort-pill active" data-sort="newest">最新</button>
            <button type="button" class="course-sort-pill" data-sort="oldest">最舊</button>
            <button type="button" class="course-sort-pill" data-sort="high_rec">高推薦</button>
          </div>
        </div>
        <div id="reviews-list"></div>
      </div>

      <button class="write-review-btn" onclick="location.hash='/add/${course.id}'" title="寫評論">
        <svg viewBox="0 0 24 24"><path d="M12 5v14m-7-7h14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" fill="none"/></svg>
      </button>
    `;

    const renderSortedReviews = () => {
      let list = [...reviews];
      if (reviewSort === 'oldest') {
        list.sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0) || (floorMap.get(a.id) - floorMap.get(b.id)));
      } else if (reviewSort === 'high_rec') {
        list.sort((a, b) => letterToNum(b.recommend) - letterToNum(a.recommend) || new Date(b.timestamp || 0) - new Date(a.timestamp || 0) || (floorMap.get(b.id) - floorMap.get(a.id)));
      } else {
        list.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0) || (floorMap.get(b.id) - floorMap.get(a.id)));
      }
      const listEl = $('#reviews-list');
      if (listEl) {
        listEl.innerHTML = list.length
          ? list.map(r => reviewCard(r, floorMap.get(r.id))).join('')
          : '<div class="empty-state"><p>尚無評論，來發表第一篇吧！</p></div>';
      }
    };

    renderSortedReviews();

    const sortPills = $('#course-sort-pills');
    if (sortPills) {
      sortPills.addEventListener('click', (e) => {
        const btn = e.target.closest('.course-sort-pill');
        if (!btn) return;
        reviewSort = btn.dataset.sort;
        $$('.course-sort-pill', sortPills).forEach(el => el.classList.toggle('active', el === btn));
        renderSortedReviews();
      });
    }

    bindCourseEvents(course, floorMap);
    window.scrollTo(0, 0);
  }

  function renderReplyItem(rp, floorNum, replyIdx) {
    const canDel = user && rp.user_id && rp.user_id === user.id;
    const floorTag = floorNum && replyIdx ? `B${floorNum}-${replyIdx}` : '';
    return `
      <div class="rc-reply" data-reply-id="${rp.id || ''}">
        <div class="rc-reply-text">${escComment(rp.comment || rp.text || '')}</div>
        <div class="rc-reply-meta">
          ${floorTag ? `<span class="rc-reply-floor">${floorTag}</span>` : ''}
          <span>${formatDate(rp.timestamp)}</span>
          ${canDel ? `<button type="button" class="rc-action-link rc-delete-reply" data-reply-id="${rp.id}">刪除</button>` : ''}
        </div>
      </div>
    `;
  }

  function reviewCard(r, floorNum) {
    const recN = letterToNum(r.recommend);
    const diffN = letterToNum(r.hard);
    const replies = (r.replies || []).filter(rp => (rp.comment || rp.text || '').trim());
    const canDeleteReview = user && r.user_id && r.user_id === user.id;
    const floorLabel = floorNum ? `B${floorNum}` : '';

    const isRestricted = r.restricted || (r.comment && r.comment.includes('限定貼文'));
    if (isRestricted) {
      return `
        <article class="review-card" data-review-id="${r.id}">
          <div class="rc-head">
            <div class="rc-floor-group">
              ${floorLabel ? `<span class="rc-floor">${floorLabel}</span>` : ''}
              ${r.year ? `<span class="rc-year">${esc(r.year)}</span>` : ''}
            </div>
            <div class="rc-scores">
              ${recN ? `<span class="rc-score">${hearts(recN)} <span>${recN}</span></span>` : ''}
              ${diffN ? `<span class="rc-score">${stars(diffN)} <span>${diffN}</span></span>` : ''}
            </div>
          </div>
          <div class="rc-restricted">🔒 原站鎖在 Plus 付費牆後，這篇沒搶救到</div>
          <div class="rc-meta">
            <span>${formatDate(r.timestamp)}</span>
          </div>
        </article>
      `;
    }

    return `
      <article class="review-card" data-review-id="${r.id}">
        <div class="rc-head">
          <div class="rc-floor-group">
            ${floorLabel ? `<span class="rc-floor">${floorLabel}</span>` : ''}
            ${r.year ? `<span class="rc-year">${esc(r.year)}</span>` : ''}
          </div>
          <div class="rc-scores">
            ${recN ? `<span class="rc-score">${hearts(recN)} <span>${recN}</span></span>` : ''}
            ${diffN ? `<span class="rc-score">${stars(diffN)} <span>${diffN}</span></span>` : ''}
          </div>
        </div>
        <div class="rc-text">${escComment(r.comment || '')}</div>
        <div class="rc-meta">
          <span>${formatDate(r.timestamp)}</span>
          <div class="rc-meta-spacer">
            <button type="button" class="rc-action-link rc-reply-toggle" data-review-id="${r.id}">
              💬 回覆${replies.length ? ` (${replies.length})` : ''}
            </button>
            <button type="button" class="rc-action-link rc-report-btn" data-review-id="${r.id}">🚩 檢舉</button>
            ${canDeleteReview ? `<button type="button" class="rc-action-link rc-delete-review" data-review-id="${r.id}">刪除</button>` : ''}
          </div>
        </div>
        <div class="rc-replies${replies.length ? '' : ' is-empty'}">
          ${replies.map((rp, idx) => renderReplyItem(rp, floorNum, idx + 1)).join('')}
        </div>
        <div class="rc-reply-box" hidden></div>
      </article>
    `;
  }

  function bindCourseEvents(course, floorMap) {
    const listEl = $('#reviews-list');
    if (!listEl) return;

    listEl.addEventListener('click', async (e) => {
      const toggleBtn = e.target.closest('.rc-reply-toggle');
      if (toggleBtn) {
        const card = toggleBtn.closest('.review-card');
        const box = card.querySelector('.rc-reply-box');
        if (!box.hidden) {
          box.hidden = true;
          box.innerHTML = '';
          return;
        }
        if (!supabase) {
          toast('目前為離線模式，無法回覆', 'error');
          return;
        }
        if (!user) {
          box.innerHTML = `
            <div class="rc-reply-login">
              <span>請先以 @${esc(CFG.allowedDomain || 'gms.ndhu.edu.tw')} 帳號登入後再回覆</span>
              <button type="button" class="btn btn-primary btn-sm" onclick="handleLogin()">登入</button>
            </div>
          `;
          box.hidden = false;
          return;
        }
        box.innerHTML = `
          <form class="rc-reply-form">
            <textarea class="form-textarea rc-reply-input" rows="2" placeholder="輸入你的回覆..."></textarea>
            <div class="rc-reply-actions">
              <button type="button" class="btn btn-ghost btn-sm rc-reply-cancel">取消</button>
              <button type="submit" class="btn btn-primary btn-sm">送出回覆</button>
            </div>
          </form>
        `;
        box.hidden = false;
        box.querySelector('.rc-reply-input').focus();
        return;
      }

      const cancelBtn = e.target.closest('.rc-reply-cancel');
      if (cancelBtn) {
        const box = cancelBtn.closest('.rc-reply-box');
        box.hidden = true;
        box.innerHTML = '';
        return;
      }

      const reportBtn = e.target.closest('.rc-report-btn');
      if (reportBtn) {
        const reviewId = parseInt(reportBtn.dataset.reviewId);
        const rev = (course.reviews || []).find(r => r.id === reviewId);
        openReportModal(rev || { id: reviewId }, course, floorMap.get(reviewId));
        return;
      }

      const delReplyBtn = e.target.closest('.rc-delete-reply');
      if (delReplyBtn) {
        const replyId = parseInt(delReplyBtn.dataset.replyId);
        if (!replyId || !supabase || !user) return;
        if (!confirm('確定要刪除這則回覆嗎？')) return;
        const { error } = await supabase.from('replies').delete().eq('id', replyId);
        if (error) {
          toast('刪除失敗：' + error.message, 'error');
          return;
        }
        const card = delReplyBtn.closest('.review-card');
        const reviewId = parseInt(card.dataset.reviewId);
        const rev = (course.reviews || []).find(r => r.id === reviewId);
        if (rev && rev.replies) rev.replies = rev.replies.filter(rp => rp.id !== replyId);
        delReplyBtn.closest('.rc-reply').remove();
        const cnt = rev?.replies?.length || 0;
        const tBtn = card.querySelector('.rc-reply-toggle');
        if (tBtn) tBtn.textContent = `💬 回覆${cnt ? ` (${cnt})` : ''}`;
        toast('已刪除回覆');
        return;
      }

      const delReviewBtn = e.target.closest('.rc-delete-review');
      if (delReviewBtn) {
        const reviewId = parseInt(delReviewBtn.dataset.reviewId);
        if (!reviewId || !supabase || !user) return;
        if (!confirm('確定要刪除這篇評論嗎？此動作無法復原。')) return;
        const { error } = await supabase.from('reviews').delete().eq('id', reviewId);
        if (error) {
          toast('刪除失敗：' + error.message, 'error');
          return;
        }
        await refreshCourseStats(course.id);
        toast('已刪除評論');
        renderCourse($('#app'), course.id);
      }
    });

    listEl.addEventListener('submit', async (e) => {
      const form = e.target.closest('.rc-reply-form');
      if (!form) return;
      e.preventDefault();
      if (!supabase || !user) {
        toast('請先登入才能回覆', 'error');
        return;
      }
      const card = form.closest('.review-card');
      const reviewId = parseInt(card.dataset.reviewId);
      const input = form.querySelector('.rc-reply-input');
      const comment = input.value.trim();
      if (!comment) {
        toast('請輸入回覆內容', 'error');
        return;
      }
      const submitBtn = form.querySelector('button[type="submit"]');
      submitBtn.disabled = true;
      try {
        const { data, error } = await supabase
          .from('replies')
          .insert({ review_id: reviewId, user_id: user.id, comment })
          .select()
          .single();
        if (error) throw error;
        const newReply = {
          id: data.id,
          user_id: data.user_id,
          comment: data.comment,
          timestamp: data.created_at,
        };
        const rev = (course.reviews || []).find(r => r.id === reviewId);
        if (rev) {
          rev.replies = rev.replies || [];
          rev.replies.push(newReply);
        }
        const repliesWrap = card.querySelector('.rc-replies');
        repliesWrap.classList.remove('is-empty');
        const cnt = rev?.replies?.length || repliesWrap.children.length + 1;
        repliesWrap.insertAdjacentHTML('beforeend', renderReplyItem(newReply, floorMap.get(reviewId), cnt));
        const tBtn = card.querySelector('.rc-reply-toggle');
        if (tBtn) tBtn.textContent = `💬 回覆 (${cnt})`;
        const box = card.querySelector('.rc-reply-box');
        box.hidden = true;
        box.innerHTML = '';
        toast('回覆已送出！');
      } catch (err) {
        toast('回覆失敗：' + err.message, 'error');
        submitBtn.disabled = false;
      }
    });
  }

  // Report modal
  function openReportModal(review, course, floorNum) {
    const existing = $('.modal-overlay');
    if (existing) existing.remove();

    const floorTag = floorNum ? `B${floorNum}` : `#${review.id}`;
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="report-modal-title">
        <div class="modal-head">
          <h2 id="report-modal-title">檢舉評論（${esc(course.name)} · ${floorTag}）</h2>
          <button type="button" class="btn-icon modal-close" aria-label="關閉">✕</button>
        </div>
        <form id="report-form">
          <div class="report-options">
            <label class="report-option"><input type="radio" name="reason" value="廣告或洗版內容" required> 廣告或洗版內容</label>
            <label class="report-option"><input type="radio" name="reason" value="惡意人身攻擊 / 毀謗"> 惡意人身攻擊 / 毀謗</label>
            <label class="report-option"><input type="radio" name="reason" value="與課程無關 / 明顯不實"> 與課程無關 / 明顯不實</label>
            <label class="report-option"><input type="radio" name="reason" value="個資洩漏或不當內容"> 個資洩漏或不當內容</label>
            <label class="report-option"><input type="radio" name="reason" value="其他原因"> 其他原因</label>
          </div>
          <div class="form-group">
            <label class="form-label">補充說明（選填）</label>
            <textarea class="form-textarea" name="detail" rows="3" placeholder="簡述檢舉原因，協助管理員判斷..."></textarea>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px">
            <button type="button" class="btn btn-ghost modal-close">取消</button>
            <button type="submit" class="btn btn-primary">送出檢舉</button>
          </div>
        </form>
      </div>
    `;

    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    $$('.modal-close', overlay).forEach(b => b.onclick = close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    $('#report-form', overlay).addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const reason = fd.get('reason');
      const detail = (fd.get('detail') || '').trim();
      const submitBtn = e.target.querySelector('button[type="submit"]');
      submitBtn.disabled = true;

      if (supabase && user) {
        try {
          const { error } = await supabase.from('reports').insert({
            review_id: review.id,
            user_id: user.id,
            reason,
            detail,
          });
          if (!error) {
            close();
            toast('已收到檢舉回報，感謝協助維護討論品質');
            return;
          }
          console.warn('Supabase report insert fallback:', error.message);
        } catch (err) {
          console.warn('Supabase report failed:', err);
        }
      }

      // Fallback: pre-filled GitHub Issue link when reports table isn't enabled or user is guest
      const title = encodeURIComponent(`[檢舉回報] ${course.name} (${course.teacher}) - ${floorTag}`);
      const body = encodeURIComponent(
        `課程：${course.name}（${course.teacher}）\n` +
        `評論 ID：${review.id}（${floorTag}）\n` +
        `檢舉原因：${reason}\n` +
        `補充說明：${detail || '（無）'}\n` +
        `頁面網址：${location.href}`
      );
      const ghUrl = `https://github.com/tewkr-the-good/ndhu-reviews/issues/new?title=${title}&body=${body}`;
      close();
      window.open(ghUrl, '_blank', 'noopener');
      toast('已為你開啟檢舉回報表單');
    });
  }

  // Add review form
  function renderAddReview(app, courseId) {
    const course = courseId ? courses.find(c => c.id === courseId) : null;

    app.innerHTML = `
      <div class="container-narrow">
        <a class="back-btn" style="color:var(--text-secondary)" href="#${course ? '/course/' + course.id : '/'}">
          <svg class="icon" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>
          返回
        </a>
        <h2 class="page-title">寫課程評論</h2>
        ${!user ? `
          <div class="form-card" style="text-align:center">
            <p style="margin-bottom:12px">請先登入才能發表評論</p>
            <button class="btn btn-primary" onclick="handleLogin()">使用 Google 帳號登入</button>
            <p class="form-hint" style="margin-top:8px">僅限 @${esc(CFG.allowedDomain || 'gms.ndhu.edu.tw')} 帳號</p>
          </div>
        ` : `
          <form id="review-form" class="form-card">
            <div class="form-group">
              <label class="form-label">課程</label>
              ${course
                ? `<input class="form-input" value="${esc(course.name)} - ${esc(course.teacher)}" readonly>
                   <input type="hidden" name="course_id" value="${course.id}">`
                : `<div class="search-box">
                     <svg class="icon search-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M16 16l4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
                     <input class="search-input" id="course-search" type="text" placeholder="搜尋課程名稱或老師...">
                     <div class="search-suggestions" id="course-suggestions"></div>
                   </div>
                   <input type="hidden" id="selected-course-id" name="course_id" value="">`
              }
            </div>
            <div class="form-group">
              <label class="form-label">推薦程度</label>
              <div class="rating-picker" id="rec-picker" data-value="0">
                ${[1, 2, 3, 4, 5].map(() => heartSVG(false)).join('')}
              </div>
              <div class="form-hint" id="rec-label">點擊愛心評分</div>
            </div>
            <div class="form-group">
              <label class="form-label">課程難度</label>
              <div class="rating-picker" id="diff-picker" data-value="0">
                ${[1, 2, 3, 4, 5].map(() => starSVG(false)).join('')}
              </div>
              <div class="form-hint" id="diff-label">點擊星星評分</div>
            </div>
            <div class="form-group">
              <label class="form-label">修課學期</label>
              <select class="form-select" name="year">
                <option value="">選擇學期</option>
                ${generateSemesters().map(s => `<option value="${s}">${s}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">評論內容</label>
              <textarea class="form-textarea" name="comment" placeholder="分享上課方式、點名與評分標準、作業/考試心得..." rows="5"></textarea>
              <div class="form-hint">請分享真實的修課經驗，幫助東華同學選課</div>
            </div>
            <button class="btn btn-primary btn-lg btn-block" type="submit">發表評論</button>
          </form>
        `}
      </div>
    `;

    if (user) {
      bindRatingPicker('rec-picker', 'rec-label', recLabels);
      bindRatingPicker('diff-picker', 'diff-label', hardLabels);
      bindReviewForm();
      if (!course) bindCourseSearch();
    }
  }

  function generateSemesters() {
    const now = new Date();
    const year = now.getFullYear();
    const semesters = [];
    for (let y = year; y >= year - 5; y--) {
      const tw = y - 1911;
      semesters.push(`${tw}-2`, `${tw}-1`);
    }
    return semesters;
  }

  function bindRatingPicker(pickerId, labelId, labels) {
    const picker = $('#' + pickerId);
    const label = $('#' + labelId);
    if (!picker) return;
    const icons = picker.children;

    function update(val) {
      picker.dataset.value = val;
      for (let i = 0; i < 5; i++) {
        icons[i].classList.toggle('filled', i < val);
        icons[i].classList.toggle('empty', i >= val);
      }
      label.textContent = val ? `${val} - ${labels[val] || ''}` : '';
    }

    for (let i = 0; i < 5; i++) {
      icons[i].style.cursor = 'pointer';
      icons[i].addEventListener('click', () => update(i + 1));
      icons[i].addEventListener('mouseenter', () => {
        for (let j = 0; j < 5; j++) {
          icons[j].classList.toggle('filled', j <= i);
          icons[j].classList.toggle('empty', j > i);
        }
      });
    }
    picker.addEventListener('mouseleave', () => {
      const val = parseInt(picker.dataset.value) || 0;
      for (let j = 0; j < 5; j++) {
        icons[j].classList.toggle('filled', j < val);
        icons[j].classList.toggle('empty', j >= val);
      }
    });
  }

  function bindCourseSearch() {
    const input = $('#course-search');
    const sugBox = $('#course-suggestions');
    const hidden = $('#selected-course-id');
    if (!input) return;

    let debounce;
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        const q = input.value.trim().toLowerCase();
        if (q.length < 1) { sugBox.classList.remove('active'); return; }
        const matches = courses.filter(c =>
          c.name.toLowerCase().includes(q) || c.teacher.toLowerCase().includes(q)
        ).slice(0, 8);
        if (matches.length) {
          sugBox.innerHTML = matches.map(c => `
            <div class="search-suggestion" data-id="${c.id}" data-name="${esc(c.name)} - ${esc(c.teacher)}">
              <div class="ss-course">${esc(c.name)}</div>
              <div class="ss-teacher">${esc(c.teacher)}</div>
            </div>
          `).join('');
          sugBox.classList.add('active');
          $$('.search-suggestion', sugBox).forEach(el => {
            el.onclick = () => {
              input.value = el.dataset.name;
              hidden.value = el.dataset.id;
              sugBox.classList.remove('active');
            };
          });
        } else {
          sugBox.classList.remove('active');
        }
      }, 150);
    });
  }

  function bindReviewForm() {
    const form = $('#review-form');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const courseId = parseInt(fd.get('course_id'));
      const rec = parseInt($('#rec-picker').dataset.value);
      const diff = parseInt($('#diff-picker').dataset.value);
      const comment = fd.get('comment').trim();
      const year = fd.get('year');

      if (!courseId) { toast('請選擇課程', 'error'); return; }
      if (!rec) { toast('請選擇推薦程度', 'error'); return; }
      if (!diff) { toast('請選擇課程難度', 'error'); return; }
      if (!comment) { toast('請填寫評論內容', 'error'); return; }

      if (supabase) {
        const submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;
        try {
          const { error } = await supabase.from('reviews').insert({
            course_id: courseId,
            user_id: user.id,
            recommend: rec,
            difficulty: diff,
            comment,
            year,
          });
          if (error) throw error;
          await refreshCourseStats(courseId);
          toast('評論發表成功！');
          navigate('/course/' + courseId);
        } catch (err) {
          toast('發表失敗：' + err.message, 'error');
          if (submitBtn) submitBtn.disabled = false;
        }
      } else {
        toast('目前為離線模式，無法發表評論', 'error');
      }
    });
  }

  // Profile
  async function renderProfile(app) {
    if (!user) {
      app.innerHTML = `
        <div class="container-narrow" style="padding-top:40px">
          <div class="form-card" style="text-align:center;padding:36px 20px">
            <svg class="icon" style="width:56px;height:56px;color:var(--text-muted);margin-bottom:12px" viewBox="0 0 24 24"><path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zm-4 7a7 7 0 00-7 7h14a7 7 0 00-7-7z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>
            <h2 class="page-title" style="padding-top:0">尚未登入</h2>
            <p style="color:var(--text-secondary);margin-bottom:20px;font-size:.9rem">登入後可以發表評論、回覆討論與管理個人紀錄</p>
            <button class="btn btn-primary btn-lg" onclick="handleLogin()">使用 Google 帳號登入</button>
            <p class="form-hint" style="margin-top:10px">僅限 @${esc(CFG.allowedDomain || 'gms.ndhu.edu.tw')} 帳號</p>
          </div>
        </div>
      `;
    } else {
      app.innerHTML = `
        <div class="container-narrow">
          <div class="review-card" style="text-align:center">
            ${user.user_metadata?.avatar_url ? `<img class="user-avatar" src="${user.user_metadata.avatar_url}" style="width:64px;height:64px;margin-bottom:12px">` : ''}
            <h2 style="margin-bottom:4px">${esc(user.user_metadata?.full_name || user.email)}</h2>
            <p style="color:var(--text-secondary);font-size:.85rem">${esc(user.email)}</p>
            <button class="btn btn-outline btn-sm" style="margin-top:16px" onclick="handleLogout()">登出</button>
          </div>
          <div class="section-header">
            <span class="section-title">我發表的評論</span>
            <span class="section-count" id="my-reviews-count"></span>
          </div>
          <div id="my-reviews-list"><div class="empty-state"><p>載入中...</p></div></div>
        </div>
      `;

      if (supabase) {
        const listEl = $('#my-reviews-list');
        const countEl = $('#my-reviews-count');
        const { data, error } = await supabase
          .from('reviews')
          .select('*, courses(id, name, teacher, department)')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false });

        if (!listEl) return;
        if (error) {
          listEl.innerHTML = `<div class="empty-state"><p>載入失敗：${esc(error.message)}</p></div>`;
          return;
        }
        const rows = data || [];
        if (countEl) countEl.textContent = `${rows.length} 則`;
        if (!rows.length) {
          listEl.innerHTML = '<div class="empty-state"><p>你還沒有發表過評論</p></div>';
          return;
        }
        listEl.innerHTML = rows.map(r => {
          const c = r.courses || {};
          return `
            <article class="review-card" data-review-id="${r.id}" data-course-id="${r.course_id}">
              <div class="rc-head">
                <a href="#/course/${r.course_id}" style="flex:1">
                  <div class="cc-name" style="margin-bottom:2px">${esc(c.name || '課程 #' + r.course_id)}</div>
                  <div class="cc-teacher">${esc(c.teacher || '')}${c.department ? ` · ${esc(c.department)}` : ''}</div>
                </a>
                <button type="button" class="rc-action-link rc-delete-my-review" data-review-id="${r.id}" data-course-id="${r.course_id}">刪除</button>
              </div>
              <div class="rc-scores" style="margin-bottom:8px">
                <span class="rc-score">${hearts(r.recommend)} <span>${r.recommend}</span></span>
                <span class="rc-score">${stars(r.difficulty)} <span>${r.difficulty}</span></span>
                ${r.year ? `<span class="rc-year">${esc(r.year)}</span>` : ''}
              </div>
              <div class="rc-text">${escComment(r.comment || '')}</div>
              <div class="rc-meta"><span>${formatDate(r.created_at)}</span></div>
            </article>
          `;
        }).join('');

        listEl.addEventListener('click', async (e) => {
          const delBtn = e.target.closest('.rc-delete-my-review');
          if (!delBtn) return;
          const reviewId = parseInt(delBtn.dataset.reviewId);
          const courseId = parseInt(delBtn.dataset.courseId);
          if (!confirm('確定要刪除這篇評論嗎？此動作無法復原。')) return;
          const { error: delErr } = await supabase.from('reviews').delete().eq('id', reviewId);
          if (delErr) {
            toast('刪除失敗：' + delErr.message, 'error');
            return;
          }
          await refreshCourseStats(courseId);
          toast('已刪除評論');
          renderProfile(app);
        });
      }
    }
  }

  // Auth
  window.handleLogin = async function () {
    if (!supabase) {
      toast('尚未設定 Supabase，無法登入', 'error');
      return;
    }
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          queryParams: { hd: CFG.allowedDomain || 'gms.ndhu.edu.tw' },
          redirectTo: location.origin + location.pathname,
        },
      });
      if (error) throw error;
    } catch (e) {
      toast('登入失敗：' + e.message, 'error');
    }
  };

  window.handleLogout = async function () {
    if (!supabase) return;
    await supabase.auth.signOut();
    user = null;
    route();
    toast('已登出');
  };

  // Theme toggle
  function initTheme() {
    const sunIcon = '<svg class="icon" viewBox="0 0 24 24"><path d="M12 3v1m0 16v1m-8-9H3m18 0h-1m-2.636-6.364l-.707.707M6.343 17.657l-.707.707m0-12.728l.707.707m11.314 11.314l.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>';
    const moonIcon = '<svg class="icon" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1111.21 3a7 7 0 009.79 9.79z" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>';
    const btn = $('#theme-toggle');

    const applyTheme = (theme) => {
      document.documentElement.setAttribute('data-theme', theme);
      if (btn) {
        const isDark = theme === 'dark';
        btn.innerHTML = isDark ? sunIcon : moonIcon;
        const label = isDark ? '切換淺色模式' : '切換深色模式';
        btn.title = label;
        btn.setAttribute('aria-label', label);
      }
    };

    const saved = localStorage.getItem('ndhu-theme');
    const initial = saved || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light');
    applyTheme(initial);

    if (btn) {
      btn.onclick = () => {
        const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        localStorage.setItem('ndhu-theme', next);
      };
    }
  }

  // Navbar search sync
  function initNavSearch() {
    const navInput = $('#nav-search-input');
    if (!navInput) return;
    let debounce;
    navInput.addEventListener('input', () => {
      homeState.query = navInput.value.trim();
      const homeInput = $('#search-input');
      if (homeInput) {
        homeInput.value = homeState.query;
        clearTimeout(debounce);
        debounce = setTimeout(() => filterAndRender(), 180);
      }
    });
    navInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        homeState.query = navInput.value.trim();
        const path = getHash();
        if (path !== '/' && path !== '') {
          navigate('/');
        } else {
          filterAndRender();
        }
      }
    });
  }

  // Escape HTML
  function esc(s) {
    if (!s) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function escComment(s) {
    if (!s) return '';
    return esc(s).replace(/&lt;br\s*\/?\s*&gt;/gi, '<br>');
  }

  // Init
  async function init() {
    if (CFG.supabaseUrl && CFG.supabaseKey && window.supabase) {
      supabase = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
      const { data } = await supabase.auth.getSession();
      if (data?.session?.user) {
        user = data.session.user;
        const email = user.email || '';
        if (CFG.allowedDomain && !email.endsWith('@' + CFG.allowedDomain)) {
          await supabase.auth.signOut();
          user = null;
          toast('僅限 @' + CFG.allowedDomain + ' 帳號登入', 'error');
        }
      }
      supabase.auth.onAuthStateChange(async (event, session) => {
        const nextUser = session?.user || null;
        if (nextUser && CFG.allowedDomain && !(nextUser.email || '').endsWith('@' + CFG.allowedDomain)) {
          await supabase.auth.signOut();
          user = null;
          toast('僅限 @' + CFG.allowedDomain + ' 帳號登入', 'error');
        } else {
          user = nextUser;
        }
        updateAuthUI();
        if (courses.length > 0 && (event === 'SIGNED_IN' || event === 'SIGNED_OUT')) {
          route();
        }
      });
    }

    await loadData();
    initTheme();
    initNavSearch();
    updateAuthUI();
    route();
    window.addEventListener('hashchange', route);
  }

  function updateAuthUI() {
    const area = $('#auth-area');
    if (!area) return;
    if (user) {
      area.innerHTML = `
        <img class="user-avatar" src="${user.user_metadata?.avatar_url || ''}" alt="avatar" onclick="location.hash='/profile'"
             onerror="this.style.display='none'">
      `;
    } else {
      area.innerHTML = `<button class="btn btn-primary btn-sm" onclick="handleLogin()">登入</button>`;
    }
  }

  init();
})();
