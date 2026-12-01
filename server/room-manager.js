import { resolvePlayerAppearance } from '../src/player-appearance.js';
import { randomBytes, createHash } from 'node:crypto';
import { applyPlayerAction, stepRoomSimulation, resetRoomBall, prepareRoomKickoff } from './simulation.js';
import { resolveMatchClub, cloneMatchTeams } from './club-catalog.js';
import { averageAiShouldAct, averageAiAim, averageAiMovement, roleTacticalOffset, roleTackleProbability } from '../src/average-ai.js';
import { validateRotation } from '../src/rotation-rules.js';
import { buildMatchPerformance } from './player-rating.js';
import { createPeriodStoppageLedger, recordPeriodStoppage, getPeriodStoppage, closePeriodStoppage } from './match-clock.js';
import { chooseSystemReplacement, reconnectDeadline, DEFAULT_RECONNECT_WINDOW_MS } from '../src/match-connectivity.js';
import { createPenaltyShootout, getPenaltyShootoutTurn, getPenaltyControlForPlayer, resolvePenaltyAttempt, getPenaltyShootoutScore, evaluatePenaltyKick } from '../src/penalty-shootout.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const CAREER_ATTRIBUTE_DEFAULTS = Object.freeze({
  pace: 55, shooting: 50, passing: 50, defense: 45, stamina: 55, control: 50,
});

function normalizeCareerAttributes(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(CAREER_ATTRIBUTE_DEFAULTS).map(([key, fallback]) => {
    const raw = Number(value[key]);
    return [key, Number.isFinite(raw) ? clamp(Math.round(raw), 1, 99) : fallback];
  }));
}

// Prévoit le premier point de retombée d'une passe en tenant compte
// de la gravité autoritaire (24 m/s²) et de la traînée horizontale.
function predictPassLanding(ball) {
  const y = Number.isFinite(ball.y) ? ball.y : 0.36;
  const vy = Number.isFinite(ball.vy) ? ball.vy : 0;
  const height = Math.max(0, y - 0.36);
  const flightSeconds = (vy + Math.sqrt(vy * vy + 48 * height)) / 24;
  const horizon = clamp(Number.isFinite(flightSeconds) ? flightSeconds : 0.16, 0.12, 0.55);
  const dragRate = -Math.log(0.84);
  const travelFactor = (1 - Math.exp(-dragRate * horizon)) / dragRate;
  return {
    x: clamp(ball.x + (Number.isFinite(ball.vx) ? ball.vx : 0) * travelFactor, -27, 27),
    z: clamp(ball.z + (Number.isFinite(ball.vz) ? ball.vz : 0) * travelFactor, -16, 16),
    horizon,
  };
}

const EXTRA_TIME_PERIOD_MS = 40_000;
const EXTRA_TIME_BREAK_MS = 15_000;

function stoppagePeriodId(period) {
  return ({ 1: 'first-half', 2: 'second-half', 3: 'extra-time-first', 4: 'extra-time-second' })[period] || 'second-half';
}

function virtualMatchSeconds(room) {
  const realDurationMs = room.durationMinutes * 60_000 + (room.extraTimeEnabled ? EXTRA_TIME_PERIOD_MS * 2 : 0);
  const virtualDurationSeconds = 5_400 + (room.extraTimeEnabled ? 1_800 : 0);
  return Math.max(0, room.elapsedMs / Math.max(1, realDurationMs) * virtualDurationSeconds);
}

function periodAllowance(room, periodId) {
  return getPeriodStoppage(room.stoppageLedger || createPeriodStoppageLedger(), periodId).allowanceRealMs;
}

function hasDecisiveAttack(room) {
  if (room.pendingReplayOpportunity) return true;
  const ball = room.ball;
  const owner = ball.ownerId ? room.players.get(ball.ownerId) : null;
  if (owner && ['blue', 'red'].includes(owner.team)) {
    const direction = room.attackDirection?.[owner.team] || (owner.team === 'blue' ? 1 : -1);
    const distanceToGoal = direction * (28 - owner.x);
    if (distanceToGoal >= 0 && distanceToGoal <= 10 && Math.abs(owner.z) <= 9) return true;
  }
  const shotAge = room.elapsedMs - (Number.isFinite(ball.lastShotAt) ? ball.lastShotAt : -Infinity);
  if (shotAge >= 0 && shotAge <= 2_500 && ['blue', 'red'].includes(ball.lastShotTeam) &&
      Math.hypot(ball.vx, ball.vz) >= 1.2) {
    const direction = room.attackDirection?.[ball.lastShotTeam] || (ball.lastShotTeam === 'blue' ? 1 : -1);
    const distanceToGoal = direction * (28 - ball.x);
    if (ball.vx * direction > 0 && distanceToGoal >= -1 && distanceToGoal <= 15 && Math.abs(ball.z) <= 10) return true;
  }
  return false;
}


/** Authoritative in-memory 5v5 room manager. One input stream controls one avatar. */
export class RoomManager {
  constructor({ now = () => Date.now(), roomTtlMs = 30 * 60_000, disconnectGraceMs = 20_000, reconnectWindowMs = DEFAULT_RECONNECT_WINDOW_MS, kickoffDelayMs = 0, resultStore = null, roomStore = null, careerStore = null, careerSyncQueue = null, progressionStore = null, competitionStore = null } = {}) {
    this.now = now;
    this.roomTtlMs = roomTtlMs;
    this.disconnectGraceMs = disconnectGraceMs;
    this.reconnectWindowMs = clamp(Number(reconnectWindowMs) || DEFAULT_RECONNECT_WINDOW_MS, 1_000, 30_000);
    this.kickoffDelayMs = clamp(Number(kickoffDelayMs) || 0, 0, 3_000);
    this.resultStore = resultStore;
    this.roomStore = roomStore;
    this.careerStore = careerStore;
    this.careerSyncQueue = careerSyncQueue;
    this.progressionStore = progressionStore;
    this.competitionStore = competitionStore;
    this.rooms = new Map();
    this.teamVoiceSignals = new Map();
    this.teamVoiceSignalRates = new Map();
    this.lastCheckpointAt = new Map();
    this.restoreCheckpoints();
  }

  serializeRoom(room) {
    const { players, halftimeUntil, ...state } = room;
    return {
      ...JSON.parse(JSON.stringify(state)),
      players: [...players.values()].map(player => JSON.parse(JSON.stringify(player))),
      halftimeRemainingMs: room.phase === 'halftime' && halftimeUntil !== null ? Math.max(0, halftimeUntil - this.now()) : 0,
    };
  }

  persistRoom(room) {
    if (!this.roomStore) return true;
    try {
      this.roomStore.save(this.serializeRoom(room));
      this.lastCheckpointAt.set(room.id, this.now());
      delete room.checkpointError;
      return true;
    } catch (error) {
      room.checkpointError = String(error?.message || 'ROOM_CHECKPOINT_FAILED').slice(0, 160);
      process.stderr.write(`P27 room checkpoint failed (${room.id}): ${room.checkpointError}\n`);
      return false;
    }
  }

  persistRooms(rooms) {
    const active = rooms.filter(room => ['lobby', 'playing', 'halftime', 'penalty-shootout'].includes(room.phase));
    if (!active.length) return { saved: 0, failed: [] };
    if (!this.roomStore) return { saved: active.length, failed: [] };
    try {
      const snapshots = active.map(room => this.serializeRoom(room));
      this.roomStore.saveMany(snapshots);
      const savedAt = this.now();
      for (const room of active) {
        this.lastCheckpointAt.set(room.id, savedAt);
        delete room.checkpointError;
      }
      return { saved: active.length, failed: [] };
    } catch (error) {
      const reason = String(error?.message || 'ROOM_CHECKPOINT_FAILED').slice(0, 160);
      for (const room of active) {
        room.checkpointError = reason;
        process.stderr.write(`P27 room checkpoint failed (${room.id}): ${reason}\n`);
      }
      return { saved: 0, failed: active.map(room => ({ roomId: room.id, reason })) };
    }
  }

  persistAllRooms() {
    return this.persistRooms([...this.rooms.values()]);
  }

  restoreCheckpoints() {
    if (!this.roomStore) return 0;
    const now = this.now();
    for (const snapshot of this.roomStore.readAll()) {
      if (this.resultStore?.get(snapshot.id)) {
        this.roomStore.delete(snapshot.id);
        continue;
      }
      if (snapshot.phase === 'lobby' && Number.isFinite(snapshot.updatedAt) && now - snapshot.updatedAt > this.roomTtlMs) {
        this.roomStore.delete(snapshot.id);
        continue;
      }
      const players = new Map();
      for (const saved of snapshot.players) {
        if (!saved || typeof saved.id !== 'string' || !saved.id || players.has(saved.id) ||
            !['blue', 'red'].includes(saved.team) || !Number.isSafeInteger(saved.slot)) throw new Error('ROOM_STORE_CORRUPT');
        const isBot = saved.isBot === true;
        players.set(saved.id, {
          ...saved,
          connected: isBot,
          controlMode: isBot ? 'ai' : 'ai',
          aiControlled: !isBot,
          disconnectedAt: isBot ? null : now,
          takeoverUntil: isBot ? null : reconnectDeadline(now, this.reconnectWindowMs),
          lastSeen: now,
          lastCallForPassAt: Number.isFinite(saved.lastCallForPassAt) ? saved.lastCallForPassAt : -Infinity,
          callForPassUntil: 0,
          input: { x: 0, z: 0, sprint: false },
        });
      }
      const { players: _savedPlayers, halftimeRemainingMs = 0, ...state } = snapshot;
      const restoredHalftimeDurationMs = Math.max(0, Number(snapshot.halftimeDurationMs) || 15_000);
      const restoredHalftimeRemainingMs = Math.max(0, Math.min(restoredHalftimeDurationMs, Number(halftimeRemainingMs) || 0));
      const elapsedHalftimeBeforeRecovery = snapshot.phase === 'halftime'
        ? restoredHalftimeDurationMs - restoredHalftimeRemainingMs
        : 0;
      const restoredKickoffRemainingMs = snapshot.kickoffPending === true
        ? Math.max(0, (Number(snapshot.kickoffUntil) || 0) - now)
        : 0;
      const room = {
        ...state, players,
        stoppageLedger: snapshot.stoppageLedger || createPeriodStoppageLedger(),
        goalPauseStartedAt: Number(snapshot.goalPauseMs) > 0 ? now - Math.max(0, (Number(snapshot.replay?.durationMs) || 1_800) - Number(snapshot.goalPauseMs)) : null,
        replay: snapshot.replay?.status === 'playing' ? { ...snapshot.replay, startedAt: now - Math.max(0, (Number(snapshot.replay.durationMs) || 1_800) - Number(snapshot.goalPauseMs)), endsAt: now + Math.max(0, Number(snapshot.goalPauseMs) || 0) } : snapshot.replay,
        pendingReplayOpportunity: snapshot.pendingReplayOpportunity ? { ...snapshot.pendingReplayOpportunity, startedAt: now, lastEventAt: now } : null,
        // Preserve elapsed match time, halftime recovery and any pending kickoff countdown.
        startedAt: snapshot.phase === 'lobby' ? null : now - snapshot.elapsedMs - elapsedHalftimeBeforeRecovery + restoredKickoffRemainingMs,
        lastTickAt: now, updatedAt: now,
        halftimeUntil: snapshot.phase === 'halftime' ? now + restoredHalftimeRemainingMs : null,
        halftimeReady: { blue: snapshot.halftimeReady?.blue === true, red: snapshot.halftimeReady?.red === true },
        events: [...(snapshot.events || []), { type: 'server-recovery', at: snapshot.elapsedMs }],
        sequence: (Number(snapshot.sequence) || 0) + 1,
      };
      this.rooms.set(room.id, room);
      this.persistRoom(room);
    }
    return this.rooms.size;
  }

