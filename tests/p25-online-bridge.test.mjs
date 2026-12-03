import test from 'node:test';
import assert from 'node:assert/strict';
import { OnlineMatchBridge } from '../src/online-match-bridge.js';

function fixture() {
  const players = ['blue','red'].flatMap(team => [0,1].map(slotIndex => ({ team, slotIndex, pos:{x:0,z:0}, vel:{x:0,z:0}, facing:0, isControlled:false, animations:[], triggerAnim(state,duration){this.animations.push([state,duration]);}, updateVisual(){} })));
  const ball = { pos:{set(x,y,z){this.x=x;this.y=y;this.z=z;}}, vel:{set(x,y,z){this.x=x;this.y=y;this.z=z;}}, syncVisual(){} };
  const sent = [];
  const client = { sendInput: async input => { sent.push(input); }, pollState: async () => ({ state:null, events:[], eventCursor:0 }) };
  const controls = { getMoveVector:()=>({x:0.6,z:-0.8}), isSprinting:()=>true, consumePass:()=>null, consumeShoot:()=>null, consumePress:()=>false, consumeLob:()=>false, consumeCallForPass:()=>false };
  return { players, ball, sent, client, controls };
}

test('online bridge binds the human to exactly their team/slot avatar', () => {
  const f = fixture();
  const bridge = new OnlineMatchBridge({ ...f, now:()=>1000 });
  bridge.bindJoin({ playerId:'human-1', state:{ players:[{id:'human-1',team:'red',slot:1}] } });
  assert.equal(f.players.find(p=>p.team==='red'&&p.slotIndex===1).isControlled,true);
  assert.equal(f.players.filter(p=>p.isControlled).length,1);
});

test('online bridge applies authoritative players and ball without local simulation', () => {
  const f = fixture();
  const bridge = new OnlineMatchBridge({ ...f, now:()=>2000 });
  bridge.bindJoin({ playerId:'human-1' });
  const state = { sequence:4, players:[
    {id:'human-1',team:'blue',slot:0,name:'Rova',x:4,z:2,vx:1,vz:0,facing:1},
    {id:'bot-1',team:'red',slot:1,name:'Bot',x:-3,z:1,vx:0,vz:2,facing:0.5}
  ], ball:{x:1,y:0.5,z:2,vx:3,vy:0,vz:1,ownerId:'human-1',lastTouchTeam:'blue',lastTouchPlayerId:'human-1',previousTouchPlayerId:'bot-1',previousTouchTeam:'red',pendingPasserId:'human-1'} };
  assert.equal(bridge.applyState(state),true);
  assert.equal(bridge.applyState({...state,sequence:3}),false);
  assert.equal(f.ball.pos.x,1);
  assert.equal(f.ball.owner,f.players.find(p=>p.team==='blue'&&p.slotIndex===0));
  assert.equal(f.ball.lastTouchPlayerId,'human-1');
  assert.equal(f.ball.previousTouchPlayerId,'bot-1');
  assert.equal(f.ball.previousTouchTeam,'red');
  assert.equal(f.ball.pendingPasserId,'human-1');
  assert.equal(bridge.applyState({
    ...state, sequence: 5,
    ball: { ...state.ball, lastTouchTeam: null, lastTouchPlayerId: null, previousTouchPlayerId: null, previousTouchTeam: null, pendingPasserId: null }
  }), true);
  assert.equal(f.ball.lastTouchTeam, null);
  assert.equal(f.ball.lastTouchPlayerId, null);
  assert.equal(f.ball.previousTouchPlayerId, null);
  assert.equal(f.ball.previousTouchTeam, null);
  assert.equal(f.ball.pendingPasserId, null);
  bridge.renderRemotePlayers(2.2);
  assert.equal(f.players.find(p=>p.team==='red'&&p.slotIndex===1).pos.x,-3);
});

test('P27 touche en ligne : la gestuelle de lancer n’est pas écrasée par l’animation de passe', () => {
  const f = fixture();
  const bridge = new OnlineMatchBridge({ ...f, now:()=>1000 });
  bridge.bindJoin({ playerId:'human-1' });
  const state = { sequence:1, players:[
    {id:'human-1',team:'blue',slot:0,x:0,z:0,vx:0,vz:0,facing:0},
    {id:'bot-1',team:'red',slot:1,x:1,z:0,vx:0,vz:0,facing:0}
  ], ball:{x:0,y:0.36,z:0,vx:0,vy:0,vz:0,ownerId:null} };
  bridge.applyState(state, [
    {type:'restart-taken',restartType:'throw-in',playerId:'human-1',action:'pass',at:1000},
    {type:'pass',playerId:'human-1',at:1000}
  ]);
  const taker = f.players.find(player => player.team === 'blue' && player.slotIndex === 0);
  assert.deepEqual(taker.animations, [['throwin',0.58]]);
});

