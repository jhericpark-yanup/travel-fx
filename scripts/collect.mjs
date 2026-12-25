// 환율 수집 → 최저가 판정 → 텔레그램 알림. GitHub Actions가 평일 매시간 실행한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from '../site/core.js';
import * as api from './sources.mjs';

const { CUR, addDays, sundayOf } = core;
const num = (v, d) => v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
const md = iso => `${+iso.slice(5, 7)}/${+iso.slice(8)}`;
const show = (cur, v) => `${cur}${CUR[cur].per > 1 ? ` ${CUR[cur].per}` : ''} = ${num(v * CUR[cur].per, 2)}원`;
const pct = (a, b) => `${a >= b ? '+' : ''}${((a / b - 1) * 100).toFixed(2)}%`;

export async function updateCustoms(customs, key, cfg, today, src = api, budgetMs = 60000) {
  const deadline = Date.now() + budgetMs; // 서버가 느려도 알림까지 막지 않도록 시간을 제한한다
  const wanted = Object.keys(cfg.currencies);
  const have = new Map(customs.weeks);
  const before = customs.weeks.at(-1)?.[0] ?? '';
  const next = addDays(sundayOf(today), 7);
  const from = customs.backfilled ? addDays(next, -56) : sundayOf(addDays(today, -365 * cfg.historyYears));
  const todo = [];
  for (let d = next; d >= from; d = addDays(d, -7)) if (!have.has(d)) todo.push(d);
  let failed = 0, streak = 0;
  const worker = async () => {
    for (let d; (d = todo.shift());) {
      if (streak >= 4 || Date.now() > deadline) { failed += 1 + todo.length; todo.length = 0; break; }
      try {
        const w = await src.customsWeek(key, d, wanted);
        streak = 0;
        // 다음 주 고시 전에는 이번 주 값이 그대로 돌아올 수 있어 걸러 낸다
        if (!w || (d === next && w[0] === d && JSON.stringify(w[1]) === JSON.stringify(have.get(addDays(d, -7))))) continue;
        have.set(w[0], w[1]);
      } catch (e) {
        if (e.fatal) { todo.length = 0; throw e; }
        failed++; streak++;
      }
    }
  };
  let error = null;
  const results = await Promise.allSettled([1, 2, 3, 4].map(worker));
  error = results.find(r => r.status === 'rejected')?.reason ?? null;
  customs.weeks = [...have].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  // 병렬 조회라 이번 주가 다음 주보다 늦게 도착했을 수 있어 한 번 더 확인
  const [p, l] = customs.weeks.slice(-2);
  if (p && l && l[0] === next && JSON.stringify(p[1]) === JSON.stringify(l[1])) customs.weeks.pop();
  if (!error && !failed) customs.backfilled = true;
  if (!error && failed) error = new Error(`관세청 API: ${failed}개 주를 받지 못했습니다. 다음 실행에서 다시 받습니다`);
  return { error, fresh: customs.weeks.filter(w => before && w[0] > before).map(w => w[0]) };
}

export async function updateDaily(daily, key, cfg, today, src = api) {
  const map = Object.fromEntries(Object.keys(cfg.currencies).map(c => [c, new Map(core.seriesOf(daily, c))]));
  daily.backfilled ??= {};
  let error = null;
  for (const [cur, c] of Object.entries(cfg.currencies)) {
    const last = [...map[cur].keys()].at(-1);
    if (daily.backfilled[cur] && last >= today) continue; // 오늘 고시를 이미 받았다
    const from = daily.backfilled[cur] && last ? addDays(last, -14) : addDays(today, -365 * cfg.historyYears);
    try {
      for (const [d, v] of await src.ecosDaily(key, c.ecos, c.ecosUnit, from, today)) map[cur].set(d, v);
      if (map[cur].size) daily.backfilled[cur] = true;
    } catch (e) { error = e; if (!e.message.includes('API 오류')) break; } // 연결 문제면 나머지 통화도 기다리지 않는다
  }
  daily.dates = [...new Set(Object.values(map).flatMap(m => [...m.keys()]))].sort();
  daily.rates = Object.fromEntries(Object.entries(map).map(([c, m]) => [c, daily.dates.map(d => m.get(d) ?? null)]));
  return { error };
}

