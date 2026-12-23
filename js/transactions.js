// transactions.js — 거래 CRUD, 필터
// DOM을 쓰지 않는 데이터 로직만 둔다. 저장은 storage.save()로만 한다.

import { SHARED, getMembers, ownerOf } from './household.js';
import { getState, save } from './storage.js';
import { getCategory, getCategories } from './categories.js';
import { todayISO, monthOf, addMonths, isValidDate, daysInMonth, pad } from './dates.js';

export const PAYMENT_METHODS = [
  { id: 'cash', label: '현금' },
  { id: 'debit', label: '체크카드' },
  { id: 'card', label: '신용카드' },
  { id: 'transfer', label: '계좌이체' },
  { id: 'easypay', label: '간편결제' },
];
export const MEMO_MAX = 100;
export const AMOUNT_MAX = 10_000_000_000; // 100억 원 (오타 방지용 상한)

export class TransactionError extends Error {
  /** @param {string|null} field 문제가 된 입력 필드 이름 (UI가 강조할 때 사용) */
  constructor(field, message) {
    super(message);
    this.name = 'TransactionError';
    this.field = field;
  }
}

// 날짜 도우미는 dates.js에 있다. 기존 호출부(tx.todayISO 등)를 위해 다시 내보낸다.
export { toISODate, todayISO, monthOf, currentMonth, addMonths, isValidDate } from './dates.js';

/** '4,500', ' 4500 ', 4500 → 4500. 정수가 아니면 NaN. */
export function parseAmount(value) {
  if (typeof value === 'number') return value;
  const s = String(value ?? '').replace(/[,\s원]/g, '');
  return /^\d+$/.test(s) ? Number(s) : NaN;
}

// ---------------------------------------------------------------------------
// 검증
// ---------------------------------------------------------------------------
/**
 * 입력값을 검사하고 저장할 필드만 정리해서 돌려준다.
 * @throws {TransactionError}
 */
