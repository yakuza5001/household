// views.js — 화면 렌더링(홈·내역·설정)과 거래 입력 모달, 공통 UI 도구
// 데이터 변경은 categories.js / transactions.js 함수로만 하고, 이 파일은 DOM만 다룬다.

import * as storage from './storage.js';
import * as cat from './categories.js';
import * as tx from './transactions.js';
import * as report from './report.js';
import * as hh from './household.js';
import * as calc from './calculator.js';
import { daysInMonth, buildMonthGrid, monthOf } from './dates.js';

// ===========================================================================
// 공통 도구
// ===========================================================================
/** el('button', { class: 'btn', onclick }, '텍스트', childNode) */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'value') node.value = value;
    else if (typeof value === 'boolean') {
      if (key in node) node[key] = value; else node.setAttribute(key, ''); // novalidate 등
    }
    else node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

export const MINUS = '\u2212'; // − (지출 표시용 마이너스 기호)
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export function formatWon(amount) {
  return `${amount.toLocaleString('ko-KR')}원`;
}

/** 수입은 +, 지출은 − 기호를 색과 함께 표시(색만으로 구분하지 않음). */
export function amountEl(type, amount, extraClass = '') {
  const sign = !amount ? '' : type === 'income' ? '+' : MINUS; // 0원엔 기호 없음
  const label = type === 'income' ? '수입' : '지출';
  return el('span', { class: `amount amount-${type} ${extraClass}`, 'aria-label': `${label} ${formatWon(amount)}` },
    `${sign}${formatWon(amount)}`);
}

/** 잔액처럼 부호가 값에 따라 바뀌는 금액 */
export function balanceEl(value, extraClass = '') {
  const positive = value >= 0;
  return el('span', {
    class: `amount ${positive ? 'amount-income' : 'amount-expense'} ${extraClass}`,
    'aria-label': `${!value ? '잔액' : positive ? '흑자' : '적자'} ${formatWon(Math.abs(value))}`,
  }, `${!value ? '' : positive ? '+' : MINUS}${formatWon(Math.abs(value))}`); // 0원엔 기호 없음
}

export function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return `${y}년 ${m}월`;
}

export function dateLabel(date) {
  const [y, m, d] = date.split('-').map(Number);
  return `${m}월 ${d}일 (${WEEKDAYS[new Date(y, m - 1, d).getDay()]})`;
}

/** 달력 칸용 짧은 금액: 4,500 / 12.5만 / 125만 / 1.2억 */
export function compactWon(n) {
  const v = Math.round(n);
  if (v < 10_000) return v.toLocaleString('ko-KR');
  if (v < 100_000_000) {
    const man = v / 10_000;
    return `${man < 100 ? (Math.round(man * 10) / 10).toString() : Math.round(man).toLocaleString('ko-KR')}만`;
  }
  return `${(Math.round(v / 10_000_000) / 10).toString()}억`;
}

/**
 * 월 달력. 날짜 칸마다 그날 수입·지출 합계, 누르면 onSelect(date).
 * @param {{ month: string, list: object[], selected?: string|null, onSelect: (date: string) => void, compact?: boolean, idPrefix?: string }} opts
 */
export function calendarGrid({ month, list, selected = null, onSelect, compact = false, idPrefix = 'cal' }) {
  const byDate = new Map();
  for (const t of list) {
    const d = byDate.get(t.date) ?? { income: 0, expense: 0 };
    d[t.type] += t.amount;
    byDate.set(t.date, d);
  }
  const today = tx.todayISO();
  const head = el('div', { class: 'cal-row cal-head', 'aria-hidden': 'true' },
    WEEKDAYS.map((w, i) => el('span', { class: `cal-wd ${i === 0 ? 'is-sun' : i === 6 ? 'is-sat' : ''}` }, w)));
  const weeks = buildMonthGrid(month).map((week) => el('div', { class: 'cal-row' }, week.map((date, i) => {
    if (!date) return el('span', { class: 'cal-cell cal-empty', 'aria-hidden': 'true' });
    const sum = byDate.get(date);
    const day = Number(date.slice(8));
    const label = `${dateLabel(date)}${sum?.income ? `, 수입 ${formatWon(sum.income)}` : ''}${sum?.expense ? `, 지출 ${formatWon(sum.expense)}` : ''}${!sum ? ', 기록 없음' : ''}`;
    return el('button', {
      type: 'button', id: `${idPrefix}-${date}`,
      class: `cal-cell ${date === today ? 'is-today' : ''} ${date === selected ? 'is-selected' : ''} ${i === 0 ? 'is-sun' : i === 6 ? 'is-sat' : ''}`,
      'aria-pressed': String(date === selected), 'aria-label': label,
      onclick: () => onSelect(date),
    },
    el('span', { class: 'cal-day' }, String(day)),
    sum?.income ? el('span', { class: 'cal-amt amount-income' }, `+${compactWon(sum.income)}`) : null,
    sum?.expense ? el('span', { class: 'cal-amt amount-expense' }, `${MINUS}${compactWon(sum.expense)}`) : null);
  })));
  return el('div', { class: `calendar ${compact ? 'calendar-compact' : ''}`, role: 'group', 'aria-label': `${monthLabel(month)} 달력` }, head, weeks);
}

// ---------------------------------------------------------------------------
// 달력 카드: [달력 | 통계] 전환. 통계 화면은 report-view.js가 등록한다(차트 코드가 그쪽에 있음).
// ---------------------------------------------------------------------------
let statsRenderer = null;
/** @param {(opts: { month: string, list: object[], key: string }) => Node} fn */
export function registerStatsRenderer(fn) { statsRenderer = fn; }

const calendarMode = { home: 'calendar', history: 'calendar' };

/**
 * @param {{ key: 'home'|'history', month: string, list: object[], title?: Node|string|null, link?: Node|null,
 *           calendar: () => Node, note?: string|null, className?: string }} opts
 */
function calendarCard({ key, month, list, title = null, link = null, calendar, note = null, className = '' }) {
  const mode = calendarMode[key];
  const toggle = el('div', { class: 'segmented mini-toggle', role: 'radiogroup', 'aria-label': '달력 보기 방식' },
    [['calendar', '달력'], ['stats', '📊 통계']].map(([v, text]) => el('label', { class: 'segment' },
      el('input', {
        type: 'radio', name: `${key}-cal-mode`, id: `${key}-cal-mode-${v}`, value: v, checked: mode === v,
        onchange: () => { calendarMode[key] = v; renderScreen(key === 'home' ? 'home' : 'transactions'); },
      }),
      el('span', {}, text))));
  const body = mode === 'stats' && statsRenderer
    ? statsRenderer({ month, list, key })
    : calendar();
  return el('section', { class: `card cal-card ${className}` },
    el('div', { class: 'card-head cal-card-head' },
      title ? el('h2', { class: 'card-title' }, title) : null,
      toggle,
      link),
    body,
    mode === 'calendar' && note ? el('p', { class: 'card-desc' }, note) : null);
}

// ---------------------------------------------------------------------------
// 계산기 (달력 아래). 상태는 화면을 다시 그려도 유지한다.
// ---------------------------------------------------------------------------
let calcState = calc.createCalculator();
const CALC_KEYS = [
  ['C', '⌫', '%', '÷'],
  ['7', '8', '9', '×'],
  ['4', '5', '6', '−'],
  ['1', '2', '3', '+'],
  ['00', '0', '.', '='],
];
const CALC_LABELS = { 'C': '모두 지우기', '⌫': '한 글자 지우기', '%': '퍼센트', '÷': '나누기', '×': '곱하기', '−': '빼기', '+': '더하기', '=': '계산', '.': '소수점' };
const KEY_MAP = { '/': '÷', '*': '×', '-': '−', '+': '+', Enter: '=', '=': '=', Backspace: '⌫', Escape: 'C', Delete: 'C', '.': '.', '%': '%' };
// 숫자패드는 물리 키(code)로 읽는다 → NumLock이 꺼져 있어도 숫자로 입력
const NUMPAD_MAP = {
  NumpadAdd: '+', NumpadSubtract: '−', NumpadMultiply: '×', NumpadDivide: '÷',
  NumpadDecimal: '.', NumpadComma: '.', NumpadEnter: '=', NumpadEqual: '=',
};

