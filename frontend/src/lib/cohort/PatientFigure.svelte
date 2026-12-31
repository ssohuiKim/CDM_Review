<script>
  // 환자별 경과 그림 (웹툴 화면 예시). 위에서부터:
  //   간독성 등급, ICI 투약, 접었다 펴는 그래프 4개(ALT·AST / ALP·총빌리루빈 / 췌장염·담관염 / 간독성 약물 비율), 병용약
  //   병용약은 처음에는 발생일에 투여 기록이 있는 약만 보여주고, showAllDrugs면 전체를 보여준다.
  // 값 계산은 timeline.js가 하고, 여기서는 그리기만 한다.
  import { linear, logScale, logAxis, dayTicks, pickLabelPoints } from './scale.js';
  import VLines from './VLines.svelte';
  import { givenOn } from './timeline.js';
  import { createPopperActions } from 'svelte-popperjs';
  import { createEventDispatcher, tick } from 'svelte';

  export let tl;                 // buildTimeline() 결과
  export let xMin;
  export let xMax;
  export let thresholdLabel = 'A, B';
  export let showAllDrugs = false;

  // 그래프 4개의 접힘 상태. 처음에는 모두 접혀 있고, 환자를 바꿔도 유지된다.
  let open = { alt: false, alp: false, pan: false, ratio: false };
  const toggle = (key) => { hide(); open = { ...open, [key]: !open[key] }; };
  /** 그래프를 모두 펼친 상태에서 fn을 실행하고 원래 상태로 되돌린다 (PNG 저장용) */
  export async function withAllOpen(fn) {
    const before = open;
    hide();
    open = { alt: true, alp: true, pan: true, ratio: true };
    await tick();
    try {
      return await fn();
    } finally {
      open = before;
    }
  }
  const onHeadKey = (e, key) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(key); } };

  const C = {
    grade: ['#8a929b', '#f4b6a6', '#ec7f6b', '#d23c2d', '#8b1a1a'],
    ici: '#e0a800', iciStroke: '#9a7400',
    hepatotoxic: '#1f5fa8', unknown: '#a7b0bb', not: '#4a9a5b', fluid: '#dcc9a0',
    text: '#1f2933', muted: '#6b7480', grid: '#e3e7ec', uln: '#9aa3ad'
  };
  const CAT_LABEL = { hepatotoxic: 'Hepatotoxic', unknown: 'Unknown', not: 'Not hepatotoxic', fluid: 'Not queried' };
  const GRADE_NAMES = ['No grade', 'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4'];

  const W = 1300, L = 265, R = 46; // 오른쪽 여백: 끝 세로선 위에 가운데 맞춤한 라벨의 오른쪽 절반이 들어갈 자리
  const x0 = L, x1 = W - R;
  const ROW = 22; // 병용약 한 줄의 높이 (막대 높이는 12)

  $: clipId = `plot-clip-${tl.id}`;
  $: x = linear([xMin, xMax], [x0, x1]);
  $: dayW = (x1 - x0) / (xMax - xMin);
  $: ticks = dayTicks(xMin, xMax);

  // ---- 확대/이동: 이 컴포넌트는 값을 바꾸지 않고 'zoom' 이벤트로 새 시간 구간만 부모(PatientView)에 알린다 ----
  //   - 그림 위를 드래그: 그 기간으로 확대 (모든 패널이 같은 시간축이라 함께 확대됨)
  //   - Ctrl(또는 ⌘) + 휠: 마우스 위치를 중심으로 확대/축소. 그냥 휠은 화면 스크롤 그대로
  //   - Shift + 드래그: 이동
  const dispatch = createEventDispatcher();
  let svgEl;
  let brush = null; // { a, b, pan, startMin, startMax, startClientX, moved } (a, b는 그림 좌표)
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  function toVbX(clientX) {
    const pt = svgEl.createSVGPoint();
    pt.x = clientX;
    pt.y = 0;
    return pt.matrixTransform(svgEl.getScreenCTM().inverse()).x;
  }
  const dayAt = (vx) => xMin + ((vx - x0) / (x1 - x0)) * (xMax - xMin);
  function onDown(e) {
    if (e.button !== 0) return;
    if (e.target.closest && e.target.closest('foreignObject, .sec-head')) return; // 선택 줄과 접기 제목은 그대로 눌리게
    const vx = toVbX(e.clientX);
    if (vx < x0 || vx > x1) return;
    hide();
    brush = { a: vx, b: vx, pan: e.shiftKey, startMin: xMin, startMax: xMax, startClientX: e.clientX, moved: false };
    e.preventDefault();
  }
  function onMove(e) {
    if (!brush) return;
    if (brush.pan) {
      const dd = -((toVbX(e.clientX) - toVbX(brush.startClientX)) / (x1 - x0)) * (brush.startMax - brush.startMin);
      dispatch('zoom', { min: brush.startMin + dd, max: brush.startMax + dd });
    } else {
      brush = { ...brush, b: clamp(toVbX(e.clientX), x0, x1), moved: brush.moved || Math.abs(e.clientX - brush.startClientX) > 4 };
    }
  }
  function onUp() {
    if (!brush) return;
    if (!brush.pan && brush.moved) {
      dispatch('zoom', { min: dayAt(Math.min(brush.a, brush.b)), max: dayAt(Math.max(brush.a, brush.b)) });
    }
    brush = null;
  }
  function onWheel(e) {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const vx = toVbX(e.clientX);
    if (vx < x0 || vx > x1) return;
    const f = Math.exp(e.deltaY * 0.0015);
    const c = dayAt(vx);
    dispatch('zoom', { min: c - (c - xMin) * f, max: c + (xMax - c) * f });
  }
  $: died = tl.header.endReason === 'DEATH';
  const END_TOP = { DEATH: 'Death', LAST_VISIT: 'Last visit', DATA_CUTOFF: 'Data cutoff' };
  $: endTop = END_TOP[tl.header.endReason] ?? 'End';

  // ---- 위쪽 라벨(발생일, 종료): 각자의 세로선 위에 가운데 맞춤으로 두 줄 ----
  const LABEL_Y1 = 20, LABEL_Y2 = 35;
  const textW = (top, bottom) => Math.max(top.length * 7.2, bottom.length * 6.4); // 13px 글자의 대략적인 폭
  $: onsetVisible = tl.onsetDay != null && tl.onsetDay >= xMin && tl.onsetDay <= xMax; // 확대해서 보이는 구간 밖이면 라벨을 그리지 않는다
  $: endVisible = tl.endDay != null && tl.endDay >= xMin && tl.endDay <= xMax;
  $: xOn = tl.onsetDay != null ? x(tl.onsetDay) : null;
  $: xEnd = tl.endDay != null ? x(tl.endDay) : null;
  $: wOn = textW('Onset', `(day ${tl.onsetDay})`);
  $: wEnd = textW(endTop, `(day ${tl.endDay})`);
  // 발생일과 끝이 가까워 두 라벨이 겹치게 되면 발생일 라벨만 왼쪽으로 민다
  $: onsetCx = xOn != null && xEnd != null && xEnd - xOn < (wOn + wEnd) / 2 + 10 ? xEnd - (wOn + wEnd) / 2 - 10 : xOn;

  // ---- 병용약: 발생일에 투여한 약만 / 전체 ----
  $: onsetOnly = !showAllDrugs && tl.onsetDay != null;
  $: comed = onsetOnly ? givenOn(tl.comed, tl.onsetDay) : tl.comed;
  $: fluids = onsetOnly ? givenOn(tl.fluids, tl.onsetDay) : tl.fluids;
  $: drugTotal = tl.comed.length + tl.fluids.length;
  $: drugTitle = onsetOnly
    ? `Co-medications given on the onset day (day ${tl.onsetDay}): ${comed.length + fluids.length} of ${drugTotal}`
    : `All co-medications: ${drugTotal}`;

  // ---- 세로 배치 ----
  $: iciRows = tl.ici.length;
  $: nComed = comed.length + (fluids.length ? 1 : 0);
  $: yGrade = 66; // 위쪽 라벨 두 줄과 등급 숫자가 들어갈 자리
  $: yRucam = yGrade + 34 + 20; // RUCAM 기준 충족 점
  $: yIci = yRucam + 22;
  $: yIciEnd = yIci + iciRows * 34;
  const HEAD = 28;     // 접기 제목 줄의 높이
  const SUB = 30;      // 참고 그래프의 범례·설명 줄
  const AXIS = 36;     // 그래프 아래 날짜 눈금 자리
  const hLab = 190, hPan = 92, hRatio = 100;
  const secH = (isOpen, body) => (isOpen ? HEAD + body + AXIS : HEAD + 6);
  $: yKey = yIciEnd + 22; // 등급 색·RUCAM 점 범례 (두 줄)
  $: yHead1 = yKey + 22 + 20;
  $: yHead2 = yHead1 + secH(open.alt, 12 + hLab);
  $: yHead3 = yHead2 + secH(open.alp, 12 + hLab);
  $: yHead4 = yHead3 + secH(open.pan, SUB + hPan);
  $: yLab1 = yHead1 + HEAD + 12;
  $: yLab2 = yHead2 + HEAD + 12;
  $: yPan = yHead3 + HEAD + SUB;
  $: yRatio = yHead4 + HEAD + SUB;
  $: yDef = yHead4 + secH(open.ratio, SUB + hRatio) + 16; // 약 기준·보기 선택 줄 (병용약 표 바로 위)
  const hDef = 26;
  $: yDrugTitle = yDef + hDef + 26;
  $: yLegend = yDrugTitle + 28;
  $: yComed = yLegend + 16;
  $: hComed = Math.max(nComed, 1) * ROW;
  $: yNote = yComed + hComed + 90;
  $: H = yNote + 80;

  // ---- 검사 패널 ----
  const inRange = (d) => d >= xMin && d <= xMax; // 주의: 반응형 문장이나 템플릿에서 이 함수만 부르면 확대해도 다시 계산되지 않는다. xMin, xMax를 직접 쓸 것.
  function panelAxis(a, b, lo, hi, top = 2) {
    const vals = [...a, ...b].filter((p) => p[0] >= lo && p[0] <= hi).map((p) => p[1]);
    return logAxis(vals.length ? vals : [1], [0.5, top]);
  }
  $: ax1 = panelAxis(tl.labs.alt, tl.labs.ast, xMin, xMax, 5);
  $: ax2 = panelAxis(tl.labs.alp, tl.labs.tbil, xMin, xMax);
  $: y1s = logScale(ax1.domain, [yLab1 + hLab, yLab1]);
  $: y2s = logScale(ax2.domain, [yLab2 + hLab, yLab2]);

  const line = (pts, xf, yf) => pts.map((p) => `${xf(p[0]).toFixed(1)},${yf(p[1]).toFixed(1)}`).join(' ');
  const tri = (cx, cy, r = 4.6) => `M${cx},${cy - r} L${cx + r * 0.9},${cy + r * 0.75} L${cx - r * 0.9},${cy + r * 0.75} Z`;
  const fmt = (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1));

  $: altLabels = pickLabelPoints(tl.labs.alt.filter((p) => inRange(p[0])), x);
  $: alpLabels = pickLabelPoints(tl.labs.alp.filter((p) => inRange(p[0])), x);

  // ---- 병용약 ----
  function mergeRanges(list) {
    const rs = list.flatMap((d) => d.ranges).sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const r of rs) {
      if (out.length && r[0] <= out[out.length - 1][1] + 1) out[out.length - 1][1] = Math.max(out[out.length - 1][1], r[1]);
      else out.push([r[0], r[1]]);
    }
    return out;
  }
  $: fluidRanges = mergeRanges(fluids);
  // ---- 마우스를 올리면 뜨는 팝업 (기존 hover.svelte와 같은 방식: popper.js + 마우스 위치의 가상 기준점) ----
  const [popperRef, popperContent] = createPopperActions({
    placement: 'top',
    strategy: 'fixed',
    modifiers: [
      { name: 'offset', options: { offset: [0, 12] } },
      { name: 'preventOverflow', options: { padding: 8 } }
    ]
  });
  let tip = null; // { title, lines: [{ text, head?, kind?, muted? }] }
  function show(e, content) {
    if (brush) return;
    tip = content;
    popperRef({
      getBoundingClientRect: () => ({ width: 0, height: 0, top: e.clientY, bottom: e.clientY, left: e.clientX, right: e.clientX })
    });
  }
  const hide = () => (tip = null);

  const GR = (g) => (g === 'X' ? 'X (unknown)' : g);
  // 마우스가 올라간 날짜. 하루는 x(day) ~ x(day + 1) 폭으로 그려지므로 내림하고, 그 막대의 범위 안으로 제한한다.
  function hoveredDay(e, r) {
    const day = Math.floor(dayAt(toVbX(e.clientX)));
    return Math.min(r[1], Math.max(r[0], day));
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  /** 그 날이 발생일 기준 어디인지 */
  function dayLines(day) {
    const on = tl.onsetDay;
    const rel = on == null ? null : day === on ? 'The onset day' : day < on ? `${plural(on - day, 'day')} before onset` : `${plural(day - on, 'day')} after onset`;
    return [{ head: true, text: `Day ${day}` }, ...(rel ? [{ kind: 'onset', text: rel }] : [])];
  }

  function drugTip(d, day) {
    const lines = [];
    const hd = d.highDose ? ' [HD]' : '';
    lines.push({ kind: d.category, text: `${CAT_LABEL[d.category]}${d.category === 'unknown' && !d.parts.length ? '' : ` · LiverTox ${GR(d.grade)}${hd}`}` });
    if (d.parts.length > 1) {
      lines.push({ head: true, text: 'LiverTox grade by ingredient' });
      d.parts.forEach((p) => lines.push({ text: `${p.ingredient} — ${GR(p.grade)}${p.highDose ? ' [HD]' : ''}` }));
    }
    if (!d.parts.length) {
      lines.push({ text: 'Hospital product code: no ingredient list, so classified as unknown' });
      if (d.inferred) {
        const n = d.inferred.parts.length, declared = d.inferred.declaredCount;
        const partial = declared != null && declared !== n;
        lines.push({ head: true, text: partial ? `Ingredients partly estimated (${n} of the ${declared} named in the product)` : `Ingredients (estimated from ${d.inferred.patients} other patients' records)` });
        d.inferred.parts.forEach((p) => lines.push({ text: `${p.ingredient} — ${GR(p.grade)}` }));
        lines.push({ muted: true, text: 'Estimated ingredients are not used for classification or ratios' });
      }
    }
    return { title: d.name, lines: [...lines, ...dayLines(day)] };
  }

  function fluidTip(day) {
    const given = givenOn(fluids, day).map((f) => f.name);
    return {
      title: 'Fluids, nutrition, vitamins',
      lines: [
        { kind: 'fluid', text: `Not looked up in LiverTox. ${given.length} of ${fluids.length} given on this day.` },
        ...given.slice(0, 18).map((n) => ({ text: n })),
        ...(given.length > 18 ? [{ muted: true, text: `+${given.length - 18} more` }] : []),
        ...dayLines(day)
      ]
    };
  }

  $: gradeMap = new Map(tl.grades.map((g) => [g.day, g]));
  const NAME = { alt: 'ALT', ast: 'AST', alp: 'ALP', tbil: 'Total bilirubin' };
  function labTip(test, p) {
    const g = gradeMap.get(p[0])?.byTest?.[test];
    return { title: `${NAME[test]} · day ${p[0]}`, lines: [{ text: `${p[1]} × upper limit of normal` }, ...(g != null ? [{ text: `CTCAE grade ${g}` }] : [])] };
  }
  const refTip = (name, p) => ({ title: `${name} · day ${p[0]}`, lines: [{ text: `${p[1]} × upper limit of normal` }] });
  const gradeText = (g) => (g.grade == null ? 'Cannot be determined' : g.atLeast ? `At least grade ${g.grade}` : GRADE_NAMES[g.grade]);
  const gradeTip = (g) => ({
    title: `Day ${g.day} · ${gradeText(g)}`,
    lines: g.byTest
      ? ['alt', 'ast', 'alp', 'tbil'].map((t) => ({ text: `${NAME[t]}: ${g.byTest[t] != null ? 'grade ' + g.byTest[t] : 'not measured'}` }))
      : [{ muted: true, text: g.grade == null ? 'Baseline value is missing (CTCAE v6.0)' : g.atLeast ? 'Abnormal baseline: CTCAE v6.0 does not define the upper limit here' : 'Grade as recorded in the master file' }]
  });
  const rucamTip = (r) => ({
    title: `Day ${r.day} · RUCAM criteria ${r.met ? 'met' : 'not met'}`,
    lines: [{ text: 'ALT ≥ 5 × ULN or ALP ≥ 2 × ULN' }, ...['alt', 'alp'].map((t) => {
      const v = tl.labs[t].find((p) => p[0] === r.day)?.[1];
      return { text: `${NAME[t]}: ${v != null ? v + ' × ULN' : 'not measured'}` };
    })]
  });

  // 등급 숫자는 등급이 바뀐 날에만 붙인다. 앞 숫자와 겹치면 생략.
  function changeLabels(grades, scale, lo, hi) {
    const out = [];
    let prev, lastX = -Infinity;
    for (const g of grades) {
      const key = `${g.atLeast ? '≥' : ''}${g.grade}`;
      if (key === prev || g.grade == null || g.day < lo || g.day > hi) continue;
      const px = scale(g.day);
      if (px - lastX < 16) continue;
      lastX = px;
      prev = key; // 자리가 없어 생략한 값은 기억하지 않는다 (같은 숫자가 연달아 보이지 않게)
      out.push({ day: g.day, text: key });
    }
    return out;
  }
  $: gradeLabels = changeLabels(tl.grades, x, xMin, xMax);
  $: barWidth = Math.max(6, dayW);
  const iciTip = (t, d, i) => ({ title: t.name, lines: [{ text: `Day ${d} (dose #${i + 1})` }] });
  const ratioTip = (r) => ({
    title: `Day ${r.day}`,
    lines: [
      { text: `Hepatotoxic ${r.num} / all co-medications ${r.den} = ${r.ratio == null ? 'not computable' : Math.round(r.ratio * 100) + '%'}` },
      { text: `Unknown drugs: ${r.unknown} (counted in the denominator only)` },
      { text: `7-day cumulative: ${r.cumRatio == null ? 'not computable' : Math.round(r.cumRatio * 100) + '%'}` }
    ]
  });
  const dxTip = (m) => ({ title: m.name, lines: [{ text: `Diagnosed on day ${m.day}${m.day < 0 ? ' (before ICI)' : ''}` }, { muted: true, text: 'Based on diagnosis codes; does not confirm the diagnosis or that ICI is the cause' }] });

  const trunc = (s, n = 31) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const barX = (a) => x(a);
  const barW = (a, b) => Math.max(3, x(b + 1) - x(a));
  const countOf = (list, cat) => list.filter((d) => d.category === cat).length;
  $: legend = [
    { key: 'hepatotoxic', text: `Hepatotoxic (LiverTox ${thresholdLabel})`, n: countOf(comed, 'hepatotoxic') },
    { key: 'unknown', text: 'Unknown (X, not in list)', n: countOf(comed, 'unknown') },
    { key: 'not', text: 'Not hepatotoxic', n: countOf(comed, 'not') },
    { key: 'fluid', text: 'Fluids/nutrition (not queried)', n: fluids.length }
  ];

  // 범례 항목의 가로 위치. 첫 항목은 기준 글자(A, B / A, B, C)에 따라 길이가 다르다.
  $: legendFirst = thresholdLabel.length > 4 ? 272 : 250;
  $: legendX = [0, legendFirst, legendFirst + 226, legendFirst + 404];

  // ---- 췌장염·담관염 (참고) ----
  $: lipase = tl.pancreas.lipase;
  $: amylase = tl.pancreas.amylase;
  $: hasPancreasLabs = lipase.length + amylase.length > 0;
  $: axP = panelAxis(lipase, amylase, xMin, xMax);
  $: yPs = logScale(axP.domain, [yPan + hPan, yPan]);
  function dxText(name, v) {
    if (typeof v !== 'number') return `${name}: no diagnosis record`;
    return v < 0 ? `${name}: diagnosed before ICI (day ${v})` : `${name}: diagnosed on day ${v}`;
  }
  $: dxMarks = [{ name: 'Acute pancreatitis', day: tl.pancreas.pancreatitisDay }, { name: 'Cholangitis', day: tl.pancreas.cholangitisDay }].filter((m) => typeof m.day === 'number' && m.day >= xMin && m.day <= xMax);

  // ---- 간독성 약물 비율 (참고) ----
  $: ratioDays = tl.ratios.filter((r) => r.day >= xMin && r.day <= xMax);
  $: ratioMax = Math.max(0.2, Math.ceil(Math.max(0, ...ratioDays.map((r) => Math.max(r.ratio ?? 0, r.cumRatio ?? 0))) * 5) / 5);
  $: yRs = linear([0, ratioMax], [yRatio + hRatio, yRatio]);
  $: cumPath = (() => {
    let d = '', pen = false;
    for (const r of ratioDays) {
      if (r.cumRatio == null) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${x(r.day + 0.5).toFixed(1)},${yRs(r.cumRatio).toFixed(1)} `;
      pen = true;
    }
    return d;
  })();
  $: gapRuns = (() => {
    const runs = []; let start = null;
    for (const r of ratioDays) {
      if (r.ratio == null && start == null) start = r.day;
      if (r.ratio != null && start != null) { runs.push([start, r.day - 1]); start = null; }
    }
    if (start != null) runs.push([start, ratioDays[ratioDays.length - 1].day]);
    return runs;
  })();
  $: pre = tl.preOnset;
  $: preText = pre
    ? `7 days before onset (days ${pre.from} to ${pre.to}), cumulative: ${pre.ratio == null ? 'not computable' : Math.round(pre.ratio * 100) + '%'} (${pre.unknownCount} unknown drug${pre.unknownCount === 1 ? '' : 's'})`
    : '';
</script>

<svelte:window on:mousemove={onMove} on:mouseup={onUp} />
<div class="fig-wrap" on:mouseleave={hide}>
<svg bind:this={svgEl} on:mousedown={onDown} on:wheel|nonpassive={onWheel} viewBox="0 0 {W} {H}" width="100%" role="img" aria-label="Patient {tl.id}: ICI dosing and hepatotoxicity course"
     font-family="Arial,'Liberation Sans',Helvetica,sans-serif" fill={C.text}>
  <defs>
    <clipPath id={clipId}><rect x={x0 - 1} y="0" width={x1 - x0 + 2} height={H} /></clipPath>
  </defs>

  <!-- 상단: 발생일·종료 라벨. 두 줄(이름, 날짜)을 가운데 맞춤으로 각자의 세로선 위에 둔다.
       글자 스타일은 종료 사유와 상관없이 같고, 사망인지는 세로선 모양(진한 실선/얇은 회색선)으로 구분한다. -->
  {#if onsetVisible}
    <text x={onsetCx} y={LABEL_Y1} text-anchor="middle" font-size="13" font-weight="700" fill={C.text}>Onset</text>
    <text x={onsetCx} y={LABEL_Y2} text-anchor="middle" font-size="13" fill={C.muted}>(day {tl.onsetDay})</text>
  {/if}
  {#if endVisible}
    <text x={xEnd} y={LABEL_Y1} text-anchor="middle" font-size="13" font-weight="700" fill={C.text}>{endTop}</text>
    <text x={xEnd} y={LABEL_Y2} text-anchor="middle" font-size="13" fill={C.muted}>(day {tl.endDay})</text>
  {/if}

  <!-- 1. 간독성 등급 -->
      <!-- svelte-ignore a11y-no-static-element-interactions -->
  <text x={x0 - 12} y={yGrade + 22} text-anchor="end" font-size="15" font-weight="700">Hepatotoxicity grade</text>
  <g clip-path="url(#{clipId})">
    {#each tl.grades as g}
      {#if g.grade == null}
        <rect x={x(g.day) - barWidth / 2} y={yGrade} width={barWidth} height="34" fill="#fff" stroke="#8a929b" stroke-width="1" stroke-dasharray="3 2"
              on:mousemove={(e) => show(e, gradeTip(g))} on:mouseleave={hide} />
      {:else}
        <rect x={x(g.day) - barWidth / 2} y={yGrade} width={barWidth} height="34" fill={C.grade[g.grade]}
              on:mousemove={(e) => show(e, gradeTip(g))} on:mouseleave={hide} />
      {/if}
    {/each}
  </g>
  {#each gradeLabels as l}
    <text x={x(l.day)} y={yGrade - 6} text-anchor="middle" font-size="13">{l.text}</text>
  {/each}

  <text x={x0 - 12} y={yRucam + 5} text-anchor="end" font-size="15" font-weight="700">RUCAM criteria met</text>
  <g clip-path="url(#{clipId})">
    {#each tl.rucam as r}
      <circle cx={x(r.day)} cy={yRucam} r="5" fill={r.met ? '#1f5fa8' : '#fff'} stroke="#1f5fa8" stroke-width="1.8"
              on:mousemove={(e) => show(e, rucamTip(r))} on:mouseleave={hide} />
    {/each}
  </g>

  <!-- 2. ICI 투약 -->
  {#each tl.ici as t, i}
    {@const cy = yIci + i * 34 + 17}
    <text x={x0 - 12} y={cy + 5} text-anchor="end" font-size="15" font-weight="700">{t.name}</text>
    <g clip-path="url(#{clipId})">
      <line x1={x(Math.min(...t.days))} x2={x(Math.max(...t.days))} y1={cy} y2={cy} stroke={C.ici} stroke-width="3" />
      {#each t.days as d, di}
        <rect x={x(d) - 5} y={cy - 10} width="10" height="20" rx="1.5" fill={C.ici} stroke={C.iciStroke} stroke-width="1"
              on:mousemove={(e) => show(e, iciTip(t, d, di))} on:mouseleave={hide} />
      {/each}
    </g>
  {/each}

  <VLines {x} {xMin} {xMax} onsetDay={tl.onsetDay} endDay={tl.endDay} {died} y1={yGrade - 6} y2={yIciEnd} />

  <!-- 등급 색과 RUCAM 점의 범례 -->
  <g font-size="13" transform="translate({x0},{yKey})">
    {#each GRADE_NAMES as name, i}
      <rect x={i * 90} y="-11" width="18" height="13" fill={C.grade[i]} />
      <text x={i * 90 + 24} y="0">{name}</text>
    {/each}
    <rect x="450.5" y="-10.5" width="17" height="12" fill="#fff" stroke="#8a929b" stroke-dasharray="3 2" />
    <text x="474" y="0">Cannot be determined (no baseline)</text>
    <circle cx="9" cy="17" r="5" fill="#1f5fa8" stroke="#1f5fa8" stroke-width="1.8" />
    <text x="24" y="22">RUCAM criteria met</text>
    <circle cx="189" cy="17" r="5" fill="#fff" stroke="#1f5fa8" stroke-width="1.8" />
    <text x="204" y="22">Tested, not met</text>
    <text x="330" y="22" fill={C.muted}>Blank = not tested · Grade numbers appear only where the grade changes</text>
  </g>

  <!-- 3. ALT, AST -->
  <g class="sec-head" role="button" tabindex="0" aria-expanded={open.alt} on:click={() => toggle('alt')} on:keydown={(e) => onHeadKey(e, 'alt')}>
    <rect x="8" y={yHead1} width={x1 - 8} height={HEAD} rx="4" fill="#eef1f5" />
    <text x="20" y={yHead1 + 19} font-size="15" font-weight="700">{open.alt ? '▼' : '▶'} ALT, AST (× ULN)</text>
  </g>
  {#if open.alt}
  {#each ax1.ticks as t}
    <line x1={x0} x2={x1} y1={y1s(t)} y2={y1s(t)} stroke={t === 1 ? C.uln : C.grid} stroke-width={t === 1 ? 2.5 : 1} />
    <text x={x0 - 8} y={y1s(t) + 5} text-anchor="end" font-size="13">{t}</text>
  {/each}
  <line x1={x0} x2={x1} y1={y1s(5)} y2={y1s(5)} stroke={C.muted} stroke-width="1" stroke-dasharray="3 4" />
  <text x={x1} y={y1s(5) - 4} text-anchor="end" font-size="12" fill={C.muted}>ALT 5 × ULN (RUCAM)</text>
  <line x1={x0} x2={x1} y1={yLab1 + hLab} y2={yLab1 + hLab} stroke={C.text} />
  <line x1={x0} x2={x0} y1={yLab1} y2={yLab1 + hLab} stroke={C.text} />
  <g clip-path="url(#{clipId})">
    <polyline points={line(tl.labs.ast, x, y1s)} fill="none" stroke="#5b6470" stroke-width="1.4" />
    {#each tl.labs.ast as p}
      <path d={tri(x(p[0]), y1s(p[1]))} fill="#fff" stroke="#5b6470" stroke-width="1.2" on:mousemove={(e) => show(e, labTip('ast', p))} on:mouseleave={hide} />
    {/each}
    <polyline points={line(tl.labs.alt, x, y1s)} fill="none" stroke={C.text} stroke-width="2.4" />
    {#each tl.labs.alt as p}
      <circle cx={x(p[0])} cy={y1s(p[1])} r="3.6" fill={C.text} on:mousemove={(e) => show(e, labTip('alt', p))} on:mouseleave={hide} />
    {/each}
    {#each altLabels as p}
      <text x={x(p[0])} y={y1s(p[1]) - 9} text-anchor="middle" font-size="13" stroke="#fff" stroke-width="3" paint-order="stroke">{fmt(p[1])}</text>
    {/each}
  </g>
  <g transform="translate({x0 + 14},{yLab1 + 18})" font-size="14">
    <line x1="0" x2="34" y1="0" y2="0" stroke={C.text} stroke-width="2.4" /><circle cx="17" cy="0" r="3.6" fill={C.text} />
    <text x="42" y="5">ALT</text>
    <line x1="110" x2="144" y1="0" y2="0" stroke="#5b6470" stroke-width="1.4" /><path d={tri(127, 0)} fill="#fff" stroke="#5b6470" />
    <text x="152" y="5">AST</text>
  </g>
  <VLines {x} {xMin} {xMax} onsetDay={tl.onsetDay} endDay={tl.endDay} {died} y1={yLab1} y2={yLab1 + hLab} />
  {#each ticks as t}
    <line x1={x(t)} x2={x(t)} y1={yLab1 + hLab} y2={yLab1 + hLab + 6} stroke={C.text} />
    <text x={x(t)} y={yLab1 + hLab + 24} text-anchor="middle" font-size="13">{t}</text>
  {/each}
  {/if}

  <!-- 4. ALP, 총빌리루빈 -->
  <g class="sec-head" role="button" tabindex="0" aria-expanded={open.alp} on:click={() => toggle('alp')} on:keydown={(e) => onHeadKey(e, 'alp')}>
    <rect x="8" y={yHead2} width={x1 - 8} height={HEAD} rx="4" fill="#eef1f5" />
    <text x="20" y={yHead2 + 19} font-size="15" font-weight="700">{open.alp ? '▼' : '▶'} ALP, total bilirubin (× ULN)</text>
  </g>
  {#if open.alp}
  {#each ax2.ticks as t}
    <line x1={x0} x2={x1} y1={y2s(t)} y2={y2s(t)} stroke={t === 1 ? C.uln : C.grid} stroke-width={t === 1 ? 2.5 : 1} />
    <text x={x0 - 8} y={y2s(t) + 5} text-anchor="end" font-size="13">{t}</text>
  {/each}
  <line x1={x0} x2={x1} y1={y2s(2)} y2={y2s(2)} stroke={C.muted} stroke-width="1" stroke-dasharray="3 4" />
  <text x={x1} y={y2s(2) - 4} text-anchor="end" font-size="12" fill={C.muted}>ALP 2 × ULN (RUCAM)</text>
  <line x1={x0} x2={x1} y1={yLab2 + hLab} y2={yLab2 + hLab} stroke={C.text} />
  <line x1={x0} x2={x0} y1={yLab2} y2={yLab2 + hLab} stroke={C.text} />
  <g clip-path="url(#{clipId})">
    <polyline points={line(tl.labs.tbil, x, y2s)} fill="none" stroke="#5b6470" stroke-width="1.4" />
    {#each tl.labs.tbil as p}
      <path d={tri(x(p[0]), y2s(p[1]))} fill="#fff" stroke="#5b6470" stroke-width="1.2" on:mousemove={(e) => show(e, labTip('tbil', p))} on:mouseleave={hide} />
    {/each}
    <polyline points={line(tl.labs.alp, x, y2s)} fill="none" stroke={C.text} stroke-width="2.4" />
    {#each tl.labs.alp as p}
      <circle cx={x(p[0])} cy={y2s(p[1])} r="3.6" fill={C.text} on:mousemove={(e) => show(e, labTip('alp', p))} on:mouseleave={hide} />
    {/each}
    {#each alpLabels as p}
      <text x={x(p[0])} y={y2s(p[1]) - 9} text-anchor="middle" font-size="13" stroke="#fff" stroke-width="3" paint-order="stroke">{fmt(p[1])}</text>
    {/each}
  </g>
  <g transform="translate({x0 + 14},{yLab2 + 18})" font-size="14">
    <line x1="0" x2="34" y1="0" y2="0" stroke={C.text} stroke-width="2.4" /><circle cx="17" cy="0" r="3.6" fill={C.text} />
    <text x="42" y="5">ALP</text>
    <line x1="110" x2="144" y1="0" y2="0" stroke="#5b6470" stroke-width="1.4" /><path d={tri(127, 0)} fill="#fff" stroke="#5b6470" />
    <text x="152" y="5">Total bilirubin</text>
  </g>
  <VLines {x} {xMin} {xMax} onsetDay={tl.onsetDay} endDay={tl.endDay} {died} y1={yLab2} y2={yLab2 + hLab} />
  {#each ticks as t}
    <line x1={x(t)} x2={x(t)} y1={yLab2 + hLab} y2={yLab2 + hLab + 6} stroke={C.text} />
    <text x={x(t)} y={yLab2 + hLab + 24} text-anchor="middle" font-size="13">{t}</text>
  {/each}
  {/if}

  <!-- 5. 췌장염·담관염 소견 (참고) -->
  <g class="sec-head" role="button" tabindex="0" aria-expanded={open.pan} on:click={() => toggle('pan')} on:keydown={(e) => onHeadKey(e, 'pan')}>
    <rect x="8" y={yHead3} width={x1 - 8} height={HEAD} rx="4" fill="#eef1f5" />
    <text x="20" y={yHead3 + 19} font-size="15" font-weight="700">{open.pan ? '▼' : '▶'} Pancreatitis / cholangitis (reference, × ULN)</text>
  </g>
  {#if open.pan}
    <text x={x1} y={yPan - 12} text-anchor="end" font-size="14" fill={C.text}>
      {dxText('Acute pancreatitis', tl.pancreas.pancreatitisDay)}  ·  {dxText('Cholangitis', tl.pancreas.cholangitisDay)}  ·  (▼ diagnosis day)
    </text>
    <g font-size="14" fill={C.text} transform="translate({x0 + 4},{yPan - 12})">
      <line x1="0" x2="26" y1="-4" y2="-4" stroke={C.text} stroke-width="2.4" /><circle cx="13" cy="-4" r="3.6" fill={C.text} /><text x="32" y="0">lipase</text>
      <line x1="90" x2="116" y1="-4" y2="-4" stroke="#5b6470" stroke-width="1.4" /><path d={tri(103, -4)} fill="#fff" stroke="#5b6470" /><text x="122" y="0">amylase</text>
    </g>
        <line x1={x0} x2={x1} y1={yPan + hPan} y2={yPan + hPan} stroke={C.text} />
    <line x1={x0} x2={x0} y1={yPan} y2={yPan + hPan} stroke={C.text} />
    {#each axP.ticks as t}
      <line x1={x0} x2={x1} y1={yPs(t)} y2={yPs(t)} stroke={t === 1 ? C.uln : C.grid} stroke-width={t === 1 ? 2 : 1} />
      <text x={x0 - 8} y={yPs(t) + 4} text-anchor="end" font-size="13" fill={C.text}>{t}</text>
    {/each}
    {#if hasPancreasLabs}
      <g clip-path="url(#{clipId})">
        <polyline points={line(amylase, x, yPs)} fill="none" stroke="#5b6470" stroke-width="1.4" />
        {#each amylase as p}<path d={tri(x(p[0]), yPs(p[1]))} fill="#fff" stroke="#5b6470" stroke-width="1.2" on:mousemove={(e) => show(e, refTip('amylase', p))} on:mouseleave={hide} />{/each}
        <polyline points={line(lipase, x, yPs)} fill="none" stroke={C.text} stroke-width="2.4" />
        {#each lipase as p}<circle cx={x(p[0])} cy={yPs(p[1])} r="3.6" fill={C.text} on:mousemove={(e) => show(e, refTip('lipase', p))} on:mouseleave={hide} />{/each}
      </g>
    {:else}
      <text x={(x0 + x1) / 2} y={yPan + hPan / 2 + 4} text-anchor="middle" font-size="14" fill={C.text} stroke="#fff" stroke-width="4" paint-order="stroke">No lipase / amylase results (no data)</text>
    {/if}
    {#each dxMarks as m}
      <path d="M{x(m.day) - 6},{yPan - 2} L{x(m.day) + 6},{yPan - 2} L{x(m.day)},{yPan + 10} Z" fill={C.text} on:mousemove={(e) => show(e, dxTip(m))} on:mouseleave={hide} />
    {/each}
    <VLines {x} {xMin} {xMax} onsetDay={tl.onsetDay} endDay={tl.endDay} {died} y1={yPan} y2={yPan + hPan} />
    {#each ticks as t}<text x={x(t)} y={yPan + hPan + 18} text-anchor="middle" font-size="13" fill={C.text}>{t}</text>{/each}
  {/if}

  <!-- 6. 간독성 약물 비율 (참고) -->
  <g class="sec-head" role="button" tabindex="0" aria-expanded={open.ratio} on:click={() => toggle('ratio')} on:keydown={(e) => onHeadKey(e, 'ratio')}>
    <rect x="8" y={yHead4} width={x1 - 8} height={HEAD} rx="4" fill="#eef1f5" />
    <text x="20" y={yHead4 + 19} font-size="15" font-weight="700">{open.ratio ? '▼' : '▶'} Hepatotoxic drug ratio (reference, paper metric)</text>
  </g>
  {#if open.ratio}
    <text x={x1} y={yRatio - 12} text-anchor="end" font-size="14" fill={C.text}>{preText}</text>
    <g font-size="14" fill={C.text} transform="translate({x0 + 4},{yRatio - 12})">
      <rect x="0" y="-11" width="20" height="12" fill="#9aa3ad" /><text x="26" y="0">Daily</text>
      <line x1="70" x2="96" y1="-5" y2="-5" stroke={C.text} stroke-width="2.4" /><text x="102" y="0">7-day cumulative</text>
      <line x1="235" x2="261" y1="-5" y2="-5" stroke={C.text} stroke-dasharray="1 3" stroke-width="2" /><text x="267" y="0">No co-medication (not computable)</text>
    </g>
        <line x1={x0} x2={x1} y1={yRatio + hRatio} y2={yRatio + hRatio} stroke={C.text} />
    <line x1={x0} x2={x0} y1={yRatio} y2={yRatio + hRatio} stroke={C.text} />
    {#each [0, ratioMax / 2, ratioMax] as t}
      <line x1={x0} x2={x1} y1={yRs(t)} y2={yRs(t)} stroke={C.grid} />
      <text x={x0 - 8} y={yRs(t) + 4} text-anchor="end" font-size="13" fill={C.text}>{Math.round(t * 100)}%</text>
    {/each}
    <g clip-path="url(#{clipId})">
      {#each ratioDays as r}
        {#if r.ratio != null && r.ratio > 0}
          <rect x={x(r.day)} y={yRs(r.ratio)} width={Math.max(1, dayW)} height={yRatio + hRatio - yRs(r.ratio)} fill="#9aa3ad"
                on:mousemove={(e) => show(e, ratioTip(r))} on:mouseleave={hide} />
        {/if}
      {/each}
      {#each gapRuns as g}
        <line x1={x(g[0])} x2={x(g[1] + 1)} y1={yRatio + hRatio - 3} y2={yRatio + hRatio - 3} stroke={C.text} stroke-dasharray="1 3" stroke-width="2" />
      {/each}
      <path d={cumPath} fill="none" stroke={C.text} stroke-width="2.4" />
    </g>
    <VLines {x} {xMin} {xMax} onsetDay={tl.onsetDay} endDay={tl.endDay} {died} y1={yRatio} y2={yRatio + hRatio} />
    {#each ticks as t}<text x={x(t)} y={yRatio + hRatio + 18} text-anchor="middle" font-size="13" fill={C.text}>{t}</text>{/each}
  {/if}

  <!-- 간독성 약 기준·약 보기 선택: 부모(PatientView)가 slot으로 채운다. foreignObject라서 그림과 같은 비율로 커지고 줄어든다. -->
  <foreignObject x={x0} y={yDef} width={W - x0} height={hDef}>
    <div class="def-host"><slot name="definition" /></div>
  </foreignObject>

  <!-- 7. 병용약 -->
  <text x={x0} y={yDrugTitle} font-size="16" font-weight="700">{drugTitle}</text>
  <g font-size="14">
    {#each legend as it, i}
      {@const lx = x0 + legendX[i]}
      <rect x={lx} y={yLegend - 12} width="30" height="13" fill={C[it.key]} />
      <text x={lx + 38} y={yLegend}>{it.text}<tspan dx="8" fill={C.muted}>{it.n}</tspan></text>
    {/each}
  </g>
  <!-- 약 상세 팝업은 투여한 날(막대) 위에서만 뜬다. 약 이름과 막대 사이의 빈 곳에는 뜨지 않는다. -->
  {#each comed as d, i}
    {@const cy = yComed + i * ROW + ROW / 2}
    <line x1={x0} x2={x1} y1={cy + ROW / 2} y2={cy + ROW / 2} stroke="#f0f2f5" />
    <text x={x0 - 10} y={cy + 5} text-anchor="end" font-size="15" fill={d.category === 'unknown' ? '#2f3a46' : C[d.category]}>
      {trunc(d.label)}
    </text>
    <g clip-path="url(#{clipId})">
      {#each d.ranges as r}
        <rect x={barX(r[0])} y={cy - 6} width={barW(r[0], r[1])} height="12" fill={C[d.category]} on:mousemove={(e) => show(e, drugTip(d, hoveredDay(e, r)))} on:mouseleave={hide} />
      {/each}
    </g>
  {/each}
  {#if fluids.length}
    {@const cy = yComed + comed.length * ROW + ROW / 2}
    <text x={x0 - 10} y={cy + 5} text-anchor="end" font-size="15" fill="#7d6b3d">Fluids, nutrition ({fluids.length})</text>
    <g clip-path="url(#{clipId})">
      {#each fluidRanges as r}
        <rect x={barX(r[0])} y={cy - 6} width={barW(r[0], r[1])} height="12" fill={C.fluid} on:mousemove={(e) => show(e, fluidTip(hoveredDay(e, r)))} on:mouseleave={hide} />
      {/each}
    </g>
  {/if}
  {#if !nComed}
    <text x={(x0 + x1) / 2} y={yComed + 16} text-anchor="middle" font-size="14" fill={C.muted}>{onsetOnly ? 'No co-medication recorded on the onset day' : 'No co-medication recorded'}</text>
  {/if}
  <line x1={x0} x2={x1} y1={yComed + hComed} y2={yComed + hComed} stroke={C.text} />
  <VLines {x} {xMin} {xMax} onsetDay={tl.onsetDay} endDay={tl.endDay} {died} y1={yComed - 6} y2={yComed + hComed} />
  {#each ticks as t}
    <line x1={x(t)} x2={x(t)} y1={yComed + hComed} y2={yComed + hComed + 6} stroke={C.text} />
    <text x={x(t)} y={yComed + hComed + 20} text-anchor="middle" font-size="13">{t}</text>
  {/each}
  <text x={(x0 + x1) / 2} y={yComed + hComed + 50} text-anchor="middle" font-size="14">Days from first ICI dose</text>

  <g font-size="13" fill={C.muted}>
    <text x="14" y={yNote}>Daily ratio = hepatotoxic drugs that day ÷ all co-medications that day. 7-day cumulative = drug-days over the day and the previous 6 days, summed separately</text>
    <text x="14" y={yNote + 18}>for hepatotoxic drugs and for all co-medications, then divided; the value used for assessment is the one up to the day before onset.</text>
    <text x="14" y={yNote + 36}>ICIs are not counted; fluids and nutrition are included in the total. Unknown (grey) drugs are not counted as hepatotoxic, so the ratio may be lower than the true value.</text>
    <text x="14" y={yNote + 54}>"No record" does not mean negative or ruled out. Days are counted from the first ICI dose (day 0). Lab values are multiples of the upper limit of normal (ULN; log scale, thick grey line = ULN).</text>
  </g>
  {#if brush && !brush.pan && brush.moved}
    <rect x={Math.min(brush.a, brush.b)} y="0" width={Math.abs(brush.b - brush.a)} height={H}
          fill="rgba(31, 95, 168, 0.12)" stroke="#1f5fa8" stroke-dasharray="4 3" pointer-events="none" />
  {/if}
</svg>

{#if tip}
  <div use:popperContent class="tooltip" role="tooltip">
    <div class="t-title">{tip.title}</div>
    {#each tip.lines as l}
      <div class="t-line {l.head ? 'head' : ''} {l.muted ? 'muted' : ''} {l.kind ? 'k-' + l.kind : ''}">{l.text}</div>
    {/each}
  </div>
{/if}
</div>

<style>
  .fig-wrap { position: relative; }
  .sec-head { cursor: pointer; user-select: none; }
  .sec-head:hover rect { fill: #e2e8f0; }
  .def-host { height: 100%; display: flex; align-items: center; font-size: 15px; line-height: 1.4; color: #1f2933; }
  .tooltip {
    position: fixed; z-index: 1000; pointer-events: none;
    max-width: 340px; padding: 8px 11px; border-radius: 6px;
    background: rgba(17, 24, 39, 0.92); color: #fff; font-size: 12px; line-height: 1.45;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25); word-break: break-word;
  }
  .t-title { font-weight: 700; font-size: 13px; margin-bottom: 3px; }
  .t-line.head { margin-top: 5px; font-weight: 600; color: #cbd5e1; }
  .t-line.muted { color: #9ca3af; font-size: 11px; }
  .t-line.k-hepatotoxic { color: #7fb4ff; font-weight: 600; }
  .t-line.k-unknown { color: #d1d5db; font-weight: 600; }
  .t-line.k-not { color: #86d39a; font-weight: 600; }
  .t-line.k-fluid { color: #e6d3a3; font-weight: 600; }
  .t-line.k-onset { color: #fcd34d; margin-top: 3px; }
</style>