export function normalizeInput(input) {
  const type = input.type;
  if (type !== 'income' && type !== 'expense') throw new TransactionError('type', '수입 또는 지출을 골라 주세요.');

  const date = input.date;
  if (!isValidDate(date)) throw new TransactionError('date', '날짜를 확인해 주세요.');

  const amount = parseAmount(input.amount);
  if (!Number.isSafeInteger(amount) || amount < 1) throw new TransactionError('amount', '금액을 1원 이상 입력해 주세요.');
  if (amount > AMOUNT_MAX) throw new TransactionError('amount', '금액이 너무 커요. 다시 확인해 주세요.');

  const category = getCategory(input.categoryId);
  if (!category || category.type !== type) throw new TransactionError('categoryId', '대분야를 골라 주세요.');
  if (!category.subs.some((s) => s.id === input.subId)) throw new TransactionError('subId', '소분야를 골라 주세요.');

  const payment = input.payment || null;
  if (payment !== null && !PAYMENT_METHODS.some((p) => p.id === payment)) {
    throw new TransactionError('payment', '결제수단을 확인해 주세요.');
  }

  const memo = String(input.memo ?? '').trim();
  if ([...memo].length > MEMO_MAX) throw new TransactionError('memo', `메모는 ${MEMO_MAX}자 이하로 입력해 주세요.`);

  // 개인/공동: 'shared' 또는 구성원 id (없으면 공동)
  const owner = input.owner || SHARED;
  if (owner !== SHARED && !getMembers().some((m) => m.id === owner)) {
    throw new TransactionError('owner', '누구의 지출인지 다시 골라 주세요.');
  }

  return { type, date, amount, categoryId: category.id, subId: input.subId, payment, memo, owner };
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------
function commit() {
  // 저장 실패 시 storage가 안내를 띄우고 상태를 되돌린다.
  if (!save()) throw new TransactionError(null, '저장하지 못했어요.');
}

function newId(prefix = 't_') {
  const ids = new Set(getState().transactions.map((t) => t.id));
  const base = `${prefix}${Date.now()}`;
  let id = base;
  for (let n = 1; ids.has(id); n += 1) id = `${base}_${n}`;
  return id;
}

export function getTransaction(id) {
  return getState().transactions.find((t) => t.id === id) ?? null;
}

/** @returns {object} 저장된 거래 */
export function addTransaction(input) {
  const clean = normalizeInput(input);
  const t = {
    id: newId(),
    ...clean,
    receiptThumb: input.receiptThumb ?? null,
    createdAt: Date.now(),
  };
  getState().transactions.push(t);
  commit();
  return getTransaction(t.id);
}

/**
 * 여러 건을 한 번에 기록한다(사진 속 거래내역 목록). 하나라도 잘못되면 아무것도 저장하지 않는다.
 * @returns {object[]} 저장된 거래
 */
export function addTransactions(inputs) {
  const cleans = inputs.map((input) => normalizeInput(input));
  const list = getState().transactions;
  const now = Date.now();
  const added = cleans.map((clean, i) => {
    const t = { id: newId(), ...clean, receiptThumb: inputs[i].receiptThumb ?? null, createdAt: now + i };
    list.push(t);
    return t;
  });
  commit();
  return added.map((t) => getTransaction(t.id));
}

/** 지정한 id의 거래를 한 번에 지운다(여러 건 기록 되돌리기). @returns {number} 지운 수 */
export function removeTransactions(ids) {
  const set = new Set(ids);
  const state = getState();
  const before = state.transactions.length;
  state.transactions = state.transactions.filter((t) => !set.has(t.id));
  if (state.transactions.length !== before) commit();
  return before - state.transactions.length;
}

/** id, createdAt, receiptThumb(입력에 없으면)는 유지하고 나머지를 바꾼다. */
export function updateTransaction(id, input) {
  const t = getTransaction(id);
  if (!t) throw new TransactionError(null, '거래를 찾을 수 없어요.');
  const clean = normalizeInput(input);
  Object.assign(t, clean);
  if (input.receiptThumb !== undefined) t.receiptThumb = input.receiptThumb;
  commit();
  return getTransaction(id);
}

export function deleteTransaction(id) {
  const list = getState().transactions;
  const index = list.findIndex((t) => t.id === id);
  if (index === -1) return false;
  list.splice(index, 1);
  commit();
  return true;
}

/**
 * 한 달 리셋: 그 달의 거래를 지운다. type을 주면 지출만/수입만.
 * @param {string} month 'YYYY-MM'
 * @param {{ type?: 'income'|'expense' }} [opts]
 * @returns {object[]} 지운 거래(되돌리기용 사본)
 */
export function resetMonth(month, { type } = {}) {
  if (!/^\d{4}-\d{2}$/.test(month ?? '')) throw new TransactionError(null, '달이 올바르지 않아요.');
  const state = getState();
  const removed = state.transactions.filter((t) => t.date.startsWith(month) && (!type || t.type === type));
  if (!removed.length) return [];
  const ids = new Set(removed.map((t) => t.id));
  state.transactions = state.transactions.filter((t) => !ids.has(t.id));
  commit();
  return removed.map((t) => ({ ...t }));
}

/** resetMonth로 지운 거래를 되살린다(이미 있는 id는 건너뜀). @returns {number} 되살린 건수 */
export function restoreTransactions(list) {
  const state = getState();
  const have = new Set(state.transactions.map((t) => t.id));
  const back = (list ?? []).filter((t) => t?.id && !have.has(t.id));
  if (!back.length) return 0;
  state.transactions.push(...back.map((t) => ({ ...t })));
  commit();
  return back.length;
}

// ---------------------------------------------------------------------------
// 조회·필터·집계
// ---------------------------------------------------------------------------
/**
 * @param {{ month?: string, date?: string, type?: 'income'|'expense', categoryId?: string, subId?: string, owner?: string }} [filter]
 *   owner: 'shared' 또는 구성원 id
 * @returns {object[]} 최신 날짜 → 같은 날은 최근 입력 순
 */
export function listTransactions({ month, date, type, categoryId, subId, owner } = {}) {
  return getState().transactions
    .filter((t) => (!month || t.date.startsWith(month))
      && (!date || t.date === date)
      && (!type || t.type === type)
      && (!categoryId || t.categoryId === categoryId)
      && (!subId || t.subId === subId)
      && (!owner || ownerOf(t) === owner))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt ?? 0) - (a.createdAt ?? 0)));
}

/** @returns {{ income: number, expense: number, balance: number, count: number }} */
export function summarize(list) {
  let income = 0;
  let expense = 0;
  for (const t of list) {
    if (t.type === 'income') income += t.amount;
    else expense += t.amount;
  }
  return { income, expense, balance: income - expense, count: list.length };
}

/** 정렬된 목록을 날짜별로 묶는다. */
export function groupByDate(list) {
  const groups = [];
  for (const t of list) {
    let g = groups[groups.length - 1];
    if (!g || g.date !== t.date) {
      g = { date: t.date, items: [], income: 0, expense: 0 };
      groups.push(g);
    }
    g.items.push(t);
    g[t.type] += t.amount;
  }
  return groups;
}

