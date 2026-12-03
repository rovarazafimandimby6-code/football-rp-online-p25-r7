import test from 'node:test';
import assert from 'node:assert/strict';
import { PhysicsEngine } from '../src/physics.js';
import { PITCH } from '../src/pitch.js';

function makeBall(owner) {
  return {
    owner,
    pos: { x: 0, y: PITCH.BALL_R, z: 0 },
    vel: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    syncVisual() {}
  };
}

test('physics places a pressured dribble touch away from the nearest defender', () => {
  const carrier = {
    team: 'blue', role: 'MID', preferredFoot: 'right',
    attributes: { control: 90 },
    pos: { x: 0, z: 0 }, vel: { x: 0, z: 0 },
    facing: 0, dribblePhase: 0, dribbleSprintHeld: false
  };
  const defender = { team: 'red', pos: { x: 1.1, z: 0 }, isOnPitch: true };
  const ball = makeBall(carrier);
  new PhysicsEngine().stepBall(ball, [carrier, defender], 0.1);
  assert.ok(ball.pos.x < 0, 'ball should shift away from a defender approaching on the carrier right');
  assert.ok(ball.pos.z > 0, 'ball remains in front of the carrier');
  assert.ok(carrier.dribblePressure > 0.8);
});

test('physics does not invent a shielding offset when no opponent is nearby', () => {
  const carrier = {
    team: 'blue', role: 'MID', attributes: { control: 90 },
    pos: { x: 0, z: 0 }, vel: { x: 0, z: 0 },
    facing: 0, dribblePhase: 0, dribbleSprintHeld: false
  };
  const ball = makeBall(carrier);
  new PhysicsEngine().stepBall(ball, [carrier], 0.1);
  assert.equal(carrier.dribblePressure, 0);
  assert.equal(ball.pos.x > 0, true, 'only the normal alternating touch offset remains');
});


import { firstTouchProfile } from '../src/gameplay-tuning.js';

test('first-touch profile rewards body alignment and the preferred foot', () => {
  const player = { preferredFoot: 'right', attributes: { control: 88 } };
  const clean = firstTouchProfile(player, 8, 0.9, 0, 0, 'right');
  const poor = firstTouchProfile(player, 8, -0.8, 0, 0, 'right');
  const weak = firstTouchProfile(player, 8, 0.9, 0, 0, 'left');
  assert.ok(clean.retention < poor.retention, 'a reception from behind should retain more incoming speed');
  assert.equal(weak.weakFoot, true);
  assert.ok(weak.retention > clean.retention, 'weak-foot contact should be less clean');
});

test('first-touch profile redirects away from a close defender and stays bounded', () => {
  const player = { preferredFoot: 'right', attributes: { control: 92 } };
  const open = firstTouchProfile(player, 9, 0.8, 0, 0, 'right');
  const pressured = firstTouchProfile(player, 9, 0.8, 0.9, 1, 'right');
  assert.ok(pressured.lateralOutlet < 0, 'defender on the right should bias the outlet left');
  assert.ok(pressured.retention <= 0.9 && pressured.retention >= 0.025);
  assert.ok(pressured.redirect >= 0.06 && pressured.redirect <= 0.28);
  assert.equal(open.lateralOutlet, 0);
});

test('physics applies a pressure-aware first touch and tracks the contact foot', () => {
  const receiver = {
    team: 'blue', role: 'MID', preferredFoot: 'right',
    attributes: { control: 90 }, pos: { x: 0, z: 0 }, vel: { x: 0, z: 0 },
    facing: 0, actionCooldown: 0,
    triggerAnim() {}
  };
  const defender = { team: 'red', pos: { x: 0.9, z: 0 }, isOnPitch: true };
  const ball = {
    owner: null, lastTouchTeam: 'red',
    pos: { x: 0, y: PITCH.BALL_R, z: 0.12 },
    vel: { x: 0, y: 0, z: -6, set(x, y, z) { this.x = x; this.y = y; this.z = z; }, multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; } },
    syncVisual() {}
  };
  new PhysicsEngine().stepBall(ball, [receiver, defender], 0.01);
  assert.equal(ball.owner, receiver);
  assert.ok(receiver.firstTouchPressure > 0.8);
  assert.equal(receiver.firstTouchFoot, 'right');
  assert.equal(receiver.firstTouchWeakFoot, false);
  assert.ok(ball.vel.x < 0, 'first touch should angle away from a defender on the right');
});


