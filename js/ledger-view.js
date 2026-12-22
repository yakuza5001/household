// ledger-view.js — 사업 장부(회계) 화면, 입력 폼, 설정 카드(사업 장부 켜기 · CSV 내보내기)
import { el, toast, openDialog, fieldError, showFieldError, formatWon, MINUS, registerRenderer, registerSection } from './views.js';
import * as L from './ledger.js';
import * as storage from './storage.js';
import * as tx from './transactions.js';
import * as cat from './categories.js';
import * as hh from './household.js';
import { todayISO, isValidDate } from './dates.js';

export const ledgerState = { unit: 'month', key: null, kind: '' };

const won = (n) => formatWon(n);
const signed = (n) => (n < 0 ? `${MINUS}${won(-n)}` : won(n));
// 표 안 숫자: '원' 없이(표 위에 '단위: 원')
const num = (n) => (n < 0 ? `${MINUS}${(-n).toLocaleString('ko-KR')}` : n.toLocaleString('ko-KR'));

/** 하단 '장부' 탭은 사업 장부를 켰을 때만 보인다. */
function syncLedgerTab() {
  const tab = document.getElementById('tab-ledger');
  if (tab) tab.hidden = !L.isEnabled();
  document.querySelector('.tab-bar')?.classList.toggle('has-ledger', L.isEnabled());
}

