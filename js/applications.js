(() => {
  const storageKey = 'startup-radar:application-review';
  const get = (id) => document.getElementById(id);
  const select = get('application-notice');
  const capacityInput = get('application-capacity');
  const body = get('application-companies');
  const storageStatus = get('application-storage-status');
  const stages = ['신청서류 확인', '적정성 검토', '서류평가', '발표평가', '최종 선정'];
  const documents = ['신청서', '사업계획서', '사업자등록증', '재무제표', '개인정보 동의서', 'IR 자료'];
  const scoreItems = [['사업성', 30], ['기술성', 30], ['성장 가능성', 20], ['팀 역량', 20]];
  const passingScore = 70;

  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)) || {}; }
    catch { return {}; }
  }

  let settings = read(storageKey);
  let supabase = null;
  let saveQueue = Promise.resolve();
  let loadVersion = 0;

  const element = (tag, value) => {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    return node;
  };
  const button = (label, action) => {
    const node = element('button', label);
    node.type = 'button';
    node.onclick = action;
    return node;
  };
  const setStorageStatus = (message) => { storageStatus.textContent = message; };

  for (const notice of notices) select.append(new Option(notice.title, notice.id));
  if (notices.some((notice) => notice.id === settings.noticeId)) select.value = settings.noticeId;

  function current() {
    return settings.programs?.[select.value] || { capacity: 4, reviews: {} };
  }

  function saveLocal(programId, program) {
    const next = {
      noticeId: programId,
      programs: { ...settings.programs, [programId]: program }
    };
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      settings = next;
      return true;
    } catch {
      showToast('이 브라우저에 신청·평가 기록을 저장할 수 없어요.');
      return false;
    }
  }

  function applicantList() {
    const outreach = read('startup-radar:outreach')[select.value] || {};
    const notified = companies.filter((company) => outreach[company.id]?.completedAt);
    const fillers = companies.filter((company) => !outreach[company.id]?.completedAt);
    return [...notified, ...fillers.slice(0, Math.max(0, 8 - notified.length))].map((company) => ({
      company, fromOutreach: Boolean(outreach[company.id]?.completedAt)
    }));
  }

  function scoreTotal(scores) {
    if (!scoreItems.every(([, max], index) =>
      Number.isInteger(scores?.[index]) && scores[index] >= 0 && scores[index] <= max)) return null;
    return scores.reduce((sum, score) => sum + score, 0);
  }

  function updateRankings(applicants, displays) {
    const program = current();
    const ranked = applicants
      .filter(({ company }) => displays.has(company.id))
      .map(({ company }) => ({ company, total: scoreTotal(program.reviews[company.id]?.scores) }))
      .filter(({ total }) => total !== null && total >= passingScore)
      .sort((a, b) => b.total - a.total || a.company.name.localeCompare(b.company.name, 'ko') ||
        a.company.id.localeCompare(b.company.id));
    const ranks = new Map(ranked.map(({ company }, index) => [company.id, index + 1]));
    for (const [id, { heading, result, totalLabel }] of displays) {
      const total = scoreTotal(program.reviews[id]?.scores);
      const rank = ranks.get(id);
      const selected = rank !== undefined && rank <= program.capacity;
      heading.textContent = selected ? '최종 선정' : '발표평가';
      totalLabel.textContent = total === null ? '합계 — / 100점' : '합계 ' + total + ' / 100점';
      result.textContent = total === null ? '네 항목을 모두 입력해 주세요.' :
        rank ? '통과 · ' + rank + '위' + (selected ? ' · 최종 선정' : ' · 미선정') : '미통과 · 기준 70점';
    }
  }

  async function supabaseRequest(path, options = {}) {
    const response = await fetch(supabase.url + '/rest/v1/' + path, {
      method: options.method || 'GET',
      headers: {
        apikey: supabase.publishableKey,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.prefer ? { Prefer: options.prefer } : {})
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {})
    });
    const text = await response.text();
    let result = null;
    try { result = text ? JSON.parse(text) : null; }
    catch { result = null; }
    if (!response.ok) {
      throw new Error(result?.message || result?.hint || 'Supabase가 요청을 거절했어요.');
    }
    return result;
  }

  function programName(programId) {
    return notices.find((notice) => notice.id === programId)?.title || programId;
  }

  function toDatabaseRow(programId, companyId, review) {
    const company = companies.find((item) => item.id === companyId);
    if (!company) return null;
    const checked = new Set(review.checked || []);
    return {
      program_id: programId,
      program_name: programName(programId),
      company_id: company.id,
      company_name: company.name,
      stage: review.stage ?? 0,
      document_application: checked.has(0),
      document_business_plan: checked.has(1),
      document_business_registration: checked.has(2),
      document_financial_statements: checked.has(3),
      document_privacy_consent: checked.has(4),
      document_ir_material: checked.has(5),
      outcome: review.outcome || null,
      history: review.history || [],
      business_score: review.scores?.[0] ?? null,
      technology_score: review.scores?.[1] ?? null,
      growth_score: review.scores?.[2] ?? null,
      team_score: review.scores?.[3] ?? null
    };
  }

  function fromDatabaseRow(row) {
    const checked = [];
    if (row.document_application) checked.push(0);
    if (row.document_business_plan) checked.push(1);
    if (row.document_business_registration) checked.push(2);
    if (row.document_financial_statements) checked.push(3);
    if (row.document_privacy_consent) checked.push(4);
    if (row.document_ir_material) checked.push(5);
    return {
      stage: row.stage ?? 0,
      checked,
      history: row.history || [],
      outcome: row.outcome || null,
      scores: [row.business_score, row.technology_score, row.growth_score, row.team_score]
    };
  }

  async function writeProgram(programId, program) {
    await supabaseRequest('program_evaluation_settings?on_conflict=program_id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: {
        program_id: programId,
        program_name: programName(programId),
        recruitment_capacity: program.capacity || 4
      }
    });

    const rows = Object.entries(program.reviews || {})
      .map(([companyId, review]) => toDatabaseRow(programId, companyId, review))
      .filter(Boolean);
    if (rows.length) {
      await supabaseRequest('application_evaluations?on_conflict=program_id%2Ccompany_id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: rows
      });
    }
  }

  function save(program) {
    const programId = select.value;
    if (!saveLocal(programId, program)) return false;
    if (supabase) {
      setStorageStatus('Supabase에 평가 내용을 저장하고 있어요…');
      saveQueue = saveQueue.catch(() => {}).then(() => writeProgram(programId, program)).then(() => {
        if (select.value === programId) setStorageStatus('Supabase에 저장했어요.');
      }).catch((error) => {
        if (select.value === programId) {
          setStorageStatus('Supabase 저장 실패 · ' + error.message);
        }
      });
    } else {
      setStorageStatus('이 브라우저에 저장했어요. Supabase 저장은 start-local.cmd로 열어 주세요.');
    }
    return true;
  }

  function saveReview(id, review) {
    const program = current();
    return save({ ...program, reviews: { ...program.reviews, [id]: review } });
  }

  function render() {
    const program = current();
    const applicants = applicantList();
    const skip = applicants.length <= 2 * program.capacity;
    capacityInput.value = program.capacity;
    get('application-summary').textContent = '신청 기업 ' + applicants.length + '곳 · 모집 규모의 2배수 ' +
      (2 * program.capacity) + '곳 · ' + (skip ? '서류평가 생략' : '서류평가 진행');
    body.replaceChildren();
    const displays = new Map();
    for (const { company, fromOutreach } of applicants) {
      const review = program.reviews[company.id] || { stage: 0, checked: [], history: [] };
      const row = element('tr');
      const name = element('th', company.name);
      name.scope = 'row';
      name.append(element('small', fromOutreach ? '안내 완료에서 가져옴' : '가상 신청'));
      const checklist = element('td');
      const status = element('td');
      const heading = element('span', stages[review.stage]);
      const result = element('small', review.outcome || '진행 중');
      result.setAttribute('aria-live', 'polite');
      status.append(heading, result);
      const history = review.stage >= 3 ? review.history.filter((entry) =>
        entry !== '발표평가 통과' && entry !== '최종 선정 통과') : review.history;
      if (history.length) status.append(element('small', history.join(' · ')));
      const actions = element('td');
      for (const [index, documentName] of documents.entries()) {
        const label = element('label', documentName + (index === 5 ? ' (선택)' : ''));
        const check = element('input');
        check.type = 'checkbox';
        check.checked = review.checked.includes(index);
        check.disabled = review.stage !== 0;
        check.setAttribute('aria-label', company.name + ' ' + documentName);
        check.onchange = () => {
          const values = new Set(review.checked);
          if (check.checked) values.add(index);
          else values.delete(index);
          if (saveReview(company.id, { ...review, checked: [...values] })) {
            review.checked = [...values];
            updateGate();
          } else check.checked = !check.checked;
        };
        label.prepend(check);
        checklist.append(label);
      }

      const allRequired = () => documents.slice(0, 5).every((_, index) => review.checked.includes(index));
      function advance() {
        if (review.outcome || (review.stage === 0 && !allRequired())) return;
        const skipDocuments = review.stage === 1 && skip;
        const history = [...review.history, stages[review.stage] + ' 통과'];
        if (skipDocuments) history.push('서류평가 생략');
        const next = { ...review, history, stage: skipDocuments ? 3 : review.stage + 1 };
        if (saveReview(company.id, next)) render();
      }
      const next = button(review.stage === 0 ? '적정성 검토로 이동' : '통과', advance);
      const reason = element('small', '필수 서류 5종을 모두 체크해야 이동할 수 있어요.');
      function updateGate() {
        const blocked = review.stage === 0 && !allRequired();
        next.disabled = blocked;
        reason.hidden = !blocked;
      }
      if (review.stage >= 3) {
        const group = element('fieldset');
        group.className = 'presentation-scores';
        group.append(element('legend', '발표평가 실습 점수'));
        scoreItems.forEach(([labelText, max], index) => {
          const label = element('label', labelText + ' / ' + max + '점');
          const input = element('input');
          input.type = 'number';
          input.min = 0;
          input.max = max;
          input.step = 1;
          input.value = review.scores?.[index] ?? '';
          input.setAttribute('aria-label', company.name + ' ' + labelText + ' 점수');
          input.oninput = () => {
            const value = input.valueAsNumber;
            if (input.validity.badInput || (input.value !== '' &&
              (!Number.isInteger(value) || value < 0 || value > max))) {
              input.value = review.scores?.[index] ?? '';
              showToast(labelText + '은 0~' + max + '점 사이의 정수를 입력해 주세요.');
              return;
            }
            const scores = scoreItems.map((_, slot) => review.scores?.[slot] ?? null);
            scores[index] = input.value === '' ? null : value;
            if (!saveReview(company.id, { ...review, stage: 3, outcome: null, history, scores })) {
              input.value = review.scores?.[index] ?? '';
              return;
            }
            review.scores = scores;
            updateRankings(applicants, displays);
          };
          label.append(input);
          group.append(label);
        });
        const totalLabel = element('p');
        displays.set(company.id, { heading, result, totalLabel });
        actions.append(group, totalLabel);
      } else if (!review.outcome) {
        actions.append(next, reason);
        updateGate();
        if (review.stage > 0) actions.append(button('미통과', () => {
          if (saveReview(company.id, { ...review, outcome: '미통과' })) render();
        }));
      }
      row.append(name, checklist, status, actions);
      body.append(row);
    }
    updateRankings(applicants, displays);
  }

  async function loadProgramFromSupabase(programId) {
    const requestVersion = ++loadVersion;
    const localProgram = settings.programs?.[programId] || { capacity: 4, reviews: {} };
    setStorageStatus('Supabase에서 평가 내용을 불러오고 있어요…');
    try {
      const params = new URLSearchParams({ select: '*', program_id: 'eq.' + programId });
      const [settingRows, reviewRows] = await Promise.all([
        supabaseRequest('program_evaluation_settings?' + params.toString()),
        supabaseRequest('application_evaluations?' + params.toString())
      ]);
      if (requestVersion !== loadVersion) return;

      const reviews = { ...(localProgram.reviews || {}) };
      for (const row of reviewRows || []) reviews[row.company_id] = fromDatabaseRow(row);
      const program = {
        capacity: settingRows?.[0]?.recruitment_capacity ?? localProgram.capacity ?? 4,
        reviews
      };
      saveLocal(programId, program);
      render();

      // 기존 브라우저에만 있던 가상 기록도 Supabase로 옮깁니다.
      await writeProgram(programId, program);
      if (requestVersion === loadVersion && select.value === programId) {
        setStorageStatus('Supabase에 연결했고 평가 내용을 불러왔어요.');
      }
    } catch (error) {
      if (requestVersion === loadVersion) {
        render();
        setStorageStatus('Supabase 연결 실패 · ' + error.message);
      }
    }
  }

  async function connectSupabase() {
    try {
      const response = await fetch('/__runtime-config.json', { cache: 'no-store' });
      if (!response.ok) throw new Error('설정 파일을 읽을 수 없습니다.');
      const config = await response.json();
      if (!config.url || !config.publishableKey) throw new Error('Supabase 설정이 비어 있습니다.');
      supabase = {
        url: config.url.replace(/\/$/, ''),
        publishableKey: config.publishableKey
      };
      await loadProgramFromSupabase(select.value);
    } catch {
      setStorageStatus('브라우저에 저장 중이에요. Supabase를 쓰려면 start-local.cmd로 열어 주세요.');
    }
  }

  select.onchange = () => {
    settings = { ...settings, noticeId: select.value };
    try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch { }
    if (supabase) loadProgramFromSupabase(select.value);
    else render();
  };
  get('application-capacity-form').onsubmit = (event) => {
    event.preventDefault();
    const capacity = capacityInput.valueAsNumber;
    if (!Number.isSafeInteger(capacity) || capacity < 1) return;
    if (save({ ...current(), capacity })) render();
  };
  document.addEventListener('radarview', ({ detail }) => {
    if (detail === 'applications') render();
  });

  render();
  connectSupabase();
})();
