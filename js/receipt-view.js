// receipt-view.js — 사진(영수증·은행앱 화면·결제 문자 등)으로 기록: 사진 선택 → 전처리 → OCR → 확인 모달, 설정의 영수증 이미지 관리
// 인식 결과는 거래 입력 모달(한 건)이나 고르기 화면(여러 건)에 보여 줄 뿐, 사용자가 [저장]·[기록]을 눌러야만 기록된다.

import { getState, save } from './storage.js';
import { todayISO } from './dates.js';
import * as tx from './transactions.js';
import * as R from './receipt.js';
import * as cat from './categories.js';
import { el, openDialog, openTransactionForm, toast, registerSection, formatWon, MINUS } from './views.js';
import * as L from './ledger.js';
import { openEntryForm } from './ledger-view.js';

/** 이번 사진을 어디에 기록할지: 'household'(가계부 수입·지출) | 'business'(회계 장부 매출·매입) */
let scanTarget = 'household';

/** 결제수단 → 장부 증빙(카드만 확실히 알 수 있음, 나머지는 마지막에 쓴 증빙) */
const evidenceOf = (payment, kind) => (payment === 'card' || payment === 'debit' ? 'card' : L.lastEvidence(kind));
const kindOf = (type) => (type === 'income' ? 'sales' : 'purchase');
const vendorOf = (name) => [...String(name ?? '')].slice(0, L.VENDOR_MAX).join('');

const STATUS_TEXT = {
  'loading tesseract core': '글자 인식 엔진 준비 중',
  'initializing tesseract': '글자 인식 엔진 준비 중',
  'initialized tesseract': '글자 인식 엔진 준비 중',
  'loading language traineddata': '언어 데이터 내려받는 중 (처음 한 번)',
  'loading language traineddata (from cache)': '언어 데이터 불러오는 중',
  'loaded language traineddata': '언어 데이터 준비 완료',
  'initializing api': '인식 준비 중',
  'initialized api': '인식 준비 중',
  'recognizing text': '글자 읽는 중',
};

/** 진행 단계별 전체 진행률 구간: 준비(0~40%) → 인식(40~100%) */
function overallProgress(m) {
  const p = Number.isFinite(m.progress) ? m.progress : 0;
  return m.status === 'recognizing text' ? 0.4 + p * 0.6 : Math.min(0.4, p * 0.4);
}

/** 첫 사용 시 언어 데이터 다운로드 안내. 계속하면 true */
async function confirmFirstUse() {
  if (getState().settings.ocrNoticeSeen) return true;
  const result = await openDialog({
    title: '사진으로 기록 처음 사용',
    body: el('div', {},
      el('p', {}, '처음 한 번 글자 인식용 언어 데이터(한국어·영어, 약 10MB 이상)를 내려받아요. 와이파이에서 하시길 권해요.'),
      el('p', {}, '영수증, 은행·카드앱 화면 캡처, 결제 문자처럼 금액이 적힌 사진을 읽어요. 사진은 이 기기 안에서만 읽고, 외부로 보내지 않아요. 저장할 때는 작은 미리보기 이미지만 남겨요.'),
      el('p', { class: 'card-desc' }, '글자 인식은 100% 정확하지 않아요. 읽은 값을 꼭 확인한 뒤 저장해 주세요.')),
    actions: [{ label: '취소', value: 'cancel' }, { label: '내려받고 계속', value: 'ok', kind: 'primary' }],
  });
  if (result !== 'ok') return false;
  getState().settings.ocrNoticeSeen = true;
  save();
  return true;
}

/** OCR 진행 대화상자. { update, close, cancelled } */
function openProgress() {
  const bar = el('div', { class: 'progress-fill', style: 'width:0%' });
  const meter = el('div', {
    class: 'progress progress-lg', role: 'progressbar', 'aria-label': '사진 인식 진행률',
    'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0',
  }, bar);
  const status = el('p', { class: 'ocr-status', 'aria-live': 'polite' }, '사진 준비 중');
  const handle = { cancelled: false };

  const done = openDialog({
    title: '사진 읽는 중',
    body: el('div', { class: 'ocr-progress' }, status, meter,
      el('p', { class: 'card-desc' }, '사진은 이 기기 안에서만 처리돼요.')),
    actions: [{ label: '취소', value: 'cancel' }],
  });
  const dialog = document.querySelector('dialog:last-of-type');

  done.then((value) => {
    if (value === 'cancel') {
      handle.cancelled = true;
      R.cancelRecognition();
    }
  });
  handle.update = (m) => {
    const pct = Math.round(overallProgress(m) * 100);
    bar.style.width = `${pct}%`;
    meter.setAttribute('aria-valuenow', String(pct));
    status.textContent = `${STATUS_TEXT[m.status] ?? '처리 중'} · ${pct}%`;
  };
  handle.close = () => { if (dialog?.open) dialog.close('done'); };
  return handle;
}