/** 키보드 이벤트 → 계산기 키 (해당 없으면 null) */
export function calcKeyFromEvent(e) {
  if (e.code?.startsWith('Numpad')) {
    const digit = e.code.match(/^Numpad(\d)$/);
    if (digit) return digit[1];
    if (NUMPAD_MAP[e.code]) return NUMPAD_MAP[e.code];
  }
  if (/^\d$/.test(e.key)) return e.key;
  return KEY_MAP[e.key] ?? null;
}

/** 지금 화면에 보이는 계산기: { tap, flash, root } */
const calculators = {};

function calculatorCard({ collapsible = false } = {}) {
  const exprOut = el('div', { class: 'calc-expr', 'aria-hidden': 'true' });
  const resultOut = el('output', { class: 'calc-result', 'aria-live': 'polite', 'aria-label': '계산 결과' });
  const useExpense = el('button', { type: 'button', class: 'btn btn-small', onclick: () => useAmount('expense') }, `${MINUS} 지출로 입력`);
  const useIncome = el('button', { type: 'button', class: 'btn btn-small', onclick: () => useAmount('income') }, '+ 수입으로 입력');

  const paint = () => {
    exprOut.textContent = calcState.expr ? calc.formatExpr(calcState.expr) : '0';
    resultOut.textContent = calcState.error
      ?? (calcState.result !== null && !calcState.justEvaluated && /[+−×÷%]/.test(calcState.expr)
        ? `= ${calc.formatExpr(String(calcState.result))}` : '');
    resultOut.classList.toggle('is-error', Boolean(calcState.error));
    const ok = calc.amountFrom(calcState) !== null;
    useExpense.disabled = !ok;
    useIncome.disabled = !ok;
  };
  const tap = (key) => { calcState = calc.press(calcState, key); paint(); };
  const flash = (key) => {
    const button = [...pad.querySelectorAll('.calc-key')].find((b) => b.textContent === key);
    if (!button) return;
    button.classList.add('is-pressed');
    setTimeout(() => button.classList.remove('is-pressed'), 120);
  };
  function useAmount(type) {
    const amount = calc.amountFrom(calcState);
    if (amount === null) return;
    const onHistory = location.hash === '#transactions' && historyState.view === 'calendar' && historyState.selected;
    openTransactionForm({ type, prefill: { type, amount, date: onHistory ? historyState.selected : undefined } });
  }

  const pad = el('div', {
    class: 'calc-pad', role: 'group', 'aria-label': '계산기 키패드 (키보드 숫자패드로도 입력)', tabindex: '0',
  }, CALC_KEYS.flat().map((k) => el('button', {
    type: 'button',
    class: `calc-key ${calc.OPERATORS.includes(k) ? 'is-op' : ''} ${k === '=' ? 'is-eq' : ''} ${['C', '⌫', '%'].includes(k) ? 'is-fn' : ''}`,
    'aria-label': CALC_LABELS[k] ?? k,
    onclick: () => tap(k),
  }, k)));

  const content = [
    el('div', { class: 'calc-display' }, exprOut, resultOut),
    pad,
    el('div', { class: 'btn-row calc-actions' }, useExpense, useIncome),
    el('p', { class: 'card-desc calc-hint' }, '⌨ 키보드 숫자패드로 바로 입력할 수 있어요 (Enter = 계산, Esc = 지우기)'),
  ];
  paint();

  const root = collapsible
    ? el('details', { class: 'card calc-card', id: 'calc-history', open: calcOpen, ontoggle: (e) => { calcOpen = e.currentTarget.open; } },
      el('summary', { class: 'card-title' }, '🧮 계산기'), ...content)
    : el('section', { class: 'card calc-card', id: 'calc-home', 'aria-label': '계산기' },
      el('h2', { class: 'card-title' }, '계산기'), ...content);
  calculators[collapsible ? 'transactions' : 'home'] = { tap, flash, root };
  return root;
}

/**
 * 키보드(숫자패드 포함)로 계산기 입력. 홈·내역 탭에서 계산기가 보일 때만,
 * 입력칸에 쓰는 중이거나 대화상자가 열려 있으면 가로채지 않는다.
 */
function handleCalculatorKeys(e) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (document.querySelector('dialog[open]')) return;
  const target = e.target instanceof Element ? e.target : null;
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;

  const tab = (location.hash || '#home').slice(1);
  const c = calculators[tab];
  if (!c || !c.root.isConnected || c.root.closest('[hidden]')) return;

  const key = calcKeyFromEvent(e);
  if (!key) return;
  // 포커스된 버튼·링크의 Enter는 원래 동작(누르기)을 지킨다. 숫자패드 Enter는 계산.
  if (e.key === 'Enter' && e.code !== 'NumpadEnter' && target?.closest('button, a, summary')) return;

  // 접힌 계산기(내역 탭)는 숫자패드를 누르면 펼친다
  if (c.root.tagName === 'DETAILS' && !c.root.open) {
    if (!e.code?.startsWith('Numpad')) return;
    c.root.open = true;
  }
  e.preventDefault();
  c.tap(key);
  c.flash(key);
}
let calcOpen = false;

function paymentLabel(id) {
  return tx.PAYMENT_METHODS.find((p) => p.id === id)?.label ?? '';
}

// ---------------------------------------------------------------------------
// 토스트
// ---------------------------------------------------------------------------
let toastTimer = null;

export function toast(message, kind = 'info', action = null) {
  const node = document.getElementById('toast');
  if (!node) { window.alert(message); return; }
  node.textContent = message;
  // 선택: { label, onClick } → 알림 안에 버튼(예: 되돌리기)
  if (action) {
    node.append(el('button', {
      type: 'button', class: 'toast-action', id: 'toast-action',
      onclick: () => { hideToast(); action.onClick(); },
    }, action.label));
  }
  node.classList.toggle('is-error', kind === 'error');
  node.hidden = false;
  // 모달이 열려 있으면 모달(top layer) 위에 보이도록 popover로 띄운다.
  if (node.showPopover && !node.matches(':popover-open')) {
    try { node.showPopover(); } catch { /* popover 미지원 */ }
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 10000 : kind === 'error' ? 6000 : 2500);
}

function hideToast() {
  const node = document.getElementById('toast');
  if (!node) return;
  clearTimeout(toastTimer);
  node.hidden = true;
  if (node.hidePopover && node.matches(':popover-open')) node.hidePopover();
}

