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

  // SVG icons
  const heartSVG = (filled) => `<svg class="heart-icon ${filled ? 'filled' : 'empty'}" viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 000-7.78z" fill="currentColor"/></svg>`;
  const starSVG = (filled) => `<svg class="star-icon ${filled ? 'filled' : 'empty'}" viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 22 12 18.56 5.82 22 7 14.14l-5-4.87 6.91-1.01L12 2z" fill="currentColor"/></svg>`;

  function hearts(val, size) {
    const n = Math.round(val);
    const cls = size === 'lg' ? 'hearts hearts-lg' : 'hearts';
    return `<span class="${cls}">${[1,2,3,4,5].map(i => heartSVG(i <= n)).join('')}</span>`;
  }
  function stars(val, size) {
    const n = Math.round(val);
    const cls = size === 'lg' ? 'stars stars-lg' : 'stars';
    return `<span class="${cls}">${[1,2,3,4,5].map(i => starSVG(i <= n)).join('')}</span>`;
  }

  function letterToNum(letter) { return scoreMap[letter] || 0; }

  function timeAgo(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const diff = now - d;
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins} 分鐘前`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs} 小時前`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days} 天前`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months} 個月前`;
    return `${Math.floor(months / 12)} 年前`;
  }

  function formatDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
  }

  // Toast
  function toast(msg, type) {
    const el = document.createElement('div');
    el.className = `toast toast-${type || 'success'}`;
    el.textContent = msg;
    $('#toast-container').appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  // Data loading
  async function loadData() {
    if (supabase) {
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
          return data.map(r => ({
            id: r.id, recommend: numToLetter(r.recommend), hard: numToLetter(r.difficulty),
            comment: r.comment, year: r.year, timestamp: r.created_at,
            views: r.views, restricted: r.restricted, replies: [],
          }));
        }
      } catch (e) {
        console.warn('Failed to load reviews from Supabase');
      }
    }
    const course = courses.find(c => c.id === courseId);
    return course?.reviews || [];
  }

  function numToLetter(n) {
    return { 5: 'A', 4: 'B', 3: 'C', 2: 'D', 1: 'E' }[n] || '';
  }

  // Router
  function getHash() {
    return location.hash.slice(1) || '/';
  }

  function navigate(path) {
    location.hash = path;
  }

  async function route() {
    const path = getHash();
    const app = $('#app');

    // Update mobile nav active state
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
      app.innerHTML = '<div class="container empty-state"><p>找不到頁面</p></div>';
    }
  }

  // Home view
  function renderHome(app) {
    const totalReviews = courses.reduce((s, c) => s + c.reviewCount, 0);
    const depts = new Set(courses.map(c => c.department).filter(Boolean));

    app.innerHTML = `
      <div class="hero">
        <h1>📚 ${CFG.siteName || '東華課程評價'}</h1>
        <p>${CFG.schoolName || '國立東華大學'} 課程評價平台</p>
        <div class="hero-stats">
          <div class="hero-stat"><b>${courses.length}</b>課程</div>
          <div class="hero-stat"><b>${totalReviews.toLocaleString()}</b>評論</div>
          <div class="hero-stat"><b>${depts.size}</b>系所</div>
        </div>
      </div>
      <div class="search-section">
        <div class="search-wrap">
          <div class="search-box">
            <svg class="icon search-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M16 16l4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            <input class="search-input" id="search-input" type="text" placeholder="搜尋課程名稱、老師...">
            <div class="search-suggestions" id="search-suggestions"></div>
          </div>
          <div class="filters">
            <select class="filter-select" id="filter-dept">
              <option value="">全部系所</option>
              ${[...depts].sort().map(d => `<option value="${d}">${d}</option>`).join('')}
            </select>
            <select class="filter-select" id="filter-sort">
              <option value="reviews">最多評論</option>
              <option value="recommend">最高推薦</option>
              <option value="easy">最簡單</option>
              <option value="hard">最困難</option>
              <option value="name">名稱排序</option>
            </select>
          </div>
        </div>
      </div>
      <div class="container">
        <div class="info-bar">
          <span id="result-count">共 ${courses.length} 門課程</span>
        </div>
        <div id="course-list"></div>
        <div id="load-more-wrap"></div>
      </div>
    `;

    renderCourseList(courses);
    bindHomeEvents();
  }

  function renderCourseList(list, append) {
    const start = append ? (currentPage - 1) * PAGE_SIZE : 0;
    const end = currentPage * PAGE_SIZE;
    const slice = list.slice(start, end);
    const container = $('#course-list');
    if (!container) return;

    const html = slice.map(c => courseCard(c)).join('');
    if (append) {
      container.insertAdjacentHTML('beforeend', html);
    } else {
      container.innerHTML = html;
    }

    const wrap = $('#load-more-wrap');
    if (wrap) {
      if (end < list.length) {
        wrap.innerHTML = `<button class="load-more" id="load-more-btn">顯示更多（還有 ${list.length - end} 門課程）</button>`;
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
      <div class="course-card" onclick="location.hash='/course/${c.id}'">
        <div class="cc-head">
          <div>
            <div class="cc-name">${esc(c.name)}</div>
            <div class="cc-teacher">${esc(c.teacher)}</div>
          </div>
          <span class="cc-count">${c.reviewCount} 則評論</span>
        </div>
        <div class="cc-scores">
          ${c.department ? `<span class="cc-badge">${esc(c.department)}</span>` : ''}
          ${rec ? `<span class="cc-score">${hearts(rec)} <span class="score-val">${rec}</span></span>` : ''}
          ${diff ? `<span class="cc-score">${stars(diff)} <span class="score-val">${diff}</span></span>` : ''}
        </div>
      </div>
    `;
  }

  function bindHomeEvents() {
    const input = $('#search-input');
    const sugBox = $('#search-suggestions');
    if (!input) return;

    let debounce;
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        const q = input.value.trim().toLowerCase();
        if (q.length < 1) {
          sugBox.classList.remove('active');
          filterAndRender();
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
              <div class="ss-teacher">${esc(c.teacher)} · ${esc(c.department || '')}</div>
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
        filterAndRender();
      }, 200);
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        sugBox.classList.remove('active');
        filterAndRender();
      }
    });

    document.addEventListener('click', (e) => {
      if (!sugBox.contains(e.target) && e.target !== input) {
        sugBox.classList.remove('active');
      }
    });

    const deptSel = $('#filter-dept');
    const sortSel = $('#filter-sort');
    if (deptSel) deptSel.onchange = () => filterAndRender();
    if (sortSel) sortSel.onchange = () => filterAndRender();
  }

  function filterAndRender() {
    const q = ($('#search-input') || {}).value?.trim().toLowerCase() || '';
    const dept = ($('#filter-dept') || {}).value || '';
    const sort = ($('#filter-sort') || {}).value || 'reviews';

    let filtered = courses;
    if (q) {
      filtered = filtered.filter(c =>
        c.name.toLowerCase().includes(q) ||
        c.teacher.toLowerCase().includes(q) ||
        (c.department && c.department.toLowerCase().includes(q))
      );
    }
    if (dept) {
      filtered = filtered.filter(c => c.department === dept);
    }

    switch (sort) {
      case 'recommend': filtered.sort((a, b) => (b.avgRecommend || 0) - (a.avgRecommend || 0)); break;
      case 'easy': filtered.sort((a, b) => (a.avgHard || 6) - (b.avgHard || 6)); break;
      case 'hard': filtered.sort((a, b) => (b.avgHard || 0) - (a.avgHard || 0)); break;
      case 'name': filtered.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant-TW')); break;
      default: filtered.sort((a, b) => b.reviewCount - a.reviewCount);
    }

    const countEl = $('#result-count');
    if (countEl) countEl.textContent = `共 ${filtered.length} 門課程`;

    currentPage = 1;
    renderCourseList(filtered);
  }

  // Search page (mobile)
  function renderSearch(app) {
    app.innerHTML = `
      <div class="container">
        <h2 class="page-title">搜尋課程</h2>
        <div class="search-box" style="margin-bottom:16px">
          <svg class="icon search-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M16 16l4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
          <input class="search-input" id="mobile-search" type="text" placeholder="搜尋課程名稱、老師..." autofocus>
        </div>
        <div id="mobile-search-results"></div>
      </div>
    `;
    const inp = $('#mobile-search');
    let debounce;
    inp.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        const q = inp.value.trim().toLowerCase();
        const results = $('#mobile-search-results');
        if (q.length < 1) { results.innerHTML = ''; return; }
        const matches = courses.filter(c =>
          c.name.toLowerCase().includes(q) ||
          c.teacher.toLowerCase().includes(q) ||
          (c.department && c.department.toLowerCase().includes(q))
        ).slice(0, 30);
        results.innerHTML = matches.length
          ? matches.map(c => courseCard(c)).join('')
          : '<div class="empty-state"><p>找不到相關課程</p></div>';
      }, 200);
    });
  }

  // Course detail view
  async function renderCourse(app, id) {
    const course = courses.find(c => c.id === id);
    if (!course) {
      app.innerHTML = '<div class="container empty-state"><p>找不到課程</p></div>';
      return;
    }
    const rec = course.avgRecommend;
    const diff = course.avgHard;
    const recN = rec ? Math.round(rec) : 0;
    const diffN = diff ? Math.round(diff) : 0;

    // Load reviews (from Supabase or seed)
    const reviews = course.reviews.length ? course.reviews : await loadCourseReviews(id);
    if (!course.reviews.length && reviews.length) course.reviews = reviews;

    app.innerHTML = `
      <div class="course-header">
        <a class="back-btn" href="#/">
          <svg class="icon" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>
          返回
        </a>
        <h1>${esc(course.name)}</h1>
        <div class="ch-teacher">${esc(course.teacher)}${course.department ? ` · ${esc(course.department)}` : ''}</div>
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
      </div>
      <div class="container">
        <div class="section-header">
          <span class="section-title">所有評論</span>
          <span class="section-count">${reviews.length} 則</span>
        </div>
        <div id="reviews-list">
          ${reviews.map(r => reviewCard(r)).join('')}
        </div>
      </div>
      <button class="write-review-btn" onclick="location.hash='/add/${course.id}'" title="寫評論">
        <svg viewBox="0 0 24 24"><path d="M12 5v14m-7-7h14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" fill="none"/></svg>
      </button>
    `;
    window.scrollTo(0, 0);
  }

  function reviewCard(r) {
    const recN = letterToNum(r.recommend);
    const diffN = letterToNum(r.hard);

    const isRestricted = r.restricted || (r.comment && r.comment.includes('限定貼文'));
    if (isRestricted) {
      return `
        <div class="review-card">
          <div class="rc-scores">
            ${recN ? `<span class="rc-score">${hearts(recN)} <span>${recN}</span></span>` : ''}
            ${diffN ? `<span class="rc-score">${stars(diffN)} <span>${diffN}</span></span>` : ''}
            ${r.year ? `<span class="rc-year">${esc(r.year)}</span>` : ''}
          </div>
          <div class="rc-restricted">🔒 此為限定貼文，需發表 3 篇評論後才能查看</div>
          <div class="rc-meta">
            <span>${formatDate(r.timestamp)}</span>
            ${r.views ? `<span>👁 ${r.views}</span>` : ''}
          </div>
        </div>
      `;
    }

    return `
      <div class="review-card">
        <div class="rc-scores">
          ${recN ? `<span class="rc-score">${hearts(recN)} <span>${recN}</span></span>` : ''}
          ${diffN ? `<span class="rc-score">${stars(diffN)} <span>${diffN}</span></span>` : ''}
          ${r.year ? `<span class="rc-year">${esc(r.year)}</span>` : ''}
        </div>
        <div class="rc-text">${escComment(r.comment || '')}</div>
        <div class="rc-meta">
          <span>${formatDate(r.timestamp)}</span>
          ${r.views ? `<span>👁 ${r.views}</span>` : ''}
        </div>
        ${r.replies && r.replies.length ? `
          <div class="rc-replies">
            ${r.replies.filter(rp => (rp.comment || rp.text || '').trim()).map(rp => `
              <div class="rc-reply">${escComment(rp.comment || rp.text || '')}</div>
            `).join('')}
          </div>
        ` : ''}
      </div>
    `;
  }

  // Add review form
  function renderAddReview(app, courseId) {
    const course = courseId ? courses.find(c => c.id === courseId) : null;

    app.innerHTML = `
      <div class="container">
        <a class="back-btn" href="#${course ? '/course/' + course.id : '/'}">
          <svg class="icon" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>
          返回
        </a>
        <h2 class="page-title">寫課程評論</h2>
        ${!user ? `
          <div class="review-card" style="text-align:center">
            <p style="margin-bottom:12px">請先登入才能發表評論</p>
            <button class="btn btn-primary" onclick="handleLogin()">使用 Google 帳號登入</button>
            <p class="form-hint" style="margin-top:8px">僅限 @gms.ndhu.edu.tw 帳號</p>
          </div>
        ` : `
          <form id="review-form">
            <div class="form-group">
              <label class="form-label">課程</label>
              ${course
                ? `<input class="form-input" value="${esc(course.name)} - ${esc(course.teacher)}" readonly>
                   <input type="hidden" name="course_id" value="${course.id}">`
                : `<div class="search-box">
                     <svg class="icon search-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M16 16l4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                     <input class="search-input" id="course-search" type="text" placeholder="搜尋課程...">
                     <div class="search-suggestions" id="course-suggestions"></div>
                   </div>
                   <input type="hidden" id="selected-course-id" name="course_id" value="">`
              }
            </div>
            <div class="form-group">
              <label class="form-label">推薦程度</label>
              <div class="rating-picker" id="rec-picker" data-value="0">
                ${[1,2,3,4,5].map(i => heartSVG(false)).join('')}
              </div>
              <div class="form-hint" id="rec-label"></div>
            </div>
            <div class="form-group">
              <label class="form-label">課程難度</label>
              <div class="rating-picker" id="diff-picker" data-value="0">
                ${[1,2,3,4,5].map(i => starSVG(false)).join('')}
              </div>
              <div class="form-hint" id="diff-label"></div>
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
              <textarea class="form-textarea" name="comment" placeholder="分享你的修課心得..." rows="5"></textarea>
              <div class="form-hint">請分享真實的修課經驗，幫助其他同學選課</div>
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

      if (!course) {
        bindCourseSearch();
      }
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
    const isHeart = pickerId.includes('rec');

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
          toast('評論發表成功！');
          navigate('/course/' + courseId);
        } catch (err) {
          toast('發表失敗：' + err.message, 'error');
        }
      } else {
        toast('目前為離線模式，無法發表評論', 'error');
      }
    });
  }

  // Profile
  function renderProfile(app) {
    if (!user) {
      app.innerHTML = `
        <div class="container" style="text-align:center;padding-top:60px">
          <svg class="icon" style="width:64px;height:64px;color:var(--text-muted);margin-bottom:16px" viewBox="0 0 24 24"><path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zm-4 7a7 7 0 00-7 7h14a7 7 0 00-7-7z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>
          <h2 class="page-title">尚未登入</h2>
          <p style="color:var(--text-secondary);margin-bottom:24px">登入後可以發表評論和管理你的帳號</p>
          <button class="btn btn-primary btn-lg" onclick="handleLogin()">使用 Google 帳號登入</button>
          <p class="form-hint" style="margin-top:8px">僅限 @gms.ndhu.edu.tw 帳號</p>
        </div>
      `;
    } else {
      app.innerHTML = `
        <div class="container">
          <div class="review-card" style="text-align:center">
            ${user.user_metadata?.avatar_url ? `<img class="user-avatar" src="${user.user_metadata.avatar_url}" style="width:64px;height:64px;margin-bottom:12px">` : ''}
            <h2 style="margin-bottom:4px">${esc(user.user_metadata?.full_name || user.email)}</h2>
            <p style="color:var(--text-secondary);font-size:.85rem">${esc(user.email)}</p>
            <button class="btn btn-outline" style="margin-top:16px" onclick="handleLogout()">登出</button>
          </div>
        </div>
      `;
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
    const saved = localStorage.getItem('ndhu-theme');
    if (saved === 'dark' || (!saved && matchMedia('(prefers-color-scheme:dark)').matches)) {
      document.documentElement.setAttribute('data-theme', 'dark');
    }
    const btn = $('#theme-toggle');
    if (btn) {
      btn.onclick = () => {
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        document.documentElement.setAttribute('data-theme', isDark ? 'light' : 'dark');
        localStorage.setItem('ndhu-theme', isDark ? 'light' : 'dark');
      };
    }
  }

  // Escape HTML
  function esc(s) {
    if (!s) return '';
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function escComment(s) {
    if (!s) return '';
    return esc(s).replace(/&lt;br\s*\/?\s*&gt;/gi, '<br>');
  }

  // Init
  async function init() {
    // Try Supabase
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
      supabase.auth.onAuthStateChange((event, session) => {
        user = session?.user || null;
        updateAuthUI();
      });
    }

    await loadData();
    initTheme();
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