// ===========================================================================
// 장부 화면
// ===========================================================================
export function renderLedger() {
  syncLedgerTab();
  const screen = document.getElementById('screen-ledger');
  if (!screen) return;
  const focusedId = screen.contains(document.activeElement) ? document.activeElement.id : null;

  if (!L.isEnabled()) {
    screen.replaceChildren(el('section', { class: 'card' },
      el('h2', { class: 'card-title' }, '사업 장부가 꺼져 있어요'),
      el('p', { class: 'card-desc' }, '자영업·프리랜서라면 사업 장부를 켜고 매출·매입을 가계부와 따로 기록하세요. 부가세와 손익을 월·분기·연간으로 모아 보여 드려요.'),
      el('div', { class: 'btn-row' },
        el('button', { type: 'button', class: 'btn btn-primary', id: 'btn-ledger-enable', onclick: () => { L.setEnabled(true); toast('사업 장부를 켰어요.'); } }, '사업 장부 켜기'))));
    return;
  }

  const st = ledgerState;
  st.key ??= L.periodOf(st.unit, todayISO());
  const range = L.periodRange(st.unit, st.key);
  const inPeriod = L.listEntries({ from: range.from, to: range.to });
  const sum = L.summarizeEntries(inPeriod);
  const book = L.getBook();

  const setUnit = (unit) => { st.key = L.periodOf(unit, range.from); st.unit = unit; renderLedger(); };
  const go = (n) => { st.key = L.shiftPeriod(st.unit, st.key, n); renderLedger(); };

  // --- 머리: 기간 ---------------------------------------------------------
  const head = el('section', { class: 'card ledger-head' },
    el('div', { class: 'ledger-title-row' },
      el('h2', { class: 'card-title' }, book.name || '사업 장부'),
      el('span', { class: 'badge-soft' }, '가계부와 따로 관리')),
    el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '집계 단위' },
      L.UNITS.map((u) => el('label', { class: 'segment' },
        el('input', { type: 'radio', name: 'ledger-unit', id: `ledger-unit-${u.id}`, value: u.id, checked: st.unit === u.id, onchange: () => setUnit(u.id) }),
        el('span', {}, u.label)))),
    el('div', { class: 'month-nav' },
      el('button', { type: 'button', id: 'ledger-prev', class: 'icon-btn', 'aria-label': '이전 기간', onclick: () => go(-1) }, '‹'),
      el('div', { class: 'ledger-period' },
        el('h3', { class: 'month-label', 'aria-live': 'polite' }, range.label),
        range.note ? el('p', { class: 'card-desc' }, range.note) : null),
      el('button', { type: 'button', id: 'ledger-next', class: 'icon-btn', 'aria-label': '다음 기간', onclick: () => go(1) }, '›')));

  // --- 손익 요약 ----------------------------------------------------------
  const kpis = el('section', { class: 'card', 'aria-label': '손익 요약' },
    el('dl', { class: 'ledger-kpis' },
      el('div', {}, el('dt', {}, '매출'), el('dd', { class: 'amount-income' }, won(sum.sales.supply))),
      el('div', {}, el('dt', {}, '비용'), el('dd', { class: 'amount-expense' }, won(sum.cost))),
      el('div', { class: 'ledger-profit' }, el('dt', {}, sum.profit < 0 ? '손실' : '이익'),
        el('dd', { class: sum.profit < 0 ? 'amount-expense' : 'is-profit' }, signed(sum.profit)))),
    el('p', { class: 'card-desc' }, `부가세 제외(공급가액) 기준 · 매출 ${sum.sales.count}건, 매입·비용 ${sum.purchase.count}건 · 불공제 매입세액은 비용에 포함`),
    el('div', { class: 'btn-row ledger-actions' },
      el('button', { type: 'button', class: 'btn btn-primary', id: 'btn-ledger-sales', onclick: () => openEntryForm({ kind: 'sales' }) }, '+ 매출'),
      el('button', { type: 'button', class: 'btn', id: 'btn-ledger-purchase', onclick: () => openEntryForm({ kind: 'purchase' }) }, '+ 매입·비용'),
      el('button', {
        type: 'button', class: 'btn', id: 'btn-ledger-csv',
        onclick: () => exportLedgerCSV(inPeriod, range.label),
      }, '엑셀(CSV) 내보내기')));

  // --- 부가세 -------------------------------------------------------------
  const v = sum.vat;
  const vatCard = el('section', { class: 'card', 'aria-label': '부가세 예상' },
    el('h2', { class: 'card-title' }, '부가세 예상'),
    el('dl', { class: 'ledger-dl' },
      el('div', {}, el('dt', {}, '매출세액'), el('dd', {}, won(v.output))),
      el('div', {}, el('dt', {}, '공제 매입세액'), el('dd', {}, `${MINUS}${won(v.input)}`)),
      v.nonDeductible ? el('div', { class: 'muted' }, el('dt', {}, '불공제 매입세액'), el('dd', {}, won(v.nonDeductible))) : null,
      el('div', { class: 'ledger-total' },
        el('dt', {}, v.payable < 0 ? '환급 예상' : '납부 예상'),
        el('dd', {}, won(Math.abs(v.payable))))),
    el('p', { class: 'card-desc' }, '일반과세자 기준 예상치예요. 세금계산서·카드 매출전표·현금영수증이 있는 과세 매입만 공제로 계산하고, 접대비는 불공제로 봅니다. 실제 신고는 홈택스나 세무 전문가와 확인하세요.'));

  // --- 월별 손익(분기·연간) ------------------------------------------------
  const monthly = st.unit === 'month' ? null : (() => {
    const rows = L.byMonth(inPeriod, range.months);
    const max = Math.max(1, ...rows.map((r) => Math.max(r.sales, r.cost)));
    return el('section', { class: 'card', 'aria-label': '월별 손익' },
      el('div', { class: 'ledger-table-head' }, el('h2', { class: 'card-title' }, '월별 손익'), el('span', { class: 'unit-note' }, '단위: 원')),
      el('div', { class: 'scroll' },
        el('table', { class: 'ledger-table' },
          el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, '월'), el('th', { scope: 'col' }, '매출'), el('th', { scope: 'col' }, '비용'), el('th', { scope: 'col' }, '이익'))),
          el('tbody', {}, rows.map((r) => el('tr', {},
            el('th', { scope: 'row' }, `${Number(r.month.slice(5))}월`),
            el('td', {}, num(r.sales), el('span', { class: 'mini-bar is-sales', style: `width:${(r.sales / max) * 100}%` })),
            el('td', {}, num(r.cost), el('span', { class: 'mini-bar is-cost', style: `width:${(r.cost / max) * 100}%` })),
            el('td', { class: r.profit < 0 ? 'amount-expense' : '' }, num(r.profit))))),
          el('tfoot', {}, el('tr', {},
            el('th', { scope: 'row' }, '합계'), el('td', {}, num(sum.sales.supply)), el('td', {}, num(sum.cost)),
            el('td', { class: sum.profit < 0 ? 'amount-expense' : '' }, num(sum.profit)))))));
  })();

  // --- 계정과목별 ----------------------------------------------------------
  const accountTable = (kind, title) => {
    const rows = L.byAccount(inPeriod, kind);
    if (!rows.length) return null;
    return el('div', { class: 'ledger-acc' },
      el('div', { class: 'ledger-table-head' }, el('h3', { class: 'stats-sub' }, title), el('span', { class: 'unit-note' }, '단위: 원')),
      el('div', { class: 'scroll' },
        el('table', { class: 'ledger-table' },
          el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, '계정과목'), el('th', { scope: 'col' }, '건수'), el('th', { scope: 'col' }, '공급가액'), el('th', { scope: 'col' }, '부가세'))),
          el('tbody', {}, rows.map((r) => el('tr', {},
            el('th', { scope: 'row' }, r.name), el('td', {}, `${r.count}`), el('td', {}, num(r.supply)), el('td', {}, num(r.vat))))))));
  };
  const accSales = accountTable('sales', '매출');
  const accCost = accountTable('purchase', '매입·비용');
  const accounts = accSales || accCost
    ? el('section', { class: 'card', 'aria-label': '계정과목별 합계' }, el('h2', { class: 'card-title' }, '계정과목별'), accSales, accCost)
    : null;

  // --- 거래 목록 -----------------------------------------------------------
  const counts = { '': inPeriod.length, sales: sum.sales.count, purchase: sum.purchase.count };
  const shown = st.kind ? inPeriod.filter((e) => e.kind === st.kind) : inPeriod;
  const list = el('section', { class: 'card', 'aria-label': '장부 거래' },
    el('h2', { class: 'card-title' }, '거래'),
    el('div', { class: 'chips', role: 'radiogroup', 'aria-label': '구분' },
      [['', '전체'], ['sales', '매출'], ['purchase', '매입·비용']].map(([k, text]) => el('label', { class: 'chip' },
        el('input', { type: 'radio', name: 'ledger-kind', id: `ledger-kind-${k || 'all'}`, value: k, checked: st.kind === k, onchange: () => { st.kind = k; renderLedger(); } }),
        el('span', {}, `${text} ${counts[k]}`)))),
    shown.length
      ? el('ul', { class: 'tx-list' }, shown.map(entryRow))
      : el('p', { class: 'empty-text' }, inPeriod.length ? '조건에 맞는 거래가 없어요.' : `${range.label}에는 장부 기록이 없어요. 위의 [+ 매출] [+ 매입·비용]으로 시작하세요.`));

  screen.replaceChildren(...[head, kpis, vatCard, monthly, accounts, list].filter(Boolean));
  if (focusedId) document.getElementById(focusedId)?.focus({ preventScroll: true });
}