// ---------------------------------------------------------------------------
// 한 달 리셋
// ---------------------------------------------------------------------------
/** 그 달의 거래를 지울지 묻고 지운다. 지운 뒤 10초 동안 [되돌리기]. */
export async function openMonthReset(month) {
  const all = tx.listTransactions({ month });
  const [y, m] = month.split('-').map(Number);
  const label = `${y}년 ${m}월`;
  if (!all.length) { toast(`${label}에는 지울 기록이 없어요.`); return; }

  const options = [
    ['all', '전부 (지출·수입)', all],
    ['expense', '지출만', all.filter((t) => t.type === 'expense')],
    ['income', '수입만', all.filter((t) => t.type === 'income')],
  ];
  let choice = 'all';
  const body = el('div', { class: 'reset-body' },
    el('p', { class: 'card-desc' }, `${label}에 적은 거래를 지웁니다. 다른 달과 분야·목표·전략은 그대로예요.`),
    el('fieldset', { class: 'reset-options' },
      el('legend', { class: 'field-label' }, '지울 범위'),
      ...options.map(([v, text, list]) => {
        const s = tx.summarize(list);
        return el('label', { class: 'reset-option' },
          el('input', { type: 'radio', name: 'reset-type', id: `reset-type-${v}`, value: v, checked: v === 'all', disabled: !list.length, onchange: () => { choice = v; } }),
          el('span', { class: 'reset-name' }, text),
          el('span', { class: 'reset-meta' }, [`${s.count.toLocaleString('ko-KR')}건`, s.income ? `수입 ${formatWon(s.income)}` : '', s.expense ? `지출 ${formatWon(s.expense)}` : ''].filter(Boolean).join(' · ')));
      })),
    el('p', { class: 'reset-warn' }, '지운 뒤 10초 안에 [되돌리기]를 누르면 되살릴 수 있어요.'));

  const value = await openDialog({
    title: `${label} 리셋`,
    body,
    className: 'dialog-reset',
    actions: [
      { label: '취소', value: 'cancel' },
      { label: '리셋', value: 'reset', kind: 'danger' },
    ],
  });
  if (value !== 'reset') return;
  const removed = tx.resetMonth(month, { type: choice === 'all' ? undefined : choice });
  const what = choice === 'all' ? '' : choice === 'expense' ? '지출 ' : '수입 ';
  toast(`${label} ${what}${removed.length}건을 지웠어요.`, 'info', {
    label: '되돌리기',
    onClick: () => {
      const n = tx.restoreTransactions(removed);
      toast(`${n}건을 되살렸어요.`);
    },
  });
}

// ---------------------------------------------------------------------------
// 대화상자 (<dialog>)
// ---------------------------------------------------------------------------
/**
 * 모달을 띄우고 눌린 버튼의 value로 resolve한다(Esc·취소는 'cancel').
 * onAction(value)가 false를 돌려주면 닫지 않는다(입력 오류 표시용).
 * Enter 키는 primary 버튼을 누른 것과 같다.
 * @param {{ title: string, body: Node, actions: {label: string, value: string, kind?: 'primary'|'danger'}[],
 *           onAction?: (value: string) => boolean|void|Promise<boolean|void>, className?: string }} opts
 */
