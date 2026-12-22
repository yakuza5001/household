// consulting.js — 절감 규칙(PRD F2), 분석 지표·전략 추천 점수(PRD F3), 목표·내 전략 저장
// 외부 AI/API 없이 PRD 표의 규칙을 그대로 코드로 옮긴다.
// 계산 함수는 ctx({ transactions, categories, settings, today, scope })를 받으며, 생략하면 저장된 데이터를 쓴다.
// scope: 'household'(가구 공동, 기본) 또는 구성원 id(개인) — 범위 계산은 household.js
// 화면 코드는 consulting-view.js에 있다.

import { getState, save } from './storage.js';
import { todayISO, monthOf, addMonths, daysInMonth } from './dates.js';
import { getMonthlySummary, getCategoryBreakdown } from './report.js';
import { HOUSEHOLD, normalizeScope, ruleTransactions, budgetTransactions, scopedEmergencyFund } from './household.js';

// ---------------------------------------------------------------------------
// 기준값 (PRD 표의 숫자 + 표에 없는 해석은 여기 한곳에서 조정)
// ---------------------------------------------------------------------------
export const MIN_DATA_DAYS = 14;              // "데이터가 2주 분량 미만이면"
export const MAX_CARDS = 3;                   // "최대 3장"
export const TOP_STRATEGIES = 5;
export const HIGH_INCOME_VOLATILITY = 0.3;    // "수입 변동성 큼" (PRD에 수치 없음 → (최대−최소)÷평균 30% 이상)
export const FEASIBLE_RATIO = 0.7;            // 필요 월 저축액 ≤ 평균 잔액×70% → 실현 가능, ≤100% → 빠듯함

export const SUB_SUBSCRIPTION = 'exp-culture-subscription';
export const SUB_DELIVERY = 'exp-food-delivery';
export const SUB_LOAN_INTEREST = 'exp-finance-loan-interest';
export const CAT_FOOD = 'exp-food';
export const FIXED_CATEGORIES = ['exp-housing', 'exp-finance']; // + 구독서비스 소분야
export const SALARY_CATEGORY = 'inc-salary';
export const TOTAL_GOAL = 'all'; // 대분야가 아닌 "총지출" 목표(적자 카드)

export const DISCLAIMER = '이 추천은 가계부 기록에 따른 일반 정보이며 금융 자문이 아닙니다. 특정 상품 가입 전에는 금융기관의 상품 설명을 확인하세요.';

const round100 = (n) => Math.round(n / 100) * 100;
const floor1000 = (n) => Math.max(0, Math.floor(n / 1000) * 1000);
const won = (n) => `${Math.round(n).toLocaleString('ko-KR')}원`;
const pct = (r) => `${Math.round(r * 100)}%`;

function ctxOf(ctx = {}) {
  const state = getState();
  return {
    transactions: ctx.transactions ?? state.transactions,
    categories: ctx.categories ?? state.categories,
    settings: ctx.settings ?? state.settings,
    today: ctx.today ?? todayISO(),
    scope: ctx.scope ?? HOUSEHOLD,
  };
}

/** 범위에 맞춘 ctx: rules = 절감 규칙용 거래, transactions = 수입·지출(예산)용 거래 */
function scoped(ctx) {
  const c = ctxOf(ctx);
  const scope = normalizeScope(c.scope, c.settings);
  return {
    ...c,
    scope,
    all: c.transactions,
    rules: ruleTransactions(c.transactions, scope, c.settings),
    transactions: budgetTransactions(c.transactions, scope, c.settings),
    settings: { ...c.settings, emergencyFund: scopedEmergencyFund(c.settings, scope) },
  };
}

function monthsBetween(a, b) {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

function daysBetween(a, b) {
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000);
}

const hasRecords = (transactions, month) => transactions.some((t) => t.date.startsWith(`${month}-`));

// ===========================================================================
// F2. 절감 컨설팅
// ===========================================================================
/**
 * 규칙이 읽을 한 달치 분석 데이터.
 * 데이터 분량 = 첫 기록일부터 그 달의 분석 끝(말일, 이번 달이면 오늘)까지의 일수.
 */
