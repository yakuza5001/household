// categories.js — 기본 대분야·소분야, 사용자 소분야 관리
// DOM을 쓰지 않는 데이터 로직만 둔다. 저장은 storage.save()로만 한다.
// 대분야는 고정(추가·삭제 불가): 월말 분석과 전략 추천이 대분야 id를 기준으로 동작한다.

import { getState, save } from './storage.js';

export const NAME_MIN = 1;
export const NAME_MAX = 20;

export class CategoryError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CategoryError';
  }
}

// ---------------------------------------------------------------------------
// 기본 대분야·소분야 (PRD F1 표). id는 이후 단계(리포트·컨설팅)가 참조하므로 바꾸지 않는다.
// ---------------------------------------------------------------------------
const DEFAULT_TABLE = [
  ['expense', 'exp-food', '식비', [['grocery', '식료품'], ['dining', '외식'], ['delivery', '배달'], ['cafe', '카페·간식']]],
  ['expense', 'exp-housing', '주거·통신', [['rent', '월세·관리비'], ['utility', '공과금'], ['phone', '통신비'], ['internet', '인터넷'],
    ['electric', '전기요금'], ['gas', '가스요금'], ['water', '수도요금'], ['tv', 'TV·OTT'], ['device', '휴대폰 할부'], ['rental', '렌탈(정수기 등)']]],
  ['expense', 'exp-transport', '교통·차량', [['transit', '대중교통'], ['taxi', '택시'], ['fuel', '주유'], ['parking', '주차·통행료'], ['car-care', '차량 정비'], ['car-insurance', '자동차 보험']]],
  ['expense', 'exp-living', '생활용품', [['daily', '생필품'], ['appliance', '가구·가전'], ['kitchen', '주방용품'], ['baby', '육아용품'], ['pet', '반려동물']]],
  ['expense', 'exp-fashion', '의류·미용', [['clothes', '의류'], ['shoes', '신발·잡화'], ['salon', '미용실'], ['cosmetics', '화장품']]],
  ['expense', 'exp-health', '건강·의료', [['hospital', '병원'], ['pharmacy', '약국'], ['fitness', '운동'], ['supplement', '영양제']]],
  ['expense', 'exp-edu', '교육·자기계발', [['books', '도서'], ['course', '강의'], ['cert', '자격증'], ['academy', '학원비'], ['tuition', '등록금']]],
  ['expense', 'exp-culture', '문화·여가', [['subscription', '구독서비스'], ['show', '영화·공연'], ['travel', '여행'], ['hobby', '취미']]],
  ['expense', 'exp-events', '경조사·선물', [['occasion', '경조사비'], ['gift', '선물'], ['donation', '기부'], ['allowance', '부모님 용돈']]],
  ['expense', 'exp-finance', '금융', [['insurance', '보험료'], ['loan-interest', '대출이자'], ['fee', '수수료']]],
  ['expense', 'exp-etc', '기타', [['uncategorized', '미분류']]],
  ['income', 'inc-salary', '근로소득', [['salary', '월급'], ['bonus', '상여금']]],
  ['income', 'inc-side', '사업·부수입', [['freelance', '프리랜서'], ['sidejob', '부업'], ['resale', '중고판매']]],
  ['income', 'inc-finance', '금융소득', [['interest', '이자'], ['dividend', '배당']]],
  ['income', 'inc-etc', '기타수입', [['allowance', '용돈'], ['refund', '환급'], ['other', '기타']]],
];

/** 기본 대분야·소분야의 새 사본을 만든다. */
export function createDefaultCategories() {
  return DEFAULT_TABLE.map(([type, id, name, subs]) => ({
    id,
    type,
    name,
    subs: subs.map(([key, subName]) => ({ id: `${id}-${key}`, name: subName, isCustom: false, hidden: false })),
  }));
}

const DEFAULT_ORDER = DEFAULT_TABLE.map(([, id]) => id);

/**
 * 최초 실행 시 기본 대분야·소분야를 만든다. 가져온 백업 등에서 기본 항목이 빠져 있으면 채운다.
 * (기본 소분야는 삭제할 수 없고 숨김만 가능하므로, 빠진 것은 다시 넣어도 안전하다.)
 * @returns {boolean} 변경해서 저장했으면 true
 */
export function ensureDefaultCategories() {
  const state = getState();
  let changed = false;

  for (const def of createDefaultCategories()) {
    const cat = state.categories.find((c) => c.id === def.id);
    if (!cat) {
      state.categories.push(def);
      changed = true;
      continue;
    }
    for (const sub of def.subs) {
      if (!cat.subs.some((s) => s.id === sub.id)) {
        cat.subs.push(sub);
        changed = true;
      }
    }
  }

  if (changed) {
    const rank = (id) => { const i = DEFAULT_ORDER.indexOf(id); return i === -1 ? Infinity : i; };
    state.categories.sort((a, b) => rank(a.id) - rank(b.id));
    save();
  }
  return changed;
}

// ---------------------------------------------------------------------------
// 조회
// ---------------------------------------------------------------------------
/** @param {'income'|'expense'} [type] */
export function getCategories(type) {
  const all = getState().categories;
  return type ? all.filter((c) => c.type === type) : all;
}

export function getCategory(categoryId) {
  return getState().categories.find((c) => c.id === categoryId) ?? null;
}

/** @returns {{ category: object, sub: object, index: number } | null} */
export function findSub(subId) {
  for (const category of getState().categories) {
    const index = category.subs.findIndex((s) => s.id === subId);
    if (index !== -1) return { category, sub: category.subs[index], index };
  }
  return null;
}

/**
 * 입력 화면에 보일 소분야(숨김 제외). includeSubId가 숨김이어도 포함한다(기존 거래 수정용).
 */