  create({ name = 'Match rapide', durationMinutes: _requestedDuration = 4, blueClubId = null, redClubId = null, competitionFixtureId = null, extraTimeEnabled = false } = {}) {
    const blueClub = resolveMatchClub(blueClubId, this.competitionStore?.clubs);
    const redClub = resolveMatchClub(redClubId, this.competitionStore?.clubs);
    if (Boolean(blueClub) !== Boolean(redClub)) throw new Error('INVALID_CLUB_MATCHUP');
    if (blueClub && redClub && blueClub.id === redClub.id) throw new Error('INVALID_CLUB_MATCHUP');
    let competitionFixture = null;
    if (competitionFixtureId) {
      competitionFixture = this.competitionStore?.getFixture(competitionFixtureId);
      if (!competitionFixture) throw new Error('COMPETITION_FIXTURE_NOT_FOUND');
      if (!['scheduled','replay-required'].includes(competitionFixture.status)) throw new Error('COMPETITION_FIXTURE_NOT_READY');
      if ([...this.rooms.values()].some(room => room.competitionFixtureId === competitionFixture.id && !room.result))
        throw new Error('COMPETITION_FIXTURE_ALREADY_ASSIGNED');
      if (!blueClub || blueClub.id !== competitionFixture.homeClubId || redClub.id !== competitionFixture.awayClubId) throw new Error('COMPETITION_FIXTURE_MISMATCH');
    }
    const roomId = randomBytes(6).toString('hex');
    const room = {
      id: roomId, name: String(name).trim().slice(0, 36) || 'Match rapide', competitionFixtureId: competitionFixture?.id || null,
      durationMinutes: 4, extraTimeEnabled: extraTimeEnabled === true || competitionFixture?.extraTimeEnabled === true,
      phase: 'lobby', createdAt: this.now(), updatedAt: this.now(),
      startedAt: null, elapsedMs: 0, sequence: 0, players: new Map(),
      period: 1, halftimeUntil: null, halftimeDurationMs: 15_000, halftimeKind: null, halftimeReady: { blue: false, red: false }, stoppageLedger: createPeriodStoppageLedger(), goalPauseStartedAt: null, goalPauseMs: 0, stoppageMs: 0, stoppageRestart: null, kickoffTeam: null, firstKickoffTeam: null, kickoffPlayerId: null, kickoffPending: false, kickoffUntil: 0, kickoffDeadline: 0, kickoffDelayMs: this.kickoffDelayMs, nextKickoffTeam: null, lastTickAt: this.now(), attackDirection: { blue: 1, red: -1 },
      teams: { blue: blueClub, red: redClub },
      nextEventId: 1, result: null, rotationRequests: [], pendingReplayOpportunity: null, periodEndPendingSince: null, penaltyShootout: null, penaltyActions: {}, score: { blue: 0, red: 0 }, ball: { x: 0, y: 0.36, z: 0, vx: 0, vy: 0, vz: 0, ownerId: null, lastTouchTeam: null }, events: [],
    };
    this.rooms.set(roomId, room);
    this.persistRoom(room);
    return this.publicState(room);
  }

  join(roomId, { displayName = 'Joueur', preferredTeam = 'auto', role = null, accountId = null, careerPlayerId = null, careerAttributes = null, appearance = null } = {}) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error('ROOM_NOT_FOUND');
    if (room.phase === 'fulltime') throw new Error('MATCH_ALREADY_FINISHED');

    // A career avatar/account may occupy only one active match, including while
    // disconnected, temporarily AI-controlled, or waiting on the bench.
    const requestedAccountId = typeof accountId === 'string' && accountId ? accountId : null;
    const requestedCareerPlayerId = typeof careerPlayerId === 'string' && careerPlayerId ? careerPlayerId : null;
    if (requestedAccountId || requestedCareerPlayerId) {
      for (const activeRoom of this.rooms.values()) {
        if (activeRoom.phase === 'fulltime') continue;
        for (const participant of activeRoom.players.values()) {
          if (participant.isBot) continue;
          const sameAccount = requestedAccountId && participant.accountId === requestedAccountId;
          const sameCareerPlayer = requestedCareerPlayerId && participant.careerPlayerId === requestedCareerPlayerId;
          if (sameAccount || sameCareerPlayer) throw new Error('HUMAN_ALREADY_IN_ACTIVE_MATCH');
        }
      }
    }

    const humans = { blue: 0, red: 0 };
    for (const player of room.players.values()) if (!player.isBot && player.connected) humans[player.team]++;
    let team = preferredTeam === 'blue' || preferredTeam === 'red' ? preferredTeam : (humans.blue <= humans.red ? 'blue' : 'red');
    if (humans[team] >= 5) team = team === 'blue' ? 'red' : 'blue';
    if (humans[team] >= 5) throw new Error('ROOM_FULL');

