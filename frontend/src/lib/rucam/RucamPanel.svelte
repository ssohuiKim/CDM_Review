<script>
  // 오른쪽 패널: 기존 Naranjo / WHO-UMC 탭처럼 RUCAM 두 버전을 탭으로 둔다.
  // 환자의 손상 유형(R값)에 맞는 버전이 먼저 열리고, 다른 버전도 열어서 평가할 수 있다.
  import { createLookup } from '../cohort/livertox.js';
  import { buildTimeline } from '../cohort/timeline.js';
  import { VERSIONS, VERSION_IDS, versionForInjury, INJURY_LABEL } from './criteria.js';
  import RucamForm from './RucamForm.svelte';
  import AiBar from './AiBar.svelte';

  export let patient;
  export let livertox;
  export let codeIngredients = new Map();

  let active = null;
  let shownFor = null;
  $: suggested = versionForInjury(patient.fields.injury_type);
  // 환자를 바꾸면 그 환자의 유형에 맞는 탭으로
  $: if (patient.study_id !== shownFor) { shownFor = patient.study_id; active = suggested; }

  $: lookup = createLookup(livertox);
  $: tl = buildTimeline(patient, lookup, 'main', codeIngredients);
  $: onset = patient.fields.onset_day;
  // 4번 항목: 발생 전 90일부터 발생일까지 쓴 약 (LiverTox 분류와 함께). 간독성 약이 위에 온다.
  $: drugs = tl.comed
    .filter((d) => d.ranges.some(([a, b]) => b >= onset - 90 && a <= onset))
    .map((d) => {
      const inWindow = d.ranges.filter(([a, b]) => b >= onset - 90 && a <= onset);
      return {
        name: d.name, label: d.label, category: d.category, grade: d.grade,
        first: Math.min(...inWindow.map((r) => r[0])),
        last: Math.min(onset, Math.max(...inWindow.map((r) => r[1])))
      };
    });
  // 7번 항목: 재투여 14일 전부터 30일 뒤까지 쓴 약 (처음 반응 때와 같은 약인지 비교하는 데 쓴다)
  $: redoseDay = patient.fields.r7_redose_day;
  $: redoseDrugs = typeof redoseDay === 'number'
    ? tl.comed.filter((d) => d.ranges.some(([a, b]) => b >= redoseDay - 14 && a <= redoseDay + 30)).map((d) => ({ name: d.name, label: d.label, category: d.category, grade: d.grade }))
    : [];
  let form;
  $: r = patient.fields.r_ratio;
  $: rText = typeof r === 'number' ? (r >= 10 ? r.toFixed(0) : r.toFixed(1)) : '?';
</script>

<div class="panel">
  <h4 class="title">RUCAM causality assessment</h4>
  <div class="tabs" role="tablist">
    {#each VERSION_IDS as v}
      <button type="button" role="tab" aria-selected={active === v} class="tab" class:active={active === v} on:click={() => (active = v)}>
        {VERSIONS[v].tab}
        {#if v === suggested}<span class="sug" title="Matches this patient's injury type">●</span>{/if}
      </button>
    {/each}
  </div>
  <p class="inj">
    <span class="sug">●</span> This patient: <strong>{INJURY_LABEL[patient.fields.injury_type] ?? patient.fields.injury_type}</strong> injury (R {rText}), so the
    <strong>{VERSIONS[suggested].tab}</strong> version fits.
    {#if active !== suggested}Items 2 and 7 are not auto-filled on this tab because the prepared values use {patient.fields.r2_test}.{/if}
  </p>
  {#key `${patient.study_id}|${active}`}
    <AiBar run={(cfg, onProgress) => form.runAi(cfg, onProgress)} />
    <RucamForm bind:this={form} {patient} versionId={active} {drugs} {redoseDrugs} comed={tl.comed} />
  {/key}
</div>

<style>
  .title { margin: 0 0 8px; font-size: 1.05rem; font-weight: 700; }
  .tabs { display: flex; gap: 6px; margin-bottom: 8px; }
  .tab { flex: 1; padding: 6px 8px; border: 1px solid #d5dbe2; background: #f6f8fa; border-radius: 8px; cursor: pointer; font-size: 0.82rem; font-weight: 600; color: #4a5663; }
  .tab.active { background: #1d4ed8; border-color: #1d4ed8; color: #fff; }
  .sug { color: #e0a800; font-size: 0.7rem; }
  .tab.active .sug { color: #ffe08a; }
  .inj { margin: 0 0 10px; color: #4a5663; font-size: 0.78rem; }
</style>
