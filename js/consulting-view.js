// consulting-view.js — 절감 컨설팅 화면, 저축·재테크 전략 흐름, 내 전략·목표 표시, 비상금 설정
// 계산·저장은 consulting.js, 공통 UI 도구는 views.js를 쓴다.

import { getState } from './storage.js';
import { todayISO, monthOf, addMonths } from './dates.js';
import { parseAmount } from './transactions.js';
import * as C from './consulting.js';
import * as hh from './household.js';
import { el, formatWon, monthLabel, openDialog, toast, fieldError, showFieldError, registerSection } from './views.js';

const mLabel = (month) => `${Number(month.slice(5))}월`;
const percentText = (r) => (r === null ? '—' : `${Math.round(r * 100)}%`);

function disclaimer() {
  return el('p', { class: 'disclaimer', role: 'note' }, C.DISCLAIMER);
}

function amountInput(name, value = '') {
  const input = el('input', {
    type: 'text', name, class: 'input', inputmode: 'numeric', autocomplete: 'off', placeholder: '0',
    value: value ? Number(value).toLocaleString('ko-KR') : '',
    oninput: () => {
      const digits = input.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 13);
      input.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
    },
  });
  return input;
}

function categoryName(categoryId) {
  if (categoryId === C.TOTAL_GOAL) return '총지출';
  return getState().categories.find((c) => c.id === categoryId)?.name ?? '알 수 없음';
}

// ===========================================================================
// 컨설팅 → 전략 흐름 (하나의 시트 안에서 단계 이동)
// ===========================================================================
/**
 * @param {{ month?: string, step?: 'consult'|'ask'|'custom'|'recommend' }} [opts]
 *   month: 분석할 달(기본 이번 달). step: 시작 단계(리포트 탭의 [전략 추천]은 'ask').
 */