/** 인식 결과에서 못 찾은 항목 → 모달에서 강조할 필드 이름 */
function missingFields(parsed) {
  const out = [];
  if (!parsed.found.amount) out.push('amount');
  if (!parsed.found.date) out.push('date');
  if (!parsed.found.category) out.push('categoryId');
  if (!parsed.found.payment) out.push('payment');
  if (!parsed.found.merchant) out.push('memo');
  return out;
}

function openManual(thumb, note) {
  if (scanTarget === 'business') {
    toast(note, 'error');
    openEntryForm({ kind: 'purchase', prefill: { date: todayISO() } });
    return;
  }
  openTransactionForm({
    type: 'expense',
    prefill: { date: todayISO() },
    receiptThumb: thumb,
    missing: ['amount', 'categoryId', 'payment', 'memo'],
    note,
  });
}

/**
 * 영수증 사진 한 장을 처리한다. 결과는 확인 모달로만 보여 주고 자동 저장하지 않는다.
 * @param {File} file
 */
export async function handleReceiptFile(file) {
  let image;
  try {
    image = await R.loadImage(file);
  } catch (err) {
    toast(err.message || '사진을 열 수 없어요.', 'error');
    return;
  }

  // 원본은 저장하지 않는다: 썸네일(400px, JPEG 0.6)과 OCR용 이미지만 만든다.
  const thumb = R.makeThumbnail(image);
  const canvas = R.preprocessForOcr(image);
  image.close?.();

  if (!R.isOcrAvailable()) {
    toast('글자 인식 엔진을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.', 'error');
    openManual(thumb, '글자 인식을 할 수 없어 사진만 붙였어요. 금액과 날짜를 직접 입력해 주세요.');
    return;
  }
  if (!(await confirmFirstUse())) return;

  const progress = openProgress();
  let text;
  try {
    text = await R.recognize(canvas, progress.update);
  } catch (err) {
    progress.close();
    if (progress.cancelled) return;
    console.error(err);
    toast(err instanceof R.ReceiptError ? err.message : '사진을 읽지 못했어요.', 'error');
    openManual(thumb, '사진을 읽지 못해 사진만 붙였어요. 금액과 날짜를 직접 입력해 주세요.');
    return;
  }
  progress.close();
  if (progress.cancelled) return;

  const state = getState();
  const parsed = R.parseReceiptText(text, {
    today: todayISO(),
    merchantMap: state.merchantMap,
    categories: state.categories,
    lastUsed: tx.lastUsedCategory('expense'),
  });
  if (parsed.kind === 'list') { openItemsPicker(parsed.items, scanTarget); return; }
  const type = parsed.type === 'income' ? 'income' : 'expense';
  if (scanTarget === 'business') {
    const kind = kindOf(type);
    openEntryForm({
      kind,
      prefill: {
        kind,
        date: parsed.date,
        amount: parsed.amount,
        vendor: vendorOf(parsed.merchant),
        evidence: evidenceOf(parsed.payment, kind),
      },
    });
    toast(parsed.found.amount ? '사진에서 읽은 값이에요. 계정과목·증빙을 확인한 뒤 저장해 주세요.' : '금액을 찾지 못했어요. 직접 입력해 주세요.', parsed.found.amount ? 'info' : 'error');
    return;
  }
  const category = type === 'income'
    ? R.suggestCategory(parsed.merchant, text, { merchantMap: state.merchantMap, categories: cat.getCategories('income'), lastUsed: tx.lastUsedCategory('income') })
    : { categoryId: parsed.categoryId, subId: parsed.subId };
  const missing = missingFields(parsed);
  const readNothing = !parsed.found.amount && !parsed.found.date && !parsed.found.merchant;

  openTransactionForm({
    type,
    prefill: {
      type,
      date: parsed.date,
      amount: parsed.amount,
      categoryId: category.categoryId,
      subId: category.subId,
      payment: parsed.payment,
      memo: parsed.merchant ?? '',
    },
    receiptThumb: thumb,
    missing,
    note: readNothing
      ? '글자를 거의 읽지 못했어요. 글자가 잘 보이게 다시 찍거나 화면을 캡처해 올리거나, 직접 입력해 주세요.'
      : `사진에서 읽은 값이에요. ${missing.length ? '노란 칸은 찾지 못한 항목이에요. ' : ''}확인한 뒤 저장해 주세요.`,
    // 사용자가 카테고리를 바꿔 저장하면 상호 → 소분야를 기억해 다음부터 먼저 추천
    onSaved: (saved) => {
      if (parsed.merchant && saved && saved.subId !== parsed.subId) R.learnMerchant(parsed.merchant, saved.subId);
    },
  });
}

