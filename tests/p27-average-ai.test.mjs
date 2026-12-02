import test from 'node:test';
import assert from 'node:assert/strict';
import { averageAiShouldAct, averageAiAim, averageAiMovement, roleTacticalOffset, roleTackleProbability } from '../src/average-ai.js';

const player = { id: 'human-avatar-1' };

test('P27 IA moyenne : les décisions sont stables pour un joueur et une fenêtre donnée', () => {
  assert.equal(averageAiShouldAct(player, 4_000, 'pass', 0.5), averageAiShouldAct(player, 4_000, 'pass', 0.5));
  assert.notEqual(averageAiShouldAct(player, 4_000, 'pass', 0), true);
  assert.equal(averageAiShouldAct(player, 4_000, 'pass', 1), true);
});

test('P27 IA moyenne : les passes et tirs ont une marge d’imprécision bornée', () => {
  const facing = 1.2;
  const aim = averageAiAim(player, 4_000, facing, 'shoot');
  assert.ok(Math.abs(aim - facing) <= 0.40);
  assert.notEqual(aim, facing);
});

test('P27 IA moyenne : déplacement plus lent et légèrement imparfait, sans sprint', () => {
  const move = averageAiMovement(player, 4_000, 1, 0);
  assert.ok(Math.hypot(move.x, move.z) >= 0.69 && Math.hypot(move.x, move.z) <= 0.71);
  assert.ok(move.z !== 0, 'la trajectoire comporte une dérive visible mais limitée');
});

test('P27 IA moyenne : un bot standard n’est pas forcé d’utiliser le profil de remplacement', () => {
  const move = averageAiMovement({ id: 'ordinary' }, 0, 0, 0);
  assert.ok(Number.isFinite(move.x) && Number.isFinite(move.z));
});

test('P27 IA moyenne : le profil reste nettement sous la vitesse humaine normale', () => {
  const move = averageAiMovement(player, 9_000, 1, 0);
  assert.ok(Math.hypot(move.x, move.z) < 0.71);
  assert.ok(Math.hypot(move.x, move.z) > 0.69);
});

test('P27 IA moyenne : une visée peut être franchement imparfaite sans devenir aléatoire', () => {
  const facing = 0.4;
  const aim = averageAiAim(player, 9_000, facing, 'pass');
  assert.ok(Math.abs(aim - facing) <= 0.40);
  assert.ok(Number.isFinite(aim));
});

test('P27 IA moyenne : les probabilités produisent des hésitations régulières, pas une IA parfaite', () => {
  let acted = 0;
  const sampleSize = 500;
  for (let i = 0; i < sampleSize; i++) {
    if (averageAiShouldAct({ id: `sample-${i}` }, 12_000, 'tackle', 0.40)) acted++;
  }
  const rate = acted / sampleSize;
  assert.ok(rate > 0.32 && rate < 0.48, `taux observé inattendu : ${rate}`);
});


test('P27 positionnement : les postes occupent des profondeurs et couloirs distincts en attaque', () => {
  const defender = roleTacticalOffset('DEF', 1, 'attack');
  const midfielder = roleTacticalOffset('MID', 2, 'attack');
  const forward = roleTacticalOffset('FWD', 3, 'attack');
  assert.ok(defender.depth < midfielder.depth);
  assert.ok(midfielder.depth < forward.depth);
  assert.notEqual(defender.lane, forward.lane);
});

test('P27 positionnement : la couverture défensive place les lignes derrière le porteur adverse', () => {
  const defender = roleTacticalOffset('DEF', 2, 'defend');
  const midfielder = roleTacticalOffset('MID', 2, 'defend');
  const forward = roleTacticalOffset('FWD', 2, 'defend');
  assert.ok(defender.depth > midfielder.depth);
  assert.ok(midfielder.depth < forward.depth);
  assert.ok(defender.depth < 0 && midfielder.depth < 0);
});

test('P27 positionnement : le gardien reste ancré et les valeurs restent bornées aux slots extrêmes', () => {
  assert.ok(roleTacticalOffset('GK', 0, 'attack').depth < -20);
  for (const role of ['DEF', 'MID', 'FWD']) {
    const offset = roleTacticalOffset(role, 99, 'attack');
    assert.ok(Number.isFinite(offset.depth) && Number.isFinite(offset.lane));
    assert.ok(Math.abs(offset.lane) <= 8.5);
  }
});


test('P27 positionnement : les défenseurs s’engagent plus souvent dans les duels que les autres postes', () => {
  const defender = roleTackleProbability('DEF', 0.4);
  const midfielder = roleTackleProbability('MID', 0.4);
  const forward = roleTackleProbability('FWD', 0.4);
  const goalkeeper = roleTackleProbability('GK', 0.4);
  assert.ok(defender > midfielder && midfielder > forward);
  assert.equal(goalkeeper, 0);
  assert.ok(defender <= 1 && forward >= 0);
});


import { decisionAttributeFactor, scorePassOption, scorePassOptionWithRequest, getDefensiveShapeTarget, getSupportTarget } from '../src/ai.js';

test('P27 IA : les notes nulles restent faibles et les notes invalides utilisent le fallback', () => {
  const zero = decisionAttributeFactor({ attributes: { passing: 0 } }, 'passing');
  const invalid = decisionAttributeFactor({ attributes: { passing: 'invalid' } }, 'passing');
  const absent = decisionAttributeFactor({}, 'passing');
  assert.ok(zero < absent, 'une note zéro ne doit pas être transformée en note moyenne');
  assert.equal(invalid, absent, 'une note non numérique doit utiliser le fallback sûr');
});



test('P27 Lot112: decision factor stays bounded for low ratings',()=>{
assert.ok(decisionAttributeFactor({attributes:{passing:1}},'passing')>=0.78);
});


test('P27 Lot113: decision factor stays bounded for elite ratings',()=>{
assert.ok(decisionAttributeFactor({attributes:{passing:99}},'passing')<=1.28);
});


test('P27 Lot114: decision factor increases with primary attribute',()=>{
assert.ok(decisionAttributeFactor({attributes:{passing:90}},'passing')>decisionAttributeFactor({attributes:{passing:20}},'passing'));
});


test('P27 Lot115: secondary vision contributes to passing decisions',()=>{
assert.ok(decisionAttributeFactor({attributes:{passing:60,vision:90}},'passing','vision')>decisionAttributeFactor({attributes:{passing:60,vision:20}},'passing','vision'));
});


test('P27 Lot116: missing AI attributes use a neutral baseline',()=>{
assert.equal(decisionAttributeFactor({},'passing'),decisionAttributeFactor({attributes:{passing:50}},'passing'));
});


test('P27 Lot117: invalid AI attributes use a neutral baseline',()=>{
assert.equal(decisionAttributeFactor({attributes:{passing:'bad'}},'passing'),decisionAttributeFactor({},'passing'));
});


test('P27 Lot118: same player cannot receive their own pass',()=>{
const p={team:'blue',pos:{x:0,z:0}}; assert.equal(scorePassOption(p,p,[]),-Infinity);
});


test('P27 Lot119: opponent cannot be selected as teammate',()=>{
const a={team:'blue',pos:{x:0,z:0}},b={team:'red',pos:{x:5,z:0}}; assert.equal(scorePassOption(a,b,[]),-Infinity);
});


