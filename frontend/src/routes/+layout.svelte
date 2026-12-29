<script>
	import tabler from 'yesvelte/css/tabler.min.css?url'
	import { El } from 'yesvelte';
</script>

<svelte:head>
	<link rel='stylesheet' href={tabler}/>
</svelte:head>

<style>
	/* 글꼴 고정: 앱이 글꼴 파일을 가지고 있지 않아서, 목록의 글꼴이 하나도 없는 컴퓨터(예: Linux)에서는
	   글자가 넓은 대체 글꼴(DejaVu Sans)로 그려져 가로로 늘어나 보인다. Arial을 먼저 쓰고, 없으면 같은 폭의 Liberation Sans를 쓴다. */
	:global(html body) {
		font-family: Arial, 'Liberation Sans', Helvetica, sans-serif;
	}
	.nav-button {
		background: none;
		border: none;
		padding: 0.5rem 1rem;
		cursor: pointer;
		font-size: 1rem;
		text-align: center;
	}

	.nav-button:hover {
		background-color: #f0f0f0;
	}
	
	.logo-button {
		background: none;
		border: none;
		padding: 0.7rem 1rem 0.5rem 2rem;   /* 위 아래 오른쪽 왼쪽 */
		cursor: pointer;
		font-size: 2rem;
		text-align: center;
		display: flex;
		align-items: center;
	}

	.logo-image {
		height: 50px;
		width: auto;
		max-width: 250px;
	}
</style>

<El container style="height: 100%; width: 100%">
	<El container bgColor="light" borderBottom style="position: sticky; top: 0; width: 100%;">
		<El row alignItems="center" p='1' m="0">
			<El col="auto" m="2" me="auto" tag="h1">
				<button class = "logo-button" on:click={()=> location.href="/"}>
					<img src="/logo_1.png" alt="Logo" class="logo-image" />
				</button>
			</El>
			<El col="auto" m="3">
				<El row>
					<El col='auto'>
						<button class="nav-button" on:click={() => location.href="/about"}>About</button>
					</El>
					<El col='auto'>
						<button class="nav-button" on:click={() => location.href="/tool"}>Tool</button>
					</El>
				</El>
			</El>
		</El>
	</El>

	<El container style="min-height: calc(100vh - 80px); width: 100%; display: flex; flex-direction: column;">
		<div style="flex: 1; display: flex; flex-direction: column;">
			<El row p="2" m="0" style="flex: 1;">
				<slot/>
			</El>
		</div>
		<El row justifyContent="center" m="0" style="padding: 8px 0; background-color: #f8f9fa; border-top: 1px solid #dee2e6;">
			<El col='auto' alignSelf="center" style="font-size: 0.9rem;"> This website is maintained by</El>
			<El col='auto' p='0' alignSelf="center" style="font-size: 0.9rem;"> <a href="https://pnucolab.com/">Computational Omics Laboratory</a></El>
		</El>
	</El>
</El>