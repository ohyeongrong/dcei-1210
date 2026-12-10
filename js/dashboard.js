(() => {
  const get = (id) => document.getElementById(id);
  const key = 'startup-radar:outreach';
  let records = {};
  try { records = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  const names = new Map(companies.map((company) => [company.id, company.name]));
  const weekday = new Date(koreanToday + 'T00:00:00Z').getUTCDay() || 7;
  const shift = (days) => new Date(Date.parse(koreanToday) + days * 86400000).toISOString().slice(0, 10);
  const monday = shift(1 - weekday);
  const sunday = shift(7 - weekday);
  const seoulDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
  const inWeek = (date) => date >= monday && date <= sunday;
  const inWeekTime = (value) => value && Number.isFinite(Date.parse(value)) && inWeek(seoulDate.format(new Date(value)));
  const recordsFor = (id) => Object.entries(records[id] || {}).filter(([company]) => names.has(company));
  const ordered = [...notices].sort((a, b) => a.end.localeCompare(b.end));
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text, action) => {
    const node = el('button', text);
    node.type = 'button';
    node.onclick = action;
    return node;
  };

  detailContent.addEventListener('noticedetail', ({ detail: { notice, matchCompanies } }) => {
    const panel = el('section');
    panel.className = 'detail-panel outreach-panel';
    const field = el('fieldset');
    field.append(el('legend', '안내할 기업 선택'));
    const checks = matchCompanies.map(({ company }) => {
      const label = el('label', company.name);
      const check = el('input');
      check.type = 'checkbox';
      label.prepend(check);
      field.append(label);
      return { id: company.id, label, check };
    });
    function updateChoices() {
      for (const { id, label, check } of checks) {
        const status = records[notice.id]?.[id];
        check.disabled = Boolean(status?.completedAt);
        check.checked = Boolean(status);
        label.lastChild.textContent = names.get(id) + (check.disabled ? ' · 안내 완료' : '');
      }
      complete.disabled = !checks.some(({ check }) => check.checked && !check.disabled);
    }
    function save(next) {
      const updated = { ...records, [notice.id]: next };
      try { localStorage.setItem(key, JSON.stringify(updated)); }
      catch { showToast('안내 기록을 저장할 수 없어요.'); updateChoices(); return false; }
      records = updated;
      updateChoices();
      return true;
    }
    for (const { id, check } of checks) check.onchange = () => {
      const next = { ...records[notice.id] };
      if (check.checked) next[id] = { completedAt: null };
      else delete next[id];
      save(next);
    };
    const complete = button('안내 완료', () => {
      const next = { ...records[notice.id] };
      const completedAt = new Date().toISOString();
      for (const { id, check } of checks) {
        if (check.checked && !check.disabled) next[id] = { completedAt };
      }
      if (save(next)) showToast('안내 완료를 기록했어요.');
    });
    panel.append(field, complete);
    detailContent.querySelector('.company-list').after(panel);
    updateChoices();
  });

  function grouped(key) {
    const counts = new Map();
    for (const notice of notices) {
      const value = notice[key] || '미분류';
      counts.set(value, (counts.get(value) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]);
  }

  function chart(title, rows, { percent = false, action } = {}) {
    const panel = el('section');
    panel.className = 'dashboard-panel';
    panel.append(el('h2', title));
    const max = percent ? notices.length : Math.max(1, ...rows.map(([, count]) => count));
    for (const [label, count] of rows) {
      const caption = label + ' · ' + (percent ? (count * 100 / max).toFixed(1) + '%' : count + '건');
      const item = action ? button(caption, () => action(label)) : el('div', caption);
      item.className = 'dashboard-bar';
      const track = el('span');
      track.className = 'dashboard-track';
      track.setAttribute('aria-hidden', 'true');
      const fill = el('span');
      fill.style.width = (max ? count * 100 / max : 0) + '%';
      track.append(fill);
      item.append(track);
      panel.append(item);
    }
    return panel;
  }

  function renderOverview() {
    const ends = [0, 0, 0];
    for (const notice of notices) {
      if (inWeek(notice.end)) ends[0]++;
      else if (notice.end > sunday && notice.end <= shift(14)) ends[1]++;
      else if (notice.end > shift(14)) ends[2]++;
    }
    get('dashboard-overview').replaceChildren(
      chart('지역별 공고 수', grouped('region'), { action: (region) => {
        document.dispatchEvent(new CustomEvent('radarregion', { detail: region }));
        window.scrollTo(0, 0);
      } }),
      chart('지원 분야 비율', grouped('category'), { percent: true }),
      chart('마감 분포', [['이번 주', ends[0]], ['2주 안', ends[1]], ['그 이후', ends[2]]])
    );
  }

  function weeklyCompletions() {
    return ordered.flatMap((notice) => recordsFor(notice.id)
      .filter(([, record]) => inWeekTime(record.completedAt))
      .map(([id, record]) => [notice.title, names.get(id), seoulDate.format(new Date(record.completedAt))]));
  }

  function renderWork() {
    const panel = get('dashboard-work');
    panel.replaceChildren(el('h2', '이번 주 안내 완료 ' + weeklyCompletions().length + '건'));
    const list = el('ul');
    list.className = 'work-list';
    for (const notice of ordered) {
      const days = daysUntil(notice.end);
      if (days < 0) continue;
      const entries = recordsFor(notice.id);
      const pending = entries.some(([, record]) => !record.completedAt);
      const sent = entries.some(([, record]) => record.completedAt);
      const matched = days <= 7 && !sent && rankCompanies(notice).slice(0, 5)
        .some((match) => match.regionMatch && match.stageMatch);
      const reasons = [];
      if (matched) reasons.push('매칭 기업에 안내');
      if (pending) reasons.push('선택한 기업 안내 완료 처리');
      if (scrapedNotices[notice.id] && !sent && !pending) reasons.push('스크랩한 공고 안내');
      if (!reasons.length) continue;
      const row = el('li');
      row.append(button([notice.title, deadlineText(notice), reasons.join(' / ')].join(' · '),
        () => showNoticeDetails(notice.id)));
      list.append(row);
    }
    panel.append(list.children.length ? list : el('p', '남은 할 일이 없어요.'));
  }

  function table(title, headers, rows) {
    const section = el('section');
    section.className = 'weekly-table';
    section.append(el('h2', title));
    if (!rows.length) {
      section.append(el('p', '해당 내역이 없어요.'));
      return section;
    }
    const grid = el('table');
    const head = grid.createTHead().insertRow();
    for (const label of headers) {
      const cell = el('th', label);
      cell.scope = 'col';
      head.append(cell);
    }
    const body = grid.createTBody();
    for (const values of rows) {
      const row = body.insertRow();
      for (const value of values) row.insertCell().textContent = value;
    }
    section.append(grid);
    return section;
  }

  let copyText = '';
  function renderWeek() {
    const range = monday + ' ~ ' + sunday;
    get('briefing-week-range').textContent = range;
    const scrapped = ordered.filter((notice) => inWeekTime(scrapedNotices[notice.id]));
    const ids = new Set(scrapped.map((notice) => notice.id));
    const rows = ordered.filter((notice) => ids.has(notice.id) || inWeek(notice.end)).map((notice) => {
      const entries = recordsFor(notice.id);
      return [notice.title, notice.end, entries.map(([id, record]) =>
        names.get(id) + (record.completedAt ? ' (안내 완료)' : ' (안내 전)')).join(', ') || '안내 전'];
    });
    const complete = weeklyCompletions();
    const empty = '이번 주에 스크랩한 공고가 없어요. 레이더에서 별을 눌러 공고를 모아 보세요.';
    const sections = [
      table('이번 주 공고', ['공고명', '접수 마감일', '입주기업·안내 여부'], rows),
      table('이번 주 안내 완료', ['공고명', '입주기업', '안내일'], complete)
    ];
    if (!scrapped.length) sections.unshift(el('p', empty));
    get('weekly-content').replaceChildren(...sections);
    copyText = ['주간 브리핑 (' + range + ')', ...(!scrapped.length ? [empty] : []),
      '이번 주 공고', ...(rows.length ? rows.map((row) => row.join(' · ')) : ['해당 내역이 없어요.']),
      '이번 주 안내 완료 ' + complete.length + '건', ...complete.map((row) => row.join(' · '))].join('\n');
  }

  get('copy-week').onclick = async () => {
    renderWeek();
    try { await navigator.clipboard.writeText(copyText); }
    catch {
      const area = el('textarea');
      area.value = copyText;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch {}
      area.remove();
      get('copy-week').focus();
      if (!copied) { showToast('브라우저에서 자동 복사를 허용하지 않아요.'); return; }
    }
    showToast('주간 브리핑을 복사했어요.');
  };
  get('print-week').onclick = () => { renderWeek(); window.print(); };

  const tabs = [...document.querySelectorAll('[data-dashboard]')];
  let active = 'overview';
  function renderDashboard() {
    if (active === 'overview') renderOverview();
    else if (active === 'work') renderWork();
    else renderWeek();
  }
  for (const tab of tabs) tab.onclick = () => {
    active = tab.dataset.dashboard;
    for (const item of tabs) {
      const selected = item === tab;
      item.setAttribute('aria-pressed', String(selected));
      get('dashboard-' + item.dataset.dashboard).hidden = !selected;
    }
    renderDashboard();
  };
  document.addEventListener('radarview', ({ detail }) => {
    if (detail === 'briefing') renderDashboard();
  });
})();
