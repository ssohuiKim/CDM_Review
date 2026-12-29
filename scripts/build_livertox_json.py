#!/usr/bin/env python3
"""NIH LiverTox 마스터 리스트(xlsx)를 비교용 JSON으로 변환한다.

마스터 리스트 받는 곳 (웹페이지는 reCAPTCHA로 막혀 있어 FTP 배포본을 쓴다):
  https://ftp.ncbi.nlm.nih.gov/pub/litarch/29/31/livertox_NBK547852.tar.gz
  압축 안의 livertox_NBK547852/masterlist*.xlsx

사용법:
  python3 scripts/build_livertox_json.py <masterlist.xlsx> [출력.json]

출력 기본값은 frontend/static/livertox_grades.json. 별칭은 scripts/livertox_aliases.json의 applied만 쓴다.
표준 라이브러리만 사용한다.
"""
import collections
import datetime
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
NS = {'m': M}

# 위험도 순서 (앞쪽이 높음). X는 "알 수 없음"이라 순위에 넣지 않는다.
RISK_ORDER = ['A', 'B', 'C', 'D', 'E*', 'E']
SCORE_RE = re.compile(r'^(A|B|C|D|E\*?|X)\s*(\[HD\])?$')


def read_rows(path):
    z = zipfile.ZipFile(path)
    ss = []
    for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si', NS):
        ss.append(''.join(t.text or '' for t in si.iter('{%s}t' % M)))
    root = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
    rows = []
    for r in root.find('m:sheetData', NS).findall('m:row', NS):
        d = {}
        for c in r.findall('m:c', NS):
            col = ''.join(ch for ch in c.get('r') if ch.isalpha())
            v = c.find('m:v', NS)
            if v is not None:
                d[col] = ss[int(v.text)] if c.get('t') == 's' else v.text
        rows.append(d)
    return rows


def norm(name):
    return re.sub(r'\s+', ' ', name.strip().lower())


def split_score(raw):
    m = SCORE_RE.match(raw.strip())
    if not m:
        return None
    return m.group(1), bool(m.group(2))


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    master = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / 'frontend/static/livertox_grades.json'
    aliases_file = json.load(open(HERE / 'livertox_aliases.json', encoding='utf-8'))

    rows = read_rows(master)
    updated = (rows[0].get('D') or '').replace('Last Update:', '').strip()

    by_name = collections.defaultdict(list)
    skipped = 0
    for r in rows[2:]:
        if not r.get('B') or not r.get('D'):
            continue
        sc = split_score(r['D'])
        if not sc:
            skipped += 1
            continue
        by_name[norm(r['B'])].append((r, sc))

    drugs = {}
    for name, items in by_name.items():
        # 중복이면 In LiverTox=1인 행을 우선
        items.sort(key=lambda it: 0 if it[0].get('H') == '1' else 1)
        r, (grade, hd) = items[0]
        drugs[name] = {
            'grade': grade,
            'high_dose': hd,
            'raw_score': r['D'].strip(),
            'in_livertox': r.get('H') == '1',
            'class': (r.get('I') or '').strip(),
        }

    # "diazepam, oral" / "diazepam, intravenous"처럼 경로별로 갈라진 항목은 이름만으로도 조회되게
    # 기본 이름 항목을 만든다. 등급이 갈리면 가장 위험한 쪽을 쓰고 grade_ambiguous로 표시한다.
    groups = collections.defaultdict(list)
    for name in drugs:
        if ',' in name:
            groups[name.split(',')[0].strip()].append(name)
    base_added = []
    for base, variants in groups.items():
        if base in drugs:
            continue
        graded = [drugs[v] for v in variants if drugs[v]['grade'] in RISK_ORDER] or [drugs[v] for v in variants]
        top = min(graded, key=lambda e: RISK_ORDER.index(e['grade']) if e['grade'] in RISK_ORDER else 99)
        entry = dict(top)
        entry['variants'] = sorted(variants)
        entry['grade_ambiguous'] = len({drugs[v]['grade'] for v in variants}) > 1
        drugs[base] = entry
        base_added.append(base)

    aliases = {}
    for alias, target in aliases_file['applied'].items():
        if target not in drugs:
            sys.exit(f'Alias target not in the master list: {alias} -> {target}')
        aliases[norm(alias)] = target

    result = {
        '_meta': {
            'source': 'NIH/NIDDK LiverTox master list, ' + master.name,
            'master_list_last_update': updated,
            'built_on': datetime.date.today().isoformat(),
            'grade_scale': {
                'A': 'well known', 'B': 'highly likely', 'C': 'probable', 'D': 'possible',
                'E': 'unlikely', 'E*': 'unproven but suspected', 'X': 'unknown',
            },
            'lookup': 'Lowercase the ingredient name and collapse whitespace, then look it up in drugs[name]. If missing, look up the name that aliases[name] points to. If both fail, the result is "Not in list".',
            'classification': {
                'main': {'hepatotoxic': ['A', 'B'], 'not': ['C', 'D', 'E', 'E*'], 'unknown': ['X', 'Not in list']},
                'sensitivity': {'hepatotoxic': ['A', 'B', 'C'], 'not': ['D', 'E', 'E*'], 'unknown': ['X', 'Not in list']},
            },
            'normalization': "grade is the original score without the '[HD]' suffix; high_dose is true if '[HD]' was present. For duplicate ingredients, rows with In LiverTox=1 are preferred. Route-specific entries (e.g. 'diazepam, oral') get an added base-name entry (see variants).",
            'drug_count': len(drugs),
            'route_base_entries_added': sorted(base_added),
            'decisions': aliases_file['decisions'],
            'pending_alias_review': aliases_file['pending_review'],
        },
        'drugs': dict(sorted(drugs.items())),
        'aliases': dict(sorted(aliases.items())),
    }
    out.write_text(json.dumps(result, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')

    counts = collections.Counter(e['grade'] for e in drugs.values())
    print(f'written {out}')
    print(f'drugs={len(drugs)} aliases={len(aliases)} skipped_rows={skipped} route_base_added={len(base_added)}')
    print('grades:', dict(counts.most_common()))


if __name__ == '__main__':
    main()
