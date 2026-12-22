// calculator.js — 가계부용 간단 계산기 로직 (DOM 없음, eval 미사용)
// 상태는 { expr: string, result: number|null, error: string|null } 하나.
// 식은 숫자와 연산자 + − × ÷ 로 이루어지고, %는 바로 앞 숫자를 100으로 나눈다.
// 계산은 곱셈·나눗셈을 먼저 한다.

export const OPERATORS = ['+', '−', '×', '÷'];
const MAX_DIGITS = 15;

export function createCalculator() {
  return { expr: '', result: null, error: null };
}

/** '12,000+3×4%' → ['12000', '+', '3', '×', '4%'] */
export function tokenize(expr) {
  const tokens = [];
  let num = '';
  for (const ch of String(expr).replace(/,/g, '')) {
    if (/[\d.%]/.test(ch)) { num += ch; continue; }
    if (OPERATORS.includes(ch) || ch === '-' || ch === '*' || ch === '/') {
      if (num) tokens.push(num);
      num = '';
      tokens.push({ '-': '−', '*': '×', '/': '÷' }[ch] ?? ch);
    }
  }
  if (num) tokens.push(num);
  return tokens;
}

function toNumber(token) {
  const percent = token.endsWith('%');
  const body = token.replace(/%+$/, '');
  if (!/^\d*\.?\d*$/.test(body) || body === '' || body === '.') return NaN;
  const n = Number(body);
  return percent ? n / 100 : n;
}

/** 부동소수 오차 정리(0.1+0.2 → 0.3) */
const tidy = (n) => Number.parseFloat(n.toPrecision(12));

/**
 * 식을 계산한다. 끝의 연산자는 무시한다.
 * @returns {{ value: number|null, error: string|null }}
 */
export function evaluate(expr) {
  const tokens = tokenize(expr);
  while (tokens.length && OPERATORS.includes(tokens[tokens.length - 1])) tokens.pop();
  if (!tokens.length) return { value: null, error: null };
  // 맨 앞의 −는 음수
  if (tokens[0] === '−' && tokens.length > 1) tokens.splice(0, 2, `-${tokens[1]}`);

  // 1단계: × ÷ 를 먼저 묶는다
  const terms = [];
  const ops = [];
  let current = null;
  let pending = null;
  for (const t of tokens) {
    if (OPERATORS.includes(t)) {
      if (t === '×' || t === '÷') pending = t;
      else { terms.push(current); ops.push(t); current = null; pending = null; }
      continue;
    }
    const n = t.startsWith('-') ? -toNumber(t.slice(1)) : toNumber(t);
    if (Number.isNaN(n)) return { value: null, error: '식을 확인해 주세요.' };
    if (current === null) current = n;
    else if (pending === '×') current *= n;
    else if (pending === '÷') {
      if (n === 0) return { value: null, error: '0으로 나눌 수 없어요.' };
      current /= n;
    }
    pending = null;
  }
  terms.push(current);
  if (terms.some((x) => x === null)) return { value: null, error: '식을 확인해 주세요.' };

  // 2단계: + − 를 왼쪽부터
  let value = terms[0];
  ops.forEach((op, i) => { value = op === '+' ? value + terms[i + 1] : value - terms[i + 1]; });
  if (!Number.isFinite(value)) return { value: null, error: '계산할 수 없는 값이에요.' };
  return { value: tidy(value), error: null };
}

/** 숫자를 식에 넣을 문자열로(지수 표기 없이) */
function numberText(n) {
  const text = Number.isInteger(n) ? String(Math.abs(n)) : Math.abs(n).toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
  return n < 0 ? `−${text}` : text;
}

/**
 * 키 하나를 누른 뒤의 새 상태.
 * 키: '0'~'9', '00', '.', '+', '−', '×', '÷', '%', '=', 'C', '⌫'
 */
export function press(state, key) {
  let { expr, result } = state;
  const last = expr.slice(-1);
  const lastNumber = expr.split(/[+−×÷]/).pop();

  // '=' 직후 숫자를 누르면 새 계산, 연산자를 누르면 결과에 이어서
  if (result !== null && state.justEvaluated) {
    if (/^[\d.]$|^00$/.test(key)) expr = '';
  }

  switch (key) {
    case 'C':
      return createCalculator();
    case '⌫':
      expr = expr.slice(0, -1);
      break;
    case '=': {
      const r = evaluate(expr);
      if (r.error) return { ...state, error: r.error, justEvaluated: false };
      if (r.value === null) return state;
      return { expr: numberText(r.value), result: r.value, error: null, justEvaluated: true };
    }
    case '%':
      if (/\d$/.test(expr)) expr += '%';
      break;
    case '.':
      if (lastNumber.includes('.') || last === '%') break;
      expr += /\d$/.test(expr) ? '.' : '0.';
      break;
    case '+': case '−': case '×': case '÷':
      if (expr === '' && key === '−') { expr = '−'; break; }
      if (expr === '' || expr === '−') break;
      if (OPERATORS.includes(last)) expr = expr.slice(0, -1) + key;
      else if (last === '.') expr = expr.slice(0, -1) + key;
      else expr += key;
      break;
    default: {
      if (!/^\d+$/.test(key)) return state;
      if (last === '%') break;
      if (lastNumber.replace(/\D/g, '').length + key.length > MAX_DIGITS) break;
      if (lastNumber === '0') expr = expr.slice(0, -1) + (key === '00' ? '0' : key); // 앞자리 0 정리
      else if (lastNumber === '' && key === '00') expr += '0';
      else expr += key;
    }
  }
  const preview = evaluate(expr);
  return { expr, result: preview.error ? null : preview.value, error: null, justEvaluated: false };
}

/** 표시용: 숫자에 천 단위 쉼표 (식 전체) */
export function formatExpr(expr) {
  return expr.replace(/\d+(\.\d*)?/g, (m) => {
    const [int, dec] = m.split('.');
    const grouped = Number(int).toLocaleString('ko-KR');
    return dec !== undefined ? `${grouped}.${dec}` : grouped;
  });
}

/** 지출·수입 입력에 쓸 금액(양의 정수 원). 쓸 수 없으면 null */
export function amountFrom(state) {
  const v = state.result ?? evaluate(state.expr).value;
  if (v === null || !Number.isFinite(v)) return null;
  const won = Math.round(Math.abs(v));
  return won >= 1 ? won : null;
}
