// household.js — 가구 구성원, 거래의 개인/공동 구분, 개인·가구 범위(scope) 계산
// DOM을 쓰지 않는다. 저장은 storage.save()로만 한다.
//
// 규칙
// - 거래의 owner: 'shared'(가구 공동) 또는 구성원 id. 값이 없으면(예전 기록) 공동으로 본다.
// - 가구(household) 범위: 가구 전체 수입·지출. 절감 규칙은 구성원이 2명 이상이면 "공동 지출"에만 적용한다
//   (개인 지출은 각자의 개인 추천에서 다룬다). 1명이면 지금까지처럼 모든 지출에 적용한다.
// - 개인(구성원 id) 범위: 본인 수입·지출 전액 + 공동 수입·지출의 1/N(가구 인원 수로 나눈 몫).
//   절감 규칙은 본인 개인 지출에만 적용한다.

import { getState, save } from './storage.js';

export const SHARED = 'shared';
export const HOUSEHOLD = 'household';
export const MEMBERS_MAX = 10;
export const MEMBER_NAME_MAX = 10;

export class HouseholdError extends Error {
  constructor(message) { super(message); this.name = 'HouseholdError'; }
}

export function createDefaultHousehold() {
  return { members: [{ id: 'm1', name: '나' }] };
}

/** @param {object} [settings] 없으면 저장된 설정 */
export function getMembers(settings = getState().settings) {
  const members = settings?.household?.members;
  return Array.isArray(members) && members.length ? members : createDefaultHousehold().members;
}

export const householdSize = (settings) => getMembers(settings).length;
export const isMultiMember = (settings) => householdSize(settings) > 1;

/** 거래의 소유: 'shared' 또는 구성원 id */
export function ownerOf(t) {
  return t.owner || SHARED;
}

export function ownerLabel(owner, settings) {
  if (!owner || owner === SHARED) return '공동';
  return getMembers(settings).find((m) => m.id === owner)?.name ?? '공동';
}

export function scopeLabel(scope, settings) {
  if (!scope || scope === HOUSEHOLD) return '가구 공동';
  return getMembers(settings).find((m) => m.id === scope)?.name ?? '가구 공동';
}

/** 존재하지 않는 구성원 범위는 가구 범위로 본다. */
export function normalizeScope(scope, settings) {
  if (!scope || scope === HOUSEHOLD) return HOUSEHOLD;
  return getMembers(settings).some((m) => m.id === scope) ? scope : HOUSEHOLD;
}

// ---------------------------------------------------------------------------
// 범위별 거래 (순수 함수)
// ---------------------------------------------------------------------------
/**
 * 절감 규칙(소액 반복·비중·급증·구독·배달)을 적용할 거래.
 * @returns {object[]}
 */
export function ruleTransactions(transactions, scope, settings) {
  const s = normalizeScope(scope, settings);
  if (s === HOUSEHOLD) {
    if (!isMultiMember(settings)) return transactions;
    return transactions.filter((t) => t.type === 'income' || ownerOf(t) === SHARED);
  }
  return transactions.filter((t) => ownerOf(t) === s);
}

/**
 * 수입·지출·잔액(적자, 저축률, 전략 지표, 전략 진행률)을 계산할 거래.
 * 개인 범위는 공동 거래를 가구 인원 수로 나눈 몫(소수 원 포함)을 더한다.
 */
export function budgetTransactions(transactions, scope, settings) {
  const s = normalizeScope(scope, settings);
  if (s === HOUSEHOLD) return transactions;
  const n = householdSize(settings);
  const out = [];
  for (const t of transactions) {
    const owner = ownerOf(t);
    if (owner === s) out.push(t);
    else if (owner === SHARED) out.push({ ...t, amount: t.amount / n, shareOf: n });
  }
  return out;
}

/** 범위별 비상금: 가구는 전체, 개인은 1/N */
export function scopedEmergencyFund(settings, scope) {
  const fund = Number(settings?.emergencyFund) || 0;
  return normalizeScope(scope, settings) === HOUSEHOLD ? fund : fund / householdSize(settings);
}