/** 해당 유형으로 가장 최근에 입력한 거래의 대분야·소분야(입력 기본값용). */
export function lastUsedCategory(type) {
  let latest = null;
  for (const t of getState().transactions) {
    if (t.type === type && (!latest || (t.createdAt ?? 0) > (latest.createdAt ?? 0))) latest = t;
  }
  return latest ? { categoryId: latest.categoryId, subId: latest.subId } : null;
}

/** 같은 유형으로 마지막에 고른 소유(개인/공동). 없으면 공동 */
export function lastUsedOwner(type) {
  const members = getMembers();
  const last = [...getState().transactions]
    .filter((t) => t.type === type && t.owner)
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
  const owner = last?.owner;
  return owner && (owner === SHARED || members.some((m) => m.id === owner)) ? owner : SHARED;
}

// ---------------------------------------------------------------------------
// 영수증 이미지
// ---------------------------------------------------------------------------
/** 영수증 썸네일이 붙은 거래 수와 대략적인 크기(바이트, UTF-16 기준) */
export function receiptStats() {
  let count = 0;
  let bytes = 0;
  for (const t of getState().transactions) {
    if (t.receiptThumb) { count += 1; bytes += t.receiptThumb.length * 2; }
  }
  return { count, bytes };
}

/** 모든 거래의 영수증 이미지만 지운다(거래는 유지). @returns {number} 지운 개수 */
export function clearReceiptThumbs() {
  let n = 0;
  for (const t of getState().transactions) {
    if (t.receiptThumb) { t.receiptThumb = null; n += 1; }
  }
  if (n) commit();
  return n;
}

// ---------------------------------------------------------------------------
// 개발용 샘플 데이터 (최근 3개월, 약 150건)
// ---------------------------------------------------------------------------
export const SAMPLE_PREFIX = 't_sample_';

/** 시드 고정 난수 — 같은 날 누르면 같은 데이터가 나온다. */
function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hasSampleData() {
  return getState().transactions.some((t) => t.id.startsWith(SAMPLE_PREFIX));
}

/** 샘플 거래만 지운다. @returns {number} 지운 건수 */
export function removeSampleData() {
  const state = getState();
  const before = state.transactions.length;
  state.transactions = state.transactions.filter((t) => !t.id.startsWith(SAMPLE_PREFIX));
  const removed = before - state.transactions.length;
  if (removed) commit();
  return removed;
}

/**
 * 이번 달을 포함한 최근 3개월(오늘까지) 샘플 거래를 넣는다. 기존 샘플은 지우고 새로 넣는다.
 * 리포트·컨설팅 확인용으로 소액 반복(카페), 배달, 구독 4건, 대출이자 등을 포함한다.
 * @returns {number} 넣은 건수
 */
export function addSampleData() {
  const sample = buildSampleTransactions(todayISO(), getCategories());
  const state = getState();
  state.transactions = state.transactions.filter((t) => !t.id.startsWith(SAMPLE_PREFIX)).concat(sample);
  commit();
  return sample.length;
}

/**
 * 샘플 거래 배열을 만든다(저장하지 않는 순수 함수 — tests.html에서도 사용).
 * @param {string} today 'YYYY-MM-DD' — 이 날짜가 속한 달과 앞의 두 달, 오늘까지
 * @param {object[]} categories 대분야 목록 (소분야 → 대분야 매핑용)
 */
