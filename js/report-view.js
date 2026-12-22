// report-view.js — 리포트 탭 화면, 차트(Chart.js), 월말 리포트 팝업
// 계산은 report.js, 공통 UI 도구는 views.js를 쓴다.

import { getState, save } from './storage.js';
import { todayISO, currentMonth, addMonths, monthOf, dayOf } from './dates.js';
import * as report from './report.js';
import { el, formatWon, amountEl, balanceEl, monthLabel, openDialog, MINUS, registerStatsRenderer } from './views.js';
import { openConsulting, goalsBlock, myStrategiesCard } from './consulting-view.js';
import * as hh from './household.js';

// ---------------------------------------------------------------------------
// 색: 대분야마다 고정 슬롯(순위가 아니라 대분야를 따라감). 8개 슬롯 팔레트라
// 지출 대분야 11개 중 7개만 고유색, 나머지는 '그 외'(회색)로 묶는다.
// 도넛 조각도 이 슬롯 순서로 놓아 인접한 색끼리 색각이상 대비가 검증된 쌍이 되게 한다.
// ---------------------------------------------------------------------------
const SLOT_OF = {
  'exp-food': 1,
  'exp-housing': 2,
  'exp-transport': 3,
  'exp-culture': 4,
  'exp-living': 5,
  'exp-finance': 6,
  'exp-fashion': 7,
};
const OTHER_ID = '__other__';

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function colorFor(categoryId) {
  const slot = SLOT_OF[categoryId];
  return slot ? cssVar(`--series-${slot}`) : cssVar('--series-other');
}

const pct = (r, digits = 1) => `${(r * 100).toFixed(digits)}%`;
const signedPct = (r) => `${r > 0 ? '+' : r < 0 ? MINUS : ''}${(Math.abs(r) * 100).toFixed(1)}%`;

// ---------------------------------------------------------------------------
// 상태
// ---------------------------------------------------------------------------
const state = { month: null };
const charts = { donut: null, daily: null };

/** 리포트 탭에서 보여줄 달을 정한다(팝업·홈 배너에서 사용). */
export function setReportMonth(month) {
  state.month = month;
}

function destroyCharts() {
  for (const key of Object.keys(charts)) {
    charts[key]?.destroy();
    charts[key] = null;
  }
}

// ---------------------------------------------------------------------------
// 블록
// ---------------------------------------------------------------------------
function card(title, ...children) {
  return el('section', { class: 'card report-block' }, el('h3', { class: 'card-title' }, title), ...children);
}

function emptyNote(text) {
  return el('p', { class: 'empty-text' }, text);
}

function summaryBlock(s) {
  return card('요약',
    el('dl', { class: 'summary-grid' },
      el('div', {}, el('dt', {}, '총수입'), el('dd', {}, amountEl('income', s.income))),
      el('div', {}, el('dt', {}, '총지출'), el('dd', {}, amountEl('expense', s.expense))),
      el('div', {}, el('dt', {}, '잔액'), el('dd', {}, balanceEl(s.balance))),
      el('div', {}, el('dt', {}, '저축률'),
        el('dd', { class: 'stat' }, s.savingsRate === null ? '—' : signedPct(s.savingsRate).replace(/^\+/, '')))),
    s.savingsRate === null ? el('p', { class: 'card-desc' }, '수입 기록이 없어 저축률을 계산할 수 없어요.') : null);
}

/** 가구 구성별 지출: 공동 / 구성원별 개인 / 1인당 (구성원 2명 이상일 때) */
function householdBlock(month) {
  const state = getState();
  if (!hh.isMultiMember(state.settings)) return null;
  const b = hh.getHouseholdBreakdown(month, state.transactions, state.settings);
  const n = b.members.length;
  return card(`가구 구성별 지출 (${n}명)`,
    el('ul', { class: 'rank-list' },
      el('li', {}, el('span', { class: 'rank-name' }, '가구 공동', el('span', { class: 'rank-sub' }, `1인 몫 ${formatWon(Math.round(b.shared / n))}`)),
        amountEl('expense', b.shared)),
      b.members.map((m) => el('li', {},
        el('span', { class: 'rank-name' }, `${m.name} 개인`, el('span', { class: 'rank-sub' }, `공동 몫 포함 ${formatWon(Math.round(m.withShare))}`)),
        amountEl('expense', m.personal)))),
    el('p', { class: 'card-desc' }, `1인당 지출 ${formatWon(Math.round(b.perPerson))} (총지출 ÷ ${n}명)`));
}

