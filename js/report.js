// report.js — 월별 집계 (화면과 분리된 계산 함수)
// 모든 함수는 transactions / categories를 인자로 받는다(생략하면 저장된 데이터).
// 입력을 바꾸지 않고 DOM을 쓰지 않으므로 tests.html에서 고정 데이터로 검증할 수 있다.

import { getState } from './storage.js';
import { addMonths, daysInMonth, dayOf, monthOf } from './dates.js';

const allTx = () => getState().transactions;
const allCats = () => getState().categories;

/** 그 달('YYYY-MM')의 거래 */
function inMonth(transactions, month) {
  const prefix = `${month}-`;
  return transactions.filter((t) => t.date.startsWith(prefix));
}

/**
 * 합이 정확히 100이 되도록 비율을 반올림한다(최대 잔여 방식).
 * @param {number[]} values
 * @param {number} [decimals=1]
 * @returns {number[]} 백분율
 */
export function percentages(values, decimals = 1) {
  const total = values.reduce((a, b) => a + b, 0);
  if (total <= 0) return values.map(() => 0);
  const unit = 10 ** decimals;
  const exact = values.map((v) => (v / total) * 100 * unit);
  const floored = exact.map(Math.floor);
  let rest = 100 * unit - floored.reduce((a, b) => a + b, 0);
  exact
    .map((v, i) => ({ i, frac: v - floored[i] }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
    .forEach(({ i }) => { if (rest > 0) { floored[i] += 1; rest -= 1; } });
  return floored.map((v) => v / unit);
}

// ---------------------------------------------------------------------------
// 요약
// ---------------------------------------------------------------------------
/**
 * @returns {{ month: string, income: number, expense: number, balance: number,
 *             savingsRate: number|null, incomeCount: number, expenseCount: number }}
 *   savingsRate = 잔액 ÷ 수입 (수입이 0이면 null)
 */
export function getMonthlySummary(month, transactions = allTx()) {
  let income = 0; let expense = 0; let incomeCount = 0; let expenseCount = 0;
  for (const t of inMonth(transactions, month)) {
    if (t.type === 'income') { income += t.amount; incomeCount += 1; } else { expense += t.amount; expenseCount += 1; }
  }
  const balance = income - expense;
  return { month, income, expense, balance, savingsRate: income > 0 ? balance / income : null, incomeCount, expenseCount };
}

// ---------------------------------------------------------------------------
// 대분야별 지출
// ---------------------------------------------------------------------------
/**
 * 대분야별 지출 금액·건수·비중. 금액 큰 순(같으면 대분야 기본 순서).
 * @returns {{ categoryId: string, name: string, amount: number, count: number,
 *             share: number, percent: number,
 *             subs: { subId: string, name: string, amount: number, count: number }[],
 *             topSub: object|null }[]}
 *   share는 0~1 비율, percent는 소수 첫째 자리까지이며 전체 합이 정확히 100.
 *   subs는 금액 큰 순, topSub는 금액 기준 상위 소분야.
 */
export function getCategoryBreakdown(month, transactions = allTx(), categories = allCats()) {
  const order = new Map(categories.map((c, i) => [c.id, i]));
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const subName = new Map(categories.flatMap((c) => c.subs.map((s) => [s.id, s.name])));

  const byCat = new Map();
  let total = 0;
  for (const t of inMonth(transactions, month)) {
    if (t.type !== 'expense') continue;
    total += t.amount;
    let c = byCat.get(t.categoryId);
    if (!c) {
      c = { categoryId: t.categoryId, name: catName.get(t.categoryId) ?? '알 수 없음', amount: 0, count: 0, subMap: new Map() };
      byCat.set(t.categoryId, c);
    }
    c.amount += t.amount;
    c.count += 1;
    let s = c.subMap.get(t.subId);
    if (!s) { s = { subId: t.subId, name: subName.get(t.subId) ?? '알 수 없음', amount: 0, count: 0 }; c.subMap.set(t.subId, s); }
    s.amount += t.amount;
    s.count += 1;
  }

  const rank = (id) => order.get(id) ?? Infinity;
  const list = [...byCat.values()]
    .sort((a, b) => b.amount - a.amount || rank(a.categoryId) - rank(b.categoryId))
    .map(({ subMap, ...c }) => {
      const subs = [...subMap.values()].sort((a, b) => b.amount - a.amount || b.count - a.count);
      return { ...c, share: total > 0 ? c.amount / total : 0, percent: 0, subs, topSub: subs[0] ?? null };
    });

  percentages(list.map((c) => c.amount)).forEach((p, i) => { list[i].percent = p; });
  return list;
}

/**
 * 잦은 지출 TOP N — 건수 기준(같으면 금액 큰 순). topSub는 그 대분야에서 건수가 가장 많은 소분야.
 * 커피처럼 건당 금액은 작아도 횟수가 많은 지출을 드러내기 위해 금액 순위와 따로 본다.
 */
export function getTopFrequent(month, transactions = allTx(), categories = allCats(), n = 3) {
  return getCategoryBreakdown(month, transactions, categories)
    .sort((a, b) => b.count - a.count || b.amount - a.amount)
    .slice(0, n)
    .map((c) => {
      const subsByCount = [...c.subs].sort((a, b) => b.count - a.count || b.amount - a.amount);
      return { ...c, subs: subsByCount, topSub: subsByCount[0] ?? null };
    });
}

/** 큰 지출 TOP N — 금액 기준 */
export function getTopAmount(month, transactions = allTx(), categories = allCats(), n = 3) {
  return getCategoryBreakdown(month, transactions, categories).slice(0, n);
}

// ---------------------------------------------------------------------------
// 전월 비교
// ---------------------------------------------------------------------------
/**
 * 총지출 증감과 대분야별 증감 상위 N개(증감액의 절댓값 큰 순, 변화 없는 대분야 제외).
 * rate는 전월 대비 비율(전월이 0이면 null).
 */
export function getMonthComparison(month, transactions = allTx(), categories = allCats(), n = 3) {
  const prevMonth = addMonths(month, -1);
  const current = getMonthlySummary(month, transactions).expense;
  const previous = getMonthlySummary(prevMonth, transactions).expense;

  const cur = new Map(getCategoryBreakdown(month, transactions, categories).map((c) => [c.categoryId, c]));
  const prev = new Map(getCategoryBreakdown(prevMonth, transactions, categories).map((c) => [c.categoryId, c]));
  const order = new Map(categories.map((c, i) => [c.id, i]));

  const changes = [...new Set([...cur.keys(), ...prev.keys()])]
    .map((id) => {
      const a = cur.get(id)?.amount ?? 0;
      const b = prev.get(id)?.amount ?? 0;
      return {
        categoryId: id,
        name: cur.get(id)?.name ?? prev.get(id)?.name ?? '알 수 없음',
        current: a,
        previous: b,
        diff: a - b,
        rate: b > 0 ? (a - b) / b : null,
      };
    })
    .filter((c) => c.diff !== 0)
    .sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff) || (order.get(x.categoryId) ?? Infinity) - (order.get(y.categoryId) ?? Infinity))
    .slice(0, n);

  return {
    month,
    prevMonth,
    current,
    previous,
    diff: current - previous,
    rate: previous > 0 ? (current - previous) / previous : null,
    categoryChanges: changes,
  };
}