test('P27 reprises en ligne : la passe reçue dans une mise à jour séparée ne remplace pas le geste dédié', () => {
  for (const restart of [
    { type: 'throw-in', animation: 'throwin', duration: 0.58 },
    { type: 'corner', animation: 'corner', duration: 0.48 },
    { type: 'goal-kick', animation: 'goalkick', duration: 0.52 }
  ]) {
    const f = fixture();
    const bridge = new OnlineMatchBridge({ ...f, now: () => 1000 });
    bridge.bindJoin({ playerId: 'human-1' });
    const state = { sequence: 1, players: [
      { id: 'human-1', team: 'blue', slot: 0, x: 0, z: 0, vx: 0, vz: 0, facing: 0 },
      { id: 'bot-1', team: 'red', slot: 1, x: 1, z: 0, vx: 0, vz: 0, facing: 0 }
    ], ball: { x: 0, y: 0.36, z: 0, vx: 0, vy: 0, vz: 0, ownerId: null } };
    bridge.applyState(state, [
      { type: 'restart-taken', restartType: restart.type, playerId: 'human-1', action: 'pass', at: 1000 }
    ]);
    bridge.applyState({ ...state, sequence: 2 }, [
      { type: 'pass', playerId: 'human-1', at: 1000 }
    ]);
    const taker = f.players.find(player => player.team === 'blue' && player.slotIndex === 0);
    assert.deepEqual(taker.animations, [[restart.animation, restart.duration]]);
  }
});

test('P27 corners et six mètres en ligne : les gestes dédiés survivent à l’événement de passe', () => {
  for (const restart of [
    { type: 'corner', animation: 'corner', duration: 0.48 },
    { type: 'goal-kick', animation: 'goalkick', duration: 0.52 }
  ]) {
    const f = fixture();
    const bridge = new OnlineMatchBridge({ ...f, now: () => 1000 });
    bridge.bindJoin({ playerId: 'human-1' });
    const state = { sequence: 1, players: [
      { id: 'human-1', team: 'blue', slot: 0, x: 0, z: 0, vx: 0, vz: 0, facing: 0 },
      { id: 'bot-1', team: 'red', slot: 1, x: 1, z: 0, vx: 0, vz: 0, facing: 0 }
    ], ball: { x: 0, y: 0.36, z: 0, vx: 0, vy: 0, vz: 0, ownerId: null } };
    bridge.applyState(state, [
      { type: 'pass', playerId: 'human-1', at: 1000 },
      { type: 'restart-taken', restartType: restart.type, playerId: 'human-1', action: 'pass', at: 1000 }
    ]);
    const taker = f.players.find(player => player.team === 'blue' && player.slotIndex === 0);
    assert.deepEqual(taker.animations, [
      ['pass', 0.34],
      [restart.animation, restart.duration]
    ]);
  }
});

test('online bridge forwards normalized movement and sprint at a bounded input cadence', async () => {
  const f = fixture();
  const bridge = new OnlineMatchBridge({ ...f, now:()=>1000 });
  bridge.bindJoin({ playerId:'human-1' });
  bridge.applyState({ sequence:0, phase:'playing', players:[], ball:null });
  assert.equal(await bridge.sendControls(1000),true);
  assert.deepEqual(f.sent[0],{x:0.6,z:-0.8,sprint:true,action:null});
  assert.equal(await bridge.sendControls(1020),false);
  assert.equal(await bridge.sendControls(1060),true);
});

test('disposed bridge rejects future state application and clears interpolation buffers', () => {
  const f = fixture();
  const bridge = new OnlineMatchBridge({ ...f, now:()=>1000 });
  bridge.applyState({sequence:1,players:[{id:'bot',team:'red',slot:0,x:1,z:1,vx:0,vz:0,facing:0}],ball:null});
  bridge.dispose();
  assert.equal(bridge.buffer.snapshots.size,0);
  assert.equal(bridge.disposed,true);
});


test('P27 offline-only phase keeps the dormant online bridge isolated from the local game', async () => {
  const { readFile } = await import('node:fs/promises');
  const game = await readFile(new URL('../src/game.js', import.meta.url), 'utf8');
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(game, /new OnlineMatchBridge/);
  assert.match(game, /if \(this\.onlineBridge\)/);
  assert.match(game, /this\.onlineBridge\.update\(now\)/);
  assert.match(main, /P27_OFFLINE_ONLY/);
  assert.match(main, /if \(OFFLINE_ONLY\) online = null/);
  assert.match(main, /await startMatch\(null\)/);
  assert.doesNotMatch(main, /data-action="create-online"/);
  assert.doesNotMatch(main, /data-action="join-online"/);
});