test('duel physique : force et équilibre réduisent le recul et la perte de vitesse', async () => {
  const { duelContactProfile } = await import('../src/gameplay-tuning.js');
  const elite = { attributes: { strength: 90, balance: 92, control: 88 } };
  const novice = { attributes: { strength: 30, balance: 28, control: 35 } };
  const profile = duelContactProfile(elite, novice, 5);
  assert.ok(profile.mass > profile.opponentMass, 'le joueur plus puissant doit avoir une masse de contact supérieure');
  assert.ok(profile.stability > profile.opponentStability, 'l’équilibre technique doit stabiliser le contact');
  assert.ok(profile.carrierRetention > 0.58 && profile.carrierRetention <= 0.94);
});

test('collision opposée : le joueur plus puissant subit moins de déplacement et conserve mieux sa vitesse', () => {
  const elite = {
    id: 'elite', team: 'blue', attributes: { strength: 92, balance: 90, control: 85 },
    pos: { x: 0, z: 0 }, vel: { x: 4, z: 0 }
  };
  const novice = {
    id: 'novice', team: 'red', attributes: { strength: 28, balance: 30, control: 35 },
    pos: { x: 0.55, z: 0 }, vel: { x: 0, z: 0 }
  };
  const beforeElite = elite.pos.x;
  const beforeNovice = novice.pos.x;
  new PhysicsEngine().resolvePlayerCollisions([elite, novice]);
  assert.ok(Math.abs(elite.pos.x - beforeElite) < Math.abs(novice.pos.x - beforeNovice));
  assert.ok(elite.vel.x > novice.vel.x, 'la stabilité doit limiter la décélération du joueur équilibré');
  assert.equal(elite.lastDuelOpponent, 'novice');
  assert.equal(novice.lastDuelOpponent, 'elite');
  assert.ok(elite.lastDuelImpact >= 0 && elite.lastDuelImpact <= 1);
});


test('ball shielding under pressure rewards strength and balance without immunity', async () => {
  const { dribbleControlProfile } = await import('../src/gameplay-tuning.js');
  const physical = { attributes: { control: 70, strength: 92, balance: 90 } };
  const fragile = { attributes: { control: 70, strength: 25, balance: 30 } };
  const strong = dribbleControlProfile(physical, 4, 0.9, 1, false);
  const weak = dribbleControlProfile(fragile, 4, 0.9, 1, false);
  assert.ok(strong.touchRateScale > weak.touchRateScale, 'strong carrier should preserve more frequent controlled touches');
  assert.ok(strong.shieldOffset < 0 && weak.shieldOffset < 0, 'both players still move the ball away from pressure');
  assert.ok(strong.shielding <= 1 && weak.shielding >= 0.78, 'physical advantage remains capped');
});

test('same contact speed produces a lower reaction impact for the more stable player', () => {
  const stable = {
    team: 'blue', attributes: { strength: 92, balance: 94, control: 88 },
    pos: { x: 0, z: 0 }, vel: { x: 5, z: 0 }, facing: 0
  };
  const unstable = {
    team: 'red', attributes: { strength: 25, balance: 25, control: 30 },
    pos: { x: 0.55, z: 0 }, vel: { x: 0, z: 0 }, facing: Math.PI
  };
  new PhysicsEngine().resolvePlayerCollisions([stable, unstable]);
  assert.ok(stable.lastDuelImpact < unstable.lastDuelImpact,
    'body stability should damp the contact reaction rather than only the displacement');
});