// ---------------------------------------------------------------------------
// 일별 추이
// ---------------------------------------------------------------------------
/** 일별 지출 합계. 길이는 그 달의 날 수, [0]이 1일. */
export function getDailyExpenses(month, transactions = allTx()) {
  const daily = new Array(daysInMonth(month)).fill(0);
  for (const t of inMonth(transactions, month)) {
    if (t.type === 'expense') daily[dayOf(t.date) - 1] += t.amount;
  }
  return daily;
}

// ---------------------------------------------------------------------------
// 묶음
// ---------------------------------------------------------------------------
/** 리포트 화면에 필요한 값을 한 번에 계산한다. */
export function getMonthlyReport(month, transactions = allTx(), categories = allCats()) {
  return {
    month,
    summary: getMonthlySummary(month, transactions),
    breakdown: getCategoryBreakdown(month, transactions, categories),
    topFrequent: getTopFrequent(month, transactions, categories),
    topAmount: getTopAmount(month, transactions, categories),
    comparison: getMonthComparison(month, transactions, categories),
    daily: getDailyExpenses(month, transactions),
  };
}

// ---------------------------------------------------------------------------
// 리포트 트리거
// ---------------------------------------------------------------------------
/**
 * 아직 보지 않은 지난달 리포트가 있으면 그 달('YYYY-MM'), 없으면 null.
 * lastReportMonth가 지난달보다 이전(또는 없음)이면 지난달을 돌려준다.
 */
export function getPendingReportMonth(today, lastReportMonth) {
  const lastMonth = addMonths(monthOf(today), -1);
  if (lastReportMonth && lastReportMonth >= lastMonth) return null;
  return lastMonth;
}

/** 매월 25일~말일이면 true ("이번 달 미리보기" 배너) */
export function isPreviewPeriod(today) {
  return dayOf(today) >= 25;
}