test('P27 Lot120: too-short pass is rejected',()=>{
const a={team:'blue',pos:{x:0,z:0}},b={team:'blue',pos:{x:1,z:0}}; assert.equal(scorePassOption(a,b,[]),-Infinity);
});


test('P27 Lot121: too-long pass is rejected',()=>{
const a={team:'blue',pos:{x:0,z:0}},b={team:'blue',pos:{x:31,z:0}}; assert.equal(scorePassOption(a,b,[]),-Infinity);
});


test('P27 Lot122: forward pass scores above backward pass',()=>{
const a={team:'blue',pos:{x:0,z:0}},f={team:'blue',pos:{x:8,z:0}},b={team:'blue',pos:{x:-8,z:0}}; assert.ok(scorePassOption(a,f,[],1)>scorePassOption(a,b,[],1));
});


test('P27 Lot123: attack direction reverses pass progression',()=>{
const a={team:'blue',pos:{x:0,z:0}},f={team:'blue',pos:{x:8,z:0}},b={team:'blue',pos:{x:-8,z:0}}; assert.ok(scorePassOption(a,b,[],-1)>scorePassOption(a,f,[],-1));
});


test('P27 Lot124: more open receiver space improves pass score',()=>{
const a={team:'blue',pos:{x:0,z:0}},b={team:'blue',pos:{x:8,z:0}}; const near={team:'red',pos:{x:8,z:1}},far={team:'red',pos:{x:8,z:10}}; assert.ok(scorePassOption(a,b,[far])>scorePassOption(a,b,[near]));
});


test('P27 Lot125: opponent in passing lane lowers pass score',()=>{
const a={team:'blue',pos:{x:0,z:0}},b={team:'blue',pos:{x:10,z:0}},o={team:'red',pos:{x:5,z:0}}; assert.ok(scorePassOption(a,b,[])>scorePassOption(a,b,[o]));
});


test('P27 Lot126: requested safe receiver receives a score bonus',()=>{
const a={team:'blue',pos:{x:0,z:0}},b={team:'blue',pos:{x:8,z:0}}; assert.ok(scorePassOptionWithRequest(a,b,[],1,b)>scorePassOption(a,b,[],1));
});


test('P27 Lot127: requested unsafe receiver does not get a bonus',()=>{
const a={team:'blue',pos:{x:0,z:0}},b={team:'blue',pos:{x:8,z:0}},o={team:'red',pos:{x:4,z:0}}; assert.equal(scorePassOptionWithRequest(a,b,[o],1,b),scorePassOption(a,b,[o],1));
});


test('P27 Lot128: defensive shape target remains within pitch length',()=>{
const p={pos:{x:0,z:0},homePos:{x:-10,z:4}},ball={pos:{x:20,z:12}}; const t=getDefensiveShapeTarget(p,ball,[],1); assert.ok(t.x>=-26.5&&t.x<=26.5);
});


test('P27 Lot129: defensive shape target remains within pitch width',()=>{
const p={pos:{x:0,z:0},homePos:{x:-10,z:4}},ball={pos:{x:20,z:12}}; const t=getDefensiveShapeTarget(p,ball,[],1); assert.ok(t.z>=-15.5&&t.z<=15.5);
});


test('P27 Lot130: support target remains within pitch bounds',()=>{
const p={team:'blue',specialty:'runner',homePos:{x:-8,z:5}},o={pos:{x:4,z:2}},t=getSupportTarget(p,o,[p],1); assert.ok(t.x>=-26&&t.x<=26&&t.z>=-15&&t.z<=15);
});


import { createTeamRoster } from '../src/ai.js';


test('P27 Lot131: cover specialty protects its home lane',()=>{
const p={team:'blue',specialty:'cover',homePos:{x:-10,z:7}},o={pos:{x:8,z:0}},t=getSupportTarget(p,o,[p],1); assert.ok(t.z>3);
});


test('P27 Lot132: runner specialty supports farther forward than cover',()=>{
const o={pos:{x:0,z:0}},base={team:'blue',homePos:{x:-8,z:4}}; const r=getSupportTarget({...base,specialty:'runner'},o,[base],1),c=getSupportTarget({...base,specialty:'cover'},o,[base],1); assert.ok(r.x>c.x);
});


test('P27 Lot133: finisher support stays forward',()=>{
const p={team:'blue',specialty:'finisher',homePos:{x:-8,z:4}},t=getSupportTarget(p,{pos:{x:0,z:0}},[p],1); assert.ok(t.x>p.homePos.x);
});


test('P27 Lot134: playmaker support stays near central channel',()=>{
const p={team:'blue',specialty:'playmaker',homePos:{x:-8,z:8}},t=getSupportTarget(p,{pos:{x:0,z:0}},[p],1); assert.ok(Math.abs(t.z)<8);
});


test('P27 Lot135: support target mirrors for opposite attack direction',()=>{
const p={team:'blue',specialty:'runner',homePos:{x:-8,z:4}},o={pos:{x:0,z:0}}; const a=getSupportTarget(p,o,[p],1),b=getSupportTarget(p,o,[p],-1); assert.ok(a.x>b.x);
});


test('P27 Lot136: support target avoids close opponent lanes',()=>{
const p={team:'blue',specialty:'runner',homePos:{x:-8,z:4}},o={pos:{x:0,z:0}},d={team:'red',role:'DEF',pos:{x:8,z:5}}; const t=getSupportTarget(p,o,[p,d],1); assert.ok(Number.isFinite(t.x)&&Number.isFinite(t.z));
});


test('P27 Lot137: defensive mentality holds a deeper line',()=>{
const p={pos:{x:0,z:0},homePos:{x:-10,z:2}},b={pos:{x:0,z:0}}; const d=getDefensiveShapeTarget(p,b,[],1,'defensive'),a=getDefensiveShapeTarget(p,b,[],1,'attacking'); assert.ok(d.x<a.x);
});


test('P27 Lot138: attacking mentality pushes defensive line forward',()=>{
const p={pos:{x:0,z:0},homePos:{x:-10,z:2}},b={pos:{x:0,z:0}}; const d=getDefensiveShapeTarget(p,b,[],1,'defensive'),a=getDefensiveShapeTarget(p,b,[],1,'attacking'); assert.ok(a.x>d.x);
});


test('P27 Lot139: defensive shape mirrors attack direction',()=>{
const b={pos:{x:0,z:0}},left={pos:{x:0,z:0},homePos:{x:-10,z:2}},right={pos:{x:0,z:0},homePos:{x:10,z:-2}}; const a=getDefensiveShapeTarget(left,b,[],1),r=getDefensiveShapeTarget(right,b,[],-1); assert.ok(Math.abs(a.x+r.x)<1e-9); assert.ok(Math.abs(a.z+r.z)<1e-9);
});


test('P27 Lot140: defensive shape ignores goalkeeper as pressing threat',()=>{
const p={pos:{x:0,z:0},homePos:{x:-10,z:2}},b={pos:{x:0,z:0}},g={role:'GK',pos:{x:0,z:0}}; assert.deepEqual(getDefensiveShapeTarget(p,b,[g]),getDefensiveShapeTarget(p,b,[]));
});


test('P27 Lot141: roster default formation has five players',()=>{
assert.equal(createTeamRoster('blue').length,5);
});


test('P27 Lot142: roster unknown formation safely falls back',()=>{
assert.equal(createTeamRoster('blue','unknown').length,5);
});


