<script>
  // "?" 단추를 누르면 열리는 창. 두 종류다.
  //  - kind="ai":    AI가 그렇게 답한 이유와 확신 정도
  //  - kind="basis": 규칙으로 미리 채운 이유(마스터 파일의 근거 줄)와 평가자가 확인할 점
  import { createEventDispatcher, onMount } from 'svelte';

  export let kind = 'ai';
  export let title = '';
  export let answer = '';
  export let reason = '';
  export let confidence = '';
  export let model = '';
  export let lines = []; // basis: 근거 줄
  export let alerts = []; // basis: 확인할 점
  export let autoFilled = false; // basis: 이 답이 규칙으로 채워졌는지

  const dispatch = createEventDispatcher();
  const close = () => dispatch('close');
  let box;
  onMount(() => box?.focus());
  const COLOR = { high: 'high', medium: 'medium', low: 'low' };
</script>

<svelte:window on:keydown={(e) => e.key === 'Escape' && close()} />

<div class="backdrop" role="presentation" on:click|self={close}>
  <div class="dialog" role="dialog" aria-modal="true" aria-label={kind === 'ai' ? 'AI reasoning' : 'Basis'} tabindex="-1" bind:this={box}>
    <header>
      <h5>{kind === 'ai' ? 'AI reasoning' : autoFilled ? 'Why this was auto-filled' : 'Data for this question'}</h5>
      <button type="button" class="x" aria-label="Close" on:click={close}>×</button>
    </header>
    <div class="body">
      <p class="what">{title}</p>
      {#if kind === 'ai'}
        <p class="answer"><span class="k">AI answer</span> {answer}</p>
        <p class="conf"><span class="k">Confidence</span> <span class="pill {COLOR[confidence?.toLowerCase()] ?? 'low'}">{confidence || 'Low'}</span></p>
        <p class="k">Reason</p>
        <p class="reason">{reason || 'The model gave no reason.'}</p>
        <p class="foot">{#if model}Model: {model}. {/if}This is a suggestion from a language model. Check it against the data before you confirm.</p>
      {:else}
        {#if autoFilled && answer}<p class="answer"><span class="k">Auto-filled answer</span> {answer}</p>{/if}
        <p class="k">{autoFilled ? 'Evidence' : 'Data'}</p>
        <ul class="evid">{#each lines as l}<li>{l}</li>{/each}</ul>
        {#if alerts.length}
          <p class="k">Please check</p>
          <ul class="check">{#each alerts as a}<li>{a}</li>{/each}</ul>
        {/if}
        <p class="foot">{autoFilled ? 'Filled by a fixed rule from the master file, not by AI. You can change the answer.' : 'Nothing was filled in automatically for this question.'}</p>
      {/if}
    </div>
  </div>
</div>

<style>
  .backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); display: flex; align-items: center; justify-content: center; z-index: 3000; padding: 16px; }
  .dialog { background: #fff; border-radius: 10px; width: min(520px, 100%); max-height: 85vh; overflow: auto; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.25); outline: none; }
  header { display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; border-bottom: 1px solid #e3e7ec; }
  h5 { margin: 0; font-size: 1rem; font-weight: 700; }
  .x { background: none; border: none; font-size: 1.4rem; line-height: 1; cursor: pointer; color: #6b7480; }
  .body { padding: 14px 16px 16px; font-size: 0.88rem; color: #1f2933; }
  .body p { margin: 0 0 8px; }
  .what { font-weight: 700; }
  .k { color: #6b7480; font-size: 0.74rem; text-transform: uppercase; letter-spacing: 0.03em; margin-right: 6px; }
  .reason { line-height: 1.55; background: #f6f3ff; border-left: 3px solid #7c5cd6; padding: 8px 10px; border-radius: 4px; }
  .evid, .check { margin: 0 0 10px; padding: 8px 10px 8px 26px; border-radius: 4px; line-height: 1.5; }
  .evid { background: #f3f6fa; border-left: 3px solid #9aa3ad; }
  .check { background: #fff8e6; border-left: 3px solid #f0b429; color: #6b4a00; }
  .pill { display: inline-block; padding: 1px 9px; border-radius: 10px; font-weight: 700; font-size: 0.78rem; }
  .pill.high { background: #d8f0e0; color: #1f7a3d; }
  .pill.medium { background: #fdf1d6; color: #8a5a00; }
  .pill.low { background: #fde2e2; color: #a12727; }
  .foot { color: #8a94a0; font-size: 0.74rem; margin-top: 12px !important; }
</style>
