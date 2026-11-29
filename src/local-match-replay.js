const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finiteInteger = (value, fallback, minimum = 1) =>
  Number.isFinite(value) ? Math.max(minimum, Math.floor(value)) : fallback;

function capturePlayerVisualState(player) {
  const visual = player.visual;
  const nodes = [
    visual?.root, visual?.body, visual?.headGroup,
    visual?.leftArm?.shoulder, visual?.leftArm?.elbow,
    visual?.rightArm?.shoulder, visual?.rightArm?.elbow,
    visual?.leftLeg?.hip, visual?.leftLeg?.knee,
    visual?.rightLeg?.hip, visual?.rightLeg?.knee,
  ].filter(Boolean);
  return {
    player,
    animState: player.animState,
    animTimer: player.animTimer,
    stridePhase: player.stridePhase,
    dribblePhase: player.dribblePhase,
    previousVisualSpeed: player.previousVisualSpeed,
    nodes: nodes.map(node => ({
      node,
      position: node.position?.clone?.() ?? null,
      rotation: node.rotation?.clone?.() ?? null,
      scale: node.scale?.clone?.() ?? null,
    })),
  };
}

function restorePlayerVisualState(snapshot) {
  const player = snapshot.player;
  player.animState = snapshot.animState;
  player.animTimer = snapshot.animTimer;
  player.stridePhase = snapshot.stridePhase;
  player.dribblePhase = snapshot.dribblePhase;
  player.previousVisualSpeed = snapshot.previousVisualSpeed;
  for (const entry of snapshot.nodes) {
    if (entry.position && entry.node.position?.copy) entry.node.position.copy(entry.position);
    if (entry.rotation && entry.node.rotation?.copy) entry.node.rotation.copy(entry.rotation);
    if (entry.scale && entry.node.scale?.copy) entry.node.scale.copy(entry.scale);
  }
}

function readFrame(game, at) {
  return {
    at,
    ball: {
      x: game.ball.pos.x, y: game.ball.pos.y, z: game.ball.pos.z,
      vx: Number(game.ball.vel?.x) || 0, vy: Number(game.ball.vel?.y) || 0,
      vz: Number(game.ball.vel?.z) || 0,
    },
    players: game.players.filter(player => player.isOnPitch !== false).map(player => ({
      id: String(player.id), x: player.pos.x, y: player.pos.y, z: player.pos.z,
      facing: Number(player.facing) || 0,
      vx: Number(player.vel?.x) || 0, vz: Number(player.vel?.z) || 0,
      animState: player.animState || 'idle', animTimer: Number(player.animTimer) || 0,
      stridePhase: Number(player.stridePhase) || 0,
    })),
  };
}

export class LocalMatchReplay {
  constructor({ maxFrames = 300, groupingWindowMs = 900, maxPendingGroups = 12, maxEventsPerGroup = 16 } = {}) {
    // Sanitize configurable limits so malformed values can never disable memory bounds.
    this.maxFrames = finiteInteger(maxFrames, 300, 2);
    this.groupingWindowMs = Number.isFinite(groupingWindowMs) ? Math.max(0, groupingWindowMs) : 900;
    this.maxPendingGroups = finiteInteger(maxPendingGroups, 12);
    this.maxEventsPerGroup = finiteInteger(maxEventsPerGroup, 16);
    this.frames = [];
    this.active = null;
    this.pending = [];
  }

  capture(game, at) {
    if (this.active || !game?.ball?.pos || !Array.isArray(game.players) || !Number.isFinite(at)) return false;
    this.frames.push(readFrame(game, at));
    if (this.frames.length > this.maxFrames) this.frames.splice(0, this.frames.length - this.maxFrames);
    return true;
  }

  noteOpportunity(type, shotKey, at) {
    if (this.active || typeof type !== 'string' || !type || !Number.isFinite(at)) return false;
    const key = String(shotKey || `unattributed:${Math.floor(at)}`);
    let group = this.pending.find(candidate => candidate.shotKey === key);
    if (group) {
      // Duplicate callbacks and overflow must not keep an old shot group alive forever.
      if (group.events.some(event => event.type === type) || group.events.length >= this.maxEventsPerGroup) return false;
      group.events.push({ type, at });
      group.lastEventAt = at;
    } else {
      this.pending.push({ shotKey: key, startedAt: at, lastEventAt: at, events: [{ type, at }] });
      this.pending.sort((a, b) => a.startedAt - b.startedAt);
      if (this.pending.length > this.maxPendingGroups) this.pending.splice(0, this.pending.length - this.maxPendingGroups);
    }
    return true;
  }

  takePending(now) {
    if (this.active || !Array.isArray(this.pending) || !this.pending.length || !Number.isFinite(now)) return null;
    // Preserve chronological order: a later shot must not replay ahead of an earlier unresolved shot.
    if (now - this.pending[0].lastEventAt < this.groupingWindowMs) return null;
    const [pending] = this.pending.splice(0, 1);
    const types = pending.events.map(event => event.type);
    return {
      type: types.includes('exceptional-save') ? 'exceptional-save' :
        types.includes('woodwork') ? 'woodwork' :
        types.includes('goal-line-clearance') ? 'goal-line-clearance' : 'important-chance',
      events: pending.events.map(event => ({ ...event })),
    };
  }

