<script>
  // 간독성 발생일(점선)과 사망·추적 종료(실선)을 한 패널 높이만큼 그린다.
  export let x;
  export let onsetDay = null;
  export let endDay = null;
  export let died = false;
  export let y1;
  export let y2;
  export let faded = false;
</script>

{#if onsetDay != null}
  <line x1={x(onsetDay)} x2={x(onsetDay)} {y1} {y2} stroke="#1f2933" stroke-width={faded ? 1 : 1.6}
        stroke-dasharray="6 4" opacity={faded ? 0.45 : 1} />
{/if}
{#if endDay != null}
  <line x1={x(endDay)} x2={x(endDay)} {y1} {y2} stroke={died ? '#1f2933' : '#7b8794'} stroke-width={faded ? 1 : died ? 2.2 : 1.4}
        opacity={faded ? 0.45 : 1} />
{/if}
