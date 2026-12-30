/**
 * 환자 기록에서 AI 프롬프트에 들어가는 "사실"(ICI 노출 기간, 등급 변화, 독성 약물 기간 등)을 계산한다.
 *
 * 화면 코드(DrugChart.svelte와, 2026-12-29에 제거한 Naranjo/WHO-UMC 설문 컴포넌트)에 섞여 있던 계산을 그대로 옮긴
 * 순수 함수 모음이다. 브라우저 없이도(평가 스크립트 등) 같은 결과를 낸다.
 * 동작을 바꾸지 않기 위해 원래 코드의 판정 방식(5일 병합, 문자열 day_num 등)을 그대로 유지한다.
 */

// ICI 약물 목록 (대소문자 무시)
export const ICI_LIST = ["Atezolizumab", "Nivolumab", "Pembrolizumab", "Ipilimumab"];

/**
 * hepato_flag 기반으로 독성(toxic) 및 안전(safe) 약물 분류 (원래 DrugChart.classifyDrugs)
 * @param {Array<object>} data 환자 한 명의 행들
 */
export function classifyDrugs(data) {
  const toxicNameSet = new Set();
  const safeNameSet = new Set();
  const toxicIdSet = new Set();
  const safeIdSet = new Set();

  data.forEach(row => {
    const drugName = (row.drug_name || '').toLowerCase();
    const drugId = row.drug_concept_id || 0;
    if (!drugName) return;

    const isICI = ICI_LIST.some(ici => ici.toLowerCase() === drugName);
    if (isICI) return;

    if (String(row.hepato_flag) === '1') {
      toxicNameSet.add(drugName);
      toxicIdSet.add(drugId);
    } else {
      safeNameSet.add(drugName);
      safeIdSet.add(drugId);
    }
  });

  const toxic = Array.from(toxicNameSet);
  const toxicIds = Array.from(toxicIdSet);
  const safe = Array.from(safeNameSet);
  const safeIds = Array.from(safeIdSet).filter(id => id !== "0" && id !== 0);

  // drug_concept_id -> toxic 배열의 인덱스
  const toxicIndexMap = new Map();
  data.forEach(row => {
    if (String(row.hepato_flag) === '1') {
      const drugName = (row.drug_name || '').toLowerCase();
      const idx = toxic.indexOf(drugName);
      if (idx >= 0) {
        toxicIndexMap.set(row.drug_concept_id || 0, idx);
      }
    }
  });

  // drug_concept_id -> 성분명
  const toxicIdToIngredient = {};
  for (const [id, index] of toxicIndexMap) {
    toxicIdToIngredient[String(id)] = toxic[index];
  }

  return { toxic, toxicIds, safe, safeIds, toxicIdToIngredient, toxicIndexMap };
}

/**
 * 차트에서 계산하던 값: 전체 일수, ICI 노출 기간, 등급 변화 (원래 DrugChart.initializeData + colorICI)
 * @param {Array<object>} data 환자 한 명의 행들
 */
