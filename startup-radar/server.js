const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { spawn } = require('node:child_process');
const { URL, URLSearchParams } = require('node:url');

const ROOT = __dirname;
const PORT = 8000;
const ENV_PATH = path.join(ROOT, '.env');
const DATA_PATH = path.join(ROOT, 'data', 'data.js');
const KSTARTUP_ENDPOINT = 'https://apis.data.go.kr/B552735/kisedKstartupService02/getAnnouncementInformation02';
const CACHE_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15000;
const env = readEnv();
const fallbackData = readFallbackData();
let cachedBundle = null;

function readEnv() {
  const values = {};
  if (!fs.existsSync(ENV_PATH)) return values;
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = line.match(/^\s*([^#=]+?)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    values[match[1].trim()] = match[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return values;
}

function readFallbackData() {
  const source = fs.readFileSync(DATA_PATH, 'utf8');
  const match = source.match(/window\.STARTUP_RADAR_DATA\s*=\s*([\s\S]*);\s*$/);
  if (!match) throw new Error('data/data.js에서 가상 데이터를 읽을 수 없습니다.');
  return JSON.parse(match[1]);
}

function koreanToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function dateToIso(value) {
  const raw = String(value ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 8) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return '';
}

function safeText(value, fallback = '') {
  const text = String(value ?? fallback)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeNoticeUrl(value) {
  try {
    const url = new URL(String(value || ''), 'https://www.k-startup.go.kr');
    return url.protocol === 'https:' ? url.href : 'https://www.k-startup.go.kr/web/contents/bizpbanc-ongoing.do';
  } catch {
    return 'https://www.k-startup.go.kr/web/contents/bizpbanc-ongoing.do';
  }
}

function responseRows(payload) {
  const resultCode = payload?.response?.header?.resultCode ?? payload?.resultCode;
  if (resultCode && !['00', '0', '200'].includes(String(resultCode))) {
    const message = payload?.response?.header?.resultMsg ?? payload?.resultMsg ?? '공공데이터포털이 요청을 거절했습니다.';
    throw new Error(String(message));
  }
  const possible = payload?.data ?? payload?.response?.body?.items?.item ?? payload?.body?.items?.item;
  if (Array.isArray(possible)) return possible;
  if (possible && typeof possible === 'object') return [possible];
  return [];
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { Accept: 'application/json' } }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`공공데이터포털 응답 오류 (HTTP ${response.statusCode})`));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error('공공데이터포털 응답을 JSON으로 읽지 못했습니다.'));
        }
      });
    });
    request.setTimeout(REQUEST_TIMEOUT_MS, () => request.destroy(new Error('응답 시간이 초과됐습니다.')));
    request.on('error', reject);
  });
}

async function requestKStartupPage(page, serviceKey) {
  const url = new URL(KSTARTUP_ENDPOINT);
  const params = new URLSearchParams({
    serviceKey,
    page: String(page),
    perPage: '100',
    returnType: 'json',
    'cond[rcrt_prgs_yn::EQ]': 'Y'
  });
  url.search = params.toString();
  return fetchJson(url);
}

function mapNotice(row) {
  const rawId = row.pbanc_sn ?? row.biz_pbanc_sn ?? row.id;
  const title = safeText(row.biz_pbanc_nm ?? row.supt_biz_titl_nm ?? row.titl_nm);
  const start = dateToIso(row.pbanc_rcpt_bgng_dt);
  const end = dateToIso(row.pbanc_rcpt_end_dt);
  if (!rawId || !title || !start || !end) return null;

  const category = safeText(row.supt_biz_clsfc, '분야 정보 없음');
  const stage = safeText(row.biz_enyy, '전체');
  const support = safeText(
    row.pbanc_ctnt ?? row.biz_supt_ctnt ?? row.biz_supt_trgt_info,
    '지원 내용은 공고 원문에서 확인해 주세요.'
  );
  return {
    id: `kstartup-${String(rawId)}`,
    '공고명': title,
    '주관기관': safeText(row.pbanc_ntrp_nm ?? row.sprv_inst, '기관 정보 없음'),
    '지원 분야': category,
    '지역': safeText(row.supt_regin, '전국'),
    '창업 단계': stage,
    '신청 대상': safeText(row.aply_trgt_ctnt ?? row.aply_trgt, '공고 원문에서 확인'),
    '접수 기간': { '시작일': start, '마감일': end },
    '키워드': [category, stage].filter(Boolean),
    '지원 내용': support,
    '공고 원문 링크': safeNoticeUrl(row.detl_pg_url ?? row.biz_aply_url)
  };
}

function friendlyApiError(error) {
  const raw = String(error?.message || '알 수 없는 오류')
    .replace(env.KSTARTUP_SERVICE_KEY || '\u0000', '[인증키]');
  if (/HTTP 401|HTTP 403/i.test(raw)) {
    return '인증키 권한이 없어요. 공공데이터포털의 활용 신청 상태와 키를 확인해 주세요.';
  }
  if (/SERVICE_KEY|인증키|활용신청|등록되지|유효하지/i.test(raw)) {
    return '인증키를 확인하지 못했어요. 공공데이터포털의 활용 신청 상태와 .env의 KSTARTUP_SERVICE_KEY를 확인해 주세요.';
  }
  if (/시간이 초과|timeout/i.test(raw)) {
    return '공공데이터포털 응답이 늦어요. 잠시 뒤 다시 열어 주세요.';
  }
  if (/ENOTFOUND|ECONN|network|fetch failed/i.test(raw)) {
    return '공공데이터포털에 연결하지 못했어요. 인터넷 연결을 확인한 뒤 다시 열어 주세요.';
  }
  return `공고를 받아오지 못했어요 (${raw}). 가상 공고를 보여 드립니다.`;
}

