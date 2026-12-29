<script>
  // 간독성 발생일(점선)과 사망·추적 종료(실선)을 한 패널 높이만큼 그린다.
  export let x;
  export let onsetDay = null;
  export let endDay = null;
  export let died = false;
  export let y1;
  export let y2;
  export let faded = false;
  export let xMin = -Infinity; // 확대했을 때 보이는 구간 밖의 선은 그리지 않는다 (왼쪽 라벨 영역을 가로지르지 않게)
  export let xMax = Infinity;
  // 템플릿에서 함수로 판정하면 확대(xMin, xMax 변경) 때 다시 계산되지 않으므로 반응형 문장으로 둔다
  $: showOnset = onsetDay != null && onsetDay >= xMin && onsetDay <= xMax;
  $: showEnd = endDay != null && endDay >= xMin && endDay <= xMax;
</script>

{#if showOnset}
  <line x1={x(onsetDay)} x2={x(onsetDay)} {y1} {y2} stroke="#1f2933" stroke-width={faded ? 1 : 1.6}
        stroke-dasharray="6 4" opacity={faded ? 0.45 : 1} />
{/if}
{#if showEnd}
  <line x1={x(endDay)} x2={x(endDay)} {y1} {y2} stroke={died ? '#1f2933' : '#7b8794'} stroke-width={faded ? 1 : died ? 2.2 : 1.4}
        opacity={faded ? 0.45 : 1} />
{/if}