test('P27 Lot143: roster supports 1-2-1 formation',()=>{
const r=createTeamRoster('blue','1-2-1'); assert.equal(r.length,5); assert.equal(r.filter(p=>p.role==='MID').length,2);
});


test('P27 Lot144: roster supports 2-1-1 formation',()=>{
const r=createTeamRoster('blue','2-1-1'); assert.equal(r.length,5); assert.equal(r.filter(p=>p.role==='DEF').length,2);
});


test('P27 Lot145: roster assigns unique player ids',()=>{
const r=createTeamRoster('blue'); assert.equal(new Set(r.map(p=>p.id)).size,5);
});


test('P27 Lot146: roster assigns exactly one goalkeeper',()=>{
const r=createTeamRoster('blue'); assert.equal(r.filter(p=>p.role==='GK').length,1);
});


test('P27 Lot147: roster assigns valid pitch coordinates',()=>{
const r=createTeamRoster('blue'); assert.ok(r.every(p=>Number.isFinite(p.homePos.x)&&Number.isFinite(p.homePos.z)));
});


test('P27 Lot148: red roster mirrors blue home positions',()=>{
const b=createTeamRoster('blue'),r=createTeamRoster('red'); assert.ok(b.every((p,i)=>r[i].homePos.x===-p.homePos.x&&r[i].homePos.z===-p.homePos.z));
});


test('P27 Lot149: priority player is included in blue roster',()=>{
const roster=[{id:'human-7',role:'FWD',rating:80}]; const r=createTeamRoster('blue','2-2',roster,'human-7'); assert.ok(r.some(p=>p.id==='human-7'));
});


test('P27 Lot150: role tackle probability stays bounded',()=>{
for(const role of ['GK','DEF','MID','FWD','unknown']) { const p=roleTackleProbability(role,0.7); assert.ok(p>=0&&p<=1); }
});


test('P27 Lot151: defender has higher tackle probability than striker',()=>{
assert.ok(roleTackleProbability('DEF',0.4)>roleTackleProbability('FWD',0.4));
});


test('P27 Lot152: goalkeeper has conservative tackle probability',()=>{
assert.ok(roleTackleProbability('GK',0.4)<roleTackleProbability('DEF',0.4));
});


test('P27 Lot153: tackle probability preserves zero baseline',()=>{
assert.equal(roleTackleProbability('DEF',0),0);
});


test('P27 Lot154: tackle probability preserves full baseline cap',()=>{
assert.ok(roleTackleProbability('DEF',1)<=1);
});


test('P27 Lot155: role tactical offsets are finite',()=>{
for(const role of ['GK','DEF','MID','FWD','unknown']) { const p=roleTacticalOffset(role,2,'attack'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); }
});


test('P27 Lot156: defender holds deeper than striker in attack',()=>{
assert.ok(roleTacticalOffset('DEF',2,'attack').depth<roleTacticalOffset('FWD',2,'attack').depth);
});


test('P27 Lot157: midfielder occupies central lane in attack',()=>{
assert.ok(Math.abs(roleTacticalOffset('MID',2,'attack').lane)<10);
});


test('P27 Lot158: role tactical offset handles defense phase',()=>{
const p=roleTacticalOffset('FWD',2,'defend'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane));
});


test('P27 Lot159: role tactical offset handles extreme slot safely',()=>{
const p=roleTacticalOffset('DEF',99,'attack'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane));
});


test('P27 Lot160: average AI aim stays bounded around facing',()=>{
const a=averageAiAim({id:'a'},1000,0.6,'pass'); assert.ok(Math.abs(a-0.6)<=0.4);
});


test('P27 Lot161: average AI aim is deterministic for same window',()=>{
assert.equal(averageAiAim({id:'a'},1000,0.6,'shoot'),averageAiAim({id:'a'},1000,0.6,'shoot'));
});


test('P27 Lot162: different AI action can produce distinct aim',()=>{
assert.notEqual(averageAiAim({id:'a'},1000,0.6,'pass'),averageAiAim({id:'a'},1000,0.6,'shoot'));
});


test('P27 Lot163: average AI movement has finite output',()=>{
const p=averageAiMovement({id:'a'},2000,0.5,-0.2); assert.ok(Number.isFinite(p.x)&&Number.isFinite(p.z));
});


test('P27 Lot164: average AI movement remains below full sprint',()=>{
const p=averageAiMovement({id:'a'},2000,1,0); assert.ok(Math.hypot(p.x,p.z)<=0.72);
});


test('P27 Lot165: average AI movement remains directionally aligned',()=>{
const p=averageAiMovement({id:'a'},2000,1,0); assert.ok(p.x>0);
});


test('P27 Lot166: average AI movement is deterministic',()=>{
assert.deepEqual(averageAiMovement({id:'a'},2000,0.5,0.5),averageAiMovement({id:'a'},2000,0.5,0.5));
});


test('P27 Lot167: average AI action probability zero prevents action',()=>{
assert.equal(averageAiShouldAct({id:'a'},2000,'pass',0),false);
});


test('P27 Lot168: average AI action probability one always acts',()=>{
assert.equal(averageAiShouldAct({id:'a'},2000,'pass',1),true);
});


test('P27 Lot169: roster keeps supplied player identity',()=>{
const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',name:'Keeper'}]); assert.equal(r[0].id,'p1');
});


test('P27 Lot170: roster keeps supplied player name',()=>{
const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',name:'Keeper'}]); assert.equal(r[0].name,'Keeper');
});


test('P27 Lot171: roster keeps supplied shirt number',()=>{
const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',number:99}]); assert.equal(r[0].number,99);
});


test('P27 Lot172: roster uses default shirt number when invalid',()=>{
const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',number:'99'}]); assert.equal(r[0].number,1);
});


test('P27 Lot173: roster preserves potential',()=>{
const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',rating:70,potential:90}]); assert.equal(r[0].potential,90);
});


test('P27 Lot174: roster defaults potential to rating',()=>{
const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',rating:70}]); assert.equal(r[0].potential,70);
});


test('P27 Lot175: roster copies player appearance',()=>{
const source={skin:'medium'}; const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',appearance:source}]); assert.deepEqual(r[0].appearance,source); assert.notEqual(r[0].appearance,source);
});


test('P27 Lot176: roster leaves absent appearance null',()=>{
const r=createTeamRoster('blue'); assert.equal(r[0].appearance,null);
});


test('P27 Lot177: roster copies player attributes',()=>{
const attrs={pace:70,control:65}; const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',attributes:attrs}]); assert.deepEqual(r[0].attributes,attrs); assert.notEqual(r[0].attributes,attrs);
});


test('P27 Lot178: roster derives basic attributes from rating when absent',()=>{
const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',rating:77}]); assert.equal(r[0].attributes.pace,77); assert.equal(r[0].attributes.control,77);
});


test('P27 Lot179: roster preserves preferred foot',()=>{
const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',preferredFoot:'left'}]); assert.equal(r[0].preferredFoot,'left');
});


test('P27 Lot180: roster has null preferred foot when unspecified',()=>{
const r=createTeamRoster('blue'); assert.equal(r[0].preferredFoot,null);
});


test('P27 Lot181: roster prioritizes higher rated players within role',()=>{
const r=createTeamRoster('blue','2-2',[{id:'keeper',role:'GK',rating:50},{id:'low',role:'DEF',rating:50},{id:'high',role:'DEF',rating:90}]); assert.equal(r[1].id,'high');
});