function changeText(diff, rate) {
  if (diff === 0) return '변화 없음';
  const arrow = diff > 0 ? '▲' : '▼';
  const sign = diff > 0 ? '+' : MINUS;
  return `${arrow} ${sign}${formatWon(Math.abs(diff))}${rate === null ? '' : ` (${signedPct(rate)})`}`;
}

function comparisonBlock(c) {
  const prevLabel = `${Number(c.prevMonth.slice(5))}월`;
  let headline;
  if (c.previous === 0 && c.current === 0) headline = '두 달 모두 지출 기록이 없어요.';
  else if (c.previous === 0) headline = `${prevLabel} 지출 기록이 없어 비교할 수 없어요.`;
  else if (c.diff === 0) headline = `${prevLabel}과 지출이 같아요.`;
  else headline = `${prevLabel}보다 지출이 ${formatWon(Math.abs(c.diff))}(${signedPct(c.rate)}) ${c.diff > 0 ? '늘었어요' : '줄었어요'}.`;

  return card('전월 비교',
    el('p', { class: 'headline' },
      c.previous > 0 && c.diff !== 0
        ? el('span', { class: `trend ${c.diff > 0 ? 'trend-up' : 'trend-down'}`, 'aria-hidden': 'true' }, c.diff > 0 ? '▲' : '▼')
        : null,
      headline),
    c.categoryChanges.length
      ? el('ol', { class: 'rank-list' }, c.categoryChanges.map((x) => el('li', {},
        el('span', { class: 'rank-name' }, x.name),
        el('span', { class: `rank-value ${x.diff > 0 ? 'trend-up' : 'trend-down'}` }, changeText(x.diff, x.rate)))))
      : null,
    c.categoryChanges.length ? el('p', { class: 'card-desc' }, '대분야별 증감 상위 3개 (▲ 증가 · ▼ 감소)') : null,
    c.month === monthOf(todayISO())
      ? el('p', { class: 'card-desc' }, `이번 달은 오늘(${dayOf(todayISO())}일)까지의 기록이라, 지난달 전체와 비교하면 적게 보일 수 있어요.`)
      : null);
}

/** 도넛에 그릴 조각: 고정 슬롯 순서, 슬롯 없는 대분야는 '그 외'로 합침 */
function donutSlices(breakdown) {
  const slices = [];
  let other = null;
  for (const c of breakdown) {
    if (SLOT_OF[c.categoryId]) {
      slices.push({ id: c.categoryId, name: c.name, amount: c.amount, percent: c.percent });
    } else {
      other ??= { id: OTHER_ID, name: '그 외', amount: 0, percent: 0, members: [] };
      other.amount += c.amount;
      other.percent = Math.round((other.percent + c.percent) * 10) / 10;
      other.members.push(c.name);
    }
  }
  slices.sort((a, b) => SLOT_OF[a.id] - SLOT_OF[b.id]);
  if (other) slices.push(other);
  return slices;
}

function breakdownBlock(breakdown, total) {
  if (!breakdown.length) return card('대분야 비중', emptyNote('이 달에는 지출 기록이 없어요.'));

  const canvas = el('canvas', { role: 'img', 'aria-label': `대분야별 지출 비중 도넛 차트. 아래 목록에 같은 내용이 있어요.` });
  const chartBox = el('div', { class: 'donut-box' },
    canvas,
    el('div', { class: 'donut-center', 'aria-hidden': 'true' },
      el('span', { class: 'donut-center-label' }, '총지출'),
      el('span', { class: 'donut-center-value' }, formatWon(total))));

  // 표 대신 쓰는 범례 목록: 이름·비중·막대·금액(색만으로 구분하지 않음). 막대 길이는 가장 큰 대분야 기준.
  const max = Math.max(...breakdown.map((c) => c.amount));
  const wholePct = report.percentages(breakdown.map((c) => c.amount), 0); // 정수 %도 합이 정확히 100
  const legend = el('ul', { class: 'legend-list legend-bars' }, breakdown.map((c) => el('li', {},
    el('span', { class: 'legend-name' },
      el('span', { class: 'swatch', style: `background:${colorFor(c.categoryId)}`, 'aria-hidden': 'true' }),
      c.name, SLOT_OF[c.categoryId] ? null : el('span', { class: 'muted' }, ' (그 외)')),
    el('span', { class: 'legend-pct' }, `${wholePct[breakdown.indexOf(c)]}%`),
    el('span', { class: 'legend-bar', 'aria-hidden': 'true' },
      el('span', { style: `width:${Math.max(2, (c.amount / max) * 100)}%;background:${colorFor(c.categoryId)}` })),
    el('span', { class: 'legend-amount' }, formatWon(c.amount)))));

  const block = card('대분야 비중', chartBox, legend);
  queueMicrotask(() => drawDonut(canvas, donutSlices(breakdown), chartBox));
  return block;
}

