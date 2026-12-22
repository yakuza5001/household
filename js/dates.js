// dates.js — 날짜 도우미. 앱 전체에서 "오늘"은 todayISO() 하나로만 구한다.
// 테스트용: URL에 ?today=2027-01-01 을 붙이면 그 날짜를 오늘로 쓴다.
// 다른 모듈에 의존하지 않는다(storage.js도 import하므로 순환을 피하기 위해).

const pad = (n) => String(n).padStart(2, '0');

export function toISODate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isValidDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function readUrlOverride() {
  try {
    const value = new URLSearchParams(globalThis.location?.search ?? '').get('today');
    if (value && isValidDate(value)) return value;
    if (value) console.warn(`[dates] ?today=${value} 은(는) 올바른 날짜가 아니라 무시해요. (형식: YYYY-MM-DD)`);
  } catch { /* location 없음 */ }
  return null;
}

let override = readUrlOverride();

/** 테스트에서 오늘 날짜를 바꾼다. null이면 해제. */
export function setTodayOverride(date) {
  if (date !== null && !isValidDate(date)) throw new Error(`올바른 날짜가 아니에요: ${date}`);
  override = date;
}

export function isTodayOverridden() {
  return override !== null;
}

/** 오늘 날짜(YYYY-MM-DD, 기기 현지 시각). */
export function todayISO() {
  return override ?? toISODate(new Date());
}

/** 'YYYY-MM-DD' → 'YYYY-MM' */
export function monthOf(date) {
  return date.slice(0, 7);
}

export function currentMonth() {
  return monthOf(todayISO());
}

/** 'YYYY-MM'에 n개월을 더한다. */
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

/** 'YYYY-MM'의 날 수 */
export function daysInMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

/** 두 날짜('YYYY-MM-DD') 사이의 일수(b − a) */
export function daysBetween(a, b) {
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000);
}

/**
 * 달력 칸: 일요일 시작 주 단위. 그 달이 아닌 칸은 null.
 * @param {string} month 'YYYY-MM'
 * @returns {(string|null)[][]} 주마다 7칸의 'YYYY-MM-DD' 또는 null
 */
export function buildMonthGrid(month) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const days = daysInMonth(month);
  const cells = [...Array(first).fill(null)];
  for (let d = 1; d <= days; d += 1) cells.push(`${month}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** 'YYYY-MM-DD'의 일(1~31) */
export function dayOf(date) {
  return Number(date.slice(8, 10));
}

export { pad };