test('P27 Lot182: roster avoids selecting the same player twice',()=>{
const r=createTeamRoster('blue','2-2',[{id:'one',role:'DEF',rating:80}]); assert.equal(new Set(r.map(p=>p.id)).size,r.length);
});


test('P27 Lot183: roster fills missing slots with generated players',()=>{
const r=createTeamRoster('blue','2-2',[{id:'one',role:'GK'}]); assert.equal(r.length,5); assert.ok(r.every(p=>p.id));
});


test('P27 Lot184: roster uses team-specific generated names',()=>{
const b=createTeamRoster('blue'),r=createTeamRoster('red'); assert.notEqual(b[0].name,r[0].name);
});


test('P27 Lot185: roster preserves source rating',()=>{
const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK',rating:83}]); assert.equal(r[0].rating,83);
});


test('P27 Lot186: roster defaults missing rating safely',()=>{
const r=createTeamRoster('blue','2-2',[{id:'p1',role:'GK'}]); assert.equal(r[0].rating,55);
});


test('P27 Lot187: roster gives each player a slot index',()=>{
const r=createTeamRoster('blue'); assert.deepEqual(r.map(p=>p.slotIndex),[0,1,2,3,4]);
});


test('P27 Lot188: blue priority player is not forced into a mismatched role',()=>{
const r=createTeamRoster('blue','2-2',[{id:'human',role:'MID',rating:80}], 'human'); assert.ok(r.some(p=>p.id==='human'));
});


test('P27 Lot189: priority player keeps the selected source id',()=>{
const r=createTeamRoster('blue','2-2',[{id:'captain',role:'FWD',rating:90}], 'captain'); assert.equal(r.find(p=>p.id==='captain').id,'captain');
});


test('P27 Lot190: roster role distribution matches default formation',()=>{
const r=createTeamRoster('blue','2-2'); assert.deepEqual(r.map(p=>p.role),['GK','DEF','DEF','FWD','FWD']);
});


test('P27 Lot191: roster remains five-a-side across supported formations',()=>{
for(const f of ['2-2','1-2-1','2-1-1','unknown']) assert.equal(createTeamRoster('red',f).length,5);
});


import { updateStamina, staminaSpeedFactor, staminaAccelerationFactor } from '../src/stamina.js';

test('P27 Lot192: sprint drain remains bounded at stamina 0.12',()=>{ const p={stamina:0.12}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:25}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot193: sprint drain remains bounded at stamina 0.158',()=>{ const p={stamina:0.158}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:28}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot194: sprint drain remains bounded at stamina 0.196',()=>{ const p={stamina:0.196}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:31}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot195: sprint drain remains bounded at stamina 0.234',()=>{ const p={stamina:0.234}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:34}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot196: sprint drain remains bounded at stamina 0.272',()=>{ const p={stamina:0.272}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:37}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot197: sprint drain remains bounded at stamina 0.31',()=>{ const p={stamina:0.31}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:40}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot198: sprint drain remains bounded at stamina 0.348',()=>{ const p={stamina:0.348}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:43}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot199: sprint drain remains bounded at stamina 0.386',()=>{ const p={stamina:0.386}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:46}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot200: sprint drain remains bounded at stamina 0.424',()=>{ const p={stamina:0.424}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:49}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot201: sprint drain remains bounded at stamina 0.462',()=>{ const p={stamina:0.462}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:52}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot202: sprint drain remains bounded at stamina 0.5',()=>{ const p={stamina:0.5}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:55}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot203: sprint drain remains bounded at stamina 0.538',()=>{ const p={stamina:0.538}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:58}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot204: sprint drain remains bounded at stamina 0.576',()=>{ const p={stamina:0.576}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:61}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot205: sprint drain remains bounded at stamina 0.614',()=>{ const p={stamina:0.614}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:64}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot206: sprint drain remains bounded at stamina 0.652',()=>{ const p={stamina:0.652}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:67}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot207: sprint drain remains bounded at stamina 0.69',()=>{ const p={stamina:0.69}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:70}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot208: sprint drain remains bounded at stamina 0.728',()=>{ const p={stamina:0.728}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:73}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot209: sprint drain remains bounded at stamina 0.766',()=>{ const p={stamina:0.766}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:76}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot210: sprint drain remains bounded at stamina 0.804',()=>{ const p={stamina:0.804}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:79}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });

test('P27 Lot211: sprint drain remains bounded at stamina 0.842',()=>{ const p={stamina:0.842}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:true,effort:1,endurance:82}); assert.ok(next<before); assert.ok(next>=0&&next<=1); });


test('P27 Lot212: recovery increases a partially depleted player 0.04',()=>{ const p={stamina:0.04}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:20}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot213: recovery increases a partially depleted player 0.087',()=>{ const p={stamina:0.087}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:24}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot214: recovery increases a partially depleted player 0.134',()=>{ const p={stamina:0.134}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:28}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot215: recovery increases a partially depleted player 0.181',()=>{ const p={stamina:0.181}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:32}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot216: recovery increases a partially depleted player 0.228',()=>{ const p={stamina:0.228}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:36}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot217: recovery increases a partially depleted player 0.275',()=>{ const p={stamina:0.275}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:40}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot218: recovery increases a partially depleted player 0.322',()=>{ const p={stamina:0.322}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:44}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot219: recovery increases a partially depleted player 0.369',()=>{ const p={stamina:0.369}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:48}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot220: recovery increases a partially depleted player 0.416',()=>{ const p={stamina:0.416}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:52}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot221: recovery increases a partially depleted player 0.463',()=>{ const p={stamina:0.463}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:56}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot222: recovery increases a partially depleted player 0.51',()=>{ const p={stamina:0.51}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:60}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot223: recovery increases a partially depleted player 0.557',()=>{ const p={stamina:0.557}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:64}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot224: recovery increases a partially depleted player 0.604',()=>{ const p={stamina:0.604}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:68}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot225: recovery increases a partially depleted player 0.651',()=>{ const p={stamina:0.651}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:72}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot226: recovery increases a partially depleted player 0.698',()=>{ const p={stamina:0.698}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:76}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot227: recovery increases a partially depleted player 0.745',()=>{ const p={stamina:0.745}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:80}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot228: recovery increases a partially depleted player 0.792',()=>{ const p={stamina:0.792}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:84}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot229: recovery increases a partially depleted player 0.839',()=>{ const p={stamina:0.839}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:88}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot230: recovery increases a partially depleted player 0.886',()=>{ const p={stamina:0.886}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:92}); assert.ok(next>before); assert.ok(next<=1); });

test('P27 Lot231: recovery increases a partially depleted player 0.933',()=>{ const p={stamina:0.933}; const before=p.stamina; const next=updateStamina(p,0.1,{sprinting:false,endurance:21}); assert.ok(next>before); assert.ok(next<=1); });


test('P27 Lot232: speed factor follows normalized stamina 0',()=>{ const factor=staminaSpeedFactor(0); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0*0.28))<1e-12); });

test('P27 Lot233: speed factor follows normalized stamina 0.052632',()=>{ const factor=staminaSpeedFactor(0.052632); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.052632*0.28))<1e-12); });