export function computeChartFacts(data) {
  const newDrugExposureDates = data.map(row => row.new_drug_exposure_date || row.measurement_date);
  const days = data.map(row => Number(row.day_num) || 1);  // day_num이 1부터 시작한다고 가정
  const drugNames = data.map(row => row.drug_name || '');
  const ICI_lasting = data.map(row => row.ICI_lasting || 0);
  const grades = data.map(row => row.grade || "-1");
  const diagnosisGroup = data[0]?.diagnosis_group || 'Unknown diagnosis';

  const ICI_values = data.map(row => row.ICI_lasting).filter(value => value != null);
  const ICI_lasting_end = ICI_values.length ? ICI_values[ICI_values.length - 1] : null;
  const drugExposureDateEnd = newDrugExposureDates[newDrugExposureDates.length - 1];
  const firstDate = new Date(newDrugExposureDates[0]);
  const lastDate = new Date(Math.max(new Date(ICI_lasting_end), new Date(drugExposureDateEnd)));
  const totalDays = Math.ceil((lastDate - firstDate) / (1000 * 60 * 60 * 24)) + 1;

  // ICI 노출 기간 추적: { drugName: [{ start, end, startDate, endDate }] }
  const iciExposureData = {};
  const iciDrugsList = [];

  ICI_lasting.forEach((duration, i) => {
    const exposureDate = newDrugExposureDates[i];
    const ICI_drug = drugNames[i];
    if (duration != 0) {
      const durationDate = new Date(duration);
      const exposure = new Date(exposureDate);
      const index = ICI_LIST.findIndex(drug => drug.toLowerCase() === ICI_drug.toLowerCase());
      if (index >= 0) {
        const drugDuration = Math.ceil((durationDate - exposure) / (1000 * 60 * 60 * 24)) + 1;
        const dayIndex = days[i] - 1;

        const drugNameNormalized = ICI_LIST[index];
        if (!iciDrugsList.includes(drugNameNormalized)) {
          iciDrugsList.push(drugNameNormalized);
        }

        if (!iciExposureData[drugNameNormalized]) {
          iciExposureData[drugNameNormalized] = [];
        }

        const startDay = dayIndex + 1;  // 1-based day로 되돌림
        const endDay = startDay + drugDuration - 1;

        // 기존 기간과 겹치거나 5일 이내면 병합, 아니면 새 기간(rechallenge)
        const existingPeriods = iciExposureData[drugNameNormalized];
        let merged = false;

        for (let p = 0; p < existingPeriods.length; p++) {
          const period = existingPeriods[p];
          if (startDay <= period.end + 5 && endDay >= period.start - 5) {
            period.start = Math.min(period.start, startDay);
            period.end = Math.max(period.end, endDay);
            period.startDate = startDay < period.start ? exposureDate : period.startDate;
            period.endDate = endDay > period.end ? durationDate.toISOString().split('T')[0] : period.endDate;
            merged = true;
            break;
          }
        }

        if (!merged) {
          existingPeriods.push({
            start: startDay,
            end: endDay,
            startDate: exposureDate,
            endDate: durationDate.toISOString().split('T')[0]
          });
        }
      }
    }
  });

  Object.keys(iciExposureData).forEach(drug => {
    iciExposureData[drug].sort((a, b) => a.start - b.start);
  });

  // 등급 변화
  const gradeMap = new Map();
  grades.forEach((gradeVal, i) => {
    const dayIndex = days[i];
    if (gradeVal !== "-1" && gradeVal !== null && gradeVal !== undefined) {
      gradeMap.set(dayIndex, gradeVal);
    }
  });

  // 모든 등급 데이터 (중복 제거 안 함) - Q3 window 확인에 필요
  const allGradeData = Array.from(gradeMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([day, grade]) => ({ day, grade }));

  // 연속된 같은 등급은 제거
  const gradeChanges = [];
  let lastGrade = null;
  allGradeData.forEach(({ day, grade }) => {
    if (grade !== lastGrade) {
      gradeChanges.push({ day, grade });
      lastGrade = grade;
    }
  });

  return {
    totalDays: totalDays,
    firstDate: firstDate ? firstDate.toISOString().split('T')[0] : null,
    lastDate: lastDate ? lastDate.toISOString().split('T')[0] : null,
    iciExposurePeriods: iciExposureData,
    gradeChanges: gradeChanges,
    allGradeData: allGradeData,
    iciDrugs: iciDrugsList,
    diagnosisGroup: diagnosisGroup
  };
}

/** Fallback: 차트 값이 없을 때 기록에서 등급 변화를 직접 추출 (원래 Naranjo 설문 컴포넌트에 있었음) */
function extractGradeChanges(records) {
  const gradeTimeline = [];
  records.forEach(r => {
    const grade = r.grade;
    if (grade !== null && grade !== undefined && grade !== "-1") {
      gradeTimeline.push({ day: r.day_num || 0, grade: grade });
    }
  });

  gradeTimeline.sort((a, b) => a.day - b.day);

  const gradeChanges = [];
  let lastGrade = null;
  gradeTimeline.forEach(g => {
    if (g.grade !== lastGrade) {
      gradeChanges.push(g);
      lastGrade = g.grade;
    }
  });

  return gradeChanges;
}

