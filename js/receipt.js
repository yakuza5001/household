// receipt.js — 영수증·은행앱 화면 등 금액이 적힌 사진: 텍스트 추출(순수 함수), 이미지 전처리·썸네일, OCR(Tesseract.js)
// 이미지는 외부 서버로 보내지 않는다. 브라우저 안에서 읽고, 원본은 저장하지 않는다.
// (OCR 언어 데이터만 처음 한 번 CDN에서 내려받는다.)

import { getState, save } from './storage.js';
import { isValidDate, todayISO } from './dates.js';

// ===========================================================================
// 1. 텍스트 → 거래 값 (PRD F4 "추출 규칙" 표) — DOM·저장소를 쓰지 않는 순수 함수
// ===========================================================================
/** 금액 옆에 오는 키워드. 앞쪽일수록 우선(구체적인 것부터). OCR이 글자 사이에 공백을 넣어도 찾는다. */
export const AMOUNT_KEYWORDS = [
  '최종결제금액', '총결제금액', '결제금액', '받을금액', '승인금액', '이체금액', '보낸금액', '송금금액', '출금금액',
  '청구금액', '이용금액', '사용금액', '주문금액', '결제예정금액', '총액', '합계', '금액',
];
/** 지출 금액이 아닌 숫자가 오는 말(은행앱의 잔액·한도, 혜택). 이 말 뒤쪽 숫자는 금액으로 보지 않는다. */
const NOT_AMOUNT = /잔\s*[액맥엑역앤백]|잔\s*고|한\s*도|가\s*능|적\s*립|포\s*인\s*트|할\s*인|혜\s*택|캐\s*시\s*백|누\s*적|취\s*소|환\s*불/;
/** 지출·수입을 알려 주는 말 */
const EXPENSE_HINT = /출\s*금|결\s*제|승\s*인|지\s*급|이\s*체|송\s*금|보\s*낸|사\s*용|구\s*매|납\s*부|주\s*문/;
const INCOME_HINT = /입\s*금|받\s*은|받\s*았|환\s*급|급\s*여|월\s*급|이\s*자\s*(지급|입금)?$|용\s*돈/;
/** 영수증처럼 합계가 있는 사진 */
const RECEIPT_LIKE = /합\s*계|총\s*액|받\s*을\s*금\s*액|부\s*가\s*세|공\s*급\s*가/;
const MAX_AMOUNT = 99_999_999;

/**
 * 상호 키워드 → 소분야 추천 사전(PRD 예: 편의점·마트 → 식비>식료품, 카페·커피 → 식비>카페·간식, 주유 → 교통>주유).
 * 위에서부터 처음 맞는 항목을 쓴다. 영문 짧은 이름은 단어 경계로만 맞춘다.
 */
export const MERCHANT_KEYWORDS = [
  { subId: 'exp-food-cafe', pattern: /카페|커피|coffee|cafe|스타벅스|starbucks|이디야|투썸|메가커피|메가mgc|빽다방|할리스|폴바셋|컴포즈|베이커리|파리바게|뚜레쥬르|던킨|배스킨/i },
  { subId: 'exp-food-delivery', pattern: /배달의민족|배민|요기요|쿠팡이츠/ },
  { subId: 'exp-transport-fuel', pattern: /주유|오일뱅크|칼텍스|s-?oil|에쓰오일|에너지\s*주유|알뜰주유/i },
  // GS25는 OCR이 6525·G525·GS2S로 자주 잘못 읽는다.
  { subId: 'exp-food-grocery', pattern: /편의점|\bcu\b|씨유|(?<![\d,.])[g6][s5]\s?2[5s](?![\d,.])|세븐일레븐|7-?eleven|이마트\s?24|emart\s?24|미니스톱|마트|슈퍼|식자재|하나로|홈플러스|코스트코|노브랜드|정육|청과/i },
  { subId: 'exp-health-pharmacy', pattern: /약국/ },
  { subId: 'exp-housing-electric', pattern: /한국전력|전기요금/ },
  { subId: 'exp-housing-gas', pattern: /도시가스|가스요금/ },
  { subId: 'exp-housing-water', pattern: /수도요금|상수도|수도사업/ },
  { subId: 'exp-housing-phone', pattern: /통신요금|SKT|KT\b|LG\s?U\+|알뜰폰/i },
  { subId: 'exp-health-hospital', pattern: /병원|의원|치과|한의원|내과|외과|소아과|안과|피부과|이비인후과/ },
  { subId: 'exp-transport-parking', pattern: /주차|하이패스|통행료/ },
  { subId: 'exp-transport-taxi', pattern: /택시|taxi/i },
  { subId: 'exp-living-daily', pattern: /다이소|생활용품/ },
  { subId: 'exp-fashion-cosmetics', pattern: /올리브영|화장품|코스메틱/ },
  { subId: 'exp-fashion-salon', pattern: /미용실|헤어|hair/i },
  { subId: 'exp-edu-books', pattern: /서점|문고|북스|books?\b|알라딘|yes24/i },
  { subId: 'exp-culture-show', pattern: /cgv|메가박스|롯데시네마|영화|시네마/i },
  { subId: 'exp-health-fitness', pattern: /헬스|피트니스|필라테스|요가/i },
  { subId: 'exp-food-dining', pattern: /식당|분식|김밥|국밥|치킨|피자|버거|맥도날드|롯데리아|한식|중식|일식|고기|횟집|반점|면옥|냉면|돈까스|떡볶이/i },
];

