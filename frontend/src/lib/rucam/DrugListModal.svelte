<script>
  // 4번 문항의 "View co-medications": 약별 LiverTox 등급과 사용 시기.
  // 어두운 막을 씌우는 창이 아니라 떠 있는 창이다. 열어 둔 채로 오른쪽 패널에서 답을 고를 수 있고, 제목줄을 끌어 옮길 수 있다.
  import { createEventDispatcher, onMount } from 'svelte';
  import { relativeToOnset } from './evidence.js';

  export let drugs = [];
  export let onset = 0;
  export let limit = 15;

  const dispatch = createEventDispatcher();
  const close = () => dispatch('close');
  let box;
  let dx = 0, dy = 0; // 끌어서 옮긴 거리
  let drag = null;
  onMount(() => box?.focus({ preventScroll: true }));
  const CLASS = { hepatotoxic: 'Hepatotoxic', unknown: 'Unknown', not: 'Not hepatotoxic' };
  const compatible = (d) => onset - d.last <= limit;

  function down(e) {
    if (e.target.closest('button')) return;
    drag = { x: e.clientX - dx, y: e.clientY - dy };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  function move(e) { if (drag) { dx = e.clientX - drag.x; dy = e.clientY - drag.y; } }
  function up() { drag = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); }
</script>

<div class="float" role="dialog" aria-modal="false" aria-label="Co-medications" tabindex="-1" bind:this={box}
     style="transform: translate({dx}px, {dy}px)" on:keydown={(e) => e.key === 'Escape' && close()}>
  <header on:pointerdown={down} title="Drag to move">
    <h5>Co-medications ({drugs.length})</h5>
    <span class="hint">Stays open while you answer. Drag this bar to move it.</span>
    <button type="button" class="x" aria-label="Close" on:click={close}>×</button>
  </header>
  <div class="body">
    <p class="note">
      Drugs used from 90 days before onset (day {onset - 90}) to the onset day (day {onset}). Days are counted from the first ICI dose.
      <strong>Timing</strong> is "compatible" when the drug was last used no more than {limit} days before onset. The RUCAM scoring system does not define this; it is this tool's rule.
      <strong>Hepatotoxic</strong> means LiverTox grade A or B. Unknown means grade X or not in the list; it does not mean safe.
    </p>
    <div class="scroll">
      <table>
        <thead><tr><th>Drug</th><th>LiverTox</th><th>Days used</th><th>Last use</th><th>Timing</th></tr></thead>
        <tbody>
          {#each drugs as d (d.name)}
            <tr>
              <td class="dn" title={d.name}>{d.label}</td>
              <td><span class="dot {d.category}"></span>{CLASS[d.category]}{#if d.grade && d.grade !== 'Not in list'} · {d.grade}{/if}</td>
              <td>{d.first} to {d.last}</td>
              <td>{relativeToOnset(d.last - onset)}</td>
              <td class:ok={compatible(d)}>{compatible(d) ? 'Compatible' : 'Incompatible'}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="foot">Hospital product codes such as "[GODE-C] 7 ingredients" have no ingredient list, so their class is unknown. Fluids, electrolytes, nutrition and vitamins are not listed.</p>
  </div>
</div>

<style>
  /* 오른쪽 평가 패널(약 360px)을 가리지 않도록 그 왼쪽에 띄운다 */
  .float { position: fixed; top: 96px; right: 430px; width: min(640px, calc(100vw - 460px)); max-height: 82vh; z-index: 2500; display: flex; flex-direction: column; background: #fff; border: 1px solid #c5ccd3; border-radius: 10px; box-shadow: 0 10px 34px rgba(0, 0, 0, 0.28); outline: none; }
  header { display: flex; align-items: center; gap: 10px; padding: 9px 14px; border-bottom: 1px solid #e3e7ec; cursor: move; background: #f6f8fa; border-radius: 10px 10px 0 0; user-select: none; touch-action: none; }
  .hint { color: #8a94a0; font-size: 0.72rem; flex: 1; }
  h5 { margin: 0; font-size: 1rem; font-weight: 700; }
  .x { margin-left: auto; background: none; border: none; font-size: 1.4rem; line-height: 1; cursor: pointer; color: #6b7480; }
  .body { padding: 12px 16px 14px; font-size: 0.85rem; color: #1f2933; display: flex; flex-direction: column; min-height: 0; }
  .note { margin: 0 0 8px; background: #f3f6fa; border-left: 3px solid #9aa3ad; padding: 6px 10px; border-radius: 4px; line-height: 1.5; color: #4a5663; }
  .scroll { overflow: auto; border: 1px solid #e3e7ec; border-radius: 6px; }
  table { border-collapse: collapse; width: 100%; }
  th { position: sticky; top: 0; background: #f6f8fa; text-align: left; font-size: 0.74rem; text-transform: uppercase; letter-spacing: 0.03em; color: #6b7480; padding: 6px 8px; border-bottom: 1px solid #e3e7ec; }
  td { padding: 5px 8px; border-bottom: 1px solid #f1f3f5; vertical-align: top; }
  .dn { font-weight: 600; max-width: 230px; overflow-wrap: anywhere; }
  td.ok { color: #1f7a3d; font-weight: 600; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; background: #a7b0bb; }
  .dot.hepatotoxic { background: #1f5fa8; } .dot.not { background: #4a9a5b; }
  @media (max-width: 1300px) { .float { right: 16px; width: min(640px, 94vw); top: 70px; } }
  .foot { margin: 8px 0 0; color: #8a94a0; font-size: 0.74rem; }
</style>