test('shielding pressure penalty decreases monotonically with physical stability', async () => {
  const { dribbleControlProfile } = await import('../src/gameplay-tuning.js');
  const profile = (strength, balance) => dribbleControlProfile({ attributes: { control: 70, strength, balance } }, 4, 0.9, 1);
  const low = profile(25, 30);
  const mid = profile(60, 60);
  const high = profile(92, 90);
  assert.ok(low.touchRateScale < mid.touchRateScale && mid.touchRateScale < high.touchRateScale);
  assert.ok(Math.abs(high.shieldOffset) <= 0.09, 'shield displacement remains capped');
});


test('balanced carrier absorbs a smaller pressure penalty on first reception', async () => {
  const { firstTouchProfile } = await import('../src/gameplay-tuning.js');
  const common = { control: 72 };
  const stable = firstTouchProfile({ attributes: { ...common, balance: 92, strength: 88 } }, 10, 0.5, 0.9, 0, 'right');
  const fragile = firstTouchProfile({ attributes: { ...common, balance: 25, strength: 28 } }, 10, 0.5, 0.9, 0, 'right');
  assert.ok(stable.retention < fragile.retention, 'stability softens only the pressure-related touch penalty');
});


test('tackle contest respects carrier physical resistance', async () => {
  const { tackleControlScore } = await import('../src/gameplay-tuning.js');
  const tackler = { role: 'DEF', attributes: { defense: 72, tackling: 76 } };
  const weakCarrier = { role: 'FWD', attributes: { control: 65, strength: 28, balance: 30 } };
  const robustCarrier = { role: 'FWD', attributes: { control: 65, strength: 90, balance: 88 } };
  const weakScore = tackleControlScore(tackler, weakCarrier, 0.7, 4);
  const robustScore = tackleControlScore(tackler, robustCarrier, 0.7, 4);
  assert.ok(robustScore < weakScore, 'physical carrier resistance should lower tackle success probability');
  assert.ok(robustScore >= 0.12 && robustScore <= 0.9);
});


test('fatigue reduces acceleration response in addition to maximum speed', async () => {
  const { staminaAccelerationFactor } = await import('../src/stamina.js');
  assert.equal(staminaAccelerationFactor(1), 1);
  assert.ok(staminaAccelerationFactor(0.4) < staminaAccelerationFactor(1));
  assert.ok(staminaAccelerationFactor(0) >= 0.78, 'fatigue keeps a playable minimum response');
});


test('fatigue progressively weakens pressured dribble shielding', async () => {
  const { dribbleControlProfile } = await import('../src/gameplay-tuning.js');
  const fresh = dribbleControlProfile({ stamina: 1, attributes: { control: 78, strength: 80, balance: 82 } }, 5, 0.85, 1);
  const tired = dribbleControlProfile({ stamina: 0.18, attributes: { control: 78, strength: 80, balance: 82 } }, 5, 0.85, 1);
  assert.ok(fresh.touchRateScale > tired.touchRateScale);
  assert.ok(Math.abs(tired.shieldOffset) < Math.abs(fresh.shieldOffset));
});


test('match movement applies the fatigue acceleration factor to the control response', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/game.js', import.meta.url), 'utf8');
  assert.match(source, /paceAccelerationRate\(p\)\s*\*\s*staminaAccelerationFactor\(p\.stamina\)/);
  assert.match(source, /staminaSpeedFactor\(p\.stamina\)/);
});


test('P27 Lot63: pace speed is bounded for extreme ratings', async () => {
const { paceSpeedFactor } = await import('../src/gameplay-tuning.js');
assert.ok(paceSpeedFactor(1) >= 0.75 && paceSpeedFactor(99) <= 1.22);
});


test('P27 Lot64: pace speed increases monotonically', async () => {
const { paceSpeedFactor } = await import('../src/gameplay-tuning.js');
assert.ok(paceSpeedFactor(85) > paceSpeedFactor(35));
});


test('P27 Lot65: pace acceleration increases with pace', async () => {
const { paceAccelerationRate } = await import('../src/gameplay-tuning.js');
assert.ok(paceAccelerationRate(90) > paceAccelerationRate(30));
});