/** 헤더처럼 상호가 아닌 줄 */
const NON_MERCHANT = /^[\s*=\-_[\]()]*(영\s*수\s*증|receipt|web\s*발\s*신|신\s*용\s*승\s*인|카\s*드\s*승\s*인|매\s*출\s*전\s*표|고\s*객\s*용|가\s*맹\s*점\s*용|카\s*드\s*영\s*수\s*증|현\s*금\s*영\s*수\s*증|\*+|=+|-+)[\s*=\-_[\]()]*$/i;

/** 상호를 매핑 키로 정규화: 공백 제거, 소문자 */
export function normalizeMerchant(name) {
  return String(name ?? '').normalize('NFC').replace(/\s+/g, '').toLowerCase();
}

/**
 * 화면 캡처 OCR에서 자주 생기는 금액 오독을 바로잡는다.
 *  "4.500윈" → "4.500원", "-3,2008"·"-8.0002!" → "-3,200원"(원을 8·2!로 읽음: 천 단위 뒤에 네 자리는 있을 수 없다),
 *  "1,.180" → "1,180", "1220 (일)" → "12.20 (일)"(날짜 점이 빠짐)
 */
export function fixOcrLine(line) {
  return line
    .replace(/(\d)\s*[윈웬왼원]/g, '$1원')
    .replace(/(\d)[,.]{2,}(?=\d)/g, '$1,')
    .replace(/((?:^|[^\d,.])[+\-−–]?\s?\d{1,3}(?:[,.]\d{3})*[,.]\d{3})\d[!|lI1]?(?=\s|$|[^\d,.])/g, '$1원')
    .replace(/^(\s*)(1[0-2]|0?[1-9])(\d{2})(\s*\(\s*\S{1,2}\s*\))/, '$1$2.$3$4');
}

/**
 * 한 줄에서 금액처럼 보이는 숫자들. 날짜·시간·전화·카드번호(-, :, /, * 인접)는 제외.
 * 은행앱의 "-12,500원", "+3,000원"처럼 앞에 붙은 부호도 읽는다.
 * @returns {{ value: number, sign: '+'|'-'|null, money: boolean }[]} money: 천 단위 구분이나 '원'이 붙은 숫자
 */