export function openDialog({ title, body, actions, onAction, className = '' }) {
  return new Promise((resolve) => {
    let busy = false;
    const titleId = `dlg-title-${Date.now()}`;
    const dialog = el('dialog', { class: `dialog ${className}`, 'aria-labelledby': titleId });

    const handle = async (value) => {
      if (busy) return;
      if (value !== 'cancel' && onAction) {
        busy = true;
        try {
          if ((await onAction(value)) === false) return;
        } finally {
          busy = false;
        }
      }
      dialog.close(value);
    };

    const buttons = actions.map((a) => el('button', {
      type: a.kind === 'primary' ? 'submit' : 'button',
      class: `btn ${a.kind === 'primary' ? 'btn-primary' : ''} ${a.kind === 'danger' ? 'btn-danger' : ''}`,
      value: a.value,
      onclick: a.kind === 'primary' ? null : () => handle(a.value),
    }, a.label));

    const primary = actions.find((a) => a.kind === 'primary');
    const form = el('form', {
      class: 'dialog-form',
      novalidate: true,
      onsubmit: (e) => { e.preventDefault(); if (primary) handle(primary.value); },
    },
    el('header', { class: 'dialog-header' },
      el('h2', { class: 'dialog-title', id: titleId }, title),
      el('button', { type: 'button', class: 'icon-btn', 'aria-label': '닫기', onclick: () => dialog.close('cancel') }, '✕')),
    el('div', { class: 'dialog-body' }, body),
    el('footer', { class: 'dialog-footer' }, buttons));

    dialog.append(form);
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue || 'cancel');
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function fieldError(name) {
  return el('p', { class: 'field-error', 'data-error-for': name, role: 'alert', hidden: true });
}

export function showFieldError(root, name, message) {
  root.querySelectorAll('.field-error').forEach((p) => { p.hidden = true; p.textContent = ''; });
  root.querySelectorAll('[aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
  if (!name) return;
  const p = root.querySelector(`[data-error-for="${name}"]`);
  if (p) { p.textContent = message; p.hidden = false; }
  const input = root.querySelector(`[name="${name}"]`);
  if (input) { input.setAttribute('aria-invalid', 'true'); input.focus(); }
}

/** 이름 한 줄 입력 대화상자. validate(value)가 오류 문자열을 던지면 표시. */
async function promptName({ title, label, value = '', confirmLabel = '저장', apply }) {
  const input = el('input', { type: 'text', name: 'name', class: 'input', maxlength: cat.NAME_MAX * 2, value, autocomplete: 'off', required: true });
  const body = el('div', {},
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), input),
    fieldError('name'));
  setTimeout(() => { input.focus(); input.select(); });
  return openDialog({
    title,
    body,
    actions: [{ label: '취소', value: 'cancel' }, { label: confirmLabel, value: 'ok', kind: 'primary' }],
    onAction: () => {
      try { apply(input.value); return true; } catch (err) { showFieldError(body, 'name', err.message); return false; }
    },
  });
}

// ===========================================================================
// 거래 입력 모달
// ===========================================================================
/**
 * 거래 입력·수정 모달.
 * @param {{ type?: 'income'|'expense', id?: string, prefill?: object, receiptThumb?: string|null,
 *           missing?: string[], note?: string|null, onSaved?: (t: object) => void }} opts
 *   id: 있으면 수정. prefill: 사진으로 기록 등에서 미리 채울 값(date, amount, categoryId, subId, payment, memo).
 *   missing: 못 찾아 강조할 필드 이름. 저장은 사용자가 [저장]을 눌러야만 된다.
 */
export function openTransactionForm({
  type = 'expense', id = null, prefill = null, receiptThumb = null, missing = [], note = null, onSaved = null,
} = {}) {
  const existing = id ? tx.getTransaction(id) : null;
  if (id && !existing) { toast('거래를 찾을 수 없어요.', 'error'); return; }

  const preType = prefill?.type ?? type;
  const preCat = prefill?.categoryId && cat.getCategory(prefill.categoryId);
  const model = existing
    ? { type: existing.type, categoryId: existing.categoryId, subId: existing.subId }
    : preCat && preCat.type === preType && preCat.subs.some((x) => x.id === prefill.subId)
      ? { type: preType, categoryId: prefill.categoryId, subId: prefill.subId }
      : { type: preType, ...tx.defaultCategoryFor(preType) };

  const title = () => (receiptThumb && !existing ? '사진 내용 확인' : `${model.type === 'income' ? '수입' : '지출'} ${existing ? '수정' : '추가'}`);

  // --- 필드 ---------------------------------------------------------------
  const typeGroup = el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '유형' },
    ['expense', 'income'].map((t) => el('label', { class: 'segment' },
      el('input', { type: 'radio', name: 'type', value: t, checked: model.type === t, onchange: () => setType(t) }),
      el('span', {}, t === 'income' ? '+ 수입' : `${MINUS} 지출`))));

  const dateInput = el('input', { type: 'date', name: 'date', class: 'input', required: true, value: existing?.date ?? prefill?.date ?? tx.todayISO() });

  const amountInput = el('input', {
    type: 'text', name: 'amount', class: 'input input-amount', inputmode: 'numeric', autocomplete: 'off',
    placeholder: '0', required: true,
    value: existing ? existing.amount.toLocaleString('ko-KR') : prefill?.amount ? Number(prefill.amount).toLocaleString('ko-KR') : '',
    oninput: () => {
      const digits = amountInput.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 11);
      amountInput.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
    },
  });

  const categorySelect = el('select', {
    name: 'categoryId', class: 'input',
    onchange: () => {
      model.categoryId = categorySelect.value;
      model.subId = cat.getVisibleSubs(model.categoryId)[0]?.id ?? '';
      renderSubs();
    },
  });

  const subList = el('div', { class: 'chips', role: 'radiogroup', 'aria-label': '소분야' });
  const newSubInput = el('input', {
    type: 'text', name: 'newSub', class: 'input', maxlength: cat.NAME_MAX * 2, placeholder: '새 소분야 이름 (1~20자)', autocomplete: 'off',
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addSubInline(); } },
  });
  const newSubRow = el('div', { class: 'inline-add', hidden: true },
    newSubInput,
    el('button', { type: 'button', class: 'btn btn-small', onclick: () => addSubInline() }, '추가'));

  const paymentSelect = el('select', { name: 'payment', class: 'input' },
    el('option', { value: '' }, '선택 안 함'),
    tx.PAYMENT_METHODS.map((p) => el('option', { value: p.id }, p.label)));
  paymentSelect.value = existing?.payment ?? prefill?.payment ?? '';

  // 개인/공동 (가구 구성원이 2명 이상일 때만 보임)
  const multi = hh.isMultiMember();
  model.owner = existing?.owner || (existing ? hh.SHARED : tx.lastUsedOwner(model.type));
  const ownerGroup = el('div', { class: 'chips', role: 'radiogroup', 'aria-labelledby': 'owner-label' },
    [{ id: hh.SHARED, name: '공동' }, ...hh.getMembers()].map((m) => el('label', { class: 'chip' },
      el('input', { type: 'radio', name: 'owner', value: m.id, checked: model.owner === m.id, onchange: () => { model.owner = m.id; } }),
      el('span', {}, m.id === hh.SHARED ? '가구 공동' : m.name))));
  const ownerField = multi
    ? el('div', { class: 'field' }, el('span', { class: 'field-label', id: 'owner-label' }, '누구의 거래인가요?'), ownerGroup,
      el('p', { class: 'card-desc' }, '공과금·월세처럼 함께 쓰는 돈은 "가구 공동", 각자 쓰는 돈은 이름을 골라 주세요.'))
    : null;

  const memoCount = el('span', { class: 'counter' });
  const memoInput = el('input', {
    type: 'text', name: 'memo', class: 'input', maxlength: tx.MEMO_MAX, autocomplete: 'off', placeholder: '선택 입력',
    value: existing?.memo ?? prefill?.memo ?? '',
    oninput: () => { memoCount.textContent = `${[...memoInput.value].length}/${tx.MEMO_MAX}`; },
  });
  memoCount.textContent = `${[...memoInput.value].length}/${tx.MEMO_MAX}`;

  const thumb = existing?.receiptThumb ?? receiptThumb;
  const receipt = thumb
    ? el('div', { class: 'field' }, el('span', { class: 'field-label' }, '사진'),
      el('img', { class: 'receipt-thumb', src: thumb, alt: '첨부 사진 미리보기' }))
    : null;

  const body = el('div', { class: 'tx-form' },
    note ? el('div', { class: 'notice', role: 'status' }, note) : null,
    typeGroup,
    fieldError('type'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '금액'),
      el('div', { class: 'input-suffix' }, amountInput, el('span', { 'aria-hidden': 'true' }, '원'))),
    fieldError('amount'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '날짜'), dateInput),
    fieldError('date'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '대분야'), categorySelect),
    fieldError('categoryId'),
    el('div', { class: 'field' }, el('span', { class: 'field-label', id: 'sub-label' }, '소분야'), subList, newSubRow),
    fieldError('subId'),
    fieldError('newSub'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '결제수단'), paymentSelect),
    fieldError('payment'),
    ownerField,
    fieldError('owner'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '메모 ', memoCount), memoInput),
    fieldError('memo'),
    receipt);

  // --- 동작 ---------------------------------------------------------------
  function renderCategories() {
    categorySelect.replaceChildren(...cat.getCategories(model.type).map((c) => el('option', { value: c.id }, c.name)));
    categorySelect.value = model.categoryId;
  }

  function renderSubs() {
    const keep = existing && existing.categoryId === model.categoryId ? existing.subId : null;
    const subs = cat.getVisibleSubs(model.categoryId, keep);
    subList.replaceChildren(
      ...subs.map((s) => el('label', { class: 'chip' },
        el('input', {
          type: 'radio', name: 'subId', value: s.id, checked: s.id === model.subId,
          onchange: () => { model.subId = s.id; newSubRow.hidden = true; },
        }),
        el('span', {}, s.name))),
      el('button', {
        type: 'button', class: 'chip chip-add', 'aria-expanded': String(!newSubRow.hidden),
        onclick: (e) => {
          newSubRow.hidden = !newSubRow.hidden;
          e.currentTarget.setAttribute('aria-expanded', String(!newSubRow.hidden));
          if (!newSubRow.hidden) newSubInput.focus();
        },
      }, '+ 직접 추가'));
  }

  function setType(t) {
    model.type = t;
    Object.assign(model, tx.defaultCategoryFor(t));
    renderCategories();
    renderSubs();
    dialogTitle().textContent = title();
  }

  function addSubInline() {
    try {
      const sub = cat.addSub(model.categoryId, newSubInput.value);
      model.subId = sub.id;
      newSubInput.value = '';
      newSubRow.hidden = true;
      showFieldError(body, null);
      renderSubs();
      toast(`'${sub.name}' 소분야를 추가했어요.`);
    } catch (err) {
      showFieldError(body, 'newSub', err.message);
    }
  }

  const dialogTitle = () => body.closest('dialog')?.querySelector('.dialog-title') ?? el('span');

  renderCategories();
  renderSubs();

  // 영수증에서 못 찾은 칸 강조(값을 고치면 강조 해제)
  const MISSING_TARGETS = { amount: amountInput, date: dateInput, categoryId: categorySelect, payment: paymentSelect, memo: memoInput };
  for (const name of missing) {
    const input = MISSING_TARGETS[name];
    if (!input) continue;
    const hint = el('p', { class: 'field-hint', id: `missing-${name}` }, '사진에서 찾지 못했어요. 확인해 주세요.');
    input.classList.add('is-missing');
    input.setAttribute('aria-describedby', hint.id);
    input.closest('.field').append(hint);
    const clear = () => { input.classList.remove('is-missing'); hint.remove(); input.removeAttribute('aria-describedby'); };
    input.addEventListener('input', clear, { once: true });
    input.addEventListener('change', clear, { once: true });
  }

  const actions = [
    ...(existing ? [{ label: '삭제', value: 'delete', kind: 'danger' }] : []),
    { label: '취소', value: 'cancel' },
    { label: '저장', value: 'save', kind: 'primary' },
  ];

  const done = openDialog({
    title: title(),
    body,
    actions,
    className: 'dialog-sheet',
    onAction: (value) => {
      if (value === 'delete') {
        if (!window.confirm('이 거래를 삭제할까요?')) return false;
        try { tx.deleteTransaction(existing.id); } catch { return false; }
        toast('삭제했어요.');
        return true;
      }
      const input = {
        type: model.type,
        date: dateInput.value,
        amount: amountInput.value,
        categoryId: categorySelect.value,
        subId: model.subId,
        payment: paymentSelect.value,
        memo: memoInput.value,
        owner: multi ? model.owner : (existing?.owner ?? hh.SHARED),
      };
      if (!existing && receiptThumb) input.receiptThumb = receiptThumb;
      let saved;
      try {
        saved = existing ? tx.updateTransaction(existing.id, input) : tx.addTransaction(input);
      } catch (err) {
        if (err instanceof tx.TransactionError) showFieldError(body, err.field, err.message);
        else { console.error(err); toast('저장 중 오류가 났어요.', 'error'); }
        return false;
      }
      toast(existing ? '수정했어요.' : '저장했어요.');
      try { onSaved?.(saved); } catch (err) { console.error(err); }
      return true;
    },
  });

  if (!existing && (!prefill?.amount || missing.includes('amount'))) amountInput.focus();
  return done;
}

