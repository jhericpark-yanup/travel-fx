import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../site/core.js';
import { parseCustoms, parseEcos } from '../scripts/sources.mjs';
import { updateCustoms, updateDaily, buildAlerts } from '../scripts/collect.mjs';
import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url)));
const w13 = { USD: 1317.78, TWD: 39.91 };

test('기존 계산기 화면(13,990 TWD, 2% 할인, 환급 5%/20%)과 맞는다', () => {
  const r = c.cartTotal([{ price: 13990, ml: 700 }], { rates: w13, cur: 'TWD', discount: 2, refund: true, vat: 5, fee: 20 });
  assert.equal(Math.floor(r.net), 13187);
  assert.ok(Math.abs(r.usd - 399.38) < 0.035, String(r.usd));
  assert.equal(r.overUsd, false);
});
test('환전 비교: 2026-12-25 화면의 값과 맞는다', () => {
  const ex = JSON.parse(fs.readFileSync(new URL('../site/data/exchange.json', import.meta.url)));
  const at = (cur, base, id, ...a) => c.exchangeRows(ex, cur, base, 1000, ...a).find(r => r.id === id);
  assert.ok(Math.abs(at('TWD', 40.42, 'kiosk').rate - 40.54) < 0.01);
  assert.ok(Math.abs(at('TWD', 40.42, 'busan').rate - 45.67) < 0.01);
  assert.ok(Math.abs(at('USD', 1333.76, 'kb').rate - 1357.1) < 0.1);
  assert.ok(Math.abs(at('USD', 1333.76, 'kb', 90).pct - 0.175) < 0.001, '90% 우대');
  assert.equal(at('USD', 1333.76, 'icn', 90).pct, at('USD', 1333.76, 'icn').pct, '공항 창구는 우대 제외');
  assert.equal(c.exchangeRows(ex, 'GBP', 1700, 1).some(r => r.id === 'kiosk'), false);
  assert.equal(c.verdict(at('TWD', 40, 'seen', 0, 44).pct), '비쌈');
});
test('3개월 범위에서 현재 위치', () => {
  const s = [['2026-09-01', 50], ['2026-10-01', 40], ['2026-11-01', 44], ['2026-12-24', 41]];
  const p = (now, d = 90) => c.rangePos(s, now, '2026-12-25', d);
  assert.equal(p(41).pct, 25, '3개월보다 오래된 50은 제외');
  assert.equal(p(41).above.toFixed(1), '2.5');
  assert.deepEqual([p(39).pct, p(39).lo[0], p(45).pct], [0, '2026-12-25', 100], '범위를 벗어나면 지금이 최저/최고');
  assert.equal(p(41, 365), null, '자료가 기간을 못 덮으면 표시 안 함');
});
test('$400 한도는 버림이라 그 금액을 그대로 써도 넘지 않는다', () => {
  assert.equal(c.limitLocal(w13, 'TWD'), 13207);
  const usd = p => c.cartTotal([{ price: p }], { rates: w13, cur: 'TWD' });
  assert.equal(usd(13207).overUsd, false);
  assert.equal(usd(13208).overUsd, true);
});
test('정확히 $400, 2L는 한도 안', () => {
  const r = c.cartTotal([{ price: 400, ml: 2000 }], { rates: { USD: 1300 }, cur: 'USD' });
  assert.deepEqual([r.usd, r.overUsd, r.overMl], [400, false, false]);
});
test('입국일로 주를 찾고, 고시 전이면 알린다', () => {
  const ws = [['2026-12-13', w13], ['2026-12-20', w13]];
  assert.equal(c.weekFor(ws, '2026-12-19').start, '2026-12-13');
  assert.equal(c.weekFor(ws, '2026-12-20').start, '2026-12-20');
  assert.deepEqual([c.weekFor(ws, '2027-01-03').exact, c.weekFor(ws, '2027-01-03').aheadWeeks], [false, 2]);
});
test('면세점은 직전 고시일 값을 쓴다', () => {
  const s = [['2026-12-18', 1349.9], ['2026-12-21', 1340.9], ['2026-12-22', 1337.2]];
  assert.equal(c.shopRate(s, '2026-12-22').rate, 1340.9);
  assert.equal(c.shopRate(s, '2026-12-20').rate, 1349.9);
});
const mk = vals => vals.map((v, i) => [c.addDays('2020-01-01', i), v]);
test('3개월/6개월/1년 최저 단계', () => {
  const up = n => Array.from({ length: n }, (_, i) => 100 + i);
  assert.equal(c.milestone(mk([...up(89), 50])), null, '자료가 3개월을 못 덮으면 판정 안 함');
  assert.equal(c.milestone(mk([...up(90), 50])), 90);
  assert.equal(c.milestone(mk([40, ...up(180), 50])), 180);
  assert.equal(c.milestone(mk([40, ...up(365), 50])), 365, '1년보다 오래된 저점은 무시');
  assert.equal(c.milestone(mk([...up(90), 100])), null, '동률은 최저가 아님');
  assert.equal(c.milestone(mk([...up(90), 500]), { dir: 1 }), 90);
});
test('반복 알림 억제', () => {
  const o = cfg.alerts, last = { tier: 180, value: 40, date: '2026-12-01' };
  assert.equal(c.shouldAlert(180, 39.95, '2026-12-02', last, o), false);
  assert.equal(c.shouldAlert(365, 39.95, '2026-12-02', last, o), true);
  assert.equal(c.shouldAlert(90, 39.7, '2026-12-02', last, o), true);
  assert.equal(c.shouldAlert(90, 39.95, '2026-12-11', last, o), true);
});
test('실시간 환율 해석과 이상값 거르기', () => {
  const r = c.parseLive({ data: { rates: { KRW: '1339.88', TWD: '33.1103673', JPY: '161.7055' } } });
  assert.deepEqual([r.USD, +r.TWD.toFixed(2), +r.JPY.toFixed(3)], [1339.88, 40.47, 8.286]);
  assert.throws(() => c.parseLive({}));
  assert.equal(c.plausible(40, 40.4), true);
  assert.equal(c.plausible(30, 40.4), false);
});
const xml = (d, r) => `<response><header><resultCode>00</resultCode></header><body><items>${Object.entries(r).map(([k, v]) => `<item><aplyBgnDt>${d}</aplyBgnDt><cntySgn>X</cntySgn><currSgn>${k}</currSgn><fxrt>${v}</fxrt><imexTp>2</imexTp></item>`).join('')}</items></body></response>`;
test('응답 해석과 오류', () => {
  assert.deepEqual(parseCustoms(xml('20261220', { USD: '1,337.88', TWD: 40.43, ZZZ: 1 }), ['USD', 'TWD']), ['2026-12-20', { USD: 1337.88, TWD: 40.43 }]);
  assert.throws(() => parseCustoms('<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>E</errMsg><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>', []), /NOT_REGISTERED/);
  assert.deepEqual(parseEcos({ RESULT: { CODE: 'INFO-200', MESSAGE: '' } }).rows, []);
  assert.throws(() => parseEcos({ RESULT: { CODE: 'INFO-100', MESSAGE: '인증키' } }), /INFO-100/);
});
test('수집부터 알림까지: 3년치, 다음 주 미고시, 엔화 100단위', async () => {
  const today = '2026-12-23', customs = { weeks: [] }, daily = { dates: [], rates: {} };
  let calls = 0;
  const src = {
    customsWeek: async (k, d) => { calls++; const n = d > '2026-12-20' ? '2026-12-20' : d; const t = Date.parse(n) / 6048e5; return [d, { USD: 1300 + (t % 7), TWD: 40 + (t % 3), JPY: 8.3, GBP: 1700 }]; },
    ecosDaily: async (k, item, unit, from) => { const o = []; for (let d = from; d <= today; d = c.addDays(d, 1)) if (new Date(d).getUTCDay() % 6) o.push([d, d === '2026-12-23' ? 30 : 40]); return o; },
  };
  const r = await updateCustoms(customs, 'k', cfg, today, src);
  assert.equal(r.error, null);
  assert.ok(calls < 1000, `하루 한도 안: ${calls}`);
  assert.equal(customs.weeks.at(-1)[0], '2026-12-20', '미고시 주는 저장하지 않음');
  assert.ok(customs.weeks[0][0] < '2024-01-01');
  await updateDaily(daily, 'k', cfg, today, src);
  const a = buildAlerts({ customs, daily, state: {}, cfg, freshWeeks: ['2026-12-20'] });
  assert.match(a.msgs[0], /1년 최저  TWD = 30\.00원/);
  assert.match(a.msgs.at(-1), /12\/20~12\/26 입국 적용/);
  console.log(a.msgs[0] + '\n---\n' + a.msgs.at(-1));
  assert.equal(buildAlerts({ customs, daily, state: a.next, cfg, freshWeeks: [], live: { TWD: 29.95 }, today }).msgs.length, 0, '같은 날 다시 돌려도 중복 없음');
  const lv = buildAlerts({ customs, daily, state: a.next, cfg, freshWeeks: [], live: { TWD: 29.5 }, today });
  assert.match(lv.msgs[0], /1년 최저  TWD = 29\.50원\n실시간 기준/);
  assert.equal(buildAlerts({ customs, daily, state: a.next, cfg, freshWeeks: [], live: { TWD: 20 }, today }).msgs.length, 0, '튀는 값은 무시');
  assert.equal(buildAlerts({ customs, daily, state: lv.next, cfg, freshWeeks: [], live: { TWD: 29.45 }, today }).msgs.length, 0);
  calls = 0; await updateCustoms(customs, 'k', cfg, today, src);
  assert.equal(calls, 1, '이후에는 다음 주만 확인');
});
test('관세청 서버가 응답하지 않아도 금방 포기하고 받은 만큼 남긴다', async () => {
  let n = 0;
  const dead = { customsWeek: async (k, d) => { n++; if (n <= 10) return [d, { USD: 1300 + n, TWD: 40 }]; await new Promise(r => setTimeout(r, 5)); throw new Error('연결 실패'); } };
  const cu = { weeks: [] };
  const r = await updateCustoms(cu, 'k', cfg, '2026-12-23', dead);
  assert.ok(n < 25, `호출 ${n}번`);
  assert.equal(cu.weeks.length, 10);
  assert.match(r.error.message, /받지 못했습니다/);
  assert.ok(!cu.backfilled, '다음 실행에서 이어 받는다');
  const slow = { customsWeek: async (k, d) => { await new Promise(r => setTimeout(r, 30)); return [d, { USD: 1300, TWD: 40 }]; } };
  const t = Date.now();
  await updateCustoms({ weeks: [] }, 'k', cfg, '2026-12-23', slow, 100);
  assert.ok(Date.now() - t < 400);
});
