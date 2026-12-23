// ledger.js — 사업 장부(회계): 매출·매입/비용, 부가세, 증빙, 기간(월·분기·연간) 집계, CSV
// DOM을 쓰지 않는다. 저장은 storage.save()로만 한다.
// 사업 장부는 가계부 거래(state.transactions)와 따로 state.business.entries에 둔다 →
// 개인·가구 리포트, 절감 컨설팅, 전략 계산에는 섞이지 않는다.
// 부가세 계산은 일반과세자 기준의 "예상치"다(실제 신고는 홈택스·세무 전문가 확인).

import { getState, save } from './storage.js';
import { isValidDate, todayISO } from './dates.js';

export const VAT_RATE = 10; // %
export const VENDOR_MAX = 30;
export const MEMO_MAX = 50;
export const NAME_MAX = 30;

export class LedgerError extends Error {
  constructor(field, message) {
    super(message);
    this.name = 'LedgerError';
    this.field = field;
  }
}

export const KINDS = [
  { id: 'sales', label: '매출' },
  { id: 'purchase', label: '매입·비용' },
];
export const kindLabel = (kind) => KINDS.find((k) => k.id === kind)?.label ?? kind;

/** 계정과목. nonDeductible: 매입세액 불공제(부가가치세법상 접대비 관련 등) */
export const ACCOUNTS = [
  { id: 'sales-goods', kind: 'sales', name: '상품매출' },
  { id: 'sales-service', kind: 'sales', name: '용역(서비스)매출' },
  { id: 'sales-other', kind: 'sales', name: '기타수익' },
  { id: 'cogs', kind: 'purchase', name: '상품·원재료 매입' },
  { id: 'outsourcing', kind: 'purchase', name: '외주비' },
  { id: 'salary', kind: 'purchase', name: '급여' },
  { id: 'welfare', kind: 'purchase', name: '복리후생비' },
  { id: 'rent', kind: 'purchase', name: '임차료' },
  { id: 'utility', kind: 'purchase', name: '수도광열비' },
  { id: 'telecom', kind: 'purchase', name: '통신비' },
  { id: 'supplies', kind: 'purchase', name: '소모품비' },
  { id: 'travel', kind: 'purchase', name: '여비교통비' },
  { id: 'vehicle', kind: 'purchase', name: '차량유지비' },
  { id: 'entertainment', kind: 'purchase', name: '접대비', nonDeductible: true },
  { id: 'advertising', kind: 'purchase', name: '광고선전비' },
  { id: 'fees', kind: 'purchase', name: '지급수수료' },
  { id: 'insurance', kind: 'purchase', name: '보험료' },
  { id: 'taxes', kind: 'purchase', name: '세금과공과' },
  { id: 'other-expense', kind: 'purchase', name: '기타비용' },
];
export const accountsOf = (kind) => ACCOUNTS.filter((a) => a.kind === kind);
export const getAccount = (id) => ACCOUNTS.find((a) => a.id === id) ?? null;

/** 증빙. qualified: 매입세액 공제가 되는 적격증빙 */
export const EVIDENCE = [
  { id: 'tax-invoice', label: '세금계산서', qualified: true },
  { id: 'card', label: '카드 매출전표', qualified: true },
  { id: 'cash-receipt', label: '현금영수증', qualified: true },
  { id: 'simple', label: '간이영수증', qualified: false },
  { id: 'none', label: '증빙 없음', qualified: false },
];
export const getEvidence = (id) => EVIDENCE.find((e) => e.id === id) ?? null;

export const VAT_TYPES = [
  { id: 'taxable', label: '과세 (부가세 10% 포함)' },
  { id: 'exempt', label: '면세·영세' },
];

// ---------------------------------------------------------------------------
// 장부 상태
// ---------------------------------------------------------------------------
/** state.business를 꺼낸다(없거나 빠진 값은 채움 — 제자리 수정). */
export function getBook(state = getState()) {
  if (!state.business || typeof state.business !== 'object') state.business = {};
  const b = state.business;
  if (typeof b.enabled !== 'boolean') b.enabled = false;
  if (typeof b.name !== 'string') b.name = '';
  if (!Array.isArray(b.entries)) b.entries = [];
  return b;
}

export const isEnabled = () => getBook().enabled;

