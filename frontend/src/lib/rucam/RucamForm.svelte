<script>
  // RUCAM(updated 2016) 질문 카드. 버전 하나(간세포형 또는 담즙정체·혼합형)와 환자 한 명을 다룬다.
  //  - 자료로 정할 수 있는 항목은 미리 채워 두고("Auto-filled"), 평가자가 근거를 보고 고치거나 "Confirm"으로 확정한다.
  //  - 확정한 값만 합계에 들어간다. 7개 항목이 모두 확정돼야 합계와 판정이 나온다.
  //  - 모든 값은 이 브라우저(IndexedDB)에만 저장된다. 서버로 보내지 않는다.
  import { onDestroy } from 'svelte';
  import { VERSIONS, itemsFor, optionsFor, CAUSES, JUDGEMENTS, suggestAlternativeCauses, versionForInjury } from './criteria.js';
  import { prefill } from './prefill.js';
  import { causeEvidence, relativeToOnset } from './evidence.js';
  import { cardScore, scoreOf, optionScore, totalScore, confirmBlocker, migrateItem3 } from './scoring.js';
  import { loadAssessment, saveAssessment, assessmentKey } from './store.js';
  import { chatJson, buildItem4Request, parseItem4, buildItem5Request, parseItem5, buildItem7Request, parseItem7 } from './llm.js';
  import AiReasonModal from './AiReasonModal.svelte';
  import DrugListModal from './DrugListModal.svelte';

  export let patient;
  export let versionId;
  export let drugs = []; // 4번 항목: 발생 전 90일~발생일에 쓴 약 [{name, label, category, grade, first, last}]
  export let redoseDrugs = [];
  export let comed = []; // 2번 항목: 병용약 전체 (날짜 구간 포함). 스테로이드·UDCA 사용을 찾는 데 쓴다 // 7번 항목: 재투여 전후에 쓴 약 [{name, label, category, grade}]

  const TOOL = 'rucam-2016';
  $: fields = patient.fields;
  $: onset = fields.onset_day;
  $: items_def = itemsFor(versionId);
  $: options = optionsFor(versionId);
  $: prefilled = prefill(fields, versionId, { comed });

  let items = {};
  let note = '';
  let record = null;
  let loaded = false;
  let errors = {};
  let showDrugs = false;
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
    for (const id of ['1', '2', '3_alcohol', '3_age', '3_pregnancy', '4', '6', '7']) it[id] = freshState(id);
    it['3'] = { confirmed: false, cannotJudge: false, reason: '' };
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
    showDrugs = false;
    const saved = await loadAssessment(patientId, version).catch(() => null);
    if (my !== token) return;
    if (saved) {
      record = saved;
      items = migrateItem3(version, saved.items);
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
    const card = id.startsWith('3_') ? '3' : id; // 3번의 요인을 고치면 3번 카드의 오류를 다시 검사한다
    if (errors[card]) errors = { ...errors, [card]: confirmBlocker(versionId, card, items, prefilled) }; // 이미 오류가 떠 있으면 지금 상태로 다시 검사
  };
  const unconfirm = (id) => { if (items[id]?.confirmed) patch(id, { confirmed: false }); if (id !== '3' && ['3_alcohol', '3_age', '3_pregnancy'].includes(id)) patch('3', { confirmed: false }); };
  function choose(id, optionId) {
    patch(id, { optionId, auto: !!optionId && prefilled[id]?.optionId === optionId, confirmed: false });
    unconfirm(id);
  }
  function setCause(causeId, value) {
    const causes = { ...items['5'].causes, [causeId]: value || null };
    const sources = { ...items['5'].sources };
    if (causeId === 'imaging' && value && value !== 'no_data') sources.imaging = 'chart'; else if (causeId === 'imaging') delete sources.imaging;
    patch('5', { causes, sources, confirmed: false });
  }
  function setCannot(id, checked) {
    patch(id, { cannotJudge: checked, confirmed: false, ...(checked ? {} : { reason: '' }) });
    unconfirm(id);
  }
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
        cannot_judge: parts.some((p) => !!items[p].cannotJudge), reason: items[id].reason || '',
        // 3번은 요인마다 판단 불가와 이유를 남긴다
        ...(id === '3' ? { factors: Object.fromEntries(parts.map((p) => [p, { cannot_judge: !!items[p].cannotJudge, reason: items[p].reason || '' }])) } : {}),
        ai_filled: !!items[id].ai, ai_model: items[id].ai?.model ?? null, ai_answer_kept: aiKept(id, items[id])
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
  $: limit = VERSIONS[versionId].limitDays;
  $: compatDrugs = drugs.filter((d) => onset - d.last <= limit);
  $: compatHepDrugs = compatDrugs.filter((d) => d.category === 'hepatotoxic');
  // ---- Using AI: 4, 5, 7번 ----
  /** AI가 채운 답을 평가자가 그대로 두었는지 (바꿨으면 더 이상 AI의 답이 아니다) */
  function aiKept(id, st) {
    if (!st?.ai) return false;
    if (id === '4' || id === '7') return st.optionId === st.ai.optionId;
    if (id === '5') return Object.entries(st.ai.judgements ?? {}).every(([c, j]) => st.causes?.[c] === j) && (st.ai.optionId == null || st.optionId === st.ai.optionId);
    return false;
  }
  const shownScore = (id, st) => cardScore(versionId, id, items);
  let why = null;
  const openWhy = (title, answer, entry, ai) => { why = { kind: 'ai', title, answer, reason: entry?.reason, confidence: entry?.confidence, model: ai?.model }; };
  const optLabel = (key, optionId) => options[key]?.find((x) => x.id === optionId)?.label ?? '';
  /** 닫힌 드롭다운은 긴 문구와 점수가 잘려 보이므로, 고른 답 전체를 점수와 함께 아래에 한 번 더 보여 준다 */
  const optText = (key, optionId) => { const o = options[key]?.find((x) => x.id === optionId); return o ? `${o.label}  [${fmt(o.score)}]` : ''; };
  /** "?" 단추: 규칙으로 미리 채운 이유(근거 줄). 마스터 파일의 값을 풀어 쓴 문장이다. */
  function openBasis(title, key) {
    const p = prefilled[key];
    why = { kind: 'basis', title, lines: p?.basis ?? [], autoFilled: !!p?.optionId, answer: p?.optionId ? optLabel(key, p.optionId) : '' };
  }
  const judgementLabel = (j) => JUDGEMENTS.find((x) => x.id === j)?.label ?? j;

  /**
   * 오른쪽 위 "Using AI" 단추가 부른다. 4, 5, 7번 중 아직 답이 없는 곳만 채우고,
   * 확정했거나 평가자가 이미 고른 답, "Cannot judge"는 건드리지 않는다. 채운 답은 확정하지 않는다.
   */
  export async function runAi(cfg, onProgress = () => {}) {
    const out = { filled: [], skipped: [], errors: [] };
    if (!loaded) { out.errors.push('The assessment is still loading. Try again in a moment.'); return out; }
    const at = new Date().toISOString();
    const ask = (req) => chatJson({ backend: cfg.backend, endpoint: cfg.endpoint, model: cfg.model, signal: cfg.signal, system: req.system, user: req.user, schema: req.schema });
    const closed = (id) => items[id].confirmed || items[id].cannotJudge;

    // 4번: 병용약 전체를 보고 논문의 4번 행 하나를 고른다
    if (closed('4')) out.skipped.push('Item 4: already confirmed or marked "Cannot judge"');
    else if (items['4'].optionId) out.skipped.push('Item 4: it already has an answer');
    else if (!drugs.length) out.skipped.push('Item 4: no co-medication');
    else {
      onProgress('Item 4: co-medications…');
      try {
        const req = buildItem4Request({ versionId, onset, drugs });
        const p = parseItem4(await ask(req), req.ids, req.facts);
        const why = p.keyDrugs.length ? `${p.reason} Drugs behind this answer: ${p.keyDrugs.join(', ')}.` : p.reason;
        patch('4', { optionId: p.optionId, auto: false, confirmed: false, ai: { model: cfg.model, at, optionId: p.optionId, reason: why, confidence: p.confidence } });
        out.filled.push(`Item 4 (${drugs.length} drugs)`);
      } catch (e) { out.errors.push(`Item 4: ${e.message}`); if (cfg.signal?.aborted) return finishAi(out, cfg, at); }
    }

    // 5번: 아직 판단하지 않은 원인만
    const open5 = CAUSES.filter((c) => items['5'].causes[c.id] == null);
    if (closed('5')) out.skipped.push('Item 5: already confirmed or marked "Cannot judge"');
    else if (!open5.length) out.skipped.push('Item 5: every cause already has a judgement');
    else {
      onProgress('Item 5: alternative causes…');
      try {
        const req = buildItem5Request({ fields, causes: open5 });
        const p = parseItem5(await ask(req), open5.map((c) => c.id));
        const cur = items['5'];
        const causes = { ...cur.causes }, judgements = { ...(cur.ai?.judgements ?? {}) }, reasons = { ...(cur.ai?.reasons ?? {}) };
        let n = 0;
        for (const [cid, j] of Object.entries(p.judgements)) if (causes[cid] == null) { causes[cid] = j; judgements[cid] = j; reasons[cid] = p.reasons[cid]; n++; }
        let optionId = cur.optionId, aiOption = cur.ai?.optionId ?? null;
        if (cur.optionId == null && CAUSES.every((c) => causes[c.id])) { optionId = p.highlyProbable ? '5_m3' : suggestAlternativeCauses(causes).optionId; aiOption = optionId; }
        patch('5', { causes, optionId, auto: false, confirmed: false, ai: { model: cfg.model, at, judgements, reasons, optionId: aiOption } });
        out.filled.push(`Item 5 (${n} of ${open5.length} causes)`);
      } catch (e) { out.errors.push(`Item 5: ${e.message}`); if (cfg.signal?.aborted) return finishAi(out, cfg, at); }
    }

    // 7번: 재투여가 있고, 이 탭의 검사로 만든 값일 때만
    if (typeof fields.r7_redose_day !== 'number') out.skipped.push('Item 7: no re-exposure (scored 0 automatically)');
    else if (versionForInjury(fields.injury_type) !== versionId) out.skipped.push(`Item 7: the values were prepared with ${fields.r2_test}, not this tab's test`);
    else if (closed('7')) out.skipped.push('Item 7: already confirmed or marked "Cannot judge"');
    else if (items['7'].optionId) out.skipped.push('Item 7: you already answered it');
    else {
      onProgress('Item 7: re-exposure…');
      try {
        const req = buildItem7Request({ versionId, fields, drugsBefore: drugs, drugsAtRedose: redoseDrugs });
        const p = parseItem7(await ask(req), versionId);
        patch('7', { optionId: p.optionId, auto: false, confirmed: false, ai: { model: cfg.model, at, optionId: p.optionId, reason: p.reason, confidence: p.confidence } });
        out.filled.push('Item 7');
      } catch (e) { out.errors.push(`Item 7: ${e.message}`); }
    }
    return finishAi(out, cfg, at);
  }
  function finishAi(out, cfg, at) {
    record = { ...record, ai_runs: [...(record.ai_runs ?? []), { at, backend: cfg.backend, model: cfg.model, filled: out.filled, skipped: out.skipped, errors: out.errors }] };
    schedule();
    return out;
  }

  const badge = (st, id) => (st?.confirmed ? 'confirmed' : st?.cannotJudge ? 'cannot' : aiKept(id, st) ? 'ai' : st?.optionId && st.auto ? 'auto' : st?.optionId ? 'edited' : 'unset');
  /** 3번 카드 머리의 배지는 요인들의 상태를 합쳐서 정한다 */
  function item3State(parts, all) {
    return {
      confirmed: all['3'].confirmed,
      cannotJudge: parts.every((p) => all[p].cannotJudge),
      optionId: parts.every((p) => all[p].optionId || all[p].cannotJudge) ? 'x' : null,
      auto: parts.every((p) => all[p].auto && !all[p].cannotJudge)
    };
  }
  const BADGE_TEXT = { confirmed: 'Confirmed', cannot: 'Cannot judge', ai: 'AI-filled', auto: 'Auto-filled', edited: 'Edited, not confirmed', unset: 'Not set' };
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
      {@const sc = shownScore(id, st)}
      {@const b = badge(id === '3' ? item3State(def.parts, items) : st, id)}
      <section class="card" class:done={st.confirmed}>
        <header>
          <h5><span class="no">{id}</span><span class="qt">{def.title}{#if def.sub}<small>{def.sub}</small>{/if}</span></h5>
          <span class="hr">
            <span class="badge {b}">{BADGE_TEXT[b]}{#if b !== 'unset' && sc != null}: {fmt(sc)}{/if}</span>
            {#if (id === '4' || id === '7') && aiKept(id, st)}
              <span class="ai-pill">AI</span>
              <button type="button" class="qm" title="Why did the AI answer this?" aria-label="Why did the AI answer this?" on:click={() => openWhy(`${id}. ${def.title}`, optLabel(id, st.ai.optionId), st.ai, st.ai)}>?</button>
            {/if}
            {#if id !== '3' && id !== '4' && id !== '5' && prefilled[id]?.basis?.length}
              <button type="button" class="qm" title={prefilled[id].optionId ? 'Why was this auto-filled?' : 'Data for this question'} aria-label="Basis" on:click={() => openBasis(`${id}. ${def.title}`, id)}>?</button>
            {/if}
          </span>
        </header>

        {#if id !== '3'}
          {#each prefilled[id].alerts as line}<p class="alert">{line}</p>{/each}
        {/if}

        {#if st.cannotJudge}
          <p class="locked-note">"Cannot judge" is checked: this item scores 0 and the answer options are locked. Uncheck it to choose an answer.</p>
        {/if}

        <!-- 4: 병용약. 약 목록은 누르면 열리는 창에서 보고, 답은 논문의 4번 행 중 하나를 고른다 (위 드롭다운) -->
        {#if id === '4'}
          {#if drugs.length === 0}
            <p class="basis">No co-medication was recorded in the 90 days before onset.</p>
          {:else}
            <p class="druginfo">
              {drugs.length} co-medications in the 90 days before onset · {compatDrugs.length} with a compatible time to onset · {compatHepDrugs.length} of those hepatotoxic (LiverTox A/B)
              <button type="button" class="link" on:click={() => (showDrugs = true)}>View co-medications</button>
            </p>
          {/if}
        {/if}

        <!-- 1, 2, 4, 6, 7: 답을 드롭다운에서 고른다 -->
        {#if ['1', '2', '4', '6', '7'].includes(id)}
          {@const pick = st.cannotJudge ? '' : st.optionId ?? ''}
          <div class="ans">
            <select class="answer" value={pick} disabled={st.confirmed || st.cannotJudge} on:change={(e) => choose(id, e.target.value || null)}>
              <option value="">Select an answer…</option>
              {#each options[id] as o}<option value={o.id}>{o.label}  [{fmt(o.score)}]</option>{/each}
            </select>
            {#if pick && optLabel(id, pick).length > 40}<p class="echo">{optText(id, pick)}</p>{/if}
          </div>
        {/if}

        <!-- 3: 위험 요인 합산 -->
        {#if id === '3'}
          {#each def.parts as part}
            {@const factor = items[part]}
            {@const pick = factor.cannotJudge ? '' : factor.optionId ?? ''}
            <div class="sub">
              <div class="subhead">
                <strong>{part === '3_alcohol' ? 'Alcohol use' : part === '3_age' ? 'Age' : 'Pregnancy'}</strong>
                <span class="hr">
                  <span class="badge small {badge(items[part], part)}">{BADGE_TEXT[badge(items[part], part)]}</span>
                  {#if prefilled[part].basis.length}
                    <button type="button" class="qm" title={prefilled[part].optionId ? 'Why was this auto-filled?' : 'Data for this question'} aria-label="Basis" on:click={() => openBasis(`3. ${def.title}: ${part === '3_alcohol' ? 'Alcohol use' : part === '3_age' ? 'Age' : 'Pregnancy'}`, part)}>?</button>
                  {/if}
                </span>
              </div>
              {#each prefilled[part].alerts as line}<p class="alert">{line}</p>{/each}
              <div class="ans">
                <select class="answer" value={pick} disabled={st.confirmed || factor.cannotJudge} on:change={(e) => choose(part, e.target.value || null)}>
                  <option value="">Select an answer…</option>
                  {#each options[part] as o}<option value={o.id}>{o.label}  [{fmt(o.score)}]</option>{/each}
                </select>
                {#if pick && optLabel(part, pick).length > 40}<p class="echo">{optText(part, pick)}</p>{/if}
              </div>
              <label class="chk"><input type="checkbox" checked={factor.cannotJudge} disabled={st.confirmed} on:change={(e) => setCannot(part, e.target.checked)} /> Cannot judge (score 0)</label>
              {#if factor.cannotJudge}
                <textarea rows="2" placeholder="Why can this factor not be judged?" value={factor.reason} disabled={st.confirmed} on:input={(e) => setReason(part, e.target.value)}></textarea>
              {/if}
            </div>
          {/each}
        {/if}

        <!-- 5: 대체 원인 -->
        {#if id === '5'}
          {#each ['I', 'II'] as group}
            <h6>Group {group} ({CAUSES.filter((c) => c.group === group).length} causes)</h6>
            {#each CAUSES.filter((c) => c.group === group) as c}
              {@const ev = causeEvidence(c, fields)}
              {#if c.lead}<div class="lead">{c.lead}</div>{/if}
              <div class="cause">
                <div class="cn">{c.label}</div>
                {#each ev.lines as l}<div class="ce" class:none={!l.recorded}>{l.label}: {l.text}</div>{/each}
                <div class="ctl">
                  <select class="answer" value={st.causes[c.id] ?? ''} disabled={st.confirmed || st.cannotJudge} on:change={(e) => setCause(c.id, e.target.value)}>
                    <option value="">Select an answer…</option>
                    {#each JUDGEMENTS as j}<option value={j.id}>{j.label}</option>{/each}
                  </select>
                  {#if st.ai?.reasons?.[c.id] && st.causes[c.id] === st.ai.judgements[c.id]}
                    <span class="ai-pill">AI</span>
                    <button type="button" class="qm" title="Why did the AI answer this?" aria-label="Why did the AI answer this?" on:click={() => openWhy(`5. ${def.title}: ${c.label}`, judgementLabel(st.ai.judgements[c.id]), st.ai.reasons[c.id], st.ai)}>?</button>
                  {/if}
                  {#if c.id === 'imaging' && st.sources?.imaging}<span class="src">Checked in the chart</span>{/if}
                </div>
              </div>
            {/each}
          {/each}
          <h6>Evaluation of groups I and II</h6>
          {#if suggestion}
            <p class="suggest">
              Suggested from your judgements: <strong>{options['5'].find((o) => o.id === suggestion.optionId).label}</strong>
              ({suggestion.g1} of {suggestion.n1} group I and {suggestion.g2} of {suggestion.n2} group II ruled out).
              {#if suggestion.suspected}A cause is marked "Suspected": consider "Alternative cause highly probable" if it is.{/if}
              <button type="button" class="link" disabled={st.confirmed || st.cannotJudge} on:click={useSuggestion}>Use suggestion</button>
            </p>
          {/if}
          {@const pick5 = st.cannotJudge ? '' : st.optionId ?? ''}
          <div class="ans">
            <select class="answer" value={pick5} disabled={st.confirmed || st.cannotJudge} on:change={(e) => choose('5', e.target.value || null)}>
              <option value="">Select an answer…</option>
              {#each options['5'] as o}<option value={o.id}>{o.label}  [{fmt(o.score)}]</option>{/each}
            </select>
            {#if pick5 && optLabel('5', pick5).length > 40}<p class="echo">{optText('5', pick5)}</p>{/if}
          </div>
        {/if}

        <!-- 공통: 판단 불가, 이유, 확정 -->
        {#if id !== '3'}
          <label class="chk"><input type="checkbox" checked={st.cannotJudge} disabled={st.confirmed} on:change={(e) => setCannot(id, e.target.checked)} /> Cannot judge (score 0)</label>
        {/if}
        {#if st.cannotJudge || (id !== '3' && st.optionId && prefilled[id]?.optionId && st.optionId !== prefilled[id].optionId) || (id === '3' && def.parts.some((p) => !items[p].cannotJudge && items[p].optionId && prefilled[p]?.optionId && items[p].optionId !== prefilled[p].optionId))}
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
  {#if why}<AiReasonModal {...why} on:close={() => (why = null)} />{/if}
  {#if showDrugs}<DrugListModal {drugs} {onset} {limit} on:close={() => (showDrugs = false)} />{/if}
{/if}

<style>
  .rf { font-size: 0.85rem; color: #1f2933; }
  .loading { color: #6b7480; }
  .intro { color: #4a5663; margin: 0 0 10px; font-size: 0.8rem; }
  .card { border: 1px solid #e3e7ec; border-radius: 8px; padding: 10px 11px; margin-bottom: 10px; background: #fff; }
  .card.done { border-color: #9bd3ae; background: #f6fcf8; }
  header { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 4px; }
  h5 { margin: 0; font-size: 0.92rem; font-weight: 700; display: flex; gap: 0; align-items: flex-start; }
  .qt { line-height: 1.3; }
  .qt small { display: block; font-weight: 400; color: #6b7480; font-size: 0.76rem; }
  h5 .no { display: inline-flex; width: 20px; height: 20px; align-items: center; justify-content: center; border-radius: 50%; background: #e8eef7; color: #1d4ed8; font-size: 0.75rem; margin-right: 6px; }
  h6 { margin: 10px 0 4px; font-size: 0.8rem; color: #4a5663; text-transform: uppercase; letter-spacing: 0.02em; }
  .badge { font-size: 0.7rem; padding: 2px 7px; border-radius: 10px; white-space: nowrap; font-weight: 600; }
  .badge.small { font-size: 0.65rem; padding: 1px 6px; }
  .badge.auto { background: #eef0f3; color: #5b6470; border: 1px dashed #9aa3ad; }
  .badge.confirmed { background: #d8f0e0; color: #1f7a3d; }
  .badge.ai { background: #efe9fd; color: #5b34b8; border: 1px solid #c9b8f2; }
  .hr { display: inline-flex; align-items: center; gap: 6px; }
  .qm { width: 18px; height: 18px; border-radius: 50%; border: 1px solid #7c5cd6; background: #f6f3ff; color: #5b34b8; font-size: 0.72rem; font-weight: 700; line-height: 1; cursor: pointer; padding: 0; flex-shrink: 0; }
  .qm:hover { background: #e6dcff; }
  .ai-note { margin: 4px 0; padding: 3px 8px; background: #f6f3ff; border-left: 3px solid #7c5cd6; color: #4a2f94; font-size: 0.78rem; }
  .badge.edited { background: #fdf1d6; color: #8a5a00; }
  .badge.cannot { background: #fde2e2; color: #a12727; }
  .badge.unset { background: #f1f3f5; color: #8a94a0; }
  .basis { margin: 0 0 2px; color: #5b6470; font-size: 0.78rem; }
  .alert { margin: 2px 0; color: #8a5a00; background: #fff8e6; border-left: 3px solid #f0b429; padding: 3px 7px; font-size: 0.78rem; }
  .error { margin: 6px 0 0; color: #a12727; background: #fdecec; border-left: 3px solid #d64545; padding: 4px 8px; font-size: 0.8rem; }
  .ans { margin: 6px 0; }
  .answer { width: 100%; min-width: 0; font-size: 0.82rem; padding: 5px 6px; border: 1px solid #b9cdf5; border-radius: 6px; background: #fff; color: #1f2933; }
  .answer:disabled { background: #f4f6f8; color: #6b7480; }
  .echo { margin: 4px 0 0; padding: 4px 8px; background: #eef4ff; border-radius: 5px; font-size: 0.78rem; line-height: 1.35; }
  .lead { margin: 8px 0 0; font-size: 0.78rem; font-weight: 600; color: #4a5663; }
  .locked-note { margin: 6px 0 2px; padding: 4px 8px; background: #f4f6f8; border-left: 3px solid #9aa3ad; color: #4a5663; font-size: 0.78rem; }
  .sub { border-top: 1px dashed #e3e7ec; padding-top: 6px; margin-top: 6px; }
  .subhead { display: flex; justify-content: space-between; align-items: center; }
  .druginfo { margin: 6px 0 2px; color: #4a5663; font-size: 0.8rem; line-height: 1.45; }
  .ctl { display: flex; align-items: center; gap: 6px; margin-top: 3px; }
  .ctl .answer { flex: 1; }
  .chk { display: flex; align-items: center; gap: 6px; margin: 6px 0 2px; cursor: pointer; }
  .cause { border-top: 1px solid #f1f3f5; padding: 5px 0; }
  .cn { font-weight: 600; }
  .ce { color: #5b6470; font-size: 0.74rem; }
  .ce.none { color: #8a94a0; font-style: italic; }
  .src { font-size: 0.72rem; color: #1f7a3d; }
  .ai-pill { background: #efe9fd; color: #5b34b8; border: 1px solid #c9b8f2; border-radius: 10px; padding: 0 6px; font-size: 0.68rem; font-weight: 700; }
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
