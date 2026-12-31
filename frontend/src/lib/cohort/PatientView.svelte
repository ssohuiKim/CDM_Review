<script>
  // /result 가운데 영역: 환자 정보 카드(기존 그림 위의 카드와 같은 모양) + 경과 그림.
  // 모든 계산은 브라우저 안에서만 이루어지고, 어떤 값도 서버로 보내지 않는다.
  import pkg from 'file-saver';
  import { createLookup, THRESHOLDS } from './livertox.js';
  import { buildTimeline } from './timeline.js';
  import PatientFigure from './PatientFigure.svelte';
  import EvidenceTables from '../rucam/EvidenceTables.svelte';

  const { saveAs } = pkg;

  export let patient;   // master.js가 만든 환자 객체
  export let livertox;  // livertox_grades.json 내용
  export let codeIngredients = new Map(); // 병원 약품 코드 약의 추정 성분 (codeProducts.js)

  let thresholdKey = 'main';
  let fullRange = false;
  let showAllDrugs = false;
  let shownId;
  $: if (patient.study_id !== shownId) { shownId = patient.study_id; showAllDrugs = false; } // 환자를 바꾸면 발생일 약물 보기부터
  let figureHost;

  const END = { DEATH: 'Death', DATA_CUTOFF: 'Data cutoff', LAST_VISIT: 'Last visit' };
  // 질병명이 들어가던 자리에 손상 유형(R값 기준)을 넣는다
  const INJURY = { HEPATOCELLULAR: 'Hepatocellular', MIXED: 'Mixed', CHOLESTATIC: 'Cholestatic' };
  const GRADE_COLORS = ['#5b6470', '#f4b6a6', '#ec7f6b', '#d23c2d', '#8b1a1a'];

  $: lookup = createLookup(livertox);
  $: tl = buildTimeline(patient, lookup, thresholdKey, codeIngredients);
  $: h = tl.header;
  $: f = patient.fields;
  // ---- 시간축 확대/이동 (모든 패널이 같은 구간을 쓴다) ----
  const MIN_SPAN = 3; // 가장 많이 확대했을 때 보이는 일수
  let zoom = null; // null이면 전체, 아니면 [시작일, 끝일]
  $: baseMin = fullRange && tl.domain.fullMin < -90 ? tl.domain.fullMin : tl.domain.min;
  $: baseMax = tl.domain.max;
  $: xMin = zoom ? zoom[0] : baseMin;
  $: xMax = zoom ? zoom[1] : baseMax;
  $: { fullRange; zoom = null; } // 보는 범위를 바꾸면 확대는 처음 상태로

  function setZoom(min, max) {
    const span = Math.max(max - min, MIN_SPAN);
    if (span >= baseMax - baseMin - 0.5) { zoom = null; return; }
    let a = min, b = min + span;
    if (a < baseMin) { a = baseMin; b = a + span; }
    if (b > baseMax) { b = baseMax; a = b - span; }
    zoom = [a, b];
  }
  const zoomBy = (factor) => { const c = (xMin + xMax) / 2, half = ((xMax - xMin) / 2) * factor; setZoom(c - half, c + half); };
  const pan = (fraction) => { const d = (xMax - xMin) * fraction; setZoom(xMin + d, xMax + d); };
  $: rText = typeof f.r_ratio === 'number' ? `R ${f.r_ratio >= 10 ? f.r_ratio.toFixed(0) : f.r_ratio.toFixed(1)}` : '';

  /** 현재 그림을 PNG로 저장 (브라우저 안에서 변환, 서버 호출 없음) */
  export async function exportPng() {
    const svg = figureHost?.querySelector('svg');
    if (!svg) return;
    const [, , w, hgt] = svg.getAttribute('viewBox').split(' ').map(Number);
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.querySelectorAll('foreignObject').forEach((e) => e.remove());
    clone.setAttribute('width', w);
    clone.setAttribute('height', hgt);
    const xml = new XMLSerializer().serializeToString(clone);
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Could not convert the figure to an image.'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
    });
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = w * scale;
    canvas.height = hgt * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    await new Promise((resolve) => canvas.toBlob((blob) => { saveAs(blob, `patient-${tl.id}-course.png`); resolve(); }));
  }