export function setEnabled(on) {
  getBook().enabled = Boolean(on);
  save();
}

export function setBusinessName(name) {
  const clean = String(name ?? '').trim();
  if ([...clean].length > NAME_MAX) throw new LedgerError('name', `상호는 ${NAME_MAX}자까지 쓸 수 있어요.`);
  getBook().name = clean;
  save();
}

// ---------------------------------------------------------------------------
// 부가세
// ---------------------------------------------------------------------------
/**
 * 부가세 포함 합계를 공급가액·부가세로 나눈다. 면세는 부가세 0.
 * 과세: 부가세 = round(합계 × 10 / 110)
 */
export function splitVat(amount, vatType = 'taxable') {
  const total = Math.round(Number(amount) || 0);
  const vat = vatType === 'taxable' ? Math.round((total * VAT_RATE) / (100 + VAT_RATE)) : 0;
  return { supply: total - vat, vat, total };
}

// ---------------------------------------------------------------------------
// 입력 검증
// ---------------------------------------------------------------------------
function parseWon(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value) : NaN;
  const digits = String(value ?? '').replace(/[,\s원]/g, '');
  return /^\d+$/.test(digits) ? Number(digits) : NaN;
}

/**
 * @param {{ kind, date, amount, accountId, vatType?, vat?, vendor?, evidence?, memo? }} input
 *   amount: 부가세 포함 합계(원). vat를 비우면 자동 계산, 넣으면 그 값(세금계산서 금액 그대로 등).
 */
export function normalizeEntry(input) {
  const kind = input.kind;
  if (!KINDS.some((k) => k.id === kind)) throw new LedgerError('kind', '매출인지 매입·비용인지 골라 주세요.');

  const date = String(input.date ?? '');
  if (!isValidDate(date)) throw new LedgerError('date', '날짜를 확인해 주세요.');

  const amount = parseWon(input.amount);
  if (!Number.isInteger(amount) || amount < 1) throw new LedgerError('amount', '금액을 1원 이상 입력해 주세요.');
  if (amount > 99_999_999_999) throw new LedgerError('amount', '금액이 너무 커요.');

  const account = getAccount(input.accountId);
  if (!account || account.kind !== kind) throw new LedgerError('accountId', '계정과목을 골라 주세요.');

  const vatType = input.vatType ?? 'taxable';
  if (!VAT_TYPES.some((v) => v.id === vatType)) throw new LedgerError('vatType', '과세 구분을 골라 주세요.');

  let vat = splitVat(amount, vatType).vat;
  const rawVat = input.vat;
  if (vatType === 'taxable' && rawVat !== undefined && rawVat !== null && String(rawVat).trim() !== '') {
    const v = parseWon(rawVat);
    if (!Number.isInteger(v) || v < 0 || v >= amount) throw new LedgerError('vat', '부가세는 0원 이상, 합계보다 작아야 해요.');
    vat = v;
  }

  const evidence = input.evidence || 'none';
  if (!getEvidence(evidence)) throw new LedgerError('evidence', '증빙 종류를 골라 주세요.');

  const vendor = String(input.vendor ?? '').trim();
  if ([...vendor].length > VENDOR_MAX) throw new LedgerError('vendor', `거래처는 ${VENDOR_MAX}자까지 쓸 수 있어요.`);
  const memo = String(input.memo ?? '').trim();
  if ([...memo].length > MEMO_MAX) throw new LedgerError('memo', `메모는 ${MEMO_MAX}자까지 쓸 수 있어요.`);

  return { kind, date, amount, accountId: account.id, vatType, vat, vendor, evidence, memo };
}