function topFrequentBlock(list) {
  return card('잦은 지출 TOP 3',
    list.length
      ? el('ol', { class: 'rank-list rank-numbered' }, list.map((c, i) => el('li', {},
        el('span', { class: 'rank-no' }, String(i + 1)),
        el('span', { class: 'rank-name' }, c.name,
          c.topSub ? el('span', { class: 'rank-sub' }, `${c.topSub.name} ${c.topSub.count}건`) : null),
        el('span', { class: 'rank-value' }, el('strong', {}, `${c.count}건`), el('span', { class: 'rank-sub' }, formatWon(c.amount))))))
      : emptyNote('이 달에는 지출 기록이 없어요.'),
    list.length ? el('p', { class: 'card-desc' }, '건수 기준이에요. 건당 금액은 작아도 자주 쓰는 지출을 찾을 수 있어요.') : null);
}

function topAmountBlock(list) {
  return card('큰 지출 TOP 3',
    list.length
      ? el('ol', { class: 'rank-list rank-numbered' }, list.map((c, i) => el('li', {},
        el('span', { class: 'rank-no' }, String(i + 1)),
        el('span', { class: 'rank-name' }, c.name,
          c.topSub ? el('span', { class: 'rank-sub' }, `${c.topSub.name} ${formatWon(c.topSub.amount)}`) : null),
        el('span', { class: 'rank-value' }, el('strong', {}, formatWon(c.amount)), el('span', { class: 'rank-sub' }, `${c.percent.toFixed(1)}%`)))))
      : emptyNote('이 달에는 지출 기록이 없어요.'));
}

function dailyBlock(month, daily) {
  const total = daily.reduce((a, b) => a + b, 0);
  if (total === 0) return card('일별 추이', emptyNote('이 달에는 지출 기록이 없어요.'));

  const today = todayISO();
  // 이번 달은 오늘까지, 지난 달은 전체 날짜로 평균
  const elapsed = month === monthOf(today) ? dayOf(today) : month < monthOf(today) ? daily.length : 0;
  const maxAmount = Math.max(...daily);
  const maxDay = daily.indexOf(maxAmount) + 1;
  const m = Number(month.slice(5));

  const canvas = el('canvas', { role: 'img', 'aria-label': `${m}월 일별 지출 막대 차트. 아래 '표로 보기'에 같은 내용이 있어요.` });
  const table = el('details', { class: 'table-view' },
    el('summary', {}, '표로 보기'),
    el('table', {},
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, '날짜'), el('th', { scope: 'col' }, '지출'))),
      el('tbody', {}, daily.map((v, i) => (v > 0
        ? el('tr', {}, el('td', {}, `${m}월 ${i + 1}일`), el('td', {}, formatWon(v)))
        : null)))));

  const block = card('일별 추이',
    el('p', { class: 'card-desc stats-line' },
      elapsed ? `하루 평균 ${formatWon(Math.round(total / elapsed))}` : null,
      elapsed ? ' · ' : null,
      `가장 많이 쓴 날 ${m}월 ${maxDay}일 ${formatWon(maxAmount)}`),
    el('div', { class: 'bar-box' }, canvas),
    table);
  queueMicrotask(() => drawDaily(canvas, month, daily, table));
  return block;
}

// ---------------------------------------------------------------------------
// 차트 (Chart.js — index.html의 CDN <script>로 로드)
// ---------------------------------------------------------------------------
function chartAvailable(fallbackHost, tableView) {
  if (window.Chart) return true;
  if (fallbackHost && !fallbackHost.querySelector('.chart-fallback')) {
    fallbackHost.append(el('p', { class: 'chart-fallback' }, '차트를 불러오지 못했어요(인터넷 연결 확인). 목록과 표로 확인해 주세요.'));
  }
  if (tableView) tableView.open = true;
  return false;
}