export function getVisibleSubs(categoryId, includeSubId = null) {
  const cat = getCategory(categoryId);
  if (!cat) return [];
  return cat.subs.filter((s) => !s.hidden || s.id === includeSubId);
}

/** 이 소분야를 쓰는 거래 수 */
export function countSubUsage(subId) {
  return getState().transactions.reduce((n, t) => n + (t.subId === subId ? 1 : 0), 0);
}

// ---------------------------------------------------------------------------
// 변경
// ---------------------------------------------------------------------------
function commit() {
  // 저장 실패 시 storage가 안내를 띄우고 상태를 되돌린다.
  if (!save()) throw new CategoryError('저장하지 못했어요.');
}

function requireSub(subId) {
  const found = findSub(subId);
  if (!found) throw new CategoryError('소분야를 찾을 수 없어요.');
  return found;
}

function normalizeName(name) {
  return String(name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

/**
 * 소분야 이름을 검사하고 정리된 이름을 돌려준다.
 * 1~20자, 같은 대분야 안 중복 금지(대소문자·앞뒤 공백 무시, 숨긴 소분야 포함).
 * @throws {CategoryError}
 */
export function validateSubName(categoryId, name, exceptSubId = null) {
  const cat = getCategory(categoryId);
  if (!cat) throw new CategoryError('대분야를 찾을 수 없어요.');

  const clean = normalizeName(name);
  const length = [...clean].length; // 이모지 등도 1자로
  if (length < NAME_MIN) throw new CategoryError('소분야 이름을 입력해 주세요.');
  if (length > NAME_MAX) throw new CategoryError(`소분야 이름은 ${NAME_MAX}자 이하로 입력해 주세요.`);

  const key = clean.toLowerCase();
  const dup = cat.subs.find((s) => s.id !== exceptSubId && normalizeName(s.name).toLowerCase() === key);
  if (dup) {
    throw new CategoryError(dup.hidden
      ? `'${cat.name}'에 숨겨 둔 '${dup.name}' 소분야가 있어요. 설정에서 다시 표시해 주세요.`
      : `'${cat.name}'에 이미 '${dup.name}' 소분야가 있어요.`);
  }
  return clean;
}

function newSubId(categoryId) {
  const ids = new Set(getCategory(categoryId).subs.map((s) => s.id));
  let id;
  do {
    id = `${categoryId}-c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  } while (ids.has(id));
  return id;
}

/**
 * 사용자 소분야를 대분야 끝에 추가한다.
 * @returns {object} 새 소분야
 */
export function addSub(categoryId, name) {
  const clean = validateSubName(categoryId, name);
  const sub = { id: newSubId(categoryId), name: clean, isCustom: true, hidden: false };
  getCategory(categoryId).subs.push(sub);
  commit();
  return findSub(sub.id).sub;
}

export function renameSub(subId, name) {
  const { category, sub } = requireSub(subId);
  const clean = validateSubName(category.id, name, subId);
  if (clean === sub.name) return sub;
  sub.name = clean;
  commit();
  return findSub(subId).sub;
}

/** 소분야를 같은 대분야 안에서 toIndex 위치로 옮긴다(범위를 벗어나면 양 끝으로). */
export function reorderSub(subId, toIndex) {
  const { category, index } = requireSub(subId);
  const target = Math.max(0, Math.min(category.subs.length - 1, toIndex));
  if (target === index) return;
  const [moved] = category.subs.splice(index, 1);
  category.subs.splice(target, 0, moved);
  commit();
}

/**
 * 기본 소분야를 숨기거나 다시 표시한다. 숨겨도 기존 거래는 그대로 유지된다.
 * 사용자 소분야는 숨기지 않고 삭제한다.
 */
export function hideSub(subId, hidden = true) {
  const { category, sub } = requireSub(subId);
  if (sub.isCustom) throw new CategoryError('직접 추가한 소분야는 숨기지 않고 삭제할 수 있어요.');
  if (sub.hidden === hidden) return;
  if (hidden && category.subs.filter((s) => !s.hidden).length <= 1) {
    throw new CategoryError('대분야마다 보이는 소분야가 최소 1개는 있어야 해요.');
  }
  sub.hidden = hidden;
  commit();
}

/** 삭제할 소분야의 거래를 옮길 수 있는 후보(같은 대분야, 자신 제외, 숨김 제외). 첫 항목이 기본값. */
export function getMoveTargets(subId) {
  const { category } = requireSub(subId);
  return category.subs.filter((s) => s.id !== subId && !s.hidden);
}

/**
 * 사용자 소분야를 삭제한다. 사용 중이면 거래를 moveToSubId(기본: 같은 대분야의 첫 소분야)로 옮긴 뒤 삭제.
 * @returns {{ moved: number, movedTo: object|null }}
 */
export function deleteSub(subId, moveToSubId = null) {
  const { category, sub } = requireSub(subId);
  if (!sub.isCustom) throw new CategoryError('기본 소분야는 삭제할 수 없어요. 대신 숨길 수 있어요.');

  const state = getState();
  const used = state.transactions.filter((t) => t.subId === subId);
  let movedTo = null;

  if (used.length > 0) {
    const targets = getMoveTargets(subId);
    movedTo = moveToSubId ? targets.find((s) => s.id === moveToSubId) : targets[0];
    if (!movedTo) throw new CategoryError('거래를 옮길 소분야는 같은 대분야의 다른 소분야여야 해요.');
    for (const t of used) {
      t.categoryId = category.id;
      t.subId = movedTo.id;
    }
  }

  category.subs.splice(category.subs.indexOf(sub), 1);
  commit();
  return { moved: used.length, movedTo };
}
