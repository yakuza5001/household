// mode.js — 앱 모드: 가계부(개인·가구) ↔ 회계 장부(사업). 상단 버튼으로 바꾼다.
// 두 모드의 수입·지출은 서로 섞이지 않는다:
//   가계부  = state.transactions (수입 / 지출)
//   회계 장부 = state.business.entries (매출 / 매입·비용, 부가세)
// 모드는 settings.mode에 저장한다(기본값 목록에는 넣지 않고 읽을 때 'household'로 본다 — 화면 모드와 같은 방식).

import { getState, save } from './storage.js';
import { getBook } from './ledger.js';

export const MODES = {
  household: { label: '가계부', home: 'home', tabs: ['home', 'transactions', 'report'] },
  business: { label: '회계 장부', home: 'ledger', tabs: ['ledger', 'ledger-report'] },
};
/** 두 모드가 함께 쓰는 탭 */
export const SHARED_TABS = ['settings'];

export const getMode = () => (getState().settings?.mode === 'business' ? 'business' : 'household');

/** 그 탭이 속한 모드(공용 탭이면 null) */
export function modeOfTab(tab) {
  return Object.keys(MODES).find((m) => MODES[m].tabs.includes(tab)) ?? null;
}

/** 모드를 바꿔 저장한다. 회계 장부로 처음 들어가면 장부를 켠다. 바뀌었으면 true */
export function setMode(mode) {
  if (!Object.hasOwn(MODES, mode) || mode === getMode()) return false;
  getState().settings.mode = mode;
  if (mode === 'business') getBook().enabled = true;
  save();
  return true;
}
