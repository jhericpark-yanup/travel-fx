import * as C from './core.js';
const $ = id => document.getElementById(id), { CUR } = C;
const n = (v, d = 0) => v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
const md = s => `${+s.slice(5, 7)}/${+s.slice(8)}`;
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const load = f => fetch(`data/${f}.json`, { cache: 'no-cache' }).then(r => { if (!r.ok) throw 0; return r.json(); });

const KEY = 'travel-fx-v1', today = C.kstToday();
const preset = c => ({ vat: CUR[c].vat || 0, fee: CUR[c].fee || 0, ref: !!CUR[c].vat });
let st = { cur: 'TWD', arr: today, items: [{ name: '', price: 0, ml: 700 }], disc: 0, ...preset('TWD'), kind: '', win: 365, shopU: 100, fx: 1000, side: 'fx', kr: 0, pref: 0, seen: {} };
try { Object.assign(st, JSON.parse(localStorage.getItem(KEY)) || {}); } catch {}
st.kind = ''; // 추이는 열 때마다 매매기준율부터 보여 준다
if (!CUR[st.cur]) st.cur = 'TWD';
if (!st.arr || st.arr < today) st.arr = today;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };

let customs, daily, log, live, ex, isLive = false, tried = false, rates = {};
try {
  [customs, daily, log, live, ex] = await Promise.all([load('customs'), load('daily'), load('alerts'), load('live').catch(() => null), load('exchange').catch(() => null)]);
  boot();
} catch { $('lvN').textContent = '환율을 불러오지 못했습니다. 인터넷 연결을 확인하고 새로고침하세요.'; }