/** Fallback: 차트 값이 없을 때 기록에서 ICI 노출 기간을 직접 계산 (원래 Naranjo 설문 컴포넌트에 있었음) */
function computeICIExposurePeriods(records) {
  const iciExposureDays = {};

  records.forEach(r => {
    const dayNum = r.day_num || 0;
    const drugName = r.drug_name;
    const isICI = !!r.ICI_lasting;

    if (isICI && drugName) {
      if (!iciExposureDays[drugName]) {
        iciExposureDays[drugName] = [];
      }
      if (!iciExposureDays[drugName].includes(dayNum)) {
        iciExposureDays[drugName].push(dayNum);
      }
    }
  });

  const iciExposurePeriods = {};
  Object.entries(iciExposureDays).forEach(([drugName, days]) => {
    days.sort((a, b) => a - b);
    const periods = [];
    let periodStart = days[0];
    let periodEnd = days[0];

    for (let i = 1; i < days.length; i++) {
      if (days[i] - periodEnd > 5) {
        periods.push({ start: periodStart, end: periodEnd });
        periodStart = days[i];
      }
      periodEnd = days[i];
    }
    periods.push({ start: periodStart, end: periodEnd });
    iciExposurePeriods[drugName] = periods;
  });

  return iciExposurePeriods;
}

/**
 * AI에 보낼 환자 데이터를 만든다 (원래 Naranjo/WHO-UMC 설문 컴포넌트의 requestAIReasoning 앞부분).
 * 웹툴은 더 이상 쓰지 않고, eval/의 LLM 실험 스크립트가 쓴다.
 *
 * @param {Array<object>} records 환자 한 명의 행들
 * @param {object} chartData computeChartFacts() 결과
 * @param {object} classification classifyDrugs() 결과
 * @param {'naranjo'|'whoUmc'} variant 두 설문은 AI에 넘기는 필드와 fallback이 조금 달라서 구분한다
 */