// ---------------------------------------------------------------------------
// 쓰기
// ---------------------------------------------------------------------------
const newId = () => `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const getEntry = (id) => getBook().entries.find((e) => e.id === id) ?? null;

export function addEntry(input) {
  const entry = { id: newId(), ...normalizeEntry(input), createdAt: Date.now() };
  getBook().entries.push(entry);
  save();
  return getEntry(entry.id);
}

export function updateEntry(id, input) {
  const entry = getEntry(id);
  if (!entry) throw new LedgerError(null, '장부 거래를 찾을 수 없어요.');
  Object.assign(entry, normalizeEntry(input));
  save();
  return getEntry(id);
}

export function deleteEntry(id) {
  const book = getBook();
  const i = book.entries.findIndex((e) => e.id === id);
  if (i === -1) return false;
  book.entries.splice(i, 1);
  save();
  return true;
}

/** 여러 건을 한 번에 기록(사진의 거래내역 등). 하나라도 틀리면 아무것도 기록하지 않는다. */
export function addEntries(inputs) {
  const now = Date.now();
  const entries = inputs.map((input, i) => ({ id: newId(), ...normalizeEntry(input), createdAt: now + i }));
  getBook().entries.push(...entries);
  save();
  return entries.map((e) => getEntry(e.id));
}

/** 여러 건 삭제(되돌리기용). 지운 건수 */
export function deleteEntries(ids) {
  const book = getBook();
  const drop = new Set(ids);
  const before = book.entries.length;
  book.entries = book.entries.filter((e) => !drop.has(e.id));
  const n = before - book.entries.length;
  if (n) save();
  return n;
}

/** 그 구분에서 마지막으로 쓴 계정과목(없으면 첫 계정) */
export function lastAccount(kind) {
  const last = [...getBook().entries].filter((e) => e.kind === kind).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
  return last?.accountId ?? accountsOf(kind)[0]?.id ?? null;
}

/** 그 구분에서 마지막으로 쓴 증빙(없으면 매출 세금계산서, 매입 카드) */
export function lastEvidence(kind) {
  const last = [...getBook().entries].filter((e) => e.kind === kind).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
  return last?.evidence ?? (kind === 'sales' ? 'tax-invoice' : 'card');
}

/** 자주 쓴 거래처(최근 순, 중복 없음) */
export function recentVendors(kind, limit = 20) {
  const seen = new Set();
  return [...getBook().entries]
    .filter((e) => (!kind || e.kind === kind) && e.vendor)
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .map((e) => e.vendor)
    .filter((v) => !seen.has(v) && seen.add(v))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// 기간: 월(YYYY-MM) · 분기(YYYY-Qn) · 연간(YYYY)
// ---------------------------------------------------------------------------
export const UNITS = [
  { id: 'month', label: '월' },
  { id: 'quarter', label: '분기' },
  { id: 'year', label: '연간' },
];

const pad = (n) => String(n).padStart(2, '0');

/** 날짜가 속한 기간 키 */
export function periodOf(unit, date = todayISO()) {
  const y = date.slice(0, 4);
  const m = Number(date.slice(5, 7));
  if (unit === 'year') return y;
  if (unit === 'quarter') return `${y}-Q${Math.ceil(m / 3)}`;
  return date.slice(0, 7);
}

/** @returns {{ from: string, to: string, months: string[], label: string, note: string }} */
export function periodRange(unit, key) {
  const y = Number(key.slice(0, 4));
  let startM; let count;
  if (unit === 'year') { startM = 1; count = 12; }
  else if (unit === 'quarter') { const q = Number(key.slice(6)); startM = (q - 1) * 3 + 1; count = 3; }
  else { startM = Number(key.slice(5, 7)); count = 1; }
  const months = Array.from({ length: count }, (_, i) => `${y}-${pad(startM + i)}`);
  const last = months.at(-1);
  const lastDay = new Date(y, Number(last.slice(5)), 0).getDate();
  let label; let note = '';
  if (unit === 'year') { label = `${y}년`; note = '부가세 1기(1~6월) · 2기(7~12월)'; }
  else if (unit === 'quarter') {
    const q = Number(key.slice(6));
    label = `${y}년 ${q}분기`;
    note = `${startM}~${startM + 2}월 · 부가세 ${q <= 2 ? 1 : 2}기 ${q % 2 ? '예정' : '확정'}`;
  } else label = `${y}년 ${startM}월`;
  return { from: `${months[0]}-01`, to: `${last}-${pad(lastDay)}`, months, label, note };
}

export function shiftPeriod(unit, key, n) {
  if (unit === 'year') return String(Number(key) + n);
  if (unit === 'quarter') {
    const idx = Number(key.slice(0, 4)) * 4 + Number(key.slice(6)) - 1 + n;
    return `${Math.floor(idx / 4)}-Q${(idx % 4) + 1}`;
  }
  const idx = Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1 + n;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

/** 기간·구분으로 거래를 고른다. 최신 날짜 → 최근 입력 순 */
export function listEntries({ from, to, kind } = {}, entries = getBook().entries) {
  return entries
    .filter((e) => (!from || e.date >= from) && (!to || e.date <= to) && (!kind || e.kind === kind))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt ?? 0) - (a.createdAt ?? 0)));
}

// ---------------------------------------------------------------------------
// 집계
// ---------------------------------------------------------------------------
const supplyOf = (e) => e.amount - (e.vat ?? 0);

/** 매입세액 공제 여부: 과세 + 적격증빙 + 불공제 계정이 아님 */
export function isDeductible(e) {
  return e.kind === 'purchase' && e.vatType === 'taxable' && (e.vat ?? 0) > 0
    && Boolean(getEvidence(e.evidence)?.qualified) && !getAccount(e.accountId)?.nonDeductible;
}

/**
 * @returns {{ sales: {count, supply, vat, total}, purchase: {count, supply, vat, total}, profit: number,
 *   vat: { output: number, input: number, nonDeductible: number, payable: number } }}
 *   profit = 매출 공급가액 − 매입·비용 공급가액 (부가세 제외)
 *   payable = 매출세액 − 공제 매입세액 (음수면 환급 예상)
 *   불공제 매입세액은 공제가 안 되므로 비용에 더한다.
 */
export function summarizeEntries(list) {
  const blank = () => ({ count: 0, supply: 0, vat: 0, total: 0 });
  const out = { sales: blank(), purchase: blank() };
  let input = 0; let nonDeductible = 0;
  for (const e of list) {
    const s = out[e.kind];
    if (!s) continue;
    s.count += 1;
    s.supply += supplyOf(e);
    s.vat += e.vat ?? 0;
    s.total += e.amount;
    if (e.kind === 'purchase') {
      if (isDeductible(e)) input += e.vat;
      else nonDeductible += e.vat ?? 0;
    }
  }
  const cost = out.purchase.supply + nonDeductible;
  return {
    ...out,
    cost,
    profit: out.sales.supply - cost,
    vat: { output: out.sales.vat, input, nonDeductible, payable: out.sales.vat - input },
  };
}

/** 계정과목별 합계(구분별, 합계 큰 순) */
export function byAccount(list, kind) {
  const map = new Map();
  for (const e of list) {
    if (e.kind !== kind) continue;
    const row = map.get(e.accountId) ?? { accountId: e.accountId, name: getAccount(e.accountId)?.name ?? e.accountId, count: 0, supply: 0, vat: 0, total: 0 };
    row.count += 1;
    row.supply += supplyOf(e);
    row.vat += e.vat ?? 0;
    row.total += e.amount;
    map.set(e.accountId, row);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

/** 월별 손익(공급가액 기준) */
export function byMonth(list, months) {
  return months.map((month) => {
    const s = summarizeEntries(list.filter((e) => e.date.startsWith(month)));
    return { month, sales: s.sales.supply, cost: s.cost, profit: s.profit, payable: s.vat.payable };
  });
}

// ---------------------------------------------------------------------------
// CSV (엑셀에서 한글이 깨지지 않도록 UTF-8 BOM + CRLF)
// ---------------------------------------------------------------------------
function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  // 수식 주입 방지: =, +, -, @ 로 시작하는 글자 칸은 앞에 ' (숫자는 그대로)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** @param {string[]} header @param {Array<Array<string|number>>} rows */
export function csvText(header, rows) {
  return `\uFEFF${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export const LEDGER_CSV_HEADER = ['날짜', '구분', '계정과목', '거래처', '증빙', '과세구분', '공급가액', '부가세', '합계', '매입세액공제', '메모'];

export function ledgerCSV(list) {
  const rows = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt ?? 0) - (b.createdAt ?? 0)))
    .map((e) => [
      e.date,
      kindLabel(e.kind),
      getAccount(e.accountId)?.name ?? e.accountId,
      e.vendor ?? '',
      getEvidence(e.evidence)?.label ?? '',
      e.vatType === 'taxable' ? '과세' : '면세',
      supplyOf(e),
      e.vat ?? 0,
      e.amount,
      e.kind === 'purchase' ? (isDeductible(e) ? '공제' : '불공제') : '',
      e.memo ?? '',
    ]);
  return csvText(LEDGER_CSV_HEADER, rows);
}