// 화면이 보이는 동안 1분마다 다시 조회한다. 막히면 마지막으로 저장된 값을 쓴다.
async function refresh() {
  if (document.hidden) return;
  try {
    const j = await fetch(C.LIVE_URL, { cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(x => x.json());
    live = { at: new Date().toISOString(), rates: C.parseLive(j) }; isLive = true;
  } catch { isLive = false; }
  tried = true;
  draw();
}

function boot() {
  $('cur').innerHTML = $('cur2').innerHTML = Object.entries(CUR).map(([k, v]) => `<option value="${k}">${v.name} ${k}</option>`).join('');
  $('arr').value = st.arr; $('arr').min = customs.weeks[0][0]; $('shopU').value = st.shopU;
  opts(); rows();
  const pick = c => { if (!CUR[c]) return; st.cur = c; st.kind = ''; Object.assign(st, preset(c)); if (st.side === 'kr') st.side = 'fx'; opts(); draw(); };
  $('cur').onchange = $('cur2').onchange = e => pick(e.target.value);
  $('all').onclick = e => { const c = e.target.closest('button')?.dataset.c; if (c) { pick(c); scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); } };
  $('pref').value = st.pref || '';
  $('pref').oninput = e => { st.pref = Math.min(100, Math.max(0, +e.target.value || 0)); save(); cash(); };
  $('seen').oninput = e => { st.seen = { ...st.seen, [st.cur]: Math.max(0, +e.target.value || 0) }; save(); cash(); };
  $('fx').oninput = $('kr').oninput = e => { st.side = e.target.id; st[st.side] = Math.max(0, +e.target.value || 0); draw(); };
  $('arr').onchange = e => { if (e.target.value) { st.arr = e.target.value; draw(); } };
  for (const id of ['disc', 'vat', 'fee', 'shopU']) $(id).oninput = e => { st[id] = Math.max(0, +e.target.value || 0); if (id !== 'shopU') st[id] = Math.min(100, st[id]); draw(); };
  $('ref').onchange = e => { st.ref = e.target.checked; draw(); };
  $('add').onclick = () => { st.items.push({ name: '', price: 0, ml: 700 }); rows(); draw(); $('rows').lastElementChild.querySelector('input').focus(); };
  $('rows').oninput = e => { const { i, k } = e.target.dataset; st.items[i][k] = k === 'name' ? e.target.value : Math.max(0, +e.target.value || 0); draw(); };
  $('rows').onclick = e => { const i = e.target.dataset.del; if (i == null) return; st.items.splice(i, 1); if (!st.items.length) st.items.push({ name: '', price: 0, ml: 700 }); rows(); draw(); };
  $('kind').onclick = e => { if (e.target.dataset.v) { st.kind = e.target.dataset.v; draw(); } };
  $('win').onclick = e => { if (e.target.dataset.v) { st.win = +e.target.dataset.v; draw(); } };
  new ResizeObserver(() => chart()).observe($('chart'));
  draw(); refresh(); setInterval(refresh, 60000);
  document.addEventListener('visibilitychange', refresh);
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}
function opts() { for (const k of ['disc', 'vat', 'fee']) $(k).value = st[k]; $('ref').checked = st.ref; }
function rows() {
  $('rows').innerHTML = st.items.map((x, i) => `<div class="row"><input class="nm" data-i="${i}" data-k="name" aria-label="술 이름" placeholder="${i + 1}번째 병" value="${esc(x.name)}"><input type="number" inputmode="decimal" min="0" step="any" data-i="${i}" data-k="price" aria-label="가격" placeholder="가격" value="${x.price || ''}"><input type="number" inputmode="numeric" min="0" step="any" data-i="${i}" data-k="ml" aria-label="용량 ml" value="${x.ml || ''}"><button data-del="${i}" aria-label="${i + 1}번째 병 삭제">×</button></div>`).join('');
}

function top() {
  const c = st.cur, u = CUR[c], w = C.weekFor(customs.weeks, today), cu = w.rates[c], lv = live?.rates[c];
  const unit = `${u.per > 1 ? u.per : 1} ${c}`, big = v => `${n(v * u.per, 2)}<small>원</small>`;
  $('cur').value = $('cur2').value = c;
  $('lvL').textContent = `${isLive ? '실시간' : '최근 조회'} ${unit}`;
  $('lv').innerHTML = lv ? big(lv) : '-'; $('cu').innerHTML = cu ? big(cu) : '-';
  const at = live && new Date(live.at), hm = at && at.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const d = lv && cu ? (lv / cu - 1) * 100 : 0;
  $('lvN').textContent = [at && `${hm} 조회${isLive ? '' : tried ? ' (실시간 연결이 안 되어 저장된 값입니다)' : ' (실시간 환율을 불러오는 중)'}.`, lv && cu && (Math.abs(d) < .005 ? '관세청 고시와 같습니다.' : `관세청 고시보다 ${n(Math.abs(d), 2)}% ${d > 0 ? '높습니다' : '낮습니다'}.`), `관세청 값은 ${md(w.start)}~${md(C.addDays(w.start, 6))} 적용.`].filter(Boolean).join(' ');
  const pos = k => C.rangePos(C.seriesOf(daily, k), live?.rates[k], today), q = pos(c);
  $('pos').hidden = !q;
  if (q) {
    const day = x => (x[0] === today ? '오늘' : md(x[0]));
    $('posT').textContent = q.pct < .5 ? '지금이 최근 3개월 최저입니다' : q.pct > 99.5 ? '지금이 최근 3개월 최고입니다' : `최근 3개월 범위에서 아래로부터 ${n(q.pct)}% 지점`;
    $('posD').style.left = `${q.pct}%`;
    $('posL').textContent = `최저 ${n(q.lo[1] * u.per, 2)} (${day(q.lo)}), 지금 +${n(q.above, 1)}%`;
    $('posH').textContent = `최고 ${n(q.hi[1] * u.per, 2)} (${day(q.hi)})`;
  }
  $('fxL').textContent = `${u.name} ${c}`;
  const rate = lv || cu;
  if (st.side === 'kr') st.fx = +(st.kr / rate).toFixed(u.dec); else st.kr = Math.round(st.fx * rate);
  for (const k of ['fx', 'kr']) if (document.activeElement !== $(k) || st.side !== k) $(k).value = st[k] || '';
  $('all').innerHTML = '<tr><th>통화</th><th>' + (isLive ? '실시간' : '최근 조회') + '</th><th>관세청</th><th>3개월 위치</th></tr>' + Object.entries(CUR).map(([k, v]) => {
    const a = live?.rates[k], b = w.rates[k];
    return `<tr><td><button data-c="${k}" aria-current="${k === c}">${v.name}${v.per > 1 ? ' ' + v.per : ''}</button></td><td>${a ? n(a * v.per, 2) : '-'}</td><td>${b ? n(b * v.per, 2) : '-'}</td><td>${(p => p ? n(p.pct) + '%' : '-')(pos(k))}</td></tr>`;
  }).join('');
  $('allN').textContent = '3개월 위치는 최저가 0%, 최고가 100%입니다. 낮을수록 외화를 싸게 살 수 있는 때입니다. 실시간은 시장 중간값이라 환전과 카드 결제에는 은행 수수료가 더 붙습니다. 주말에는 거의 움직이지 않습니다.';
}

function cash() {
  const c = st.cur, u = CUR[c], w = C.weekFor(customs.weeks, today), base = live?.rates[c] || w.rates[c];
  $('cash').hidden = !ex?.markup[c];
  if (!ex?.markup[c]) return;
  const amt = st.fx || (u.per > 1 ? 10000 : 1000), seen = (st.seen?.[c] || 0) / u.per;
  const rs = C.exchangeRows(ex, c, base, amt, st.pref, seen), f = n(amt, amt % 1 ? 2 : 0);
  $('seenL').textContent = `내가 본 환율 (${u.per > 1 ? u.per : 1} ${c})`;
  if (document.activeElement !== $('seen')) $('seen').value = st.seen?.[c] || '';
  const me = rs.find(r => r.id === 'seen'), local = rs.find(r => r.id === 'kiosk'), bank = rs.filter(r => r.bank), hi = bank.at(-1), lo = bank[0];
  $('cashS').textContent = me ? `내가 본 환율은 ${C.verdict(me.pct)}. ${f} ${c}에 시장가보다 ${n(Math.abs(me.extra))}원 ${me.extra >= 0 ? '더 냅니다' : '덜 냅니다'}.`
    : local ? `${f} ${c}는 무인환전기에서 약 ${n(local.krw)}원. 은행 창구보다 ${n(Math.max(0, lo.krw - local.krw))}~${n(Math.max(0, hi.krw - local.krw))}원 쌉니다.`
    : `${f} ${c}는 은행 창구에서 약 ${n(lo.krw)}~${n(hi.krw)}원. 이 통화는 무인환전기에서 팔지 않습니다.`;
  $('cashT').innerHTML = `<tr><th>곳</th><th>${u.per > 1 ? u.per : 1} ${c}</th><th>${f} ${c}</th></tr>` + rs.map(r => {
    const v = C.verdict(r.pct);
    return `<tr class="${r.id === 'seen' ? 'me ' : ''}${v === '비쌈' ? 'hi' : ''}"><td>${r.id === 'seen' ? '<b>내가 본 환율</b>' : esc(r.name)}${r.note ? `<small>${esc(r.note)}</small>` : ''}</td><td>${n(r.rate * u.per, 2)}<small class="x">${v} ${r.pct >= 0 ? '+' : ''}${n(r.pct, 1)}%</small></td><td><b>${n(r.krw)}원</b><small>${r.extra >= 0 ? '+' : ''}${n(r.extra)}원</small></td></tr>`;
  }).join('');
  const old = (Date.parse(today) - Date.parse(ex.asOf)) / 864e5 > 60;
  $('cashN').innerHTML = `추정값입니다. ${ex.asOf.replaceAll('-', '.')}에 확인한 곳별 가산율을 지금 환율에 적용했습니다.${old ? ' <span class="bad">확인한 지 두 달이 넘었습니다.</span>' : ''} 우대율은 은행 창구에만 적용됩니다. 환전 직전에 <a href="${esc(ex.source)}" target="_blank" rel="noopener" style="color:inherit">와우패스 환율 비교</a>에서 실제 값을 확인하세요.`;
}

function draw() {
  save(); top(); cash();
  const c = st.cur, u = CUR[c], w = C.weekFor(customs.weeks, st.arr), end = C.addDays(w.start, 6);
  const f = v => `${n(v, u.dec)} ${c}`;
  const gross = st.items.reduce((s, x) => s + (x.price || 0), 0);
  const refund = st.ref && !(u.min && gross * (1 - st.disc / 100) < u.min);
  const r = C.cartTotal(st.items, { rates: w.rates, cur: c, discount: st.disc, refund, vat: st.vat, fee: st.fee });
  const lim = C.limitLocal(w.rates, c), room = lim - r.net, p = r.usd / 400 * 100;
  $('pl').textContent = `가격 ${c}`;
  $('leftL').textContent = r.overUsd ? '한도를 넘은 금액' : '더 담을 수 있는 금액';
  $('left').textContent = f(Math.max(r.overUsd ? 1 / 10 ** u.dec : 0, r.overUsd ? Math.ceil(-room * 10 ** u.dec) / 10 ** u.dec : Math.floor(room * 10 ** u.dec) / 10 ** u.dec));
  $('usd').innerHTML = `$${n(r.usd, 2)} / $400 ${r.overUsd ? '<span class="over">초과</span>' : ''}`;
  $('ml').innerHTML = `${n(r.ml / 1000, 2)}L / 2L ${r.overMl ? '<span class="over">초과</span>' : ''}`;
  $('krw').textContent = `${n(r.krw)}원`;
  $('pct').textContent = `금액 한도의 ${n(p)}% 사용`; $('pctT').textContent = `${n(p)}%`;
  $('liq').style.transform = `translateY(${(1 - Math.min(p, 100) / 100) * 154}px)`;
  let t = `관세청 고시 ${md(w.start)}~${md(end)}: 1달러 ${n(w.rates.USD, 2)}원, ${u.per > 1 ? u.per : 1} ${c} ${n(w.rates[c] * u.per, 2)}원. $400은 ${f(lim)}입니다.`;
  if (!w.exact && w.aheadWeeks > 0 && c !== 'USD') {
    const k = Math.min(w.aheadWeeks, Math.max(1, customs.weeks.length >> 1)), d = C.worstDrop(customs.weeks, c, k);
    t += ` 입국 주의 환율은 아직 고시 전입니다. 지난 고시에서 ${k}주 사이 한도가 가장 많이 준 폭(${n(d * 100, 1)}%)이 되풀이되면 ${f(Math.floor(lim * (1 + d)))}입니다(최근 ${customs.weeks.length}주 기준). 그 안으로 맞추는 편이 안전합니다.`;
  } else if (!w.exact && w.aheadWeeks > 0) t += ' 입국 주의 환율은 아직 고시 전입니다.';
  $('week').textContent = t;
  $('refN').textContent = !st.ref ? '환급 전 가격으로 계산합니다. 가장 보수적인 기준입니다.' : u.min && !refund ? `대만은 ${n(u.min)} ${c} 이상 사야 환급되어, 지금은 환급을 빼지 않았습니다.` : '세관이 영수증 총액으로 볼 수도 있습니다. 한도에 가까우면 환급을 끄고도 확인하세요.';
  $('steps').innerHTML = [['가격 합계', f(r.gross)], r.off && ['매장 할인', '-' + f(r.off)], r.back && ['세금 환급', '-' + f(r.back)], ['실제 낸 금액', f(r.net)], ['달러 환산', `${n(r.net, u.dec)} × ${w.rates[c]} ÷ ${n(w.rates.USD, 2)} = $${n(r.usd, 2)}`]].filter(Boolean).map(x => `<tr><td>${x[0]}</td><td>${x[1]}</td></tr>`).join('');

  const ds = C.seriesOf(daily, c);
  const kinds = [ds.length > 30 && ['day', '매매기준율'], ['week', '관세청 고시'], c !== 'USD' && ['limit', '$400 한도']].filter(Boolean);
  if (!kinds.some(k => k[0] === st.kind)) st.kind = kinds[0][0];
  $('kind').innerHTML = kinds.map(k => `<button data-v="${k[0]}" aria-pressed="${k[0] === st.kind}">${k[1]}</button>`).join('');
  if (!C.WINDOWS[st.win]) st.win = 365;
  $('win').innerHTML = [[90, '3개월'], [180, '6개월'], [365, '1년']].map(k => `<button data-v="${k[0]}" aria-pressed="${k[0] === st.win}">${k[1]}</button>`).join('');
  chart(); shop();
  const old = [C.addDays(customs.weeks.at(-1)[0], 6) < today && '관세청 고시환율이 지난주 값입니다.'].filter(Boolean).join(' ');
  $('src').innerHTML = `${old ? `<span class="bad">${old}</span> ` : ''}자료: 실시간 Coinbase, 관세청 관세환율정보(최신 ${customs.weeks.at(-1)[0]} 주), 서울외국환중개 매매기준율(한국은행 제공)(최신 ${esc(daily.dates.at(-1) || '없음')})`;
  $('logB').hidden = !log.length;
  $('log').innerHTML = log.slice(0, 8).map(a => `<li>${md(a.date)} ${esc(a.cur)} ${C.WINDOWS[a.tier] || ''} 최저, ${n(a.value * (CUR[a.cur]?.per || 1), 2)}원</li>`).join('');
}

function current() {
  const c = st.cur, k = st.kind, per = k === 'limit' ? 1 : CUR[c].per, dec = k === 'limit' ? CUR[c].dec : 2;
  const s = (k === 'day' ? C.seriesOf(daily, c) : k === 'week' ? C.customsSeries(customs.weeks, c) : C.limitSeries(customs.weeks, c)).map(x => [x[0], x[1] * per]);
  return { s, dec, unit: k === 'limit' ? c : '원', hi: k === 'limit' };
}
function chart() {
  if (!customs || !st.kind) return;
  const { s, dec, unit, hi } = current(), c = st.cur, best = hi ? '최대' : '최저';
  const cut = w => { const f = C.addDays(s.at(-1)[0], -w); return s.filter(x => x[0] >= f); }, v = cut(st.win);
  const ext = a => a.reduce((m, x) => ((hi ? x[1] > m[1] : x[1] < m[1]) ? x : m));
  const lv = live?.rates[c], now = st.kind === 'day' && lv ? [today, lv * CUR[c].per] : s.at(-1), lo = ext(v);
  $('tT').textContent = `${hi ? '$400 한도' : `${CUR[c].per > 1 ? CUR[c].per + ' ' : ''}${CUR[c].name}`} ${n(now[1], dec)}${unit === '원' ? '원' : ' ' + unit}`;
  $('stats').innerHTML = `<tr><th>기간</th><th>${best}</th><th>날짜</th><th>지금과 차이</th></tr>` + [90, 180, 365].map(w => {
    const name = C.WINDOWS[w];
    if (s[0][0] > C.addDays(s.at(-1)[0], -w)) return `<tr><td>${name}</td><td colspan="3">자료 부족 (키 연결 후 채워집니다)</td></tr>`;
    const e = ext(cut(w)), d = (now[1] / e[1] - 1) * 100;
    return `<tr><td>${name}</td><td>${n(e[1], dec)}</td><td>${e[0].slice(2).replaceAll('-', '.')}</td><td>${(hi ? now[1] >= e[1] : now[1] <= e[1]) ? `지금이 ${best}` : `${d > 0 ? '+' : ''}${n(d, 2)}%`}</td></tr>`;
  }).join('');
  $('tN').textContent = st.kind === 'day' ? '선은 하루 한 번 고시되는 매매기준율이고, 차이는 위의 현재 환율로 계산합니다.' : '일주일에 한 번 바뀌는 관세청 고시환율 기준입니다.';

  const W = $('chart').clientWidth, H = 240, L = 4, R = 4, T = 34, B = 26;
  if (!W) return;
  const ys = v.map(x => x[1]); let a = Math.min(...ys), b = Math.max(...ys); const pad = (b - a || b * .01) * .12; a -= pad; b += pad;
  const t0 = Date.parse(v[0][0]), t1 = Date.parse(v.at(-1)[0]) || t0 + 1;
  const X = d => L + 6 + (Date.parse(d) - t0) / (t1 - t0 || 1) * (W - L - R - 12), Y = y => T + (b - y) / (b - a) * (H - T - B);
  const lx = X(lo[0]), ly = Y(lo[1]), anc = lx < 90 ? 'start' : lx > W - 90 ? 'end' : 'middle';
  const grid = [.25, .5, .75].map(q => a + (b - a) * q);
  $('chart').innerHTML = grid.map(g => `<line x1="0" x2="${W}" y1="${Y(g)}" y2="${Y(g)}" stroke="var(--line)"/><text x="0" y="${Y(g) - 4}" font-size="13" fill="var(--soft)" stroke="var(--bg)" stroke-width="4" paint-order="stroke">${n(g, dec)}</text>`).join('')
    + `<path d="M${v.map(x => X(x[0]).toFixed(1) + ' ' + Y(x[1]).toFixed(1)).join('L')}" fill="none" stroke="var(--mark)" stroke-width="2" stroke-linejoin="round"/>`
    + `<circle cx="${lx}" cy="${ly}" r="5" fill="var(--liquid)" stroke="var(--bg)" stroke-width="2"/><text x="${lx}" y="${hi ? ly - 11 : ly + 20}" text-anchor="${anc}" font-size="14" font-weight="700" fill="var(--ink)" stroke="var(--bg)" stroke-width="4" paint-order="stroke">${best} ${n(lo[1], dec)}</text>`
    + `<text x="0" y="${H - 4}" font-size="13" fill="var(--soft)">${v[0][0].slice(2).replaceAll('-', '.')}</text><text x="${W}" y="${H - 4}" text-anchor="end" font-size="13" fill="var(--soft)">${v.at(-1)[0].slice(2).replaceAll('-', '.')}</text>`
    + `<g id="hv" visibility="hidden"><line y1="${T}" y2="${H - B}" stroke="var(--soft)"/><circle r="5" fill="var(--mark)" stroke="var(--bg)" stroke-width="2"/></g>`;
  $('chart').onpointermove = $('chart').onpointerdown = e => {
    const x = e.clientX - $('chart').getBoundingClientRect().left;
    const q = v.reduce((m, z) => (Math.abs(X(z[0]) - x) < Math.abs(X(m[0]) - x) ? z : m)), g = $('hv'), tip = $('tip');
    g.setAttribute('visibility', 'visible'); g.children[0].setAttribute('x1', X(q[0])); g.children[0].setAttribute('x2', X(q[0]));
    g.children[1].setAttribute('cx', X(q[0])); g.children[1].setAttribute('cy', Y(q[1]));
    tip.hidden = false; tip.textContent = `${q[0].slice(2).replaceAll('-', '.')}  ${n(q[1], dec)} ${unit}`;
    tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, X(q[0]) - tip.offsetWidth / 2)) + 'px';
  };
  $('chart').onpointerleave = () => { $('hv')?.setAttribute('visibility', 'hidden'); $('tip').hidden = true; };
}

