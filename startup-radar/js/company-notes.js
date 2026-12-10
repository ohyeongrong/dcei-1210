(() => {
  const storageKey = 'startup-radar:company-notes';
  const maxLength = 200;
  const sheetUrl = window.STARTUP_RADAR_CONFIG.notesWebAppUrl;
  let saveQueue = Promise.resolve();

  function readNotes() {
    const stored = localStorage.getItem(storageKey);
    const rows = stored ? JSON.parse(stored) : [];
    return Array.isArray(rows) ? rows : [];
  }

  detailContent.addEventListener('noticedetail', ({ detail: { notice, matchCompanies } }) => {
    const cards = detailContent.querySelectorAll('.company-list .company-item');
    matchCompanies.forEach(({ company }, index) => {
      const card = cards[index];
      const noteLabel = document.createElement('label');
      noteLabel.className = 'company-note';
      const title = document.createElement('span');
      title.textContent = '기업 메모';
      const input = document.createElement('textarea');
      input.rows = 2;
      input.maxLength = maxLength;
      input.setAttribute('aria-label', company.name + ' 기업 메모');
      input.setAttribute('aria-describedby', 'company-note-guide');
      const status = document.createElement('small');
      status.className = 'company-note-status';
      status.setAttribute('role', 'status');
      const matches = (row) => row.programId === notice.id && row.companyId === company.id;

      try { input.value = readNotes().find(matches)?.note ?? ''; }
      catch { showToast('저장된 기업 메모를 읽을 수 없어요.'); }

      let revision = 0;
      let timer;

      function sendToSheet(note, currentRevision) {
        status.textContent = '시트에 저장 중…';
        saveQueue = saveQueue.catch(() => {}).then(async () => {
          try {
            const response = await fetch(sheetUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
              body: JSON.stringify({
                '기업명': company.name,
                '분야': company.field,
                '메모': note
              })
            });
            if (!response.ok) throw new Error('HTTP ' + response.status);
            const result = await response.json();
            if (!result.success) throw new Error(result.reason || 'Apps Script가 저장 실패를 돌려줬어요.');
            if (currentRevision === revision) status.textContent = '구글 시트에 저장했어요.';
          } catch (error) {
            if (currentRevision === revision) {
              status.textContent = error instanceof TypeError
                ? '시트 응답을 확인할 수 없어요. 웹 앱 배포와 브라우저 연결을 확인해 주세요.'
                : '구글 시트 저장 실패 · ' + error.message;
            }
          }
        });
      }

      input.addEventListener('input', () => {
        const currentRevision = ++revision;
        try {
          const note = input.value.slice(0, maxLength);
          const rows = readNotes().filter((row) => !matches(row));
          if (note.trim()) {
            rows.push({
              programId: notice.id,
              companyId: company.id,
              programName: notice.title,
              companyName: company.name,
              note,
              updatedAt: new Date().toISOString()
            });
          }
          localStorage.setItem(storageKey, JSON.stringify(rows));
          status.textContent = '이 브라우저에 저장했어요. 시트 저장 대기 중…';
          window.clearTimeout(timer);
          timer = window.setTimeout(() => sendToSheet(note, currentRevision), 700);
        } catch {
          status.textContent = '이 브라우저에 저장하지 못했어요.';
          showToast('기업 메모를 저장할 수 없어요.');
        }
      });
      noteLabel.append(title, input, status);
      card.append(noteLabel);
    });
  });
})();