  begin(game, type, durationMs, now, events = []) {
    if (this.active || !Number.isFinite(now) || !Number.isFinite(durationMs) || durationMs <= 0) return false;
    // Goal replays take priority; chance replays preserve other queued shots.
    if (type === 'goal') this.pending = [];
    this.capture(game, now);
    const eventEndAt = events.reduce((latest, event) => Number.isFinite(event?.at) ? Math.max(latest, event.at) : latest, now);
    const startAt = Math.min(now - durationMs, eventEndAt - durationMs);
    const frames = this.frames.filter(frame => frame.at >= startAt && frame.at <= now);
    this.active = {
      type, durationMs, startedAt: now, ball: game.ball, originalBallOwner: game.ball.owner ?? null,
      originalBallQuaternion: game.ball.mesh?.quaternion?.clone?.() ?? null,
      originalVisibility: new Map(game.players
        .filter(player => player.visual?.root)
        .map(player => [player, player.visual.root.visible])),
      originalPlayerVisualStates: game.players.map(capturePlayerVisualState),
      frames: frames.length ? frames.map(frame => ({
        ...frame, ball: { ...frame.ball }, players: frame.players.map(player => ({ ...player })),
      })) : [readFrame(game, now)],
      events: events.map(event => ({ ...event })),
    };
    return true;
  }

  playbackDelta(realDt) {
    if (!this.active || !Number.isFinite(realDt) || realDt <= 0) return 0;
    const frames = this.active.frames || [];
    if (frames.length < 2) return 0;
    const firstAt = frames[0]?.at;
    const lastAt = frames[frames.length - 1]?.at;
    if (!Number.isFinite(firstAt) || !Number.isFinite(lastAt) || lastAt <= firstAt) return 0;
    return realDt * (lastAt - firstAt) / this.active.durationMs;
  }

  render(game, now, frameDt = 1 / 30) {
    if (!this.active || !Number.isFinite(now)) return false;
    const replay = this.active;
    const playbackDt = this.playbackDelta(frameDt);
    const elapsed = clamp(now - replay.startedAt, 0, replay.durationMs);
    const frames = replay.frames;
    const firstAt = frames[0]?.at ?? now;
    const lastAt = frames[frames.length - 1]?.at ?? firstAt;
    const targetAt = firstAt + (replay.durationMs > 0 ? elapsed / replay.durationMs : 1) * (lastAt - firstAt);
    let rightIndex = frames.findIndex(frame => frame.at >= targetAt);
    if (rightIndex < 0) rightIndex = frames.length - 1;
    const leftIndex = Math.max(0, rightIndex - (frames[rightIndex]?.at === targetAt ? 0 : 1));
    const left = frames[leftIndex] || frames[0];
    const right = frames[rightIndex] || left;
    const blend = right.at > left.at ? clamp((targetAt - left.at) / (right.at - left.at), 0, 1) : 0;
    const leftPlayers = new Map(left.players.map(player => [player.id, player]));
    const rightPlayers = new Map(right.players.map(player => [player.id, player]));

    // Substitutions may change the active roster between captured frames. Render the
    // union of both snapshots and switch visibility at the midpoint of each transition.
    for (const player of game.players) {
      const id = String(player.id);
      const previous = leftPlayers.get(id);
      const next = rightPlayers.get(id);
      const root = player.visual?.root;
      if (root) root.visible = Boolean(blend < 0.5 ? previous : next);
      if (!previous && !next) continue;
      const from = previous || next;
      const to = next || previous;
      player.pos.x = from.x + (to.x - from.x) * blend;
      player.pos.y = from.y + (to.y - from.y) * blend;
      player.pos.z = from.z + (to.z - from.z) * blend;
      const facingDelta = Math.atan2(Math.sin(to.facing - from.facing), Math.cos(to.facing - from.facing));
      player.facing = from.facing + facingDelta * blend;
      player.vel?.set?.(
        from.vx + (to.vx - from.vx) * blend, 0,
        from.vz + (to.vz - from.vz) * blend
      );
      player.animState = blend < 0.5 ? from.animState : to.animState;
      player.animTimer = from.animTimer + (to.animTimer - from.animTimer) * blend;
      player.stridePhase = from.stridePhase + (to.stridePhase - from.stridePhase) * blend;
    }

    for (const key of ['x', 'y', 'z']) {
      game.ball.pos[key] = left.ball[key] + (right.ball[key] - left.ball[key]) * blend;
    }
    game.ball.vel?.set?.(
      left.ball.vx + (right.ball.vx - left.ball.vx) * blend,
      left.ball.vy + (right.ball.vy - left.ball.vy) * blend,
      left.ball.vz + (right.ball.vz - left.ball.vz) * blend
    );
    game.ball.owner = null;
    game.ball.syncVisual?.(playbackDt);
    return elapsed >= replay.durationMs;
  }

  finish() {
    const completed = this.active;
    if (completed?.ball) {
      completed.ball.owner = completed.originalBallOwner;
      if (completed.originalBallQuaternion && completed.ball.mesh?.quaternion?.copy) {
        completed.ball.mesh.quaternion.copy(completed.originalBallQuaternion);
      }
      completed.ball.syncVisual?.(0);
    }
    if (completed?.originalPlayerVisualStates) {
      for (const snapshot of completed.originalPlayerVisualStates) restorePlayerVisualState(snapshot);
    }
    if (completed?.originalVisibility) {
      for (const [player, visible] of completed.originalVisibility) {
        if (player?.visual?.root) player.visual.root.visible = visible;
      }
    }
    this.active = null;
    // Keep queued groups so the next replay can play after this one.
    if (this.pending.length === 0) this.frames = [];
    return completed;
  }
}
