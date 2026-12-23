// storage.js — localStorage 읽기/쓰기, 스키마 버전, 백업
// PRD 규칙: 모든 쓰기는 이 모듈의 save() 하나로만 한다.

import { todayISO, daysBetween, isValidDate } from './dates.js';

export const STORAGE_KEY = 'budgetApp.v1';
export const CURRENT_SCHEMA_VERSION = 1;
/** 브라우저별 localStorage 한도는 대략 5MB (UTF-16 문자 약 5M개 기준이 많음) */
export const APPROX_QUOTA_BYTES = 5 * 1024 * 1024;

const QUOTA_MESSAGE = '저장 공간이 부족해요. 백업 후 오래된 영수증 이미지를 지워주세요.';

/** 현재 메모리 상태와 마지막으로 디스크에 저장된 JSON 문자열 */
let state = null;
let lastSavedJSON = null;

// ---------------------------------------------------------------------------
// 사용자 안내 (UI는 app.js가 setNotifier로 주입, 없으면 alert)
// ---------------------------------------------------------------------------
let notifier = (message) => window.alert(message);

/** @param {(message: string, kind?: 'info'|'error') => void} fn */
export function setNotifier(fn) {
  notifier = typeof fn === 'function' ? fn : notifier;
}

function notify(message, kind = 'info') {
  try { notifier(message, kind); } catch { window.alert(message); }
}

// ---------------------------------------------------------------------------
// 기본 상태 (PRD "데이터 모델")
// ---------------------------------------------------------------------------
export function createDefaultState() {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    categories: [],      // 기본 대분야·소분야는 categories.js(2단계)에서 채운다
    transactions: [],
    merchantMap: {},
    goals: [],
    strategies: [],
    // 사업 장부(회계). 가계부 거래와 따로 둔다 — ledger.js
    business: { enabled: false, name: '', entries: [] },
    settings: {
      emergencyFund: 0,
      lastReportMonth: null,
      lastBackupAt: null,      // 마지막으로 백업을 내보낸 날 (YYYY-MM-DD)
      backupReminderAt: null,  // 백업 알림에서 "다음 달에"를 누른 날
      ocrNoticeSeen: false,    // 영수증 언어 데이터 다운로드 안내를 봤는지
      // 가구 구성원(가구 인원 수 = members.length). 거래의 owner는 'shared' 또는 구성원 id — household.js
      household: { members: [{ id: 'm1', name: '나' }] },
    },
  };
}

/**
 * 빠진 최상위 키만 기본값으로 채운다(제자리 수정). 이미 있는 값과 모르는 키는 그대로 둔다.
 * 같은 객체를 돌려주므로 getState()로 받아 둔 참조가 save() 뒤에도 유효하다.
 */
function withDefaults(data) {
  const base = createDefaultState();
  for (const key of Object.keys(base)) {
    if (data[key] === undefined) data[key] = base[key];
  }
  for (const key of Object.keys(base.settings)) {
    if (data.settings[key] === undefined) data.settings[key] = base.settings[key];
  }
  return data;
}

// ---------------------------------------------------------------------------
// 마이그레이션 (schemaVersion)
// ---------------------------------------------------------------------------
/**
 * MIGRATIONS[n]은 버전 n 데이터를 n+1로 바꾸는 함수.
 * 스키마를 바꿀 때: CURRENT_SCHEMA_VERSION을 올리고 여기에 함수를 추가한다.
 * 예) 2: (data) => { data.budgets = []; return data; }   // v2 → v3
 */
const MIGRATIONS = {
  // 1: (data) => { ...; return data; },  // v1 → v2
};

/**
 * 데이터를 현재 스키마 버전으로 올린다. 원본은 바꾸지 않는다.
 * @returns {{ data: object, migrated: boolean }}
 * @throws 앱보다 새 버전이거나 마이그레이션 함수가 없을 때
 */
export function migrate(input) {
  let data = structuredClone(input);
  let version = Number.isInteger(data.schemaVersion) ? data.schemaVersion : 1;

  if (version > CURRENT_SCHEMA_VERSION) {
    throw new Error(`이 데이터는 더 새로운 버전(v${version})의 앱에서 만들어졌어요. 앱을 업데이트해 주세요.`);
  }

  const from = version;
  while (version < CURRENT_SCHEMA_VERSION) {
    const step = MIGRATIONS[version];
    if (typeof step !== 'function') {
      throw new Error(`v${version} → v${version + 1} 변환 방법이 없어요.`);
    }
    data = step(data);
    version += 1;
    data.schemaVersion = version;
  }
  data.schemaVersion = version;
  return { data, migrated: version !== from };
}