test('P27 Lot66: shooting power remains capped', async () => {
const { shootingPowerFactor } = await import('../src/gameplay-tuning.js');
assert.ok(shootingPowerFactor({attributes:{shooting:99}}) <= 1.12);
});


test('P27 Lot67: passing power remains capped', async () => {
const { passingPowerFactor } = await import('../src/gameplay-tuning.js');
assert.ok(passingPowerFactor({attributes:{passing:99}}) <= 1.1);
});


test('P27 Lot68: first touch retention stays inside safe limits', async () => {
const { firstTouchRetention } = await import('../src/gameplay-tuning.js');
assert.ok(firstTouchRetention({attributes:{control:99}},0,1) >= 0.025 && firstTouchRetention({attributes:{control:1}},50,-1) <= 0.82);
});


test('P27 Lot69: technical control improves retention', async () => {
const { firstTouchRetention } = await import('../src/gameplay-tuning.js');
assert.ok(firstTouchRetention({attributes:{control:90}},8,0) < firstTouchRetention({attributes:{control:25}},8,0));
});


test('P27 Lot70: incoming ball speed worsens retention', async () => {
const { firstTouchRetention } = await import('../src/gameplay-tuning.js');
assert.ok(firstTouchRetention({attributes:{control:75}},20,0) > firstTouchRetention({attributes:{control:75}},4,0));
});


test('P27 Lot71: body alignment improves first touch', async () => {
const { firstTouchRetention } = await import('../src/gameplay-tuning.js');
assert.ok(firstTouchRetention({attributes:{control:70}},8,0.9) < firstTouchRetention({attributes:{control:70}},8,-0.8));
});


test('P27 Lot72: pressure increases retention loss', async () => {
const { firstTouchProfile } = await import('../src/gameplay-tuning.js');
const p={attributes:{control:70,balance:50,strength:50}};
assert.ok(firstTouchProfile(p,8,0.5,0.9).retention > firstTouchProfile(p,8,0.5,0).retention);
});


test('P27 Lot73: weak foot adds a controlled first-touch penalty', async () => {
const { firstTouchProfile } = await import('../src/gameplay-tuning.js');
const p={preferredFoot:'right',attributes:{control:80}};
assert.ok(firstTouchProfile(p,8,0.5,0,'','left').retention > firstTouchProfile(p,8,0.5,0,'','right').retention);
});


test('P27 Lot74: first-touch redirect is bounded', async () => {
const { firstTouchProfile } = await import('../src/gameplay-tuning.js');
const r=firstTouchProfile({attributes:{control:99}},6,1,1,1,'right').redirect;
assert.ok(r>=0.06 && r<=0.28);
});


test('P27 Lot75: first touch redirects away from right-side pressure', async () => {
const { firstTouchProfile } = await import('../src/gameplay-tuning.js');
assert.ok(firstTouchProfile({attributes:{control:80}},8,0.5,1,1).lateralOutlet<0);
});


test('P27 Lot76: first touch has no lateral outlet in open space', async () => {
const { firstTouchProfile } = await import('../src/gameplay-tuning.js');
assert.equal(firstTouchProfile({attributes:{control:80}},8,0.5,0,0).lateralOutlet,0);
});


test('P27 Lot77: dribble lead increases with running speed', async () => {
const { dribbleLead } = await import('../src/gameplay-tuning.js');
const p={attributes:{control:70},role:'MID'};
assert.ok(dribbleLead(p,8,false)>dribbleLead(p,1,false));
});


test('P27 Lot78: sprint extends the dribble lead', async () => {
const { dribbleLead } = await import('../src/gameplay-tuning.js');
const p={attributes:{control:70},role:'MID'};
assert.ok(dribbleLead(p,5,true)>dribbleLead(p,5,false));
});


test('P27 Lot79: forward role carries the ball farther in sprint', async () => {
const { dribbleLead } = await import('../src/gameplay-tuning.js');
assert.ok(dribbleLead({role:'FWD',attributes:{control:70}},5,true)>dribbleLead({role:'GK',attributes:{control:70}},5,true));
});