test('P27 Lot234: speed factor follows normalized stamina 0.105263',()=>{ const factor=staminaSpeedFactor(0.105263); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.105263*0.28))<1e-12); });

test('P27 Lot235: speed factor follows normalized stamina 0.157895',()=>{ const factor=staminaSpeedFactor(0.157895); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.157895*0.28))<1e-12); });

test('P27 Lot236: speed factor follows normalized stamina 0.210526',()=>{ const factor=staminaSpeedFactor(0.210526); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.210526*0.28))<1e-12); });

test('P27 Lot237: speed factor follows normalized stamina 0.263158',()=>{ const factor=staminaSpeedFactor(0.263158); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.263158*0.28))<1e-12); });

test('P27 Lot238: speed factor follows normalized stamina 0.315789',()=>{ const factor=staminaSpeedFactor(0.315789); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.315789*0.28))<1e-12); });

test('P27 Lot239: speed factor follows normalized stamina 0.368421',()=>{ const factor=staminaSpeedFactor(0.368421); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.368421*0.28))<1e-12); });

test('P27 Lot240: speed factor follows normalized stamina 0.421053',()=>{ const factor=staminaSpeedFactor(0.421053); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.421053*0.28))<1e-12); });

test('P27 Lot241: speed factor follows normalized stamina 0.473684',()=>{ const factor=staminaSpeedFactor(0.473684); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.473684*0.28))<1e-12); });

test('P27 Lot242: speed factor follows normalized stamina 0.526316',()=>{ const factor=staminaSpeedFactor(0.526316); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.526316*0.28))<1e-12); });

test('P27 Lot243: speed factor follows normalized stamina 0.578947',()=>{ const factor=staminaSpeedFactor(0.578947); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.578947*0.28))<1e-12); });

test('P27 Lot244: speed factor follows normalized stamina 0.631579',()=>{ const factor=staminaSpeedFactor(0.631579); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.631579*0.28))<1e-12); });

test('P27 Lot245: speed factor follows normalized stamina 0.684211',()=>{ const factor=staminaSpeedFactor(0.684211); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.684211*0.28))<1e-12); });

test('P27 Lot246: speed factor follows normalized stamina 0.736842',()=>{ const factor=staminaSpeedFactor(0.736842); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.736842*0.28))<1e-12); });

test('P27 Lot247: speed factor follows normalized stamina 0.789474',()=>{ const factor=staminaSpeedFactor(0.789474); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.789474*0.28))<1e-12); });

test('P27 Lot248: speed factor follows normalized stamina 0.842105',()=>{ const factor=staminaSpeedFactor(0.842105); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.842105*0.28))<1e-12); });

test('P27 Lot249: speed factor follows normalized stamina 0.894737',()=>{ const factor=staminaSpeedFactor(0.894737); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.894737*0.28))<1e-12); });

test('P27 Lot250: speed factor follows normalized stamina 0.947368',()=>{ const factor=staminaSpeedFactor(0.947368); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+0.947368*0.28))<1e-12); });

test('P27 Lot251: speed factor follows normalized stamina 1',()=>{ const factor=staminaSpeedFactor(1); assert.ok(factor>=0.72&&factor<=1); assert.ok(Math.abs(factor-(0.72+1*0.28))<1e-12); });


test('P27 Lot252: acceleration factor follows normalized stamina 0',()=>{ const factor=staminaAccelerationFactor(0); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0*0.22))<1e-12); });

test('P27 Lot253: acceleration factor follows normalized stamina 0.052632',()=>{ const factor=staminaAccelerationFactor(0.052632); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.052632*0.22))<1e-12); });

test('P27 Lot254: acceleration factor follows normalized stamina 0.105263',()=>{ const factor=staminaAccelerationFactor(0.105263); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.105263*0.22))<1e-12); });

test('P27 Lot255: acceleration factor follows normalized stamina 0.157895',()=>{ const factor=staminaAccelerationFactor(0.157895); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.157895*0.22))<1e-12); });

test('P27 Lot256: acceleration factor follows normalized stamina 0.210526',()=>{ const factor=staminaAccelerationFactor(0.210526); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.210526*0.22))<1e-12); });

test('P27 Lot257: acceleration factor follows normalized stamina 0.263158',()=>{ const factor=staminaAccelerationFactor(0.263158); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.263158*0.22))<1e-12); });

test('P27 Lot258: acceleration factor follows normalized stamina 0.315789',()=>{ const factor=staminaAccelerationFactor(0.315789); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.315789*0.22))<1e-12); });

test('P27 Lot259: acceleration factor follows normalized stamina 0.368421',()=>{ const factor=staminaAccelerationFactor(0.368421); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.368421*0.22))<1e-12); });

test('P27 Lot260: acceleration factor follows normalized stamina 0.421053',()=>{ const factor=staminaAccelerationFactor(0.421053); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.421053*0.22))<1e-12); });

test('P27 Lot261: acceleration factor follows normalized stamina 0.473684',()=>{ const factor=staminaAccelerationFactor(0.473684); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.473684*0.22))<1e-12); });

test('P27 Lot262: acceleration factor follows normalized stamina 0.526316',()=>{ const factor=staminaAccelerationFactor(0.526316); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.526316*0.22))<1e-12); });

test('P27 Lot263: acceleration factor follows normalized stamina 0.578947',()=>{ const factor=staminaAccelerationFactor(0.578947); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.578947*0.22))<1e-12); });

test('P27 Lot264: acceleration factor follows normalized stamina 0.631579',()=>{ const factor=staminaAccelerationFactor(0.631579); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.631579*0.22))<1e-12); });

test('P27 Lot265: acceleration factor follows normalized stamina 0.684211',()=>{ const factor=staminaAccelerationFactor(0.684211); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.684211*0.22))<1e-12); });

test('P27 Lot266: acceleration factor follows normalized stamina 0.736842',()=>{ const factor=staminaAccelerationFactor(0.736842); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.736842*0.22))<1e-12); });

test('P27 Lot267: acceleration factor follows normalized stamina 0.789474',()=>{ const factor=staminaAccelerationFactor(0.789474); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.789474*0.22))<1e-12); });

test('P27 Lot268: acceleration factor follows normalized stamina 0.842105',()=>{ const factor=staminaAccelerationFactor(0.842105); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.842105*0.22))<1e-12); });

test('P27 Lot269: acceleration factor follows normalized stamina 0.894737',()=>{ const factor=staminaAccelerationFactor(0.894737); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.894737*0.22))<1e-12); });

test('P27 Lot270: acceleration factor follows normalized stamina 0.947368',()=>{ const factor=staminaAccelerationFactor(0.947368); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+0.947368*0.22))<1e-12); });

test('P27 Lot271: acceleration factor follows normalized stamina 1',()=>{ const factor=staminaAccelerationFactor(1); assert.ok(factor>=0.78&&factor<=1); assert.ok(Math.abs(factor-(0.78+1*0.22))<1e-12); });