// ---------------------------------------------------------------------------
// 구조 검증
// ---------------------------------------------------------------------------
function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const TYPES = ['income', 'expense'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

/**
 * PRD 데이터 모델의 구조를 검사한다.
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateState(data) {
  const errors = [];
  const push = (msg) => { if (errors.length < 10) errors.push(msg); };

  if (!isPlainObject(data)) {
    return { ok: false, errors: ['최상위 값이 객체가 아니에요.'] };
  }
  if (!Number.isInteger(data.schemaVersion) || data.schemaVersion < 1) {
    push('schemaVersion이 없거나 올바르지 않아요.');
  }

  if (!Array.isArray(data.categories)) {
    push('categories가 배열이 아니에요.');
  } else {
    data.categories.forEach((c, i) => {
      if (!isPlainObject(c) || typeof c.id !== 'string' || typeof c.name !== 'string' || !TYPES.includes(c.type)) {
        push(`categories[${i}]의 id·name·type이 올바르지 않아요.`);
        return;
      }
      if (!Array.isArray(c.subs)) {
        push(`categories[${i}].subs가 배열이 아니에요.`);
        return;
      }
      c.subs.forEach((s, j) => {
        if (!isPlainObject(s) || typeof s.id !== 'string' || typeof s.name !== 'string') {
          push(`categories[${i}].subs[${j}]의 id·name이 올바르지 않아요.`);
        }
      });
    });
  }

  if (!Array.isArray(data.transactions)) {
    push('transactions가 배열이 아니에요.');
  } else {
    data.transactions.forEach((t, i) => {
      if (!isPlainObject(t)) { push(`transactions[${i}]가 객체가 아니에요.`); return; }
      if (typeof t.id !== 'string') push(`transactions[${i}].id가 없어요.`);
      if (!TYPES.includes(t.type)) push(`transactions[${i}].type은 income 또는 expense여야 해요.`);
      if (typeof t.date !== 'string' || !DATE_RE.test(t.date)) push(`transactions[${i}].date는 YYYY-MM-DD 형식이어야 해요.`);
      if (!Number.isInteger(t.amount) || t.amount < 1) push(`transactions[${i}].amount는 1 이상의 정수(원)여야 해요.`);
      if (typeof t.categoryId !== 'string' || typeof t.subId !== 'string') push(`transactions[${i}]의 categoryId·subId가 없어요.`);
    });
  }

  if (data.merchantMap !== undefined && !isPlainObject(data.merchantMap)) push('merchantMap이 객체가 아니에요.');

  const members = data.settings?.household?.members;
  if (members !== undefined && (!Array.isArray(members) || !members.length
    || members.some((m) => !isPlainObject(m) || typeof m.id !== 'string' || typeof m.name !== 'string'))) {
    push('settings.household.members는 { id, name } 목록이어야 해요.');
  }

  if (data.goals !== undefined) {
    if (!Array.isArray(data.goals)) push('goals가 배열이 아니에요.');
    else data.goals.forEach((g, i) => {
      if (!isPlainObject(g) || typeof g.month !== 'string' || !MONTH_RE.test(g.month)) push(`goals[${i}].month는 YYYY-MM 형식이어야 해요.`);
    });
  }

  if (data.strategies !== undefined && !Array.isArray(data.strategies)) push('strategies가 배열이 아니에요.');

  if (data.business !== undefined) {
    if (!isPlainObject(data.business)) push('business가 객체가 아니에요.');
    else if (data.business.entries !== undefined) {
      if (!Array.isArray(data.business.entries)) push('business.entries가 배열이 아니에요.');
      else data.business.entries.forEach((e, i) => {
        if (!isPlainObject(e) || typeof e.id !== 'string') { push(`business.entries[${i}]의 id가 없어요.`); return; }
        if (!['sales', 'purchase'].includes(e.kind)) push(`business.entries[${i}].kind는 sales 또는 purchase여야 해요.`);
        if (typeof e.date !== 'string' || !DATE_RE.test(e.date)) push(`business.entries[${i}].date는 YYYY-MM-DD 형식이어야 해요.`);
        if (!Number.isInteger(e.amount) || e.amount < 1) push(`business.entries[${i}].amount는 1 이상의 정수(원)여야 해요.`);
        if (e.vat !== undefined && (!Number.isInteger(e.vat) || e.vat < 0)) push(`business.entries[${i}].vat는 0 이상의 정수여야 해요.`);
      });
    }
  }
  if (data.settings !== undefined && !isPlainObject(data.settings)) push('settings가 객체가 아니에요.');

  return { ok: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// 읽기 / 쓰기
// ---------------------------------------------------------------------------
function isQuotaError(err) {
  return err instanceof DOMException && (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || // 구형 Firefox
    err.code === 22 || err.code === 1014
  );
}

/**
 * localStorage에서 상태를 읽어 메모리에 올린다. 앱 시작 시 한 번 호출.
 * 저장된 값이 없으면 기본 상태, 깨졌으면 원본을 별도 키에 보관한 뒤 기본 상태로 시작한다.
 * @returns {object} 현재 상태
 */
export function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (err) {
    notify('브라우저 저장소를 열 수 없어요. 시크릿 모드이거나 저장소가 차단되어 있을 수 있어요.', 'error');
    console.error(err);
  }

  if (raw === null) {
    state = createDefaultState();
    lastSavedJSON = null;
    return state;
  }

  try {
    const parsed = JSON.parse(raw);
    const { data, migrated } = migrate(parsed);
    const check = validateState(data);
    if (!check.ok) throw new Error(check.errors.join('\n'));

    state = withDefaults(data);
    lastSavedJSON = raw;
    if (migrated) save(); // 올라간 버전을 바로 기록
    return state;
  } catch (err) {
    console.error('[storage] 저장된 데이터를 읽지 못했어요:', err);
    const backupKey = `${STORAGE_KEY}.broken-${Date.now()}`;
    try {
      localStorage.setItem(backupKey, raw);
      localStorage.removeItem(STORAGE_KEY); // 새로고침마다 백업이 쌓이지 않도록
    } catch { /* 공간 부족 시 보관 생략 */ }
    notify(`저장된 데이터를 읽지 못해 새로 시작해요. 원본은 "${backupKey}" 키에 보관했어요.`, 'error');
    state = createDefaultState();
    lastSavedJSON = null;
    return state;
  }
}