function entryRow(e) {
  const acc = L.getAccount(e.accountId)?.name ?? e.accountId;
  const meta = [e.date.slice(5).replace('-', '.'), e.vendor, L.getEvidence(e.evidence)?.label, e.vatType === 'exempt' ? '면세' : null, e.memo].filter(Boolean).join(' · ');
  const sales = e.kind === 'sales';
  return el('li', {},
    el('button', {
      type: 'button', class: 'tx-row', onclick: () => openEntryForm({ id: e.id }),
      'aria-label': `${e.date} ${L.kindLabel(e.kind)} ${acc} ${won(e.amount)} 수정`,
    },
    el('span', { class: 'tx-main' }, el('span', { class: 'tx-title' }, acc), el('span', { class: 'tx-meta' }, meta)),
    el('span', { class: 'tx-side' },
      el('span', { class: `amount amount-${sales ? 'income' : 'expense'}` }, `${sales ? '+' : MINUS}${won(e.amount)}`),
      e.vat ? el('span', { class: 'tx-meta' }, `부가세 ${won(e.vat)}`) : null)));
}

async function exportLedgerCSV(list, label) {
  if (!list.length) { toast(`${label}에는 내보낼 장부 기록이 없어요.`); return; }
  const name = (L.getBook().name || '사업장부').replace(/[\\/:*?"<>|\s]+/g, '_');
  const ok = await storage.saveTextFile(`${name}-${label.replace(/\s+/g, '')}.csv`, L.ledgerCSV(list), 'text/csv');
  if (ok) toast(`${list.length}건을 CSV로 저장했어요.`);
}

// ===========================================================================
// 장부 입력 폼
// ===========================================================================
export function openEntryForm({ kind = 'sales', id = null, prefill = null } = {}) {
  const existing = id ? L.getEntry(id) : null;
  if (id && !existing) { toast('장부 거래를 찾을 수 없어요.', 'error'); return null; }
  const model = {
    kind: existing?.kind ?? prefill?.kind ?? kind,
    vatType: existing?.vatType ?? prefill?.vatType ?? 'taxable',
  };
  let vatTouched = Boolean(existing && existing.vatType === 'taxable' && existing.vat !== L.splitVat(existing.amount).vat);
  let deleteArmed = false;

  const title = () => `${L.kindLabel(model.kind)} ${existing ? '수정' : '추가'}`;
  const lastEvidence = (k) => L.listEntries({ kind: k })[0]?.evidence ?? (k === 'sales' ? 'tax-invoice' : 'card');

  const kindGroup = el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '구분' },
    L.KINDS.map((k) => el('label', { class: 'segment' },
      el('input', { type: 'radio', name: 'ledger-form-kind', id: `entry-kind-${k.id}`, value: k.id, checked: model.kind === k.id, onchange: () => setKind(k.id) }),
      el('span', {}, k.id === 'sales' ? '+ 매출' : `${MINUS} 매입·비용`))));

  const dateInput = el('input', { type: 'date', id: 'entry-date', class: 'input', required: true, value: existing?.date ?? prefill?.date ?? todayISO() });

  const fmt = (n) => (n ? Number(n).toLocaleString('ko-KR') : '');
  const digitsOf = (s) => Number(String(s).replace(/\D/g, '') || 0);
  const amountInput = el('input', {
    type: 'text', id: 'entry-amount', class: 'input input-amount', inputmode: 'numeric', autocomplete: 'off', placeholder: '0', required: true,
    value: fmt(existing?.amount ?? prefill?.amount),
    oninput: () => {
      const d = amountInput.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 11);
      amountInput.value = d ? Number(d).toLocaleString('ko-KR') : '';
      if (!vatTouched) syncVat();
      paintSupply();
    },
  });

  const vatGroup = el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '과세 구분' },
    L.VAT_TYPES.map((t) => el('label', { class: 'segment' },
      el('input', { type: 'radio', name: 'entry-vat-type', id: `entry-vat-${t.id}`, value: t.id, checked: model.vatType === t.id, onchange: () => { model.vatType = t.id; paintVatRow(); } }),
      el('span', {}, t.id === 'taxable' ? '과세' : '면세·영세'))));

  const vatInput = el('input', {
    type: 'text', id: 'entry-vat', class: 'input', inputmode: 'numeric', autocomplete: 'off',
    value: existing?.vatType === 'taxable' ? fmt(existing.vat) || '0' : '',
    oninput: () => {
      vatTouched = true;
      const d = vatInput.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 11);
      vatInput.value = d ? Number(d).toLocaleString('ko-KR') : '';
      paintSupply();
    },
  });
  const vatAuto = el('button', { type: 'button', class: 'btn btn-small', id: 'entry-vat-auto', onclick: () => { vatTouched = false; syncVat(); paintSupply(); } }, '자동 계산');
  const supplyText = el('p', { class: 'card-desc', id: 'entry-supply' });
  const vatRow = el('div', { class: 'field' },
    el('label', { class: 'field-label', for: 'entry-vat' }, '부가세 (합계에 포함된 금액)'),
    el('div', { class: 'inline-add' }, el('div', { class: 'input-suffix' }, vatInput, el('span', { 'aria-hidden': 'true' }, '원')), vatAuto),
    supplyText);

  const accountSelect = el('select', { id: 'entry-account', class: 'input' });
  const vendorList = el('datalist', { id: 'entry-vendor-list' });
  const vendorInput = el('input', { type: 'text', id: 'entry-vendor', class: 'input', maxlength: L.VENDOR_MAX * 2, list: 'entry-vendor-list', autocomplete: 'off', placeholder: '선택 입력 (상호·이름)', value: existing?.vendor ?? prefill?.vendor ?? '' });
  const evidenceSelect = el('select', { id: 'entry-evidence', class: 'input' }, L.EVIDENCE.map((e) => el('option', { value: e.id }, e.label)));
  evidenceSelect.value = existing?.evidence ?? prefill?.evidence ?? lastEvidence(model.kind);
  const memoInput = el('input', { type: 'text', id: 'entry-memo', class: 'input', maxlength: L.MEMO_MAX * 2, autocomplete: 'off', placeholder: '선택 입력', value: existing?.memo ?? prefill?.memo ?? '' });

  const body = el('div', { class: 'tx-form' },
    kindGroup, fieldError('kind'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '합계 금액 (부가세 포함)'),
      el('div', { class: 'input-suffix' }, amountInput, el('span', { 'aria-hidden': 'true' }, '원'))),
    fieldError('amount'),
    el('div', { class: 'field' }, el('span', { class: 'field-label' }, '과세 구분'), vatGroup), fieldError('vatType'),
    vatRow, fieldError('vat'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '날짜'), dateInput), fieldError('date'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '계정과목'), accountSelect), fieldError('accountId'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '거래처'), vendorInput, vendorList), fieldError('vendor'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '증빙'), evidenceSelect), fieldError('evidence'),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, '메모'), memoInput), fieldError('memo'));

  function syncVat() {
    const total = digitsOf(amountInput.value);
    vatInput.value = total ? L.splitVat(total).vat.toLocaleString('ko-KR') : '';
  }
  function paintSupply() {
    const total = digitsOf(amountInput.value);
    const vat = model.vatType === 'taxable' ? digitsOf(vatInput.value) : 0;
    supplyText.textContent = total ? `공급가액 ${won(Math.max(0, total - vat))} + 부가세 ${won(vat)}` : '합계를 넣으면 부가세(10/110)를 자동으로 나눠요.';
  }
  function paintVatRow() {
    vatRow.hidden = model.vatType !== 'taxable';
    if (model.vatType === 'taxable' && !vatTouched) syncVat();
    paintSupply();
  }
  function renderAccounts(keep) {
    accountSelect.replaceChildren(...L.accountsOf(model.kind).map((a) => el('option', { value: a.id }, a.nonDeductible ? `${a.name} (매입세액 불공제)` : a.name)));
    if (keep && L.getAccount(keep)?.kind === model.kind) accountSelect.value = keep;
    vendorList.replaceChildren(...L.recentVendors(model.kind).map((v) => el('option', { value: v })));
  }
  function setKind(k) {
    model.kind = k;
    renderAccounts();
    if (!existing) evidenceSelect.value = lastEvidence(k);
    const t = body.closest('dialog')?.querySelector('.dialog-title');
    if (t) t.textContent = title();
  }

  renderAccounts(existing?.accountId ?? prefill?.accountId);
  paintVatRow();

  const actions = [
    ...(existing ? [{ label: '삭제', value: 'delete', kind: 'danger' }] : []),
    { label: '취소', value: 'cancel' },
    { label: '저장', value: 'save', kind: 'primary' },
  ];

  return openDialog({
    title: title(),
    body,
    actions,
    className: 'dialog-sheet',
    onAction: (value) => {
      if (value === 'delete') {
        // window.confirm은 일부 환경(앱 내 보기 등)에서 막혀 있어서 두 번 누르기로 확인한다.
        if (!deleteArmed) {
          deleteArmed = true;
          const btn = body.closest('dialog')?.querySelector('.dialog-footer .btn-danger');
          if (btn) btn.textContent = '한 번 더 누르면 삭제';
          return false;
        }
        L.deleteEntry(existing.id);
        toast('삭제했어요.');
        return true;
      }
      const input = {
        kind: model.kind,
        date: dateInput.value,
        amount: amountInput.value,
        vatType: model.vatType,
        vat: model.vatType === 'taxable' ? vatInput.value : undefined,
        accountId: accountSelect.value,
        vendor: vendorInput.value,
        evidence: evidenceSelect.value,
        memo: memoInput.value,
      };
      try {
        if (existing) L.updateEntry(existing.id, input);
        else L.addEntry(input);
      } catch (err) {
        if (err instanceof L.LedgerError) showFieldError(body, err.field, err.message);
        else { console.error(err); toast('저장 중 오류가 났어요.', 'error'); }
        return false;
      }
      toast(existing ? '수정했어요.' : '장부에 기록했어요.');
      return true;
    },
  });
}

