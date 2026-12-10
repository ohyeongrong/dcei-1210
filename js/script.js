const sourceData = window.STARTUP_RADAR_DATA;
const notices = sourceData.programs.map((program) => ({
  id: program.id,
  title: program['공고명'],
  host: program['주관기관'],
  category: program['지원 분야'],
  region: program['지역'],
  stage: program['창업 단계'],
  audience: program['신청 대상'],
  start: program['접수 기간']['시작일'],
  end: program['접수 기간']['마감일'],
  keywords: program['키워드'],
  support: program['지원 내용'],
  sourceUrl: program['공고 원문 링크']
}));
const companies = sourceData.startups.map((startup) => ({
  id: startup.id,
  name: startup['기업명'],
  field: startup['분야'],
  stage: startup['창업 단계'],
  region: startup['지역'],
  interests: startup['관심 키워드']
}));
const holidays = sourceData.holidays.map((holiday) => ({
  date: holiday['날짜'],
  name: holiday['이름'],
  isPublicHoliday: holiday['공공기관 휴일']
}));
const holidayDates = new Set(holidays.filter((holiday) => holiday.isPublicHoliday).map((holiday) => holiday.date));

const dataSourceStatus = document.querySelector('#data-source-status');
if (dataSourceStatus) {
  const sourceStatus = window.STARTUP_RADAR_DATA_STATUS;
  dataSourceStatus.textContent = sourceStatus?.message || '가상 공고를 보여 드립니다. 실제 공고는 server.js로 실행해 주세요.';
  dataSourceStatus.classList.toggle('is-fallback', sourceStatus?.source !== 'kstartup');
}

const noticeGrid = document.querySelector('#notice-grid');
const detailContent = document.querySelector('#detail-content');
const SCRAP_STORAGE_KEY = 'startup-radar:scrapped-notices';

function readScraps() {
  try {
    const stored = window.localStorage.getItem(SCRAP_STORAGE_KEY);
    const parsed = stored ? JSON.parse(stored) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

let scrapedNotices = readScraps();
let toastTimer;

function updateScrapCount() {
  const count = notices.filter((notice) => Boolean(scrapedNotices[notice.id])).length;
  document.querySelector('#scrap-header-count').textContent = count;
}

function formatSavedAt(timestamp) {
  return new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp));
}

function showToast(message) {
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2400);
}

const views = {
  radar: document.querySelector('#radar-view'),
  detail: document.querySelector('#detail-view'),
  briefing: document.querySelector('#briefing-view'),
  applications: document.querySelector('#applications-view')
};

function dateFromIso(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(year, month - 1, day);
}

const koreanToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());

function daysUntil(isoDate) {
  return (Date.parse(isoDate) - Date.parse(koreanToday)) / 86400000;
}

function formatDate(isoDate, options = { year: 'numeric', month: 'long', day: 'numeric' }) {
  return new Intl.DateTimeFormat('ko-KR', options).format(dateFromIso(isoDate));
}

function formatToday(date) {
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(date);
}

function deadlineText(notice) {
  const days = daysUntil(notice.end);
  if (days < 0) return '마감';
  if (days === 0) return 'D-day';
  return `D-${days}`;
}

function renderNoticeCards(results = notices) {
  noticeGrid.innerHTML = results.map((notice) => {
    const days = daysUntil(notice.end);
    const deadlineClass = days >= 0 && days <= 7 ? '' : ' is-later';
    const tags = [notice.region, notice.stage].map((tag) => `<span class="tag">${tag}</span>`).join('');
    const savedAt = scrapedNotices[notice.id];
    const saved = Boolean(savedAt);
    const starLabel = saved ? `스크랩 해제 · ${formatSavedAt(savedAt)}에 저장` : '공고 스크랩하기';
    return `
      <article class="notice-card${saved ? ' is-scrapped' : ''}">
        <button class="card-main" type="button" data-notice-id="${notice.id}" aria-label="${notice.title} 상세 보기">
          <span class="card-topline"><span class="category-label">${notice.category}</span><span class="deadline-badge${deadlineClass}">${deadlineText(notice)}</span></span>
          <h3>${notice.title}</h3>
          <p class="host">${notice.host}</p>
          <span class="card-tags">${tags}</span>
          <span class="card-prep">내부 준비 마감 <strong>${formatDate(getInternalDeadline(notice.end))}</strong><small>주말·공휴일 제외 3영업일 전</small></span>
          <span class="card-bottom"><span>접수 ${formatDate(notice.start, { month: 'numeric', day: 'numeric' })} – ${formatDate(notice.end, { month: 'numeric', day: 'numeric' })}</span><span class="card-arrow" aria-hidden="true">→</span></span>
        </button>
        <button class="card-star card-compare" type="button" data-compare-id="${notice.id}" aria-label="비교 담기" aria-pressed="false" title="비교 담기">▱</button>
        <button class="card-star${saved ? ' is-scrapped' : ''}" type="button" data-scrap-id="${notice.id}" aria-label="${starLabel}" aria-pressed="${saved}" title="${starLabel}">${saved ? '★' : '☆'}</button>
      </article>`;
  }).join('');
  document.querySelector('#result-count').textContent = results.length.toLocaleString('ko-KR');
  noticeGrid.dispatchEvent(new Event('cardsrendered'));
  document.querySelector('#no-notices').hidden = results.length > 0;
  updateScrapCount();
}