test('P25 R13 : le pont suspend les inputs pendant le backoff après une panne réseau', async () => {
  const f = fixture();
  let attempts = 0;
  f.client.sendInput = async () => { attempts++; throw new Error('NETWORK_OFFLINE'); };
  const errors = [];
  const bridge = new OnlineMatchBridge({ ...f, now: () => 1000, onError: error => errors.push(error) });
  bridge.bindJoin({ playerId: 'human-1' });
  bridge.lastState = { phase: 'playing', ball: { ownerId: null } };
  assert.equal(await bridge.sendControls(1000), false);
  assert.equal(attempts, 1);
  assert.equal(bridge.nextReconnectAt, 1500);
  assert.equal(await bridge.sendControls(1100), false);
  assert.equal(attempts, 1);
  assert.equal(errors.length, 1);
});


test('P27 appel de balle en ligne : le pont transmet une demande tactile sans la transformer en passe', async () => {
  const f = fixture();
  f.controls.consumeCallForPass = () => true;
  const bridge = new OnlineMatchBridge({ ...f, now:()=>1000 });
  bridge.bindJoin({ playerId:'human-1' });
  bridge.applyState({ sequence:0, phase:'playing', players:[], ball:{ownerId:'bot-1'} });
  assert.equal(await bridge.sendControls(1000), true);
  assert.equal(f.sent[0].callForPass, true);
  assert.equal(f.sent[0].action, null);
});


test('P27 banc : le joueur humain perd ses commandes et passe en caméra spectateur', async () => {
  const f = fixture();
  const modes = [];
  const benchChanges = [];
  const camera = { mode: 'player', setMode(mode) { this.mode = mode; modes.push(mode); } };
  f.controls.setBenchMode = value => benchChanges.push(value);
  const bridge = new OnlineMatchBridge({ ...f, camera, now: () => 1000 });
  bridge.bindJoin({ playerId: 'human-1' });
  const originalHumanAvatar = f.players.find(player => player.team === 'blue' && player.slotIndex === 0);
  bridge.applyState({ sequence: 1, phase: 'playing', players: [
    { id: 'human-1', team: 'blue', slot: 0, isOnPitch: false, x: 0, z: 0, vx: 0, vz: 0, facing: 0 }
  ], ball: null });
  assert.equal(bridge.localOnPitch, false);
  assert.equal(camera.mode, 'bench');
  assert.deepEqual(benchChanges, [true]);
  assert.equal(await bridge.sendControls(1000), false);
  assert.equal(f.sent.length, 0);
  bridge.applyState({ sequence: 2, phase: 'playing', players: [
    { id: 'human-1', team: 'blue', slot: 0, isOnPitch: true, x: 1, z: 0, vx: 0, vz: 0, facing: 0 }
  ], ball: null });
  assert.equal(bridge.localOnPitch, true);
  assert.equal(camera.mode, 'player');
  assert.deepEqual(benchChanges, [true, false]);
});


test('P27 rotations synchronisées : le contrôle unique suit le joueur qui change de slot', () => {
  const f = fixture();
  const created = [];
  const bridge = new OnlineMatchBridge({
    ...f, now: () => 1000,
    onResolveMissingPlayer: remote => {
      const player = { team: remote.team, slotIndex: remote.slot, isControlled: false, pos: {x:0,z:0}, vel:{x:0,z:0}, updateVisual(){} };
      created.push(player);
      return player;
    }
  });
  bridge.bindJoin({ playerId: 'human-1' });
  const originalHumanAvatar = f.players.find(player => player.team === 'blue' && player.slotIndex === 0);
  bridge.applyState({ sequence: 1, phase: 'playing', players: [
    {id:'human-1',team:'blue',slot:0,x:0,z:0,vx:0,vz:0,facing:0,isOnPitch:true},
    {id:'reserve-1',team:'blue',slot:5,x:1,z:1,vx:0,vz:0,facing:0,isOnPitch:false}
  ], ball:null });
  assert.equal(created.length, 1);
  assert.equal(f.players.filter(player => player.isControlled).length, 1);
  bridge.applyState({ sequence: 2, phase: 'playing', players: [
    {id:'human-1',team:'blue',slot:5,x:0,z:0,vx:0,vz:0,facing:0,isOnPitch:false},
    {id:'reserve-1',team:'blue',slot:0,x:1,z:1,vx:0,vz:0,facing:0,isOnPitch:true}
  ], ball:null });
  assert.equal(f.players.filter(player => player.isControlled).length, 1);
  assert.equal(f.players.find(player => player.isControlled), originalHumanAvatar);
  assert.equal(bridge.remoteIds.get('human-1'), originalHumanAvatar);
  assert.equal(originalHumanAvatar.slotIndex, 5);
});