export function buildAiPatientData(records, chartData, classification, variant) {
  const isNaranjo = variant === 'naranjo';

  const iciDrugs = chartData.iciDrugs && chartData.iciDrugs.length > 0
    ? chartData.iciDrugs
    : [...new Set(records.filter(r => r.ICI_lasting).map(r => r.drug_name).filter(Boolean))];

  const gradeChanges = chartData.gradeChanges && chartData.gradeChanges.length > 0
    ? chartData.gradeChanges
    : (isNaranjo ? extractGradeChanges(records) : []);

  const allGradeData = chartData.allGradeData || [];

  const iciExposurePeriods = chartData.iciExposurePeriods && Object.keys(chartData.iciExposurePeriods).length > 0
    ? chartData.iciExposurePeriods
    : (isNaranjo ? computeICIExposurePeriods(records) : {});

  const totalDays = chartData.totalDays || Math.max(...records.map(r => r.day_num || 0));

  const toxicDrugs = classification.toxic || [];
  const safeDrugSet = new Set(classification.safe || []);
  const toxicIdToIngredient = classification.toxicIdToIngredient || {};

  // drug_concept_id 매칭으로 독성 약물의 개별 노출 기간 계산
  const toxicDaysMap = {};
  records.forEach(r => {
    if (r.day_num == null) return;
    const ingredient = toxicIdToIngredient[String(r.drug_concept_id)];
    if (ingredient) {
      if (!toxicDaysMap[ingredient]) toxicDaysMap[ingredient] = [];
      toxicDaysMap[ingredient].push(r.day_num);
    }
  });

  const toxicExposurePeriods = {};
  for (const [drugName, days] of Object.entries(toxicDaysMap)) {
    const uniqueDays = [...new Set(days)].sort((a, b) => a - b);
    const periods = [];
    let periodStart = uniqueDays[0];
    let periodEnd = uniqueDays[0];
    for (let i = 1; i < uniqueDays.length; i++) {
      if (uniqueDays[i] - periodEnd <= 1) {
        periodEnd = uniqueDays[i];
      } else {
        periods.push({ start: periodStart, end: periodEnd });
        periodStart = uniqueDays[i];
        periodEnd = uniqueDays[i];
      }
    }
    periods.push({ start: periodStart, end: periodEnd });
    toxicExposurePeriods[drugName] = periods;
  }

  // ICI 개별 투여일로 iciExposurePeriods를 쪼갠다
  const iciDoseDays = {};
  records.forEach(r => {
    if (r.ICI_lasting && r.drug_name && r.day_num != null) {
      const name = r.drug_name;
      if (!iciDoseDays[name]) iciDoseDays[name] = new Set();
      iciDoseDays[name].add(Number(r.day_num));
    }
  });
  Object.keys(iciDoseDays).forEach(drug => {
    iciDoseDays[drug] = [...iciDoseDays[drug]].sort((a, b) => a - b);
  });

  const iciDoseDaysLower = {};
  Object.keys(iciDoseDays).forEach(key => {
    iciDoseDaysLower[key.toLowerCase()] = iciDoseDays[key];
  });
  const splitIciExposurePeriods = {};
  for (const [drug, periods] of Object.entries(iciExposurePeriods)) {
    const doses = iciDoseDaysLower[drug.toLowerCase()];
    if (!doses || doses.length <= 1) {
      splitIciExposurePeriods[drug] = periods;
      continue;
    }
    const newPeriods = [];
    for (const period of periods) {
      const dosesInPeriod = doses.filter(d => d >= period.start && d <= period.end);
      if (dosesInPeriod.length <= 1) {
        newPeriods.push(period);
        continue;
      }
      for (let i = 0; i < dosesInPeriod.length; i++) {
        const subStart = dosesInPeriod[i];
        const subEnd = (i + 1 < dosesInPeriod.length) ? dosesInPeriod[i + 1] - 1 : period.end;
        newPeriods.push({ start: subStart, end: subEnd });
      }
    }
    splitIciExposurePeriods[drug] = newPeriods;
  }

  if (!isNaranjo) {
    return {
      iciDrugs,
      toxicDrugs,
      totalDays,
      iciExposurePeriods: splitIciExposurePeriods,
      toxicExposurePeriods,
      gradeChanges,
      allGradeData
    };
  }

  // 아래는 Naranjo만 AI에 넘기는 값
  const allDrugs = [...new Set(records.map(r => r.drug_name).filter(Boolean))];

  const grades = [...new Set(
    records
      .map(r => r.grade)
      .filter(g => g !== null && g !== undefined && g !== "-1")
  )];

  const drugTimeline = {};
  records.forEach(r => {
    const dayNum = r.day_num || 0;
    const drugName = r.drug_name;
    const isICI = !!r.ICI_lasting;

    if (drugName) {
      if (!drugTimeline[drugName]) {
        drugTimeline[drugName] = { startDay: dayNum, endDay: dayNum, isICI: isICI };
      } else {
        drugTimeline[drugName].endDay = Math.max(drugTimeline[drugName].endDay, dayNum);
        drugTimeline[drugName].startDay = Math.min(drugTimeline[drugName].startDay, dayNum);
      }
    }
  });

  // ICI와 toxic에 해당하는 약물만 포함 (safe 제외)
  const relevantDrugs = allDrugs.filter(d => !safeDrugSet.has(d));
  const relevantDrugTimeline = {};
  for (const [drug, timeline] of Object.entries(drugTimeline)) {
    if (!safeDrugSet.has(drug)) {
      relevantDrugTimeline[drug] = timeline;
    }
  }

  return {
    drugs: relevantDrugs,
    iciDrugs: iciDrugs,
    toxicDrugs: toxicDrugs,
    grades: grades,
    totalDays: totalDays,
    drugTimeline: relevantDrugTimeline,
    iciExposurePeriods: splitIciExposurePeriods,
    toxicExposurePeriods: toxicExposurePeriods,
    gradeChanges: gradeChanges,
    allGradeData: allGradeData
  };
}