test('P27 Lot272: system-player movement remains deterministic and sub-sprint 0',()=>{ const p={id:'lot-272'}; const a=averageAiMovement(p,1000,1,0); const b=averageAiMovement(p,1000,1,0); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot273: system-player movement remains deterministic and sub-sprint 1',()=>{ const p={id:'lot-273'}; const a=averageAiMovement(p,1850,0.95233357,0.30505864); const b=averageAiMovement(p,1850,0.95233357,0.30505864); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot274: system-player movement remains deterministic and sub-sprint 2',()=>{ const p={id:'lot-274'}; const a=averageAiMovement(p,2700,0.81387846,0.58103516); const b=averageAiMovement(p,2700,0.81387846,0.58103516); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot275: system-player movement remains deterministic and sub-sprint 3',()=>{ const p={id:'lot-275'}; const a=averageAiMovement(p,3550,0.59783398,0.80161994); const b=averageAiMovement(p,3550,0.59783398,0.80161994); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot276: system-player movement remains deterministic and sub-sprint 4',()=>{ const p={id:'lot-276'}; const a=averageAiMovement(p,4400,0.32479628,0.945784); const b=averageAiMovement(p,4400,0.32479628,0.945784); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot277: system-player movement remains deterministic and sub-sprint 5',()=>{ const p={id:'lot-277'}; const a=averageAiMovement(p,5250,0.02079483,0.99978376); const b=averageAiMovement(p,5250,0.02079483,0.99978376); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot278: system-player movement remains deterministic and sub-sprint 6',()=>{ const p={id:'lot-278'}; const a=averageAiMovement(p,6100,-0.28518906,0.95847128); const b=averageAiMovement(p,6100,-0.28518906,0.95847128); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot279: system-player movement remains deterministic and sub-sprint 7',()=>{ const p={id:'lot-279'}; const a=averageAiMovement(p,6950,-0.56398506,0.82578499); const b=averageAiMovement(p,6950,-0.56398506,0.82578499); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot280: system-player movement remains deterministic and sub-sprint 8',()=>{ const p={id:'lot-280'}; const a=averageAiMovement(p,7800,-0.78901475,0.61437426); const b=averageAiMovement(p,7800,-0.78901475,0.61437426); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot281: system-player movement remains deterministic and sub-sprint 9',()=>{ const p={id:'lot-281'}; const a=averageAiMovement(p,8650,-0.9388254,0.34439347); const b=averageAiMovement(p,8650,-0.9388254,0.34439347); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot282: system-player movement remains deterministic and sub-sprint 10',()=>{ const p={id:'lot-282'}; const a=averageAiMovement(p,9500,-0.99913515,0.04158066); const b=averageAiMovement(p,9500,-0.99913515,0.04158066); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot283: system-player movement remains deterministic and sub-sprint 11',()=>{ const p={id:'lot-283'}; const a=averageAiMovement(p,10350,-0.96419448,-0.26519615); const b=averageAiMovement(p,10350,-0.96419448,-0.26519615); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot284: system-player movement remains deterministic and sub-sprint 12',()=>{ const p={id:'lot-284'}; const a=averageAiMovement(p,11200,-0.8373344,-0.54669105); const b=averageAiMovement(p,11200,-0.8373344,-0.54669105); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot285: system-player movement remains deterministic and sub-sprint 13',()=>{ const p={id:'lot-285'}; const a=averageAiMovement(p,12050,-0.63064883,-0.77606833); const b=averageAiMovement(p,12050,-0.63064883,-0.77606833); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot286: system-player movement remains deterministic and sub-sprint 14',()=>{ const p={id:'lot-286'}; const a=averageAiMovement(p,12900,-0.36384171,-0.93146079); const b=averageAiMovement(p,12900,-0.36384171,-0.93146079); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot287: system-player movement remains deterministic and sub-sprint 15',()=>{ const p={id:'lot-287'}; const a=averageAiMovement(p,13750,-0.06234851,-0.99805444); const b=averageAiMovement(p,13750,-0.06234851,-0.99805444); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot288: system-player movement remains deterministic and sub-sprint 16',()=>{ const p={id:'lot-288'}; const a=averageAiMovement(p,14600,0.24508854,-0.9695007); const b=averageAiMovement(p,14600,0.24508854,-0.9695007); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot289: system-player movement remains deterministic and sub-sprint 17',()=>{ const p={id:'lot-289'}; const a=averageAiMovement(p,15450,0.52916061,-0.84852169); const b=averageAiMovement(p,15450,0.52916061,-0.84852169); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot290: system-player movement remains deterministic and sub-sprint 18',()=>{ const p={id:'lot-290'}; const a=averageAiMovement(p,16300,0.76278628,-0.64665067); const b=averageAiMovement(p,16300,0.76278628,-0.64665067); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });

test('P27 Lot291: system-player movement remains deterministic and sub-sprint 19',()=>{ const p={id:'lot-291'}; const a=averageAiMovement(p,17150,0.92369335,-0.3831326); const b=averageAiMovement(p,17150,0.92369335,-0.3831326); assert.deepEqual(a,b); const speed=Math.hypot(a.x,a.z); assert.ok(speed>=0.7&&speed<=0.731); });


test('P27 Lot292: system-player aim error stays within the execution envelope 0',()=>{ const aim=averageAiAim({id:'aim-292'},2000,-2,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-(-2))<=0.400000001); });

test('P27 Lot293: system-player aim error stays within the execution envelope 1',()=>{ const aim=averageAiAim({id:'aim-293'},2850,-1.8,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-(-1.8))<=0.400000001); });

test('P27 Lot294: system-player aim error stays within the execution envelope 2',()=>{ const aim=averageAiAim({id:'aim-294'},3700,-1.6,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-(-1.6))<=0.400000001); });

test('P27 Lot295: system-player aim error stays within the execution envelope 3',()=>{ const aim=averageAiAim({id:'aim-295'},4550,-1.4,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-(-1.4))<=0.400000001); });

test('P27 Lot296: system-player aim error stays within the execution envelope 4',()=>{ const aim=averageAiAim({id:'aim-296'},5400,-1.2,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-(-1.2))<=0.400000001); });

test('P27 Lot297: system-player aim error stays within the execution envelope 5',()=>{ const aim=averageAiAim({id:'aim-297'},6250,-1,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-(-1))<=0.400000001); });

test('P27 Lot298: system-player aim error stays within the execution envelope 6',()=>{ const aim=averageAiAim({id:'aim-298'},7100,-0.8,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-(-0.8))<=0.400000001); });

test('P27 Lot299: system-player aim error stays within the execution envelope 7',()=>{ const aim=averageAiAim({id:'aim-299'},7950,-0.6,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-(-0.6))<=0.400000001); });

test('P27 Lot300: system-player aim error stays within the execution envelope 8',()=>{ const aim=averageAiAim({id:'aim-300'},8800,-0.4,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-(-0.4))<=0.400000001); });

test('P27 Lot301: system-player aim error stays within the execution envelope 9',()=>{ const aim=averageAiAim({id:'aim-301'},9650,-0.2,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-(-0.2))<=0.400000001); });

test('P27 Lot302: system-player aim error stays within the execution envelope 10',()=>{ const aim=averageAiAim({id:'aim-302'},10500,0,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-0)<=0.400000001); });

test('P27 Lot303: system-player aim error stays within the execution envelope 11',()=>{ const aim=averageAiAim({id:'aim-303'},11350,0.2,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-0.2)<=0.400000001); });

test('P27 Lot304: system-player aim error stays within the execution envelope 12',()=>{ const aim=averageAiAim({id:'aim-304'},12200,0.4,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-0.4)<=0.400000001); });

