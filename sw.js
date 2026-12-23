// sw.js — 오프라인 사용·홈 화면 설치용 서비스 워커
// 같은 주소의 앱 파일만 다룬다(외부 CDN·데이터는 건드리지 않음). 데이터는 localStorage에 있어 여기서 다루지 않는다.
// 전략: 네트워크 우선 → 실패(오프라인)하면 저장해 둔 사본. 그래서 새 버전을 올리면 바로 반영된다.
// 네트워크 요청은 브라우저 HTTP 캐시(GitHub Pages는 10분)를 건너뛰고 서버에 확인한다(cache: 'no-cache').
// 그러지 않으면 새 index.html과 옛 js가 섞여 새 기능이 안 보일 수 있다.
const CACHE = 'budget-app-v5';
const SHELL = [
  './', './index.html', './css/style.css', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png',
  './js/app.js', './js/storage.js', './js/dates.js', './js/categories.js', './js/transactions.js', './js/household.js',
  './js/views.js', './js/calculator.js', './js/report.js', './js/report-view.js', './js/consulting.js',
  './js/consulting-view.js', './js/receipt.js', './js/receipt-view.js', './js/ledger.js', './js/ledger-view.js', './js/theme.js', './js/mode.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })
        .then((hit) => hit ?? (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))),
  );
});
