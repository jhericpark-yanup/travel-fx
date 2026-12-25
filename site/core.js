// 화면, 수집기, 테스트가 함께 쓰는 계산 규칙
export const LIMIT_USD = 400;
export const LIMIT_ML = 2000;

// 통화별 표시 방식: per = 환율 표시 단위, dec = 소수 자릿수, vat/fee = 여행자 세금 환급 기본값
export const CUR = {
  TWD: { name: '대만 달러', per: 1, dec: 0, vat: 5, fee: 20, min: 2000 },
  JPY: { name: '일본 엔', per: 100, dec: 0, vat: 10, fee: 0 },
  USD: { name: '미국 달러', per: 1, dec: 2 },
  GBP: { name: '영국 파운드', per: 1, dec: 2 },
  EUR: { name: '유로', per: 1, dec: 2 },
  HKD: { name: '홍콩 달러', per: 1, dec: 0 },
  SGD: { name: '싱가포르 달러', per: 1, dec: 2 },
  AUD: { name: '호주 달러', per: 1, dec: 2 },
};

export const addDays = (iso, n) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const sundayOf = iso => addDays(iso, -new Date(iso + 'T00:00:00Z').getUTCDay());
export const kstToday = (now = new Date()) => new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 10);

// 부동소수점 찌꺼기 때문에 1센트가 오르내리지 않도록 보정한 뒤 올림/버림
const ceilTo = (x, dec) => Math.max(0, Math.ceil(x * 10 ** dec - 1e-6)) / 10 ** dec;
const floorTo = (x, dec) => Math.floor(x * 10 ** dec + 1e-6) / 10 ** dec;

// 입국일이 속한 주의 고시환율. 아직 고시 전이면 가장 최근 주를 쓰고 aheadWeeks로 알린다.
export function weekFor(weeks, arrival) {
  const sun = sundayOf(arrival);
  const hit = weeks.find(w => w[0] === sun);
  const last = weeks.at(-1);
  if (hit) return { start: hit[0], rates: hit[1], exact: true, aheadWeeks: 0 };
  const ahead = Math.round((Date.parse(sun) - Date.parse(last[0])) / 6048e5);
  return { start: last[0], rates: last[1], exact: false, aheadWeeks: ahead };
}

// $400을 현지 통화로: 넘치지 않게 버림
export const limitLocal = (rates, cur, usd = LIMIT_USD) =>
  floorTo((usd * rates.USD) / rates[cur], CUR[cur].dec);

// 과거 고시에서 n주 사이에 한도가 가장 많이 줄어든 비율(0 이하)
export function worstDrop(weeks, cur, n) {
  let worst = 0;
  for (let i = n; i < weeks.length; i++) {
    const a = weeks[i - n][1], b = weeks[i][1];
    if (!a[cur] || !b[cur]) continue;
    worst = Math.min(worst, (b.USD / b[cur]) / (a.USD / a[cur]) - 1);
  }
  return worst;
}

// 장바구니 → 달러. 한도 판정용이라 센트는 올림.
export function cartTotal(items, { rates, cur, discount = 0, refund = false, vat = 0, fee = 0 }) {
  const gross = items.reduce((s, x) => s + (x.price || 0), 0);
  const ml = items.reduce((s, x) => s + (x.price ? x.ml || 0 : 0), 0);
  const afterDiscount = gross * (1 - discount / 100);
  const back = refund ? (afterDiscount * vat) / (100 + vat) * (1 - fee / 100) : 0;
  const net = afterDiscount - back;
  const krw = net * rates[cur];
  const usd = ceilTo(krw / rates.USD, 2);
  return { gross, ml, off: gross - afterDiscount, back, net, krw, usd, overUsd: usd > LIMIT_USD, overMl: ml > LIMIT_ML };
}

// 면세점 적용환율: 판매일 직전 고시일의 매매기준율, 소수 셋째 자리에서 버림
export function shopRate(series, saleDate) {
  for (let i = series.length - 1; i >= 0; i--)
    if (series[i][0] < saleDate) return { fixed: series[i][0], rate: floorTo(series[i][1], 2) };
  return null;
}

export const WINDOWS = { 90: '3개월', 180: '6개월', 365: '1년' };

