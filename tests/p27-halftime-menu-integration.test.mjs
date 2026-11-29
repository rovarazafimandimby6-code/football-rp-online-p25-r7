import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const ui = await readFile(new URL('../src/ui.js', import.meta.url), 'utf8');

test('P27 mi-temps : le menu pause conserve le titre Mi-temps après son rendu', () => {
  const renderPauseActions = ui.match(/renderPauseActions\(section\) \{([\s\S]*?)\n  handlePauseAction/)?.[1] || '';
  assert.match(renderPauseActions, /this\.pauseMatch\?\.phase === 'halftime'/);
  assert.match(renderPauseActions, /this\.pauseMatch\.period === 3 \? 'Pause avant prolongations'/);
  assert.match(renderPauseActions, /this\.pauseMatch\.period === 4 \? 'Mi-temps des prolongations' : 'Mi-temps'/);
  assert.match(renderPauseActions, /: 'Match en pause'/);
});

test('P27 mi-temps : le bouton de reprise et le compte à rebours restent présents', () => {
  assert.match(ui, /button\('halftime-continue'/);
  assert.match(ui, /updatePauseCountdown\(seconds\)/);
  assert.match(ui, /Attente de l’autre équipe/);
});
