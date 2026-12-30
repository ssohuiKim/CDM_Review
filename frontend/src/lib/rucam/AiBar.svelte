<script>
  // "Using AI" 단추와 설정. 실제로 묻고 답을 채우는 일은 부모가 넘겨 준 run()이 한다.
  // 질문은 이 컴퓨터의 Ollama로만 간다 (llm.js가 localhost가 아니면 막는다).
  import { onMount } from 'svelte';
  import { loadSettings, saveSettings, listModels, isLoopback, modelOf, withModel, BACKENDS } from './llm.js';

  export let run; // (cfg, onProgress) => Promise<{filled, skipped, errors}>

  const PREFERRED = ['gemma3:12b-24k', 'gemma3:12b']; // 서버 Ollama에서 먼저 고를 모델
  let settings = { backend: 'server', endpoint: '', serverModel: '', localModel: '' };
  $: model = modelOf(settings);
  let models = [];
  let modelsError = '';
  let open = false;
  let busy = false;
  let progress = '';
  let result = null;
  let ctl = null;

  onMount(() => { settings = loadSettings(); });

  async function refreshModels() {
    modelsError = '';
    try {
      models = await listModels(settings.backend, settings.endpoint);
      if (!models.includes(modelOf(settings))) settings = withModel(settings, PREFERRED.find((m) => models.includes(m)) ?? models[0] ?? '');
      saveSettings(settings);
    } catch (e) { models = []; modelsError = e.message; }
  }
  function toggle() { open = !open; if (open && !models.length) refreshModels(); }
  function switchBackend() { models = []; modelsError = ''; persistSettings(); refreshModels(); }
  const persistSettings = () => saveSettings(settings);

  async function go() {
    result = null;
    if (settings.backend === 'local' && !isLoopback(settings.endpoint)) { result = { filled: [], skipped: [], errors: ['AI only runs on this computer. Use a localhost address in the AI settings.'] }; open = true; return; }
    busy = true; progress = 'Starting…';
    try {
      if (!modelOf(settings)) { await refreshModels(); }
      if (!modelOf(settings)) { result = { filled: [], skipped: [], errors: [modelsError || 'No Ollama model found. Pull a model first, for example "ollama pull gemma3:12b".'] }; return; }
      ctl = new AbortController();
      result = await run({ backend: settings.backend, endpoint: settings.endpoint, model: modelOf(settings), signal: ctl.signal }, (m) => (progress = m));
    } catch (e) { result = { filled: [], skipped: [], errors: [e.message] }; }
    finally { busy = false; ctl = null; progress = ''; }
  }
  const stop = () => ctl?.abort(new Error('stopped'));
</script>

<div class="aibar">
  <div class="row">
    <button type="button" class="ai-btn" disabled={busy} on:click={go}>{busy ? 'Using AI…' : 'Using AI'}</button>
    {#if busy}<button type="button" class="link" on:click={stop}>Stop</button><span class="prog">{progress}</span>
    {:else}<span class="hint">Fills items 4, 5 and 7. Review and confirm each item.
      {#if settings.backend === 'server'}<span class="where">Runs on the lab server.</span>{:else}Runs on this computer.{/if}</span>{/if}
    <button type="button" class="gear" aria-expanded={open} title="AI settings" on:click={toggle}>⚙</button>
  </div>
  {#if open}
    <div class="settings">
      <label>Run the AI on
        <select bind:value={settings.backend} on:change={switchBackend}>
          {#each Object.entries(BACKENDS) as [k, name]}<option value={k}>{name}</option>{/each}
        </select>
      </label>
      {#if settings.backend === 'local'}
        <label>Ollama address <input type="text" bind:value={settings.endpoint} on:change={() => { persistSettings(); refreshModels(); }} spellcheck="false" /></label>
      {/if}
      <label>Model
        <select value={model} on:change={(e) => { settings = withModel(settings, e.target.value); persistSettings(); }}>
          {#if !models.length}<option value={model}>{model || 'No models found'}</option>{/if}
          {#each models as m}<option value={m}>{m}</option>{/each}
        </select>
      </label>
      <button type="button" class="link" on:click={refreshModels}>Refresh models</button>
      {#if modelsError}<p class="err">{modelsError}</p>{/if}
      {#if settings.backend === 'server'}
        <p class="warn">With "Lab server", this patient's data is sent to the lab server's Ollama for the question. It is not stored or logged there. Choose "This computer" to keep everything on your own computer.</p>
      {:else}
        <p class="note">The questions go only to Ollama on this computer. Nothing is sent to a server.</p>
      {/if}
    </div>
  {/if}
  {#if result}
    <div class="res">
      {#if result.filled.length}<p class="ok">Filled: {result.filled.join(', ')}.</p>{/if}
      {#each result.errors as e}<p class="err">{e}</p>{/each}
      {#if result.skipped.length}<ul>{#each result.skipped as s}<li>{s}</li>{/each}</ul>{/if}
      {#if result.filled.length}<p class="note">Nothing is confirmed yet. Click “?” next to an AI answer to see its reason.</p>{/if}
    </div>
  {/if}
</div>

<style>
  .aibar { border: 1px dashed #c9b8f2; background: #faf8ff; border-radius: 8px; padding: 8px 10px; margin: 0 0 10px; font-size: 0.8rem; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .ai-btn { background: #6d46d6; color: #fff; border: none; border-radius: 6px; padding: 5px 14px; font-weight: 700; font-size: 0.82rem; cursor: pointer; }
  .ai-btn:hover:not(:disabled) { background: #5b34b8; }
  .ai-btn:disabled { opacity: 0.6; cursor: default; }
  .hint, .prog { color: #6b7480; flex: 1; min-width: 160px; }
  .gear { margin-left: auto; background: none; border: none; cursor: pointer; font-size: 1rem; color: #6b7480; }
  .link { background: none; border: none; color: #1d4ed8; cursor: pointer; padding: 0; text-decoration: underline; font-size: 0.78rem; }
  .settings { margin-top: 8px; display: flex; flex-direction: column; gap: 6px; }
  .settings label { display: flex; flex-direction: column; gap: 2px; color: #4a5663; font-weight: 600; }
  .settings input, .settings select { font-size: 0.8rem; padding: 3px 6px; border: 1px solid #d5dbe2; border-radius: 5px; font-weight: 400; }
  .res { margin-top: 8px; }
  .res p { margin: 2px 0; }
  .res ul { margin: 4px 0 0; padding-left: 18px; color: #6b7480; }
  .ok { color: #1f7a3d; font-weight: 600; }
  .err { color: #a12727; background: #fdecec; border-left: 3px solid #d64545; padding: 3px 8px; }
  .note { color: #8a94a0; font-size: 0.74rem; }
  .warn { color: #8a5a00; background: #fff8e6; border-left: 3px solid #f0b429; padding: 4px 8px; font-size: 0.76rem; margin: 0; }
  .where { color: #8a5a00; font-size: 0.74rem; }
</style>