// ===========================================================================
// 설정: 사업 장부 켜기 · 엑셀(CSV) 내보내기
// ===========================================================================
function businessCard() {
  const book = L.getBook();
  const nameInput = el('input', { type: 'text', id: 'business-name', class: 'input', maxlength: L.NAME_MAX * 2, placeholder: '예: ○○상회 (선택)', value: book.name, autocomplete: 'organization' });
  return el('section', { class: 'card', id: 'business-card', 'aria-labelledby': 'business-title' },
    el('h2', { class: 'card-title', id: 'business-title' }, '사업 장부 (회계)'),
    el('p', { class: 'card-desc' }, '자영업·프리랜서용이에요. 켜면 하단에 [장부] 탭이 생기고, 매출·매입을 가계부와 따로 기록해 부가세·손익을 월·분기·연간으로 모아 봐요. 가계부 리포트와 절감 추천에는 섞이지 않아요.'),
    el('label', { class: 'switch-row' },
      el('input', {
        type: 'checkbox', id: 'business-enabled', role: 'switch', checked: book.enabled,
        onchange: (e) => { L.setEnabled(e.currentTarget.checked); toast(e.currentTarget.checked ? '사업 장부를 켰어요. 하단 [장부] 탭을 눌러 보세요.' : '사업 장부를 껐어요. 기록은 그대로 남아 있어요.'); },
      }),
      el('span', {}, '사업 장부 사용')),
    book.enabled ? el('div', { class: 'field' },
      el('label', { class: 'field-label', for: 'business-name' }, '상호'),
      el('div', { class: 'inline-add' }, nameInput,
        el('button', {
          type: 'button', class: 'btn btn-small', id: 'btn-business-name',
          onclick: () => { try { L.setBusinessName(nameInput.value); toast('상호를 저장했어요.'); } catch (err) { toast(err.message, 'error'); } },
        }, '저장'))) : null,
    book.entries.length ? el('p', { class: 'card-desc' }, `장부 기록 ${book.entries.length.toLocaleString('ko-KR')}건`) : null);
}