async function loadDataBundle() {
  if (cachedBundle && Date.now() - cachedBundle.savedAt < CACHE_MS) return cachedBundle.value;

  const serviceKey = env.KSTARTUP_SERVICE_KEY;
  if (!serviceKey) {
    const value = {
      data: fallbackData,
      status: {
        source: 'fallback',
        message: '공공데이터포털 인증키가 없어 가상 공고를 보여 드립니다. .env에 KSTARTUP_SERVICE_KEY를 넣으면 실제 모집 공고를 불러옵니다.'
      }
    };
    cachedBundle = { savedAt: Date.now(), value };
    return value;
  }

  try {
    const notices = [];
    let totalCount = 0;
    for (let page = 1; page <= 10; page += 1) {
      const payload = await requestKStartupPage(page, serviceKey);
      const rows = responseRows(payload);
      totalCount = Number(payload.totalCount ?? payload.matchCount ?? rows.length);
      notices.push(...rows);
      if (!rows.length || notices.length >= totalCount || rows.length < 100) break;
    }

    const today = koreanToday();
    const programs = notices
      .filter((row) => !row.rcrt_prgs_yn || String(row.rcrt_prgs_yn).toUpperCase() === 'Y')
      .map(mapNotice)
      .filter((notice) => notice && notice.start <= today && notice.end >= today);

    if (!programs.length) {
      throw new Error('현재 접수 중인 공고를 찾지 못했습니다.');
    }

    const value = {
      data: { ...fallbackData, programs },
      status: { source: 'kstartup', message: `K-Startup에서 현재 접수 중인 공고 ${programs.length}건을 불러왔어요.` }
    };
    cachedBundle = { savedAt: Date.now(), value };
    return value;
  } catch (error) {
    const value = {
      data: fallbackData,
      status: { source: 'fallback', message: `${friendlyApiError(error)} 가상 공고를 보여 드립니다.` }
    };
    cachedBundle = { savedAt: Date.now(), value };
    return value;
  }
}

function send(response, statusCode, contentType, body, extraHeaders = {}) {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  response.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  response.end(bytes);
}

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

const server = http.createServer(async (request, response) => {
  try {
    const requestUrl = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      send(response, 405, 'text/plain; charset=utf-8', '이 주소는 읽기 요청만 지원합니다.');
      return;
    }

    if (requestUrl.pathname === '/__runtime-config.json') {
      send(response, 200, 'application/json; charset=utf-8', safeJson({
        url: env.SUPABASE_URL || '',
        publishableKey: env.SUPABASE_PUBLISHABLE_KEY || ''
      }));
      return;
    }

    if (requestUrl.pathname === '/data/data.js') {
      const bundle = await loadDataBundle();
      const script = `window.STARTUP_RADAR_DATA = ${safeJson(bundle.data)};\nwindow.STARTUP_RADAR_DATA_STATUS = ${safeJson(bundle.status)};\n`;
      send(response, 200, 'text/javascript; charset=utf-8', script);
      return;
    }

    let relativePath;
    try { relativePath = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, ''); }
    catch {
      send(response, 400, 'text/plain; charset=utf-8', '주소를 읽을 수 없습니다.');
      return;
    }
    if (!relativePath) relativePath = 'index.html';
    const fullPath = path.resolve(ROOT, relativePath);
    if (fullPath !== ROOT && !fullPath.startsWith(ROOT + path.sep)) {
      send(response, 403, 'text/plain; charset=utf-8', '이 파일은 열 수 없습니다.');
      return;
    }
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      send(response, 404, 'text/plain; charset=utf-8', '파일을 찾을 수 없습니다.');
      return;
    }
    const contentType = mimeTypes[path.extname(fullPath).toLowerCase()] || 'application/octet-stream';
    const file = fs.readFileSync(fullPath);
    send(response, 200, contentType, request.method === 'HEAD' ? '' : file);
  } catch (error) {
    console.error('요청을 처리하지 못했습니다:', error.message);
    send(response, 500, 'text/plain; charset=utf-8', '서버에서 요청을 처리하지 못했어요. 서버 창의 안내를 확인해 주세요.');
  }
});

server.listen(PORT, 'localhost', () => {
  console.log(`창업 지원사업 레이더를 열었습니다: http://localhost:${PORT}`);
  console.log('이 서버 창을 켜 둔 동안 공고를 불러올 수 있습니다. 종료하려면 Ctrl+C를 누르세요.');
  if (process.platform === 'win32') {
    const browser = spawn('cmd.exe', ['/c', 'start', '', `http://localhost:${PORT}`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    browser.unref();
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`8000번 포트가 이미 사용 중입니다. 기존 서버 창을 닫고 다시 실행해 주세요.`);
  } else {
    console.error('서버를 시작하지 못했습니다:', error.message);
  }
  process.exitCode = 1;
});
