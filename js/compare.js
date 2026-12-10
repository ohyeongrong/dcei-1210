(() => {
  const key = 'startup-radar:comparisons';
  const get = (id) => document.getElementById(id);
  const byId = new Map(notices.map((notice) => [notice.id, notice]));
  const bar = get('compare-bar');
  const tableDialog = get('compare-dialog');
  const historyDialog = get('compare-history');
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  let selected = Array.isArray(stored.selected) ? [...new Set(stored.selected)].filter((id) => byId.has(id)).slice(0, 3) : [];
  let history = Array.isArray(stored.history) ? stored.history.filter((entry) =>
    entry && Array.isArray(entry.ids) && entry.ids.some((id) => byId.has(id)) &&
    Number.isFinite(Date.parse(entry.date))) : [];

  function save(nextSelected, nextHistory = history) {
    try {
      localStorage.setItem(key, JSON.stringify({ selected: nextSelected, history: nextHistory }));
    } catch {
      showToast('브라우저에 비교 정보를 저장할 수 없어요.');
      return false;
    }
    selected = nextSelected;
    history = nextHistory;
    renderSelection();
    return true;
  }

  function element(tag, label) {
    const item = document.createElement(tag);
    if (label !== undefined) item.textContent = label;
    return item;
  }

  function button(label, action) {
    const item = element('button', label);
    item.type = 'button';
    item.addEventListener('click', action);
    return item;
  }

  function updateCardButtons() {
    for (const item of noticeGrid.querySelectorAll('[data-compare-id]')) {
      const id = item.dataset.compareId;
      const added = selected.includes(id);
      const action = added ? '비교에서 빼기' : '비교 담기';
      item.textContent = added ? '▰' : '▱';
      item.title = action;
      item.setAttribute('aria-label', byId.get(id).title + ' ' + action);
      item.setAttribute('aria-pressed', String(added));
      item.classList.toggle('is-scrapped', added);
    }
  }

  function renderSelection() {
    updateCardButtons();
    const list = get('compare-items');
    list.replaceChildren();
    for (const id of selected) {
      const title = byId.get(id).title;
      const item = element('li');
      const remove = button('×', () => {
        if (save(selected.filter((value) => value !== id))) {
          if (selected.length) get('open-compare').focus();
          else focusCard(id);
        }
      });
      remove.setAttribute('aria-label', title + ' 비교에서 빼기');
      item.append(element('span', title), remove);
      list.append(item);
    }
    const visible = selected.length > 0;
    bar.inert = !visible;
    bar.classList.toggle('is-open', visible);
    document.body.classList.toggle('compare-bar-open', visible);
  }

  function focusCard(id) {
    const card = noticeGrid.querySelector('[data-compare-id="' + CSS.escape(id || '') + '"]');
    (card && card.getClientRects().length ? card : get('open-compare-history')).focus();
  }

  noticeGrid.addEventListener('cardsrendered', updateCardButtons);
  noticeGrid.addEventListener('click', (event) => {
    const item = event.target.closest('[data-compare-id]');
    if (!item) return;
    const id = item.dataset.compareId;
    if (selected.includes(id)) save(selected.filter((value) => value !== id));
    else if (selected.length < 3) save([...selected, id]);
    else showToast('3개까지 비교할 수 있어요');
  });

  const fields = [
    ['지원 분야', (notice) => notice.category],
    ['신청 대상', (notice) => notice.audience],
    ['창업 단계', (notice) => notice.stage],
    ['지역', (notice) => notice.region],
    ['접수 기간', (notice) => notice.start + ' ~ ' + notice.end],
    ['마감까지 남은 날', deadlineText],
    ['지원 내용', (notice) => notice.support]
  ];

  function openTable(ids) {
    const entries = ids.map((id) => byId.get(id)).filter(Boolean);
    if (!entries.length) return;
    const table = element('table');
    const head = table.createTHead().insertRow();
    for (const label of ['항목', ...entries.map((notice) => notice.title)]) {
      const cell = element('th', label);
      cell.scope = 'col';
      head.append(cell);
    }
    const body = table.createTBody();
    for (const [label, getValue] of fields) {
      const row = body.insertRow();
      const heading = element('th', label);
      heading.scope = 'row';
      row.append(heading);
      const values = entries.map((notice) => getValue(notice) || '—');
      const differs = new Set(values).size > 1;
      for (const value of values) {
        const cell = row.insertCell();
        cell.textContent = value;
        cell.classList.toggle('compare-diff', differs);
      }
    }
    get('compare-content').replaceChildren(element('p', '파란색으로 표시한 항목은 공고마다 내용이 달라요.'), table);
    tableDialog.showModal();
  }

  function renderHistory() {
    const list = get('compare-history-items');
    list.replaceChildren();
    if (!history.length) list.append(element('li', '비교 이력이 없어요.'));
    for (const entry of history) {
      const row = element('li');
      const date = new Intl.DateTimeFormat('ko-KR', {
        dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul'
      }).format(new Date(entry.date));
      const titles = entry.ids.map((id) => byId.get(id)?.title).filter(Boolean).join(' · ');
      const reopen = button(date + ' — ' + titles, () => {
        historyDialog.close();
        openTable(entry.ids);
      });
      row.append(reopen, button('삭제', () => {
        if (save(selected, history.filter((item) => item !== entry))) {
          renderHistory();
          (list.querySelector('button') || historyDialog.querySelector('form button')).focus();
        }
      }));
      list.append(row);
    }
  }

  get('open-compare').onclick = () => {
    if (!selected.length) return;
    const ids = [...selected];
    if (save(selected, [{ date: new Date().toISOString(), ids }, ...history])) openTable(ids);
  };
  get('clear-compare').onclick = () => {
    const first = selected[0];
    if (save([])) focusCard(first);
  };
  get('close-compare').onclick = () => tableDialog.close();
  tableDialog.addEventListener('close', () => {
    const first = selected[0];
    save([]);
    focusCard(first);
  });
  get('open-compare-history').onclick = () => {
    renderHistory();
    historyDialog.showModal();
  };
  renderSelection();
})();