</script>

<div class="view">
  <!-- 환자 정보 카드: 기존 그림 위의 카드와 같은 구성 (아바타, Patient 번호, 성별·나이, 질병명 줄, 기간 줄) -->
  <div class="info-card">
    <div class="card-head">
      <img src="/user.png" alt="Patient" class="avatar" />
      <h3>Patient {tl.id}</h3>
      <span class="gender-age">{h.sex === 'M' ? '♂ Male' : '♀ Female'}, {h.age} years old</span>
    </div>
    <div class="info-rows">
      <div class="info-row">
        <div class="info-item">
          <img src="/pulse.png" alt="Injury type" class="info-icon" />
          <span>{INJURY[f.injury_type] ?? f.injury_type}{rText ? ` · ${rText}` : ''}</span>
        </div>
        <div class="info-item">
          <span>Target ICI: {h.targetIci} ({h.cycleDays}-day cycle)</span>
        </div>
        <div class="info-item">
          <span>Onset: day {h.onsetDay}, CTCAE grade {h.ctcaeOnset}</span>
        </div>
      </div>
      <div class="info-row">
        <div class="info-item">
          <img src="/period.png" alt="Period" class="info-icon" />
          <span>Follow-up: {h.endDay} day{h.endDay === 1 ? '' : 's'} ({END[h.endReason] ?? h.endReason})</span>
        </div>
      </div>
    </div>
  </div>

  <div class="bar">
    <div class="grades">
      {#each GRADE_COLORS as c, i}
        <span class="g"><b style="background:{c}"></b>Grade {i}</span>
      {/each}
    </div>
    {#if tl.domain.fullMin < -90}
      <div class="controls">
        <label><input type="checkbox" bind:checked={fullRange} /> Show earlier than 90 days before the first dose</label>
      </div>
    {/if}
  </div>

  <div class="zoombar">
    <span class="lbl">Zoom</span>
    <button type="button" class="zbtn" title="Zoom out" disabled={!zoom} on:click={() => zoomBy(2)}>−</button>
    <button type="button" class="zbtn" title="Zoom in" disabled={xMax - xMin <= MIN_SPAN + 0.01} on:click={() => zoomBy(0.5)}>+</button>
    <button type="button" class="zbtn wide" title="Show the whole period" disabled={!zoom} on:click={() => (zoom = null)}>Reset</button>
    <button type="button" class="zbtn" title="Move earlier" disabled={!zoom} on:click={() => pan(-0.5)}>◀</button>
    <button type="button" class="zbtn" title="Move later" disabled={!zoom} on:click={() => pan(0.5)}>▶</button>
    {#if zoom}<span class="range">Days {Math.round(xMin)} to {Math.round(xMax)}</span>{/if}
    <span class="hint">Drag on a chart to zoom to that period · Ctrl + wheel to zoom · Shift + drag to move</span>
  </div>
  <div class="figure" bind:this={figureHost}>
    <PatientFigure {tl} {xMin} {xMax} thresholdLabel={THRESHOLDS[thresholdKey].label} {showAllDrugs} on:zoom={(e) => setZoom(e.detail.min, e.detail.max)}>
      <!-- 병용약 표 바로 위에 놓이는 간독성 약 기준 선택과 약 보기 선택 -->
      <div slot="definition" class="defs">
        <div class="def">
          <span class="lbl">Hepatotoxic drug definition (LiverTox)</span>
          <label><input type="radio" bind:group={thresholdKey} value="main" /> {THRESHOLDS.main.label}</label>
          <label><input type="radio" bind:group={thresholdKey} value="sensitivity" /> {THRESHOLDS.sensitivity.label} <small>(sensitivity analysis)</small></label>
        </div>
        {#if tl.onsetDay != null}
          <div class="def">
            <span class="lbl">Drugs shown</span>
            <label><input type="radio" bind:group={showAllDrugs} value={false} /> Given on the onset day</label>
            <label><input type="radio" bind:group={showAllDrugs} value={true} /> All drugs</label>
          </div>
        {/if}
      </div>
    </PatientFigure>
  </div>

  <EvidenceTables fields={patient.fields} />
</div>

<style>
  /* 글자 체계: 그림(SVG)과 같은 글꼴, 제목 15 굵게 / 본문 14 / 보조 13.
     그림은 폭에 맞춰 늘고 줄기 때문에, 그림 밖의 글자는 --u(그림 좌표 1칸의 화면 크기)로 잡아 같은 크기로 보이게 한다. */
  .view {
    container-type: inline-size;
    font-family: Arial, 'Liberation Sans', Helvetica, sans-serif;
    color: #1f2933;
    --indent: 50px; /* 아바타 폭 + 간격. 정보 줄의 아이콘과 그 아래 범례·기준 줄의 왼쪽 시작점을 맞춘다 */
    min-width: 960px; padding: 8px 12px 24px;
  }

  .info-card { margin-bottom: 6px; }
  .card-head { display: flex; align-items: center; gap: 10px; }
  .avatar { width: 40px; height: 40px; }
  .card-head h3 { margin: 0; font-size: 1.12rem; font-weight: 650; color: #1f2937; }
  .gender-age { background: #dbeafe; color: #1d4ed8; padding: 2px 6px; border-radius: 10px; font-size: calc(13 * 100cqw / 1300); font-weight: 500; }
  .info-rows { margin-left: var(--indent); display: flex; flex-direction: column; gap: 2px; }
  .info-row { display: flex; align-items: center; gap: 22px; flex-wrap: wrap; }
  .info-item { display: flex; align-items: center; gap: 5px; color: #6b7280; }
  .info-icon { width: 15px; height: 15px; opacity: 0.8; }

  .bar { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; margin: 8px 0 8px var(--indent); }
  .info-rows, .grades, .controls, .zoombar { --u: calc(100cqw / 1300); font-size: calc(14 * var(--u)); }
  .grades { display: flex; gap: 14px; }
  .g { display: inline-flex; align-items: center; gap: 6px; }
  .g b { width: 18px; height: 14px; display: inline-block; }
  .controls { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .zoombar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 0 0 4px var(--indent); }
  .zoombar .lbl { font-weight: 700; margin-right: 2px; }
  .zbtn { min-width: 28px; height: 26px; padding: 0 8px; border: 1px solid #c5ccd3; border-radius: 4px; background: #fff; color: #1f2933; cursor: pointer; font: inherit; line-height: 1; }
  .zbtn:hover:not(:disabled) { background: #eef2f7; }
  .zbtn:disabled { color: #b3bcc6; cursor: default; }
  .zbtn.wide { padding: 0 10px; }
  .zoombar .range { color: #1d4ed8; font-weight: 700; margin-left: 6px; }
  .zoombar .hint { font-size: calc(13 * var(--u)); color: #6b7480; margin-left: 8px; }
  .defs { display: flex; align-items: center; gap: 48px; }
  .def { display: flex; align-items: center; gap: 14px; white-space: nowrap; }
  .def .lbl { font-weight: 700; }
  .def label { display: inline-flex; align-items: center; gap: 5px; margin: 0; cursor: pointer; }
  .def small { font-size: 13px; color: #6b7480; }
  .def input { margin: 0; }
  .controls label { display: inline-flex; align-items: center; gap: 5px; margin: 0; cursor: pointer; }
  .figure { background: #fff; }
</style>