export function buildSampleTransactions(today, categories) {
  const subToCat = new Map(categories.flatMap((c) => c.subs.map((s) => [s.id, c.id])));
  const rand = mulberry32(Number(today.replace(/-/g, '')));
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const won = (min, max, unit = 100) => Math.round((min + rand() * (max - min)) / unit) * unit;
  const out = [];

  const add = (date, type, subId, amount, payment, memo = '') => {
    if (date > today) return;
    const categoryId = subToCat.get(subId);
    if (!categoryId) throw new Error(`샘플 소분야 오류: ${subId}`);
    out.push({ date, type, categoryId, subId, amount, payment, memo });
  };

  const startMonth = addMonths(monthOf(today), -2);
  for (let mi = 0; mi < 3; mi += 1) {
    const month = addMonths(startMonth, mi);
    const [y, m] = month.split('-').map(Number);
    const days = daysInMonth(month);
    const d = (day) => `${month}-${pad(Math.min(day, days))}`;

    // 수입
    add(d(25), 'income', 'inc-salary-salary', 3_200_000, 'transfer', '급여');
    if (rand() < 0.7) add(d(10 + Math.floor(rand() * 10)), 'income', pick(['inc-side-freelance', 'inc-side-resale']), won(80_000, 400_000, 10_000), 'transfer');
    add(d(days), 'income', 'inc-finance-interest', won(1_500, 4_000, 10), 'transfer', '예금 이자');

    // 고정비
    add(d(1), 'expense', 'exp-housing-rent', 650_000, 'transfer', '월세');
    add(d(15), 'expense', 'exp-housing-utility', won(70_000, 130_000), 'transfer', '전기·가스');
    add(d(20), 'expense', 'exp-housing-phone', 55_000, 'card', '휴대폰 요금');
    add(d(20), 'expense', 'exp-housing-internet', 33_000, 'card', '인터넷');
    add(d(5), 'expense', 'exp-culture-subscription', 17_000, 'card', '영상 스트리밍');
    add(d(10), 'expense', 'exp-culture-subscription', 14_900, 'card', '동영상 프리미엄');
    add(d(12), 'expense', 'exp-culture-subscription', 10_900, 'card', '음악 스트리밍');
    add(d(18), 'expense', 'exp-culture-subscription', 2_900, 'card', '클라우드 저장공간');
    add(d(25), 'expense', 'exp-finance-insurance', 120_000, 'transfer', '실손보험');
    add(d(27), 'expense', 'exp-finance-loan-interest', 85_000, 'transfer', '학자금 대출');

    // 매일 발생하는 변동비
    for (let day = 1; day <= days; day += 1) {
      const date = d(day);
      const dow = new Date(y, m - 1, day).getDay();
      const weekend = dow === 0 || dow === 6;
      // 이번 달은 카페·배달이 조금 더 잦게 (리포트 증감 확인용)
      const boost = mi === 2 ? 1.25 : 1;

      if (!weekend && rand() < 0.62 * boost) add(date, 'expense', 'exp-food-cafe', won(3_500, 6_800), pick(['easypay', 'debit']), pick(['아메리카노', '라떼', '디저트', '']));
      if (!weekend && rand() < 0.5) add(date, 'expense', 'exp-transport-transit', won(1_400, 2_800), 'card', '');
      if (rand() < 0.18 * boost) add(date, 'expense', 'exp-food-delivery', won(16_000, 32_000), 'easypay', pick(['치킨', '떡볶이', '피자', '한식', '']));
      if (rand() < 0.15) add(date, 'expense', 'exp-food-grocery', won(8_000, 65_000), pick(['debit', 'card']), pick(['마트', '편의점', '시장', '']));
      if (weekend && rand() < 0.45) add(date, 'expense', 'exp-food-dining', won(12_000, 48_000), 'card', pick(['점심', '저녁 약속', '']));
      if (rand() < 0.05) add(date, 'expense', 'exp-transport-taxi', won(6_000, 18_000), 'card', '');
      if (rand() < 0.06) add(date, 'expense', pick(['exp-living-daily', 'exp-fashion-clothes', 'exp-fashion-cosmetics', 'exp-living-kitchen']), won(9_000, 70_000), 'card', '');
      if (rand() < 0.04) add(date, 'expense', pick(['exp-health-pharmacy', 'exp-health-hospital', 'exp-edu-books', 'exp-culture-show', 'exp-events-gift']), won(5_000, 50_000), pick(['card', 'cash']), '');
    }
    if (mi === 1) add(d(14), 'expense', 'exp-culture-travel', 280_000, 'card', '주말 여행');
  }

  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out.map((t, i) => {
    const [yy, mm, dd] = t.date.split('-').map(Number);
    const createdAt = new Date(yy, mm - 1, dd, 9).getTime() + i * 60_000;
    return { id: `${SAMPLE_PREFIX}${createdAt}_${i}`, ...t, receiptThumb: null, createdAt };
  });
}

/** 대분야 목록이 비었을 때도 안전하게 쓸 수 있는 첫 대분야·소분야 */
export function defaultCategoryFor(type) {
  const last = lastUsedCategory(type);
  const lastCat = last && getCategory(last.categoryId);
  if (lastCat) {
    const sub = lastCat.subs.find((s) => s.id === last.subId && !s.hidden) ?? lastCat.subs.find((s) => !s.hidden);
    if (sub) return { categoryId: lastCat.id, subId: sub.id };
  }
  const cat = getCategories(type)[0];
  const sub = cat?.subs.find((s) => !s.hidden);
  return cat && sub ? { categoryId: cat.id, subId: sub.id } : { categoryId: '', subId: '' };
}