// 최근 N일(달력 기준) 중 단독 최저인지 본다. 과거 자료가 그 기간을 다 덮을 때만 판정한다.
// dir = -1 최저, 1 최고. 해당하는 가장 긴 기간을 돌려준다.
export function milestone(series, { idx = series.length - 1, windows = [90, 180, 365], dir = -1 } = {}) {
  const p = series[idx];
  if (!p) return null;
  let best = null;
  for (const w of [...windows].sort((a, b) => a - b)) {
    const from = addDays(p[0], -w);
    if (series[0][0] > from) break;
    for (let i = idx - 1; i >= 0 && series[i][0] >= from; i--)
      if (dir < 0 ? series[i][1] <= p[1] : series[i][1] >= p[1]) return best;
    best = w;
  }
  return best;
}

// 하락장에서 매번 울리지 않게 하되, 더 긴 기간의 기록이나 의미 있는 추가 하락은 놓치지 않는다.
export function shouldAlert(tier, value, date, last, { repeatDropPct, repeatAfterDays }) {
  if (!tier) return false;
  if (!last || tier > last.tier) return true;
  if (value <= last.value * (1 - repeatDropPct / 100)) return true;
  return Date.parse(date) - Date.parse(last.date) >= repeatAfterDays * 864e5;
}

// 실시간 환율: 1단위당 원화로 바꾼다. 공식 고시와 크게 어긋난 값은 믿지 않는다.
export const LIVE_URL = 'https://api.coinbase.com/v2/exchange-rates?currency=USD';
export function parseLive(json, curs = Object.keys(CUR)) {
  const r = json?.data?.rates, krw = Number(r?.KRW), out = {};
  if (!(krw > 0)) throw new Error('실시간 환율 응답이 올바르지 않습니다');
  for (const c of curs) { const v = c === 'USD' ? 1 : Number(r[c]); if (v > 0) out[c] = +(krw / v).toFixed(6); }
  return out;
}
export const plausible = (live, ref, pct = 5) => live > 0 && ref > 0 && Math.abs(live / ref - 1) <= pct / 100;

// 외화를 살 때 드는 돈. markup은 매매기준율 대비 가산율(%), 우대율은 은행 창구 가산율만 깎는다.
export function exchangeRows(ex, cur, base, amount, pref = 0, seen = 0) {
  const rows = Object.entries(ex.markup[cur] || {}).map(([id, m]) => {
    const p = ex.places[id], pct = p.bank ? m * (1 - pref / 100) : m;
    return { id, name: p.name, note: p.note, bank: !!p.bank, pct, rate: base * (1 + pct / 100) };
  });
  if (seen > 0) rows.push({ id: 'seen', name: '내가 본 환율', pct: (seen / base - 1) * 100, rate: seen });
  return rows.map(r => ({ ...r, krw: r.rate * amount, extra: (r.rate - base) * amount })).sort((a, b) => a.rate - b.rate);
}
// 최근 N일 최저를 0%, 최고를 100%로 볼 때 지금 값의 위치. 지금 값이 범위를 벗어나면 범위를 넓힌다.
export function rangePos(series, now, today, days = 90) {
  const from = addDays(today, -days);
  if (!series.length || series[0][0] > from || !(now > 0)) return null;
  const v = series.filter(x => x[0] >= from);
  if (!v.length) return null;
  let lo = v[0], hi = v[0];
  for (const x of v) { if (x[1] < lo[1]) lo = x; if (x[1] > hi[1]) hi = x; }
  if (now < lo[1]) lo = [today, now];
  if (now > hi[1]) hi = [today, now];
  return { lo, hi, pct: hi[1] > lo[1] ? (now - lo[1]) / (hi[1] - lo[1]) * 100 : 0, above: (now / lo[1] - 1) * 100 };
}
export const verdict = pct => (pct <= 0.5 ? '좋음' : pct <= 2 ? '보통' : '비쌈');

export const seriesOf = (daily, cur) => {
  const col = daily.rates[cur] || [];
  return daily.dates.map((d, i) => [d, col[i]]).filter(x => x[1] != null);
};
export const customsSeries = (weeks, cur) => weeks.filter(w => w[1][cur]).map(w => [w[0], w[1][cur]]);
export const limitSeries = (weeks, cur) => weeks.filter(w => w[1][cur]).map(w => [w[0], limitLocal(w[1], cur)]);