// ---------------------------------------------------------------------------
// 여러 건(은행·카드앱 거래내역 캡처): 고르기 → 한 번에 기록
// ---------------------------------------------------------------------------
function shortDate(iso) {
  const [, m, d] = iso.split('-');
  return `${Number(m)}/${Number(d)}`;
}

/** 각 건의 대분야·소분야 추천: 학습한 상호 → 상호 키워드 → 최근 사용 */
function suggestFor(item) {
  const state = getState();
  const hit = R.suggestCategory(item.merchant ?? '', item.line ?? '', {
    merchantMap: state.merchantMap, categories: cat.getCategories(item.type), lastUsed: null,
  });
  return hit.categoryId ? { categoryId: hit.categoryId, subId: hit.subId } : tx.defaultCategoryFor(item.type);
}

/**
 * @param items 사진에서 찾은 여러 건
 * @param target 'household' → 가계부 거래(분야 추천), 'business' → 회계 장부(입금=매출, 출금=매입·비용)
 */
export function openItemsPicker(items, target = 'household') {
  const business = target === 'business';
  const rows = items.map((it) => (business
    ? { ...it, kind: kindOf(it.type), accountId: L.lastAccount(kindOf(it.type)) }
    : { ...it, ...suggestFor(it) }));
  const boxes = [];
  const summary = el('p', { class: 'pick-summary', 'aria-live': 'polite' });
  const updateSummary = () => {
    const picked = rows.filter((_, i) => boxes[i].checked);
    const out = picked.filter((r) => r.type === 'expense').reduce((a, r) => a + r.amount, 0);
    const inc = picked.filter((r) => r.type === 'income').reduce((a, r) => a + r.amount, 0);
    summary.textContent = business
      ? `${picked.length}건 선택 · 매입·비용 ${formatWon(out)}${inc ? ` · 매출 ${formatWon(inc)}` : ''}`
      : `${picked.length}건 선택 · 지출 ${formatWon(out)}${inc ? ` · 수입 ${formatWon(inc)}` : ''}`;
  };

  const list = el('ul', { class: 'pick-list' }, ...rows.map((r, i) => {
    const box = el('input', { type: 'checkbox', id: `pick-${i}`, checked: true, onchange: updateSummary });
    boxes.push(box);
    const found = business ? null : cat.findSub(r.subId);
    const catText = business ? `${L.kindLabel(r.kind)} › ${L.getAccount(r.accountId)?.name ?? ''}` : found ? `${found.category.name} › ${found.sub.name}` : '';
    return el('li', {},
      el('label', { class: 'pick-row', for: `pick-${i}` }, box,
        el('span', { class: 'pick-date' }, shortDate(r.date)),
        el('span', { class: 'pick-main' },
          el('span', { class: 'pick-name' }, r.merchant ?? (r.type === 'income' ? '입금' : '출금')),
          el('span', { class: 'pick-cat' }, catText)),
        el('span', { class: `pick-amount amount-${r.type}` }, `${r.type === 'income' ? '+' : MINUS}${formatWon(r.amount)}`)));
  }));
  updateSummary();

  openDialog({
    title: `사진에서 ${rows.length}건을 찾았어요`,
    className: 'dialog-pick',
    body: el('div', {},
      el('div', { class: 'notice', role: 'status' }, business
        ? '회계 장부에 기록할 내역을 고르세요. 입금은 매출, 출금은 매입·비용으로 넣고 계정과목은 마지막에 쓴 것으로 채워요. 기록한 뒤 [거래] 탭에서 고칠 수 있어요.'
        : '기록할 내역을 고르세요. 분야는 상호를 보고 추천했어요. 기록한 뒤 내역 탭에서 고칠 수 있어요.'),
      el('div', { class: 'btn-row pick-tools' },
        el('button', { type: 'button', class: 'btn btn-small', id: 'pick-all', onclick: () => { boxes.forEach((b) => { b.checked = true; }); updateSummary(); } }, '모두 선택'),
        el('button', { type: 'button', class: 'btn btn-small', id: 'pick-none', onclick: () => { boxes.forEach((b) => { b.checked = false; }); updateSummary(); } }, '모두 해제')),
      list, summary),
    actions: [{ label: '취소', value: 'cancel' }, { label: '선택한 내역 기록', value: 'ok', kind: 'primary' }],
    onAction: () => {
      const picked = rows.filter((_, i) => boxes[i].checked);
      if (!picked.length) { toast('기록할 내역을 하나 이상 골라 주세요.', 'error'); return false; }
      let saved;
      if (business) {
        try {
          saved = L.addEntries(picked.map((r) => ({
            kind: r.kind, date: r.date, amount: r.amount, accountId: r.accountId, vatType: 'taxable',
            vendor: vendorOf(r.merchant), evidence: L.lastEvidence(r.kind), memo: '',
          })));
        } catch (err) {
          toast(err.message || '기록하지 못했어요.', 'error');
          return false;
        }
        const ids = saved.map((e) => e.id);
        toast(`${ids.length}건을 장부에 기록했어요.`, 'info', {
          label: '되돌리기',
          onClick: () => { L.deleteEntries(ids); toast('기록을 되돌렸어요.'); },
        });
        return true;
      }
      try {
        saved = tx.addTransactions(picked.map((r) => ({
          type: r.type, date: r.date, amount: r.amount, categoryId: r.categoryId, subId: r.subId,
          payment: null, memo: (r.merchant ?? '').slice(0, tx.MEMO_MAX), owner: tx.lastUsedOwner(r.type),
        })));
      } catch (err) {
        toast(err.message || '기록하지 못했어요.', 'error');
        return false;
      }
      const ids = saved.map((t) => t.id);
      toast(`${ids.length}건을 기록했어요.`, 'info', {
        label: '되돌리기',
        onClick: () => { tx.removeTransactions(ids); toast('기록을 되돌렸어요.'); },
      });
      return true;
    },
  });
}