test('P27 Lot80: dribble lead never exceeds the declared maximum', async () => {
const { dribbleLead } = await import('../src/gameplay-tuning.js');
assert.ok(dribbleLead({role:'FWD',attributes:{control:1}},50,true)<=1.58);
});


test('P27 Lot81: alternating dribble touch offsets are finite', async () => {
const { dribbleTouchOffset } = await import('../src/gameplay-tuning.js');
const o=dribbleTouchOffset({attributes:{control:50}},2.4,7);
assert.ok(Number.isFinite(o.lateral)&&Number.isFinite(o.forward));
});


test('P27 Lot82: weak foot reduces first-touch redirect',async()=>{
const {firstTouchProfile}=await import('../src/gameplay-tuning.js'); const p={preferredFoot:'right',attributes:{control:80}}; assert.ok(firstTouchProfile(p,7,0.7,0,0,'left').redirect<firstTouchProfile(p,7,0.7,0,0,'right').redirect);
});


test('P27 Lot83: poor control reduces dribble touch cadence',async()=>{
const {dribbleControlProfile}=await import('../src/gameplay-tuning.js'); assert.ok(dribbleControlProfile({attributes:{control:90}},3,0).touchRateScale>dribbleControlProfile({attributes:{control:20}},3,0).touchRateScale);
});


test('P27 Lot84: dribble lateral outlet reverses with defender side',async()=>{
const {dribbleControlProfile}=await import('../src/gameplay-tuning.js'); const p={attributes:{control:70}}; assert.ok(dribbleControlProfile(p,3,1,1).shieldOffset<0&&dribbleControlProfile(p,3,1,-1).shieldOffset>0);
});


test('P27 Lot85: dribble offset stays bounded under full pressure',async()=>{
const {dribbleControlProfile}=await import('../src/gameplay-tuning.js'); assert.ok(Math.abs(dribbleControlProfile({attributes:{control:99}},12,1,1).shieldOffset)<=0.09);
});


test('P27 Lot86: nonfinite spin input safely returns finite acceleration',async()=>{
const {spinAcceleration}=await import('../src/gameplay-tuning.js'); const a=spinAcceleration({x:NaN,z:Infinity},NaN); assert.ok(Number.isFinite(a.x)&&Number.isFinite(a.z));
});


test('P27 Lot87: dominant foot remains neutral for matching foot',async()=>{
const {dominantFootFactor}=await import('../src/gameplay-tuning.js'); assert.equal(dominantFootFactor({preferredFoot:'left'},'left'),1);
});


test('P27 Lot88: weak-foot spin is lower than strong-foot spin',async()=>{
const {shotSpin}=await import('../src/gameplay-tuning.js'); const p={preferredFoot:'left',attributes:{shooting:75,control:75}}; assert.ok(shotSpin(p,'right',0.8,1)<shotSpin(p,'left',0.8,1));
});


test('P27 Lot89: tackle physical resistance is monotonic in strength',async()=>{
const {tackleControlScore}=await import('../src/gameplay-tuning.js'); const d={attributes:{defense:70,tackling:70}},v=n=>({attributes:{control:60,strength:n,balance:60}}); assert.ok(tackleControlScore(d,v(90),0.8,3)<tackleControlScore(d,v(40),0.8,3));
});


test('P27 Lot90: tackle physical resistance is monotonic in balance',async()=>{
const {tackleControlScore}=await import('../src/gameplay-tuning.js'); const d={attributes:{defense:70,tackling:70}},v=n=>({attributes:{control:60,strength:60,balance:n}}); assert.ok(tackleControlScore(d,v(90),0.8,3)<tackleControlScore(d,v(40),0.8,3));
});


test('P27 Lot91: defensive role factor is finite for unknown roles',async()=>{
const {roleActionFactor}=await import('../src/gameplay-tuning.js'); assert.equal(roleActionFactor({role:'UNKNOWN'},'tackle'),1);
});