// ===========================================================================
// 거래 행 (홈·내역 공통)
// ===========================================================================
function txRow(t) {
  const found = cat.findSub(t.subId);
  const subName = found?.sub.name ?? '알 수 없는 소분야';
  const catName = cat.getCategory(t.categoryId)?.name ?? '알 수 없는 대분야';
  const meta = [catName, hh.isMultiMember() ? hh.ownerLabel(t.owner) : null, paymentLabel(t.payment), t.memo].filter(Boolean).join(' · ');

  return el('li', {},
    el('button', { type: 'button', class: 'tx-row', onclick: () => openTransactionForm({ id: t.id }), 'aria-label': `${dateLabel(t.date)} ${subName} ${t.type === 'income' ? '수입' : '지출'} ${formatWon(t.amount)}${t.receiptThumb ? ' 영수증 있음' : ''} 수정` },
      t.receiptThumb ? el('img', { class: 'tx-thumb', src: t.receiptThumb, alt: '', loading: 'lazy' }) : null,
      el('span', { class: 'tx-main' },
        el('span', { class: 'tx-title' }, subName),
        el('span', { class: 'tx-meta' }, meta)),
      amountEl(t.type, t.amount)));
}

// ===========================================================================
// 홈
// ===========================================================================
/** 월 1회 백업 알림 배너(마지막 백업·알림·첫 기록 중 가장 최근부터 30일이 지나면) */
function backupReminder() {
  const state = storage.getState();
  const due = storage.getBackupDue({ settings: state.settings, transactions: state.transactions, today: tx.todayISO() });
  if (!due.due) return null;
  return el('section', { class: 'card banner banner-warn', 'aria-label': '백업 알림' },
    el('div', { class: 'banner-text' },
      el('h2', { class: 'banner-title' }, '백업할 때가 됐어요'),
      el('p', {}, due.lastBackupAt
        ? `마지막 백업이 ${due.daysSinceBackup}일 전이에요. 브라우저 데이터를 지우면 기록이 사라져요.`
        : '아직 백업한 적이 없어요. 브라우저 데이터를 지우면 기록이 사라져요.')),
    el('div', { class: 'banner-actions' },
      el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => storage.exportJSON() }, '지금 백업'),
      el('button', { type: 'button', class: 'btn btn-small', onclick: () => storage.snoozeBackupReminder() }, '다음 달에')));
}

/** 매월 25일~말일 홈 상단 "이번 달 미리보기" 배너 */
function previewBanner(month) {
  const today = tx.todayISO();
  const left = daysInMonth(month) - Number(today.slice(8, 10));
  const sum = report.getMonthlySummary(month);
  const top = report.getTopFrequent(month, undefined, undefined, 1)[0];
  const m = Number(month.slice(5));

  return el('section', { class: 'card banner', 'aria-label': '이번 달 미리보기' },
    el('div', { class: 'banner-text' },
      el('h2', { class: 'banner-title' }, `${m}월 미리보기`, el('span', { class: 'banner-tag' }, left > 0 ? `말일까지 ${left}일` : '오늘 말일')),
      el('p', {}, sum.expenseCount
        ? [`지금까지 지출 ${formatWon(sum.expense)}`, top ? ` · 가장 잦은 분야 ${top.name} ${top.count}건` : '']
        : '아직 이번 달 지출 기록이 없어요.')),
    el('button', {
      type: 'button', class: 'btn btn-small',
      onclick: () => window.dispatchEvent(new CustomEvent('budget:open-report', { detail: { month } })),
    }, '리포트 보기'));
}

function renderHome() {
  const screen = document.getElementById('screen-home');
  const month = tx.currentMonth();
  const list = tx.listTransactions({ month });
  const sum = tx.summarize(list);
  const recent = list.slice(0, 5);

  // 넓은 화면: 왼쪽(요약·입력·전략·최근 내역) | 오른쪽(달력). 좁은 화면은 한 줄로(CSS display: contents + order).
  screen.replaceChildren(
    ...[backupReminder()].filter(Boolean),
    ...(report.isPreviewPeriod(tx.todayISO()) ? [previewBanner(month)] : []),
    el('div', { class: 'home-cols' },
    el('div', { class: 'home-main' },
    el('div', { class: 'card summary' },
      el('h2', { class: 'card-title' }, `${monthLabel(month)} 요약`),
      el('dl', { class: 'summary-grid' },
        el('div', {}, el('dt', {}, '총수입'), el('dd', {}, amountEl('income', sum.income))),
        el('div', {}, el('dt', {}, '총지출'), el('dd', {}, amountEl('expense', sum.expense))),
        el('div', { class: 'summary-balance' }, el('dt', {}, '잔액'), el('dd', {}, balanceEl(sum.balance, 'amount-lg'))))),
    el('div', { class: 'quick-add' },
      el('button', { type: 'button', class: 'btn btn-lg btn-expense', onclick: () => openTransactionForm({ type: 'expense' }) }, `+ 지출`),
      el('button', { type: 'button', class: 'btn btn-lg btn-income', onclick: () => openTransactionForm({ type: 'income' }) }, '+ 수입'),
      el('button', {
        type: 'button', id: 'btn-scan', class: 'btn btn-scan',
        onclick: () => window.dispatchEvent(new CustomEvent('budget:scan-receipt')),
      }, el('span', { 'aria-hidden': 'true' }, '📷 '), '사진으로 기록')),
    ...extraSections('home').map((n) => { n.classList.add('home-late'); return n; }),
    el('div', { class: 'card home-late' },
      el('div', { class: 'card-head' },
        el('h2', { class: 'card-title' }, '최근 내역'),
        list.length ? el('a', { class: 'link', href: '#transactions' }, '전체 보기') : null),
      recent.length
        ? el('ul', { class: 'tx-list' }, recent.map(txRow))
        : el('p', { class: 'empty-text' }, '이번 달 기록이 아직 없어요. [+ 지출]이나 [+ 수입]으로 첫 거래를 남겨 보세요.'))),
    el('div', { class: 'home-side' },
    calendarCard({
      key: 'home', month, list, className: 'home-calendar',
      title: `${Number(month.slice(5))}월`,
      link: el('a', { class: 'link', href: '#transactions', onclick: () => { Object.assign(historyState, { month, view: 'calendar' }); renderHistory(); } }, '크게 보기'),
      calendar: () => calendarGrid({
        month, list, compact: true, idPrefix: 'home-cal',
        onSelect: (date) => {
          Object.assign(historyState, { month, view: 'calendar', selected: date });
          location.hash = '#transactions';
          renderHistory();
        },
      }),
      note: '날짜를 누르면 그날 내역을 볼 수 있어요.',
    }),
    calculatorCard())));
}

// ===========================================================================
// 내역
// ===========================================================================
export const historyState = { month: null, type: '', categoryId: '', subId: '', owner: '', view: 'calendar', selected: null };

/** 가로로 넘기는 칩 한 줄(라디오) */
function chipRow({ name, label, items, value, onPick }) {
  return el('div', { class: 'chip-scroll', role: 'radiogroup', 'aria-label': label },
    items.map((it) => el('label', { class: 'chip' },
      el('input', { type: 'radio', name, id: `${name}-${it.id || 'all'}`, value: it.id, checked: value === it.id, onchange: () => onPick(it.id) }),
      el('span', {}, it.name))));
}

