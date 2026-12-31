<script>
	import {
	  El,
	  Button,
	  Modal, ModalBody, ModalFooter,
	  Spinner
	} from 'yesvelte';
	import { onMount, tick } from 'svelte';
	import DrugChart from '../../lib/DrugChart.svelte';
	import AxisChart from '../../lib/axisChart.svelte';
	import HoverBox from '../../lib/hover.svelte';
	// RUCAM 마스터 파일(xlsx)로 불러온 환자 자료는 이 브라우저에만 있고, 가운데 그림만 새 그림으로 바뀐다
	import { cohort, loadCohort } from '$lib/cohort/store.js';
	import PatientView from '$lib/cohort/PatientView.svelte';
	import { openTab, closeTab } from '$lib/cohort/tabs.js';
	import { inferCodeIngredients } from '$lib/cohort/codeProducts.js';
	import RucamPanel from '$lib/rucam/RucamPanel.svelte';
	// Literature Assistant 컴포넌트
	import CircularAssistantButton from '../../lib/literatureAssistant/CircularAssistantButton.svelte';
	import LiteratureAssistant from '../../lib/literatureAssistant/LiteratureAssistant.svelte';
	import { groupedPatientData } from '$lib/duckdb';
	import { initializeDuckDB, refreshStoresFromDB } from '$lib/duckdb';
	import html2canvas from 'html2canvas';
	import JSZip from 'jszip';
	import pkg from 'file-saver';
	const { saveAs } = pkg;
  
	let show = false;
	let showLoading = false; // 로딩 모달 상태
	let isDataLoading = false; // 데이터 로딩 상태 (기본값 false)
	let patients = [];
	let selectedPatient = null;
	let openTabs = []; // 화면에 열어 둔 환자 탭 (RUCAM 마스터 자료에서만 쓴다)
	let patientData = {};
	let viewRefs = {}; // 탭마다의 PatientView

	// 오른쪽 평가 패널의 폭: 왼쪽 경계를 끌어서 바꾼다. 화면 설정이라 localStorage에 남긴다 (환자 정보 아님)
	const PANEL_DEFAULT = 360, PANEL_MIN = 300;
	const PANEL_KEY = 'dili_assist_panel_width';
	let panelWidth = PANEL_DEFAULT;
	let drag = null; // { startX, startWidth, max }

	// 왼쪽 목록과 가운데 그림이 쓸 최소 폭은 남긴다
	const panelMax = (handle) => Math.max(PANEL_MIN, handle.parentElement.clientWidth - 632); // 632 = CSS의 600 + 카드 좌우 안쪽 여백 32
	const clampWidth = (w, max) => Math.round(Math.min(max, Math.max(PANEL_MIN, w)));
	function savePanelWidth() {
		try { localStorage.setItem(PANEL_KEY, String(panelWidth)); } catch { /* 저장 못 해도 동작에는 지장 없다 */ }
	}
	function startResize(e) {
		if (e.button !== 0) return;
		e.preventDefault();
		e.currentTarget.setPointerCapture(e.pointerId);
		// 화면이 좁아 CSS가 폭을 줄였을 수 있으므로 저장값이 아니라 지금 보이는 폭에서 시작한다
		drag = { startX: e.clientX, startWidth: e.currentTarget.nextElementSibling.offsetWidth, max: panelMax(e.currentTarget) };
	}
	function moveResize(e) {
		if (drag) panelWidth = clampWidth(drag.startWidth + drag.startX - e.clientX, drag.max);
	}
	function endResize() {
		if (!drag) return;
		drag = null;
		savePanelWidth();
	}
	function resetPanelWidth() {
		panelWidth = PANEL_DEFAULT;
		savePanelWidth();
	}
	function keyResize(e) {
		if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
		e.preventDefault();
		panelWidth = clampWidth(panelWidth + (e.key === 'ArrowLeft' ? 20 : -20), panelMax(e.currentTarget));
		savePanelWidth();
	}
	let livertox = null; // livertox_grades.json (환자와 무관한 공개 자료)

	$: useCohort = $cohort.status === 'ready';
	// 기존 CDM 업로드 흐름(DuckDB, 기존 차트)은 새 자료가 없다고 확정된 뒤에만 쓴다
	$: legacyMode = $cohort.status === 'empty';
	$: cohortById = new Map($cohort.patients.map((p) => [p.study_id, p]));
	$: codeIngredients = useCohort ? inferCodeIngredients($cohort.patients) : new Map();

	// 챗봇 상태 추가
	let isChatOpen = false;

	// selectedPatient 복원 및 데이터 동기화
	onMount(async () => {
		const savedWidth = Number(localStorage.getItem(PANEL_KEY));
		if (savedWidth >= PANEL_MIN) panelWidth = savedWidth;

		// Check if this is initial load after file upload
		const isInitialLoad = sessionStorage.getItem('cdm_review_initial_load') === 'true';

		if (isInitialLoad) {
			// 초기 로드: Spinner 표시
			isDataLoading = true;
			sessionStorage.removeItem('cdm_review_initial_load'); // 플래그 제거
			console.log("🆕 Initial load - showing spinner");
		} else {
			// 새로고침: 즉시 표시
			console.log("🔄 Refresh - loading in background");
		}

		// 0. RUCAM 마스터 파일로 불러온 자료가 있는지 먼저 확인 (이 브라우저의 IndexedDB)
		await loadCohort();
		if ($cohort.status === 'ready') {
			const res = await fetch('/livertox_grades.json');
			livertox = await res.json();
			const saved = sessionStorage.getItem("cdm_review_selected_patient");
			selectedPatient = saved && cohortById.has(saved) ? saved : null;
			const savedTabs = JSON.parse(sessionStorage.getItem("cdm_review_open_tabs") || "[]");
			openTabs = savedTabs.filter((id) => cohortById.has(id));
			if (selectedPatient && !openTabs.includes(selectedPatient)) openTabs = [...openTabs, selectedPatient];
			tabsRestored = true;
			isDataLoading = false;
			return;
		}

		// 1. selectedPatient 먼저 복원 (sessionStorage - 빠름)
		const savedSelectedPatient = sessionStorage.getItem("cdm_review_selected_patient");
		if (savedSelectedPatient) {
			selectedPatient = savedSelectedPatient;
			console.log("✅ selectedPatient 복원됨:", selectedPatient);
		}

		// 2. Initialize DuckDB and restore from IndexedDB backup
		try {
			console.log("⏳ Restoring DuckDB from IndexedDB...");
			await initializeDuckDB();

			// 3. Refresh Svelte stores from DuckDB
			await refreshStoresFromDB();

			console.log("✅ Data restored successfully");
		} catch (error) {
			console.error("❌ Error restoring data:", error);
		} finally {
			if (isInitialLoad) {
				isDataLoading = false; // 초기 로드 완료
			}
		}
	});

	// Automatically sync with store (including IndexedDB)
	$: {
	  patients = useCohort ? $cohort.patients.map((p) => p.study_id) : Object.keys($groupedPatientData);
	  patientData = useCohort ? {} : $groupedPatientData;
	  
	  if (patients.length > 0) {
		console.log("🔄 Store 업데이트 - 환자 수:", patients.length);
		console.log("🔄 patientData keys:", Object.keys(patientData).length);
	  }
	}

	// selectedPatient 변경 시 sessionStorage에 저장 (빠른 복원을 위해)
	$: if (selectedPatient) {
		sessionStorage.setItem("cdm_review_selected_patient", selectedPatient);
		console.log("💾 selectedPatient 저장됨 (sessionStorage):", selectedPatient);
	}
  
	// 열어 둔 탭도 새로고침에 남긴다 (복원하기 전에 빈 목록으로 덮어쓰지 않는다)
	let tabsRestored = false;
	$: if (tabsRestored) {
		sessionStorage.setItem("cdm_review_open_tabs", JSON.stringify(openTabs));
		if (!selectedPatient) sessionStorage.removeItem("cdm_review_selected_patient");
	}

	function setTabs(state) {
		openTabs = state.tabs;
		selectedPatient = state.active;
	}

	function selectPatient(patientNum) {
		if (useCohort) setTabs(openTab({ tabs: openTabs }, patientNum));
		else selectedPatient = patientNum;
		console.log("Selected Patient:", selectedPatient);
	}

	async function createHiddenContainer(width) {
		const container = document.createElement('div');
		container.style.position = 'absolute';
		container.style.left = '-9999px'; // 화면에서 숨김
		container.style.top = '0';
		container.style.width = `${width || 1200}px`; // 차트 실제 너비에 맞춤
		container.style.minHeight = '800px';
		container.style.overflow = 'visible'; // 잘리지 않도록
		container.style.backgroundColor = 'white';
		document.body.appendChild(container);
		return container;
	}

	async function captureChart(chartContainer) {
		try {
			// 전체 차트 크기를 캡처 (스크롤 영역 포함)
			const fullWidth = chartContainer.scrollWidth;
			const fullHeight = chartContainer.scrollHeight;

			const chartCanvas = await html2canvas(chartContainer, {
				backgroundColor: '#ffffff',
				scale: 2, // 고해상도 유지
				logging: false,
				useCORS: true,
				allowTaint: true,
				width: fullWidth,
				height: fullHeight,
				windowWidth: fullWidth,
				windowHeight: fullHeight
			});
			// scale:2로 캡처하므로 표시 크기는 원본의 절반 (실제 픽셀 크기)
			const displayWidth = fullWidth;
			return `<div class="chart-scroll-container"><img src="${chartCanvas.toDataURL('image/png')}" alt="Drug Chart" style="width: ${displayWidth}px; height: auto; display: block;"></div>`;
		} catch (error) {
			console.error("차트 캡처 오류:", error);
			// 폴백: Canvas만 캡처
			const canvas = chartContainer.querySelector('canvas');
			if (canvas) {
				return `<div class="chart-scroll-container"><img src="${canvas.toDataURL('image/png')}" alt="Drug Chart" style="width: ${canvas.width}px; height: auto;"></div>`;
			}
			return "<p>Chart capture failed</p>";
		}
	}

	async function generateReportHTML(patientNum, patientData) {
    // 차트의 실제 너비를 계산하여 hidden container에 적용
    const chartWidth = Math.max(minWidth || 1200, 1200);
    const chartContainer = await createHiddenContainer(chartWidth);

    const chart = new DrugChart({ target: chartContainer, props: { selectedPatient: patientNum, patientData } });

	// 충분한 렌더링 시간 대기 (오버레이 포함)
	await tick();
	await new Promise(resolve => setTimeout(resolve, 800)); // 800ms로 증가

    const chartContent = await captureChart(chartContainer);

    chart.$destroy();
    document.body.removeChild(chartContainer);

    return `
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Patient ${patientNum} Report</title>
            <style>
                body { 
                    font-family: Arial, sans-serif; 
                    margin: 0; 
                    padding: 0; 
                    background-color: #f4f4f4;
                    display: flex; /* Flexbox를 사용하여 좌측 사이드바와 우측 콘텐츠 배열 */
                    min-height: calc(100vh - 160px); /* 뷰포트 전체 높이 사용 */
                    flex-direction: column; /* 제목과 컨테이너 분리 */
                }
                h1 { 
                    color: #2c3e50; 
                    padding: 20px;
                    margin-bottom: 0; 
                    background-color: #fff;
                    border-bottom: 1px solid #eee;
                    text-align: center; /* 제목 중앙 정렬 */
                }
				
                .report-wrapper {
                    display: flex;
                    flex: 1; /* 남은 공간 모두 차지 */
                    width: 100%;
                }
                .sidebar-tabs {
                    width: 200px;
                    background-color: #2d2d2d;
                    color: white;
                    padding-top: 20px;
                    box-shadow: 2px 0 5px rgba(0,0,0,0.1);
                    flex-shrink: 0; 
                    overflow-y: auto; /* 탭이 많아질 경우 스크롤 */
                }
                .tab-button {
                    display: block;
                    width: 100%;
                    padding: 15px 20px;
                    text-align: left;
                    background-color: #333;
                    color: white;
                    border: none;
                    cursor: pointer;
                    font-size: 16px;
                    transition: background-color 0.3s ease;
                }
                .tab-button:hover {
                    background-color: #555;
                }
                .tab-button.active {
                    background-color: #007bff; /* 활성화된 탭 색상 */
                    font-weight: bold;
                }
                .content-area {
                    flex: 1; /* 남은 공간 차지 */
                    padding: 20px;
                    background-color: #fff;
                    overflow: auto; /* 가로/세로 스크롤 */
                    box-shadow: -2px 0 5px rgba(0,0,0,0.05);
                }
                .chart-scroll-container {
                    overflow-x: auto;
                    overflow-y: hidden;
                    max-width: 100%;
                    padding-bottom: 10px;
                }
                .tab-content {
                    display: none; /* 기본적으로 모든 탭 콘텐츠 숨김 */
                }
                .tab-content.active {
                    display: block; /* 활성화된 탭 콘텐츠만 보임 */
                }
                .section-title {
                    color: #2c3e50; 
                    border-bottom: 2px solid #eee; 
                    padding-bottom: 10px; 
                    margin-top: 0; 
                    margin-bottom: 20px;
                }
                img { 
                    max-width: none; 
                    height: auto; 
                    display: block; 
                    margin: 0 auto; 
                    border: 1px solid #ccc; 
                    padding: 5px; 
                    background-color: white; 
                    box-shadow: 0 1px 3px rgba(0,0,0,0.08); 
                }
                p { margin-bottom: 10px; }
            </style>
        </head>
        <body>
            <h1>Patient ${patientNum} Report</h1>
            <div class="report-wrapper">
                <div class="sidebar-tabs">
                    <button class="tab-button active" onclick="openTab(event, 'DrugChart')">Drug Chart</button>
                </div>

                <div class="content-area">
                    <div id="DrugChart" class="tab-content active">
                        <h2 class="section-title">Drug Chart</h2>
                        ${chartContent}
                    </div>
                </div>
            </div>

            <script>
                function openTab(evt, tabName) {
					console.log("Opening tab:", tabName);


                    var i, tabcontent, tablinks;
                    tabcontent = document.getElementsByClassName("tab-content");
                    for (i = 0; i < tabcontent.length; i++) {
                        tabcontent[i].style.display = "none";
                        tabcontent[i].classList.remove('active');
                    }

                    tablinks = document.getElementsByClassName("tab-button");
                    for (i = 0; i < tablinks.length; i++) {
                        tablinks[i].classList.remove("active");
                    }

                    document.getElementById(tabName).style.display = "block";
                    document.getElementById(tabName).classList.add('active');
                    evt.currentTarget.classList.add("active");
                }

                document.addEventListener('DOMContentLoaded', (event) => {
                    document.querySelector('.tab-button.active')?.click(); 
                });
            </script\x3E </body>
        </html>
    `;
	}



	function saveHTMLFile(filename, content) {
		const blob = new Blob([content], { type: 'text/html' });
		const link = document.createElement("a");
		link.href = URL.createObjectURL(blob);
		link.download = filename;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
	}

	async function downloadOneChart() {
		if (!selectedPatient) {
			alert("Please select a patient first.");
			return;
		}
		if (useCohort) {
			try { await viewRefs[selectedPatient]?.exportPng(); } catch (e) { alert(e.message); }
			return;
		}
		showLoading = true;

		const htmlContent = await generateReportHTML(selectedPatient, patientData);
		saveHTMLFile(`patient-${selectedPatient}-report.html`, htmlContent);
		showLoading = false;
	}

	async function downloadAllCharts() {
		showLoading = true;
		const zip = new JSZip();

		for (const patientNum of patients) {
			const htmlContent = await generateReportHTML(patientNum, patientData);
			zip.file(`patient-${patientNum}-report.html`, htmlContent);
		}

		const zipContent = await zip.generateAsync({ type: 'blob' });
		saveAs(zipContent, "patient-reports.zip");
		showLoading = false;
	}



	let isRowScrolled = false;
	let isColScrolled = false;
	let dynamicMarginRight = 120; // DrugChart에서 받아올 값
	let minWidth = 550; // DrugChart에서 받아올 최소 너비 값
  
	function handleScroll(event) {
		const scrollContainer = event.target;
		const fixedRow = scrollContainer.querySelector('.fixed-row');
		const fixedCol = scrollContainer.querySelector('.fixed-col');

		const EPS = 3; // 오차 범위 허용 (픽셀)
		const scrolledX = scrollContainer.scrollLeft > 0;
		
		// 바닥 판정 개선: scrollTop + clientHeight >= scrollHeight - EPS
		const isAtBottom = scrollContainer.scrollTop + scrollContainer.clientHeight >= scrollContainer.scrollHeight - EPS;
		const scrolledY = !isAtBottom; // 바닥에 도달하지 않았을 때만 true

		isRowScrolled = scrolledY;
		isColScrolled = scrolledX;
  
		if (fixedRow) {
			// 스크롤에 따라 하단 축 Y 이동 (예: scrollTop 만큼 translateY)
			fixedRow.style.transform = `translateY(${scrollContainer.scrollTop}px)`;
		}
		if (fixedCol) {
			// 스크롤에 따라 좌측 축 X 이동 (예: scrollLeft 만큼 translateX)
			fixedCol.style.transform = `translateX(${scrollContainer.scrollLeft}px)`;
			
			// 차트의 실제 높이에 맞춰 fixed-col 높이 조정
			const canvasContainer = scrollContainer.querySelector('.canvas-container');
			if (canvasContainer) {
				const actualHeight = Math.max(canvasContainer.scrollHeight, scrollContainer.scrollHeight);
				fixedCol.style.height = `${actualHeight}px`;
			}
		}
	}
