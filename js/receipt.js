// receipt.js — 영수증: 텍스트 추출(순수 함수), 이미지 전처리·썸네일, OCR(Tesseract.js)
// 이미지는 외부 서버로 보내지 않는다. 브라우저 안에서 읽고, 원본은 저장하지 않는다.
// (OCR 언어 데이터만 처음 한 번 CDN에서 내려받는다.)

import { getState, save } from './storage.js';
import { isValidDate, todayISO } from './dates.js';

// ===========================================================================
// 1. 텍스트 → 거래 값 (PRD F4 "추출 규칙" 표) — DOM·저장소를 쓰지 않는 순수 함수
// ===========================================================================
/** 금액 옆에 오는 키워드. 앞쪽일수록 우선(구체적인 것부터). OCR이 글자 사이에 공백을 넣어도 찾는다. */
export const AMOUNT_KEYWORDS = ['결제금액', '받을금액', '총액', '합계'];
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
const NON_MERCHANT = /^[\s*=\-_[\]()]*(영\s*수\s*증|receipt|신\s*용\s*승\s*인|카\s*드\s*승\s*인|매\s*출\s*전\s*표|고\s*객\s*용|가\s*맹\s*점\s*용|카\s*드\s*영\s*수\s*증|현\s*금\s*영\s*수\s*증|\*+|=+|-+)[\s*=\-_[\]()]*$/i;

/** 상호를 매핑 키로 정규화: 공백 제거, 소문자 */
export function normalizeMerchant(name) {
  return String(name ?? '').normalize('NFC').replace(/\s+/g, '').toLowerCase();
}

/** 한 줄에서 금액처럼 보이는 숫자들. 날짜·시간·전화·카드번호(-, :, /, * 인접)는 제외. */
function numbersIn(line, { requireMoneyShape = false } = {}) {
  const out = [];
  const re = /(?<![\d\-:/*.,])(\d{1,3}(?:[,.]\d{3})+|\d+)(?![\d\-:/*]|[.,]\d)(\s*원)?/g;
  for (const m of line.matchAll(re)) {
    const grouped = /[,.]/.test(m[1]);
    if (requireMoneyShape && !grouped && !m[2]) continue; // "원 단위 숫자": 천 단위 구분 또는 '원'
    const value = Number(m[1].replace(/[,.]/g, ''));
    if (value >= 10 && value <= MAX_AMOUNT) out.push(value);
  }
  return out;
}

function findAmount(lines) {
  const compact = lines.map((l) => l.replace(/\s+/g, ''));
  for (const keyword of AMOUNT_KEYWORDS) {
    for (let i = 0; i < lines.length; i += 1) {
      if (!compact[i].includes(keyword)) continue;
      // 키워드 뒤쪽 숫자 우선, 같은 줄에 없으면 다음 줄(표가 두 줄로 읽힌 경우)
      const after = lines[i].slice(Math.max(0, lines[i].search(/\d/)));
      const nums = numbersIn(after);
      if (nums.length) return Math.max(...nums);
      const next = lines[i + 1] && numbersIn(lines[i + 1]);
      if (next?.length && !/[가-힣]{2,}/.test(lines[i + 1])) return Math.max(...next);
    }
  }
  // 없으면 가장 큰 원 단위 숫자
  const all = lines.flatMap((l) => numbersIn(l, { requireMoneyShape: true }));
  return all.length ? Math.max(...all) : null;
}

function toISO(y, m, d) {
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isValidDate(iso) ? iso : null;
}

function findDate(text) {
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
  return null;
}

function findMerchant(lines) {
  const candidates = lines.filter((l) => l.replace(/\s/g, '').length >= 2 && !NON_MERCHANT.test(l))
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
  const source = String(text ?? '').replace(/\r/g, '');
  const lines = source.split('\n').map((l) => l.trim()).filter(Boolean);

  const amount = findAmount(lines);
  const date = findDate(source);
  const merchant = findMerchant(lines);
  const category = suggestCategory(merchant, source, opts);
  const payment = findPayment(source);

  return {
    amount,
    date: date ?? opts.today ?? todayISO(),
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

/** 긴 변을 maxSide 이하로 줄여 canvas에 그린다(키우지는 않음). */
export function drawScaled(image, maxSide) {
  const w = image.width;
  const h = image.height;
  const scale = Math.min(1, maxSide / Math.max(w, h));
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
  const range = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, Math.round(((d[i] - lo) * 255) / range)));
    d[i] = v; d[i + 1] = v; d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** OCR용 이미지: 긴 변 1600px, 흑백, 대비 보정 */
export function preprocessForOcr(image) {
  return grayscaleAndContrast(drawScaled(image, OCR_MAX_SIDE));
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
