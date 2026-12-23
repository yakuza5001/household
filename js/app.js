// app.js — 진입점, 탭 전환, 초기화
import * as storage from './storage.js';
import { ensureDefaultCategories } from './categories.js';
import * as views from './views.js';
import { renderReport, maybeShowMonthlyPopup } from './report-view.js';
import { bindReceipt } from './receipt-view.js';
import { initTheme } from './theme.js'; // 화면 모드(라이트·다크) — 설정 카드를 맨 앞쪽에 등록
import './ledger-view.js'; // 사업 장부(회계) 화면·설정 카드 등록
import { isTodayOverridden, todayISO } from './dates.js';

const TABS = {
  home: '홈',
  transactions: '내역',
  report: '리포트',
  ledger: '장부',
  settings: '설정',
};
const DEFAULT_TAB = 'home';
// 상단 헤더 제목(하단 탭 이름과 다를 때만)
const APP_NAME = 'My Money Plan';
const HEADER_TITLES = { home: APP_NAME, ledger: '사업 장부' };

// ---------------------------------------------------------------------------
// 탭 전환 (URL 해시: #home, #transactions, #report, #setup)
// 설정 탭의 해시는 #setup (claude.ai에서 #settings는 예약어라서). 예전 #settings 링크도 받는다.
// ---------------------------------------------------------------------------
const HASH_ALIAS = { setup: 'settings' };
const hashOf = (tab) => (tab === 'settings' ? 'setup' : tab);

function tabFromHash() {
  const raw = location.hash.replace(/^#/, '');
  const name = HASH_ALIAS[raw] ?? raw;
  return Object.hasOwn(TABS, name) ? name : DEFAULT_TAB;
}

function showTab(name) {
  document.querySelectorAll('.screen').forEach((screen) => {
    screen.hidden = screen.dataset.tab !== name;
  });
  document.querySelectorAll('.tab').forEach((tab) => {
    if (tab.dataset.tab === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  const title = HEADER_TITLES[name] ?? TABS[name];
  document.getElementById('fab-add').hidden = !['home', 'transactions'].includes(name);
  document.getElementById('header-settings').hidden = name === 'settings';
  document.getElementById('screen-title').textContent = title;
  document.title = title === APP_NAME ? APP_NAME : `${title} · ${APP_NAME}`;
  window.scrollTo(0, 0);
  views.renderScreen(name); // 날짜가 바뀌었을 수 있으니 열 때마다 다시 그림
}

function onRoute() {
  const name = tabFromHash();
  // 해시가 없거나 잘못됐으면 기록을 남기지 않고 기본 탭 해시로 바꾼다.
  if (location.hash !== `#${hashOf(name)}`) history.replaceState(null, '', `#${hashOf(name)}`);
  showTab(name);
}

// ---------------------------------------------------------------------------
// 초기화
// ---------------------------------------------------------------------------
function init() {
  storage.setNotifier(views.toast);
  storage.load();
  ensureDefaultCategories(); // 최초 실행 시 기본 대분야·소분야 생성

  views.registerRenderer('report', renderReport);
  views.bindStatic();
  initTheme();
  bindReceipt();
  views.renderAll();
  window.addEventListener('budget:saved', () => views.renderAll());
  window.addEventListener('budget:theme', () => views.renderAll()); // 시스템 모드가 바뀌면 차트 색도 다시

  window.addEventListener('hashchange', onRoute);
  onRoute();

  // 테스트용 날짜(?today=YYYY-MM-DD)를 쓰는 중이면 헤더에 표시
  if (isTodayOverridden()) {
    document.querySelector('.header-left').append(
      Object.assign(document.createElement('span'), { className: 'test-date', textContent: `테스트 날짜 ${todayISO()}` }));
  }

  // 지난달 리포트를 아직 안 봤으면 월말 팝업
  maybeShowMonthlyPopup();

  // 개발용: 콘솔에서 budgetApp.save(...), budgetApp.getState() 등으로 확인
  window.budgetApp = storage;

  registerServiceWorker();
}

/**
 * 홈 화면에 설치·오프라인 사용(PWA). https 또는 localhost에서만, 실패해도 앱은 그대로 동작.
 * claude.ai 아티팩트 같은 샌드박스에서는 등록이 거부되므로 조용히 넘어간다.
 */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  if (new URLSearchParams(location.search).has('nosw')) return;
  // 새 버전의 서비스 워커가 자리를 잡으면 한 번만 새로고침해서 새 파일로 다시 연다(처음 설치 때는 하지 않음).
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .then((reg) => reg.update())
    .catch(() => { /* 지원 안 함 */ });
}

init();