export function analyzeMonth(month, ctx) {
  const { all, rules, transactions: budget, categories, settings, today, scope } = scoped(ctx);
  const transactions = rules;
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const subInfo = new Map(categories.flatMap((c) => c.subs.map((s) => [s.id, { name: s.name, categoryId: c.id }])));

  const periodEnd = month === monthOf(today) ? today : `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
  const firstDate = all.reduce((min, t) => (min === null || t.date < min ? t.date : min), null);
  const dataDays = firstDate && firstDate <= periodEnd && month <= monthOf(today) ? daysBetween(firstDate, periodEnd) + 1 : 0;

  const expenses = transactions.filter((t) => t.type === 'expense' && t.date.startsWith(`${month}-`));
  const subStats = new Map();
  for (const t of expenses) {
    let s = subStats.get(t.subId);
    if (!s) {
      const info = subInfo.get(t.subId);
      s = { subId: t.subId, name: info?.name ?? '알 수 없음', categoryId: t.categoryId, count: 0, amount: 0, amounts: [] };
      subStats.set(t.subId, s);
    }
    s.count += 1;
    s.amount += t.amount;
    s.amounts.push(t.amount);
  }

  // 직전 3개월 중 기록이 있는 달만 평균에 넣는다(앱을 쓰기 전 달을 0원으로 치면 "급증"이 잘못 잡힘)
  const prevMonths = [1, 2, 3].map((n) => addMonths(month, -n)).filter((m) => hasRecords(transactions, m));
  const prevByCategory = new Map();
  for (const m of prevMonths) {
    for (const c of getCategoryBreakdown(m, transactions, categories)) {
      prevByCategory.set(c.categoryId, (prevByCategory.get(c.categoryId) ?? 0) + c.amount);
    }
  }

  const breakdown = getCategoryBreakdown(month, transactions, categories);
  return {
    month,
    today,
    scope,
    dataDays,
    enoughData: dataDays >= MIN_DATA_DAYS,
    summary: getMonthlySummary(month, budget),          // 적자 판단: 범위의 수입·지출
    ruleExpense: breakdown.reduce((a, c) => a + c.amount, 0), // 규칙 대상 지출 합계
    breakdown,
    subStats,
    prevMonthCount: prevMonths.length,
    prevAvgByCategory: new Map([...prevByCategory].map(([id, sum]) => [id, sum / prevMonths.length])),
    catName,
    settings,
  };
}

const catAmount = (d, id) => d.breakdown.find((c) => c.categoryId === id)?.amount ?? 0;
const nameOf = (d, id) => d.catName.get(id) ?? '알 수 없음';
const josa = (word, withBatchim, without) => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 !== 0 ? withBatchim : without;
};
const iGa = (w) => `${w}${josa(w, '이', '가')}`;
const eulReul = (w) => `${w}${josa(w, '을', '를')}`;

// 규칙마다 가장 절감 효과가 큰 대상 하나를 고른다.
function smallRepeatTarget(d) {
  return [...d.subStats.values()]
    .filter((s) => s.count >= 10 && s.amount / s.count <= 10_000)
    .sort((a, b) => b.amount - a.amount)[0] ?? null;
}

function overweightTarget(d) {
  return d.breakdown.filter((c) => c.share >= 0.3).sort((a, b) => b.share - a.share)[0] ?? null;
}

function surgeTarget(d) {
  if (d.prevMonthCount === 0) return null;
  return d.breakdown
    .map((c) => ({ ...c, avg: d.prevAvgByCategory.get(c.categoryId) ?? 0 }))
    .filter((c) => c.avg > 0 && c.amount >= c.avg * 1.3)
    .sort((a, b) => (b.amount - b.avg) - (a.amount - a.avg))[0] ?? null;
}

const OVERWEIGHT_TIPS = {
  'exp-food': '배달을 외식·장보기로 바꿔보세요.',
  'exp-housing': '통신 요금제와 관리비 항목을 점검해 보세요.',
  'exp-transport': '대중교통과 택시 비중을 조정해 보세요.',
  'exp-culture': '여가비 한도를 정하고 구독을 정리해 보세요.',
  'exp-fashion': '구매 전 하루 미뤄 보는 규칙을 써 보세요.',
  'exp-living': '생필품은 목록을 정해 한 번에 사 보세요.',
};

/**
 * 절감 규칙 (PRD F2 "절감 컨설팅 규칙" 표).
 * 규칙 추가: { id, title, check, message, saving, goal }를 이 배열에 넣으면 된다.
 *   check(d)   조건에 맞으면 true
 *   message(d) 카드 문장
 *   saving(d)  예상 절감액(원/월)
 *   goal(d)    [다음 달 목표로 설정] 시 저장할 { categoryId, limit } (categoryId 'all' = 총지출)
 */
export const RULES = [
  {
    id: 'small-repeat',
    title: '소액 반복',
    // 같은 소분야 월 10건 이상, 건당 평균 1만 원 이하
    check: (d) => smallRepeatTarget(d) !== null,
    message: (d) => {
      const s = smallRepeatTarget(d);
      return `${s.name}에 ${s.count}번, ${won(s.amount)}을 썼어요. 횟수를 절반(${Math.ceil(s.count / 2)}번)으로 줄여 보세요.`;
    },
    // 건수를 절반으로 줄였을 때 금액
    saving: (d) => round100(smallRepeatTarget(d).amount / 2),
    goal: (d) => {
      const s = smallRepeatTarget(d);
      return { categoryId: s.categoryId, limit: catAmount(d, s.categoryId) - round100(s.amount / 2) };
    },
  },
  {
    id: 'overweight',
    title: '비중 과다',
    // 한 대분야가 총지출의 30% 이상
    check: (d) => overweightTarget(d) !== null,
    message: (d) => {
      const c = overweightTarget(d);
      return `${iGa(c.name)} 지출의 ${pct(c.share)}예요. ${OVERWEIGHT_TIPS[c.categoryId] ?? '꼭 필요한 지출만 남겨 보세요.'}`;
    },
    // 해당 대분야를 25%로 맞췄을 때 차액
    saving: (d) => round100(overweightTarget(d).amount - d.ruleExpense * 0.25),
    goal: (d) => ({ categoryId: overweightTarget(d).categoryId, limit: round100(d.ruleExpense * 0.25) }),
  },
  {
    id: 'surge',
    title: '급증',
    // 대분야 지출이 직전 3개월 평균 대비 30% 이상 증가
    check: (d) => surgeTarget(d) !== null,
    message: (d) => {
      const c = surgeTarget(d);
      return `${iGa(c.name)} 평소보다 ${pct(c.amount / c.avg - 1)} 늘었어요. 직전 ${d.prevMonthCount}개월 평균은 ${won(c.avg)}이에요.`;
    },
    // 평균과의 차액
    saving: (d) => { const c = surgeTarget(d); return round100(c.amount - c.avg); },
    goal: (d) => { const c = surgeTarget(d); return { categoryId: c.categoryId, limit: round100(c.avg) }; },
  },
  {
    id: 'subscription',
    title: '구독 점검',
    // 구독서비스 소분야 3건 이상
    check: (d) => (d.subStats.get(SUB_SUBSCRIPTION)?.count ?? 0) >= 3,
    message: (d) => {
      const s = d.subStats.get(SUB_SUBSCRIPTION);
      return `구독이 ${s.count}개, 월 ${won(s.amount)}이에요. 최근 안 쓴 것을 정리해보세요.`;
    },
    // 가장 작은 구독 1개 해지 금액
    saving: (d) => Math.min(...d.subStats.get(SUB_SUBSCRIPTION).amounts),
    goal: (d) => {
      const s = d.subStats.get(SUB_SUBSCRIPTION);
      return { categoryId: s.categoryId, limit: catAmount(d, s.categoryId) - Math.min(...s.amounts) };
    },
  },
  {
    id: 'delivery',
    title: '배달 의존',
    // 배달 건수가 식비 건수의 40% 이상
    check: (d) => {
      const food = d.breakdown.find((c) => c.categoryId === CAT_FOOD)?.count ?? 0;
      const delivery = d.subStats.get(SUB_DELIVERY)?.count ?? 0;
      return food > 0 && delivery > 0 && delivery / food >= 0.4;
    },
    message: (d) => {
      const food = d.breakdown.find((c) => c.categoryId === CAT_FOOD).count;
      const s = d.subStats.get(SUB_DELIVERY);
      const ratio = s.count / food;
      return `배달이 식비 ${food}건 중 ${s.count}건으로 ${ratio >= 0.5 ? '절반이 넘어요' : `${pct(ratio)}예요`}. 배달을 30% 줄여 보세요.`;
    },
    // 배달 건수 30% 감소 시 금액
    saving: (d) => round100(d.subStats.get(SUB_DELIVERY).amount * 0.3),
    goal: (d) => ({ categoryId: CAT_FOOD, limit: catAmount(d, CAT_FOOD) - round100(d.subStats.get(SUB_DELIVERY).amount * 0.3) }),
  },
  {
    id: 'deficit',
    title: '적자',
    // 총지출이 총수입 초과
    check: (d) => d.summary.expense > d.summary.income,
    message: (d) => `${Number(d.month.slice(5))}월은 ${won(d.summary.expense - d.summary.income)} 적자예요.${d.scope === HOUSEHOLD ? '' : ' (공동 수입·지출은 인원 수로 나눈 몫 포함)'} 고정비부터 살펴보세요.`,
    // 적자 금액
    saving: (d) => Math.round(d.summary.expense - d.summary.income),
    goal: (d) => ({ categoryId: TOTAL_GOAL, limit: Math.round(d.summary.income) }),
  },
];

/**
 * 조건에 맞는 절감 카드를 예상 절감액 큰 순으로 최대 3장.
 * 데이터가 2주 분량 미만이면 카드 없이 안내 문구만.
 * @returns {{ enough: boolean, notice: string|null, cards: { id, title, message, saving, goal }[], data: object }}
 */
export function getSavingCards(month, ctx) {
  const d = analyzeMonth(month, ctx);
  if (!d.enoughData) {
    return { enough: false, notice: '기록이 더 쌓이면 정확한 분석을 드릴게요.', cards: [], data: d };
  }
  const cards = RULES
    .filter((r) => r.check(d))
    .map((r) => ({ id: r.id, title: r.title, message: r.message(d), saving: r.saving(d), goal: r.goal(d) }))
    .filter((c) => c.saving > 0)
    .sort((a, b) => b.saving - a.saving || RULES.findIndex((r) => r.id === a.id) - RULES.findIndex((r) => r.id === b.id))
    .slice(0, MAX_CARDS);
  return { enough: true, notice: null, cards, data: d };
}

// ===========================================================================
// 목표 (goals)
// ===========================================================================
const goalScope = (g) => g.scope || HOUSEHOLD;

/** 목표를 저장한다. 같은 달·같은 대분야·같은 범위 목표가 있으면 바꾼다. */
export function setGoal({ month, categoryId, limit, scope = HOUSEHOLD }) {
  const state = getState();
  const value = Math.max(0, Math.round(limit));
  const existing = state.goals.find((g) => g.month === month && g.categoryId === categoryId && goalScope(g) === scope);
  if (existing) existing.limit = value;
  else state.goals.push({ month, categoryId, limit: value, scope });
  return save();
}

export function removeGoal(month, categoryId, scope = HOUSEHOLD) {
  const state = getState();
  const before = state.goals.length;
  state.goals = state.goals.filter((g) => !(g.month === month && g.categoryId === categoryId && goalScope(g) === scope));
  return before !== state.goals.length ? save() : true;
}

export function findGoal(month, categoryId, ctx) {
  const goals = ctx?.goals ?? getState().goals;
  const scope = ctx?.scope ?? HOUSEHOLD;
  return goals.find((g) => g.month === month && g.categoryId === categoryId && goalScope(g) === scope) ?? null;
}

/**
 * 그 달 목표의 달성 여부. 진행 중인 달은 넘었으면 '미달성', 아니면 '진행 중'.
 * @returns {{ categoryId, name, limit, actual, status: 'achieved'|'missed'|'in-progress' }[]}
 */
export function getGoalResults(month, ctx = {}) {
  const base = ctxOf(ctx);
  const { categories, today } = base;
  const goals = (ctx.goals ?? getState().goals).filter((g) => g.month === month);
  const finished = month < monthOf(today);
  const cache = new Map();
  const totalsFor = (scope) => {
    if (!cache.has(scope)) {
      const c = scoped({ ...base, scope });
      cache.set(scope, {
        breakdown: getCategoryBreakdown(month, c.rules, categories),
        total: getMonthlySummary(month, c.transactions).expense,
        scope: c.scope,
      });
    }
    return cache.get(scope);
  };

  return goals.map((g) => {
    const { breakdown, total, scope } = totalsFor(goalScope(g));
    const actual = Math.round(g.categoryId === TOTAL_GOAL ? total : breakdown.find((c) => c.categoryId === g.categoryId)?.amount ?? 0);
    const name = g.categoryId === TOTAL_GOAL ? '총지출' : categories.find((c) => c.id === g.categoryId)?.name ?? '알 수 없음';
    let status = 'in-progress';
    if (actual > g.limit) status = 'missed';
    else if (finished) status = 'achieved';
    return { categoryId: g.categoryId, name, limit: g.limit, actual, status, scope };
  });
}

// ===========================================================================
// F3. 분석 지표
// ===========================================================================
/**
 * 전략 추천용 "최근 3개월" — 끝난 달 기준. endMonth가 이번 달(진행 중)이면 지난달까지로 본다.
 * 기록이 있는 달만 평균에 넣는다.
 */
export function recentMonths(endMonth, ctx) {
  const { all: transactions, today } = scoped(ctx);
  const end = endMonth >= monthOf(today) ? addMonths(monthOf(today), -1) : endMonth;
  return [2, 1, 0].map((n) => addMonths(end, -n)).filter((m) => hasRecords(transactions, m));
}

/**
 * PRD "분석 지표" 7개 (+ 전략 조건에 필요한 보조 지표).
 * @returns {{ months: string[], avgIncome, avgExpense, avgBalance, savingsRate: number|null,
 *   fixedCostRatio, incomeVolatility, emergencyMonths, hasLoanInterest,
 *   avgLoanInterest, hasSalary, subscriptionCount, hasOverweight, avgFixed, emergencyFund }}
 */
export function getIndicators(endMonth, ctx) {
  const c = scoped(ctx);
  const months = recentMonths(endMonth, ctx);
  const n = months.length || 1;
  const monthly = months.map((m) => getMonthlySummary(m, c.transactions));
  const inRange = c.transactions.filter((t) => t.type === 'expense' && months.includes(t.date.slice(0, 7)));

  const totalIncome = monthly.reduce((a, s) => a + s.income, 0);
  const totalExpense = monthly.reduce((a, s) => a + s.expense, 0);
  const avgIncome = totalIncome / n;
  const avgExpense = totalExpense / n;

  // 고정비 = 주거·통신 + 금융 + 구독서비스
  const fixedTotal = inRange
    .filter((t) => FIXED_CATEGORIES.includes(t.categoryId) || t.subId === SUB_SUBSCRIPTION)
    .reduce((a, t) => a + t.amount, 0);

  const incomes = monthly.map((s) => s.income);
  const loanTotal = inRange.filter((t) => t.subId === SUB_LOAN_INTEREST).reduce((a, t) => a + t.amount, 0);
  const fund = Number(c.settings?.emergencyFund) || 0;

  // 3개월 합계 기준으로 30% 이상인 대분야가 있는지
  const byCat = new Map();
  for (const t of inRange) byCat.set(t.categoryId, (byCat.get(t.categoryId) ?? 0) + t.amount);

  // 구독 건수: 가장 최근 달 기준
  const lastMonth = months[months.length - 1];
  const subscriptionCount = lastMonth
    ? inRange.filter((t) => t.subId === SUB_SUBSCRIPTION && t.date.startsWith(`${lastMonth}-`)).length
    : 0;

  return {
    months,
    avgIncome,
    avgExpense,
    avgBalance: avgIncome - avgExpense,
    savingsRate: avgIncome > 0 ? (avgIncome - avgExpense) / avgIncome : null,
    fixedCostRatio: totalExpense > 0 ? fixedTotal / totalExpense : 0,
    incomeVolatility: avgIncome > 0 && months.length > 1 ? (Math.max(...incomes) - Math.min(...incomes)) / avgIncome : 0,
    emergencyMonths: fund > 0 ? (avgExpense > 0 ? fund / avgExpense : Infinity) : 0,
    hasLoanInterest: loanTotal > 0,
    avgLoanInterest: loanTotal / n,
    hasSalary: c.transactions.some((t) => t.type === 'income' && t.categoryId === SALARY_CATEGORY && months.includes(t.date.slice(0, 7))),
    subscriptionCount,
    hasOverweight: totalExpense > 0 && [...byCat.values()].some((v) => v / totalExpense >= 0.3),
    avgFixed: fixedTotal / n,
    emergencyFund: fund,
  };
}

// ===========================================================================
// F3. 전략 풀과 추천
// ===========================================================================
const rate = (r) => (r === null ? '0%' : `${Math.round(r * 100)}%`);
const monthsText = (m) => (m === Infinity ? '충분' : `${m.toFixed(1)}개월치`);
const surplus = (i) => Math.max(0, i.avgBalance);

/**
 * 전략 8개 (PRD "전략 풀과 추천 조건" 표 순서 그대로).
 *   conditions: [{ label, test(i) }], mode: 'all'(모두 만족) | 'any'(하나라도)
 *   intensity(i): 0~1, 조건을 얼마나 강하게 만족하는지(같은 점수일 때 순서)
 *   monthly(i): 월 실천 금액, reason(i, matched): 내 데이터 기반 한 문장, detail: 앱이 보여주는 내용
 * 특정 금융사·상품명·금리·수익률·세액공제 한도는 쓰지 않는다.
 */
export const STRATEGIES = [
  {
    id: 'emergency-fund',
    name: '비상금 만들기',
    mode: 'any',
    conditions: [
      { label: '비상금 3개월 미만', test: (i) => i.emergencyMonths < 3 },
      { label: '수입 변동성 큼', test: (i) => i.incomeVolatility >= HIGH_INCOME_VOLATILITY },
    ],
    intensity: (i) => Math.max(0, 1 - Math.min(i.emergencyMonths, 3) / 3),
    monthly: (i) => {
      const target = i.avgExpense * (i.emergencyMonths < 3 ? 3 : 6);
      return floor1000(Math.max(0, target - i.emergencyFund) / 12);
    },
    reason: (i, matched) => {
      if (matched && i.incomeVolatility >= HIGH_INCOME_VOLATILITY && i.emergencyMonths >= 3) return `달마다 수입 차이가 평균의 ${rate(i.incomeVolatility)}라 비상금을 넉넉히 두는 게 먼저예요.`;
      if (i.emergencyFund <= 0) return '설정에 적은 비상금이 없어 월 지출 3개월치부터 모으길 권해요.';
      return `비상금이 월 지출의 ${monthsText(i.emergencyMonths)}예요. ${i.emergencyMonths < 3 ? '3개월치까지 채워 보세요.' : '6개월치까지 늘리면 더 든든해요.'}`;
    },
    detail: '월평균 지출의 3~6개월치를 목표로, 입출금이 자유로운 통장에 따로 모아요. 갑작스러운 지출이 생겨도 저축을 깨지 않게 해 줘요.',
  },
  {
    id: 'loan-first',
    name: '고금리 대출 먼저 갚기',
    mode: 'all',
    conditions: [{ label: '대출이자 지출 있음', test: (i) => i.hasLoanInterest }],
    intensity: (i) => Math.min(1, i.avgIncome > 0 ? i.avgLoanInterest / i.avgIncome * 10 : 0),
    monthly: (i) => floor1000(surplus(i) * 0.5),
    reason: (i, matched) => (matched
      ? `대출이자로 월 평균 ${won(i.avgLoanInterest)}을 내고 있어 상환을 먼저 권해요.`
      : '지금은 대출이자 지출이 없어요. 대출이 생기면 금리가 높은 것부터 갚아요.'),
    detail: '매달 남는 돈의 일부를 금리가 가장 높은 대출 상환에 먼저 배정해요. 이자 부담이 줄면 다음 저축이 쉬워져요.',
  },
  {
    id: 'pay-yourself-first',
    name: '선저축 후지출(자동이체)',
    mode: 'all',
    conditions: [{ label: '저축률 20% 미만', test: (i) => i.savingsRate === null || i.savingsRate < 0.2 }],
    intensity: (i) => Math.max(0, Math.min(1, (0.2 - (i.savingsRate ?? 0)) / 0.2)),
    monthly: (i) => floor1000(i.avgIncome * 0.2),
    reason: (i, matched) => (matched
      ? `저축률이 ${rate(i.savingsRate)}라 자동이체부터 권해요.`
      : `저축률 ${rate(i.savingsRate)}를 유지하도록 월급 다음 날 자동이체를 걸어 두세요.`),
    detail: '월급일 다음 날 저축 계좌로 자동이체를 걸어 두고, 남은 돈으로 생활해요. 수입의 5분의 1을 기준으로 제안해요.',
  },
  {
    id: 'budget-50-30-20',
    name: '50/30/20 예산 나누기',
    mode: 'any',
    conditions: [
      { label: '고정비 비율 50% 초과', test: (i) => i.fixedCostRatio > 0.5 },
      { label: '비중 과다 대분야 있음', test: (i) => i.hasOverweight },
    ],
    intensity: (i) => Math.max(0, Math.min(1, (i.fixedCostRatio - 0.3) / 0.4)),
    monthly: (i) => floor1000(i.avgIncome * 0.2),
    reason: (i, matched) => (matched
      ? `고정비가 지출의 ${rate(i.fixedCostRatio)}예요. 필수·선택·저축으로 나눠 비교해 봐요.`
      : `고정비 비율 ${rate(i.fixedCostRatio)}로 균형이 괜찮아요. 기준을 알아 두면 점검이 쉬워요.`),
    detail: '수입을 필수 50 · 선택 30 · 저축 20으로 나눠, 지금 내 지출 비중과 비교해 봐요.',
  },
  {
    id: 'goal-savings',
    name: '목표별 적금 나누기',
    mode: 'all',
    conditions: [
      { label: '저축률 10% 이상', test: (i) => (i.savingsRate ?? 0) >= 0.1 },
      { label: '비상금 확보됨', test: (i) => i.emergencyMonths >= 3 },
    ],
    intensity: (i) => Math.min(1, (i.savingsRate ?? 0) / 0.4),
    monthly: (i) => floor1000(surplus(i) * 0.5),
    reason: (i, matched) => (matched
      ? `저축률 ${rate(i.savingsRate)}에 비상금도 ${monthsText(i.emergencyMonths)}라 목표별로 나눠 모을 수 있어요.`
      : '비상금과 저축 습관이 자리 잡으면 여행·이사처럼 목표별로 나눠 모아요.'),
    detail: '여행·이사·교육처럼 목표마다 기간과 월 납입액을 정해 따로 모아요. 목표가 보이면 중간에 깨지 않기 쉬워요.',
  },
  {
    id: 'tax-advantaged',
    name: '세제혜택 계좌 활용',
    mode: 'all',
    conditions: [
      { label: '근로소득 있음', test: (i) => i.hasSalary },
      { label: '저축률 15% 이상', test: (i) => (i.savingsRate ?? 0) >= 0.15 },
    ],
    intensity: (i) => Math.min(1, (i.savingsRate ?? 0) / 0.4),
    monthly: (i) => floor1000(surplus(i) * 0.3),
    reason: (i, matched) => (matched
      ? `근로소득이 있고 저축률이 ${rate(i.savingsRate)}라 세금 혜택이 있는 계좌를 알아볼 만해요.`
      : '저축 여력이 생기면 세금 혜택이 있는 계좌도 알아보세요.'),
    detail: '연금저축·ISA처럼 세금 혜택이 있는 계좌가 있어요. 가입 조건과 혜택은 자주 바뀌니 금융기관 상품 설명과 국세청 안내에서 확인하세요.',
  },
  {
    id: 'dca-investing',
    name: '적립식 분산투자',
    mode: 'all',
    conditions: [
      { label: '비상금 3개월 이상', test: (i) => i.emergencyMonths >= 3 },
      { label: '저축률 20% 이상', test: (i) => (i.savingsRate ?? 0) >= 0.2 },
      { label: '대출이자 없음', test: (i) => !i.hasLoanInterest },
    ],
    intensity: (i) => Math.min(1, (i.savingsRate ?? 0) / 0.5),
    monthly: (i) => floor1000(surplus(i) * 0.3),
    reason: (i, matched) => (matched
      ? `비상금 ${monthsText(i.emergencyMonths)}, 저축률 ${rate(i.savingsRate)}, 대출이자 없음 — 장기 적립을 고려할 수 있어요.`
      : '비상금과 대출 정리가 먼저예요. 그다음 장기 적립을 고려해요.'),
    detail: '매달 일정액을 여러 자산에 나눠 넣어 사는 시점을 분산하는 방식이에요. 투자는 원금 손실이 생길 수 있어요.',
  },
  {
    id: 'fixed-cost-diet',
    name: '고정비 다이어트',
    mode: 'any',
    conditions: [
      { label: '고정비 비율 40% 이상', test: (i) => i.fixedCostRatio >= 0.4 },
      { label: '구독 3건 이상', test: (i) => i.subscriptionCount >= 3 },
    ],
    intensity: (i) => Math.max(0, Math.min(1, (i.fixedCostRatio - 0.2) / 0.4)),
    monthly: (i) => floor1000(i.avgFixed * 0.1),
    reason: (i, matched) => (matched
      ? `고정비 비율이 ${rate(i.fixedCostRatio)}${i.subscriptionCount ? `, 구독이 ${i.subscriptionCount}건` : ''}이에요. 요금제·구독·보험을 점검해 봐요.`
      : `고정비 비율 ${rate(i.fixedCostRatio)}예요. 1년에 한 번은 요금제와 구독을 점검해요.`),
    detail: '통신 요금제, 구독 서비스, 보험 보장 내용을 체크리스트로 점검해요. 한 번 줄이면 매달 효과가 이어져요. (월 실천 금액은 고정비를 10분의 1 줄이는 목표예요.)',
  },
];

/**
 * 전략 점수 = 만족한 조건 수 + 강도(0~1). 조건을 충족한 전략을 점수 순으로,
 * 5개가 안 되면 충족하지 않은 전략을 표 순서로 채운다.
 * @returns {{ id, name, matched, score, reason, monthly, total12, detail, matchedConditions: string[] }[]}
 */
export function recommendStrategies(indicators, n = TOP_STRATEGIES) {
  const scored = STRATEGIES.map((s, index) => {
    const results = s.conditions.map((c) => ({ label: c.label, ok: !!c.test(indicators) }));
    const okCount = results.filter((r) => r.ok).length;
    const matched = s.mode === 'all' ? okCount === results.length : okCount > 0;
    const monthly = s.monthly(indicators);
    return {
      id: s.id,
      name: s.name,
      index,
      matched,
      score: matched ? okCount + s.intensity(indicators) : 0,
      matchedConditions: results.filter((r) => r.ok).map((r) => r.label),
      reason: s.reason(indicators, matched),
      monthly,
      total12: monthly * 12, // 이자·수익 미반영 원금 기준
      detail: s.detail,
    };
  });

  const matched = scored.filter((s) => s.matched).sort((a, b) => b.score - a.score || a.index - b.index);
  const rest = scored.filter((s) => !s.matched).sort((a, b) => a.index - b.index);
  return [...matched, ...rest].slice(0, n);
}

/**
 * 사용자가 직접 정한 전략의 실현 가능성. 필요한 월 저축액과 최근 3개월 평균 잔액을 비교.
 * @returns {{ monthly, avgBalance, level: 'feasible'|'tight'|'hard', shortfall }}
 */
export function evaluateCustomStrategy({ target, months }, indicators) {
  const monthly = Math.ceil(target / months);
  const avg = indicators.avgBalance;
  let level = 'hard';
  if (avg > 0 && monthly <= avg * FEASIBLE_RATIO) level = 'feasible';
  else if (avg > 0 && monthly <= avg) level = 'tight';
  return { monthly, avgBalance: avg, level, shortfall: Math.max(0, monthly - Math.max(0, avg)) };
}

// ===========================================================================
// 내 전략 (strategies)
// ===========================================================================
export class StrategyError extends Error {
  constructor(field, message) { super(message); this.field = field; this.name = 'StrategyError'; }
}

/**
 * @param {{ name: string, target: number, months: number, startMonth?: string, monthly?: number, key?: string }} input
 *   key: 추천 전략 id(직접 정한 전략은 'custom')
 */
export function addStrategy(input) {
  const name = String(input.name ?? '').trim();
  if (!name || [...name].length > 30) throw new StrategyError('name', '전략 이름을 1~30자로 입력해 주세요.');
  const target = Number(input.target);
  if (!Number.isSafeInteger(target) || target < 1) throw new StrategyError('target', '목표 금액을 1원 이상 입력해 주세요.');
  const months = Number(input.months);
  if (!Number.isInteger(months) || months < 1 || months > 120) throw new StrategyError('months', '기간은 1~120개월로 입력해 주세요.');

  const state = getState();
  const ids = new Set(state.strategies.map((s) => s.id));
  let id = `s_${Date.now()}`;
  for (let k = 1; ids.has(id); k += 1) id = `s_${Date.now()}_${k}`;

  const strategy = {
    id,
    name,
    target,
    months,
    startMonth: input.startMonth ?? monthOf(todayISO()),
    monthly: Number.isFinite(input.monthly) ? Math.round(input.monthly) : Math.ceil(target / months),
    key: input.key ?? 'custom',
    scope: input.scope ?? HOUSEHOLD,
  };
  state.strategies.push(strategy);
  if (!save()) throw new StrategyError(null, '저장하지 못했어요.');
  return strategy;
}

export function removeStrategy(id) {
  const state = getState();
  const before = state.strategies.length;
  state.strategies = state.strategies.filter((s) => s.id !== id);
  return before !== state.strategies.length ? save() : true;
}

export function hasStrategyKey(key, scope = HOUSEHOLD) {
  return getState().strategies.some((s) => s.key === key && key !== 'custom' && (s.scope || HOUSEHOLD) === scope);
}

/**
 * 진행률 = 시작 달부터 asOfMonth까지의 누적 잔액(수입−지출) ÷ 목표 금액.
 * (예금 입금을 따로 기록하지 않으므로 잔액을 모인 돈으로 본다.)
 */
export function getStrategyProgress(strategy, asOfMonth, ctx) {
  const { transactions } = scoped({ ...ctx, scope: strategy.scope || HOUSEHOLD });
  const elapsed = Math.max(0, Math.min(strategy.months, monthsBetween(strategy.startMonth, asOfMonth) + 1));
  let saved = 0;
  for (let k = 0; k < elapsed; k += 1) saved += getMonthlySummary(addMonths(strategy.startMonth, k), transactions).balance;
  saved = Math.max(0, saved);
  return {
    elapsed,
    months: strategy.months,
    saved,
    target: strategy.target,
    ratio: Math.min(1, saved / strategy.target),
    expected: Math.min(strategy.target, (strategy.monthly ?? Math.ceil(strategy.target / strategy.months)) * elapsed),
    started: asOfMonth >= strategy.startMonth,
  };
}

// ===========================================================================
// 설정: 비상금
// ===========================================================================
export function setEmergencyFund(amount) {
  const value = Number(amount);
  if (!Number.isSafeInteger(value) || value < 0) throw new StrategyError('emergencyFund', '비상금은 0원 이상의 정수로 입력해 주세요.');
  getState().settings.emergencyFund = value;
  if (!save()) throw new StrategyError(null, '저장하지 못했어요.');
  return value;
}
