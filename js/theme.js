// theme.js — 화면 모드(라이트·다크·시스템 설정 따름)
// 고른 모드는 settings.theme('system'|'light'|'dark')에 저장한다(storage.save()로만 씀).
// 실제 적용은 <html data-theme="light|dark">. 처음 그리기 전 깜박임은 index.html <head>의 작은 스크립트가 막는다.

import { getState, save } from './storage.js';
import { el, registerSection, toast } from './views.js';

export const THEME_MODES = [
  { id: 'system', label: '시스템 설정' },
  { id: 'light', label: '라이트' },
  { id: 'dark', label: '다크' },
];
// 헤더(장부 표지) 색과 같게: 휴대폰 주소창·상태 표시줄 색
const THEME_COLOR = { light: '#24473a', dark: '#18231d' };

const media = window.matchMedia?.('(prefers-color-scheme: dark)');

export function getThemeMode() {
  const mode = getState().settings.theme;
  return THEME_MODES.some((m) => m.id === mode) ? mode : 'system';
}

/** 지금 화면에 보이는 모드: 'light' | 'dark' */
export function resolvedTheme(mode = getThemeMode()) {
  if (mode === 'light' || mode === 'dark') return mode;
  return media?.matches ? 'dark' : 'light';
}

/** <html data-theme>와 주소창 색을 맞춘다. 바뀌었으면 true */
export function applyTheme() {
  const theme = resolvedTheme();
  const root = document.documentElement;
  const changed = root.dataset.theme !== theme;
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    const next = theme === 'dark' ? '라이트' : '다크';
    btn.setAttribute('aria-label', `${next} 모드로 바꾸기`);
    btn.title = `${next} 모드로 바꾸기`;
    btn.replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon'));
  }
  return changed;
}

export function setThemeMode(mode) {
  if (!THEME_MODES.some((m) => m.id === mode)) return false;
  getState().settings.theme = mode;
  applyTheme();
  return save(); // 저장 → 다시 그리기(차트 색도 새 모드로)
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', name === 'sun'
    ? 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0-5 1 3h-2l1-3zm0 20-1-3h2l-1 3zM2 12l3-1v2l-3-1zm20 0-3 1v-2l3 1zM4.9 4.9l2.8 1.4-1.4 1.4-1.4-2.8zm14.2 14.2-2.8-1.4 1.4-1.4 1.4 2.8zM4.9 19.1l1.4-2.8 1.4 1.4-2.8 1.4zM19.1 4.9l-1.4 2.8-1.4-1.4 2.8-1.4z'
    : 'M20.5 14.6A8.5 8.5 0 0 1 9.4 3.5a8.5 8.5 0 1 0 11.1 11.1z');
  svg.append(path);
  return svg;
}

/** 헤더 왼쪽 해·달 버튼(누르면 라이트 ↔ 다크) + 시스템 모드 변화 따라가기 */
export function initTheme() {
  const left = document.querySelector('.header-left');
  if (left && !document.getElementById('theme-toggle')) {
    left.prepend(el('button', {
      type: 'button', id: 'theme-toggle', class: 'header-icon',
      onclick: () => {
        const next = resolvedTheme() === 'dark' ? 'light' : 'dark';
        if (setThemeMode(next)) toast(`${next === 'dark' ? '다크' : '라이트'} 모드로 바꿨어요. 설정에서 바꿀 수 있어요.`);
      },
    }));
  }
  applyTheme();
  media?.addEventListener?.('change', () => {
    if (getThemeMode() === 'system' && applyTheme()) window.dispatchEvent(new CustomEvent('budget:theme'));
  });
}

// 설정: 화면 모드
function themeCard() {
  const mode = getThemeMode();
  return el('section', { class: 'card', id: 'theme-card' },
    el('h2', { class: 'card-title' }, '화면 모드'),
    el('p', { class: 'card-desc' }, '라이트는 종이 장부, 다크는 가죽 장부 느낌이에요. 시스템 설정을 고르면 휴대폰·PC 설정을 따라가요.'),
    el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '화면 모드' },
      ...THEME_MODES.map((m) => el('label', { class: 'segment' },
        el('input', { type: 'radio', name: 'theme-mode', id: `theme-${m.id}`, value: m.id, checked: mode === m.id, onchange: () => setThemeMode(m.id) }),
        el('span', {}, m.label)))));
}

registerSection('settings', themeCard);