function shop() {
  const s = C.seriesOf(daily, 'USD'), t = C.addDays(today, 1), a = C.shopRate(s, today), b = C.shopRate(s, t);
  if (!a) { $('s1L').textContent = '환율 데이터가 아직 없습니다'; return; }
  const wd = new Date(today + 'T00:00:00Z').getUTCDay(), todayFixed = s.at(-1)[0] >= today || wd === 0 || wd === 6; // 주말에는 새 고시가 없다
  $('s1L').textContent = `오늘 ${md(today)}`; $('s1').textContent = n(a.rate, 2); $('s1D').textContent = `${md(a.fixed)} 고시`;
  $('s2L').textContent = `내일 ${md(t)}`; $('s2').textContent = todayFixed ? n(b.rate, 2) : '대기'; $('s2D').textContent = todayFixed ? `${md(b.fixed)} 고시, ${b.rate < a.rate ? '내일이 유리' : b.rate > a.rate ? '오늘이 유리' : '변동 없음'}` : '오늘 고시 반영 전 (휴일이면 오늘과 같음)';
  $('shopK').textContent = `$${n(st.shopU, 2)} = ${n(Math.floor(st.shopU * a.rate))}원`;
}
if ('serviceWorker' in navigator && location.hostname.endsWith('github.io')) navigator.serviceWorker.register('sw.js').catch(() => {});