function baseFont() {
  return { family: getComputedStyle(document.body).fontFamily, size: 12 };
}

function drawDonut(canvas, slices, box) {
  if (!canvas.isConnected) return;
  if (!chartAvailable(box)) { canvas.hidden = true; return; }
  charts.donut?.destroy();
  charts.donut = new window.Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: slices.map((s) => s.name),
      datasets: [{
        data: slices.map((s) => s.amount),
        backgroundColor: slices.map((s) => colorFor(s.id)),
        borderColor: cssVar('--color-surface'), // 조각 사이 2px 표면색 간격
        borderWidth: 2,
        hoverOffset: 4,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '64%',
      animation: { duration: 300 },
      plugins: {
        legend: { display: false }, // 아래 범례 목록이 대신함
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const s = slices[ctx.dataIndex];
              const base = ` ${formatWon(s.amount)} (${s.percent.toFixed(1)}%)`;
              return s.members ? [base, ` ${s.members.join(', ')}`] : base;
            },
          },
          bodyFont: baseFont(),
          titleFont: { ...baseFont(), weight: 'bold' },
        },
      },
    },
  });
}

function drawDaily(canvas, month, daily, tableView, store = charts, key = 'daily') {
  if (!canvas.isConnected) return;
  if (!chartAvailable(canvas.parentNode, tableView)) { canvas.hidden = true; return; }
  const m = Number(month.slice(5));
  const text2 = cssVar('--color-muted');
  const grid = cssVar('--color-border');
  const bar = cssVar('--series-bar');

  store[key]?.destroy();
  store[key] = new window.Chart(canvas, {
    type: 'bar',
    data: {
      labels: daily.map((_, i) => String(i + 1)),
      datasets: [{
        data: daily,
        backgroundColor: bar,
        hoverBackgroundColor: cssVar('--series-bar-hover'),
        borderRadius: { topLeft: 4, topRight: 4 },
        borderSkipped: 'bottom',
        barPercentage: 0.8,
        categoryPercentage: 0.9,
        minBarLength: 0,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 300 },
      interaction: { mode: 'index', intersect: false }, // 막대보다 넓은 히트 영역
      scales: {
        x: {
          grid: { display: false },
          border: { color: grid },
          ticks: { color: text2, font: baseFont(), maxRotation: 0, autoSkipPadding: 6 },
        },
        y: {
          beginAtZero: true,
          grid: { color: grid },
          border: { display: false },
          ticks: {
            color: text2,
            font: baseFont(),
            maxTicksLimit: 5,
            callback: (v) => (v >= 10000 ? `${(v / 10000).toLocaleString('ko-KR')}만` : v.toLocaleString('ko-KR')),
          },
        },
      },
      plugins: {
        legend: { display: false }, // 단일 계열
        tooltip: {
          displayColors: false,
          callbacks: {
            title: (items) => `${m}월 ${items[0].label}일`,
            label: (ctx) => `지출 ${formatWon(ctx.parsed.y)}`,
          },
          bodyFont: baseFont(),
          titleFont: { ...baseFont(), weight: 'bold' },
        },
      },
    },
  });
}

// ---------------------------------------------------------------------------
// 리포트 탭
// ---------------------------------------------------------------------------
export function renderReport() {
  const screen = document.getElementById('screen-report');
  if (!screen || screen.hidden) return; // 숨은 탭은 열 때 그린다(차트 크기 계산 때문)
  state.month ??= currentMonth();
  const month = state.month;
  const focusedId = screen.contains(document.activeElement) ? document.activeElement.id : null;

  destroyCharts();
  const r = report.getMonthlyReport(month);
  const go = (n) => { state.month = addMonths(state.month, n); renderReport(); };

  screen.replaceChildren(
    el('div', { class: 'month-nav' },
      el('button', { type: 'button', id: 'report-prev', class: 'icon-btn', 'aria-label': '이전 달', onclick: () => go(-1) }, '‹'),
      el('h2', { class: 'month-label', 'aria-live': 'polite' }, `${monthLabel(month)} 리포트`),
      el('button', { type: 'button', id: 'report-next', class: 'icon-btn', 'aria-label': '다음 달', onclick: () => go(1) }, '›')),
    summaryBlock(r.summary),
    ...[householdBlock(month)].filter(Boolean),
    ...[goalsBlock(month)].filter(Boolean),
    comparisonBlock(r.comparison),
    breakdownBlock(r.breakdown, r.summary.expense),
    topFrequentBlock(r.topFrequent),
    topAmountBlock(r.topAmount),
    dailyBlock(month, r.daily),
    ...[myStrategiesCard({ asOfMonth: month, context: 'report' })].filter(Boolean),
    el('section', { class: 'card report-actions' },
      el('h3', { class: 'card-title' }, '다음 단계'),
      el('p', { class: 'card-desc' }, '규칙에 따라 줄일 곳을 찾고, 모을 방법을 정해 보세요.'),
      el('div', { class: 'btn-row' },
        el('button', { type: 'button', id: 'btn-consult', class: 'btn btn-primary', onclick: () => openConsulting({ month }) }, '절감 컨설팅'),
        el('button', { type: 'button', id: 'btn-strategy', class: 'btn', onclick: () => openConsulting({ month, step: 'ask' }) }, '전략 추천'))));

  if (focusedId) document.getElementById(focusedId)?.focus();
}

// ---------------------------------------------------------------------------
// 월말 팝업
// ---------------------------------------------------------------------------
function markReportSeen(month) {
  const settings = getState().settings;
  if (settings.lastReportMonth && settings.lastReportMonth >= month) return;
  settings.lastReportMonth = month;
  save();
}

function openReportTab(month) {
  setReportMonth(month);
  if (location.hash === '#report') renderReport();
  else location.hash = '#report';
}

/**
 * 앱 실행 시 호출. 지난달 리포트를 아직 안 봤으면 요약 팝업을 띄우고, 닫으면 lastReportMonth를 갱신한다.
 * 지난달 기록이 하나도 없으면(첫 사용 등) 팝업 없이 본 것으로 처리한다.
 * @returns {Promise<string|null>} 띄운 달, 없으면 null
 */
export async function maybeShowMonthlyPopup() {
  const month = report.getPendingReportMonth(todayISO(), getState().settings.lastReportMonth);
  if (!month) return null;

  const s = report.getMonthlySummary(month);
  if (s.incomeCount + s.expenseCount === 0) {
    markReportSeen(month);
    return null;
  }

  const top = report.getTopFrequent(month);
  const m = Number(month.slice(5));
  const body = el('div', { class: 'popup-report' },
    el('dl', { class: 'summary-grid' },
      el('div', {}, el('dt', {}, '총수입'), el('dd', {}, amountEl('income', s.income))),
      el('div', {}, el('dt', {}, '총지출'), el('dd', {}, amountEl('expense', s.expense))),
      el('div', {}, el('dt', {}, '잔액'), el('dd', {}, balanceEl(s.balance))),
      el('div', {}, el('dt', {}, '저축률'), el('dd', { class: 'stat' }, s.savingsRate === null ? '—' : signedPct(s.savingsRate).replace(/^\+/, '')))),
    top.length
      ? [el('h3', { class: 'popup-subtitle' }, '자주 쓴 분야 TOP 3'),
        el('ol', { class: 'rank-list rank-numbered' }, top.map((c, i) => el('li', {},
          el('span', { class: 'rank-no' }, String(i + 1)),
          el('span', { class: 'rank-name' }, c.name, c.topSub ? el('span', { class: 'rank-sub' }, `${c.topSub.name} ${c.topSub.count}건`) : null),
          el('span', { class: 'rank-value' }, el('strong', {}, `${c.count}건`), el('span', { class: 'rank-sub' }, formatWon(c.amount))))))]
      : null,
    el('p', { class: 'popup-question' }, top.length
      ? `${top[0].name} 지출이 가장 잦았어요. 절감 컨설팅을 받아볼까요?`
      : '절감 컨설팅을 받아볼까요?'),
    el('button', {
      type: 'button', class: 'link-btn',
      onclick: (e) => e.currentTarget.closest('dialog').close('report'),
    }, `${m}월 리포트 자세히 보기 ›`));

  const result = await openDialog({
    title: `${m}월 리포트가 준비됐어요`,
    body,
    actions: [
      { label: '다음에', value: 'later' },
      { label: '절감 컨설팅 받기', value: 'consult', kind: 'primary' },
    ],
  });

  markReportSeen(month); // 어떤 방법으로 닫든 갱신
  if (result === 'report') openReportTab(month);
  if (result === 'consult') {
    openReportTab(month);
    openConsulting({ month });
  }
  return month;
}

// 홈 배너 등에서 리포트 탭을 특정 달로 열 때
window.addEventListener('budget:open-report', (e) => openReportTab(e.detail?.month ?? currentMonth()));

// ===========================================================================
// 달력 카드의 [통계] 보기 (홈·내역) — 그 달(내역 탭은 필터 적용) 일별 지출 차트 + 대분야 막대
// ===========================================================================
const calendarCharts = {};

function monthStatsView({ month, list, key }) {
  const m = Number(month.slice(5));
  const sum = list.reduce((a, t) => { a[t.type] += t.amount; return a; }, { income: 0, expense: 0 });
  const daily = report.getDailyExpenses(month, list);
  const today = todayISO();
  const elapsed = month === monthOf(today) ? dayOf(today) : month < monthOf(today) ? daily.length : 0;
  const breakdown = report.getCategoryBreakdown(month, list, getState().categories);

  if (!sum.income && !sum.expense) {
    calendarCharts[key]?.destroy();
    calendarCharts[key] = null;
    return el('p', { class: 'empty-text' }, `${m}월에는 ${list.length ? '' : '조건에 맞는 '}기록이 없어요.`);
  }

  const canvas = el('canvas', { role: 'img', 'aria-label': `${m}월 일별 지출 막대 차트. 아래 목록과 '표로 보기'에 같은 내용이 있어요.` });
  const table = el('details', { class: 'table-view' },
    el('summary', {}, '표로 보기'),
    el('table', {},
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, '날짜'), el('th', { scope: 'col' }, '지출'))),
      el('tbody', {}, daily.map((v, i) => (v > 0 ? el('tr', {}, el('td', {}, `${m}월 ${i + 1}일`), el('td', {}, formatWon(v))) : null)))));

  const max = Math.max(1, ...breakdown.map((c) => c.amount));
  const pcts = report.percentages(breakdown.map((c) => c.amount), 0);
  const top = breakdown.slice(0, 5);
  const rest = breakdown.slice(5).reduce((a, c) => a + c.amount, 0);

  const view = el('div', { class: 'cal-stats' },
    el('dl', { class: 'stats-kpis' },
      el('div', {}, el('dt', {}, '수입'), el('dd', {}, amountEl('income', sum.income))),
      el('div', {}, el('dt', {}, '지출'), el('dd', {}, amountEl('expense', sum.expense))),
      el('div', {}, el('dt', {}, '하루 평균 지출'), el('dd', { class: 'stat' }, elapsed ? formatWon(Math.round(sum.expense / elapsed)) : '—'))),
    sum.expense
      ? el('div', {},
        el('h3', { class: 'stats-sub' }, '일별 지출'),
        el('div', { class: 'bar-box bar-box-sm' }, canvas),
        table)
      : null,
    top.length
      ? el('div', {},
        el('h3', { class: 'stats-sub' }, '대분야별 지출'),
        el('ul', { class: 'legend-list legend-bars' }, [
          ...top.map((c, i) => el('li', {},
            el('span', { class: 'legend-name' },
              el('span', { class: 'swatch', style: `background:${colorFor(c.categoryId)}`, 'aria-hidden': 'true' }), c.name),
            el('span', { class: 'legend-pct' }, `${pcts[i]}%`),
            el('span', { class: 'legend-bar', 'aria-hidden': 'true' },
              el('span', { style: `width:${Math.max(2, (c.amount / max) * 100)}%;background:${colorFor(c.categoryId)}` })),
            el('span', { class: 'legend-amount' }, formatWon(c.amount)))),
          rest ? el('li', {}, el('span', { class: 'legend-name' }, `그 외 ${breakdown.length - 5}개`),
            el('span', { class: 'legend-pct' }, `${pcts.slice(5).reduce((a, b) => a + b, 0)}%`), el('span'), el('span', { class: 'legend-amount' }, formatWon(rest))) : null,
        ].filter(Boolean)))
      : null,
    el('button', { type: 'button', class: 'link-btn', onclick: () => openReportTab(month) }, `${m}월 리포트 자세히 보기 ›`));

  if (sum.expense) queueMicrotask(() => drawDaily(canvas, month, daily, table, calendarCharts, key));
  return view;
}

registerStatsRenderer(monthStatsView);