function moneyTokens(line) {
  const out = [];
  const re = /(?<![\d\-:/*.,])(?:([+\-−–])\s?)?(?:₩\s?)?(\d{1,3}(?:[,.]\d{3})+|\d+)(?![\d\-:/*%]|[.,]\d)(\s*원)?/g;
  for (const m of line.matchAll(re)) {
    const money = /[,.]/.test(m[2]) || Boolean(m[3]);
    const value = Number(m[2].replace(/[,.]/g, ''));
    if (value < 10 || value > MAX_AMOUNT) continue;
    const sign = m[1] && money ? (m[1] === '+' ? '+' : '-') : null;
    out.push({ value, sign, money });
  }
  return out;
}

function numbersIn(line, { requireMoneyShape = false } = {}) {
  return moneyTokens(line).filter((t) => !requireMoneyShape || t.money).map((t) => t.value);
}

/** 잔액·한도처럼 금액이 아닌 말이 나오기 전까지만 */
function amountPart(line) {
  const cut = line.search(NOT_AMOUNT);
  return cut === -1 ? line : line.slice(0, cut);
}

function findAmount(lines) {
  const compact = lines.map((l) => l.replace(/\s+/g, ''));
  for (const keyword of AMOUNT_KEYWORDS) {
    for (let i = 0; i < lines.length; i += 1) {
      if (!compact[i].includes(keyword) || NOT_AMOUNT.test(compact[i].slice(0, compact[i].indexOf(keyword) + keyword.length))) continue;
      // 키워드 뒤쪽 숫자 우선, 같은 줄에 없으면 다음 줄(표가 두 줄로 읽힌 경우)
      const after = amountPart(lines[i]).slice(Math.max(0, lines[i].search(/\d/)));
      const nums = numbersIn(after, { requireMoneyShape: keyword === '금액' });
      if (nums.length) return { amount: Math.max(...nums), line: i, keyword };
      const next = lines[i + 1] && numbersIn(amountPart(lines[i + 1]), { requireMoneyShape: keyword === '금액' });
      if (next?.length && !/[가-힣]{2,}/.test(lines[i + 1].replace(/원/g, ''))) return { amount: Math.max(...next), line: i + 1, keyword };
    }
  }
  // 은행앱처럼 부호가 붙은 금액(첫 번째)
  for (let i = 0; i < lines.length; i += 1) {
    const signed = moneyTokens(amountPart(lines[i])).find((t) => t.sign);
    if (signed) return { amount: signed.value, line: i };
  }
  // 없으면 잔액·한도 줄을 뺀 가장 큰 원 단위 숫자
  let best = null;
  lines.forEach((l, i) => {
    for (const v of numbersIn(amountPart(l), { requireMoneyShape: true })) if (!best || v > best.amount) best = { amount: v, line: i };
  });
  return best;
}

function toISO(y, m, d) {
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isValidDate(iso) ? iso : null;
}

function findDate(text, today = null) {
  // YYYY-MM-DD, YYYY.MM.DD, YYYY/MM/DD, YYYY년 M월 D일
  for (const m of text.matchAll(/(?<!\d)(20\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})(?!\d)/g)) {
    const iso = toISO(m[1], m[2], m[3]);
    if (iso) return iso;
  }
  // YY/MM/DD (YY.MM.DD, YY-MM-DD도 허용)
  for (const m of text.matchAll(/(?<![\d\-./])(\d{2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{1,2})(?![\d\-./])/g)) {
    const iso = toISO(2000 + Number(m[1]), m[2], m[3]);
    if (iso) return iso;
  }
  return today ? findShortDate(text, today) : null;
}

/** 연도 없는 날짜(12.21, 12/21, 12월 21일): 올해로 보되, 오늘보다 뒤면 작년 */
function findShortDate(text, today) {
  for (const m of text.matchAll(/(?<![\d\-./,])(\d{1,2})\s*(?:월\s*(\d{1,2})\s*일|[./]\s*(\d{1,2})(?![\d,%]|[.,]\d))/g)) {
    const year = Number(today.slice(0, 4));
    const day = m[2] ?? m[3];
    const iso = toISO(year, m[1], day);
    if (!iso) continue;
    return iso > today ? toISO(year - 1, m[1], day) : iso;
  }
  return null;
}

/** "받는 분 홍길동", "가맹점명: 스타벅스"처럼 이름이 붙은 상호·받는 사람 */
const MERCHANT_LABEL = /^\s*[[(]?\s*(받\s*는\s*분|받\s*는\s*사\s*람|받\s*으\s*실\s*분|보\s*낸\s*분|보\s*낸\s*사\s*람|입\s*금\s*자|가\s*맹\s*점\s*명?|사\s*용\s*처|결\s*제\s*처|상\s*호\s*명?|판\s*매\s*자|매\s*장\s*명?|거\s*래\s*처)\s*[\])]?\s*[:：]?\s*/;
/** 휴대폰 화면 위쪽의 상태 표시줄·앱 메뉴 */
const SCREEN_CHROME = /^\s*\d{1,2}:\d{2}(?!\d)|^\s*[<←‹〈]|완\s*료\s*$|상\s*세\s*$|내\s*역\s*$|^\s*(확인|닫기|알림)\s*$/;

function findLabeledMerchant(lines) {
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(MERCHANT_LABEL);
    if (!m) continue;
    const rest = lines[i].slice(m[0].length).replace(/\s{2,}/g, ' ').trim();
    const value = rest || lines[i + 1]?.trim() || '';
    if (/[가-힣a-z]/i.test(value) && !moneyTokens(value).some((t) => t.money)) return value;
  }
  // "홍길동님에게 보냈어요", "김철수님이 보냈어요"
  for (const line of lines) {
    const m = line.match(/([가-힣A-Za-z*]{2,12})\s*님\s*(?:이|에게|께|으로부터|한테)/);
    if (m) return m[1];
  }
  // 카드 승인 문자: "12/21 13:45 스타벅스" (합계가 있는 영수증은 제외)
  const all = lines.join(' ');
  if (/승\s*인/.test(all) && !RECEIPT_LIKE.test(all)) {
    for (const line of lines) {
      const m = line.match(/\d{1,2}:\d{2}\s+(.+)$/);
      const name = m && nameOf(m[1]);
      if (name && !NOT_AMOUNT.test(name)) return name;
    }
  }
  return null;
}

function findMerchant(lines) {
  const labeled = findLabeledMerchant(lines);
  if (labeled) return labeled;
  const candidates = lines.filter((l) => l.replace(/\s/g, '').length >= 2 && !NON_MERCHANT.test(l) && !SCREEN_CHROME.test(l)
    && !/^[가-힣]\*+[가-힣]?$/.test(l.trim()) && nameOf(l))
    .slice(0, 3)
    .filter((l) => /[가-힣a-z]/i.test(l));
  let best = null;
  for (const line of candidates) {
    const chars = line.replace(/\s/g, '');
    const ratio = (chars.match(/\d/g)?.length ?? 0) / chars.length;
    if (!best || ratio < best.ratio) best = { line, ratio };
  }
  // 글자(한글·영문)가 하나도 없는 줄(숫자·기호뿐)은 상호로 보지 않는다.
  if (!best || !/[가-힣a-z]/i.test(best.line)) return null;
  return best.line
    .replace(/^\s*[[(]?\s*(상\s*호|가\s*맹\s*점\s*명?|매\s*장\s*명?)\s*[\])]?\s*[:：]?\s*/, '')
    .replace(/\s{2,}/g, ' ')
    .trim() || null;
}

function findPayment(text) {
  const t = text.replace(/\s+/g, '');
  if (/카카오페이|네이버페이|삼성페이|페이코|토스페이|간편결제/.test(t)) return 'easypay';
  if (/체크/.test(t)) return 'debit';
  if (/신용/.test(t)) return 'card';
  if (/현금/.test(t)) return 'cash';
  return null;
}

/**
 * @param {string} merchant
 * @param {string} text 전체 텍스트(상호를 못 읽었을 때 보조)
 * @param {{ merchantMap?: object, categories?: object[], lastUsed?: {categoryId, subId}|null }} opts
 * @returns {{ categoryId: string|null, subId: string|null, source: 'learned'|'keyword'|'last'|null }}
 */
export function suggestCategory(merchant, text, { merchantMap = {}, categories = [], lastUsed = null } = {}) {
  const subToCat = new Map(categories.flatMap((c) => c.subs.map((s) => [s.id, c.id])));
  const valid = (subId) => subToCat.has(subId);
  const key = normalizeMerchant(merchant);

  // 1) 사용자가 고친 기록(학습) — 정확히 같은 상호, 없으면 가장 긴 키가 포함된 상호
  if (key) {
    // 백업에서 가져온 키("스타벅스 강남점")도 같은 규칙으로 정규화해 비교한다.
    const entries = Object.entries(merchantMap)
      .map(([k, subId]) => [normalizeMerchant(k), subId])
      .filter(([k, subId]) => k.length >= 2 && valid(subId));
    const exact = entries.find(([k]) => k === key);
    const partial = entries.filter(([k]) => key.includes(k)).sort((a, b) => b[0].length - a[0].length)[0];
    const hit = exact ?? partial;
    if (hit) return { categoryId: subToCat.get(hit[1]), subId: hit[1], source: 'learned' };
  }
  // 2) 상호 키워드 사전 (상호 → 앞쪽 몇 줄 순)
  for (const source of [merchant ?? '', text.split(/\r?\n/).slice(0, 6).join(' ')]) {
    const hit = MERCHANT_KEYWORDS.find((k) => k.pattern.test(source) && valid(k.subId));
    if (hit) return { categoryId: subToCat.get(hit.subId), subId: hit.subId, source: 'keyword' };
  }
  // 3) 직전 사용 카테고리
  if (lastUsed && valid(lastUsed.subId)) return { ...lastUsed, source: 'last' };
  return { categoryId: null, subId: null, source: null };
}

/** 금액이 있는 줄이 지출인지 수입인지: 부호 → 같은 줄·윗줄의 말 → 사진 전체의 말 */
function lineType(lines, i, source) {
  const token = moneyTokens(amountPart(lines[i])).find((t) => t.sign);
  if (token) return token.sign === '+' ? 'income' : 'expense';
  for (const text of [lines[i], lines[i - 1] ?? '']) {
    const part = amountPart(text);
    if (INCOME_HINT.test(part) && !EXPENSE_HINT.test(part)) return 'income';
    if (EXPENSE_HINT.test(part)) return 'expense';
  }
  return /입\s*금\s*(완\s*료|되었|됐)|받\s*았\s*어\s*요/.test(source) && !EXPENSE_HINT.test(source) ? 'income' : 'expense';
}

const DATE_IN_LINE = /(?<!\d)(?:20\d{2}\s*[-./년]\s*)?\d{1,2}\s*(?:[./]\s*\d{1,2}|월\s*\d{1,2}\s*일)(?:\s*\(?[월화수목금토일]\)?)?|\d{1,2}:\d{2}(?::\d{2})?/g;

/** 한 줄에서 금액·날짜·시간·부호를 뺀 이름 부분 */
function nameOf(line) {
  const name = line
    .replace(DATE_IN_LINE, ' ')
    .replace(/(?<![A-Za-z가-힣\d])[+\-−–]?\s?₩?\s?\d[\d,.]*\s*원?(?![A-Za-z가-힣\d])/g, ' ')
    .replace(/[|·•*_=<>()[\]{}]/g, ' ')
    .replace(/\s{2,}/g, ' ').trim();
  return /[가-힣a-z]{2,}/i.test(name.replace(/\s/g, '')) ? name : null;
}

/**
 * 은행·카드앱 거래내역처럼 한 사진에 여러 건이 있을 때: 부호(−/+)나 입출금 표시가 있는 금액을 한 건씩.
 * 날짜 머리줄("12.21 (토)")은 아래 줄들에 이어 붙인다.
 * @returns {{ amount: number, type: 'income'|'expense', date: string, merchant: string|null, line: string }[]} line: 상호를 읽은 줄
 */
function findItems(lines, today) {
  const items = [];
  let currentDate = null;
  lines.forEach((line, i) => {
    const lineDate = findDate(line, today);
    if (lineDate) currentDate = lineDate;
    const part = amountPart(line);
    const tokens = moneyTokens(part).filter((t) => t.money);
    if (!tokens.length) return;
    const token = tokens.find((t) => t.sign) ?? tokens[tokens.length - 1];
    const hinted = INCOME_HINT.test(part) || EXPENSE_HINT.test(part);
    if (!token.sign && !hinted) return;
    let merchant = nameOf(part);
    // 이름이 없거나 '출금' 같은 말뿐이면 윗줄, 그것도 아니면 아랫줄(OCR이 오른쪽 금액을 먼저 읽은 경우)
    const generic = !merchant || /^(출\s*금|입\s*금|결\s*제|승\s*인|이\s*체|체\s*크\s*카\s*드|신\s*용\s*카\s*드)$/.test(merchant);
    const usable = (l) => Boolean(l && !moneyTokens(l).some((t) => t.money) && !NOT_AMOUNT.test(l) && !findDate(l, today) && nameOf(l));
    let nameLine = part;
    if (generic) {
      const j = usable(lines[i - 1]) ? i - 1 : usable(lines[i + 1]) ? i + 1 : -1;
      if (j !== -1) { merchant = nameOf(lines[j]); nameLine = lines[j]; }
    }
    items.push({
      amount: token.value,
      type: lineType(lines, i, ''),
      date: lineDate ?? currentDate ?? today,
      merchant: merchant ? merchant.slice(0, 40) : null,
      line: nameLine, // 상호를 읽은 줄(분야 추천에 쓴다: "6525"처럼 잘못 읽은 GS25도 맞추도록)
    });
  });
  return items;
}

/**
 * OCR 텍스트에서 거래 값을 뽑는다(PRD F4 추출 규칙).
 * 못 찾은 항목: 금액·상호·결제수단은 null, 날짜는 오늘, 카테고리는 직전 사용 — found로 구분한다.
 * @param {string} text
 * @param {{ today?: string, merchantMap?: object, categories?: object[], lastUsed?: object|null }} [opts]
 * @returns {{ amount: number|null, date: string, merchant: string|null, categoryId: string|null, subId: string|null,
 *             payment: string|null, categorySource: string|null,
 *             found: { amount: boolean, date: boolean, merchant: boolean, category: boolean, payment: boolean } }}
 */
export function parseReceiptText(text, opts = {}) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n').map((l) => fixOcrLine(l.trim())).filter(Boolean);
  const source = lines.join('\n');

  const today = opts.today ?? todayISO();
  const found = findAmount(lines);
  const amount = found?.amount ?? null;
  const date = findDate(source, today);
  const merchant = findMerchant(lines);
  const category = suggestCategory(merchant, source, opts);
  const payment = findPayment(source);
  const items = findItems(lines, today);
  // 영수증·결제 완료 화면(합계·결제금액 같은 말)이 아니고, 부호·입출금 표시가 있는 서로 다른 금액이
  // 둘 이상이면 거래내역 목록으로 본다.
  const kind = !RECEIPT_LIKE.test(source) && !(found?.keyword && found.keyword !== '금액')
    && items.length >= 2 && new Set(items.map((it) => it.amount)).size >= 2 ? 'list' : 'single';

  return {
    kind,
    items: kind === 'list' ? items : [],
    type: found ? lineType(lines, found.line, source) : 'expense',
    amount,
    date: date ?? today,
    merchant,
    categoryId: category.categoryId,
    subId: category.subId,
    categorySource: category.source,
    payment,
    found: {
      amount: amount !== null,
      date: date !== null,
      merchant: merchant !== null,
      category: category.source === 'learned' || category.source === 'keyword',
      payment: payment !== null,
    },
  };
}

/** 사용자가 확인 화면에서 카테고리를 바꾸면 상호 → 소분야를 기억한다. */
export function learnMerchant(merchant, subId) {
  const key = normalizeMerchant(merchant);
  if (!key || !subId) return false;
  const map = getState().merchantMap;
  if (map[key] === subId) return true;
  map[key] = subId;
  return save();
}

// ===========================================================================
// 2. 이미지 전처리·썸네일 (canvas)
// ===========================================================================
export const OCR_MAX_SIDE = 1600;
export const OCR_MAX_SIDE_TALL = 2800;
export const THUMB_MAX_SIDE = 400;
export const THUMB_QUALITY = 0.6;

/** 파일을 이미지로 읽는다(사진의 회전 정보 반영). */
export async function loadImage(file) {
  if (!file || !/^image\//.test(file.type || 'image/')) throw new ReceiptError('not-image', '이미지 파일이 아니에요.');
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* 아래 방법으로 */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new ReceiptError('decode', '사진을 열 수 없어요. JPG나 PNG 사진으로 다시 시도해 주세요.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** OCR 배율: 긴 변 1600px까지 줄인다. 휴대폰 화면 캡처처럼 세로로 긴 사진은 2800px까지 두어 작은 글자를 살리고,
 *  너무 작은 사진(가로 700px 미만)은 최대 2배까지 키운다. */
export function ocrScale(w, h) {
  const tall = h / Math.max(1, w) >= 1.6;
  const down = Math.min(1, (tall ? OCR_MAX_SIDE_TALL : OCR_MAX_SIDE) / Math.max(w, h));
  const up = w < 700 ? Math.min(2, 700 / Math.max(1, w), OCR_MAX_SIDE_TALL / Math.max(1, h)) : 1;
  return Math.max(down < 1 ? down : up, 0.01);
}

/** 긴 변을 maxSide 이하로 줄여 canvas에 그린다(키우지는 않음). scale을 주면 그 배율로 그린다. */
export function drawScaled(image, maxSide, scaleOverride = null) {
  const w = image.width;
  const h = image.height;
  const scale = scaleOverride ?? Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** 흑백 변환 + 대비 보정(밝기 하위·상위 2%를 0·255로 늘림). canvas를 직접 바꾼다. */
export function grayscaleAndContrast(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = g;
    hist[g] += 1;
  }
  const total = d.length / 4;
  let lo = 0; let hi = 255; let acc = 0;
  for (let v = 0; v < 256; v += 1) { acc += hist[v]; if (acc >= total * 0.02) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v -= 1) { acc += hist[v]; if (acc >= total * 0.02) { hi = v; break; } }
  // 글자가 아주 적은 화면(흰 바탕이 98% 넘음)은 2% 기준이 바탕색에 걸려 전부 검게 되므로, 실제 최소·최대 밝기를 쓴다.
  if (hi - lo < 64) {
    lo = hist.findIndex((n) => n > 0);
    for (let v = 255; v >= 0; v -= 1) if (hist[v] > 0) { hi = v; break; }
  }
  const range = Math.max(1, hi - lo);
  // 어두운 배경(다크 모드 화면 캡처)이면 밝기를 뒤집어 흰 바탕에 검은 글씨로 만든다.
  let sum = 0;
  for (let v = 0; v < 256; v += 1) sum += v * hist[v];
  const invert = sum / total < 110;
  for (let i = 0; i < d.length; i += 4) {
    let v = Math.max(0, Math.min(255, Math.round(((d[i] - lo) * 255) / range)));
    if (invert) v = 255 - v;
    d[i] = v; d[i + 1] = v; d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** OCR용 이미지: 크기 맞춤(ocrScale), 흑백, 대비 보정, 다크 모드면 반전 */
export function preprocessForOcr(image) {
  return grayscaleAndContrast(drawScaled(image, OCR_MAX_SIDE, ocrScale(image.width, image.height)));
}

/** 저장용 썸네일: 긴 변 400px, JPEG 품질 0.6 (data URL) */
export function makeThumbnail(image) {
  return drawScaled(image, THUMB_MAX_SIDE).toDataURL('image/jpeg', THUMB_QUALITY);
}

// ===========================================================================
// 3. OCR (Tesseract.js — index.html의 CDN <script>로 로드)
// ===========================================================================
export class ReceiptError extends Error {
  constructor(code, message) { super(message); this.code = code; this.name = 'ReceiptError'; }
}

let workerPromise = null;
let progressListener = null;

export function isOcrAvailable() {
  return typeof window.Tesseract?.createWorker === 'function';
}

async function getWorker() {
  if (!isOcrAvailable()) {
    throw new ReceiptError('ocr-unavailable', '글자 인식 엔진을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.');
  }
  workerPromise ??= window.Tesseract.createWorker('kor+eng', 1, {
    logger: (m) => progressListener?.(m),
  }).catch((err) => {
    workerPromise = null;
    throw new ReceiptError('ocr-load', '글자 인식 데이터를 내려받지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.', err);
  });
  return workerPromise;
}

/**
 * 이미지를 글자로 읽는다. 처음 호출 때 언어 데이터(kor+eng)를 내려받는다.
 * @param {HTMLCanvasElement} canvas 전처리된 이미지
 * @param {(p: { status: string, progress: number }) => void} [onProgress]
 * @returns {Promise<string>}
 */
export async function recognize(canvas, onProgress) {
  progressListener = onProgress ?? null;
  try {
    const worker = await getWorker();
    const { data } = await worker.recognize(canvas);
    return data.text ?? '';
  } finally {
    progressListener = null;
  }
}

/** 진행 중인 인식을 멈춘다(워커를 종료하고 다음에 새로 만든다). */
export async function cancelRecognition() {
  const pending = workerPromise;
  workerPromise = null;
  progressListener = null;
  try { (await pending)?.terminate(); } catch { /* 이미 종료됨 */ }
}