function normalize(value) {
  return String(value ?? '').toLocaleLowerCase('ko-KR').replaceAll(' ', '');
}

function rankCompanies(notice) {
  return companies.map((company) => {
    const regionMatch = notice.region === '전국' || notice.region === company.region;
    const stageMatch = notice.stage === company.stage;
    const matchedKeywords = notice.keywords.filter((keyword) => company.interests.some((interest) => normalize(keyword) === normalize(interest)));
    const companyField = normalize(company.field);
    const fieldMatch = notice.keywords.some((keyword) => normalize(keyword).includes(companyField) || companyField.includes(normalize(keyword)));
    return { company, regionMatch, stageMatch, matchedKeywords, fieldMatch };
  }).sort((a, b) => {
    const aCoreFit = Number(a.regionMatch) + Number(a.stageMatch);
    const bCoreFit = Number(b.regionMatch) + Number(b.stageMatch);
    return bCoreFit - aCoreFit || Number(b.fieldMatch) - Number(a.fieldMatch) || b.matchedKeywords.length - a.matchedKeywords.length || a.company.name.localeCompare(b.company.name, 'ko');
  });
}

function companyMarkup(match, index) {
  const { company, regionMatch, stageMatch, matchedKeywords, fieldMatch } = match;
  let label = '참고 기업';
  if (regionMatch && stageMatch && (fieldMatch || matchedKeywords.length > 0)) label = '우선 추천';
  else if (regionMatch && stageMatch) label = '지역·단계 일치';
  else if (matchedKeywords.length > 0) label = `키워드 ${matchedKeywords.length}개`;
  return `<div class="company-item">
    <span class="company-avatar" aria-hidden="true">${company.name.slice(0, 1)}</span>
    <span class="company-data"><strong>${company.name}</strong><span>${company.field} · ${company.stage} · ${company.region}<br>관심 키워드: ${company.interests.slice(0, 3).join(' · ')}</span></span>
    <span class="match-label">${index === 0 && label === '참고 기업' ? '조건 근접' : label}</span>
  </div>`;
}

function getInternalDeadline(isoDate) {
  const date = new Date(isoDate + 'T00:00:00Z');
  let remainingDays = 3;
  while (remainingDays > 0) {
    date.setUTCDate(date.getUTCDate() - 1);
    const weekday = date.getUTCDay();
    const isWeekday = weekday !== 0 && weekday !== 6;
    if (isWeekday && !holidayDates.has(date.toISOString().slice(0, 10))) remainingDays -= 1;
  }
  return date.toISOString().slice(0, 10);
}

