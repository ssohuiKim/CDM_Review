<script>
  import { onMount } from 'svelte';
  import { createPopperActions } from 'svelte-popperjs';


  export let selectedPatient;
  export let patientData;
  export let minWidth = 700; // DrugChart에서 계산된 최소 너비 값
  export let dynamicMarginRight = 120; // DrugChart에서 전달받는 margin 값

  let isDataInitialized = false;
  let new_drug_exposure_date = [],
    day_num = [],
    drug_concept_id = [],
    drug_name = [],
    ICI_lasting = [],
    measurement_date = [],
    grade = [];
  let toxic = [],
    toxic_id = [],
    safe = [],
    day,
    toxicIndexMap = new Map(),
    uniq_id = [],
    firstDate,
    lastDate,
    days = [],
    safe_id = [],
    ICI_lasting_end,
    drug_exposure_date_end;
  let drug_dose = [];
  let hepato_flag = [];

  const ICI = ["Atezolizumab", "Nivolumab", "Pembrolizumab", "Ipilimumab"];

  // Popper.js 액션 설정
  const [popperRef, popperContent] = createPopperActions({
    placement: 'top',
    modifiers: [
      {
        name: 'offset',
        options: {
          offset: [0, 10], // 툴팁과 마우스 간 거리 조정
        },
      },
    ],
  });

  let tooltipContent = ''; // 툴팁에 표시할 내용
  let tooltipVisible = false; // 툴팁 표시 여부
  let virtualRef; // 가상 참조 요소

  async function initializeData() {
    if (selectedPatient && patientData[selectedPatient]) {
      const data = patientData[selectedPatient];
      new_drug_exposure_date = data.map(row => row.new_drug_exposure_date || row.measurement_date);
      days = data.map(row => Number(row.day_num) || 1);
      day_num = Array.from(new Set(days));
      drug_concept_id = data.map(row => row.drug_concept_id || 0);
      drug_dose = data.map(row => row.drug_name_dose || '');
      hepato_flag = data.map(row => row.hepato_flag || 0);
      uniq_id = Array.from(new Set(drug_concept_id));
      drug_name = data.map(row => row.drug_name || '');
      ICI_lasting = data.map(row => row.ICI_lasting || 0);
      measurement_date = data.map(row => row.measurement_date || 0);
      grade = data.map(row => row.grade || "-1");

      ICI_lasting_end = (data.map(row => row.ICI_lasting).filter(value => value !== null));
      ICI_lasting_end = ICI_lasting_end[ICI_lasting_end.length - 1];
      drug_exposure_date_end = new_drug_exposure_date[new_drug_exposure_date.length - 1];
      firstDate = new Date(new_drug_exposure_date[0]);
      lastDate = new Date(Math.max(new Date(ICI_lasting_end), new Date(drug_exposure_date_end)));
      day = Math.ceil((lastDate - firstDate) / (1000 * 60 * 60 * 24)) + 1;

      return { data };
    }
    return null;
  }

  // hepato_flag 기반으로 독성(toxic) 및 안전(safe) 약물 분류
  function classifyDrugs() {
    const toxicNameSet = new Set();
    const safeNameSet = new Set();
    const toxicIdSet = new Set();
    const safeIdSet = new Set();

    for (let i = 0; i < drug_concept_id.length; i++) {
      const drugName = (drug_name[i] || '').toLowerCase();
      const drugId = drug_concept_id[i] || 0;
      if (!drugName) continue;

      const isICI = ICI.some(ici => ici.toLowerCase() === drugName);
      if (isICI) continue;

      if (String(hepato_flag[i]) === '1') {
        toxicNameSet.add(drugName);
        toxicIdSet.add(drugId);
      } else {
        safeNameSet.add(drugName);
        safeIdSet.add(drugId);
      }
    }

    toxic = Array.from(toxicNameSet);
    toxic_id = Array.from(toxicIdSet);
    safe = Array.from(safeNameSet);
    safe_id = Array.from(safeIdSet).filter(id => id !== "0" && id !== 0);

    // Build toxicIndexMap: drug_concept_id -> index in toxic array
    toxicIndexMap = new Map();
    for (let i = 0; i < drug_concept_id.length; i++) {
      if (String(hepato_flag[i]) === '1') {
        const drugName = (drug_name[i] || '').toLowerCase();
        const idx = toxic.indexOf(drugName);
        if (idx >= 0) {
          toxicIndexMap.set(drug_concept_id[i] || 0, idx);
        }
      }
    }
  }


  function draw() {
    if (canvas && canvas.getContext) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const spacingX = 2;
      const spacingY = 1;
      const boxWidth = 5;
      const boxHeight = 14;
      const gradeHeight = 25;
      const grade_start = 100;
      const ICI_start = grade_start + gradeHeight + 12;
      const ratio_start = ICI_start + ICI.length * (boxHeight + spacingY) + 12;
      const toxic_start = ratio_start + 62;
      const safe_start = toxic.length * (boxHeight + spacingY) + toxic_start + 20;

      function calculateDailyRatio(dayIndex) {
        const normalize = s => String(s ?? '').toLowerCase().trim();
        const toxIdSet    = new Set((toxic_id || []).map(String));
        const toxNameSet  = new Set((toxic    || []).map(n => normalize(n)));
        const safeIdSet   = new Set((safe_id  || []).map(String));
        const safeNameSet = new Set((safe     || []).map(n => normalize(n)));
        const HAS_SAFE    = (safeIdSet.size > 0 || safeNameSet.size > 0);

        const seenTox  = new Set();
        const seenSafe = new Set();

        for (let i = 0; i < drug_concept_id.length; i++) {
          if (days[i] !== dayIndex) continue;

          const name = normalize(drug_name[i]);
          if (!name || name === 'unknown') continue; // unknown 제외

          const idStr = String(drug_concept_id[i] ?? '');
          const isToxic = toxNameSet.has(name) || toxIdSet.has(idStr);
          const isSafe  = safeNameSet.has(name) || safeIdSet.has(idStr);

          if (isToxic) seenTox.add(name);
          else if (HAS_SAFE ? isSafe : true) seenSafe.add(name);
          // else unknown → 제외
        }

        const toxicCount = seenTox.size;
        const totalCount = toxicCount + seenSafe.size; // unknown 제외
        return { toxicCount, totalCount };
      }


      function calculateCumulative7DayRatio(dayIndex) {
        const normalize = s => String(s ?? '').toLowerCase().trim();
        const toxIdSet    = new Set((toxic_id || []).map(String));
        const toxNameSet  = new Set((toxic    || []).map(n => normalize(n)));
        const safeIdSet   = new Set((safe_id  || []).map(String));
        const safeNameSet = new Set((safe     || []).map(n => normalize(n)));
        const HAS_SAFE    = (safeIdSet.size > 0 || safeNameSet.size > 0);

        const startDay = Math.max(1, dayIndex - 6);
        let toxSum = 0, totalSum = 0;

        for (let d = startDay; d <= dayIndex; d++) {
          const seenTox  = new Set();
          const seenSafe = new Set();

          for (let i = 0; i < drug_concept_id.length; i++) {
            if (days[i] !== d) continue;

            const name = normalize(drug_name[i]);
            if (!name || name === 'unknown') continue; // unknown 제외

            const idStr = String(drug_concept_id[i] ?? '');
            const isToxic = toxNameSet.has(name) || toxIdSet.has(idStr);
            const isSafe  = safeNameSet.has(name) || safeIdSet.has(idStr);

            if (isToxic) seenTox.add(name);
            else if (HAS_SAFE ? isSafe : true) seenSafe.add(name);
          }

          toxSum   += seenTox.size;
          totalSum += seenTox.size + seenSafe.size; // unknown 제외
        }

        return { toxicCount: toxSum, totalCount: totalSum };
      }


      // 비율 차트 그리기 함수 (전역으로 이동)
      function drawRatioChart() {
        const normalize = s => String(s ?? '').toLowerCase().trim();

        // 기준 Set
        const toxIdSet    = new Set((toxic_id || []).map(String));
        const toxNameSet  = new Set((toxic    || []).map(n => normalize(n)));
        const safeIdSet   = new Set((safe_id  || []).map(String));
        const safeNameSet = new Set((safe     || []).map(n => normalize(n)));
        const HAS_SAFE    = (safeIdSet.size > 0 || safeNameSet.size > 0);

        // 날짜별 고유 이름 Set
        const dailyTox = Array.from({ length: day }, () => new Set());
        const dailySafe = Array.from({ length: day }, () => new Set());
        const dailyUnknown = Array.from({ length: day }, () => new Set()); // 디버깅용

        for (let i = 0; i < drug_concept_id.length; i++) {
          const d0 = (days[i] ?? 0) - 1;
          if (d0 < 0 || d0 >= day) continue;

          const name = normalize(drug_name[i]);
          if (!name || name === 'unknown') {
            // unknown 이름은 분모 제외 (디버깅만 기록)
            dailyUnknown[d0].add(name || 'unknown');
            continue;
          }

          const idStr = String(drug_concept_id[i] ?? '');
          const isToxic = toxNameSet.has(name) || toxIdSet.has(idStr);
          const isSafe  = safeNameSet.has(name) || safeIdSet.has(idStr);

          if (isToxic) {
            dailyTox[d0].add(name);
          } else if (HAS_SAFE ? isSafe : true) {
            // 안전 리스트가 있으면 그 안에 있을 때만 safe,
            // 없으면 "독성이 아닌 것"을 safe로 처리
            dailySafe[d0].add(name);
          } else {
            dailyUnknown[d0].add(name); // 디버깅용, 계산엔 미포함
          }
        }

        // 비율 그리기 (분모 = 독성+안전, unknown 제외)
        for (let i = 0; i < day; i++) {
          const toxCount  = dailyTox[i].size;
          const safeCount = dailySafe[i].size;
          const total     = toxCount + safeCount; // unknown 제외

          
          // console.log(`[Day ${i+1}] tox=${toxCount}, safe=${safeCount}, unknown=${dailyUnknown[i].size}, total(used)=${total}`);

          if (total === 0) continue;

          const ratioSafe  = safeCount / total;
          const ratioToxic = toxCount  / total;

          const x = dynamicMarginRight + i * (boxWidth + spacingX);
          const safeY = ratio_start + 50 - ratioSafe * 50;

          ctx.fillStyle = "#4CAF50";
          ctx.fillRect(x, safeY, boxWidth, ratioSafe * 50);

          ctx.fillStyle = "#1E88E5";
          ctx.fillRect(x, ratio_start, boxWidth, ratioToxic * 50);
        }
      }


      function colorBoxes() {
        const safeBoxesMap = new Map();

        // 비율 차트 먼저 그리기
        drawRatioChart();

        // 독성 박스
        const toxicBoxesMap = new Map();
        for (let i = 0; i < drug_concept_id.length; i++) {
          const drug_id = drug_concept_id[i];
          const toxicIndex = toxicIndexMap.get(drug_id);
          const dateIndex = days[i];
          const drugDose = drug_dose[i] || "Unknown dose";

          if (toxic_id.includes(drug_id)) {
            const x = dynamicMarginRight + (dateIndex - 1) * (boxWidth + spacingX);
            const y = toxic_start + toxicIndex * (boxHeight + spacingY);
            ctx.fillStyle = "#1E88E5";
            ctx.fillRect(x, y, boxWidth, boxHeight);

            const key = `${drug_id}-${dateIndex}`;
            if (!toxicBoxesMap.has(key)) {
              toxicBoxesMap.set(key, { x, y, width: boxWidth, height: boxHeight, drug_id, dateIndex, doses: [] });
            }
            toxicBoxesMap.get(key).doses.push(drugDose);
          }
        }
        const toxicBoxes = Array.from(toxicBoxesMap.values());

        // 안전 박스
        for (let i = 0; i < drug_concept_id.length; i++) {
          const drugName = drug_name[i].toLowerCase();
          const drugDose = drug_dose[i] || "Unknown dose";
          const dateIndex = days[i];

          if (safe.includes(drugName)) {
            const x = dynamicMarginRight + (dateIndex - 1) * (boxWidth + spacingX);
            const y = safe_start + safe.indexOf(drugName) * (boxHeight + spacingY);
            ctx.fillStyle = "#4CAF50";
            ctx.fillRect(x, y, boxWidth, boxHeight);

            const key = `${drugName}-${dateIndex}`;
            if (!safeBoxesMap.has(key)) {
              safeBoxesMap.set(key, { x, y, width: boxWidth, height: boxHeight, drugName, dateIndex, doses: [] });
            }
            safeBoxesMap.get(key).doses.push(drugDose);
          }
        }

        const safeBoxes = Array.from(safeBoxesMap.values());

        // grade 박스 빌드 (약물 박스와 동일한 방식)
        const gradeBoxes = [];
        const gradeColors = {"0": "#A0A0A0", "1": "#FCBEA5", "2": "#FC9575", "3": "#EF3B2C", "4": "#CA171C"};
        for (let i = 0; i < grade.length; i++) {
          const g = grade[i];
          const d = days[i];
          if (g !== "-1" && g !== null && g !== undefined) {
            const x = dynamicMarginRight + (d - 1) * (boxWidth + spacingX);
            const color = gradeColors[String(g)] || '#A0A0A0';
            gradeBoxes.push({ x, y: grade_start, width: boxWidth, height: gradeHeight, grade: g, color });
          }
        }

        canvas.addEventListener("mousemove", function (e) {
          const rect = canvas.getBoundingClientRect();
          const mouseX = e.clientX - rect.left;
          const mouseY = e.clientY - rect.top;

          // 툴팁 초기화
          tooltipVisible = false;
          tooltipContent = '';

          // grade 박스 확인
          for (const box of gradeBoxes) {
            if (
              mouseX >= box.x &&
              mouseX <= box.x + box.width &&
              mouseY >= box.y &&
              mouseY <= box.y + box.height
            ) {
              tooltipContent = `Grade ${box.grade}`;
              tooltipVisible = true;
              virtualRef = {
                getBoundingClientRect: () => ({
                  width: 0, height: 0,
                  top: e.clientY, right: e.clientX,
                  bottom: e.clientY, left: e.clientX,
                }),
              };
              popperRef(virtualRef);
              break;
            }
          }

          // 비율 차트 영역 확인 (ratio_start부터 ratio_start + 50까지)
          if (mouseY >= ratio_start && mouseY <= ratio_start + 50) {
            const dayIndex = Math.floor((mouseX - dynamicMarginRight) / (boxWidth + spacingX)) + 1;
            if (dayIndex >= 1 && dayIndex <= day) {
              const dailyRatio = calculateDailyRatio(dayIndex);
              const cumulativeRatio = calculateCumulative7DayRatio(dayIndex);
              
              tooltipContent = `Daily: ${dailyRatio.toxicCount}/${dailyRatio.totalCount}, Cu_Daily: ${cumulativeRatio.toxicCount}/${cumulativeRatio.totalCount}`;
              tooltipVisible = true;
              virtualRef = {
                getBoundingClientRect: () => ({
                  width: 0,
                  height: 0,
                  top: e.clientY,
                  right: e.clientX,
                  bottom: e.clientY,
                  left: e.clientX,
                }),
              };
              popperRef(virtualRef);
              return; // 비율 차트에서 호버되면 다른 체크는 하지 않음
            }
          }

          // 독성 박스 확인
          for (const box of toxicBoxes) {
            if (
              mouseX >= box.x &&
              mouseX <= box.x + box.width &&
              mouseY >= box.y &&
              mouseY <= box.y + box.height
            ) {
              const dosesString = box.doses.join(", ");
              tooltipContent = dosesString;
              tooltipVisible = true;
              virtualRef = {
                getBoundingClientRect: () => ({
                  width: 0,
                  height: 0,
                  top: e.clientY,
                  right: e.clientX,
                  bottom: e.clientY,
                  left: e.clientX,
                }),
              };
              popperRef(virtualRef);
              break;
            }
          }

          // 안전 박스 확인
          for (const box of safeBoxes) {
            if (
              mouseX >= box.x &&
              mouseX <= box.x + box.width &&
              mouseY >= box.y &&
              mouseY <= box.y + box.height
            ) {
              const dosesString = box.doses.join(", ");
              tooltipContent = dosesString;
              tooltipVisible = true;
              virtualRef = {
                getBoundingClientRect: () => ({
                  width: 0,
                  height: 0,
                  top: e.clientY,
                  right: e.clientX,
                  bottom: e.clientY,
                  left: e.clientX,
                }),
              };
              popperRef(virtualRef); // 가상 참조 요소 설정
              break;
            }
          }

          // 캔버스 다시 그리기 (툴팁을 제외한 부분)
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          
          // 비율 차트 다시 그리기
          drawRatioChart();
          
          // 박스들 다시 그리기
          for (const box of gradeBoxes) {
            ctx.fillStyle = box.color;
            ctx.fillRect(box.x, box.y, box.width, box.height);
          }
          for (const box of toxicBoxes) {
            ctx.fillStyle = "#1E88E5";
            ctx.fillRect(box.x, box.y, box.width, box.height);
          }
          for (const box of safeBoxes) {
            ctx.fillStyle = "#4CAF50";
            ctx.fillRect(box.x, box.y, box.width, box.height);
          }
        });

        canvas.addEventListener("mouseleave", () => {
          tooltipVisible = false; // 캔버스 밖으로 나가면 툴팁 숨김
        });
      }

      colorBoxes();
    }
  }

  let canvas;

  $: if (isDataInitialized) {
    adjustCanvasWidth();
    adjustCanvasHeight();
    draw();
  }

  // Re-adjust and redraw when minWidth or dynamicMarginRight changes from DrugChart
  $: if (isDataInitialized && (minWidth || dynamicMarginRight)) {
    adjustCanvasWidth();
    adjustCanvasHeight();
    draw();
  }

  $: {
    if (selectedPatient && patientData) {
      isDataInitialized = false;
      initializeData().then(result => {
        if (result) {
          classifyDrugs();
          isDataInitialized = true;
        }
      });
    }
  }

  function adjustCanvasWidth() {
    const boxWidth = 5;
    const spacingX = 2;
    const newWidth = Math.max(minWidth, 33 + day * (boxWidth + spacingX) + dynamicMarginRight);
    canvas.width = newWidth;
    canvas.style.width = `${newWidth}px`;
  }

  function adjustCanvasHeight() {
    const boxHeight = 14;
    const spacingY = 1;
    const newHeight = 250 + (toxic.length + safe.length + ICI.length) * (boxHeight + spacingY) + 50;
    canvas.height = newHeight;
    canvas.style.height = `${newHeight}px`;
  }
</script>

<canvas bind:this={canvas} style="border:1px solid #000000;"></canvas>

{#if tooltipVisible}
  <div use:popperContent class="tooltip">
    {tooltipContent}
  </div>
{/if}

<style>
  .tooltip {
    background: rgba(0, 0, 0, 0.8);
    color: rgb(255, 255, 255);
    padding: 5px 10px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    pointer-events: none;
    position: absolute;
    z-index: 10;
  }
</style>