export function buildAlerts({ customs, daily, state, cfg, freshWeeks, live = null, today = core.kstToday() }) {
  const A = cfg.alerts, msgs = [], log = [];
  const next = structuredClone(state);
  next.last ??= {}; next.checked ??= {};
  const label = t => `${core.WINDOWS[t] ?? t + '일'} 최저`;
  const cw = customs.weeks.at(-1);

  for (const cur of A.watch) {
    const s = core.seriesOf(daily, cur);
    if (!s.length) continue;
    const seen = next.checked[cur], official = s.length;
    // 실행이 며칠 빠졌어도 그사이의 기록을 건너뛰지 않는다. 첫 실행은 최신 값만 본다.
    let start = seen ? s.findIndex(x => x[0] > seen) : official - 1;
    if (start < 0) start = official;
    const lv = live?.[cur];
    if (A.live && core.plausible(lv, s.at(-1)[1])) s.push([today, lv]);
    let hit = null;
    for (let i = Math.max(start, official - 10); i < s.length; i++) {
      const tier = core.milestone(s, { idx: i, windows: A.windows });
      const [date, value] = s[i];
      if (!core.shouldAlert(tier, value, date, next.last[cur], A)) continue;
      next.last[cur] = { tier, value, date };
      hit = { i, tier, value, date };
    }
    next.checked[cur] = s[official - 1][0];
    if (!hit) continue;
    const { i, tier, value, date } = hit, isLive = i >= official;
    log.push({ date, cur, value, tier });
    const avg = s.slice(0, i + 1).filter(x => x[0] >= addDays(date, -90)), m = avg.reduce((t, x) => t + x[1], 0) / avg.length;
    const lines = [`💱 ${label(tier)}  ${show(cur, value)}`,
      `${isLive ? '실시간 기준' : `${md(date)} 고시`}, 직전 고시 대비 ${pct(value, s[i - 1][1])}, 3개월 평균 대비 ${pct(value, m)}`];
    if (!isLive && s.length > i + 1) lines.push(`지금은 ${show(cur, s.at(-1)[1])}`);
    if (cw?.[1][cur]) lines.push(`관세청 고시 ${show(cur, cw[1][cur])} (${md(cw[0])}~${md(addDays(cw[0], 6))})`);
    msgs.push(lines.join('\n'));
  }

  const wk = freshWeeks.at(-1);
  if (wk && A.weeklyDigest && customs.weeks.length > 1) {
    const [prev, now] = customs.weeks.slice(-2);
    const back = n => core.WINDOWS[n] ?? n + '일';
    const lines = [`📋 관세청 고시환율  ${md(wk)}~${md(addDays(wk, 6))} 입국 적용`];
    for (const cur of A.watch) {
      if (!now[1][cur] || !prev[1][cur]) continue;
      const opt = { windows: A.windows };
      const low = core.milestone(core.customsSeries(customs.weeks, cur), opt);
      let line = `${show(cur, now[1][cur])} (${pct(now[1][cur], prev[1][cur])})${low ? ` ${back(low)} 최저` : ''}`;
      if (cur !== 'USD') {
        const a = core.limitLocal(now[1], cur), b = core.limitLocal(prev[1], cur);
        const high = core.milestone(core.limitSeries(customs.weeks, cur), { ...opt, dir: 1 });
        line += `\n  주류 $400 = ${num(a, CUR[cur].dec)} ${cur} (${a >= b ? '+' : ''}${num(a - b, CUR[cur].dec)})${high ? ` ${back(high)} 최대` : ''}`;
      }
      lines.push(line);
    }
    msgs.push(lines.join('\n'));
  }
  return { msgs, next, log };
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const read = (f, d) => { const p = path.join(root, f); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : d; };
  const write = (f, v) => { const p = path.join(root, f), t = JSON.stringify(v) + '\n'; if (fs.existsSync(p) && fs.readFileSync(p, 'utf8') === t) return false; fs.writeFileSync(p, t); return true; };
  const { DATA_GO_KR_KEY, ECOS_KEY, TELEGRAM_BOT_TOKEN: tok, TELEGRAM_CHAT_ID: chat, SEND_TEST } = process.env;
  const cfg = read('config.json');
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '').split('/');
  const url = cfg.siteUrl || (repo ? `https://${owner.toLowerCase()}.github.io/${repo}/` : '');
  const today = core.kstToday();

  const missing = Object.entries({ DATA_GO_KR_KEY, ECOS_KEY, TELEGRAM_BOT_TOKEN: tok, TELEGRAM_CHAT_ID: chat }).filter(x => !x[1]?.trim()).map(x => x[0]);
  if (missing.length) throw new Error(`Secrets에 다음 값이 없습니다: ${missing.join(', ')}`);

  const customs = read('site/data/customs.json', { weeks: [] });
  const daily = read('site/data/daily.json', { dates: [], rates: {} });
  const state = read('state/alerts.json', {});
  const prevWeek = customs.weeks.at(-1)?.[0] ?? '';
  const c = await updateCustoms(customs, DATA_GO_KR_KEY.trim(), cfg, today);
  const d = await updateDaily(daily, ECOS_KEY.trim(), cfg, today);

  let live = null;
  try { live = await api.liveRates(core.LIVE_URL, core.parseLive); } catch (e) { console.warn(`::warning::${e.message}`); } // 없어도 공식 고시로 계속한다
  const { msgs, next, log } = buildAlerts({ customs, daily, state, cfg, freshWeeks: c.fresh, live, today });
  next.fails ??= {};
  for (const [name, err] of [['관세청', c.error], ['한국은행', d.error]]) {
    next.fails[name] = err ? (next.fails[name] || 0) + 1 : 0;
    if (err) console.warn(`::warning::${err.message}`);
    if (next.fails[name] === 5) msgs.push(`⚠️ ${name} 환율을 5번 연속 받지 못했습니다.\n${err.message}`);
  }
  if (!state.started && !c.error && !d.error) {
    msgs.unshift(`✅ 환율 알림을 시작합니다.\n감시 통화: ${cfg.alerts.watch.join(', ')}\n관세청 ${customs.weeks.length}주, 매매기준율 ${daily.dates.length}일치를 받았습니다.`);
    next.started = today;
  }
  if (SEND_TEST === 'true') msgs.unshift('🔔 테스트 알림입니다. 이 메시지가 보이면 연결은 정상입니다.');
  // 발송에 성공한 뒤에만 기록을 저장한다. 실패하면 다음 실행에서 다시 보낸다.
  if (msgs.length) await api.telegram(tok.trim(), chat.trim(), [...msgs, url].filter(Boolean).join('\n\n'));

  const changed = [write('site/data/customs.json', customs), write('site/data/daily.json', daily),
    write('site/data/alerts.json', [...log, ...read('site/data/alerts.json', [])].slice(0, 30)), write('state/alerts.json', next)].some(Boolean);
  if (changed && live) write('site/data/live.json', { at: new Date().toISOString(), rates: live });
  console.log(`완료: 관세청 최신 ${customs.weeks.at(-1)?.[0]} (이전 ${prevWeek}), 매매기준율 최신 ${daily.dates.at(-1)}, 알림 ${msgs.length}건`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(e => { console.error(`::error::${e.message}`); process.exit(1); });