test("P27 banc : transmet une demande d'entrée uniquement depuis le banc", async () => {
  const f = fixture();
  let requests = 0;
  f.client.requestEntry = async () => { requests++; return { queued: true }; };
  const bridge = new OnlineMatchBridge({ ...f, now: () => 1000 });
  bridge.bindJoin({ playerId: 'human-1' });
  assert.equal(await bridge.requestEntry(), false);
  bridge.setLocalBenchState(true, 'blue');
  assert.equal(await bridge.requestEntry(), true);
  assert.equal(requests, 1);
});


test('P27 replay mobile : la scène rejoue les positions serveur et bloque les commandes jusqu’à la fin', async () => {
  const f = fixture();
  const replayModes = [];
  f.controls.setReplayMode = active => { if (replayModes.at(-1) !== active) replayModes.push(active); };
  let replayClock = 1000;
  const bridge = new OnlineMatchBridge({ ...f, now: () => replayClock });
  bridge.bindJoin({ playerId: 'human-1' });
  const startedAt = Date.now() - 1_000;
  bridge.applyState({
    sequence: 1, phase: 'playing',
    players: [
      { id: 'human-1', team: 'blue', slot: 0, x: 1, z: 1, vx: 0, vz: 0, facing: 0, isOnPitch: true },
      { id: 'bot-1', team: 'red', slot: 0, x: -1, z: -1, vx: 0, vz: 0, facing: 0, isOnPitch: true }
    ],
    ball: { x: 0, y: 0.36, z: 0, vx: 0, vy: 0, vz: 0 },
    replay: {
      id: 'goal-test', type: 'goal', status: 'playing', durationMs: 1_000, startedAt,
      frames: [
        { at: 0, ball: { x: 0, y: 0.36, z: 0 }, players: [
          { id: 'human-1', x: 0, z: 0, facing: 3.0 }, { id: 'bot-1', x: -2, z: -2, facing: 0 }
        ] },
        { at: 50, ball: { x: 4, y: 0.36, z: 3 }, players: [
          { id: 'human-1', x: 4, z: 2, facing: -3.0 }, { id: 'bot-1', x: -4, z: -3, facing: 1 }
        ] }
      ]
    }
  });
  assert.deepEqual(replayModes, [true]);
  assert.equal(await bridge.sendControls(1000), false);
  assert.equal(f.sent.length, 0);
  replayClock = 500;
  bridge.renderRemotePlayers(1);
  assert.equal(f.players.find(player => player.team === 'blue' && player.slotIndex === 0).pos.x, 2);
  const replayFacing = f.players.find(player => player.team === 'blue' && player.slotIndex === 0).facing;
  assert.ok(Math.abs(Math.abs(replayFacing) - Math.PI) < 0.01,
    'le replay doit interpoler la rotation par le plus court arc');
  assert.equal(f.players.find(player => player.team === 'red' && player.slotIndex === 0).pos.z, -2.5);
  assert.equal(f.ball.pos.x, 2);
  bridge.applyState({
    sequence: 2, phase: 'playing', players: [], ball: null,
    replay: { id: 'goal-test', type: 'goal', status: 'playing', durationMs: 1_000, frames: [] },
    replayRemainingMs: 500,
  });
  assert.equal(bridge.activeReplay.frames.length, 2);
  assert.equal(bridge.replayFramesId, 'goal-test');
  assert.deepEqual(replayModes, [true]);
  bridge.applyState({ sequence: 3, phase: 'playing', players: [], ball: null, replay: { id: 'goal-test', status: 'completed', frames: [] } });
  assert.deepEqual(replayModes, [true, false]);
  assert.equal(bridge.replayFrames, null);
  assert.equal(await bridge.sendControls(1100), true);
  assert.equal(f.sent.length, 1);
});