const PAYMENT_LABEL = () => Object.fromEntries((tx.PAYMENT_METHODS ?? []).map((p) => [p.id, p.label]));

export function personalCSV(list) {
  const multi = hh.isMultiMember();
  const pay = PAYMENT_LABEL();
  const header = ['날짜', '구분', '대분야', '소분야', '금액', '결제수단', ...(multi ? ['구성원'] : []), '메모', '영수증'];
  const rows = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt ?? 0) - (b.createdAt ?? 0)))
    .map((t) => {
      const c = cat.getCategory(t.categoryId);
      return [
        t.date, t.type === 'income' ? '수입' : '지출', c?.name ?? '', c?.subs.find((s) => s.id === t.subId)?.name ?? '',
        t.amount, pay[t.payment] ?? '', ...(multi ? [hh.ownerLabel(t.owner)] : []), t.memo ?? '', t.receiptThumb ? '있음' : '',
      ];
    });
  return L.csvText(header, rows);
}

function csvCard() {
  const month = todayISO().slice(0, 7);
  const fromInput = el('input', { type: 'month', id: 'csv-from', class: 'input', value: month });
  const toInput = el('input', { type: 'month', id: 'csv-to', class: 'input', value: month });
  const range = () => {
    const from = fromInput.value; const to = toInput.value;
    if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to)) { toast('기간을 YYYY-MM 형식으로 골라 주세요.', 'error'); return null; }
    const [a, b] = from <= to ? [from, to] : [to, from];
    const last = new Date(Number(b.slice(0, 4)), Number(b.slice(5)), 0).getDate();
    const r = { from: `${a}-01`, to: `${b}-${String(last).padStart(2, '0')}`, label: a === b ? a : `${a}_${b}` };
    return isValidDate(r.from) && isValidDate(r.to) ? r : null;
  };
  const exportPersonal = async () => {
    const r = range(); if (!r) return;
    const list = storage.getState().transactions.filter((t) => t.date >= r.from && t.date <= r.to);
    if (!list.length) { toast('그 기간에는 가계부 기록이 없어요.'); return; }
    if (await storage.saveTextFile(`가계부-${r.label}.csv`, personalCSV(list), 'text/csv')) toast(`${list.length}건을 CSV로 저장했어요.`);
  };
  const exportBusiness = async () => {
    const r = range(); if (!r) return;
    await exportLedgerCSV(L.listEntries({ from: r.from, to: r.to }), r.label);
  };
  return el('section', { class: 'card', id: 'csv-card', 'aria-labelledby': 'csv-title' },
    el('h2', { class: 'card-title', id: 'csv-title' }, '엑셀(CSV) 내보내기'),
    el('p', { class: 'card-desc' }, '고른 기간의 기록을 엑셀에서 바로 열리는 CSV 파일로 저장해요(한글 깨짐 없음). 세무사 전달이나 장부 보관용으로 쓰세요.'),
    el('div', { class: 'csv-range' },
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, '시작 달'), fromInput),
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, '끝 달'), toInput)),
    el('div', { class: 'btn-row' },
      el('button', { type: 'button', class: 'btn', id: 'btn-csv-personal', onclick: exportPersonal }, '가계부 내역 CSV'),
      L.isEnabled() ? el('button', { type: 'button', class: 'btn', id: 'btn-csv-business', onclick: exportBusiness }, '사업 장부 CSV') : null));
}

registerRenderer('ledger', renderLedger);
registerSection('settings', businessCard);
registerSection('settings', csvCard);
