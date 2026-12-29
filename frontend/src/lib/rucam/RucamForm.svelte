<script>
  // RUCAM(updated 2016) 질문 카드. 버전 하나(간세포형 또는 담즙정체·혼합형)와 환자 한 명을 다룬다.
  //  - 자료로 정할 수 있는 항목은 미리 채워 두고("Auto-filled"), 평가자가 근거를 보고 고치거나 "Confirm"으로 확정한다.
  //  - 확정한 값만 합계에 들어간다. 7개 항목이 모두 확정돼야 합계와 판정이 나온다.
  //  - 모든 값은 이 브라우저(IndexedDB)에만 저장된다. 서버로 보내지 않는다.
  import { onDestroy } from 'svelte';
  import { VERSIONS, itemsFor, optionsFor, CAUSES, JUDGEMENTS, suggestAlternativeCauses } from './criteria.js';
  import { prefill } from './prefill.js';
  import { causeEvidence, relativeToOnset } from './evidence.js';
  import { cardScore, scoreOf, optionScore, totalScore, confirmBlocker } from './scoring.js';
  import { loadAssessment, saveAssessment, assessmentKey } from './store.js';

  export let patient;
  export let versionId;
  export let drugs = []; // 4번 항목: 발생 전 90일~발생일에 쓴 약 [{name, label, category, grade, first, last}]

  const TOOL = 'rucam-2016';
  $: fields = patient.fields;
  $: onset = fields.onset_day;
  $: items_def = itemsFor(versionId);
  $: options = optionsFor(versionId);
  $: prefilled = prefill(fields, versionId);

  let items = {};
  let note = '';
  let record = null;
  let loaded = false;
  let errors = {};
  let showAllDrugs = false;
  let savedAt = null;
  let timer = null;
  let token = 0;
  let skip = 0; // 불러오기 직후의 변경은 사용자가 바꾼 것이 아니므로 저장하지 않는다

  const fmt = (s) => (s === 'NA' ? 'N/A' : s == null ? '—' : s > 0 ? `+${s}` : s < 0 ? `−${-s}` : '0');

  function freshState(id) {
    const p = prefilled[id];
    return { optionId: p?.optionId ?? null, auto: !!p?.optionId, confirmed: false, cannotJudge: false, reason: '' };
  }
  function initialItems() {
    const it = {};
    for (const id of ['1', '2', '3_alcohol', '3_age', '3_pregnancy', '6', '7']) it[id] = freshState(id);
    it['3'] = { confirmed: false, cannotJudge: false, reason: '' };
    it['4'] = { ...freshState('4'), touched: prefilled['4'].optionId === '4_0', drugs: {} };
    // 5번: 기록이 전혀 없는 원인은 "No data"로 미리 표시한다 (배제가 아니다). 나머지는 평가자가 정한다.
    const causes = {};
    for (const c of CAUSES) causes[c.id] = causeEvidence(c, fields).anyData ? null : 'no_data';
    it['5'] = { causes, optionId: null, auto: false, confirmed: false, cannotJudge: false, reason: '', sources: {} };
    return it;
  }

  async function init(patientId, version) {
    const my = ++token;
    loaded = false;
    errors = {};
    showAllDrugs = false;
    const saved = await loadAssessment(patientId, version).catch(() => null);
    if (my !== token) return;
    if (saved) {
      record = saved;
      items = saved.items;
      note = saved.note ?? '';
    } else {
      const now = new Date().toISOString();
      items = initialItems();
      note = '';
      record = {
        key: assessmentKey(patientId, version), study_id: patientId, version, tool: TOOL, status: 'draft',
        started_at: now, updated_at: now, submitted_at: null, history: [],
        prefilled: Object.fromEntries(Object.entries(prefilled).map(([k, v]) => [k, v.optionId]))
      };
    }
    skip = 1;
    loaded = true;
  }
  $: init(patient.study_id, versionId);

  // ---- 저장 (바꿀 때마다 잠깐 기다렸다가) ----
  function persist(extra = {}) {
    if (!record) return;
    record = {
      ...record, items, note, updated_at: new Date().toISOString(),
      total: totals.total, category: totals.category, ...extra
    };
    saveAssessment(record).then(() => (savedAt = new Date())).catch((e) => console.error('Could not save the assessment:', e));
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(() => { timer = null; persist(); }, 500); }
  $: if (loaded) { items; note; if (skip > 0) skip -= 1; else schedule(); }
  // 화면을 떠날 때 아직 저장하지 못한 수정이 있으면 지금 저장한다
  onDestroy(() => { if (timer) { clearTimeout(timer); timer = null; persist(); } });

  // ---- 상태 바꾸기 ----
  const patch = (id, part) => {
    items = { ...items, [id]: { ...items[id], ...part } };
    if (errors[id]) errors = { ...errors, [id]: confirmBlocker(versionId, id, items, prefilled) }; // 이미 오류가 떠 있으면 지금 상태로 다시 검사
  };
  const unconfirm = (id) => { if (items[id]?.confirmed) patch(id, { confirmed: false }); if (id !== '3' && ['3_alcohol', '3_age', '3_pregnancy'].includes(id)) patch('3', { confirmed: false }); };
  function choose(id, optionId) {
    patch(id, { optionId, auto: prefilled[id]?.optionId === optionId, confirmed: false });
    unconfirm(id);
  }
  function setCause(causeId, value) {
    const causes = { ...items['5'].causes, [causeId]: value || null };
    const sources = { ...items['5'].sources };
    if (causeId === 'imaging' && value && value !== 'no_data') sources.imaging = 'chart'; else if (causeId === 'imaging') delete sources.imaging;
    patch('5', { causes, sources, confirmed: false });
  }
  function setDrug(name, score) {
    const d = { ...items['4'].drugs };
    if (score === 0) delete d[name]; else d[name] = score;
    patch('4', { drugs: d, touched: true, auto: false, confirmed: false });
  }
  function toggleTouched(checked) { patch('4', { touched: checked, auto: false, confirmed: false }); }
  function setCannot(id, checked) { patch(id, { cannotJudge: checked, confirmed: false, ...(checked ? {} : { reason: '' }) }); }
  function setReason(id, reason) { patch(id, { reason }); }

  function confirm(id) {
    const msg = confirmBlocker(versionId, id, items, prefilled);
    errors = { ...errors, [id]: msg };
    if (msg) return;
    patch(id, { confirmed: true });
    const parts = id === '3' ? items_def.find((i) => i.id === '3').parts : [id];
    record = {
      ...record,
      history: [...record.history, {
        at: new Date().toISOString(), item: id, action: 'confirmed', score_final: cardScore(versionId, id, items),
        score_prefilled: prefilledScore(id),
        cannot_judge: !!items[id].cannotJudge, reason: items[id].reason || ''
      }]
    };
  }
  /** 웹툴이 미리 채운 점수 (채우지 않았으면 null). 3번은 요인 점수의 합. */
  function prefilledScore(id) {
    const parts = id === '3' ? items_def.find((i) => i.id === '3').parts : [id];
    const sc = parts.map((p) => (prefilled[p]?.optionId ? optionScore(versionId, p, prefilled[p].optionId) : null));
    if (sc.some((x) => x == null)) return null;
    return sc.every((x) => typeof x === 'number') ? sc.reduce((a, b) => a + b, 0) : sc[0];
  }
  function reopen(id) {
    patch(id, { confirmed: false });
    if (id === '3') for (const p of ['3_alcohol', '3_age', '3_pregnancy']) if (items[p]) patch(p, { confirmed: false });
    record = { ...record, history: [...record.history, { at: new Date().toISOString(), item: id, action: 'reopened' }] };
  }
  function useSuggestion() {
    const sug = suggestAlternativeCauses(items['5'].causes);
    patch('5', { optionId: sug.optionId, confirmed: false });
  }
  function submit() {
    if (!totals.complete) return;
    persist({ status: 'submitted', submitted_at: new Date().toISOString() });
    toast = true; setTimeout(() => (toast = false), 1800);
  }
  let toast = false;

  // ---- 화면용 계산 (items를 직접 참조해서 바뀔 때마다 다시 계산된다) ----
  $: totals = totalScore(versionId, items);
  $: suggestion = items['5'] ? suggestAlternativeCauses(items['5'].causes ?? {}) : null;
  $: visibleDrugs = showAllDrugs ? drugs : drugs.slice(0, 8);
  const badge = (st, id) => (st?.confirmed ? 'confirmed' : st?.cannotJudge ? 'cannot' : st?.optionId && st.auto ? 'auto' : st?.optionId || (id === '4' && st?.touched) ? 'edited' : 'unset');
  const BADGE_TEXT = { confirmed: 'Confirmed', cannot: 'Cannot judge', auto: 'Auto-filled', edited: 'Edited, not confirmed', unset: 'Not set' };
  const DRUG_LABEL = { hepatotoxic: 'Hepatotoxic', unknown: 'Unknown', not: 'Not hepatotoxic' };
  const dayText = (d) => `${d.first} to ${d.last}`;
  const lastText = (d) => relativeToOnset(d.last - onset);