/**
 * 한 달의 가구 구성별 지출: 공동 / 구성원별 개인 / 1인당.
 * @returns {{ shared: number, members: { id, name, personal: number, withShare: number }[], perPerson: number, total: number }}
 */
export function getHouseholdBreakdown(month, transactions, settings) {
  const members = getMembers(settings);
  const n = members.length;
  const expenses = transactions.filter((t) => t.type === 'expense' && t.date.startsWith(`${month}-`));
  const byOwner = new Map();
  for (const t of expenses) {
    const owner = members.some((m) => m.id === ownerOf(t)) ? ownerOf(t) : SHARED;
    byOwner.set(owner, (byOwner.get(owner) ?? 0) + t.amount);
  }
  const shared = byOwner.get(SHARED) ?? 0;
  const total = expenses.reduce((a, t) => a + t.amount, 0);
  return {
    shared,
    total,
    perPerson: n ? total / n : total,
    members: members.map((m) => {
      const personal = byOwner.get(m.id) ?? 0;
      return { id: m.id, name: m.name, personal, withShare: personal + shared / n };
    }),
  };
}

// ---------------------------------------------------------------------------
// 구성원 관리 (저장)
// ---------------------------------------------------------------------------
function household() {
  const settings = getState().settings;
  if (!settings.household || !Array.isArray(settings.household.members) || !settings.household.members.length) {
    settings.household = createDefaultHousehold();
  }
  return settings.household;
}

function validateName(name, exceptId = null) {
  const clean = String(name ?? '').trim().replace(/\s+/g, ' ');
  const len = [...clean].length;
  if (len < 1 || len > MEMBER_NAME_MAX) throw new HouseholdError(`이름은 1~${MEMBER_NAME_MAX}자로 입력해 주세요.`);
  if (clean === '공동' || clean === '가구 공동') throw new HouseholdError(`'${clean}'은(는) 쓸 수 없는 이름이에요.`);
  if (household().members.some((m) => m.id !== exceptId && m.name === clean)) throw new HouseholdError('같은 이름의 구성원이 있어요.');
  return clean;
}

function commit() {
  if (!save()) throw new HouseholdError('저장하지 못했어요.');
}

export function addMember(name) {
  const h = household();
  if (h.members.length >= MEMBERS_MAX) throw new HouseholdError(`구성원은 최대 ${MEMBERS_MAX}명까지 넣을 수 있어요.`);
  const clean = validateName(name);
  const ids = new Set(h.members.map((m) => m.id));
  let k = h.members.length + 1;
  while (ids.has(`m${k}`)) k += 1;
  const member = { id: `m${k}`, name: clean };
  h.members.push(member);
  commit();
  return member;
}

export function renameMember(id, name) {
  const m = household().members.find((x) => x.id === id);
  if (!m) throw new HouseholdError('구성원을 찾을 수 없어요.');
  m.name = validateName(name, id);
  commit();
  return m;
}

/** 이 구성원의 거래 수 */
export function countMemberUsage(id) {
  return getState().transactions.filter((t) => t.owner === id).length;
}

/**
 * 구성원을 지운다(최소 1명은 남김). 그 구성원의 거래는 '공동'으로 옮기고,
 * 그 구성원 범위의 목표·전략은 지운다.
 * @returns {{ moved: number }}
 */
export function removeMember(id) {
  const state = getState();
  const h = household();
  if (h.members.length <= 1) throw new HouseholdError('구성원은 최소 1명이 있어야 해요.');
  if (!h.members.some((m) => m.id === id)) throw new HouseholdError('구성원을 찾을 수 없어요.');
  h.members = h.members.filter((m) => m.id !== id);
  let moved = 0;
  for (const t of state.transactions) {
    if (t.owner === id) { t.owner = SHARED; moved += 1; }
  }
  state.goals = state.goals.filter((g) => g.scope !== id);
  state.strategies = state.strategies.filter((s) => s.scope !== id);
  commit();
  return { moved };
}