function showNoticeDetails(noticeId) {
  const notice = notices.find((item) => item.id === noticeId);
  if (!notice) return;
  const matchCompanies = rankCompanies(notice).slice(0, 5);
  const sourceLink = notice.sourceUrl
    ? `<a href="${notice.sourceUrl}" target="_blank" rel="noopener noreferrer">공고 원문 열기</a>`
    : '실습용 CSV에 공고 링크 열이 없어 제공되지 않음';
  detailContent.innerHTML = `
    <div class="detail-heading">
      <div class="detail-title-wrap">
        <span class="category-label">${notice.category}</span>
        <h1 id="detail-title">${notice.title}</h1>
        <p class="detail-host">${notice.host} · 실습용 공고 데이터</p>
      </div>
      <div class="detail-deadline"><span>접수 마감까지</span><strong>${deadlineText(notice)}</strong></div>
    </div>
    <div class="detail-layout">
      <section class="detail-panel" aria-labelledby="overview-title">
        <h2 id="overview-title">공고 내용</h2>
        <p class="notice-description">${notice.support}</p>
        <dl class="fact-list">
          <div><dt>지원 분야</dt><dd>${notice.category}</dd></div>
          <div><dt>신청 대상</dt><dd>${notice.audience}</dd></div>
          <div><dt>접수 기간</dt><dd>${formatDate(notice.start)} – ${formatDate(notice.end)}</dd></div>
          <div><dt>지역 · 창업 단계</dt><dd>${notice.region} · ${notice.stage}</dd></div>
          <div><dt>키워드</dt><dd>${notice.keywords.join(' · ')}</dd></div>
          <div><dt>내부 준비 마감</dt><dd>${formatDate(getInternalDeadline(notice.end))} (3영업일 전)</dd></div>
          <div><dt>공고 원문</dt><dd>${sourceLink}</dd></div>
        </dl>
      </section>
      <div>
        <section class="detail-panel" aria-labelledby="companies-title">
          <h2 id="companies-title">입주기업 매칭 예시</h2>
          <p class="detail-panel-intro">지역·창업 단계 적합도를 먼저 보고, 분야와 관심 키워드 순으로 정렬했습니다.</p>
          <p class="detail-panel-intro" id="company-note-guide">기업별 메모는 200자까지 쓸 수 있어요. 이름, 연락처 등 개인정보는 적지 마세요.</p>
          <div class="company-list">${matchCompanies.map(companyMarkup).join('')}</div>
        </section>
        <section class="detail-panel" aria-labelledby="guidance-title" style="margin-top: 12px">
          <h2 id="guidance-title">안내 문구 예시</h2>
          <div class="guidance-box"><span class="guidance-label">미리보기</span>${matchCompanies[0]?.company.name ?? '입주기업'}에 안내할 수 있는 ‘${notice.title}’ 공고입니다. ${notice.support} 자세한 신청 조건과 준비 일정은 공고문에서 확인해 주세요.</div>
        </section>
      </div>
    </div>`;
  detailContent.dispatchEvent(new CustomEvent('noticedetail', { detail: { notice, matchCompanies } }));
  switchView('detail');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function switchView(viewName) {
  Object.entries(views).forEach(([name, element]) => {
    const visible = name === viewName;
    element.hidden = !visible;
    element.classList.toggle('is-visible', visible);
  });
  document.querySelectorAll('.tab-button').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.view === viewName || (viewName === 'detail' && button.dataset.view === 'radar'));
    if (button.classList.contains('is-active')) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  document.dispatchEvent(new CustomEvent('radarview', { detail: viewName }));
}

function renderDateLabels() {
  const today = new Date();
  document.querySelector('#today-label').textContent = formatToday(today);
}

noticeGrid.addEventListener('click', (event) => {
  const star = event.target.closest('[data-scrap-id]');
  if (star) {
    const noticeId = star.dataset.scrapId;
    const previous = scrapedNotices[noticeId];
    if (previous) delete scrapedNotices[noticeId];
    else scrapedNotices[noticeId] = new Date().toISOString();

    try {
      window.localStorage.setItem(SCRAP_STORAGE_KEY, JSON.stringify(scrapedNotices));
    } catch {
      if (previous) scrapedNotices[noticeId] = previous;
      else delete scrapedNotices[noticeId];
      showToast('브라우저에서 저장할 수 없어요. 브라우저 설정을 확인해 주세요.');
      return;
    }

    const savedAt = scrapedNotices[noticeId];
    const saved = Boolean(savedAt);
    const label = saved ? `스크랩 해제 · ${formatSavedAt(savedAt)}에 저장` : '공고 스크랩하기';
    star.textContent = saved ? '★' : '☆';
    star.classList.toggle('is-scrapped', saved);
    star.setAttribute('aria-pressed', String(saved));
    star.setAttribute('aria-label', label);
    star.title = label;
    star.closest('.notice-card').classList.toggle('is-scrapped', saved);
    updateScrapCount();
    noticeGrid.dispatchEvent(new Event('scrapchange'));
    showToast(saved ? `스크랩했어요 · ${formatSavedAt(savedAt)}` : '스크랩을 해제했어요.');
    return;
  }
  const card = event.target.closest('[data-notice-id]');
  if (card) showNoticeDetails(card.dataset.noticeId);
});

document.querySelectorAll('[data-view]').forEach((button) => {
  button.addEventListener('click', (event) => {
    event.preventDefault();
    switchView(button.dataset.view);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});

renderNoticeCards();
renderDateLabels();