export function openConsulting({ month = monthOf(todayISO()), step = 'consult', scope = hh.HOUSEHOLD } = {}) {
  const flow = { step, history: [], scope: hh.normalizeScope(scope) };
  const sc = () => ({ scope: flow.scope });
  const forWhom = () => (flow.scope === hh.HOUSEHOLD ? '가구' : hh.scopeLabel(flow.scope));
  const body = el('div', { class: 'consult' });

  const go = (next) => { flow.history.push(flow.step); flow.step = next; render(); };
  const back = () => { flow.step = flow.history.pop() ?? 'consult'; render(); };

  const VIEWS = { consult: viewConsult, ask: viewAsk, custom: viewCustom, recommend: viewRecommend };
  const TITLES = {
    consult: `${mLabel(month)} 절감 컨설팅`,
    ask: '저축·재테크 전략',
    custom: '내가 정한 전략',
    recommend: '추천 전략 5가지',
  };

  // 가구 구성원이 2명 이상이면 [가구 공동] [개인…] 으로 나눠 본다.
  function scopeTabs() {
    if (!hh.isMultiMember()) return null;
    const items = [{ id: hh.HOUSEHOLD, name: '가구 공동' }, ...hh.getMembers().map((m) => ({ id: m.id, name: `${m.name} 개인` }))];
    return el('div', { class: 'scope-tabs' },
      el('div', { class: 'chip-scroll', role: 'radiogroup', 'aria-label': '추천 대상' },
        items.map((it) => el('label', { class: 'chip' },
          el('input', { type: 'radio', name: 'consult-scope', value: it.id, checked: flow.scope === it.id, onchange: () => { flow.scope = it.id; render(); } }),
          el('span', {}, it.name)))),
      el('p', { class: 'card-desc' }, flow.scope === hh.HOUSEHOLD
        ? '가구 공동: 가구 전체 수입·지출 기준이에요. 절감 카드는 "가구 공동" 지출만 살펴봐요.'
        : `${hh.scopeLabel(flow.scope)} 개인: 본인 수입·지출 + 공동 수입·지출을 ${hh.householdSize()}명으로 나눈 몫 기준이에요. 절감 카드는 본인 개인 지출만 살펴봐요.`));
  }

  function render() {
    body.replaceChildren(...[
      flow.history.length ? el('button', { type: 'button', class: 'link-btn back-btn', onclick: back }, '‹ 이전') : null,
      scopeTabs(),
      ...VIEWS[flow.step]().flat(),
    ].filter(Boolean)); // replaceChildren은 null을 "null" 글자로 넣으므로 걸러낸다
    const dialog = body.closest('dialog');
    if (dialog) {
      dialog.querySelector('.dialog-title').textContent = TITLES[flow.step];
      dialog.querySelector('.dialog-body').scrollTop = 0;
    }
  }

  // --- 1. 절감 카드 ----------------------------------------------------------
  function viewConsult() {
    const { enough, notice, cards, data } = C.getSavingCards(month, sc());
    const goalMonth = addMonths(month, 1);
    return [
      el('p', { class: 'consult-lead' }, `${mLabel(month)} ${hh.isMultiMember() ? `${forWhom()} ` : ''}지출을 규칙에 따라 살펴봤어요.`),
      month === monthOf(todayISO()) && enough
        ? el('div', { class: 'notice' }, `${mLabel(month)}은 아직 진행 중이라 오늘(${Number(todayISO().slice(8))}일)까지의 기록 기준이에요. 월급처럼 남은 수입이 들어오면 결과가 달라질 수 있어요. 정확한 분석은 달이 끝난 뒤에 받아 보세요.`)
        : null,
      !enough ? el('div', { class: 'notice' }, notice, el('br'), el('span', { class: 'muted' }, `지금까지 ${data.dataDays}일치 기록이 있어요. (${C.MIN_DATA_DAYS}일 이상 필요)`)) : null,
      enough && !cards.length ? el('div', { class: 'notice' }, '눈에 띄는 절감 포인트가 없어요. 지금처럼 유지해 보세요.') : null,
      cards.map((card) => savingCard(card, goalMonth)),
      cards.length ? el('p', { class: 'card-desc' }, '예상 절감액은 규칙에 따른 한 달 기준 추정이에요.') : null,
      el('div', { class: 'next-step' },
        el('p', {}, '아낀 돈을 어떻게 모을지도 정해 볼까요?'),
        el('button', { type: 'button', class: 'btn btn-primary', onclick: () => go('ask') }, '저축·재테크 전략 보기 ›')),
    ];
  }

  function savingCard(card, goalMonth) {
    const name = categoryName(card.goal.categoryId);
    const existing = C.findGoal(goalMonth, card.goal.categoryId, sc());
    const same = existing && existing.limit === Math.max(0, Math.round(card.goal.limit));
    const button = el('button', {
      type: 'button', class: 'btn btn-small', disabled: same,
      onclick: () => {
        if (!C.setGoal({ month: goalMonth, ...card.goal, ...sc() })) return;
        button.textContent = '✓ 목표로 설정했어요';
        button.disabled = true;
        toast(`${mLabel(goalMonth)} ${hh.isMultiMember() ? `${hh.scopeLabel(flow.scope)} ` : ''}${name} 목표를 저장했어요.`);
      },
    }, same ? '✓ 목표로 설정했어요' : '다음 달 목표로 설정');

    return el('article', { class: 'saving-card' },
      el('div', { class: 'saving-head' },
        el('span', { class: 'badge' }, card.title),
        el('span', { class: 'saving-amount' }, `월 ${formatWon(card.saving)} 절감`)),
      el('p', { class: 'saving-message' }, card.message),
      el('div', { class: 'saving-foot' },
        el('span', { class: 'card-desc' }, `${mLabel(goalMonth)} 목표: ${name} ${formatWon(Math.max(0, Math.round(card.goal.limit)))} 이하`),
        button));
  }

  // --- 2. 질문 ---------------------------------------------------------------
  function viewAsk() {
    return [
      el('h3', { class: 'step-title' }, '원하는 저축·재테크 전략이 있나요?'),
      el('p', { class: 'card-desc' }, '있으면 목표로 등록해 진행률을 추적하고, 없으면 내 기록을 분석해 5가지를 추천해요.'),
      el('div', { class: 'choice-row' },
        el('button', { type: 'button', class: 'btn', onclick: () => go('custom') }, '있어요'),
        el('button', { type: 'button', class: 'btn btn-primary', onclick: () => go('recommend') }, '없어요, 추천해주세요')),
      disclaimer(),
    ];
  }

  // --- 3a. 직접 정한 전략 ------------------------------------------------------
  function viewCustom() {
    const ind = C.getIndicators(month, sc());
    const nameInput = el('input', { type: 'text', name: 'name', class: 'input', maxlength: 30, placeholder: '예: 전세 보증금 모으기', autocomplete: 'off' });
    const targetInput = amountInput('target');
    const monthsInput = el('input', { type: 'text', name: 'months', class: 'input', inputmode: 'numeric', maxlength: 3, placeholder: '12', autocomplete: 'off' });
    const result = el('div', { class: 'feasibility', 'aria-live': 'polite' });
    const form = el('div', { class: 'custom-form' });

    const read = () => {
      showFieldError(form, null);
      const name = nameInput.value.trim();
      const target = parseAmount(targetInput.value);
      const months = Number(monthsInput.value);
      if (!name) { showFieldError(form, 'name', '전략 이름을 입력해 주세요.'); return null; }
      if (!Number.isSafeInteger(target) || target < 1) { showFieldError(form, 'target', '목표 금액을 1원 이상 입력해 주세요.'); return null; }
      if (!Number.isInteger(months) || months < 1 || months > 120) { showFieldError(form, 'months', '기간은 1~120개월로 입력해 주세요.'); return null; }
      return { name, target, months };
    };

    const LEVELS = {
      feasible: ['✓ 실현 가능', 'level-ok', '최근 평균 잔액 안에서 무리 없이 모을 수 있어요.'],
      tight: ['△ 빠듯함', 'level-tight', '평균 잔액 대부분을 저축해야 해요. 지출을 조금 줄이면 여유가 생겨요.'],
      hard: ['✗ 어려움', 'level-hard', '지금 잔액으로는 부족해요. 기간을 늘리거나 지출을 줄여야 해요.'],
    };

    const evaluate = () => {
      const input = read();
      if (!input) return null;
      const ev = C.evaluateCustomStrategy(input, ind);
      const [label, cls, text] = LEVELS[ev.level];
      const range = ind.months.length ? (ind.months.length === 1 ? mLabel(ind.months[0]) : `${mLabel(ind.months[0])}~${mLabel(ind.months[ind.months.length - 1])}`) : null;
      const cards = C.getSavingCards(month, sc()).cards;
      const possible = cards.reduce((a, c) => a + c.saving, 0);

      result.replaceChildren(...[
        el('dl', { class: 'kv' },
          el('div', {}, el('dt', {}, '필요한 월 저축액'), el('dd', {}, formatWon(ev.monthly))),
          el('div', {}, el('dt', {}, `최근 ${ind.months.length || 3}개월 평균 잔액${range ? ` (${range})` : ''}`),
            el('dd', {}, ind.months.length ? `${ev.avgBalance < 0 ? '−' : ''}${formatWon(Math.abs(Math.round(ev.avgBalance)))}` : '기록 없음'))),
        el('p', { class: `level ${cls}` }, el('strong', {}, label), ' ', text),
        ev.level !== 'feasible' && possible > 0
          ? el('div', { class: 'notice' },
            ev.shortfall > 0 ? `월 ${formatWon(ev.shortfall)}이 부족해요. ` : '',
            `절감 카드대로 줄이면 월 최대 ${formatWon(possible)}을 더 모을 수 있어요. `,
            el('button', { type: 'button', class: 'link-btn', onclick: () => go('consult') }, '절감 카드 보기 ›'))
          : null,
      ].filter(Boolean));
      return input;
    };

    const saveButton = el('button', {
      type: 'button', class: 'btn btn-primary',
      onclick: () => {
        const input = evaluate();
        if (!input) return;
        try {
          C.addStrategy({ ...input, monthly: Math.ceil(input.target / input.months), key: 'custom', ...sc() });
        } catch (err) {
          if (err instanceof C.StrategyError) showFieldError(form, err.field, err.message);
          return;
        }
        saveButton.disabled = true;
        saveButton.textContent = '✓ 내 전략에 저장했어요';
        toast(`'${input.name}'을(를) 내 전략에 저장했어요.`);
      },
    }, '내 전략에 저장');

    form.append(
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, '전략 이름'), nameInput), fieldError('name'),
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, '목표 금액'),
        el('div', { class: 'input-suffix' }, targetInput, el('span', { 'aria-hidden': 'true' }, '원'))), fieldError('target'),
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, '목표 기간'),
        el('div', { class: 'input-suffix' }, monthsInput, el('span', { 'aria-hidden': 'true' }, '개월'))), fieldError('months'));

    return [
      el('p', { class: 'card-desc' }, '목표 금액과 기간을 적으면 최근 3개월 평균 잔액(수입−지출)과 비교해 드려요.'),
      form,
      el('div', { class: 'btn-row' },
        el('button', { type: 'button', class: 'btn', onclick: evaluate }, '실현 가능성 확인'),
        saveButton),
      result,
      disclaimer(),
    ];
  }

  // --- 3b. 추천 전략 -----------------------------------------------------------
  function viewRecommend() {
    const ind = C.getIndicators(month, sc());
    const recs = C.recommendStrategies(ind);
    const range = ind.months.length ? (ind.months.length === 1 ? mLabel(ind.months[0]) : `${mLabel(ind.months[0])}~${mLabel(ind.months[ind.months.length - 1])}`) : null;
    const list = el('div', { class: 'strategy-list' });
    const error = el('p', { class: 'field-error', role: 'alert', hidden: true });

    for (const r of recs) {
      const saved = C.hasStrategyKey(r.id, flow.scope);
      const disabled = saved || r.monthly <= 0;
      list.append(el('label', { class: `strategy-card ${disabled ? 'is-disabled' : ''}` },
        el('input', { type: 'checkbox', value: r.id, disabled, 'aria-describedby': `why-${r.id}` }),
        el('div', { class: 'strategy-body' },
          el('h4', { class: 'strategy-name' }, r.name,
            r.matched ? el('span', { class: 'badge badge-custom' }, '내 조건에 맞음') : el('span', { class: 'badge' }, '기본 추천'),
            saved ? el('span', { class: 'badge badge-muted' }, '저장됨') : null),
          el('p', { class: 'strategy-reason', id: `why-${r.id}` }, r.reason),
          el('dl', { class: 'kv' },
            el('div', {}, el('dt', {}, '월 실천 금액'), el('dd', {}, r.monthly > 0 ? formatWon(r.monthly) : '—')),
            el('div', {}, el('dt', {}, '12개월 후 (원금 기준)'), el('dd', {}, r.monthly > 0 ? formatWon(r.total12) : '—'))),
          r.monthly <= 0 ? el('p', { class: 'card-desc' }, '지금은 남는 돈이 없어 금액을 계산할 수 없어요.') : null,
          el('details', { class: 'strategy-detail' }, el('summary', {}, '자세히'), el('p', {}, r.detail)))));
    }

    const saveButton = el('button', {
      type: 'button', class: 'btn btn-primary',
      onclick: () => {
        const ids = [...list.querySelectorAll('input:checked')].map((i) => i.value);
        if (!ids.length) { error.textContent = '저장할 전략을 1개 이상 골라 주세요.'; error.hidden = false; return; }
        error.hidden = true;
        let n = 0;
        for (const id of ids) {
          const r = recs.find((x) => x.id === id);
          try {
            C.addStrategy({ name: r.name, target: r.total12, months: 12, monthly: r.monthly, key: r.id, ...sc() });
            n += 1;
          } catch { /* storage가 안내 */ }
        }
        if (n) {
          toast(`${n}개 전략을 내 전략에 저장했어요.`);
          render(); // '저장됨' 표시 갱신
        }
      },
    }, '선택한 전략을 내 전략에 저장');

    return [
      el('p', { class: 'card-desc' }, range ? `최근 끝난 달 ${ind.months.length}개월(${range}) 기록으로 계산했어요.` : '끝난 달의 기록이 없어 기본 순서로 보여드려요.'),
      el('dl', { class: 'indicator-grid' },
        el('div', {}, el('dt', {}, '월평균 수입'), el('dd', {}, formatWon(Math.round(ind.avgIncome)))),
        el('div', {}, el('dt', {}, '월평균 지출'), el('dd', {}, formatWon(Math.round(ind.avgExpense)))),
        el('div', {}, el('dt', {}, '저축률'), el('dd', {}, percentText(ind.savingsRate))),
        el('div', {}, el('dt', {}, '고정비 비율'), el('dd', {}, percentText(ind.fixedCostRatio))),
        el('div', {}, el('dt', {}, '비상금'), el('dd', {}, ind.emergencyFund > 0 ? `${ind.emergencyMonths === Infinity ? '충분' : `${ind.emergencyMonths.toFixed(1)}개월치`}` : '미입력')),
        el('div', {}, el('dt', {}, '대출이자'), el('dd', {}, ind.hasLoanInterest ? '있음' : '없음'))),
      ind.emergencyFund <= 0 ? el('p', { class: 'card-desc' }, '설정 탭에 현재 비상금(예금액)을 적으면 더 정확해져요.') : null,
      list,
      error,
      saveButton,
      el('p', { class: 'card-desc' }, '12개월 후 금액은 이자·수익을 넣지 않은 원금 합계예요.'),
      disclaimer(),
    ];
  }

  const done = openDialog({
    title: TITLES[flow.step],
    body,
    actions: [{ label: '닫기', value: 'cancel' }],
    className: 'dialog-sheet dialog-tall',
  });
  render();
  return done;
}