/** 현재 상태(실제 객체)를 돌려준다. 수정한 뒤에는 반드시 save()를 호출한다. */
export function getState() {
  if (state === null) load();
  return state;
}

/**
 * 상태를 localStorage에 저장한다.
 * - save()          : getState()로 받은 객체를 직접 고친 뒤 그대로 저장
 * - save(nextState) : 상태 전체를 교체해서 저장
 * 실패하면 메모리 상태를 마지막 저장본으로 되돌려 화면과 저장소가 어긋나지 않게 한다.
 * @returns {boolean} 성공 여부
 */
export function save(nextState) {
  const candidate = nextState === undefined ? getState() : nextState;

  const check = validateState(candidate);
  if (!check.ok) {
    console.error('[storage] 저장 거부 — 구조 오류:', check.errors);
    notify('데이터 구조가 올바르지 않아 저장하지 않았어요.', 'error');
    return false;
  }

  const normalized = withDefaults(candidate);
  const json = JSON.stringify(normalized);

  try {
    localStorage.setItem(STORAGE_KEY, json);
  } catch (err) {
    state = lastSavedJSON ? withDefaults(JSON.parse(lastSavedJSON)) : createDefaultState();
    if (isQuotaError(err)) {
      notify(QUOTA_MESSAGE, 'error');
    } else {
      notify('저장 중 오류가 났어요. 잠시 후 다시 시도해 주세요.', 'error');
      console.error(err);
    }
    return false;
  }

  state = normalized;
  lastSavedJSON = json;
  window.dispatchEvent(new CustomEvent('budget:saved'));
  return true;
}

// ---------------------------------------------------------------------------
// 사용량
// ---------------------------------------------------------------------------
/**
 * localStorage 사용량(바이트, UTF-16 기준 문자 수 × 2).
 * @returns {{ appBytes: number, totalBytes: number, quotaBytes: number }}
 */
export function getStorageUsage() {
  let appBytes = 0;
  let totalBytes = 0;
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      const value = localStorage.getItem(key) ?? '';
      const bytes = (key.length + value.length) * 2;
      totalBytes += bytes;
      if (key === STORAGE_KEY) appBytes = bytes;
    }
  } catch { /* 저장소 접근 불가 */ }
  return { appBytes, totalBytes, quotaBytes: APPROX_QUOTA_BYTES };
}

