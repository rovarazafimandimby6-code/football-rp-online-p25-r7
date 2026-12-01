import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {JsonCompetitionStore} from '../server/competition-store.js';

test('P27 store : expose le calendrier automatique alternant championnat et coupe',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'fpro-calendar-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'calendar-test',now:()=>1000});
  const snapshot=store.snapshot();
  const calendar=snapshot.alternatingCalendar;
  assert.equal(calendar.mode,'automatic-alternation');
  assert.equal(calendar.audit.ok,true,JSON.stringify(calendar.audit));
  assert.ok(calendar.order.length>0);
  assert.equal(calendar.order[0].competitionType,'league');
  assert.equal(calendar.order[1].competitionType,'cup');
  assert.ok(calendar.assignments.length>0);
  assert.equal(new Set(calendar.assignments.map(item=>item.fixtureId)).size,calendar.assignments.length);
 } finally {rmSync(directory,{recursive:true,force:true});}
});