// ===========================================================================
// 내 전략 카드 (홈·리포트)
// ===========================================================================
/**
 * @param {{ asOfMonth: string, context: 'home'|'report' }} opts
 */
export function myStrategiesCard({ asOfMonth, context }) {
  const strategies = getState().strategies;
  if (!strategies.length) {
    if (context !== 'home') return null;
    return el('section', { class: 'card' },
      el('h2', { class: 'card-title' }, '내 전략'),
      el('p', { class: 'empty-text' }, '아직 저장한 저축·재테크 전략이 없어요.'),
      el('div', { class: 'btn-row' },
        el('button', { type: 'button', class: 'btn btn-small', onclick: () => openConsulting({ step: 'ask' }) }, '전략 정하기')));
  }

  const items = strategies.map((s) => {
    const p = C.getStrategyProgress(s, asOfMonth);
    const percent = Math.round(p.ratio * 100);
    return el('li', { class: 'strategy-item' },
      el('div', { class: 'strategy-item-head' },
        el('span', { class: 'strategy-item-name' }, s.name,
          hh.isMultiMember() ? el('span', { class: 'badge' }, hh.scopeLabel(s.scope)) : null),
        el('span', { class: 'strategy-item-pct' }, p.started ? `${percent}%` : '시작 전'),
        context === 'home'
          ? el('button', {
            type: 'button', class: 'icon-btn icon-btn-small', 'aria-label': `${s.name} 전략 삭제`,
            onclick: () => { if (window.confirm(`'${s.name}' 전략을 삭제할까요?`)) C.removeStrategy(s.id); },
          }, '✕')
          : null),
      el('div', {
        class: 'progress', role: 'progressbar', 'aria-label': `${s.name} 진행률`,
        'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(percent),
      }, el('div', { class: 'progress-fill', style: `width:${percent}%` })),
      el('p', { class: 'strategy-item-meta' },
        p.started
          ? `${formatWon(p.saved)} / ${formatWon(p.target)} · ${p.elapsed}/${p.months}개월 · 월 ${formatWon(s.monthly ?? 0)} 목표`
          : `${monthLabel(s.startMonth)}부터 · 목표 ${formatWon(p.target)} · ${p.months}개월`));
  });

  return el('section', { class: `card ${context === 'report' ? 'report-block' : ''}` },
    el('div', { class: 'card-head' },
      el(context === 'report' ? 'h3' : 'h2', { class: 'card-title' }, context === 'report' ? `내 전략 (${mLabel(asOfMonth)} 기준)` : '내 전략'),
      context === 'home' ? el('button', { type: 'button', class: 'link-btn', onclick: () => openConsulting({ step: 'ask' }) }, '+ 추가') : null),
    el('ul', { class: 'strategy-items' }, items),
    el('p', { class: 'card-desc' }, hh.isMultiMember()
      ? '진행률은 시작 달부터 쌓인 잔액(수입−지출)을 모인 돈으로 보고 계산해요. 개인 전략은 본인 수입·지출 + 공동 몫(인원 수로 나눔) 기준이에요.'
      : '진행률은 시작 달부터 쌓인 잔액(수입−지출)을 모인 돈으로 보고 계산해요.'),
    disclaimer());
}