/** 내역 탭 상단 메뉴: 상위(전체·지출·수입) → 대분야 → 소분야, 구성원 */
function historyTopBar() {
  const st = historyState;
  const set = (patch) => { Object.assign(st, patch); renderHistory(); };
  const cats = st.type ? cat.getCategories(st.type) : cat.getCategories();
  const current = cat.getCategory(st.categoryId);

  return el('div', { class: 'top-bar', role: 'navigation', 'aria-label': '내역 분류' },
    el('div', { class: 'segmented top-tabs', role: 'radiogroup', 'aria-label': '유형' },
      [['', '전체'], ['expense', `${MINUS} 지출`], ['income', '+ 수입']].map(([v, text]) => el('label', { class: 'segment' },
        el('input', { type: 'radio', name: 'hist-type', id: `hist-type-${v || 'all'}`, value: v, checked: st.type === v, onchange: () => set({ type: v, categoryId: '', subId: '' }) }),
        el('span', {}, text)))),
    chipRow({
      name: 'hist-cat', label: '대분야',
      items: [{ id: '', name: '전체 대분야' }, ...cats.map((c) => ({ id: c.id, name: c.name }))],
      value: st.categoryId, onPick: (id) => set({ categoryId: id, subId: '' }),
    }),
    current
      ? chipRow({
        name: 'hist-sub', label: '소분야',
        items: [{ id: '', name: `${current.name} 전체` }, ...current.subs.filter((x) => !x.hidden || tx.listTransactions({ subId: x.id }).length).map((x) => ({ id: x.id, name: x.name }))],
        value: st.subId, onPick: (id) => set({ subId: id }),
      })
      : null,
    hh.isMultiMember()
      ? chipRow({
        name: 'hist-owner', label: '구성원',
        items: [{ id: '', name: '모두' }, { id: hh.SHARED, name: '가구 공동' }, ...hh.getMembers().map((m) => ({ id: m.id, name: m.name }))],
        value: st.owner, onPick: (id) => set({ owner: id }),
      })
      : null);
}

function dayGroup(g) {
  return el('section', { class: 'card day-group', 'aria-label': dateLabel(g.date) },
    el('header', { class: 'day-head' },
      el('h3', { class: 'day-title' }, dateLabel(g.date)),
      el('span', { class: 'day-total' },
        g.income ? amountEl('income', g.income) : null,
        g.expense ? amountEl('expense', g.expense) : null)),
    el('ul', { class: 'tx-list' }, g.items.map(txRow)));
}

function renderHistory() {
  const screen = document.getElementById('screen-transactions');
  const focusedId = screen.contains(document.activeElement) ? document.activeElement.id : null;
  const st = historyState;
  st.month ??= tx.currentMonth();

  // 맞지 않는 필터 초기화(유형 변경, 소분야 삭제, 구성원 삭제 등)
  const filterCat = cat.getCategory(st.categoryId);
  if (!filterCat || (st.type && filterCat.type !== st.type)) { st.categoryId = ''; st.subId = ''; }
  if (st.subId && !filterCat?.subs.some((x) => x.id === st.subId)) st.subId = '';
  if (st.owner && st.owner !== hh.SHARED && !hh.getMembers().some((m) => m.id === st.owner)) st.owner = '';
  if (!hh.isMultiMember()) st.owner = '';
  if (st.selected && !st.selected.startsWith(st.month)) st.selected = null;

  const filter = {
    month: st.month,
    type: st.type || undefined,
    categoryId: st.categoryId || undefined,
    subId: st.subId || undefined,
    owner: st.owner || undefined,
  };
  const list = tx.listTransactions(filter);
  const sum = tx.summarize(list);
  const filtered = Boolean(st.type || st.categoryId || st.owner);

  const go = (n) => { st.month = tx.addMonths(st.month, n); st.selected = null; renderHistory(); };
  const setView = (view) => { st.view = view; renderHistory(); };

  let body;
  if (st.view === 'calendar') {
    if (!st.selected && st.month === monthOf(tx.todayISO())) st.selected = tx.todayISO();
    const dayList = st.selected ? list.filter((t) => t.date === st.selected) : [];
    const g = st.selected ? tx.groupByDate(dayList)[0] : null;
    body = [
      calendarCard({
        key: 'history', month: st.month, list,
        calendar: () => calendarGrid({ month: st.month, list, selected: st.selected, idPrefix: 'hist-cal', onSelect: (date) => { st.selected = st.selected === date ? null : date; renderHistory(); } }),
      }),
      calendarMode.history === 'stats' ? null : st.selected
        ? el('section', { class: 'card day-group', 'aria-label': `${dateLabel(st.selected)} 내역`, id: 'day-detail' },
          el('header', { class: 'day-head' },
            el('h3', { class: 'day-title' }, dateLabel(st.selected)),
            g ? el('span', { class: 'day-total' }, g.income ? amountEl('income', g.income) : null, g.expense ? amountEl('expense', g.expense) : null) : null),
          g ? el('ul', { class: 'tx-list' }, g.items.map(txRow)) : el('p', { class: 'empty-text' }, filtered ? '이 날은 조건에 맞는 거래가 없어요.' : '이 날은 기록이 없어요.'),
          el('div', { class: 'btn-row' },
            el('button', { type: 'button', class: 'btn btn-small btn-expense', onclick: () => openTransactionForm({ type: 'expense', prefill: { type: 'expense', date: st.selected } }) }, `+ 이 날 지출`),
            el('button', { type: 'button', class: 'btn btn-small btn-income', onclick: () => openTransactionForm({ type: 'income', prefill: { type: 'income', date: st.selected } }) }, '+ 이 날 수입')))
        : el('p', { class: 'card-desc center' }, '날짜를 누르면 그날 내역이 아래에 나와요.'),
      calculatorCard({ collapsible: true }),
    ].filter(Boolean);
  } else {
    const groups = tx.groupByDate(list);
    body = groups.length
      ? groups.map(dayGroup)
      : [el('div', { class: 'card empty' }, el('p', {}, filtered ? '조건에 맞는 거래가 없어요.' : '이 달에는 기록이 없어요.'))];
  }

  screen.replaceChildren(
    historyTopBar(),
    el('div', { class: 'month-nav' },
      el('button', { type: 'button', id: 'month-prev', class: 'icon-btn', 'aria-label': '이전 달', onclick: () => go(-1) }, '‹'),
      el('h2', { class: 'month-label', 'aria-live': 'polite' }, monthLabel(st.month)),
      el('button', { type: 'button', id: 'month-next', class: 'icon-btn', 'aria-label': '다음 달', onclick: () => go(1) }, '›')),
    el('div', { class: 'segmented view-toggle', role: 'radiogroup', 'aria-label': '보기 방식' },
      [['calendar', '캘린더'], ['list', '목록']].map(([v, text]) => el('label', { class: 'segment' },
        el('input', { type: 'radio', name: 'hist-view', id: `hist-view-${v}`, value: v, checked: st.view === v, onchange: () => setView(v) }),
        el('span', {}, text)))),
    el('div', { class: 'card month-sum' },
      el('span', {}, '수입 ', amountEl('income', sum.income)),
      el('span', {}, '지출 ', amountEl('expense', sum.expense)),
      el('span', { class: 'muted' }, `${sum.count.toLocaleString('ko-KR')}건`),
      el('button', { type: 'button', id: 'btn-month-reset', class: 'btn btn-small btn-reset', onclick: () => openMonthReset(st.month) }, '↺ 이 달 리셋')),
    ...body);

  // 다시 그린 뒤에도 고른 칩이 보이도록 가로 스크롤을 맞춘다.
  for (const row of screen.querySelectorAll('.chip-scroll')) {
    const chip = row.querySelector('input:checked')?.closest('.chip');
    if (chip && chip.offsetLeft + chip.offsetWidth > row.clientWidth) row.scrollLeft = chip.offsetLeft - 12;
  }
  if (focusedId) document.getElementById(focusedId)?.focus({ preventScroll: true });
}

