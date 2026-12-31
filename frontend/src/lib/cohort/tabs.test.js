import test from 'node:test';
import assert from 'node:assert/strict';
import { openTab, closeTab } from './tabs.js';

const s = (tabs, active) => ({ tabs, active });

test('탭: 환자를 고르면 새 탭이 뒤에 붙고, 이미 열린 환자는 그 탭으로 옮겨 간다', () => {
  assert.deepEqual(openTab(s([], null), 'A'), s(['A'], 'A'));
  assert.deepEqual(openTab(s(['A'], 'A'), 'B'), s(['A', 'B'], 'B'));
  assert.deepEqual(openTab(s(['A', 'B'], 'B'), 'A'), s(['A', 'B'], 'A'));
});

test('탭: 닫기 (보던 탭이면 오른쪽, 없으면 왼쪽 탭으로)', () => {
  assert.deepEqual(closeTab(s(['A', 'B', 'C'], 'B'), 'B'), s(['A', 'C'], 'C'));
  assert.deepEqual(closeTab(s(['A', 'B'], 'B'), 'B'), s(['A'], 'A'));
  assert.deepEqual(closeTab(s(['A', 'B'], 'A'), 'B'), s(['A'], 'A'));
  assert.deepEqual(closeTab(s(['A'], 'A'), 'A'), s([], null));
});
