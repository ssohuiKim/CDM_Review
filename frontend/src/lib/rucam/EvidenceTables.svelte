<script>
  // 그림 아래의 근거 표 두 개: 음주·바이러스 검사(발생일에 가장 가까운 결과), 발생일까지의 진단(가장 최근).
  // "기록 없음"은 음성이나 배제가 아니다. 연하게 기울여 써서 결과가 있는 행과 구분한다.
  import { evidenceTables } from './evidence.js';

  export let fields;
  $: t = evidenceTables(fields);
</script>

<div class="evidence">
  <section>
    <h4>Alcohol and virus tests <small>(result closest to onset)</small></h4>
    <table>
      <tbody>
        {#each t.tests as r}
          <tr class:none={!r.recorded}><th scope="row">{r.label}</th><td>{r.text}</td></tr>
        {/each}
      </tbody>
    </table>
  </section>
  <section>
    <h4>Diagnoses up to onset <small>(most recent)</small></h4>
    <table>
      <tbody>
        {#each t.diagnoses as r}
          <tr class:none={!r.recorded}><th scope="row">{r.label}</th><td>{r.text}</td></tr>
        {/each}
      </tbody>
    </table>
  </section>
  <p class="foot">"No record" does not mean negative or ruled out. Dates are counted from the first ICI dose.</p>
</div>

<style>
  .evidence { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 36px; margin: 18px 12px 8px; font-size: calc(14 * 100cqw / 1300); }
  h4 { margin: 0 0 6px; font-family: inherit; font-size: calc(15 * 100cqw / 1300); font-weight: 700; color: #1f2933; }
  h4 small { font-weight: 400; color: #6b7480; }
  table { border-collapse: collapse; width: 100%; }
  th { text-align: left; font-weight: 600; color: #1f2933; padding: 2px 14px 2px 0; width: 38%; vertical-align: top; white-space: nowrap; }
  td { padding: 2px 0; color: #323f4b; }
  tr.none td { color: #8a94a0; font-style: italic; }
  .foot { grid-column: 1 / -1; color: #6b7480; margin: 4px 0 0; font-size: calc(13 * 100cqw / 1300); }
  @media (max-width: 1200px) { .evidence { grid-template-columns: 1fr; } }
</style>