test('P27 Lot92: duel mass remains bounded',async()=>{
const {duelContactProfile}=await import('../src/gameplay-tuning.js'); assert.ok(duelContactProfile({attributes:{strength:99,balance:99}},{}).mass<=1.42);
});


test('P27 Lot93: duel carrier retention stays inside its floor and ceiling',async()=>{
const {duelContactProfile}=await import('../src/gameplay-tuning.js'); const r=duelContactProfile({attributes:{control:99,balance:99}}, {},0).carrierRetention; assert.ok(r>=0.58&&r<=0.94);
});


test('P27 Lot94: keeper reach has a hard minimum',async()=>{
const {goalkeeperSaveReach}=await import('../src/gameplay-tuning.js'); assert.ok(goalkeeperSaveReach(100,{},100)>=1.05);
});


test('P27 Lot95: keeper reach decreases when shot velocity rises',async()=>{
const {goalkeeperSaveReach}=await import('../src/gameplay-tuning.js'); const g={attributes:{defense:60}}; assert.ok(goalkeeperSaveReach(2,g,18)<goalkeeperSaveReach(2,g,6));
});


test('P27 Lot96: accuracy remains within guaranteed bounds',async()=>{
const {skillAccuracy}=await import('../src/gameplay-tuning.js'); assert.ok(skillAccuracy({attributes:{passing:1}},'passing',1,'left')>=0.48&&skillAccuracy({attributes:{passing:99}},'passing',0,'right')<=1);
});


test('P27 Lot97: higher passing rating improves accuracy',async()=>{
const {skillAccuracy}=await import('../src/gameplay-tuning.js'); assert.ok(skillAccuracy({attributes:{passing:90}},'passing')>skillAccuracy({attributes:{passing:25}},'passing'));
});


test('P27 Lot98: shooting rating improves shot power',async()=>{
const {shootingPowerFactor}=await import('../src/gameplay-tuning.js'); assert.ok(shootingPowerFactor({attributes:{shooting:90}})>shootingPowerFactor({attributes:{shooting:20}}));
});


test('P27 Lot99: passing rating improves pass power',async()=>{
const {passingPowerFactor}=await import('../src/gameplay-tuning.js'); assert.ok(passingPowerFactor({attributes:{passing:90}})>passingPowerFactor({attributes:{passing:20}}));
});


test('P27 Lot100: stamina speed factor preserves full energy',async()=>{
const {staminaSpeedFactor}=await import('../src/stamina.js'); assert.equal(staminaSpeedFactor(1),1);
});


test('P27 Lot101: stamina speed factor has a playable floor',async()=>{
const {staminaSpeedFactor}=await import('../src/stamina.js'); assert.ok(staminaSpeedFactor(0)>=0.72);
});


test('P27 Lot102: stamina speed factor increases with energy',async()=>{
const {staminaSpeedFactor}=await import('../src/stamina.js'); assert.ok(staminaSpeedFactor(0.8)>staminaSpeedFactor(0.2));
});


test('P27 Lot103: stamina acceleration factor is monotonic',async()=>{
const {staminaAccelerationFactor}=await import('../src/stamina.js'); assert.ok(staminaAccelerationFactor(0.9)>staminaAccelerationFactor(0.3));
});


test('P27 Lot104: stamina update never exceeds one',async()=>{
const {updateStamina}=await import('../src/stamina.js'); const p={stamina:0.99}; updateStamina(p,0.1,{sprinting:false,endurance:99}); assert.ok(p.stamina<=1);
});


test('P27 Lot105: stamina update never drops below zero',async()=>{
const {updateStamina}=await import('../src/stamina.js'); const p={stamina:0.01}; updateStamina(p,0.1,{sprinting:true,effort:1.8,endurance:1}); assert.ok(p.stamina>=0);
});


test('P27 Lot106: negative delta leaves stamina unchanged',async()=>{
const {updateStamina}=await import('../src/stamina.js'); const p={stamina:0.6}; updateStamina(p,-1,{sprinting:true}); assert.equal(p.stamina,0.6);
});