    // Human arrivals take the place of a reserve bot first, preserving the 5-player cap.
    const reserve = [...room.players.values()].find(p => p.isBot && p.team === team && p.isOnPitch !== false);
    const usedSlots = new Set([...room.players.values()].filter(p => p.team === team && p !== reserve).map(p => p.slot));
    const slot = reserve?.slot ?? [0,1,2,3,4].find(value => !usedSlots.has(value));
    if (slot === undefined || (!reserve && room.players.size >= 10)) throw new Error('ROOM_FULL');
    if (reserve) room.players.delete(reserve.id);
    const token = randomBytes(24).toString('base64url');
    const matchPlayerId = randomBytes(8).toString('hex');
    const trustedAttributes = accountId ? normalizeCareerAttributes(careerAttributes) : null;
    const player = {
      id: matchPlayerId, token,
      ...(trustedAttributes ? { attributes: trustedAttributes } : {}),
      accountId: typeof accountId === 'string' && accountId.length <= 64 ? accountId : null,
      careerPlayerId: typeof careerPlayerId === 'string' && /^FRP-[0-9]{6}$/.test(careerPlayerId) ? careerPlayerId : null,
      name: String(displayName).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 20) || 'Joueur',
      team, slot, x: team === 'blue' ? -18 + slot * 2 : 18 - slot * 2,
      z: -12 + slot * 6, vx: 0, vz: 0, facing: team === 'blue' ? Math.PI / 2 : -Math.PI / 2,
      role: ['GK','DEF','MID','FWD'].includes(role) ? role : (['GK','DEF','MID','FWD','FWD'][slot] || 'FWD'), isBot: false,
      appearance: resolvePlayerAppearance({ playerId: careerPlayerId || (typeof accountId === 'string' && accountId ? `human-${accountId}` : matchPlayerId), number: slot + 1, team, appearance }),
      isOnPitch: true, matchTimePlayedMs: 0, lastSubstitutedOutAt: null,
      input: { x: 0, z: 0, sprint: false }, lastInputSequence: -1, lastActionAt: 0, lastCallForPassAt: -Infinity, callForPassUntil: 0,
      connected: true, controlMode: 'human', aiControlled: false, lastSeen: this.now(), disconnectedAt: null,
      stats: { passes: 0, completedPasses: 0, shots: 0, tackles: 0, goals: 0, assists: 0, saves: 0, interceptions: 0 },
    };
    room.players.set(player.id, player);
    this.ensureBotCoverage(room);
    room.updatedAt = this.now();
    if (this.teamCounts(room).blue >= 5 && this.teamCounts(room).red >= 5) this.start(room);
    this.persistRoom(room);
    return { token, playerId: player.id, team, slot, state: this.publicState(room) };
  }

  ensureBotCoverage(room) {
    if (room.phase === 'fulltime') return;
    for (const team of ['blue', 'red']) {
      let count = [...room.players.values()].filter(p => p.team === team && p.isOnPitch !== false && (p.connected || p.aiControlled)).length;
      while (count < 5 && room.players.size < 20) {
        const usedSlots = new Set([...room.players.values()].filter(p => p.team === team).map(p => p.slot));
        const slot = [0,1,2,3,4].find(value => !usedSlots.has(value)) ?? count;
        const club = room.teams[team];
        const rosterPlayer = club?.roster?.[slot] || null;
        const id = rosterPlayer ? `bot-${team}-${rosterPlayer.id}` : `bot-${team}-${randomBytes(5).toString('hex')}`;
        room.players.set(id, {
          id, token: null, careerPlayerId: rosterPlayer && club ? `club-${club.id}-${rosterPlayer.id}` : null, name: rosterPlayer?.name || `${team === 'blue' ? 'Académie bleue' : 'Académie rouge'} ${slot + 1}`,
          team, slot, x: team === 'blue' ? -18 + slot * 2 : 18 - slot * 2,
          z: -12 + slot * 6, vx: 0, vz: 0, facing: team === 'blue' ? Math.PI / 2 : -Math.PI / 2,
          role: rosterPlayer?.role || ['GK', 'DEF', 'MID', 'FWD', 'FWD'][slot] || 'MID', isBot: true,
          appearance: resolvePlayerAppearance({ playerId: rosterPlayer?.id || id, number: rosterPlayer?.number || slot + 1, team, appearance: rosterPlayer?.appearance }),
          isOnPitch: true, matchTimePlayedMs: 0, lastSubstitutedOutAt: null,
          input: { x: 0, z: 0, sprint: false }, lastInputSequence: -1, lastActionAt: 0,
          connected: true, controlMode: 'ai', aiControlled: false, lastSeen: this.now(), disconnectedAt: null,
          stats: { passes: 0, completedPasses: 0, shots: 0, tackles: 0, goals: 0, assists: 0, saves: 0, interceptions: 0 },
        });
        count++;
      }
      let benchCount = [...room.players.values()].filter(p => p.team === team && p.isOnPitch === false).length;
      while (benchCount < 2 && room.players.size < 20) {
        const slot = 5 + benchCount;
        const id = `bench-${team}-${randomBytes(5).toString('hex')}`;
        room.players.set(id, {
          id, token: null, name: `${team === 'blue' ? 'Réserve bleue' : 'Réserve rouge'} ${benchCount + 1}`,
          team, slot, x: team === 'blue' ? -18 + benchCount * 3 : 18 - benchCount * 3,
          z: -19.5, vx: 0, vz: 0, facing: team === 'blue' ? Math.PI / 2 : -Math.PI / 2,
          role: ['DEF', 'MID', 'FWD', 'FWD', 'GK'][benchCount] || 'MID', isBot: true,
          appearance: resolvePlayerAppearance({ playerId: id, number: slot + 1, team }),
          isOnPitch: false, matchTimePlayedMs: 0, lastSubstitutedOutAt: null,
          input: { x: 0, z: 0, sprint: false }, lastInputSequence: -1, lastActionAt: 0,
          connected: true, controlMode: 'bench', aiControlled: false, lastSeen: this.now(), disconnectedAt: null,
          stats: { passes: 0, shots: 0, tackles: 0, goals: 0, assists: 0, saves: 0, interceptions: 0 },
        });
        benchCount++;
      }
    }
  }

  replaceDisconnectedHuman(room, player, now = this.now()) {
    if (!player || player.isBot || player.connected || !player.aiControlled || player.isOnPitch === false) return false;
    const replacement = chooseSystemReplacement([...room.players.values()], player);
    const originalSlot = player.slot;
    const originalPosition = { x: player.x, z: player.z, facing: player.facing };
    const elapsedMatchSeconds = virtualMatchSeconds(room);

    if (replacement) {
      player.slot = replacement.slot;
      player.isOnPitch = false;
      player.lastSubstitutedOutAt = elapsedMatchSeconds;
      player.controlMode = 'bench';
      player.aiControlled = false;
      player.input = { x: 0, z: 0, sprint: false };
      player.vx = 0; player.vz = 0;
      replacement.slot = originalSlot;
      replacement.isOnPitch = true;
      replacement.x = originalPosition.x; replacement.z = originalPosition.z; replacement.facing = originalPosition.facing;
      replacement.vx = 0; replacement.vz = 0;
      replacement.input = { x: 0, z: 0, sprint: false };
      replacement.controlMode = 'ai';
      replacement.aiControlled = false;
      player.replacementBotId = replacement.id;
    } else {
      if (room.players.size >= 30) return false;
      const benchSlot = Math.max(4, ...[...room.players.values()].filter(row => row.team === player.team && row.id !== player.id).map(row => row.slot)) + 1;
      player.slot = benchSlot;
      player.isOnPitch = false;
      player.lastSubstitutedOutAt = elapsedMatchSeconds;
      player.controlMode = 'bench';
      player.aiControlled = false;
      player.input = { x: 0, z: 0, sprint: false };
      player.vx = 0; player.vz = 0;
      const replacementId = `bot-disconnect-${player.id}`;
      room.players.set(replacementId, {
        id: replacementId, token: null, name: player.name, team: player.team, slot: originalSlot,
        x: originalPosition.x, z: originalPosition.z, vx: 0, vz: 0, facing: originalPosition.facing,
        role: player.role, isBot: true, isOnPitch: true, matchTimePlayedMs: 0, lastSubstitutedOutAt: null,
        input: { x: 0, z: 0, sprint: false }, lastInputSequence: -1, lastActionAt: 0,
        connected: true, controlMode: 'ai', aiControlled: false, lastSeen: now, disconnectedAt: null,
        stats: { passes: 0, completedPasses: 0, shots: 0, tackles: 0, goals: 0, assists: 0, saves: 0, interceptions: 0 },
      });
      player.replacementBotId = replacementId;
    }

    player.takeoverUntil = null;
    room.rotationRequests = (room.rotationRequests || []).filter(request => request.playerId !== player.id);
    room.events.push({
      type: 'system-replacement', controller: 'system', skill: 'standard',
      playerId: player.id, replacementPlayerId: player.replacementBotId, at: room.elapsedMs,
    });
    room.updatedAt = now;
    room.sequence++;
    this.ensureBotCoverage(room);
    this.persistRoom(room);
    return true;
  }

  updateBots(room) {
    const activePlayers = [...room.players.values()].filter(p => p.isOnPitch !== false && (p.connected || p.aiControlled));
    const bots = activePlayers.filter(p => p.isBot || p.aiControlled);
    const playersByTeam = {
      blue: activePlayers.filter(p => p.team === 'blue'),
      red: activePlayers.filter(p => p.team === 'red'),
    };
    const opponentsByTeam = {
      blue: playersByTeam.red,
      red: playersByTeam.blue,
    };
    const nearestToBallByTeam = {};
    for (const team of ['blue', 'red']) {
      let nearest = null, nearestDistance = Infinity;
      for (const player of playersByTeam[team]) {
        const distance = Math.hypot(player.x - room.ball.x, player.z - room.ball.z);
        if (distance < nearestDistance) { nearest = player; nearestDistance = distance; }
      }
      nearestToBallByTeam[team] = nearest;
    }
    const ball = room.ball;
    for (const bot of bots) {
      const teammates = playersByTeam[bot.team].filter(p => p.id !== bot.id);
      const opponents = opponentsByTeam[bot.team];
      const owner = ball.ownerId ? room.players.get(ball.ownerId) : null;
      const nearestTeammate = nearestToBallByTeam[bot.team];
      const now = this.now();
      let targetX = ball.x, targetZ = ball.z;
      const attackDir = room.attackDirection[bot.team] || (bot.team === 'blue' ? 1 : -1);
      const isGoalKickTaker = room.stoppageRestart?.status === 'ready' &&
        room.stoppageRestart.type === 'goal-kick' && room.stoppageRestart.takerId === bot.id;
      if (bot.role === 'GK' && !isGoalKickTaker) {
        // Le gardien protège d'abord sa ligne et ne sort que sur un ballon proche.
        const goalX = -attackDir * 25.6;
        const danger = (ball.x - goalX) * attackDir < 11 && Math.abs(ball.z) < 10;
        targetX = danger ? Math.max(-27, Math.min(27, ball.x - attackDir * 1.2)) : goalX;
        targetZ = Math.max(-2.9, Math.min(2.9, ball.z * 0.62));
      } else if (owner?.team === bot.team) {
        if (owner.id === bot.id) {
          const goalX = attackDir * 27;
          targetX = goalX; targetZ = Math.max(-2.2, Math.min(2.2, -bot.z * 0.18));
          const goalDistance = Math.hypot(goalX - bot.x, bot.z);
          const pressured = opponents.some(opponent => Math.hypot(opponent.x - bot.x, opponent.z - bot.z) < 3.1);
          const forwardMate = teammates
            .filter(mate => (mate.x - bot.x) * attackDir > 2)
            .sort((a, b) => Math.hypot(a.x - bot.x, a.z - bot.z) - Math.hypot(b.x - bot.x, b.z - bot.z))[0];
          const requestedMate = teammates
            .filter(mate => !mate.isBot && Number.isFinite(mate.callForPassUntil) && mate.callForPassUntil >= now)
            .filter(mate => { const d = Math.hypot(mate.x - bot.x, mate.z - bot.z); return d >= 2.5 && d <= 22; })
            .sort((a, b) => Math.hypot(a.x - bot.x, a.z - bot.z) - Math.hypot(b.x - bot.x, b.z - bot.z))
            .find(mate => {
              const dx = mate.x - bot.x, dz = mate.z - bot.z;
              const lengthSq = dx * dx + dz * dz;
              return !opponents.some(opponent => {
                const t = clamp(((opponent.x - bot.x) * dx + (opponent.z - bot.z) * dz) / lengthSq, 0, 1);
                const nearestX = bot.x + dx * t, nearestZ = bot.z + dz * t;
                return Math.hypot(opponent.x - nearestX, opponent.z - nearestZ) < 1.65;
              });
            });
          const restartType = room.stoppageRestart?.status === 'ready' &&
            room.stoppageRestart.takerId === bot.id
            ? room.stoppageRestart.type
            : null;
          if (restartType && ['throw-in', 'corner', 'goal-kick'].includes(restartType)) {
            // Les reprises arrêtées sont exécutées par une passe adaptée au type de coup de pied.
            const eligibleReceivers = teammates.filter(mate =>
              mate.isOnPitch !== false && (restartType !== 'corner' || mate.role !== 'GK')
            );
            const receiver = eligibleReceivers.sort((a, b) => {
              const score = mate => {
                const distance = Math.hypot(mate.x - bot.x, mate.z - bot.z);
                if (restartType === 'corner') {
                  const deliveryX = bot.x - attackDir * 8;
                  return Math.hypot(mate.x - deliveryX, mate.z * 0.7);
                }
                if (restartType === 'goal-kick') {
                  const roleBias = mate.role === 'MID' ? -2 : mate.role === 'DEF' ? -1 : 0;
                  return distance + roleBias;
                }
                return distance;
              };
              return score(a) - score(b);
            })[0];
            bot.facing = receiver
              ? Math.atan2(receiver.x - bot.x, receiver.z - bot.z)
              : Math.atan2(attackDir, 0);
            if (!bot.aiControlled || averageAiShouldAct(bot, room.elapsedMs, restartType, 0.52)) {
              if (bot.aiControlled) bot.facing = averageAiAim(bot, room.elapsedMs, bot.facing, 'pass');
              if (applyPlayerAction(room, bot, 'pass', now)) { bot.stats.passes++; }
            }
          } else if (goalDistance < 16 && Math.abs(bot.z) < 8) {
            bot.facing = Math.atan2(goalX - bot.x, -bot.z);
            if (!bot.aiControlled || averageAiShouldAct(bot, room.elapsedMs, 'shoot', 0.34)) {
              if (bot.aiControlled) bot.facing = averageAiAim(bot, room.elapsedMs, bot.facing, 'shoot');
              if (applyPlayerAction(room, bot, 'shoot', this.now())) { bot.stats.shots++; }
            }
          } else if (requestedMate) {
            // L'IA moyenne comprend l'appel, mais peut hésiter ou mal ajuster sa passe.
            bot.facing = Math.atan2(requestedMate.x - bot.x, requestedMate.z - bot.z);
            if (!bot.aiControlled || averageAiShouldAct(bot, room.elapsedMs, 'pass-request', 0.46)) {
              if (bot.aiControlled) bot.facing = averageAiAim(bot, room.elapsedMs, bot.facing, 'pass');
              if (applyPlayerAction(room, bot, 'pass', now)) { bot.stats.passes++; }
            }
          } else if (pressured && forwardMate) {
            bot.facing = Math.atan2(forwardMate.x - bot.x, forwardMate.z - bot.z);
            if (!bot.aiControlled || averageAiShouldAct(bot, room.elapsedMs, 'pass-pressure', 0.38)) {
              if (bot.aiControlled) bot.facing = averageAiAim(bot, room.elapsedMs, bot.facing, 'pass');
              if (applyPlayerAction(room, bot, 'pass', this.now())) { bot.stats.passes++; }
            }
          }
        } else {
          const support = roleTacticalOffset(bot.role, bot.slot, 'attack');
          targetX = owner.x + attackDir * support.depth;
          targetZ = Math.max(-13, Math.min(13, owner.z + support.lane));
        }
      } else if (owner && owner.team !== bot.team) {
        // Le plus proche met la pression ; les autres conservent une couverture par ligne.
        if (nearestTeammate.id === bot.id) {
          targetX = owner.x; targetZ = owner.z;
        } else {
          const cover = roleTacticalOffset(bot.role, bot.slot, 'defend');
          targetX = owner.x + attackDir * cover.depth;
          targetZ = Math.max(-13, Math.min(13, owner.z + cover.lane));
        }
      } else if (ball.ownerId === null && ball.pendingPasserId &&
          room.stoppageRestart?.status === 'taken' &&
          room.players.get(ball.pendingPasserId)) {
        // Après une reprise, les joueurs lisent la trajectoire de la première passe :
        // un partenaire attaque le point de réception, les autres ouvrent des solutions.
        const passer = room.players.get(ball.pendingPasserId);
        const landing = predictPassLanding(ball);
        const receiveX = landing.x;
        const receiveZ = landing.z;
        if (bot.team === passer.team) {
          const outfieldMates = playersByTeam[bot.team]
            .filter(mate => mate.id !== passer.id && mate.role !== 'GK');
          const receiverPool = outfieldMates.length
            ? outfieldMates
            : playersByTeam[bot.team].filter(mate => mate.id !== passer.id);
          const receiver = receiverPool
            .slice()
            .sort((a, b) =>
              Math.hypot(a.x - receiveX, a.z - receiveZ) -
              Math.hypot(b.x - receiveX, b.z - receiveZ)
            )[0];
          if (receiver?.id === bot.id) {
            targetX = receiveX;
            targetZ = receiveZ;
          } else {
            const lane = (Number.isInteger(bot.slot) ? bot.slot : 2) - 2;
            const depth = bot.role === 'FWD' ? 5.5 : bot.role === 'DEF' ? -3.5 : 1.8;
            const width = bot.role === 'FWD' ? 2.6 : bot.role === 'DEF' ? 3 : 2.2;
            targetX = receiveX + attackDir * depth;
            targetZ = clamp(receiveZ + lane * width, -14, 14);
          }
        } else {
          const fieldDefenders = opponents.filter(player => player.role !== 'GK');
          const candidates = fieldDefenders.length ? fieldDefenders : opponents;
          const nearestDefender = candidates
            .slice()
            .sort((a, b) => {
              const arrivalTime = player => {
                const speed = player.aiControlled ? 4.6 : 5.2;
                const roleFactor = player.role === 'DEF' ? 1.12 : player.role === 'FWD' ? 0.92 : 1;
                return Math.hypot(player.x - receiveX, player.z - receiveZ) / (speed * roleFactor);
              };
              return arrivalTime(a) - arrivalTime(b);
            })[0];
          if (nearestDefender?.id === bot.id) {
            targetX = receiveX;
            targetZ = receiveZ;
          } else {
            const lane = (Number.isInteger(bot.slot) ? bot.slot : 2) - 2;
            targetX = receiveX - attackDir * (bot.role === 'DEF' ? 3.5 : 1.5);
            targetZ = clamp(receiveZ + lane * 1.8, -13, 13);
          }
        }
      } else if (nearestTeammate.id !== bot.id) {
        const support = roleTacticalOffset(bot.role, bot.slot, 'loose');
        targetX = ball.x + attackDir * support.depth;
        targetZ = Math.max(-13, Math.min(13, ball.z + support.lane));
      }
      const dx = targetX - bot.x, dz = targetZ - bot.z;
      const distance = Math.hypot(dx, dz) || 1;
      const decisionX = Math.abs(dx) < 0.8 ? 0 : dx / distance;
      const decisionZ = Math.abs(dz) < 0.8 ? 0 : dz / distance;
      // L'IA de remplacement reste volontairement moyenne : déplacements plus mesurés et aucun sprint automatique.
      const movement = bot.aiControlled ? averageAiMovement(bot, room.elapsedMs, decisionX, decisionZ) : { x: decisionX, z: decisionZ };
      bot.input = { x: movement.x, z: movement.z, sprint: !bot.aiControlled && distance > 8 };
      if (distance > 0.2) bot.facing = Math.atan2(dx, dz);
      if (bot.role !== 'GK' && owner && owner.team !== bot.team && Math.hypot(owner.x-bot.x, owner.z-bot.z) < 1.5) {
        if (!bot.aiControlled || averageAiShouldAct(bot, room.elapsedMs, 'tackle', roleTackleProbability(bot.role, 0.40))) {
          applyPlayerAction(room, bot, 'tackle', this.now());
        }
      }
    }
  }


  captureReplayFrame(room) {
    const frame = {
      at: room.elapsedMs,
      ball: { ...room.ball },
      players: [...room.players.values()].filter(player => player.isOnPitch !== false).map(player => ({
        id: player.id, team: player.team, x: player.x, z: player.z, y: player.y || 0,
        facing: player.facing, role: player.role,
      })),
    };
    room.replayBuffer ||= [];
    room.replayBuffer.push(frame);
    // Four seconds at 20 authoritative ticks per second, with a small safety margin.
    if (room.replayBuffer.length > 90) room.replayBuffer.splice(0, room.replayBuffer.length - 90);
  }

  beginReplay(room, now, type, durationMs, actionEvents = []) {
    const frames = (room.replayBuffer || []).slice(-Math.ceil(durationMs / 50));
    this.captureReplayFrame(room);
    const replayFrames = [...frames, ...(room.replayBuffer || []).slice(-1)];
    room.replay = {
      id: `${type}-${room.sequence + 1}-${room.score.blue}-${room.score.red}`,
      type, status: 'playing', durationMs,
      startedAt: now, endsAt: now + durationMs, frames: replayFrames,
      score: { ...room.score },
      actionEvents: actionEvents.map(event => ({ type: event.type, at: event.at })),
    };
    room.goalPauseMs = durationMs;
    room.goalPauseStartedAt = now;
    room.events.push({ type: 'replay-start', replayId: room.replay.id, replayType: type, at: room.elapsedMs });
  }

  beginGoalReplay(room, now) {
    this.beginReplay(room, now, 'goal', 4_000);
  }

  start(room) {
    if (room.phase !== 'lobby') return;
    room.phase = 'playing';
    room.startedAt = this.now();
    room.lastTickAt = room.startedAt;
    room.elapsedMs = 0;
    room.firstKickoffTeam = randomBytes(1)[0] % 2 === 0 ? 'blue' : 'red';
    prepareRoomKickoff(room, room.firstKickoffTeam);
  }

  teamCounts(room) {
    const counts = { blue: 0, red: 0 };
    for (const p of room.players.values()) if (p.isOnPitch !== false && (p.connected || p.aiControlled)) counts[p.team]++;
    return counts;
  }

  authenticate(roomId, token) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error('ROOM_NOT_FOUND');
    if (typeof token !== 'string' || token.length < 16) throw new Error('UNAUTHORIZED');
    const player = [...room.players.values()].find(p => typeof p.token === 'string' && p.token.length >= 16 && p.token === token);
    if (!player) throw new Error('UNAUTHORIZED');
    return { room, player };
  }

  sendTeamVoiceSignal(roomId, token, payload = {}) {
    const { room, player } = this.authenticate(roomId, token);
    if (!['playing', 'halftime'].includes(room.phase)) throw new Error('VOICE_MATCH_INACTIVE');
    if (player.isBot || !player.connected || player.aiControlled) throw new Error('VOICE_HUMAN_REQUIRED');
    const targetId = typeof payload.targetId === 'string' ? payload.targetId : '';
    const target = room.players.get(targetId);
    if (!target || target.id === player.id || target.isBot || !target.connected || target.aiControlled || target.team !== player.team) {
      throw new Error('VOICE_TARGET_FORBIDDEN');
    }
    const type = payload.type;
    if (!['offer', 'answer', 'ice-candidate'].includes(type)) throw new Error('VOICE_SIGNAL_INVALID');
    const signal = payload.signal;
    if (!signal || typeof signal !== 'object' || Array.isArray(signal)) throw new Error('VOICE_SIGNAL_INVALID');
    let serialized;
    try { serialized = JSON.stringify(signal); } catch { throw new Error('VOICE_SIGNAL_INVALID'); }
    if (serialized.length > 8_000) throw new Error('VOICE_SIGNAL_TOO_LARGE');
    const now = this.now();
    // ICE negotiation can legitimately emit a burst of candidates, but a
    // single client must not be able to flood every teammate's signal queue.
    for (const [key, timestamps] of this.teamVoiceSignalRates) {
      const recent = timestamps.filter(at => now - at <= 10_000);
      if (recent.length) this.teamVoiceSignalRates.set(key, recent);
      else this.teamVoiceSignalRates.delete(key);
    }
    const rateKey = `${room.id}:${player.id}`;
    const recentSignals = this.teamVoiceSignalRates.get(rateKey) || [];
    if (recentSignals.length >= 80) throw new Error('VOICE_SIGNAL_RATE_LIMITED');
    recentSignals.push(now);
    this.teamVoiceSignalRates.set(rateKey, recentSignals);
    const queue = this.teamVoiceSignals.get(target.id) || [];
    const active = queue.filter(item => now - item.at <= 15_000 && item.roomId === room.id);
    active.push({ roomId: room.id, fromId: player.id, type, signal: JSON.parse(serialized), at: now });
    this.teamVoiceSignals.set(target.id, active.slice(-32));
    return { accepted: true };
  }

  pollTeamVoiceSignals(roomId, token) {
    const { room, player } = this.authenticate(roomId, token);
    if (!['playing', 'halftime'].includes(room.phase)) return { signals: [] };
    if (player.isBot || !player.connected || player.aiControlled) throw new Error('VOICE_HUMAN_REQUIRED');
    const now = this.now();
    const queued = this.teamVoiceSignals.get(player.id) || [];
    const signals = [];
    const remaining = [];
    for (const item of queued) {
      if (now - item.at > 15_000 || item.roomId !== room.id) continue;
      const sender = room.players.get(item.fromId);
      if (!sender || sender.isBot || !sender.connected || sender.aiControlled || sender.team !== player.team) continue;
      signals.push({ fromId: sender.id, type: item.type, signal: item.signal, at: item.at });
    }
    this.teamVoiceSignals.set(player.id, remaining);
    return { signals };
  }

  startPenaltyShootout(room) {
    const fixture = room.competitionFixtureId ? this.competitionStore?.getFixture(room.competitionFixtureId) : null;
    if (!fixture || fixture.stage !== 'knockout' || room.score.blue !== room.score.red || room.penaltyShootout) return false;
    const eligible = team => [...room.players.values()].filter(p => p.team === team && p.isOnPitch !== false)
      .sort((a,b) => (a.slot ?? 0) - (b.slot ?? 0)).slice(0,5);
    const blue = eligible('blue'), red = eligible('red');
    if (blue.length < 5 || red.length < 5) throw new Error('PENALTY_ROSTER_NOT_READY');
    const humanKeeper = team => {
      const p = [...room.players.values()].find(player => player.team === team && player.role === 'GK' && !player.isBot && player.connected && player.isOnPitch !== false);
      return p?.id || null;
    };
    room.penaltyShootout = createPenaltyShootout({
      blueKickers: blue.map(p => p.id), redKickers: red.map(p => p.id),
      blueKeeperId: humanKeeper('blue'), redKeeperId: humanKeeper('red'),
      firstTeam: room.firstKickoffTeam || 'blue',
    });
    room.penaltyActions = {};
    room.phase = 'penalty-shootout';
    room.goalPauseMs = 0; room.stoppageMs = 0; room.kickoffPending = false;
    for (const p of room.players.values()) p.input = { x: 0, z: 0, sprint: false };
    room.events.push({ type: 'penalty-shootout-start', at: room.elapsedMs, firstTeam: room.penaltyShootout.firstTeam });
    room.updatedAt = this.now();
    this.persistRoom(room);
    return true;
  }

  submitPenaltyInput(roomId, token, payload = {}) {
    const { room, player } = this.authenticate(roomId, token);
    if (room.phase !== 'penalty-shootout' || !room.penaltyShootout) throw new Error('PENALTY_NOT_ACTIVE');
    if (!player.connected || player.isBot || player.aiControlled) throw new Error('PENALTY_PLAYER_NOT_AVAILABLE');
    const turn = getPenaltyShootoutTurn(room.penaltyShootout);
    const control = getPenaltyControlForPlayer(room.penaltyShootout, player.id);
    if (!turn || !['shooter','goalkeeper'].includes(control)) throw new Error('PENALTY_NOT_YOUR_TURN');
    const kind = control === 'shooter' ? 'shot' : 'dive';
    const point = payload[kind];
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        point.x < -1 || point.x > 1 || point.y < 0 || point.y > 1) throw new Error('PENALTY_INVALID_INPUT');
    room.penaltyActions[player.id] = kind === 'shot'
      ? { kind, x: point.x, y: point.y, power: Number.isFinite(point.power) ? clamp(point.power, .25, 1) : .7, at: this.now() }
      : { kind, x: point.x, y: point.y, at: this.now() };
    room.updatedAt = this.now();
    return { accepted: true, control, state: this.publicState(room) };
  }

  processPenaltyShootout(room, now) {
    const state = room.penaltyShootout;
    if (!state || state.phase !== 'active') return;
    const turn = getPenaltyShootoutTurn(state);
    if (!turn) return;
    const shooter = room.players.get(turn.shooterId);
    const keeper = turn.goalkeeperId ? room.players.get(turn.goalkeeperId) : null;
    const actions = room.penaltyActions || (room.penaltyActions = {});
    if (!shooter || shooter.isBot || !shooter.connected || shooter.aiControlled) {
      actions[turn.shooterId] ||= { kind: 'shot', x: (Math.random() * 1.4) - .7, y: .2 + Math.random() * .65, power: .55 + Math.random() * .4, at: now };
    }
    if (!keeper || keeper.isBot || !keeper.connected || keeper.aiControlled) {
      const shot = actions[turn.shooterId];
      actions[turn.goalkeeperId || '__system_keeper__'] ||= { kind: 'dive', x: shot ? Math.sign(shot.x) * .75 : (Math.random() < .5 ? -.7 : .7), y: shot?.y ?? .5, at: now };
    }
    const shotAction = actions[turn.shooterId];
    const diveAction = actions[turn.goalkeeperId || '__system_keeper__'];
    if (!shotAction || !diveAction) return;
    const outcome = evaluatePenaltyKick({
      shot: shotAction,
      dive: diveAction,
      shooterAttributes: shooter?.attributes || {},
      goalkeeperAttributes: keeper?.attributes || {},
    });
    room.penaltyShootout = resolvePenaltyAttempt(state, { team: turn.team, scored: outcome.scored });
    room.penaltyActions = {};
    room.events.push({ type: 'penalty-attempt', team: turn.team, shooterId: turn.shooterId, goalkeeperId: turn.goalkeeperId, outcome: outcome.outcome, score: getPenaltyShootoutScore(room.penaltyShootout), at: room.elapsedMs });
    if (room.penaltyShootout.phase === 'complete') {
      const score = getPenaltyShootoutScore(room.penaltyShootout);
      room.penaltyShootoutResult = { blue: score.blue, red: score.red };
      room.phase = 'fulltime';
      room.events.push({ type: 'penalty-shootout-complete', winner: room.penaltyShootout.winner, at: room.elapsedMs });
      this.tryFinalizeResult(room);
    }
    room.updatedAt = now;
  }

  submitInput(roomId, token, payload = {}) {
    const { room, player } = this.authenticate(roomId, token);
    if (room.phase !== 'playing') throw new Error('MATCH_NOT_PLAYING');
    if (!player.connected) throw new Error('PLAYER_DISCONNECTED');
    if (player.isOnPitch === false) throw new Error('PLAYER_ON_BENCH');
    const inputAt = this.now();
    const sequence = payload.sequence;
    if (!Number.isSafeInteger(sequence) || sequence <= player.lastInputSequence) throw new Error('STALE_INPUT');
    const x = payload.x, z = payload.z;
    if (typeof x !== 'number' || typeof z !== 'number' || !Number.isFinite(x) || !Number.isFinite(z)) throw new Error('INVALID_INPUT');
    const magnitude = Math.hypot(x, z);
    const inputScale = Math.max(1, magnitude);
    player.input = { x: clamp(x / inputScale, -1, 1), z: clamp(z / inputScale, -1, 1), sprint: payload.sprint === true };
    // Une entrée neutre (notamment envoyée avec le bouton de passe) ne doit
    // pas réinitialiser l'orientation choisie juste avant l'action.
    if (magnitude > 0.1) player.facing = Math.atan2(player.input.x, player.input.z);
    player.lastInputSequence = sequence;
    if (payload.callForPass === true && room.stoppageMs <= 0 && room.goalPauseMs <= 0 &&
        inputAt - (player.lastCallForPassAt ?? -Infinity) >= 1_200) {
      player.lastCallForPassAt = inputAt;
      player.callForPassUntil = inputAt + 1_600;
      room.events.push({ type: 'call-for-pass', team: player.team, playerId: player.id, at: room.elapsedMs });
    }
    player.lastSeen = inputAt;
    room.updatedAt = inputAt;
    const action = ['pass', 'shoot', 'tackle'].includes(payload.action) ? payload.action : null;
    const actionAccepted = action ? applyPlayerAction(room, player, action, this.now()) : false;
    if (actionAccepted) {
      player.stats ||= { passes: 0, shots: 0, tackles: 0, goals: 0 };
      if (action === 'pass') player.stats.passes++;
      if (action === 'shoot') player.stats.shots++;
    }
    return { accepted: true, sequence, actionAccepted };
  }

  tick(deltaSeconds) {
    const dt = clamp(Number.isFinite(deltaSeconds) ? deltaSeconds : 0, 0, 0.05);
    const now = this.now();
    const checkpointRooms = [];
    for (const [id, room] of this.rooms) {
      const pendingOfficialResult = (room.phase === 'fulltime' || room.phase === 'penalty-shootout') && !room.result;
      const roomExpired = now - room.updatedAt > this.roomTtlMs && room.phase !== 'playing' && room.phase !== 'halftime' && room.phase !== 'penalty-shootout' && !pendingOfficialResult;
      const allPlayersExpired = !pendingOfficialResult && room.phase !== 'playing' && room.phase !== 'halftime' && room.phase !== 'penalty-shootout' && room.players.size > 0 && [...room.players.values()].every(p => !p.connected && p.disconnectedAt && now - p.disconnectedAt > this.disconnectGraceMs);
      if (roomExpired || allPlayersExpired) {
        this.rooms.delete(id); this.lastCheckpointAt.delete(id);
        if (this.roomStore) this.roomStore.delete(id);
        continue;
      }
      if (room.phase === 'penalty-shootout') {
        this.processPenaltyShootout(room, now);
        room.sequence++;
        if (now - (this.lastCheckpointAt.get(id) ?? 0) >= 1_000) checkpointRooms.push(room);
        continue;
      }
      if (room.phase === 'fulltime') {
        if (!room.result && this.tryFinalizeResult(room)) {
          if (this.roomStore) this.roomStore.delete(room.id);
          this.lastCheckpointAt.delete(room.id);
        }
        continue;
      }
      for (const p of room.players.values()) {
        if (!p.isBot && p.connected && now - p.lastSeen > this.disconnectGraceMs) {
          p.connected = false; p.controlMode = 'ai'; p.aiControlled = true; p.disconnectedAt = now; p.takeoverUntil = reconnectDeadline(now, this.reconnectWindowMs); p.input = { x: 0, z: 0, sprint: false };
          p.callForPassUntil = 0;
          room.events.push({ type: 'control-takeover', controller: 'ai', skill: 'average', playerId: p.id, at: room.elapsedMs });
        }
      }
      // Le relais temporaire est limité à 15 secondes ; ensuite un joueur du système prend sa place.
      for (const player of room.players.values()) {
        if (!player.isBot && !player.connected && player.aiControlled && player.isOnPitch !== false &&
            Number.isFinite(player.takeoverUntil) && now >= player.takeoverUntil) {
          this.replaceDisconnectedHuman(room, player, now);
        }
      }
      this.ensureBotCoverage(room);
      this.processRotationRequests(room);
      if (room.phase === 'halftime') {
        room.lastTickAt = now;
        if (room.halftimeUntil !== null && (now >= room.halftimeUntil || (room.halftimeReady?.blue === true && room.halftimeReady?.red === true))) {
          const maxMs = room.durationMinutes * 60_000;
          const halfMs = maxMs / 2;
          const breakPeriod = room.period;
          let clockBaseMs = halfMs;
          let kickoffTeam = room.firstKickoffTeam === 'blue' ? 'red' : 'blue';
          let eventType = 'second-half';
          if (breakPeriod === 3) {
            clockBaseMs = maxMs;
            kickoffTeam = room.firstKickoffTeam || 'blue';
            eventType = 'extra-time-first';
          } else if (breakPeriod === 4) {
            clockBaseMs = maxMs + EXTRA_TIME_PERIOD_MS;
            kickoffTeam = room.firstKickoffTeam === 'blue' ? 'red' : 'blue';
            eventType = 'extra-time-second';
            for (const player of room.players.values()) {
              if (player.isOnPitch !== false) player.x *= -1;
              player.facing = player.team === 'blue' ? Math.PI / 2 : -Math.PI / 2;
            }
            room.attackDirection.blue *= -1;
            room.attackDirection.red *= -1;
          } else {
            room.period = 2;
            for (const player of room.players.values()) {
              if (player.isOnPitch !== false) player.x *= -1;
              player.facing = player.team === 'blue' ? Math.PI / 2 : -Math.PI / 2;
            }
            room.attackDirection.blue *= -1;
            room.attackDirection.red *= -1;
          }
          // Rebase at the exact start of the next period: no allowance leaks
          // from the closed period into the following one.
          room.startedAt = now - clockBaseMs;
          room.elapsedMs = clockBaseMs;
          room.phase = 'playing';
          room.halftimeUntil = null;
          room.halftimeKind = null;
          room.halftimeReady = { blue: false, red: false };
          room.events.push({ type: eventType, at: room.elapsedMs });
          for (const player of room.players.values()) {
            player.input = { x: 0, z: 0, sprint: false };
            player.vx = 0; player.vz = 0;
          }
          prepareRoomKickoff(room, kickoffTeam);
        }
        for (const event of room.events) if (!Number.isSafeInteger(event.id)) event.id = room.nextEventId++;
        room.sequence++;
        if (now - (this.lastCheckpointAt.get(id) ?? 0) >= 1_000) checkpointRooms.push(room);
        continue;
      }
      if (room.phase !== 'playing') { room.lastTickAt = now; continue; }
      if (room.kickoffPending) {
        if (now < room.kickoffUntil) {
          room.lastTickAt = now;
          room.updatedAt = now;
          for (const player of room.players.values()) player.input = { x: 0, z: 0, sprint: false };
          room.sequence++;
          if (now - (this.lastCheckpointAt.get(id) ?? 0) >= 1_000) checkpointRooms.push(room);
          continue;
        }
        room.lastTickAt = Math.max(Number(room.lastTickAt) || 0, Number(room.kickoffUntil) || now);
        if (!room.ball.ownerId) {
          const kicker = room.players.get(room.kickoffPlayerId);
          if (kicker && kicker.isOnPitch !== false) {
            room.ball.ownerId = kicker.id;
            room.ball.lastTouchTeam = null;
            room.events.push({ type: 'kickoff', team: kicker.team, playerId: kicker.id, at: room.elapsedMs });
          }
        }
        room.kickoffPending = false;
        room.kickoffUntil = 0;
        room.kickoffDeadline = 0;
      }
      const elapsedSinceTick = Math.max(0, Math.min(0.25, (now - room.lastTickAt) / 1000));
      room.lastTickAt = now;
      // Temps de jeu individuel : seules les périodes réellement jouées sont comptées.
      // La mi-temps est traitée plus haut et n'entre donc pas dans ce cumul.
      const playedDeltaMs = room.goalPauseMs > 0 ? 0 : elapsedSinceTick * 1000;
      if (playedDeltaMs > 0) {
        for (const player of room.players.values()) {
          if (player.isOnPitch !== false) player.matchTimePlayedMs = Math.max(0, Number(player.matchTimePlayedMs) || 0) + playedDeltaMs;
        }
      }
      room.elapsedMs = Math.max(0, now - room.startedAt - (room.goalPauseMs > 0 && Number.isFinite(room.goalPauseStartedAt) ? Math.max(0, now - room.goalPauseStartedAt) : 0));
      const maxMs = room.durationMinutes * 60_000;
      const halfMs = maxMs / 2;
      const firstHalfEndMs = halfMs + periodAllowance(room, 'first-half');
      const secondHalfEndMs = maxMs + periodAllowance(room, 'second-half');
      const extraTimeFirstEndMs = maxMs + EXTRA_TIME_PERIOD_MS + periodAllowance(room, 'extra-time-first');
      const extraTimeSecondEndMs = maxMs + EXTRA_TIME_PERIOD_MS * 2 + periodAllowance(room, 'extra-time-second');
      const periodEndMs = room.period === 1 ? firstHalfEndMs : room.period === 2 ? secondHalfEndMs : room.period === 3 ? extraTimeFirstEndMs : extraTimeSecondEndMs;
      if (room.elapsedMs < periodEndMs) room.periodEndPendingSince = null;
      const endReached = room.elapsedMs >= periodEndMs;
      const attackStillLive = endReached && hasDecisiveAttack(room) &&
        (!Number.isFinite(room.periodEndPendingSince) || now - room.periodEndPendingSince < 5_000);
      if (endReached && (room.goalPauseMs > 0 || room.replay?.status === 'playing')) {
        room.periodEndPendingSince ??= now;
      } else if (attackStillLive) {
        room.periodEndPendingSince ??= now;
      } else if (endReached && room.period === 2 &&
          room.extraTimeEnabled && room.score.blue === room.score.red) {
        closePeriodStoppage(room.stoppageLedger || (room.stoppageLedger = createPeriodStoppageLedger()), 'second-half');
        room.period = 3;
        room.startedAt = now - maxMs;
        room.elapsedMs = maxMs;
        room.phase = 'playing';
        room.halftimeKind = null;
        room.halftimeUntil = null;
        room.halftimeReady = { blue: false, red: false };
        room.periodEndPendingSince = null;
        room.events.push({ type: 'extra-time-start', at: room.elapsedMs });
        for (const player of room.players.values()) {
          player.input = { x: 0, z: 0, sprint: false };
          player.vx = 0; player.vz = 0;
        }
        resetRoomBall(room);
        prepareRoomKickoff(room, room.firstKickoffTeam || 'blue');
      } else if (endReached && room.period === 3) {
        room.elapsedMs = periodEndMs;
        closePeriodStoppage(room.stoppageLedger || (room.stoppageLedger = createPeriodStoppageLedger()), 'extra-time-first');
        room.period = 4;
        room.phase = 'halftime';
        room.halftimeKind = 'extra-time-break';
        room.halftimeUntil = now + EXTRA_TIME_BREAK_MS;
        room.halftimeReady = { blue: false, red: false };
        room.periodEndPendingSince = null;
        room.events.push({ type: 'extra-time-half-time', at: room.elapsedMs });
        for (const player of room.players.values()) player.input = { x: 0, z: 0, sprint: false };
        resetRoomBall(room);
      } else if (endReached && room.period === 4 && room.extraTimeEnabled && room.score.blue === room.score.red && this.startPenaltyShootout(room)) {
        room.periodEndPendingSince = null;
      } else if (endReached && (room.period === 2 || room.period === 4)) {
        room.elapsedMs = periodEndMs;
        closePeriodStoppage(room.stoppageLedger || (room.stoppageLedger = createPeriodStoppageLedger()), room.period === 2 ? 'second-half' : 'extra-time-second');
        room.phase = 'fulltime';
        room.halftimeKind = null;
        this.tryFinalizeResult(room);
        for (const p of room.players.values()) p.input = { x: 0, z: 0, sprint: false };
      } else if (endReached && room.period === 1) {
        room.elapsedMs = periodEndMs;
        closePeriodStoppage(room.stoppageLedger || (room.stoppageLedger = createPeriodStoppageLedger()), 'first-half');
        room.periodEndPendingSince = null;
        room.phase = 'halftime';
        room.halftimeKind = 'regular';
        room.halftimeUntil = now + room.halftimeDurationMs;
        room.halftimeReady = { blue: false, red: false };
        room.events.push({ type: 'halftime', at: room.elapsedMs });
        for (const p of room.players.values()) {
          p.input = { x: 0, z: 0, sprint: false };
          p.vx = 0; p.vz = 0;
        }
        resetRoomBall(room);
        // Catch up safely if the server tick was delayed beyond the whole break.
        if (now >= room.startedAt + periodEndMs + room.halftimeDurationMs) {
          room.startedAt = now - halfMs;
          room.elapsedMs = halfMs;
          room.period = 2;
          room.phase = 'playing';
          room.halftimeUntil = null;
          room.halftimeReady = { blue: false, red: false };
          room.events.push({ type: 'second-half', at: room.elapsedMs });
          room.halftimeKind = null;
          for (const p of room.players.values()) {
            p.x *= -1; p.input = { x: 0, z: 0, sprint: false };
            p.vx = 0; p.vz = 0;
            p.facing = p.team === 'blue' ? Math.PI / 2 : -Math.PI / 2;
          }
          room.attackDirection.blue *= -1;
          room.attackDirection.red *= -1;
          prepareRoomKickoff(room, room.firstKickoffTeam === 'blue' ? 'red' : 'blue');
          
        }
      }
      if (room.phase === 'playing' && room.kickoffPending) {
        room.lastTickAt = now;
        room.updatedAt = now;
        for (const player of room.players.values()) player.input = { x: 0, z: 0, sprint: false };
        for (const event of room.events) if (!Number.isSafeInteger(event.id)) event.id = room.nextEventId++;
        room.sequence++;
        if (now - (this.lastCheckpointAt.get(id) ?? 0) >= 1_000) checkpointRooms.push(room);
        continue;
      }
      if (room.phase === 'playing') {
        room.updatedAt = now;
        if (room.goalPauseMs <= 0 && room.stoppageMs <= 0) this.updateBots(room);
        if (room.goalPauseMs <= 0 && room.stoppageMs <= 0) this.captureReplayFrame(room);
        const scoreBeforeStep = { ...room.score };
        const priorReplayEvents = new Set(room.events.filter(event => ['save', 'goalpost', 'crossbar', 'one-on-one-miss', 'goal-line-clearance'].includes(event.type)));
        const goalPauseBeforeStep = room.goalPauseMs;
        stepRoomSimulation(room, Math.min(Math.max(dt, elapsedSinceTick), 0.05));
        if (room.score.blue !== scoreBeforeStep.blue || room.score.red !== scoreBeforeStep.red) {
          // A goal supersedes every pending event from the same attacking action.
          room.pendingReplayOpportunity = null;
          this.beginGoalReplay(room, now);
        } else {
          const newReplayEvents = room.events.filter(event =>
            !priorReplayEvents.has(event) &&
            (
              (['goalpost', 'crossbar', 'one-on-one-miss', 'goal-line-clearance'].includes(event.type) &&
                event.shooterId && Number.isFinite(event.shotAt)) ||
              (event.type === 'save' && event.exceptional === true && event.shooterId && Number.isFinite(event.shotAt))
            )
          );
          for (const event of newReplayEvents) {
            const shotKey = `${event.shooterId || 'unknown'}:${Number.isFinite(event.shotAt) ? event.shotAt : event.at}`;
            if (room.pendingReplayOpportunity && room.pendingReplayOpportunity.shotKey === shotKey) {
              room.pendingReplayOpportunity.events.push({ type: event.type, at: event.at });
              room.pendingReplayOpportunity.lastEventAt = now;
            } else {
              room.pendingReplayOpportunity = {
                shotKey, shooterId: event.shooterId || null, startedAt: now,
                events: [{ type: event.type, at: event.at }], lastEventAt: now,
              };
            }
          }
          // Keep the live action running briefly so a rebound goal or a second
          // woodwork contact is folded into one replay rather than split in two.
          if (room.pendingReplayOpportunity && now - (room.pendingReplayOpportunity.lastEventAt || room.pendingReplayOpportunity.startedAt) >= 900) {
            const opportunity = room.pendingReplayOpportunity;
            const types = opportunity.events.map(event => event.type);
            const replayType = types.includes('save')
              ? 'exceptional-save'
              : types.some(type => type === 'goalpost' || type === 'crossbar')
                ? 'woodwork'
                : 'important-chance';
            room.pendingReplayOpportunity = null;
            this.beginReplay(room, now, replayType, 3_500, opportunity.events);
          }
        }
        if (goalPauseBeforeStep <= 0 && room.goalPauseMs > 0) {
          room.goalPauseStartedAt = now;
        } else if (goalPauseBeforeStep > 0 && room.goalPauseMs <= 0 && Number.isFinite(room.goalPauseStartedAt)) {
          const stoppedMs = Math.max(0, now - room.goalPauseStartedAt);
          const periodId = stoppagePeriodId(room.period);
          const stoppage = recordPeriodStoppage(room.stoppageLedger || (room.stoppageLedger = createPeriodStoppageLedger()), periodId, stoppedMs);
          // Exclude the celebration/restart interruption from the fixed four-minute
          // active-play clock while retaining its separately calculated allowance.
          room.startedAt += stoppedMs;
          room.elapsedMs = Math.max(0, now - room.startedAt);
          room.goalPauseStartedAt = null;
          const completedReplay = room.replay?.status === 'playing';
          if (completedReplay) {
            room.replay.status = 'completed';
            room.replay.completedAt = now;
            room.replay.frames = [];
            room.events.push({ type: 'replay-complete', replayId: room.replay.id, at: room.elapsedMs });
          }
          room.events.push({ type: 'stoppage-recorded', reason: completedReplay ? `${room.replay.type}-replay` : 'goal-pause', period: periodId, lostRealMs: stoppage.lostRealMs, addedDisplayMinutes: stoppage.addedDisplayMinutes, at: room.elapsedMs });
        }
      }
      for (const event of room.events) if (!Number.isSafeInteger(event.id)) event.id = room.nextEventId++;
      room.sequence++;
      if (now - (this.lastCheckpointAt.get(id) ?? 0) >= 1_000) checkpointRooms.push(room);
    }
    if (checkpointRooms.length) this.persistRooms(checkpointRooms);
  }

  tryFinalizeResult(room) {
    try {
      this.finalizeResult(room);
      delete room.finalizationError;
      return true;
    } catch (error) {
      room.finalizationError = String(error?.message || 'RESULT_FINALIZATION_FAILED').slice(0, 160);
      if (room.phase === 'fulltime' && this.roomStore) this.persistRoom(room);
      return false;
    }
  }

  finalizeResult(room) {
    if (room.result) return room.result;
    if (!Number.isFinite(room.finalizedAt)) {
      room.finalizedAt = this.now();
      if (this.roomStore && !this.persistRoom(room)) throw new Error('RESULT_CHECKPOINT_FAILED');
    }
    const players = [...room.players.values()].map(player => ({
      playerId: player.id, careerPlayerId: player.careerPlayerId || (player.accountId ? `human-${createHash('sha256').update(player.accountId).digest('hex').slice(0,32)}` : null), name: player.name, team: player.team, role: player.role,
      isBot: player.isBot === true, minutesPlayedMs: Math.round(Number(player.matchTimePlayedMs) || 0),
      stats: { passes: player.stats?.passes || 0, completedPasses: player.stats?.completedPasses || 0, shots: player.stats?.shots || 0, tackles: player.stats?.tackles || 0, goals: player.stats?.goals || 0, assists: player.stats?.assists || 0, saves: player.stats?.saves || 0, interceptions: player.stats?.interceptions || 0 },
    }));
    const performance = buildMatchPerformance(players);
    const blue = room.score.blue, red = room.score.red;
    const shootout = room.penaltyShootoutResult;
    const shootoutValid = room.competitionFixtureId &&
      this.competitionStore?.getFixture(room.competitionFixtureId)?.stage === 'knockout' &&
      shootout && Number.isSafeInteger(shootout.blue) && shootout.blue >= 0 &&
      Number.isSafeInteger(shootout.red) && shootout.red >= 0 && shootout.blue !== shootout.red;
    const decidedTeam = blue !== red ? (blue > red ? 'blue' : 'red')
      : shootoutValid ? (shootout.blue > shootout.red ? 'blue' : 'red') : null;
    const finalizedResult = Object.freeze({
      roomId: room.id, phase: 'fulltime', score: Object.freeze({ blue, red }),
      ...(shootoutValid ? { penaltyShootout: Object.freeze({ ...shootout }) } : {}),
      teams: Object.freeze(cloneMatchTeams(room.teams)),
      outcome: decidedTeam || 'draw',
      durationMs: room.elapsedMs, durationMinutes: room.durationMinutes,
      awards: Object.freeze(performance.awards),
      finalizedAt: room.finalizedAt, players: Object.freeze(performance.players.map(player => Object.freeze({ ...player, stats: Object.freeze({ ...player.stats }) }))),
      teamStats: Object.freeze({
        blue: Object.freeze({ passes: players.filter(p => p.team === 'blue').reduce((n,p) => n+p.stats.passes,0), completedPasses: players.filter(p => p.team === 'blue').reduce((n,p) => n+p.stats.completedPasses,0), shots: players.filter(p => p.team === 'blue').reduce((n,p) => n+p.stats.shots,0), tackles: players.filter(p => p.team === 'blue').reduce((n,p) => n+p.stats.tackles,0), goals: players.filter(p => p.team === 'blue').reduce((n,p) => n+p.stats.goals,0), assists: players.filter(p => p.team === 'blue').reduce((n,p) => n+p.stats.assists,0), saves: players.filter(p => p.team === 'blue').reduce((n,p) => n+p.stats.saves,0), interceptions: players.filter(p => p.team === 'blue').reduce((n,p) => n+p.stats.interceptions,0) }),
        red: Object.freeze({ passes: players.filter(p => p.team === 'red').reduce((n,p) => n+p.stats.passes,0), completedPasses: players.filter(p => p.team === 'red').reduce((n,p) => n+p.stats.completedPasses,0), shots: players.filter(p => p.team === 'red').reduce((n,p) => n+p.stats.shots,0), tackles: players.filter(p => p.team === 'red').reduce((n,p) => n+p.stats.tackles,0), goals: players.filter(p => p.team === 'red').reduce((n,p) => n+p.stats.goals,0), assists: players.filter(p => p.team === 'red').reduce((n,p) => n+p.stats.assists,0), saves: players.filter(p => p.team === 'red').reduce((n,p) => n+p.stats.saves,0), interceptions: players.filter(p => p.team === 'red').reduce((n,p) => n+p.stats.interceptions,0) }),
      }),
    });
    let committedResult = finalizedResult;
    if (room.competitionFixtureId) {
      const fixture=this.competitionStore?.getFixture(room.competitionFixtureId);
      const competitionInput={roomId:room.id,homeGoals:blue,awayGoals:red,finalizedAt:finalizedResult.finalizedAt};
      if(fixture?.stage==='knockout'&&fixture.extraTimeEnabled) {
        const periodScores={regulation:{blue:0,red:0},extraTime:{blue:0,red:0}};
        for(const event of room.events||[])if(event.type==='goal'&&['blue','red'].includes(event.team)) {
          const period=Number.isSafeInteger(event.period)?event.period:1;
          periodScores[period>=3?'extraTime':'regulation'][event.team]++;
        }
        const counted=periodScores.regulation.blue+periodScores.regulation.red+
          periodScores.extraTime.blue+periodScores.extraTime.red;
        if(counted===blue+red) {
          competitionInput.homeGoals=periodScores.regulation.blue;
          competitionInput.awayGoals=periodScores.regulation.red;
          if(periodScores.regulation.blue===periodScores.regulation.red) {
            competitionInput.extraTime={home:periodScores.extraTime.blue,away:periodScores.extraTime.red};
            if(room.penaltyShootoutResult?.blue!==undefined&&room.penaltyShootoutResult?.red!==undefined)
              competitionInput.penalties={home:room.penaltyShootoutResult.blue,away:room.penaltyShootoutResult.red};
          }
        }
      }
      const competitionResult = this.competitionStore?.recordFixtureResult(room.competitionFixtureId, competitionInput);
      if (!competitionResult?.ok || !competitionResult.fixture?.result) throw new Error(competitionResult?.reason || 'COMPETITION_RESULT_REJECTED');
      committedResult = Object.freeze({ ...finalizedResult, competition: { fixtureId: room.competitionFixtureId, result: competitionResult.fixture.result } });
    }
    if (this.careerStore) {
      for (const player of performance.players) {
        const livePlayer = room.players.get(player.playerId);
        if (!player.careerPlayerId || player.minutesPlayedMs < 15_000) continue;
        const outcome = finalizedResult.outcome === 'draw' ? 'draw' : (player.team === finalizedResult.outcome ? 'win' : 'loss');
        const teamName = room.teams[player.team]?.name || '';
        const opponentTeam = player.team === 'blue' ? 'red' : 'blue';
        const careerInput = {
          matchId: room.id, result: outcome, finalizedAt: finalizedResult.finalizedAt,
          teamName, opponent: room.teams[opponentTeam]?.name || '', role: player.role,
          rating: player.rating, minutesPlayedMs: player.minutesPlayedMs,
          playerOfMatch: performance.awards.playerOfMatch?.playerId === player.playerId,
          cleanSheet: (player.team === 'blue' ? red : blue) === 0,
          stats: player.stats, name: player.name, clubName: teamName
        };
        const accountId = livePlayer?.accountId && !player.isBot ? livePlayer.accountId : null;
        const syncEvent = accountId && /^FRP-[0-9]{6}$/.test(livePlayer?.careerPlayerId || '')
          ? { accountId, playerId: livePlayer.careerPlayerId, matchId: room.id, payload: careerInput }
          : null;
        this.careerStore.recordFinalizedMatch(accountId, player.careerPlayerId, careerInput, { syncEvent });
      }
    }
    for (const player of performance.players) {
      const livePlayer = room.players.get(player.playerId);
      if (!livePlayer?.accountId || player.isBot || player.minutesPlayedMs < 15_000) continue;
      const outcome = finalizedResult.outcome === 'draw' ? 'draw' : (player.team === finalizedResult.outcome ? 'win' : 'loss');
      this.progressionStore?.grantMatchReward(livePlayer.accountId, { matchId: room.id, result: outcome, minutesPlayedMs: player.minutesPlayedMs, rating: player.rating });
    }
    this.resultStore?.save(committedResult);
    room.result = committedResult;
    if (this.roomStore) this.roomStore.delete(room.id);
    this.lastCheckpointAt.delete(room.id);
    room.events.push({ type: 'fulltime', at: room.elapsedMs, score: { ...room.score } });
    return room.result;
  }

  getResult(roomId) {
    const room = this.rooms.get(roomId);
    if (room?.phase === 'fulltime' && !room.result) throw new Error('RESULT_NOT_READY');
    if (room?.result) return room.result;
    const archived = this.resultStore?.get(roomId);
    if (archived) return archived;
    if (!room) throw new Error('ROOM_NOT_FOUND');
    throw new Error('RESULT_NOT_READY');
  }

  listResults(options = {}) { return this.resultStore?.list(options) ?? []; }

  pageResults(options = {}) {
    if (this.resultStore?.page) return this.resultStore.page(options);
    const results = this.listResults(options);
    return { results, pagination: { limit: results.length, offset: 0, total: results.length, hasMore: false, nextOffset: null } };
  }

  continueFromHalftime(roomId, token) {
    const { room, player } = this.authenticate(roomId, token);
    if (room.phase !== 'halftime') throw new Error('NOT_HALFTIME');
    if (player.isBot || !player.connected) throw new Error('PLAYER_NOT_CONNECTED');
    room.halftimeReady ||= { blue: false, red: false };
    if (!room.halftimeReady[player.team]) {
      room.halftimeReady[player.team] = true;
      room.events.push({ type: 'halftime-ready', team: player.team, at: room.elapsedMs });
      room.updatedAt = this.now();
      room.sequence++;
      this.persistRoom(room);
    }
    if (room.halftimeReady.blue && room.halftimeReady.red) this.tick(0);
    return { ready: true, resumed: room.phase === 'playing', state: this.publicState(room) };
  }

  requestEntry(roomId, token) {
    const { room, player } = this.authenticate(roomId, token);
    if (room.phase === 'lobby' || room.phase === 'fulltime') throw new Error('ROTATION_NOT_AVAILABLE');
    if (player.isBot || !player.connected || player.isOnPitch !== false) throw new Error('PLAYER_NOT_ON_BENCH');
    const existing = room.rotationRequests.find(request => request.playerId === player.id);
    if (existing) return { queued: true, duplicate: true, request: { ...existing }, state: this.publicState(room) };
    const request = { playerId: player.id, team: player.team, requestedAt: this.now() };
    room.rotationRequests.push(request);
    room.events.push({ type: 'rotation-request', team: player.team, playerId: player.id, at: room.elapsedMs });
    room.updatedAt = this.now();
    if (room.phase === 'halftime' || (room.phase === 'playing' && (room.goalPauseMs > 0 || room.stoppageMs > 0))) this.processRotationRequests(room);
    room.sequence++;
    this.persistRoom(room);
    return { queued: room.rotationRequests.some(item => item.playerId === player.id), request: { ...request }, state: this.publicState(room) };
  }

  processRotationRequests(room) {
    if (room.phase !== 'halftime' && !(room.phase === 'playing' && (room.goalPauseMs > 0 || room.stoppageMs > 0))) return 0;
    let processed = 0;
    for (const request of [...room.rotationRequests]) {
      const incoming = room.players.get(request.playerId);
      if (!incoming || !incoming.connected || incoming.isOnPitch !== false) {
        room.rotationRequests = room.rotationRequests.filter(item => item.playerId !== request.playerId);
        continue;
      }
      const outgoingCandidates = [...room.players.values()]
        .filter(player => player.team === request.team && player.isOnPitch !== false)
        .filter(player => player.isBot || (player.aiControlled && !player.connected))
        .sort((a, b) => Number(b.isBot) - Number(a.isBot)
          || (Number(b.matchTimePlayedMs) || 0) - (Number(a.matchTimePlayedMs) || 0)
          || String(a.id).localeCompare(String(b.id)));
      const outgoing = outgoingCandidates.find(candidate => {
        const result = validateRotation({
          phase: room.phase === 'halftime' ? 'halftime' : 'stoppage',
          elapsedMatchSeconds: virtualMatchSeconds(room),
          outgoing: candidate,
          incoming,
          teamPlayers: [...room.players.values()],
        });
        return result.ok;
      });
      if (!outgoing) {
        room.rotationRequests = room.rotationRequests.filter(item => item.playerId !== request.playerId);
        room.events.push({ type: 'rotation-request-unavailable', team: request.team, playerId: request.playerId, at: room.elapsedMs });
        continue;
      }
      try {
        this.rotate(room.id, incoming.token, { outgoingId: outgoing.id, incomingId: incoming.id });
        room.rotationRequests = room.rotationRequests.filter(item => item.playerId !== request.playerId);
        room.events.push({ type: 'rotation-request-completed', team: request.team, playerId: request.playerId, outgoingId: outgoing.id, at: room.elapsedMs });
        processed++;
      } catch {
        room.rotationRequests = room.rotationRequests.filter(item => item.playerId !== request.playerId);
      }
    }
    return processed;
  }

  rotate(roomId, token, { outgoingId, incomingId } = {}) {
    const { room, player: requester } = this.authenticate(roomId, token);
    if (room.phase === 'fulltime' || room.phase === 'lobby') throw new Error('ROTATION_NOT_AVAILABLE');
    if (room.phase !== 'halftime' && !(room.phase === 'playing' && (room.goalPauseMs > 0 || room.stoppageMs > 0))) throw new Error('NOT_A_STOPPAGE');
    const outgoing = room.players.get(String(outgoingId || ''));
    const incoming = room.players.get(String(incomingId || ''));
    if (!outgoing || !incoming || outgoing.team !== requester.team || incoming.team !== requester.team) throw new Error('INVALID_ROTATION_PAIR');
    if (!outgoing.isBot && outgoing.id !== requester.id) throw new Error('OUTGOING_PLAYER_CONSENT_REQUIRED');
    if (!incoming.isBot && incoming.id !== requester.id) throw new Error('INCOMING_PLAYER_CONSENT_REQUIRED');
    if (outgoing.isOnPitch === false || incoming.isOnPitch !== false) throw new Error('PLAYER_NOT_IN_EXPECTED_LIST');
    if (!outgoing.isBot && !outgoing.connected && !outgoing.aiControlled) throw new Error('OUTGOING_UNAVAILABLE');
    if (!incoming.isBot && !incoming.connected && !incoming.aiControlled) throw new Error('INCOMING_UNAVAILABLE');
    const elapsedMatchSeconds = room.elapsedMs / Math.max(1, room.durationMinutes * 60_000) * 5_400;
    const validation = validateRotation({ phase: room.phase === 'halftime' ? 'halftime' : 'stoppage', elapsedMatchSeconds, outgoing, incoming, teamPlayers: [...room.players.values()] });
    if (!validation.ok) throw new Error(validation.code === 'return-cooldown' ? 'RETURN_COOLDOWN' : 'ROTATION_NOT_ALLOWED');
    const slot = outgoing.slot;
    const position = { x: outgoing.x, z: outgoing.z, facing: outgoing.facing };
    outgoing.isOnPitch = false; outgoing.slot = incoming.slot;
    outgoing.x = incoming.x; outgoing.z = incoming.z; outgoing.lastSubstitutedOutAt = elapsedMatchSeconds;
    outgoing.input = { x: 0, z: 0, sprint: false }; outgoing.vx = 0; outgoing.vz = 0;
    incoming.isOnPitch = true; incoming.slot = slot;
    incoming.x = position.x; incoming.z = position.z; incoming.facing = position.facing;
    incoming.vx = 0; incoming.vz = 0; incoming.input = { x: 0, z: 0, sprint: false };
    if (room.ball.ownerId === outgoing.id) { room.ball.ownerId = null; room.ball.x = outgoing.x; room.ball.z = outgoing.z; room.ball.vx = 0; room.ball.vy = 0; room.ball.vz = 0; }
    room.events.push({ type: 'rotation', team: requester.team, outgoingId: outgoing.id, incomingId: incoming.id, at: room.elapsedMs });
    room.updatedAt = this.now(); room.sequence++;
    this.persistRoom(room);
    return { rotated: true, state: this.publicState(room) };
  }

  reconnect(roomId, token) {
    const { room, player } = this.authenticate(roomId, token);
    if (player.isBot || room.phase === 'fulltime') throw new Error('UNAUTHORIZED');
    const now = this.now();
    const wasAiControlled = player.aiControlled === true;
    const wasReplaced = player.isOnPitch === false && typeof player.replacementBotId === 'string';
    player.lastSeen = now; player.connected = true; player.controlMode = player.isOnPitch === false ? 'bench' : 'human'; player.aiControlled = false; player.disconnectedAt = null; player.takeoverUntil = null;
    player.input = { x: 0, z: 0, sprint: false };
    if (wasAiControlled && !wasReplaced) room.events.push({ type: 'control-restored', controller: 'human', playerId: player.id, at: room.elapsedMs });
    else if (wasReplaced) room.events.push({ type: 'human-reconnected-on-bench', playerId: player.id, replacementPlayerId: player.replacementBotId, at: room.elapsedMs });
    room.updatedAt = now;
    this.persistRoom(room);
    return { alive: true, reconnected: true, nextSequence: Math.max(1, player.lastInputSequence + 1), state: this.publicState(room) };
  }

  heartbeat(roomId, token) {
    const { room, player } = this.authenticate(roomId, token);
    if (player.isBot || room.phase === 'fulltime') throw new Error('UNAUTHORIZED');
    if (!player.connected || player.aiControlled) {
      const result = this.reconnect(roomId, token);
      return { alive: result.alive, nextSequence: result.nextSequence };
    }
    player.lastSeen = this.now();
    room.updatedAt = player.lastSeen;
    return { alive: true, nextSequence: Math.max(1, player.lastInputSequence + 1) };
  }

  leave(roomId, token) {
    const { room, player } = this.authenticate(roomId, token);
    player.connected = false; player.controlMode = 'ai'; player.aiControlled = true; player.disconnectedAt = this.now(); player.takeoverUntil = reconnectDeadline(player.disconnectedAt, this.reconnectWindowMs); player.input = { x: 0, z: 0, sprint: false };
    player.callForPassUntil = 0;
    room.events.push({ type: 'control-takeover', controller: 'ai', skill: 'average', playerId: player.id, at: room.elapsedMs });
    room.updatedAt = this.now();
    this.persistRoom(room);
    return true;
  }

  list() {
    const result = [];
    for (const room of this.rooms.values()) {
      if (this.now() - room.updatedAt > this.roomTtlMs || room.phase === 'fulltime') continue;
      const humans = { blue: 0, red: 0 };
      for (const player of room.players.values()) if (!player.isBot && player.connected) humans[player.team]++;
      result.push({ id: room.id, name: room.name, phase: room.phase, durationMinutes: room.durationMinutes,
        humanCounts: humans, totalHumans: humans.blue + humans.red, maxHumans: 10, updatedAt: room.updatedAt });
    }
    return result.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error('ROOM_NOT_FOUND');
    return this.publicState(room);
  }

  getDelta(roomId, { afterSequence = -1, afterEventId = 0, afterReplayId = null } = {}) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error('ROOM_NOT_FOUND');
    const includeReplayFrames = room.replay?.status !== 'playing' || afterReplayId !== room.replay.id;
    const state = this.publicState(room, { includeReplayFrames });
    return {
      changed: state.sequence > afterSequence,
      state,
      events: state.events.filter(event => Number.isSafeInteger(event.id) && event.id > afterEventId),
      eventCursor: state.eventCursor,
    };
  }

  publicState(room, { includeReplayFrames = true } = {}) {
    const players = [...room.players.values()].map(({ token, accountId, careerPlayerId, input, lastInputSequence, lastSeen, disconnectedAt, lastActionAt, takeoverUntil, ...p }) => ({ ...p, reconnectRemainingMs: !p.isBot && !p.connected && p.aiControlled && Number.isFinite(takeoverUntil) ? Math.max(0, takeoverUntil - this.now()) : 0, ...(p.isBot && typeof careerPlayerId === 'string' ? { careerPlayerId } : {}) }));
    return {
      id: room.id, name: room.name, durationMinutes: room.durationMinutes,
      phase: room.phase, period: room.period, kickoffTeam: room.kickoffTeam, kickoffPlayerId: room.kickoffPlayerId, kickoffPending: room.kickoffPending === true, kickoffRemainingMs: room.kickoffPending ? Math.max(0, room.kickoffUntil - this.now()) : 0, halftimeRemainingMs: room.phase === 'halftime' && room.halftimeUntil ? Math.max(0, room.halftimeUntil - this.now()) : 0, halftimeReady: { blue: room.halftimeReady?.blue === true, red: room.halftimeReady?.red === true }, stoppageTime: Object.fromEntries(['first-half','second-half','extra-time-first','extra-time-second'].map(periodId => [periodId, getPeriodStoppage(room.stoppageLedger || createPeriodStoppageLedger(), periodId)])), replay: room.replay ? { ...room.replay, frames: includeReplayFrames ? (room.replay.frames || []).map(frame => ({ ...frame, ball: { ...frame.ball }, players: (frame.players || []).map(player => ({ ...player })) })) : [] } : null, replayRemainingMs: room.replay?.status === 'playing' ? Math.max(0, room.replay.endsAt - this.now()) : 0, attackDirection: { ...room.attackDirection }, elapsedMs: room.elapsedMs, durationMs: room.durationMinutes * 60_000 + (room.extraTimeEnabled ? EXTRA_TIME_PERIOD_MS * 2 : 0), extraTimeEnabled: room.extraTimeEnabled === true, halftimeKind: room.halftimeKind || null, sequence: room.sequence,
      virtualClock: `${String(Math.floor((room.elapsedMs / (room.durationMinutes * 60_000)) * 5400 / 60)).padStart(2,'0')}:${String(Math.floor((room.elapsedMs / (room.durationMinutes * 60_000)) * 5400 % 60)).padStart(2,'0')}`,
      score: { ...room.score }, teams: cloneMatchTeams(room.teams), counts: this.teamCounts(room), rotationAvailable: room.phase === 'halftime' || (room.phase === 'playing' && (room.goalPauseMs > 0 || room.stoppageMs > 0)), stoppageRemainingMs: Math.max(0, room.stoppageMs || 0), stoppageRestart: room.stoppageRestart ? { ...room.stoppageRestart } : null,
      players, penaltyShootout: room.penaltyShootout ? { ...getPenaltyShootoutScore(room.penaltyShootout), turn: getPenaltyShootoutTurn(room.penaltyShootout), control: [...room.players.values()].filter(p => !p.isBot && p.connected).map(p => ({ playerId: p.id, control: getPenaltyControlForPlayer(room.penaltyShootout, p.id) })) } : null, rotationRequests: (room.rotationRequests || []).map(request => ({ ...request })), benchCounts: { blue: players.filter(p => p.team === 'blue' && p.isOnPitch === false).length, red: players.filter(p => p.team === 'red' && p.isOnPitch === false).length }, ball: { ...room.ball }, result: room.result, events: room.events.slice(-40), eventCursor: room.nextEventId - 1,
    };
  }
}