// ===========================================================================
// 목표 달성 (리포트)
// ===========================================================================
export function goalsBlock(month) {
  const results = C.getGoalResults(month);
  if (!results.length) return null;
  const STATUS = {
    achieved: ['✓ 달성', 'level-ok'],
    missed: ['✗ 미달성', 'level-hard'],
    'in-progress': ['● 진행 중', 'level-tight'],
  };
  return el('section', { class: 'card report-block' },
    el('h3', { class: 'card-title' }, `${mLabel(month)} 목표`),
    el('ul', { class: 'goal-list' }, results.map((g) => {
      const [label, cls] = STATUS[g.status];
      return el('li', {},
        el('span', { class: 'goal-name' }, hh.isMultiMember() ? `${hh.scopeLabel(g.scope)} · ${g.name}` : g.name,
          el('span', { class: 'rank-sub' }, `목표 ${formatWon(g.limit)} 이하 · 실제 ${formatWon(g.actual)}`)),
        el('span', { class: `goal-status ${cls}` }, label));
    })),
    results.some((g) => g.status === 'in-progress') ? el('p', { class: 'card-desc' }, '진행 중인 달은 말일이 지나면 달성 여부가 확정돼요.') : null);
}

// ===========================================================================
// 설정: 비상금
// ===========================================================================
function emergencyFundCard() {
  const settings = getState().settings;
  const input = amountInput('emergencyFund', settings.emergencyFund || '');
  input.setAttribute('aria-label', '현재 비상금(예금액)');
  const ind = C.getIndicators(monthOf(todayISO()));
  const form = el('form', {
    class: 'inline-add',
    onsubmit: (e) => {
      e.preventDefault();
      showFieldError(card, null);
      try {
        const value = C.setEmergencyFund(input.value === '' ? 0 : parseAmount(input.value));
        toast(value ? `비상금 ${formatWon(value)}을 저장했어요.` : '비상금을 비웠어요.');
      } catch (err) {
        if (err instanceof C.StrategyError) showFieldError(card, 'emergencyFund', err.message);
      }
    },
  }, el('div', { class: 'input-suffix' }, input, el('span', { 'aria-hidden': 'true' }, '원')),
  el('button', { type: 'submit', class: 'btn btn-small' }, '저장'));

  const card = el('section', { class: 'card' },
    el('h2', { class: 'card-title' }, '비상금 (현재 예금액)'),
    el('p', { class: 'card-desc' }, '전략 추천에서 "비상금 보유 개월 수"를 계산할 때 써요. 이 기기에만 저장돼요.'),
    form,
    fieldError('emergencyFund'),
    settings.emergencyFund > 0 && ind.avgExpense > 0
      ? el('p', { class: 'card-desc' }, `최근 월평균 지출의 ${(settings.emergencyFund / ind.avgExpense).toFixed(1)}개월치예요.`)
      : null);
  return card;
}

registerSection('home', () => myStrategiesCard({ asOfMonth: monthOf(todayISO()), context: 'home' }));
registerSection('settings', emergencyFundCard);