// ---------------------------------------------------------------------------
// 백업: 내보내기 / 가져오기
// ---------------------------------------------------------------------------
// claude.ai 아티팩트로 열었을 때는 플랫폼의 downloads 기능으로 저장한다(일반 다운로드가 막혀 있음).
const downloadsReady = typeof window !== 'undefined' && typeof window.claude?.use === 'function'
  ? window.claude.use('downloads').catch(() => null)
  : Promise.resolve(null);

/**
 * 글자 파일을 내려받는다(백업 JSON, CSV 공용).
 * claude.ai 아티팩트 안에서는 플랫폼 저장 창, 그 밖에서는 일반 다운로드.
 * @returns {Promise<boolean>} 저장했으면 true(사용자가 거절하면 false)
 */
export async function saveTextFile(filename, text, mime = 'text/plain') {
  const downloads = await downloadsReady;
  if (downloads) {
    try {
      await downloads.save({ filename, data: text });
      return true;
    } catch {
      notify('파일을 저장하지 않았어요.');
      return false;
    }
  }
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** 현재 데이터를 .json 파일로 다운로드한다. */
export async function exportJSON() {
  const json = JSON.stringify(getState(), null, 2);
  const ok = await saveTextFile(`budget-backup-${todayISO()}.json`, json, 'application/json');
  if (!ok) return;
  getState().settings.lastBackupAt = todayISO();
  save();
}

// ---------------------------------------------------------------------------
// 월 1회 백업 알림
// ---------------------------------------------------------------------------
export const BACKUP_INTERVAL_DAYS = 30;

/**
 * 백업 알림을 띄울지. 기준일 = 마지막 백업·마지막 알림 미루기·첫 기록일 중 가장 최근.
 * 기록이 없으면 띄우지 않는다.
 * @returns {{ due: boolean, lastBackupAt: string|null, daysSinceBackup: number|null }}
 */
export function getBackupDue({ settings, transactions, today }) {
  const lastBackupAt = isValidDate(settings?.lastBackupAt) ? settings.lastBackupAt : null;
  const daysSinceBackup = lastBackupAt ? daysBetween(lastBackupAt, today) : null;
  if (!transactions.length) return { due: false, lastBackupAt, daysSinceBackup };

  const firstDate = transactions.reduce((min, t) => (t.date < min ? t.date : min), transactions[0].date);
  const refs = [lastBackupAt, settings?.backupReminderAt, firstDate].filter(isValidDate).sort();
  const reference = refs[refs.length - 1];
  return { due: daysBetween(reference, today) >= BACKUP_INTERVAL_DAYS, lastBackupAt, daysSinceBackup };
}

/** 백업 알림의 "다음 달에" — 오늘부터 다시 30일 뒤에 알린다. */
export function snoozeBackupReminder() {
  getState().settings.backupReminderAt = todayISO();
  return save();
}

/**
 * 백업 파일을 읽어 검증하고, 사용자 확인 후 현재 데이터를 덮어쓴다.
 * @param {File} file
 * @returns {Promise<boolean>} 실제로 덮어썼으면 true
 */
export async function importJSON(file) {
  if (!file) return false;

  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    notify('JSON 파일을 읽을 수 없어요. 이 앱에서 내보낸 백업 파일인지 확인해 주세요.', 'error');
    return false;
  }

  let data;
  try {
    ({ data } = migrate(parsed));
  } catch (err) {
    notify(err.message, 'error');
    return false;
  }

  const check = validateState(data);
  if (!check.ok) {
    console.warn('[storage] 가져오기 검증 실패:', check.errors);
    notify(`백업 파일 구조가 올바르지 않아요.\n${check.errors.slice(0, 3).join('\n')}`, 'error');
    return false;
  }

  const current = getState();
  const ok = window.confirm(
    '현재 데이터를 백업 파일로 덮어쓸까요? 되돌릴 수 없어요.\n\n' +
    `현재: 거래 ${current.transactions.length.toLocaleString('ko-KR')}건${current.business?.entries?.length ? ` · 회계 장부 ${current.business.entries.length.toLocaleString('ko-KR')}건` : ''}\n` +
    `백업: 거래 ${data.transactions.length.toLocaleString('ko-KR')}건${data.business?.entries?.length ? ` · 회계 장부 ${data.business.entries.length.toLocaleString('ko-KR')}건` : ''} (${file.name})`
  );
  if (!ok) return false;

  if (!save(data)) return false;
  notify('백업을 가져왔어요.');
  return true;
}