/** 홈의 [사진으로 기록]·장부의 [사진으로 장부 기록] → 사진 선택(모바일은 카메라·앨범 중 고르기) */
function startScan(event) {
  scanTarget = event?.detail?.target === 'business' ? 'business' : 'household';
  const input = document.getElementById('input-receipt');
  input.value = '';
  input.click();
}

export function bindReceipt() {
  const input = document.getElementById('input-receipt');
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) handleReceiptFile(file);
  });
  window.addEventListener('budget:scan-receipt', startScan);
}

// ---------------------------------------------------------------------------
// 설정: 영수증 이미지 일괄 삭제
// ---------------------------------------------------------------------------
function receiptSettingsCard() {
  const { count, bytes } = tx.receiptStats();
  return el('section', { class: 'card' },
    el('h2', { class: 'card-title' }, '영수증 이미지'),
    el('p', { class: 'card-desc' }, count
      ? `영수증 이미지 ${count}장이 약 ${(bytes / 1024).toLocaleString('ko-KR', { maximumFractionDigits: 0 })}KB를 쓰고 있어요. 지워도 거래 기록은 그대로 남아요.`
      : '저장된 영수증 이미지가 없어요.'),
    el('div', { class: 'btn-row' },
      el('button', {
        type: 'button', id: 'btn-clear-receipts', class: 'btn btn-danger', disabled: count === 0,
        onclick: () => {
          if (!window.confirm(`영수증 이미지 ${count}장을 모두 지울까요? 거래 기록은 남아요. 먼저 백업해 두면 안전해요.`)) return;
          try {
            const n = tx.clearReceiptThumbs();
            toast(`영수증 이미지 ${n}장을 지웠어요.`);
          } catch { /* storage가 안내 */ }
        },
      }, '영수증 이미지 모두 지우기')));
}

registerSection('settings', receiptSettingsCard);
