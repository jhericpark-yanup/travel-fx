// 공식 API 두 곳에서 환율을 읽는다. 오류 문구에는 인증키가 든 주소를 절대 넣지 않는다.
const CUSTOMS = 'https://apis.data.go.kr/1220000/retrieveTrifFxrtInfo/getRetrieveTrifFxrtInfo';
const ECOS = 'https://ecos.bok.or.kr/api/StatisticSearch';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getText(url, label, tries = 2) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const text = await r.text();
      if (r.status >= 500 && i < tries) throw new Error('retry');
      return { status: r.status, text };
    } catch {
      if (i >= tries) throw new Error(`${label}: 서버에 연결하지 못했습니다`);
      await sleep(i * 1500);
    }
  }
}
const tag = (xml, name) => xml.match(new RegExp(`<${name}>\\s*(?:<!\\[CDATA\\[)?([^<\\]]*)`))?.[1].trim();

export function parseCustoms(xml, wanted) {
  const code = tag(xml, 'resultCode') ?? tag(xml, 'returnReasonCode');
  if (code === '03') return null; // 해당 주 고시 없음
  if (code !== '00') {
    const msg = tag(xml, 'returnAuthMsg') || tag(xml, 'resultMsg') || tag(xml, 'errMsg') || '알 수 없는 응답';
    const e = new Error(`관세청 API 오류 ${code ?? ''} ${msg}`.slice(0, 160));
    e.fatal = true;
    throw e;
  }
  const rates = {};
  let start = null;
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const cur = tag(item, 'currSgn'), rate = Number(tag(item, 'fxrt')?.replace(/,/g, ''));
    if (!wanted.includes(cur) || !(rate > 0)) continue;
    rates[cur] = rate;
    const d = tag(item, 'aplyBgnDt')?.replace(/\D/g, '');
    if (d?.length === 8) start = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
  }
  return start && rates.USD ? [start, rates] : null;
}

export async function customsWeek(key, sunday, wanted) {
  const k = /%[0-9a-f]{2}/i.test(key) ? key : encodeURIComponent(key); // 인코딩/디코딩 키 모두 허용
  const { status, text } = await getText(
    `${CUSTOMS}?serviceKey=${k}&aplyBgnDt=${sunday.replaceAll('-', '')}&weekFxrtTpcd=2`, '관세청 API');
  if (status !== 200 && !text.includes('<')) {
    const e = new Error(`관세청 API 오류 HTTP ${status} (인증키와 활용신청 상태를 확인하세요)`);
    e.fatal = true;
    throw e;
  }
  return parseCustoms(text, wanted);
}

export function parseEcos(json) {
  if (json.RESULT) {
    if (json.RESULT.CODE === 'INFO-200') return { total: 0, rows: [] }; // 해당 기간 고시 없음
    throw new Error(`한국은행 API 오류 ${json.RESULT.CODE} ${json.RESULT.MESSAGE}`.slice(0, 160));
  }
  const s = json.StatisticSearch;
  return {
    total: Number(s.list_total_count),
    rows: s.row.map(r => [`${r.TIME.slice(0, 4)}-${r.TIME.slice(4, 6)}-${r.TIME.slice(6, 8)}`, Number(r.DATA_VALUE)])
      .filter(r => r[1] > 0),
  };
}

export async function ecosDaily(key, item, unit, from, to) {
  const out = [], size = 1000;
  for (let start = 1; ; start += size) {
    const { text } = await getText(
      `${ECOS}/${encodeURIComponent(key)}/json/kr/${start}/${start + size - 1}/731Y001/D/${from.replaceAll('-', '')}/${to.replaceAll('-', '')}/${item}`, '한국은행 API');
    let json;
    try { json = JSON.parse(text); } catch { throw new Error('한국은행 API: 응답 형식이 달라졌습니다'); }
    const { total, rows } = parseEcos(json);
    out.push(...rows);
    if (start + size > total) break;
  }
  return out.map(([d, v]) => [d, +(v / unit).toFixed(6)]);
}

export async function liveRates(url, parse) {
  const { status, text } = await getText(url, '실시간 환율');
  if (status !== 200) throw new Error(`실시간 환율 오류 HTTP ${status}`);
  return parse(JSON.parse(text));
}

export async function telegram(token, chatId, text) {
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, link_preview_options: { is_disabled: true } }),
    signal: AbortSignal.timeout(20000),
  }).catch(() => { throw new Error('텔레그램 서버에 연결하지 못했습니다'); });
  if (!r.ok) throw new Error(`텔레그램 발송 실패 ${r.status}: ${(await r.json().catch(() => ({}))).description ?? ''}`);
}