</script>

<style>
	.img-button {
		background: none;
		border: none;
		cursor: pointer;
	}
	.img-button img {
		width: 20px;
		height: 20px;
	}
	.card {
		background-color: white;
		border-radius: 4px;
		border: 1px solid #DCE0E5;
		padding: 16px;
		display: flex;
		flex-direction: row;
		height: calc(100vh - 200px);
		max-height: calc(100vh - 200px);
		overflow: hidden;
	}
	.sidebar {
		border-right: 1px solid #e5e7eb;
		width: 190px;
		height: 100%;
		overflow-y: auto;
		padding: 12px;
		flex-shrink: 0;
		background-color: #f8fafc;
	}

	.patients-header {
		margin-bottom: 16px;
		padding-bottom: 12px;
		border-bottom: 1px solid #e5e7eb;
	}

	.patients-header h3 {
		margin: 0 0 4px 0;
		font-size: 1.1rem;
		font-weight: 600;
		color: #1f2937;
	}

	.patients-count {
		font-size: 0.8rem;
		color: #6b7280;
		background: #e0e7ff;
		padding: 2px 8px;
		border-radius: 12px;
	}

	.patient-card {
		background: white;
		border: 1px solid #e5e7eb;
		border-radius: 6px;
		padding: 7px;
		margin-bottom: 6px;
		cursor: pointer;
		transition: all 0.15s ease;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
	}

	.patient-card:hover {
		border-color: #3b82f6;
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
	}

	.patient-card.selected {
		border-color: #3b82f6;
		background: #f0f9ff;
		box-shadow: 0 1px 3px rgba(59, 130, 246, 0.1);
	}

	.patient-header {
		display: flex;
		align-items: center;
	}

	.patient-avatar {
		width: 24px;
		height: 24px;
		background: #3b82f6;
		border-radius: 50%;
		display: flex;
		align-items: center;
		justify-content: center;
		color: white;
		margin-right: 8px;
		flex-shrink: 0;
	}

	.patient-info {
		flex: 1;
		min-width: 0;
	}

	.patient-name {
		font-weight: 600;
		color: #1f2937;
		font-size: 0.85rem;
		margin-bottom: 2px;
	}

	.age-badge {
		background: #f3e8ff;
		color: #7c3aed;
		font-size: 0.7rem;
		padding: 1px 4px;
		border-radius: 8px;
		font-weight: 500;
	}
	.scroll-container {
		position: relative;
		flex: 1;
		height: 100%;
		overflow: auto;
	}
	.tabbar { position: sticky; top: 0; left: 0; z-index: 20; display: flex; align-items: flex-end; gap: 12px; padding: 0 8px; background: #eef1f5; border-bottom: 1px solid #d5dbe1; }
	.tabs { display: flex; gap: 2px; overflow-x: auto; padding-top: 3px; min-width: 0; }
	.tab { display: flex; align-items: center; flex-shrink: 0; border: 1px solid #d5dbe1; border-bottom: 0; border-radius: 6px 6px 0 0; background: #e2e8f0; color: #4b5563; }
	.tab.active { background: #fff; color: #1f2933; font-weight: 700; }
	.tab button { border: 0; background: none; color: inherit; font: inherit; font-size: 0.8rem; line-height: 1.2; cursor: pointer; }
	.tab-name { padding: 5px 4px 5px 10px; }
	.tab button.tab-close { display: flex; align-items: center; align-self: stretch; padding: 0 9px 0 5px; }
	.tab-close svg { display: block; }
	.tab-close:hover { color: #d23c2d; }
	/* 기존 canvas-container 스타일 대신 오버랩 컨테이너 사용 */
	.canvas-container {
		position: relative;
		width: 100%;
		height: 100%;
		/* DrugChart와 HoverBox는 이 영역 안에서 겹쳐서 표시됩니다. */
	}
	.overlap {
		position: absolute;
		top: 0;
		left: 0;
		width: 100%;
		height: 100%;
	}
	.fixed-col {
		position: absolute;
		top: 0;
		left: 1px;
		/* width는 인라인 스타일로 동적 설정됨 */
		min-width: 120px; /* 최소 너비 보장 */
		height: auto; /* 컨테이너 높이에 맞춤 */
		min-height: calc(100vh - 160px); /* 최소 높이 보장 */
		pointer-events: none;
		z-index: 2;
		background-color: rgba(255, 255, 255, 0.8);
	}
	.fixed-row {
		position: absolute;
		bottom: 0;
		left: 0;
		width: 100%;
		height: 60px;
		pointer-events: none;
		z-index: 1;
		background-color: rgb(255, 255, 255, 0.5);
	}
	.rucam-placeholder h4 { margin: 0 0 8px; font-size: 1.1rem; }
	.rucam-placeholder p { color: #4a5663; }
	.rucam-placeholder .note { font-size: 0.85rem; color: #6b7280; border-top: 1px solid #e5e7eb; padding-top: 10px; margin-top: 16px; }
	.no-data { padding: 12px 4px; color: #4a5663; }
	.resize-handle { width: 15px; flex-shrink: 0; align-self: stretch; display: flex; justify-content: center; align-items: center; cursor: col-resize; touch-action: none; user-select: none; }
	.resize-handle::after { content: ''; width: 4px; height: 48px; border-radius: 2px; background: #c5ccd3; }
	.resize-handle:hover::after, .resize-handle:focus-visible::after, .resize-handle.dragging::after { height: 100%; background: #3b82f6; }
	.assessment-panel {
		max-width: calc(100% - 600px);
		min-width: 300px;
		background-color: white;
		border: 1px solid #dcdcdc;
		border-radius: 8px;
		padding: 16px;
		height: 100%;
		box-shadow: 0 4px 8px rgba(0, 0, 0, 0.1);
		overflow-y: auto;
		flex-shrink: 0;
	}
	.header-title {
		display: flex;
		align-items: center;
	}
	.text-button {
		background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%);
		border: none;
		font-size: 14px;
		padding: 10px 16px;
		color: white;
		width: auto;
		height: 40px;
		font-weight: 500;
		border-radius: 20px;
		white-space: nowrap;
		display: flex;
		align-items: center;
		gap: 8px;
		cursor: pointer;
		transition: all 0.2s ease;
		box-shadow: 0 2px 4px rgba(59, 130, 246, 0.2);
	}
	
	.text-button:hover {
		background: linear-gradient(135deg, #2563eb 0%, #1e40af 100%);
		transform: translateY(-1px);
		box-shadow: 0 4px 12px rgba(59, 130, 246, 0.3);
	}
	.download-button {
		background: #6b7280;
		border: none;
		font-size: 14px;
		padding: 10px 16px;
		color: white;
		width: auto;
		height: 40px;
		font-weight: 500;
		border-radius: 20px;
		white-space: nowrap;
		display: flex;
		align-items: center;
		gap: 8px;
		cursor: pointer;
		transition: all 0.2s ease;
		box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
	}
	
	.download-button:hover {
		background: #4b5563;
		transform: translateY(-1px);
		box-shadow: 0 4px 8px rgba(0, 0, 0, 0.15);
	}
	.loading-modal {
		display: flex;
		justify-content: center;
		align-items: center;
		position: fixed;
		top: 0;
		left: 0;
		width: 100%;
		height: 100%;
		background: rgba(0, 0, 0, 0.5);
		z-index: 9999;
	}
	.loading-content {
		background: white;
		padding: 20px;
		border-radius: 5px;
		text-align: center;
	}

	.header {
		display: flex;
		align-items: center;
		justify-content: space-between; /* 왼쪽 h1, 오른쪽 버튼 정렬 */
		width: 100%;
	}

	.button-group {
		display: flex;
		gap: 8px; /* 버튼 간격 설정 */
	}

	.loading-container {
		display: flex;
		flex-direction: column;
		justify-content: center;
		align-items: center;
		height: 100%;
		background: white;
		border-radius: 4px;
		border: 1px solid #DCE0E5;
	}

</style>

<div style="height: calc(100vh - 100px); overflow: hidden; display: flex; flex-direction: column;">
	<div style="padding: 1rem; flex-shrink: 0;">
		<div class="header">
			<div class="header-title">
				<h1>Results</h1>
				<button class="img-button" on:click={() => (show = !show)}>
					<img src="/tooltip.svg" alt="Tooltip Icon">
				</button>
			</div>
			<!-- 버튼을 감싸는 div 추가 -->
			<div class="button-group">
				<button class="download-button" on:click={downloadOneChart}>
					<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
						<polyline points="7,10 12,15 17,10"/>
						<line x1="12" y1="15" x2="12" y2="3"/>
					</svg>
					{useCohort ? 'Export This Figure (PNG)' : 'Export This Data'}
					</button>
				{#if !useCohort}
					<button class="text-button" on:click={downloadAllCharts}>
					<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
						<polyline points="7,10 12,15 17,10"/>
						<line x1="12" y1="15" x2="12" y2="3"/>
					</svg>
					Export All Data
					</button>
					{/if}
			</div>
		</div>
	</div>
	
	<div style="flex: 1; padding: 0 1rem 1rem; overflow: hidden;">
		{#if isDataLoading}
			<!-- 데이터 로딩 중 Spinner 표시 -->
			<div class="loading-container">
				<Spinner />
				<p style="margin-top: 1rem; color: #6b7280;">Loading patient data...</p>
			</div>
		{:else}
			{#if $cohort.status === 'empty' && patients.length === 0}
					<p class="no-data">No patient data loaded. Please <a href="/">select a file</a> (the RUCAM master file in XLSX format).</p>
				{/if}
				<div class="card">
					<!-- 좌측 환자 목록 -->
				<div class="sidebar">
					<div class="patients-header">
						<h3>Patients</h3>
						<span class="patients-count">{patients.length} total</span>
					</div>
					{#each patients as patientNum}
						<div class="patient-card {selectedPatient === patientNum ? 'selected' : ''}"
							 on:click={() => selectPatient(patientNum)}
							 role="button"
							 tabindex="0"
							 on:keydown={(e) => e.key === 'Enter' && selectPatient(patientNum)}>
							<div class="patient-header">
								<div class="patient-avatar">
									<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
										<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
										<circle cx="12" cy="7" r="4"/>
									</svg>
								</div>
								<div class="patient-info">
									<div class="patient-name">Patient {patientNum}</div>
									{#if useCohort}
											{#if cohortById.get(patientNum)?.fields.age != null}
												<div class="age-badge">{cohortById.get(patientNum).fields.age} years old</div>
											{/if}
										{:else if patientData[patientNum] && patientData[patientNum][0] && patientData[patientNum][0].age}
										<div class="age-badge">{patientData[patientNum][0].age} years old</div>
									{/if}
								</div>
							</div>
						</div>
					{/each}
				</div>

				<!-- 중앙 영역: 스크롤 컨테이너 -->
				<div class="scroll-container" on:scroll={handleScroll}>
					{#if useCohort}
							{#if openTabs.length}
								<div class="tabbar">
									<div class="tabs" role="tablist" aria-label="Open patients">
										{#each openTabs as id (id)}
											<div class="tab" class:active={id === selectedPatient}>
												<button type="button" role="tab" aria-selected={id === selectedPatient} class="tab-name"
													on:click={() => (selectedPatient = id)}>Patient {id}</button>
												<button type="button" class="tab-close" title="Close tab" aria-label="Close patient {id}"
													on:click={() => setTabs(closeTab({ tabs: openTabs, active: selectedPatient }, id))}>
													<svg width="11" height="11" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
												</button>
											</div>
										{/each}
									</div>
								</div>
							{/if}
							<!-- 열린 탭은 모두 그려 두고 보는 것만 표시한다: 탭을 오가도 접기·확대·약물 보기 상태가 그대로다 -->
							{#if livertox}
								{#each openTabs as id (id)}
									{#if cohortById.has(id)}
										<div hidden={id !== selectedPatient}>
											<PatientView bind:this={viewRefs[id]} patient={cohortById.get(id)} {livertox} {codeIngredients} />
										</div>
									{/if}
								{/each}
							{/if}
							{#if selectedPatient === null || !cohortById.has(selectedPatient)}
								<p style="padding: 16px;">Please select a patient to view their data.</p>
							{/if}
						{:else if legacyMode}
						<div class="canvas-container" style="min-width: {minWidth}px;">
						{#if selectedPatient !== null}
							<!-- DrugChart와 HoverBox를 각각 overlap 클래스를 가진 컨테이너로 감싸서 겹치게 함 -->
							<div class="overlap">
								<DrugChart bind:dynamicMarginRight bind:minWidth {selectedPatient} {patientData} />
							</div>
							<div class="overlap">
								<HoverBox {selectedPatient} {patientData} {minWidth} {dynamicMarginRight} />
							</div>
						{:else}
							<p>Please select a patient to view their data.</p>
						{/if}
					</div>
					{/if}
						<!-- 좌측 고정 축 (col) -->
					{#if !useCohort && isColScrolled}
						<div class="fixed-col" style="width: {dynamicMarginRight}px;">
							<AxisChart type="col" {selectedPatient} {patientData} {minWidth} />
						</div>
					{/if}
					{#if !useCohort && isRowScrolled}
						<!-- 하단 고정 축 (row) -->
						<div class="fixed-row">
							<AxisChart type="row" {selectedPatient} {patientData} {minWidth} />
						</div>
					{/if}
				</div>

				<!-- 오른쪽 평가(RUCAM) 영역 -->
				<!-- svelte-ignore a11y-no-noninteractive-tabindex a11y-no-noninteractive-element-interactions -->
				<div class="resize-handle" class:dragging={drag} role="separator" aria-orientation="vertical" aria-label="Resize the assessment panel"
					aria-valuenow={panelWidth} aria-valuemin={PANEL_MIN} tabindex="0" title="Drag to resize · double-click to reset"
					on:pointerdown={startResize} on:pointermove={moveResize} on:pointerup={endResize} on:pointercancel={endResize}
					on:dblclick={resetPanelWidth} on:keydown={keyResize}></div>

				<div class="assessment-panel" style="width: {panelWidth}px;">
					{#if useCohort}
						{#if selectedPatient !== null && cohortById.has(selectedPatient) && livertox}
							<RucamPanel patient={cohortById.get(selectedPatient)} {livertox} {codeIngredients} />
						{:else}
							<div class="rucam-placeholder">
								<h4>RUCAM causality assessment</h4>
								<p>Select a patient to start the assessment.</p>
								<p class="note">Everything on this page is processed in your browser only. No patient data is sent to a server.</p>
							</div>
						{/if}
					{:else if legacyMode}
						<div class="rucam-placeholder">
							<h4>RUCAM causality assessment</h4>
							<p>The causality assessment is available for the RUCAM master file (XLSX). Please <a href="/">load that file</a> to use it.</p>
						</div>
					{/if}
				</div>
			</div>
		{/if}
	</div>
</div>
  
{#if showLoading}
		<div class="loading-modal">
			<div class="loading-content">
				<p>Downloading charts, please wait...</p>
				<Spinner color="dark" />
			</div>
		</div>
	{/if}

<Modal title="Hepatotoxic Drug" bind:show>
	<ModalBody>
		Hepatotoxic drugs are classified by the LiverTox likelihood score (A, B = hepatotoxic; sensitivity analysis: A, B, C) according to the National Library of Medicine (NIH)'s Master List of LiverTox Drugs (last updated January 30, 2026). Drugs with grade X or not in the list are shown as "unknown", not as non-hepatotoxic.
		<br /><br />
		LiverTox: Clinical and Research Information on Drug-Induced Liver Injury [Internet]. Bethesda (MD): National Institute of Diabetes and Digestive and Kidney Diseases; 2012-. Master List of LiverTox Drugs. [Updated 2023 Feb 10].
		<br /><br />
		Available from: <a target="_blank" href="https://www.ncbi.nlm.nih.gov/books/NBK571102/">here</a>
	</ModalBody>
	<ModalFooter>
		<Button color="primary" on:click={() => (show = false)}>Checked</Button>
	</ModalFooter>
</Modal>

<!-- Literature Assistant UI -->
<CircularAssistantButton bind:isOpen={isChatOpen} on:toggle={(event) => isChatOpen = event.detail.isOpen} />
<LiteratureAssistant bind:isOpen={isChatOpen} />