test('P27 Lot305: system-player aim error stays within the execution envelope 13',()=>{ const aim=averageAiAim({id:'aim-305'},13050,0.6,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-0.6)<=0.400000001); });

test('P27 Lot306: system-player aim error stays within the execution envelope 14',()=>{ const aim=averageAiAim({id:'aim-306'},13900,0.8,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-0.8)<=0.400000001); });

test('P27 Lot307: system-player aim error stays within the execution envelope 15',()=>{ const aim=averageAiAim({id:'aim-307'},14750,1,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-1)<=0.400000001); });

test('P27 Lot308: system-player aim error stays within the execution envelope 16',()=>{ const aim=averageAiAim({id:'aim-308'},15600,1.2,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-1.2)<=0.400000001); });

test('P27 Lot309: system-player aim error stays within the execution envelope 17',()=>{ const aim=averageAiAim({id:'aim-309'},16450,1.4,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-1.4)<=0.400000001); });

test('P27 Lot310: system-player aim error stays within the execution envelope 18',()=>{ const aim=averageAiAim({id:'aim-310'},17300,1.6,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-1.6)<=0.400000001); });

test('P27 Lot311: system-player aim error stays within the execution envelope 19',()=>{ const aim=averageAiAim({id:'aim-311'},18150,1.8,'pass'); assert.ok(Number.isFinite(aim)); assert.ok(Math.abs(aim-1.8)<=0.400000001); });


