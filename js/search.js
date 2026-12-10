(() => {
  const get = (id) => document.getElementById(id);
  const settingsKey = 'startup-radar:search-settings';
  const defaults = () => ({
    query: '', summary: 'all', groups: {}, period: 'all', from: '', to: '',
    onlyScraps: false, hideClosed: false, useInterests: true, sort: 'recent'
  });
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(settingsKey)) || {}; } catch {}
  let interests = Array.isArray(saved.interests) ? saved.interests : [];
  let state = { ...defaults(), ...saved.state };
  const statuses = { all: '전체 공고', open: '접수 중', upcoming: '접수 예정', closed: '마감' };
  const today = koreanToday;
  const statusOf = (notice) => notice.start > today ? 'upcoming' : notice.end < today ? 'closed' : 'open';
  const fields = [
    ['region', '지역'], ['category', '지원 분야'], ['stage', '창업 단계'],
    ['audience', '신청 대상'], ['host', '주관기관'], ['status', '접수 상태']
  ].filter(([key]) => key === 'status' || notices.some((notice) => notice[key]));
  const valueOf = (notice, key) => key === 'status' ? statusOf(notice) : notice[key];
  const periods = { all: '전체 기간', week: '이번 주', fortnight: '2주 안', month: '한 달 안', custom: '직접 날짜 고르기' };
  const normalizeText = (value) => value.normalize('NFKC').toLocaleLowerCase('ko-KR');
  const searchable = (notice) => normalizeText([notice.title, ...notice.keywords, notice.support].join(' '));
  const shiftDays = (value, days) => {
    const date = new Date(value + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const weekday = new Date(today + 'T00:00:00Z').getUTCDay() || 7;
  const monthEnd = new Date(today + 'T00:00:00Z');
  const dayOfMonth = monthEnd.getUTCDate();
  monthEnd.setUTCDate(1);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(monthEnd.getUTCFullYear(), monthEnd.getUTCMonth() + 1, 0)).getUTCDate();
  monthEnd.setUTCDate(Math.min(dayOfMonth, lastDay));
  const ranges = {
    week: [shiftDays(today, 1 - weekday), shiftDays(today, 7 - weekday)],
    fortnight: [today, shiftDays(today, 14)],
    month: [today, monthEnd.toISOString().slice(0, 10)]
  };
  function inPeriod(notice, period) {
    const [from, to] = period === 'custom' ? [state.from, state.to] : ranges[period] || [];
    return (!from || notice.end >= from) && (!to || notice.end <= to);
  }

  const summaryButtons = new Map();
  for (const [key, label] of Object.entries(statuses)) {
    const button = document.createElement('button');
    const count = notices.filter((notice) => key === 'all' || statusOf(notice) === key).length;
    button.type = 'button';
    button.append(label);
    const number = document.createElement('strong');
    number.textContent = count.toLocaleString('ko-KR') + '건';
    button.append(number);
    button.onclick = () => {
      state = { ...defaults(), sort: state.sort, summary: key, useInterests: false };
      refresh();
    };
    summaryButtons.set(key, button);
    get('status-summary').append(button);
  }

  const checkboxes = [];
  for (const [key, label] of fields) {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = label;
    group.append(legend);
    const options = document.createElement('div');
    options.className = 'filter-options';
    const values = key === 'status' ? ['upcoming', 'open', 'closed']
      : [...new Set(notices.map((notice) => notice[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
    if (values.length > 12) options.classList.add('many-options');
    for (const value of values) {
      const option = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      const count = document.createElement('small');
      count.textContent = '(' + notices.filter((notice) => valueOf(notice, key) === value).length + ')';
      option.append(checkbox, statuses[value] || value, ' ', count);
      options.append(option);
      checkboxes.push({ checkbox, key, value });
      checkbox.onchange = () => {
        if (key === 'status') state.summary = 'all';
        const selected = new Set(state.groups[key] || []);
        if (checkbox.checked) selected.add(value);
        else selected.delete(value);
        state.groups[key] = [...selected];
        refresh();
      };
    }
    group.append(options);
    get('filter-groups').append(group);
  }

  function chip(container, label, remove) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label + ' ×';
    button.setAttribute('aria-label', label + ' 해제');
    button.onclick = () => { remove(); refresh(); };
    container.append(button);
  }

  const sorters = {
    recent: (a, b) => b.start.localeCompare(a.start),
    deadline: (a, b) => {
      const left = daysUntil(a.end);
      const right = daysUntil(b.end);
      return Number(left < 0) - Number(right < 0) || (left < 0 ? right - left : left - right);
    },
    name: (a, b) => a.title.localeCompare(b.title, 'ko')
  };

  function refresh({ syncQuery = true } = {}) {
    const terms = normalizeText(state.query).split(/\s+/).filter(Boolean);
    const interestTerms = state.useInterests ? interests.map(normalizeText) : [];
    const results = notices.filter((notice) => {
      const haystack = searchable(notice);
      return (state.summary === 'all' || statusOf(notice) === state.summary) &&
        (!state.hideClosed || daysUntil(notice.end) >= 0) &&
        terms.every((term) => haystack.includes(term)) &&
        (!interestTerms.length || interestTerms.some((term) => haystack.includes(term))) &&
        fields.every(([key]) => !state.groups[key]?.length || state.groups[key].includes(valueOf(notice, key))) &&
        inPeriod(notice, state.period) && (!state.onlyScraps || scrapedNotices[notice.id]);
    }).sort(sorters[state.sort] || sorters.recent);
    renderNoticeCards(results);
    for (const [key, button] of summaryButtons) button.setAttribute('aria-pressed', String(key === state.summary));
    for (const { checkbox, key, value } of checkboxes) checkbox.checked = state.groups[key]?.includes(value) ?? false;
    if (syncQuery) get('query-input').value = state.query;
    get('notice-sort').value = state.sort;
    get('only-scraps').checked = state.onlyScraps;
    get('hide-closed').checked = state.hideClosed;
    get('only-scraps-count').textContent = '(' + notices.filter((notice) => scrapedNotices[notice.id]).length + ')';
    get('date-range').hidden = state.period !== 'custom';
    get('deadline-from').value = state.from;
    get('deadline-to').value = state.to;
    get('range-error').hidden = !(state.from && state.to && state.from > state.to);
    const periodSelect = get('deadline-period');
    periodSelect.replaceChildren(...Object.entries(periods).map(([key, label]) =>
      new Option(label + ' (' + notices.filter((notice) => inPeriod(notice, key)).length + ')', key)));
    periodSelect.value = state.period;
    const keywordList = get('interest-list');
    keywordList.replaceChildren();
    for (const keyword of interests) chip(keywordList, keyword + ' 삭제', () => {
      interests = interests.filter((item) => item !== keyword);
    });
    const chips = get('active-filters');
    chips.replaceChildren();
    if (state.query) chip(chips, '검색어: ' + state.query, () => { state.query = ''; });
    if (state.summary !== 'all') chip(chips, statuses[state.summary], () => { state.summary = 'all'; });
    if (interestTerms.length) chip(chips, '관심 키워드: ' + interests.join(', '), () => { state.useInterests = false; });
    for (const [key, label] of fields) {
      for (const value of state.groups[key] || []) {
        chip(chips, label + ': ' + (statuses[value] || value), () => {
          state.groups[key] = state.groups[key].filter((item) => item !== value);
        });
      }
    }
    if (state.period !== 'all') {
      const label = state.period === 'custom' && (state.from || state.to)
        ? (state.from || '시작일 제한 없음') + ' ~ ' + (state.to || '종료일 제한 없음') : periods[state.period];
      chip(chips, label, () => { state.period = 'all'; state.from = ''; state.to = ''; });
    }
    if (state.onlyScraps) chip(chips, '스크랩한 공고만 보기', () => { state.onlyScraps = false; });
    if (state.hideClosed) chip(chips, '마감 공고 숨기기', () => { state.hideClosed = false; });
    try { localStorage.setItem(settingsKey, JSON.stringify({ interests, state })); }
    catch { showToast('브라우저에 검색 설정을 저장할 수 없어요.'); }
  }

  get('notice-search').onsubmit = (event) => {
    event.preventDefault();
    state.query = get('query-input').value.trim();
    refresh();
  };
  get('keyword-form').onsubmit = (event) => {
    event.preventDefault();
    const input = get('interest-input');
    const keyword = input.value.trim();
    if (!keyword) return;
    if (!interests.some((item) => normalizeText(item) === normalizeText(keyword))) interests.push(keyword);
    state.useInterests = true;
    input.value = '';
    refresh({ syncQuery: false });
  };
  get('filter-toggle').onclick = () => {
    const panel = get('advanced-filters');
    panel.hidden = !panel.hidden;
    get('filter-toggle').setAttribute('aria-expanded', String(!panel.hidden));
  };
  for (const [id, key] of [['deadline-period', 'period'], ['deadline-from', 'from'],
    ['deadline-to', 'to'], ['only-scraps', 'onlyScraps'], ['hide-closed', 'hideClosed'], ['notice-sort', 'sort']]) {
    get(id).onchange = (event) => {
      const input = event.target;
      state[key] = input.type === 'checkbox' ? input.checked : input.value;
      refresh({ syncQuery: false });
    };
  }
  get('reset-filters').onclick = () => {
    state = { ...defaults(), sort: state.sort, useInterests: false };
    refresh();
  };
  get('reset-personal').onclick = () => {
    if (!window.confirm('이 브라우저에 저장한 스크랩과 관심 키워드를 지울까요?')) return;
    try { localStorage.removeItem(SCRAP_STORAGE_KEY); }
    catch { showToast('브라우저에서 스크랩을 지울 수 없어요.'); return; }
    scrapedNotices = {};
    interests = [];
    refresh({ syncQuery: false });
  };
  noticeGrid.addEventListener('scrapchange', () => {
    const active = document.activeElement?.dataset.scrapId;
    refresh({ syncQuery: false });
    if (active) (noticeGrid.querySelector('[data-scrap-id="' + CSS.escape(active) + '"]') ||
      get('filter-toggle')).focus({ preventScroll: true });
  });
  document.addEventListener('radarregion', (event) => {
    state = { ...defaults(), sort: state.sort, useInterests: false, groups: { region: [event.detail] } };
    refresh();
    switchView('radar');
  });
  refresh();
})();