// ===========================================================================
// 설정: 소분야 관리
// ===========================================================================
const settingsState = { type: 'expense', open: new Set() };

function renderCategorySettings() {
  const box = document.getElementById('category-settings');
  if (!box) return;
  const focusedKey = document.activeElement?.dataset?.focusKey;

  const typeTabs = el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '관리할 유형' },
    ['expense', 'income'].map((t) => el('label', { class: 'segment' },
      el('input', {
        type: 'radio', name: 'settings-type', value: t, checked: settingsState.type === t,
        onchange: () => { settingsState.type = t; renderCategorySettings(); },
      }),
      el('span', {}, t === 'income' ? '수입' : '지출'))));

  const usage = new Map();
  for (const t of storage.getState().transactions) usage.set(t.subId, (usage.get(t.subId) ?? 0) + 1);

  const run = (fn) => { try { fn(); } catch (err) { if (err instanceof cat.CategoryError) toast(err.message, 'error'); else throw err; } };

  const categoriesEl = cat.getCategories(settingsState.type).map((c) => {
    const details = el('details', {
      class: 'cat-block', open: settingsState.open.has(c.id),
      ontoggle: () => { if (details.open) settingsState.open.add(c.id); else settingsState.open.delete(c.id); },
    });
    const visible = c.subs.filter((s) => !s.hidden).length;

    const rows = c.subs.map((s, i) => {
      const count = usage.get(s.id) ?? 0;
      const fk = (a) => `${s.id}:${a}`;
      return el('li', { class: `sub-row ${s.hidden ? 'is-hidden' : ''}` },
        el('span', { class: 'sub-name' },
          el('span', { class: 'sub-label' }, s.name),
          el('span', { class: 'sub-meta' },
            el('span', { class: `badge ${s.isCustom ? 'badge-custom' : ''}` }, s.isCustom ? '직접 추가' : '기본'),
            s.hidden ? el('span', { class: 'badge badge-muted' }, '숨김') : null,
            el('span', { class: 'sub-count' }, `${count}건`))),
        el('span', { class: 'sub-actions' },
          el('button', { type: 'button', class: 'icon-btn', 'aria-label': `${s.name} 위로`, disabled: i === 0, dataset: { focusKey: fk('up') }, onclick: () => run(() => cat.reorderSub(s.id, i - 1)) }, '↑'),
          el('button', { type: 'button', class: 'icon-btn', 'aria-label': `${s.name} 아래로`, disabled: i === c.subs.length - 1, dataset: { focusKey: fk('down') }, onclick: () => run(() => cat.reorderSub(s.id, i + 1)) }, '↓'),
          el('button', {
            type: 'button', class: 'btn btn-small', 'aria-label': `${s.name} 이름 변경`,
            onclick: () => promptName({ title: '소분야 이름 변경', label: `${c.name} › 소분야 이름`, value: s.name, apply: (v) => cat.renameSub(s.id, v) }),
          }, '이름'),
          s.isCustom
            ? el('button', { type: 'button', class: 'btn btn-small btn-danger-text', 'aria-label': `${s.name} 삭제`, onclick: () => confirmDeleteSub(c, s, count) }, '삭제')
            : el('button', {
              type: 'button', class: 'btn btn-small', 'aria-label': `${s.name} ${s.hidden ? '표시' : '숨기기'}`,
              disabled: !s.hidden && visible <= 1, dataset: { focusKey: fk('hide') },
              onclick: () => run(() => cat.hideSub(s.id, !s.hidden)),
            }, s.hidden ? '표시' : '숨김')));
    });

    const addInput = el('input', {
      type: 'text', class: 'input', maxlength: cat.NAME_MAX * 2, placeholder: '새 소분야 (1~20자)', autocomplete: 'off',
      'aria-label': `${c.name}에 추가할 소분야 이름`, dataset: { focusKey: `${c.id}:add` },
    });
    const addError = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const addForm = el('form', {
      class: 'inline-add',
      onsubmit: (e) => {
        e.preventDefault();
        try {
          const sub = cat.addSub(c.id, addInput.value);
          toast(`'${sub.name}' 소분야를 추가했어요.`);
        } catch (err) {
          addError.textContent = err.message;
          addError.hidden = false;
          addInput.focus();
        }
      },
    }, addInput, el('button', { type: 'submit', class: 'btn btn-small' }, '추가'));

    details.append(
      el('summary', { class: 'cat-summary' }, c.name, el('span', { class: 'muted' }, ` ${visible}개`)),
      el('ul', { class: 'sub-list' }, rows),
      addForm,
      addError);
    return details;
  });

  box.replaceChildren(
    el('h2', { class: 'card-title' }, '소분야 관리'),
    el('p', { class: 'card-desc' }, '대분야는 고정이에요. 기본 소분야는 숨길 수 있고, 직접 추가한 소분야는 삭제할 수 있어요.'),
    typeTabs,
    el('div', { class: 'cat-list' }, categoriesEl));

  if (focusedKey) box.querySelector(`[data-focus-key="${CSS.escape(focusedKey)}"]`)?.focus();
}

async function confirmDeleteSub(category, sub, count) {
  if (count === 0) {
    if (!window.confirm(`'${sub.name}' 소분야를 삭제할까요?`)) return;
    try { cat.deleteSub(sub.id); toast(`'${sub.name}'을(를) 삭제했어요.`); } catch (err) { toast(err.message, 'error'); }
    return;
  }

  const targets = cat.getMoveTargets(sub.id);
  const select = el('select', { name: 'moveTo', class: 'input' }, targets.map((t) => el('option', { value: t.id }, t.name)));
  const body = el('div', {},
    el('p', {}, `'${sub.name}'을(를) 쓰는 거래 ${count}건이 있어요. 거래를 옮길 소분야를 골라 주세요.`),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, `${category.name} › 옮길 소분야`), select),
    fieldError('moveTo'));

  await openDialog({
    title: '소분야 삭제',
    body,
    actions: [{ label: '취소', value: 'cancel' }, { label: '옮기고 삭제', value: 'delete', kind: 'primary' }],
    onAction: () => {
      try {
        const { moved, movedTo } = cat.deleteSub(sub.id, select.value);
        toast(`${moved}건을 '${movedTo.name}'(으)로 옮기고 삭제했어요.`);
        return true;
      } catch (err) {
        showFieldError(body, 'moveTo', err.message);
        return false;
      }
    },
  });
}