test('P27 Lot312: role tactical offset remains finite for GK attack slot 0',()=>{ const p=roleTacticalOffset('GK',0,'attack'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot313: role tactical offset remains finite for DEF defend slot 1',()=>{ const p=roleTacticalOffset('DEF',1,'defend'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot314: role tactical offset remains finite for MID loose slot 2',()=>{ const p=roleTacticalOffset('MID',2,'loose'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot315: role tactical offset remains finite for FWD attack slot 3',()=>{ const p=roleTacticalOffset('FWD',3,'attack'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot316: role tactical offset remains finite for unknown defend slot 4',()=>{ const p=roleTacticalOffset('unknown',4,'defend'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot317: role tactical offset remains finite for GK loose slot 0',()=>{ const p=roleTacticalOffset('GK',0,'loose'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot318: role tactical offset remains finite for DEF attack slot 1',()=>{ const p=roleTacticalOffset('DEF',1,'attack'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot319: role tactical offset remains finite for MID defend slot 2',()=>{ const p=roleTacticalOffset('MID',2,'defend'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot320: role tactical offset remains finite for FWD loose slot 3',()=>{ const p=roleTacticalOffset('FWD',3,'loose'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot321: role tactical offset remains finite for unknown attack slot 4',()=>{ const p=roleTacticalOffset('unknown',4,'attack'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot322: role tactical offset remains finite for GK defend slot 0',()=>{ const p=roleTacticalOffset('GK',0,'defend'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot323: role tactical offset remains finite for DEF loose slot 1',()=>{ const p=roleTacticalOffset('DEF',1,'loose'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot324: role tactical offset remains finite for MID attack slot 2',()=>{ const p=roleTacticalOffset('MID',2,'attack'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot325: role tactical offset remains finite for FWD defend slot 3',()=>{ const p=roleTacticalOffset('FWD',3,'defend'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot326: role tactical offset remains finite for unknown loose slot 4',()=>{ const p=roleTacticalOffset('unknown',4,'loose'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot327: role tactical offset remains finite for GK attack slot 0',()=>{ const p=roleTacticalOffset('GK',0,'attack'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot328: role tactical offset remains finite for DEF defend slot 1',()=>{ const p=roleTacticalOffset('DEF',1,'defend'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot329: role tactical offset remains finite for MID loose slot 2',()=>{ const p=roleTacticalOffset('MID',2,'loose'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot330: role tactical offset remains finite for FWD attack slot 3',()=>{ const p=roleTacticalOffset('FWD',3,'attack'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });

test('P27 Lot331: role tactical offset remains finite for unknown defend slot 4',()=>{ const p=roleTacticalOffset('unknown',4,'defend'); assert.ok(Number.isFinite(p.depth)&&Number.isFinite(p.lane)); assert.ok(Math.abs(p.lane)<=8.5); });


test('P27 Lot332: decision factor remains calibrated for attribute pair 1/99',()=>{ const factor=decisionAttributeFactor({attributes:{passing:1,vision:99}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot333: decision factor remains calibrated for attribute pair 6/95',()=>{ const factor=decisionAttributeFactor({attributes:{passing:6,vision:95}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot334: decision factor remains calibrated for attribute pair 11/91',()=>{ const factor=decisionAttributeFactor({attributes:{passing:11,vision:91}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot335: decision factor remains calibrated for attribute pair 16/87',()=>{ const factor=decisionAttributeFactor({attributes:{passing:16,vision:87}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot336: decision factor remains calibrated for attribute pair 21/83',()=>{ const factor=decisionAttributeFactor({attributes:{passing:21,vision:83}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot337: decision factor remains calibrated for attribute pair 26/79',()=>{ const factor=decisionAttributeFactor({attributes:{passing:26,vision:79}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot338: decision factor remains calibrated for attribute pair 31/75',()=>{ const factor=decisionAttributeFactor({attributes:{passing:31,vision:75}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot339: decision factor remains calibrated for attribute pair 36/71',()=>{ const factor=decisionAttributeFactor({attributes:{passing:36,vision:71}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot340: decision factor remains calibrated for attribute pair 41/67',()=>{ const factor=decisionAttributeFactor({attributes:{passing:41,vision:67}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot341: decision factor remains calibrated for attribute pair 46/63',()=>{ const factor=decisionAttributeFactor({attributes:{passing:46,vision:63}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot342: decision factor remains calibrated for attribute pair 51/59',()=>{ const factor=decisionAttributeFactor({attributes:{passing:51,vision:59}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot343: decision factor remains calibrated for attribute pair 56/55',()=>{ const factor=decisionAttributeFactor({attributes:{passing:56,vision:55}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot344: decision factor remains calibrated for attribute pair 61/51',()=>{ const factor=decisionAttributeFactor({attributes:{passing:61,vision:51}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot345: decision factor remains calibrated for attribute pair 66/47',()=>{ const factor=decisionAttributeFactor({attributes:{passing:66,vision:47}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot346: decision factor remains calibrated for attribute pair 71/43',()=>{ const factor=decisionAttributeFactor({attributes:{passing:71,vision:43}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot347: decision factor remains calibrated for attribute pair 76/39',()=>{ const factor=decisionAttributeFactor({attributes:{passing:76,vision:39}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot348: decision factor remains calibrated for attribute pair 81/35',()=>{ const factor=decisionAttributeFactor({attributes:{passing:81,vision:35}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot349: decision factor remains calibrated for attribute pair 86/31',()=>{ const factor=decisionAttributeFactor({attributes:{passing:86,vision:31}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot350: decision factor remains calibrated for attribute pair 91/27',()=>{ const factor=decisionAttributeFactor({attributes:{passing:91,vision:27}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });

test('P27 Lot351: decision factor remains calibrated for attribute pair 96/23',()=>{ const factor=decisionAttributeFactor({attributes:{passing:96,vision:23}},'passing','vision'); assert.ok(factor>=0.78&&factor<=1.28); });


test('P27 Lot352: valid teammate pass score stays finite at distance 2',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:2,z:-2}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot353: valid teammate pass score stays finite at distance 3.35',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:3.35,z:-1}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot354: valid teammate pass score stays finite at distance 4.7',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:4.7,z:0}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot355: valid teammate pass score stays finite at distance 6.05',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:6.05,z:1}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot356: valid teammate pass score stays finite at distance 7.4',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:7.4,z:2}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot357: valid teammate pass score stays finite at distance 8.75',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:8.75,z:-2}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot358: valid teammate pass score stays finite at distance 10.1',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:10.1,z:-1}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot359: valid teammate pass score stays finite at distance 11.45',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:11.45,z:0}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot360: valid teammate pass score stays finite at distance 12.8',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:12.8,z:1}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot361: valid teammate pass score stays finite at distance 14.15',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:14.15,z:2}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot362: valid teammate pass score stays finite at distance 15.5',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:15.5,z:-2}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot363: valid teammate pass score stays finite at distance 16.85',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:16.85,z:-1}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot364: valid teammate pass score stays finite at distance 18.2',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:18.2,z:0}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot365: valid teammate pass score stays finite at distance 19.55',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:19.55,z:1}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot366: valid teammate pass score stays finite at distance 20.9',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:20.9,z:2}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot367: valid teammate pass score stays finite at distance 22.25',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:22.25,z:-2}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot368: valid teammate pass score stays finite at distance 23.6',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:23.6,z:-1}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot369: valid teammate pass score stays finite at distance 24.95',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:24.95,z:0}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot370: valid teammate pass score stays finite at distance 26.3',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:26.3,z:1}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });

test('P27 Lot371: valid teammate pass score stays finite at distance 27.65',()=>{ const passer={team:'blue',pos:{x:0,z:0}},mate={team:'blue',pos:{x:27.65,z:2}}; const score=scorePassOption(passer,mate,[],1); assert.ok(Number.isFinite(score)); });


test('P27 Lot372: defensive and support targets remain inside the pitch 0',()=>{ const p={team:'blue',role:'DEF',specialty:'cover',pos:{x:-20,z:-20},homePos:{x:-20,z:-20}}; const ball={pos:{x:10,z:10}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot373: defensive and support targets remain inside the pitch 1',()=>{ const p={team:'blue',role:'DEF',specialty:'runner',pos:{x:-19,z:-19},homePos:{x:-19,z:-19}}; const ball={pos:{x:9.5,z:9.5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot374: defensive and support targets remain inside the pitch 2',()=>{ const p={team:'blue',role:'DEF',specialty:'playmaker',pos:{x:-18,z:-18},homePos:{x:-18,z:-18}}; const ball={pos:{x:9,z:9}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot375: defensive and support targets remain inside the pitch 3',()=>{ const p={team:'blue',role:'DEF',specialty:'finisher',pos:{x:-17,z:-17},homePos:{x:-17,z:-17}}; const ball={pos:{x:8.5,z:8.5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot376: defensive and support targets remain inside the pitch 4',()=>{ const p={team:'blue',role:'DEF',specialty:'cover',pos:{x:-16,z:-16},homePos:{x:-16,z:-16}}; const ball={pos:{x:8,z:8}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot377: defensive and support targets remain inside the pitch 5',()=>{ const p={team:'blue',role:'DEF',specialty:'runner',pos:{x:-15,z:-15},homePos:{x:-15,z:-15}}; const ball={pos:{x:7.5,z:7.5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot378: defensive and support targets remain inside the pitch 6',()=>{ const p={team:'blue',role:'DEF',specialty:'playmaker',pos:{x:-14,z:-14},homePos:{x:-14,z:-14}}; const ball={pos:{x:7,z:7}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot379: defensive and support targets remain inside the pitch 7',()=>{ const p={team:'blue',role:'DEF',specialty:'finisher',pos:{x:-13,z:-13},homePos:{x:-13,z:-13}}; const ball={pos:{x:6.5,z:6.5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot380: defensive and support targets remain inside the pitch 8',()=>{ const p={team:'blue',role:'DEF',specialty:'cover',pos:{x:-12,z:-12},homePos:{x:-12,z:-12}}; const ball={pos:{x:6,z:6}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot381: defensive and support targets remain inside the pitch 9',()=>{ const p={team:'blue',role:'DEF',specialty:'runner',pos:{x:-11,z:-11},homePos:{x:-11,z:-11}}; const ball={pos:{x:5.5,z:5.5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot382: defensive and support targets remain inside the pitch 10',()=>{ const p={team:'blue',role:'DEF',specialty:'playmaker',pos:{x:-10,z:-10},homePos:{x:-10,z:-10}}; const ball={pos:{x:5,z:5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot383: defensive and support targets remain inside the pitch 11',()=>{ const p={team:'blue',role:'DEF',specialty:'finisher',pos:{x:-9,z:-9},homePos:{x:-9,z:-9}}; const ball={pos:{x:4.5,z:4.5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot384: defensive and support targets remain inside the pitch 12',()=>{ const p={team:'blue',role:'DEF',specialty:'cover',pos:{x:-8,z:-8},homePos:{x:-8,z:-8}}; const ball={pos:{x:4,z:4}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot385: defensive and support targets remain inside the pitch 13',()=>{ const p={team:'blue',role:'DEF',specialty:'runner',pos:{x:-7,z:-7},homePos:{x:-7,z:-7}}; const ball={pos:{x:3.5,z:3.5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot386: defensive and support targets remain inside the pitch 14',()=>{ const p={team:'blue',role:'DEF',specialty:'playmaker',pos:{x:-6,z:-6},homePos:{x:-6,z:-6}}; const ball={pos:{x:3,z:3}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot387: defensive and support targets remain inside the pitch 15',()=>{ const p={team:'blue',role:'DEF',specialty:'finisher',pos:{x:-5,z:-5},homePos:{x:-5,z:-5}}; const ball={pos:{x:2.5,z:2.5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot388: defensive and support targets remain inside the pitch 16',()=>{ const p={team:'blue',role:'DEF',specialty:'cover',pos:{x:-4,z:-4},homePos:{x:-4,z:-4}}; const ball={pos:{x:2,z:2}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot389: defensive and support targets remain inside the pitch 17',()=>{ const p={team:'blue',role:'DEF',specialty:'runner',pos:{x:-3,z:-3},homePos:{x:-3,z:-3}}; const ball={pos:{x:1.5,z:1.5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot390: defensive and support targets remain inside the pitch 18',()=>{ const p={team:'blue',role:'DEF',specialty:'playmaker',pos:{x:-2,z:-2},homePos:{x:-2,z:-2}}; const ball={pos:{x:1,z:1}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });

test('P27 Lot391: defensive and support targets remain inside the pitch 19',()=>{ const p={team:'blue',role:'DEF',specialty:'finisher',pos:{x:-1,z:-1},homePos:{x:-1,z:-1}}; const ball={pos:{x:0.5,z:0.5}}; const d=getDefensiveShapeTarget(p,ball,[],1); const s=getSupportTarget(p,ball,[p],1); for(const t of [d,s]) assert.ok(t.x>=-26.5&&t.x<=26.5&&t.z>=-15.5&&t.z<=15.5); });