</script>

{#if !loaded}
  <p class="loading">Loading…</p>
{:else}
  <div class="rf">
    <p class="intro">
      Updated RUCAM (2016) · {VERSIONS[versionId].heading} ({VERSIONS[versionId].rule}).
      Days are counted from the first ICI dose; onset is day {onset}.
    </p>

    {#each items_def as def, n (def.id)}
      {@const id = def.id}
      {@const st = items[id]}
      {@const b = badge(id === '3' ? { ...st, optionId: items_def.find((i) => i.id === '3').parts.every((p) => items[p]?.optionId) ? 'x' : null, auto: items_def.find((i) => i.id === '3').parts.every((p) => items[p]?.auto) } : st, id)}
      <section class="card" class:done={st.confirmed}>
        <header>
          <h5><span class="no">{id}</span>{def.title}</h5>
          <span class="badge {b}">{BADGE_TEXT[b]}{#if st.confirmed || b === 'auto'}: {fmt(cardScore(versionId, id, items))}{/if}</span>
        </header>

        {#if id !== '3'}
          {#each prefilled[id].basis as line}<p class="basis">{line}</p>{/each}
          {#each prefilled[id].alerts as line}<p class="alert">{line}</p>{/each}
        {/if}

        {#if st.cannotJudge}
          <p class="locked-note">"Cannot judge" is checked: this item scores 0 and the answer options are locked. Uncheck it to choose an answer.</p>
        {/if}

        <!-- 1, 2, 6, 7: 하나 고르기 -->
        {#if ['1', '2', '6', '7'].includes(id)}
          <div class="opts" class:locked={st.confirmed}>
            {#each options[id] as o}
              <label class:picked={st.optionId === o.id && !st.cannotJudge}>
                <input type="radio" name="{versionId}-{id}" checked={st.optionId === o.id && !st.cannotJudge} disabled={st.confirmed || st.cannotJudge} on:change={() => choose(id, o.id)} />
                <span class="sc">{fmt(o.score)}</span><span>{o.label}</span>
              </label>
            {/each}
          </div>
        {/if}

        <!-- 3: 위험 요인 합산 -->
        {#if id === '3'}
          {#each def.parts as part}
            <div class="sub">
              <div class="subhead">
                <strong>{part === '3_alcohol' ? 'Alcohol' : part === '3_age' ? 'Age' : 'Pregnancy'}</strong>
                <span class="badge small {badge(items[part], part)}">{BADGE_TEXT[badge(items[part], part)]}</span>
              </div>
              {#each prefilled[part].basis as line}<p class="basis">{line}</p>{/each}
              {#each prefilled[part].alerts as line}<p class="alert">{line}</p>{/each}
              <div class="opts" class:locked={st.confirmed}>
                {#each options[part] as o}
                  <label class:picked={items[part].optionId === o.id && !st.cannotJudge}>
                    <input type="radio" name="{versionId}-{part}" checked={items[part].optionId === o.id && !st.cannotJudge} disabled={st.confirmed || st.cannotJudge} on:change={() => choose(part, o.id)} />
                    <span class="sc">{fmt(o.score)}</span><span>{o.label}</span>
                  </label>
                {/each}
              </div>
            </div>
          {/each}
        {/if}

        <!-- 4: 병용약 -->
        {#if id === '4'}
          {#if drugs.length === 0}
            <p class="basis">No co-medication was recorded in the 90 days before onset.</p>
          {:else}
            <div class="drugs" class:locked={st.confirmed}>
              {#each visibleDrugs as d (d.name)}
                <div class="drug">
                  <div class="dn" title={d.name}>{d.label}</div>
                  <div class="dm"><span class="dot {d.category}"></span>{DRUG_LABEL[d.category]}{#if d.grade && d.grade !== 'Not in list'} · LiverTox {d.grade}{/if} · days {dayText(d)} (last use {lastText(d)})</div>
                  <select value={st.drugs[d.name] ?? 0} disabled={st.confirmed || st.cannotJudge} on:change={(e) => setDrug(d.name, Number(e.target.value))}>
                    <option value={0}>Not involved (0)</option>
                    <option value={-1}>−1</option>
                    <option value={-2}>−2</option>
                    <option value={-3}>−3</option>
                  </select>
                </div>
              {/each}
            </div>
            {#if drugs.length > 8}
              <button type="button" class="link" on:click={() => (showAllDrugs = !showAllDrugs)}>{showAllDrugs ? 'Show fewer' : `Show all ${drugs.length} drugs`}</button>
            {/if}
          {/if}
          <div class="opts">
            {#each options['4'] as o}<p class="legend"><span class="sc">{fmt(o.score)}</span>{o.label}</p>{/each}
          </div>
          <label class="chk"><input type="checkbox" checked={st.touched} disabled={st.confirmed || st.cannotJudge} on:change={(e) => toggleTouched(e.target.checked)} /> I reviewed all co-medications</label>
          <p class="score-line">Item score: <strong>{fmt(scoreOf(versionId, '4', st))}</strong> (lowest score among the drugs you rated)</p>
        {/if}

        <!-- 5: 대체 원인 -->
        {#if id === '5'}
          {#each ['I', 'II'] as group}
            <h6>Group {group} ({CAUSES.filter((c) => c.group === group).length})</h6>
            {#each CAUSES.filter((c) => c.group === group) as c}
              {@const ev = causeEvidence(c, fields)}
              <div class="cause">
                <div class="cn">{c.label}</div>
                {#each ev.lines as l}<div class="ce" class:none={!l.recorded}>{l.label}: {l.text}</div>{/each}
                <select value={st.causes[c.id] ?? ''} disabled={st.confirmed || st.cannotJudge} on:change={(e) => setCause(c.id, e.target.value)}>
                  <option value="">Select…</option>
                  {#each JUDGEMENTS as j}<option value={j.id}>{j.label}</option>{/each}
                </select>
                {#if c.id === 'imaging' && st.sources?.imaging}<span class="src">Checked in the chart</span>{/if}
              </div>
            {/each}
          {/each}
          {#if suggestion}
            <p class="suggest">
              Suggested from your judgements: <strong>{fmt(options['5'].find((o) => o.id === suggestion.optionId).score)}</strong>
              ({suggestion.g1} of {suggestion.n1} group I and {suggestion.g2} of {suggestion.n2} group II ruled out).
              {#if suggestion.suspected}A cause is marked "Suspected": consider −3 if an alternative cause is highly probable.{/if}
              <button type="button" class="link" disabled={st.confirmed || st.cannotJudge} on:click={useSuggestion}>Use suggestion</button>
            </p>
          {/if}
          <div class="opts" class:locked={st.confirmed}>
            {#each options['5'] as o}
              <label class:picked={st.optionId === o.id && !st.cannotJudge}>
                <input type="radio" name="{versionId}-5" checked={st.optionId === o.id && !st.cannotJudge} disabled={st.confirmed || st.cannotJudge} on:change={() => choose('5', o.id)} />
                <span class="sc">{fmt(o.score)}</span><span>{o.label}</span>
              </label>
            {/each}
          </div>
        {/if}

        <!-- 공통: 판단 불가, 이유, 확정 -->
        <label class="chk"><input type="checkbox" checked={st.cannotJudge} disabled={st.confirmed} on:change={(e) => setCannot(id, e.target.checked)} /> Cannot judge (score 0)</label>
        {#if st.cannotJudge || (id !== '3' && st.optionId && prefilled[id]?.optionId && st.optionId !== prefilled[id].optionId) || (id === '3' && def.parts.some((p) => items[p].optionId && prefilled[p]?.optionId && items[p].optionId !== prefilled[p].optionId))}
          <textarea rows="2" placeholder={st.cannotJudge ? 'Why can this item not be judged?' : 'Why did you change the auto-filled answer?'} value={st.reason} disabled={st.confirmed} on:input={(e) => setReason(id, e.target.value)}></textarea>
        {/if}
        {#if errors[id]}<p class="error">{errors[id]}</p>{/if}
        <div class="actions">
          {#if st.confirmed}
            <button type="button" class="btn ghost" on:click={() => reopen(id)}>Edit</button>
          {:else}
            <button type="button" class="btn" on:click={() => confirm(id)}>Confirm</button>
          {/if}
        </div>
      </section>
    {/each}

    <section class="card note">
      <label for="rucam-note-{versionId}">Note</label>
      <textarea id="rucam-note-{versionId}" rows="3" placeholder="Enter your notes here (for example, suspected pancreatitis or cholangitis)" bind:value={note}></textarea>
    </section>

    <section class="summary">
      {#if totals.complete}
        <div class="result">
          <span class="big">{totals.total === 'NA' ? 'Not applicable' : `(${totals.total}) ${totals.category}`}</span>
          <span class="sub">{totals.total === 'NA' ? 'Item 1: onset too long after the end of the dosing cycle. The other items are still scored.' : 'RUCAM causality'}</span>
        </div>
      {:else}
        <div class="result"><span class="big muted">{totals.confirmed} of {totals.count} items confirmed</span><span class="sub">Confirm every item to see the total and the category.</span></div>
      {/if}
      <button type="button" class="btn primary" disabled={!totals.complete} on:click={submit}>{record?.status === 'submitted' ? 'Update' : 'Submit'}</button>
    </section>
    <p class="meta">
      {#if savedAt}Saved in this browser at {savedAt.toLocaleTimeString()}.{:else}Changes are saved in this browser as you go.{/if}
      Nothing is sent to a server.
    </p>
  </div>

  {#if toast}<div class="toast">✓ Successfully saved</div>{/if}
{/if}

<style>
  .rf { font-size: 0.85rem; color: #1f2933; }
  .loading { color: #6b7480; }
  .intro { color: #4a5663; margin: 0 0 10px; font-size: 0.8rem; }
  .card { border: 1px solid #e3e7ec; border-radius: 8px; padding: 10px 11px; margin-bottom: 10px; background: #fff; }
  .card.done { border-color: #9bd3ae; background: #f6fcf8; }
  header { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 4px; }
  h5 { margin: 0; font-size: 0.92rem; font-weight: 700; }
  h5 .no { display: inline-flex; width: 20px; height: 20px; align-items: center; justify-content: center; border-radius: 50%; background: #e8eef7; color: #1d4ed8; font-size: 0.75rem; margin-right: 6px; }
  h6 { margin: 10px 0 4px; font-size: 0.8rem; color: #4a5663; text-transform: uppercase; letter-spacing: 0.02em; }
  .badge { font-size: 0.7rem; padding: 2px 7px; border-radius: 10px; white-space: nowrap; font-weight: 600; }
  .badge.small { font-size: 0.65rem; padding: 1px 6px; }
  .badge.auto { background: #eef0f3; color: #5b6470; border: 1px dashed #9aa3ad; }
  .badge.confirmed { background: #d8f0e0; color: #1f7a3d; }
  .badge.edited { background: #fdf1d6; color: #8a5a00; }
  .badge.cannot { background: #fde2e2; color: #a12727; }
  .badge.unset { background: #f1f3f5; color: #8a94a0; }
  .basis { margin: 0 0 2px; color: #5b6470; font-size: 0.78rem; }
  .alert { margin: 2px 0; color: #8a5a00; background: #fff8e6; border-left: 3px solid #f0b429; padding: 3px 7px; font-size: 0.78rem; }
  .error { margin: 6px 0 0; color: #a12727; background: #fdecec; border-left: 3px solid #d64545; padding: 4px 8px; font-size: 0.8rem; }
  .opts { margin: 6px 0; display: flex; flex-direction: column; gap: 3px; }
  .opts label { display: flex; gap: 6px; align-items: flex-start; padding: 4px 6px; border: 1px solid transparent; border-radius: 5px; cursor: pointer; margin: 0; line-height: 1.3; }
  .opts label.picked { background: #eef4ff; border-color: #b9cdf5; }
  .opts.locked label { cursor: default; }
  .opts input { margin-top: 2px; flex-shrink: 0; }
  .sc { display: inline-block; min-width: 26px; font-weight: 700; color: #1d4ed8; }
  .locked-note { margin: 6px 0 2px; padding: 4px 8px; background: #f4f6f8; border-left: 3px solid #9aa3ad; color: #4a5663; font-size: 0.78rem; }
  .legend { margin: 0; color: #6b7480; font-size: 0.76rem; }
  .sub { border-top: 1px dashed #e3e7ec; padding-top: 6px; margin-top: 6px; }
  .subhead { display: flex; justify-content: space-between; align-items: center; }
  .drugs { max-height: 330px; overflow-y: auto; margin: 6px 0; border: 1px solid #eef0f3; border-radius: 6px; }
  .drug { padding: 5px 7px; border-bottom: 1px solid #f1f3f5; display: grid; grid-template-columns: 1fr auto; gap: 2px 6px; align-items: center; }
  .dn { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dm { grid-column: 1; color: #6b7480; font-size: 0.74rem; }
  .drug select { grid-column: 2; grid-row: 1 / span 2; font-size: 0.78rem; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; background: #a7b0bb; }
  .dot.hepatotoxic { background: #1f5fa8; } .dot.not { background: #4a9a5b; }
  .chk { display: flex; align-items: center; gap: 6px; margin: 6px 0 2px; cursor: pointer; }
  .score-line { margin: 4px 0; }
  .cause { border-top: 1px solid #f1f3f5; padding: 5px 0; display: grid; grid-template-columns: 1fr auto; gap: 1px 6px; }
  .cn { font-weight: 600; grid-column: 1; }
  .ce { grid-column: 1; color: #5b6470; font-size: 0.74rem; }
  .ce.none { color: #8a94a0; font-style: italic; }
  .cause select { grid-column: 2; grid-row: 1 / span 4; align-self: start; font-size: 0.78rem; }
  .src { grid-column: 1; font-size: 0.72rem; color: #1f7a3d; }
  .suggest { background: #f3f7fd; border-radius: 6px; padding: 6px 8px; margin: 8px 0 4px; font-size: 0.8rem; }
  textarea { width: 100%; font-size: 0.82rem; border: 1px solid #d5dbe2; border-radius: 6px; padding: 5px 7px; margin-top: 4px; resize: vertical; }
  .actions { display: flex; justify-content: flex-end; margin-top: 6px; }
  .btn { border: 1px solid #1d4ed8; background: #fff; color: #1d4ed8; border-radius: 6px; padding: 4px 12px; cursor: pointer; font-size: 0.82rem; }
  .btn:hover:not(:disabled) { background: #eef4ff; }
  .btn.ghost { border-color: #9aa3ad; color: #4a5663; }
  .btn.primary { background: #1d4ed8; color: #fff; }
  .btn.primary:hover:not(:disabled) { background: #1a43b8; }
  .btn:disabled { opacity: 0.45; cursor: default; }
  .link { background: none; border: none; color: #1d4ed8; cursor: pointer; padding: 0; text-decoration: underline; font-size: 0.8rem; }
  .link:disabled { color: #9aa3ad; cursor: default; }
  .note label { font-weight: 600; }
  .summary { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin: 12px 0 4px; }
  .result { display: flex; flex-direction: column; }
  .big { font-size: 1.05rem; font-weight: 700; }
  .big.muted { font-size: 0.95rem; color: #6b7480; font-weight: 600; }
  .result .sub { color: #6b7480; font-size: 0.74rem; border: none; margin: 0; padding: 0; }
  .meta { color: #8a94a0; font-size: 0.74rem; margin: 6px 0 0; }
  .toast { position: fixed; right: 24px; bottom: 24px; background: #1f2933; color: #fff; padding: 8px 14px; border-radius: 8px; z-index: 2000; font-size: 0.85rem; }
</style>