// ===========================================================================
// 설정: 사용량, 백업, 개발용 샘플
// ===========================================================================
function formatKB(bytes) {
  return (bytes / 1024).toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function renderUsage() {
  const { appBytes, totalBytes, quotaBytes } = storage.getStorageUsage();
  const percent = Math.min(100, (totalBytes / quotaBytes) * 100);

  document.getElementById('usage-text').textContent =
    `가계부 데이터 ${formatKB(appBytes)}KB · 전체 ${formatKB(totalBytes)}KB / 약 ${formatKB(quotaBytes)}KB (${percent.toFixed(1)}%)`;
  document.getElementById('usage-bar').setAttribute('aria-valuenow', String(Math.round(percent)));
  const fill = document.getElementById('usage-fill');
  fill.style.width = `${percent}%`;
  fill.classList.toggle('is-warn', percent >= 80);
}

/** 개발용 샘플 데이터 카드는 URL에 ?dev=1이 있을 때만 보인다. */
export function isDevMode() {
  return new URLSearchParams(location.search).get('dev') === '1';
}

function renderBackupStatus() {
  const node = document.getElementById('backup-status');
  if (!node) return;
  const last = storage.getState().settings.lastBackupAt;
  const due = storage.getBackupDue({ settings: storage.getState().settings, transactions: storage.getState().transactions, today: tx.todayISO() });
  node.textContent = last
    ? `마지막 백업: ${last}${due.daysSinceBackup > 0 ? ` (${due.daysSinceBackup}일 전)` : ' (오늘)'}`
    : '아직 백업한 적이 없어요.';
}

function renderDevTools() {
  document.getElementById('dev-tools').hidden = !isDevMode();
  const has = tx.hasSampleData();
  document.getElementById('btn-sample-remove').disabled = !has;
  document.getElementById('sample-status').textContent = has
    ? `샘플 거래 ${storage.getState().transactions.filter((t) => t.id.startsWith(tx.SAMPLE_PREFIX)).length}건이 들어 있어요.`
    : '샘플 거래가 없어요.';
}

function householdCard() {
  const members = hh.getMembers();
  const card = el('section', { class: 'card', id: 'household-card' });
  const error = el('p', { class: 'field-error', role: 'alert', hidden: true });
  const fail = (err) => { error.textContent = err.message; error.hidden = false; };
  const run = (fn, done) => {
    try { const r = fn(); error.hidden = true; if (done) toast(done(r)); } catch (err) { if (err instanceof hh.HouseholdError) fail(err); else throw err; }
  };

  const rows = members.map((m) => {
    const input = el('input', {
      type: 'text', class: 'input', value: m.name, maxlength: hh.MEMBER_NAME_MAX * 2, 'aria-label': `${m.name} 이름`, autocomplete: 'off',
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); rename(); } },
    });
    const rename = () => { if (input.value.trim() !== m.name) run(() => hh.renameMember(m.id, input.value), (x) => `이름을 '${x.name}'(으)로 바꿨어요.`); };
    return el('li', { class: 'member-row' },
      input,
      el('button', { type: 'button', class: 'btn btn-small', onclick: rename, 'aria-label': `${m.name} 이름 저장` }, '저장'),
      el('button', {
        type: 'button', class: 'btn btn-small btn-danger', disabled: members.length <= 1, 'aria-label': `${m.name} 삭제`,
        onclick: () => {
          const used = hh.countMemberUsage(m.id);
          if (!window.confirm(`'${m.name}'을(를) 구성원에서 뺄까요?${used ? ` 이 사람의 거래 ${used}건은 '가구 공동'으로 옮기고,` : ''} 이 사람의 개인 목표·전략은 지워져요.`)) return;
          run(() => hh.removeMember(m.id), () => `'${m.name}'을(를) 뺐어요.`);
        },
      }, '삭제'));
  });

  const addInput = el('input', {
    type: 'text', class: 'input', id: 'member-new', placeholder: `이름 (1~${hh.MEMBER_NAME_MAX}자)`, maxlength: hh.MEMBER_NAME_MAX * 2, autocomplete: 'off', 'aria-label': '새 구성원 이름',
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } },
  });
  const add = () => run(() => hh.addMember(addInput.value), (m) => `'${m.name}'을(를) 구성원에 넣었어요.`);

  card.append(
    el('h2', { class: 'card-title' }, `가구 구성원 `, el('span', { class: 'badge' }, `${members.length}명`)),
    el('p', { class: 'card-desc' }, members.length > 1
      ? '거래마다 "가구 공동"(공과금·월세 등 함께 쓰는 돈) 또는 각자 이름을 고를 수 있어요. 컨설팅·전략 추천은 가구 공동과 개인으로 나눠 보여 드려요. 개인 계산에는 공동 수입·지출을 인원 수로 나눈 몫이 들어가요.'
      : '함께 사는 가족을 넣으면 거래를 개인/공동으로 나누고, 개인 추천과 가구 공동 추천을 따로 받을 수 있어요.'),
    el('ul', { class: 'member-list' }, rows),
    members.length < hh.MEMBERS_MAX
      ? el('div', { class: 'inline-add' }, addInput, el('button', { type: 'button', class: 'btn btn-small', id: 'btn-member-add', onclick: add }, '+ 구성원 추가'))
      : el('p', { class: 'card-desc' }, `구성원은 최대 ${hh.MEMBERS_MAX}명이에요.`),
    error);
  return card;
}

function renderSettings() {
  renderCategorySettings();
  renderBackupStatus();
  document.getElementById('settings-extra')?.replaceChildren(householdCard(), ...extraSections('settings'));
  renderUsage();
  renderDevTools();
}

/** 정적 버튼(백업·샘플)에 이벤트를 한 번만 연결한다. */
export function bindStatic() {
  const input = document.getElementById('input-import');

  document.addEventListener('keydown', handleCalculatorKeys);

  // 둥근 + 버튼: 지출 추가(내역 달력에서 날짜를 골라 두었으면 그 날짜로). 회계 장부 모드에서는 장부 기록
  document.getElementById('fab-add').addEventListener('click', () => {
    // 회계 장부 모드: 장부 입력 폼(ledger-view.js가 받음)
    if (document.documentElement.dataset.mode === 'business') { window.dispatchEvent(new CustomEvent('budget:ledger-add')); return; }
    const onHistory = location.hash === '#transactions' && historyState.view === 'calendar' && historyState.selected;
    openTransactionForm({ type: 'expense', prefill: onHistory ? { type: 'expense', date: historyState.selected } : null });
  });

  document.getElementById('btn-export').addEventListener('click', () => storage.exportJSON());
  document.getElementById('btn-import').addEventListener('click', () => {
    input.value = ''; // 같은 파일을 다시 골라도 change가 발생하도록
    input.click();
  });
  input.addEventListener('change', async () => {
    const imported = await storage.importJSON(input.files[0]);
    if (imported) cat.ensureDefaultCategories();
  });

  document.getElementById('btn-sample-add').addEventListener('click', () => {
    if (tx.hasSampleData() && !window.confirm('기존 샘플 거래를 지우고 새로 넣을까요? 직접 입력한 거래는 그대로 둬요.')) return;
    try {
      const n = tx.addSampleData();
      toast(`샘플 거래 ${n}건을 넣었어요.`);
    } catch (err) {
      console.error(err);
      if (!(err instanceof tx.TransactionError)) toast('샘플 데이터를 넣지 못했어요.', 'error');
    }
  });
  document.getElementById('btn-sample-remove').addEventListener('click', () => {
    if (!window.confirm('샘플 거래를 모두 지울까요? 직접 입력한 거래는 그대로 둬요.')) return;
    try {
      const n = tx.removeSampleData();
      toast(`샘플 거래 ${n}건을 지웠어요.`);
    } catch { /* storage가 안내 */ }
  });
}

// ===========================================================================
// 화면 갱신
// ===========================================================================
const RENDERERS = {
  home: renderHome,
  transactions: renderHistory,
  report: () => {},
  settings: renderSettings,
};

const SECTIONS = { home: [], settings: [] };

/**
 * 다른 모듈이 홈·설정 화면에 카드를 끼워 넣는다(예: 내 전략, 비상금 — consulting-view.js).
 * fn()은 Node 또는 null을 돌려준다. 화면을 다시 그릴 때마다 호출된다.
 */
export function registerSection(screen, fn) {
  SECTIONS[screen].push(fn);
}

function extraSections(screen) {
  return SECTIONS[screen].map((fn) => fn()).filter(Boolean);
}

/** 다른 모듈의 화면 렌더러를 등록한다(예: 리포트 탭은 report-view.js). */
export function registerRenderer(name, fn) {
  RENDERERS[name] = fn;
}

/** 탭 하나를 다시 그린다. */
export function renderScreen(name) {
  RENDERERS[name]?.();
}

/** 데이터가 바뀌면 모든 탭을 다시 그린다(숨은 탭도 최신 상태 유지). */
export function renderAll() {
  Object.values(RENDERERS).forEach((fn) => fn());
}