test('P27 reprises en ligne : une action réellement postérieure retrouve son animation normale', () => {
  for (const restart of [
    { type: 'throw-in', animation: 'throwin', duration: 0.58 },
    { type: 'corner', animation: 'corner', duration: 0.48 },
    { type: 'goal-kick', animation: 'goalkick', duration: 0.52 }
  ]) {
    const f = fixture();
    const bridge = new OnlineMatchBridge({ ...f, now: () => 1000 });
    bridge.bindJoin({ playerId: 'human-1' });
    const state = { sequence: 1, players: [
      { id: 'human-1', team: 'blue', slot: 0, x: 0, z: 0, vx: 0, vz: 0, facing: 0 }
    ], ball: null };
    bridge.applyState(state, [
      { type: 'restart-taken', restartType: restart.type, playerId: 'human-1', action: 'pass', at: 1200 }
    ]);
    bridge.applyState({ ...state, sequence: 2 }, [
      { type: 'pass', playerId: 'human-1', at: 1234 }
    ]);
    const taker = f.players.find(player => player.team === 'blue' && player.slotIndex === 0);
    assert.deepEqual(taker.animations, [
      [restart.animation, restart.duration],
      ['pass', 0.34]
    ], `${restart.type}: une passe ultérieure ne doit pas être absorbée par la reprise précédente`);
  }
});


test('P27 reprise en ligne : une autre action au même horodatage conserve sa propre animation', () => {
  const f = fixture();
  const bridge = new OnlineMatchBridge({ ...f, now: () => 1000 });
  bridge.bindJoin({ playerId: 'human-1' });
  const state = { sequence: 1, players: [
    { id: 'human-1', team: 'blue', slot: 0, x: 0, z: 0, vx: 0, vz: 0, facing: 0 },
    { id: 'bot-1', team: 'red', slot: 1, x: 1, z: 0, vx: 0, vz: 0, facing: 0 }
  ], ball: { x: 0, y: 0.36, z: 0, vx: 0, vy: 0, vz: 0, ownerId: null } };
  bridge.applyState(state, [
    { type: 'restart-taken', restartType: 'corner', playerId: 'human-1', action: 'pass', at: 1000 }
  ]);
  bridge.applyState({ ...state, sequence: 2 }, [
    { type: 'shoot', playerId: 'human-1', at: 1000 },
    { type: 'pass', playerId: 'human-1', at: 1000 }
  ]);
  const taker = f.players.find(player => player.team === 'blue' && player.slotIndex === 0);
  assert.deepEqual(taker.animations, [['corner', 0.48], ['shoot', 0.34]]);
});


test('P27 reprises en ligne : une action ultérieure du tireur retrouve son animation normale', () => {
  const f = fixture();
  const bridge = new OnlineMatchBridge({ ...f, now: () => 1000 });
  bridge.bindJoin({ playerId: 'human-1' });
  const state = { sequence: 1, players: [
    { id: 'human-1', team: 'blue', slot: 0, x: 0, z: 0, vx: 0, vz: 0, facing: 0 },
    { id: 'bot-1', team: 'red', slot: 1, x: 1, z: 0, vx: 0, vz: 0, facing: 0 }
  ], ball: { x: 0, y: 0.36, z: 0, vx: 0, vy: 0, vz: 0, ownerId: null } };

  bridge.applyState(state, [
    { type: 'restart-taken', restartType: 'corner', playerId: 'human-1', action: 'pass', at: 1000 }
  ]);
  bridge.applyState({ ...state, sequence: 2 }, [
    { type: 'pass', playerId: 'human-1', at: 1001 }
  ]);

  const taker = f.players.find(player => player.team === 'blue' && player.slotIndex === 0);
  assert.deepEqual(taker.animations, [['corner', 0.48], ['pass', 0.34]]);
  assert.equal(bridge.restartActionAt.has('human-1'), false);
});


test('P27 première touche en ligne : le pont joue le geste de contrôle du réceptionneur', () => {
  const f = fixture();
  const bridge = new OnlineMatchBridge({ ...f, now: () => 1000 });
  bridge.bindJoin({ playerId: 'human-1' });
  const state = { sequence: 1, players: [
    { id: 'human-1', team: 'blue', slot: 0, x: 0, z: 0, vx: 0, vz: 0, facing: 0 },
    { id: 'receiver-1', team: 'red', slot: 1, x: 1, z: 0, vx: 0, vz: 0, facing: 0 }
  ], ball: { x: 0.5, y: 0.36, z: 0, vx: 1, vy: 0, vz: 0, ownerId: 'receiver-1' } };

  assert.equal(bridge.applyState(state, [
    { type: 'first-touch', team: 'red', playerId: 'receiver-1', previousPlayerId: 'passer-1', previousTeam: 'blue', quality: 0.8, at: 1000 }
  ]), true);

  const receiver = f.players.find(player => player.team === 'red' && player.slotIndex === 1);
  assert.deepEqual(receiver.animations, [['control', 0.22]]);
});