test('P27 Lot107: invalid delta leaves stamina unchanged',async()=>{
const {updateStamina}=await import('../src/stamina.js'); const p={stamina:0.6}; updateStamina(p,NaN,{sprinting:true}); assert.equal(p.stamina,0.6);
});


test('P27 Lot108: recovery is faster below the low-energy threshold',async()=>{
const {updateStamina}=await import('../src/stamina.js'); const a={stamina:0.2},b={stamina:0.8}; updateStamina(a,0.1);updateStamina(b,0.1);assert.ok(a.stamina-0.2>b.stamina-0.8);
});


test('P27 Lot109: effort scales sprint drain',async()=>{
const {updateStamina}=await import('../src/stamina.js'); const a={stamina:0.8},b={stamina:0.8};updateStamina(a,0.1,{sprinting:true,effort:1.6});updateStamina(b,0.1,{sprinting:true,effort:0.6});assert.ok(a.stamina<b.stamina);
});


test('P27 Lot110: all gameplay output helpers return finite bounded values on missing profiles',async()=>{
const {paceSpeedFactor,paceAccelerationRate,shootingPowerFactor,passingPowerFactor,firstTouchRetention,skillAccuracy}=await import('../src/gameplay-tuning.js'); const p={}; for(const v of [paceSpeedFactor(p),paceAccelerationRate(p),shootingPowerFactor(p),passingPowerFactor(p),firstTouchRetention(p,5),skillAccuracy(p)]) assert.ok(Number.isFinite(v));
});


test('first touch accounts for receiver momentum and rewards balance', async () => {
  const { firstTouchProfile } = await import('../src/gameplay-tuning.js');
  const calm = firstTouchProfile({ attributes: { control: 78, balance: 80 } }, 7, 0.7, 0, 0, 'right', 0);
  const moving = firstTouchProfile({ attributes: { control: 78, balance: 80 } }, 7, 0.7, 0, 0, 'right', 9);
  const unstable = firstTouchProfile({ attributes: { control: 78, balance: 25 } }, 7, 0.7, 0, 0, 'right', 9);
  assert.ok(moving.retention > calm.retention, 'running into the reception should make the first touch less clean');
  assert.ok(unstable.retention > moving.retention, 'balance should absorb part of the receiver momentum');
  assert.ok(moving.momentumPenalty > 0 && moving.momentumPenalty <= 0.07);
});

test('physics records receiver speed when cushioning a moving-ball reception', () => {
  const receiver = {
    team: 'blue', role: 'MID', preferredFoot: 'right',
    attributes: { control: 80, balance: 75 }, pos: { x: 0, z: 0 }, vel: { x: 0, z: 5 },
    facing: 0, actionCooldown: 0,
    triggerAnim() {}
  };
  const ball = {
    owner: null, lastTouchTeam: 'red',
    pos: { x: 0, y: PITCH.BALL_R, z: 0.12 },
    vel: { x: 0, y: 0, z: -6, set(x, y, z) { this.x = x; this.y = y; this.z = z; }, multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; } },
    syncVisual() {}
  };
  new PhysicsEngine().stepBall(ball, [receiver], 0.01);
  assert.equal(ball.owner, receiver);
  assert.equal(receiver.firstTouchReceiverSpeed, 5);
});


test('first-touch animation uses the actual contact foot and balances on the opposite leg', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/player.js', import.meta.url), 'utf8');
  assert.match(source, /const contactLeft = this\.firstTouchFoot === 'left'/);
  assert.match(source, /const contactLeg = contactLeft \? v\.leftLeg : v\.rightLeg/);
  assert.match(source, /const supportLeg = contactLeft \? v\.rightLeg : v\.leftLeg/);
  assert.match(source, /poorTouch = 1 - quality/);
  assert.match(source, /pressure = THREE\.MathUtils\.clamp\(this\.firstTouchPressure/);
});
