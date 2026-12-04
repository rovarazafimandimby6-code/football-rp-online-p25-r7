import { skillAccuracy, dominantFootFactor, strikeFoot, shotSpin, tackleControlScore, goalkeeperSaveReach, paceSpeedFactor, paceAccelerationRate } from './gameplay-tuning.js';
import { classifyTackle } from './referee.js';
import { chooseSkillMove } from './skill-moves.js';
import { updateStamina, staminaSpeedFactor, staminaAccelerationFactor } from './stamina.js';
import { SceneManager } from './scene.js';
import { FieldBuilder } from './field.js';
import { PITCH } from './pitch.js';
import { WeatherManager } from './weather.js';
import { Player } from './player.js';
import { Ball } from './ball.js';
import { PhysicsEngine } from './physics.js';
import { BroadcastCamera } from './camera.js';
import { TeamAI, createTeamRoster } from './ai.js';
import { createMatchSquad } from './match-squad.js';
import { validateSubstitution } from './substitution-manager.js';
import { selectAISubstitution } from './ai-substitution-manager.js';
import { ControlsManager } from './controls.js';
import { MatchState } from './match.js';
import { UIManager } from './ui.js';
import { selectRolePlayer } from './role-presentation.js';
import { OnlineMatchBridge } from './online-match-bridge.js';
import { TeamVoiceChat } from './team-voice-chat.js';
import { LocalMatchReplay } from './local-match-replay.js';
import { isMatchReplayActive } from './match-replay-guard.js';
import { AudioDirector } from './audio-director.js';
import { createOfflinePenaltyShootout, getOfflinePenaltyShootoutView, resolveOfflinePenaltyAttempt } from './offline-penalty-shootout.js';

export class Game {
  constructor(container, callbacks = {}) {
    this.audio = new AudioDirector();
    this.onlineScoreInitialized = false;
    this.onlineLastPhase = null;
    this.sceneMgr = new SceneManager(container);
    this.field = new FieldBuilder(this.sceneMgr.scene);
    this.weather = new WeatherManager(this.sceneMgr);
    this.ball = new Ball(this.sceneMgr.scene);
    this.physics = new PhysicsEngine();
    this.cam = new BroadcastCamera(this.sceneMgr.camera, callbacks.cameraMode || 'player');
    this.cam.setZoom(callbacks.cameraZoom ?? 55);
    this.ai = new TeamAI();
    this.controls = new ControlsManager();
    this.match = new MatchState({ extraTimeEnabled: Boolean(callbacks.extraTimeEnabled) });
    this.firstKickoffTeam = Math.random() < 0.5 ? 'blue' : 'red';
    this.nextKickoffTeam = this.firstKickoffTeam;
    this.localKickoffTimer = 0;
    this.matchResultReported = false;
    this.matchResultReportPending = false;
    this.matchResultRetryAt = 0;
    this.offlinePenaltyShootout = null;
    this.onlineHalftimeShown = false;
    this.onlineKickoffShown = false;
    this.onlineReplayId = null;
    this.onlineRestartKey = null;
    this.localReplay = new LocalMatchReplay();
    this.playerMatchStats = this.createPlayerMatchStats();
    this.pendingControlledPass = null;
    this.callForPassCooldown = 0;
    this.onMatchEnd = callbacks.onMatchEnd || null;
    this.onExitMatch = callbacks.onExitMatch || null;

    const rosterConfigs = [
      ...createTeamRoster('blue', '2-2', callbacks.homeRoster, callbacks.careerPlayerId),
      ...createTeamRoster('red', '2-2', callbacks.awayRoster)
    ];
    const requestedRole = ['GK', 'DEF', 'MID', 'FWD'].includes(callbacks.playerRole) ? callbacks.playerRole : 'FWD';
    const controlledConfig = rosterConfigs.find((cfg) => cfg.team === 'blue' && cfg.id === callbacks.careerPlayerId)
      || rosterConfigs.find((cfg) => cfg.team === 'blue' && cfg.role === requestedRole)
      || rosterConfigs.find((cfg) => cfg.team === 'blue' && cfg.slotIndex === 4)
      || rosterConfigs.find((cfg) => cfg.team === 'blue');
    this.players = rosterConfigs.map((cfg) => {
      const kitColors = cfg.team === 'blue' ? callbacks.homeKitColors : callbacks.awayKitColors;
      const appearance = {
        ...(cfg === controlledConfig ? (callbacks.playerAppearance || {}) : {}),
        ...(kitColors ? { kitColors, sponsor: kitColors.sponsor || null } : {})
      };
      return new Player({
        ...cfg,
        appearance,
        ...(cfg === controlledConfig ? {
          attributes: callbacks.playerAttributes,
          preferredFoot: callbacks.preferredFoot
        } : {})
      });
    });
    const startingIds = new Set(this.players.filter(player => player.team === 'blue').map(player => player.id));
    this.benchPlayers = {
      blue: createMatchSquad('blue', '2-2', callbacks.homeRoster, callbacks.careerPlayerId).substitutes
        .filter(player => player.id !== null && player.id !== undefined && !startingIds.has(player.id)),
      red: createMatchSquad('red', '2-2', callbacks.awayRoster).substitutes
        .filter(player => player.id !== null && player.id !== undefined && !this.players.some(starter => starter.team === 'red' && starter.id === player.id))
    };
    this.substitutionsUsed = { blue: 0, red: 0 };
    this.substitutionLimit = null;
    this.aiSubstitutionCheckTimer = 0;

    for (const p of this.players) {
      this.sceneMgr.scene.add(p.visual.root);
    }

    this.activePlayer = this.players.find(player => player.team === 'blue' && player.id === callbacks.careerPlayerId)
      || selectRolePlayer(this.players, callbacks.playerRole);
    if (callbacks.playerName) this.activePlayer.name = String(callbacks.playerName).slice(0, 20);
    if (Number.isInteger(callbacks.playerNumber) && callbacks.playerNumber >= 1 && callbacks.playerNumber <= 99) this.activePlayer.setNumber(callbacks.playerNumber);
    this.activePlayer.isControlled = true;
    this.onlineBridge = null;
    this.teamVoice = callbacks.onlineClient && callbacks.onlineJoinResult ? new TeamVoiceChat({
      client: callbacks.onlineClient,
      playerId: callbacks.onlineJoinResult.playerId,
      team: callbacks.onlineJoinResult.team,
      onStatus: message => this.ui?.setStatus?.(message)
    }) : null;
    if (callbacks.onlineClient && callbacks.onlineJoinResult) {
      this.onlineBridge = new OnlineMatchBridge({ client: callbacks.onlineClient, players: this.players, ball: this.ball, controls: this.controls, camera: this.cam,
        onResolveMissingPlayer: (remote) => {
          const reserve = new Player({
            id: remote.id, team: remote.team, slotIndex: remote.slot,
            role: ['GK','DEF','MID','FWD'].includes(remote.role) ? remote.role : 'MID',
            name: String(remote.name || 'Réserviste').slice(0, 20),
            number: Number.isInteger(remote.slot) ? remote.slot + 1 : 12,
            appearance: { ...(remote.appearance && typeof remote.appearance === 'object' ? remote.appearance : {}), ...(remote.team === 'blue' ? { kitColors: callbacks.homeKitColors, sponsor: callbacks.homeKitColors?.sponsor || null } : { kitColors: callbacks.awayKitColors, sponsor: callbacks.awayKitColors?.sponsor || null }) }
          });
          reserve.serverPlayerId = remote.id;
          reserve.isOnPitch = remote.isOnPitch !== false;
          this.sceneMgr.scene.add(reserve.visual.root);
          return reserve;
        },
        onError: (error) => this.ui?.setStatus?.(`RÉSEAU : ${String(error?.message || 'connexion interrompue').slice(0, 48)}`),
        onState: (state) => {
          this.teamVoice?.syncPeers(state.players || [], state.phase);
          this.ui?.setVoiceAvailable?.(state.phase === 'playing' || state.phase === 'halftime');
          const replay = state.replay;
          if (replay?.status === 'playing' && replay.id !== this.onlineReplayId) {
            this.onlineReplayId = replay.id;
            const replayLabel = replay.type === 'goal' ? 'BUT' : replay.type === 'exceptional-save' ? 'PARADE EXCEPTIONNELLE' : replay.type === 'woodwork' ? 'POTEAU / BARRE' : replay.type === 'important-chance' ? 'OCCASION IMPORTANTE' : 'ACTION IMPORTANTE';
            this.ui?.setStatus?.(`REPLAY · ${replayLabel}`);
          } else if (replay?.status === 'completed' && replay.id === this.onlineReplayId) {
            this.ui?.setStatus?.('FIN DU REPLAY · REPRISE DU MATCH');
            this.onlineReplayId = null;
          }
          const previousBlueScore = this.match.blueScore;
          const previousRedScore = this.match.redScore;
          this.match.blueScore = state.score?.blue ?? this.match.blueScore;
          this.match.redScore = state.score?.red ?? this.match.redScore;
          if (this.onlineScoreInitialized && (this.match.blueScore > previousBlueScore || this.match.redScore > previousRedScore)) {
            const scoringTeam = this.match.blueScore > previousBlueScore ? 'blue' : 'red';
            this.audio?.playFx('goal');
            this.announceCommentary('goal', { team: scoringTeam, teamName: state.teams?.[scoringTeam]?.name || (scoringTeam === 'blue' ? 'les bleus' : 'les rouges') });
          }
          this.onlineScoreInitialized = true;
          if (this.onlineLastPhase !== state.phase && state.phase === 'halftime') {
            this.audio?.playFx('halftime');
            this.announceCommentary('halftime');
          } else if (this.onlineLastPhase !== state.phase && state.phase === 'fulltime') {
            this.audio?.playFx('fulltime');
            this.announceCommentary('fulltime');
          }
          this.onlineLastPhase = state.phase;
          this.match.period = state.period || 1;
          this.match.halftimeKind = state.halftimeKind || null;
          this.match.elapsedMatchTime = Math.max(0, (state.elapsedMs || 0) / 1000);
          this.match.timeLeft = Math.max(0, ((state.durationMs || 240000) - (state.elapsedMs || 0)) / 1000);
          this.match.phaseTimer = Math.max(0, (state.halftimeRemainingMs || 0) / 1000);
          if (state.kickoffPending && state.kickoffRemainingMs > 0) {
            this.onlineKickoffShown = true;
            const kickoffLabel = state.period === 3 ? 'PROLONGATION 1 · ' : state.period === 4 ? 'PROLONGATION 2 · ' : '';
            this.ui?.setStatus?.(`${kickoffLabel}COUP D’ENVOI · ${Math.ceil(state.kickoffRemainingMs / 1000)}`);
          } else if (this.onlineKickoffShown) {
            this.onlineKickoffShown = false;
            this.ui?.setStatus?.(state.period === 3 ? 'PROLONGATION 1' : state.period === 4 ? 'PROLONGATION 2' : 'BON MATCH');
          }
          const restart = state.stoppageRestart;
          if (state.phase === 'playing' && restart?.status === 'ready') {
            const restartKey = `${restart.at}:${restart.type}:${restart.team}`;
            if (restartKey !== this.onlineRestartKey) {
              this.onlineRestartKey = restartKey;
              const restartLabel = restart.type === 'throw-in' ? 'TOUCHE' : restart.type === 'corner' ? 'CORNER' : 'SIX MÈTRES';
              this.ui?.setStatus?.(`${restartLabel} · ${restart.team === 'blue' ? 'BLEU' : 'ROUGE'}`);
            }
          }
          const controlled = this.players.find(player => player.isControlled);
          if (controlled) this.activePlayer = controlled;
          this.ui?.setBenchStatus?.(state.players || [], callbacks.onlineJoinResult.playerId, state.phase, state.rotationRequests || [], state.rotationAvailable === true);
          if (state.phase === 'halftime') this.ui?.setHalftimeReadiness?.(state.halftimeReady?.[callbacks.onlineJoinResult.team] === true);
          if (state.phase === 'fulltime') {
            this.match.phase = 'fulltime';
            if (state.result && !this.onlineMatchReportShown) {
              this.onlineMatchReportShown = true;
              this.ui?.showMatchReport?.(state.result);
            }
          }
          else if (state.phase === 'halftime') this.match.phase = 'halftime';
          else if (state.phase === 'penalty-shootout') {
            this.match.phase = 'penalty-shootout';
            const turn = state.penaltyShootout && state.penaltyShootout.turn;
            if (turn) this.ui.setStatus('TIRS AU BUT · ' + (turn.team === 'blue' ? 'BLEU' : 'ROUGE') + ' · ' + turn.attemptNumber + (turn.suddenDeath ? ' · MORT SUBITE' : ''));
          }
          else if (state.phase === 'playing') this.match.phase = 'playing';
        }
      });
      this.onlineBridge.bindJoin(callbacks.onlineJoinResult);
      if (callbacks.onlineJoinResult.state) this.onlineBridge.applyState(callbacks.onlineJoinResult.state);
      const joined = this.players.find(player => player.team === callbacks.onlineJoinResult.team && player.slotIndex === callbacks.onlineJoinResult.slot);
      if (joined) { for (const player of this.players) player.isControlled = false; joined.isControlled = true; this.activePlayer = joined; }
    }
    const pauseButton = document.getElementById('pause'); if (pauseButton) pauseButton.hidden = Boolean(this.onlineBridge);

    this.ui = new UIManager(this.players, {
      isOnline: Boolean(this.onlineBridge),
      onVoiceStart: () => this.teamVoice?.beginTalking(),
      onVoiceStop: () => this.teamVoice?.endTalking(),
      onToggleCamera: () => {
        const modes = ['player', 'broadcast', 'spectator'];
        const current = this.onlineBridge?.normalCameraMode || this.cam.mode;
        const next = modes[(Math.max(0, modes.indexOf(current)) + 1) % modes.length];
        if (this.onlineBridge) this.onlineBridge.setPreferredCameraMode(next);
        else this.cam.setMode(next);
        this.ui?.setCameraModeLabel?.(next);
        this.ui?.setStatus?.('CAMÉRA : ' + ({ player: 'JOUEUR', broadcast: 'DIFFUSION TV', spectator: 'SPECTATEUR' }[next]));
      },
      onTogglePause: () => this.togglePause(),
      onRotate: async (outgoingId, incomingId) => {
        try {
          const rotated = await this.onlineBridge?.rotatePlayers(outgoingId, incomingId);
          if (rotated) this.ui?.setStatus?.('REMPLACEMENT VALIDÉ PAR LE SERVEUR');
          return rotated;
        } catch (error) {
          this.ui?.setStatus?.(`REMPLACEMENT : ${String(error?.message || 'refusé').slice(0, 42)}`);
          throw error;
        }
      },
      onContinueHalftime: async () => {
        try {
          const result = await this.onlineBridge?.continueFromHalftime();
          if (result) this.ui?.setStatus?.('REPRISE DEMANDÉE');
          else this.ui?.setHalftimeReadiness?.(false);
          return result;
        } catch (error) {
          this.ui?.setHalftimeReadiness?.(false);
          this.ui?.setStatus?.(`REPRISE : ${String(error?.message || 'impossible').slice(0, 42)}`);
          throw error;
        }
      },
      onRequestEntry: async () => {
        try {
          const result = await this.onlineBridge?.requestEntry();
          if (result?.queued) this.ui?.setStatus?.('DEMANDE D’ENTRÉE ENREGISTRÉE');
        } catch (error) {
          this.ui?.setStatus?.(`ENTRÉE : ${String(error?.message || 'demande impossible').slice(0, 42)}`);
        }
      },
      onOpenStats: () => this.ui.renderStats(this.match),
      onFormation: (f) => {
        this.ai.formation = f;
        this.ai.applyFormation(this.players, 'blue', f);
        this.ui.setStatus(`FORMATION ${f}`);
      },
      onMentality: (m) => {
        this.ai.mentality = m;
        this.ui.setStatus(`STYLE ${m.toUpperCase()}`);
      },
      onPressStyle: (ps) => {
        this.ai.pressStyle = ps;
        this.ui.setStatus(`BLOC ${ps.toUpperCase()}`);
      },
      onWeather: (w) => this.weather.setWeather(w),
      onQuality: (q) => this.sceneMgr.setQuality(q),
      getAudioSettings: () => this.audio?.getSettings?.() || {},
      onAudioSettings: (settings) => this.audio?.setSettings?.(settings),
      onCameraMode: (mode) => { if (this.cam.setMode(mode)) { callbacks.onCameraMode?.(mode); this.ui.setStatus(`CAMÉRA : ${{player:'IMMERSION JOUEUR',touchline:'LIGNE DE TOUCHE',broadcast:'DIFFUSION TV',close:'RAPPROCHÉE',tactical:'TACTIQUE',spectator:'VUE SPECTATEUR'}[mode]}`); } },
      onCameraZoom: (value) => { const zoom = this.cam.setZoom(value); callbacks.onCameraZoom?.(zoom); this.ui.setStatus(`ZOOM CAMÉRA : ${zoom}%`); },
      getCameraMode: () => this.cam.mode,
      getCameraZoom: () => this.cam.zoom,
      onOverlayAction: () => this.handleOverlayAction(),
      getSubstitutionOptions: () => this.getSubstitutionOptions(),
      onSubstitute: (outgoingId, incomingId) => this.applySubstitution(outgoingId, incomingId),
      onPenaltyInput: (input) => this.resolveLocalPenaltyInput(input),
      onExitMatch: () => callbacks.onExitMatch?.()
    });

    if (this.onlineBridge?.activeReplay) this.ui.setStatus('REPLAY · ACTION EN COURS');

    this.lastTime = 0;
    this.lastFrameAt = 0;
    this.fpsAccum = 0;
    this.fpsFrames = 0;
    this.currentFps = 60;
    this.audioCtx = null;
    this.running = false;
    this.rafId = 0;
    this._onVisibilityChange = () => {
      this.lastTime = performance.now();
      this.lastFrameAt = this.lastTime;
    };
    document.addEventListener('visibilitychange', this._onVisibilityChange);

    this.resetPositions();
  }

  playTone(freq, duration = 0.08, gainVal = 0.05) {
    return this.audio?.tone(freq, duration, gainVal) || false;
  }

  announceCommentary(type, data = {}) {
    const halfDuration = Math.max(1, Number(this.match.halfDuration) || 120);
    const minute = Math.min(90, Math.floor((this.match.elapsedMatchTime / (halfDuration * 2)) * 90));
    return this.audio?.announce(type, { minute, score: { blue: this.match.blueScore, red: this.match.redScore }, ...data }) || false;
  }

  resetPositions() {
    this.ball.reset(0, 0);
    for (const p of this.players) {
      p.pos.x = p.homePos.x;
      p.pos.z = p.homePos.z;
      p.vel.x = 0;
      p.vel.z = 0;
      p.facing = (this.ai.attackDirection[p.team] || (p.team === 'blue' ? 1 : -1)) > 0 ? Math.PI / 2 : -Math.PI / 2;
      p.animState = 'idle';
      p.animTimer = 0;
      p.tackleTimer = 0;
      p.callTimer = 0;
    }
    this.callForPassCooldown = 0;
    this.setControlledPlayer(this.activePlayer || this.players.find((p) => p.team === 'blue' && p.slotIndex === 4));
    if (!this.onlineBridge) this.prepareLocalKickoff(this.nextKickoffTeam || 'blue');
  }

  prepareLocalKickoff(team) {
    if (!['blue', 'red'].includes(team)) return false;
    const direction = this.ai.attackDirection[team] || (team === 'blue' ? 1 : -1);
    const candidates = this.players.filter(player => player.team === team).sort((a, b) => {
      const rank = player => (player.role === 'FWD' ? 0 : player.role === 'MID' ? 1 : player.role === 'DEF' ? 2 : 3) + (player.isControlled ? -0.2 : 0);
      return rank(a) - rank(b) || a.slotIndex - b.slotIndex;
    });
    const kicker = candidates[0];
    if (!kicker) return false;
    for (const player of this.players) {
      const ownKickoff = player.team === team;
      const lane = (Number.isInteger(player.slotIndex) ? player.slotIndex : 2) - 2;
      if (player.role === 'GK') { player.pos.x = (ownKickoff ? -direction : direction) * 24; player.pos.z = 0; }
      else if (ownKickoff && player === kicker) { player.pos.x = -direction * 0.92; player.pos.z = 0; }
      else if (ownKickoff) {
        const depth = player.role === 'DEF' ? 13 : 7;
        player.pos.x = -direction * depth;
        player.pos.z = lane * (player.role === 'DEF' ? 3.2 : 2.8);
      } else {
        const depth = player.role === 'DEF' ? 13 : 10;
        player.pos.x = direction * depth;
        player.pos.z = lane * 2.5;
      }
      player.vel.x = 0; player.vel.z = 0;
      player.facing = ownKickoff ? direction * Math.PI / 2 : -direction * Math.PI / 2;
      player.animState = 'idle';
    }
    this.ball.reset(0, 0);
    this.ball.owner = kicker;
    this.ball.lastTouchTeam = null;
    this.ball.lastTouchPlayer = null;
    this.nextKickoffTeam = null;
    this.localKickoffTimer = 1.2;
    this.ui?.setStatus?.('COUP D’ENVOI');
    return true;
  }

  createPlayerMatchStats() { return { goals: 0, assists: 0, shots: 0, passes: 0, completedPasses: 0, tackles: 0, interceptions: 0 }; }

  setControlledPlayer(player) {
    if (!player || player.team !== 'blue') return;
    for (const p of this.players) p.isControlled = false;
    player.isControlled = true;
    this.activePlayer = player;
  }

  getVirtualMatchSeconds() {
    const duration = Math.max(1, this.match.halfDuration * 2);
    return Math.max(0, this.match.elapsedMatchTime / duration * 5_400);
  }

  getSubstitutionOptions() {
    if (this.onlineBridge || !['paused', 'halftime', 'goal'].includes(this.match.phase) || (Number.isFinite(this.substitutionLimit) && this.substitutionsUsed.blue >= this.substitutionLimit)) {
      return { pairs: [], used: this.substitutionsUsed.blue, limit: this.substitutionLimit };
    }
    const outgoing = this.players.filter(player => player.team === 'blue' && !player.isControlled);
    const pairs = outgoing.flatMap(player => this.benchPlayers.blue
      .map(candidate => ({ outgoing: player, incoming: candidate })));
    return { pairs, used: this.substitutionsUsed.blue, limit: this.substitutionLimit };
  }

  applySubstitution(outgoingId, incomingId) {
    const outgoing = this.players.find(player => player.id === outgoingId);
    const incomingIndex = this.benchPlayers.blue.findIndex(player => player.id === incomingId);
    const incoming = incomingIndex >= 0 ? this.benchPlayers.blue[incomingIndex] : null;
    const validation = validateSubstitution({
      phase: this.match.phase,
      online: Boolean(this.onlineBridge),
      outgoing,
      incoming,
      activePlayer: this.activePlayer,
      used: this.substitutionsUsed.blue,
      limit: this.substitutionLimit,
      elapsedMatchSeconds: this.getVirtualMatchSeconds()
    });
    if (!validation.ok) return validation;

    const replacement = new Player({
      id: incoming.id,
      team: 'blue',
      number: incoming.number,
      name: incoming.name,
      role: incoming.role || outgoing.role,
      specialty: incoming.specialty || incoming.archetype || 'balanced',
      slotIndex: outgoing.slotIndex,
      homePos: { ...outgoing.homePos },
      attributes: incoming.attributes || {
        pace: incoming.rating ?? 50, shooting: incoming.rating ?? 50,
        passing: incoming.rating ?? 50, defense: incoming.rating ?? 50,
        stamina: incoming.rating ?? 50, control: incoming.rating ?? 50
      },
      preferredFoot: incoming.preferredFoot || null,
      appearance: incoming.appearance || null
    });
    replacement.lastSubstitutedOutAt = incoming.lastSubstitutedOutAt ?? null;
    replacement.pos = { ...outgoing.pos };
    replacement.vel = { x: 0, z: 0 };
    replacement.facing = outgoing.facing;

    const playerIndex = this.players.indexOf(outgoing);
    if (playerIndex < 0) {
      replacement.visual.dispose();
      return { ok: false, code: 'outgoing-not-on-pitch', message: 'Joueur sortant introuvable.' };
    }
    this.sceneMgr.scene.remove(outgoing.visual.root);
    outgoing.visual.dispose();
    this.sceneMgr.scene.add(replacement.visual.root);
    this.players[playerIndex] = replacement;
    this.ui.replacePlayer(outgoing, replacement);

    if (this.ball.owner === outgoing) this.ball.owner = replacement;
    if (this.ball.lastTouchPlayer === outgoing) this.ball.lastTouchPlayer = replacement;

    this.benchPlayers.blue.splice(incomingIndex, 1);
    const attributes = { ...outgoing.attributes };
    const averageRating = Math.round(Object.values(attributes).reduce((sum, value) => sum + value, 0) / Math.max(1, Object.keys(attributes).length));
    this.benchPlayers.blue.push({
      id: outgoing.id, name: outgoing.name, role: outgoing.role, number: outgoing.number,
      attributes, rating: averageRating, specialty: outgoing.specialty,
      preferredFoot: outgoing.preferredFoot, lastSubstitutedOutAt: this.getVirtualMatchSeconds()
    });
    this.substitutionsUsed.blue += 1;
    this.match.recordEvent('substitution', 'blue', `${outgoing.name} → ${replacement.name}`);
    return { ok: true, code: 'substitution-complete', message: `Remplacement : ${outgoing.name} sort, ${replacement.name} entre.` };
  }


  applyAISubstitution(team, pair) {
    if (!pair || pair.team !== team || !['blue', 'red'].includes(team)) return false;
    const { outgoing, incoming } = pair;
    const bench = this.benchPlayers[team];
    const incomingIndex = bench.findIndex(player => player.id === incoming.id);
    const playerIndex = this.players.indexOf(outgoing);
    if (incomingIndex < 0 || playerIndex < 0 || outgoing.isControlled || outgoing.team !== team) return false;
    const replacement = new Player({
      id: incoming.id, team, number: incoming.number, name: incoming.name, role: incoming.role || outgoing.role,
      specialty: incoming.specialty || incoming.archetype || 'balanced', slotIndex: outgoing.slotIndex,
      homePos: { ...outgoing.homePos },
      attributes: incoming.attributes || { pace: incoming.rating ?? 50, shooting: incoming.rating ?? 50, passing: incoming.rating ?? 50, defense: incoming.rating ?? 50, stamina: incoming.rating ?? 50, control: incoming.rating ?? 50 },
      preferredFoot: incoming.preferredFoot || null, appearance: incoming.appearance || null
    });
    replacement.lastSubstitutedOutAt = incoming.lastSubstitutedOutAt ?? null;
    replacement.pos = { ...outgoing.pos };
    replacement.vel = { x: 0, z: 0 };
    replacement.facing = outgoing.facing;
    this.sceneMgr.scene.remove(outgoing.visual.root);
    outgoing.visual.dispose();
    this.sceneMgr.scene.add(replacement.visual.root);
    this.players[playerIndex] = replacement;
    this.ui.replacePlayer(outgoing, replacement);
    if (this.ball.owner === outgoing) this.ball.owner = replacement;
    if (this.ball.lastTouchPlayer === outgoing) this.ball.lastTouchPlayer = replacement;
    bench.splice(incomingIndex, 1);
    const attributes = { ...outgoing.attributes };
    const values = Object.values(attributes);
    const averageRating = Math.round(values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length));
    bench.push({ id: outgoing.id, name: outgoing.name, role: outgoing.role, number: outgoing.number, attributes, rating: averageRating, specialty: outgoing.specialty, preferredFoot: outgoing.preferredFoot, lastSubstitutedOutAt: this.getVirtualMatchSeconds() });
    this.substitutionsUsed[team] += 1;
    this.match.recordEvent('substitution', team, `${outgoing.name} → ${replacement.name} (IA)`);
    return true;
  }

  processAISubstitutions(dt) {
    if (this.onlineBridge || this.match.phase !== 'playing') return;
    this.aiSubstitutionCheckTimer -= Math.max(0, dt);
    if (this.aiSubstitutionCheckTimer > 0) return;
    this.aiSubstitutionCheckTimer = 2.5;
    const totalDuration = Math.max(1, this.match.halfDuration * 2);
    const elapsedRatio = this.match.elapsedMatchTime / totalDuration;
    for (const team of ['blue', 'red']) {
      const pair = selectAISubstitution({
        team, players: this.players, bench: this.benchPlayers[team],
        used: this.substitutionsUsed[team], limit: this.substitutionLimit,
        elapsedMatchSeconds: this.getVirtualMatchSeconds(), elapsedRatio
      });
      if (pair && this.applyAISubstitution(team, pair)) {
        this.ui.setStatus(`REMPLACEMENT IA · ${team === 'blue' ? 'BLEUS' : 'ROUGES'} : ${pair.outgoing.name} → ${pair.incoming.name}`);
      }
    }
  }

  togglePause() {
    // Les replays obligatoires sont une séquence continue : la pause ne peut pas
    // interrompre leur lecture ni laisser l'interface dans un état désynchronisé.
    if (isMatchReplayActive(this.localReplay, this.onlineBridge)) return false;
    if (this.match.phase === 'playing') {
      this.match.phase = 'paused';
      this.ui.showPauseMenu(this.match, this.activePlayer);
    } else if (this.match.phase === 'paused') {
      this.match.phase = 'playing';
      this.ui.hideOverlay();
    }
  }

  swapEnds() {
    // Changement de côté réglementaire à la mi-temps, sans changer les équipes.
    this.ai.attackDirection.blue *= -1;
    this.ai.attackDirection.red *= -1;
    for (const p of this.players) p.homePos.x *= -1;
    this.ui.setStatus('CHANGEMENT DE CÔTÉ');
  }

  beginOfflinePenaltyShootout() {
    if (this.onlineBridge || !this.match.getResult()?.requiresPenaltyShootout) return false;
    try {
      this.offlinePenaltyShootout = createOfflinePenaltyShootout({
        blueRoster: this.players.filter(player => player.team === 'blue').map(player => ({ id: player.id, role: player.role, attributes: player.attributes })),
        redRoster: this.players.filter(player => player.team === 'red').map(player => ({ id: player.id, role: player.role, attributes: player.attributes })),
        playerId: this.activePlayer.id,
        firstTeam: this.firstKickoffTeam
      });
      this.match.phase = 'penalty-shootout';
      this.ui.setStatus('SÉANCE DE TIRS AU BUT');
      this.advanceOfflinePenaltyShootout();
      return true;
    } catch (error) {
      console.error('[Football RP Offline] Impossible de lancer les tirs au but :', error);
      this.match.phase = 'fulltime';
      this.reportMatchEnd({ winner: null, requiresPenaltyShootout: false, penaltyShootoutError: true });
      this.ui.showOverlay('Fin du match', 'Égalité après prolongation. La séance de tirs au but n’a pas pu démarrer.', 'CONTINUER');
      return false;
    }
  }

  resolveLocalPenaltyInput(input) {
    const state = this.offlinePenaltyShootout;
    if (!state || state.phase !== 'active' || this.match.phase !== 'penalty-shootout') return false;
    const turn = getOfflinePenaltyShootoutView(state).turn;
    if (!turn) return false;
    try {
      const result = resolveOfflinePenaltyAttempt(state, {
        ...(turn.shooterId === state.playerId ? { shot: input } : {}),
        ...(turn.goalkeeperId === state.playerId ? { dive: input } : {})
      });
      this.offlinePenaltyShootout = result.state;
      this.advanceOfflinePenaltyShootout();
      return true;
    } catch (error) {
      this.ui.setStatus(`ACTION IMPOSSIBLE · ${String(error?.message || 'réessayez').slice(0, 36)}`);
      return false;
    }
  }

  advanceOfflinePenaltyShootout() {
    let state = this.offlinePenaltyShootout;
    if (!state) return false;
    while (state.phase === 'active') {
      const view = getOfflinePenaltyShootoutView(state);
      if (view.turn.shooterId === state.playerId) {
        this.ui.showPenaltyShootout(view, 'shooter');
        return true;
      }
      if (view.turn.goalkeeperId === state.playerId) {
        this.ui.showPenaltyShootout(view, 'goalkeeper');
        return true;
      }
      state = resolveOfflinePenaltyAttempt(state).state;
      this.offlinePenaltyShootout = state;
    }
    const view = getOfflinePenaltyShootoutView(state);
    this.match.phase = 'fulltime';
    this.match.penaltyShootoutResult = { blue: view.blue, red: view.red, winner: view.winner };
    this.audio?.playFx('whistle');
    this.reportMatchEnd({
      winner: view.winner,
      requiresPenaltyShootout: false,
      penalties: { blue: view.blue, red: view.red }
    });
    this.ui.showOverlay('Résultat des tirs au but', `BLEU ${view.blue} – ${view.red} ROUGE\\n${view.winner === 'blue' ? 'VICTOIRE BLEUE' : 'VICTOIRE ROUGE'}`, 'CONTINUER');
    return true;
  }

  finishLocalFulltime() {
    this.audio?.playFx('fulltime');
    this.announceCommentary('fulltime');
    const result = this.match.getResult();
    if (result?.requiresPenaltyShootout) {
      this.beginOfflinePenaltyShootout();
      return;
    }
    this.reportMatchEnd();
    const pos = this.match.getPossessionPercent();
    const verdict = this.match.blueScore > this.match.redScore
      ? "Victoire de l'équipe Bleue !"
      : this.match.blueScore < this.match.redScore
        ? "Victoire de l'équipe Rouge !"
        : 'Match nul !';
    this.ui.showOverlay('Fin du match', `${verdict}\\nScore final : ${this.match.blueScore} – ${this.match.redScore}\\nPossession : ${pos.blue}% – ${pos.red}%`, 'REJOUER');
  }

  reportMatchEnd(resultOverride = null) {
    if (this.matchResultReported || this.matchResultReportPending || this.match.phase !== 'fulltime' || Date.now() < this.matchResultRetryAt) return false;
    const result = { ...(this.match.getResult() || {}), ...(resultOverride || {}) };
    if (!result) return false;
    const matchId = this.match.matchId;
    const payload = { ...result, stats: structuredClone(this.match.stats), playerStats: { ...this.playerMatchStats, cleanSheet: result.redScore === 0, minutesPlayedMs: Math.round(Math.max(0, this.match.elapsedMatchTime) * 1000) } };
    try {
      const report = this.onMatchEnd?.(payload);
      if (report && typeof report.then === 'function') {
        this.matchResultReportPending = true;
        Promise.resolve(report).then(() => {
          if (this.match.matchId !== matchId) return;
          this.matchResultReported = true;
          this.matchResultReportPending = false;
          this.matchResultRetryAt = 0;
        }).catch(error => {
          if (this.match.matchId !== matchId) return;
          this.matchResultReportPending = false;
          this.matchResultRetryAt = Date.now() + 5_000;
          console.warn('[Football RP Online] Résultat non enregistré, nouvelle tentative programmée :', error);
        });
      } else {
        this.matchResultReported = true;
      }
      return true;
    } catch (error) {
      this.matchResultRetryAt = Date.now() + 5_000;
      console.warn('[Football RP Online] Résultat non enregistré, nouvelle tentative programmée :', error);
      return false;
    }
  }

  handleOverlayAction() {
    if (isMatchReplayActive(this.localReplay, this.onlineBridge)) return false;
    if (this.onlineBridge && this.match.phase === 'fulltime') { this.onExitMatch?.(); return; }
    if (this.onlineBridge && this.match.phase === 'halftime') { this.ui.hideOverlay(); return; }
    if (this.match.phase === 'paused') {
      this.match.phase = 'playing';
      this.ui.hideOverlay();
    } else if (this.match.phase === 'halftime') {
      this.match.startSecondHalf();
      this.swapEnds();
      this.nextKickoffTeam = this.firstKickoffTeam === 'blue' ? 'red' : 'blue';
      this.resetPositions();
      this.ui.hideOverlay();
      this.ui.setStatus(this.match.period === 2 ? '2E PÉRIODE — COUP D’ENVOI' : this.match.period === 3 ? 'PROLONGATION 1 — COUP D’ENVOI' : 'PROLONGATION 2 — COUP D’ENVOI');
      this.audio?.playFx('whistle');
    } else if (this.match.phase === 'fulltime') {
      this.match.reset();
      this.firstKickoffTeam = Math.random() < 0.5 ? 'blue' : 'red';
      this.nextKickoffTeam = this.firstKickoffTeam;
      this.playerMatchStats = this.createPlayerMatchStats();
      this.pendingControlledPass = null;
      this.matchResultReported = false;
      this.matchResultReportPending = false;
      this.matchResultRetryAt = 0;
      this.resetPositions();
      this.ui.hideOverlay();
      this.ui.setStatus('NOUVEAU MATCH');
      this.playTone(760, 0.22);
    }
  }

  findPassTarget(passer) {
    const fx = Math.sin(passer.facing);
    const fz = Math.cos(passer.facing);
    let best = null;
    let bestScore = -Infinity;

    for (const mate of this.players) {
      if (mate.team !== passer.team || mate === passer) continue;
      const dx = mate.pos.x - passer.pos.x;
      const dz = mate.pos.z - passer.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1.5 || dist > 38) continue;

      const dot = (dx / dist) * fx + (dz / dist) * fz;
      const attackDir = this.ai.attackDirection[passer.team] || (passer.team === 'blue' ? 1 : -1);
      const forwardBonus = dx * attackDir * 0.04;
      const score = dot * 2.2 - dist * 0.03 + forwardBonus;
      if (score > bestScore) {
        bestScore = score;
        best = mate;
      }
    }
    return best;
  }

  nearestOpponentPressure(player) {
    let nearest = 20;
    for (const other of this.players) {
      if (other.team === player.team) continue;
      nearest = Math.min(nearest, Math.hypot(other.pos.x - player.pos.x, other.pos.z - player.pos.z));
    }
    return Math.max(0, Math.min(1, (5 - nearest) / 5));
  }

  executePass(passer, lofted = false, preferredTarget = null) {
    if (this.ball.owner !== passer) return false;
    const target = preferredTarget && preferredTarget.team === passer.team && preferredTarget !== passer
      ? preferredTarget : this.findPassTarget(passer);
    let vx, vz;
    if (target) {
      const leadX = target.pos.x + target.vel.x * 0.25;
      const leadZ = target.pos.z + target.vel.z * 0.25;
      const dx = leadX - this.ball.pos.x;
      const dz = leadZ - this.ball.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      const speed = Math.min(24, Math.max(12.5, d * 1.15));
      const foot = strikeFoot(passer, this.ball);
      const accuracy = skillAccuracy(passer, 'passing', this.nearestOpponentPressure(passer), foot) * dominantFootFactor(passer, foot);
      const sideError = (1 - accuracy) * (passer.number % 2 ? 1 : -1) * 0.9;
      vx = (dx / d) * speed + (-dz / d) * sideError;
      vz = (dz / d) * speed + (dx / d) * sideError;
      passer.facing = Math.atan2(dx, dz);
    } else {
      const speed = 15.5;
      vx = Math.sin(passer.facing) * speed;
      vz = Math.cos(passer.facing) * speed;
    }

    const vy = lofted ? 8.2 : 0.8;
    this.ball.kick(vx, vy, vz, passer);
    passer.actionCooldown = 0.28;
    passer.triggerAnim('pass', 0.28);
    this.match.stats[passer.team].passes++;
    if (passer.isControlled) {
      this.playerMatchStats.passes++;
      this.pendingControlledPass = target ? { passer, target, remaining: 4.5 } : null;
    }
    this.match.recordEvent('pass', passer.team, passer.name);
    this.audio?.playFx('pass');

    // Changement automatique vers le coéquipier receveur
    // Football RP : une passe ne transfère jamais le contrôle humain au receveur.
    return true;
  }

  executeSkillMove(player) {
    if (this.ball.owner !== player || player.skillMoveCooldown > 0 || player.actionCooldown > 0.12) return false;
    let nearest = null;
    let nearestDistance = Infinity;
    for (const opponent of this.players) {
      if (opponent.team === player.team || opponent.role === 'GK' && Math.abs(opponent.pos.x - player.pos.x) > 8) continue;
      const distance = Math.hypot(opponent.pos.x - player.pos.x, opponent.pos.z - player.pos.z);
      if (distance < nearestDistance) { nearest = opponent; nearestDistance = distance; }
    }
    const move = chooseSkillMove(player, nearest);
    player.skillMoveCooldown = 1.05;
    player.skillMoveId = move.id;
    player.triggerAnim('skill', move.duration, move.side);
    const rightX = Math.cos(player.facing);
    const rightZ = -Math.sin(player.facing);
    const escape = nearestDistance < 3.4 ? move.side : (move.side || 1);
    player.vel.x += rightX * escape * 1.65;
    player.vel.z += rightZ * escape * 1.65;
    this.ui?.setStatus?.(move.label.toUpperCase());
    this.audio?.playFx('kick');
    return true;
  }

  executeShoot(shooter, power = 0.9) {
    if (this.ball.owner !== shooter) return false;
    const attackDir = this.ai.attackDirection[shooter.team] || (shooter.team === 'blue' ? 1 : -1);
    const targetX = attackDir * PITCH.HALF_L;
    let aimZ;
    if (shooter.isControlled) {
      const input = this.controls.getMoveVector();
      const aim = input.mag > 0.18 ? input : { x: Math.sin(shooter.facing), z: Math.cos(shooter.facing) };
      const forwardX = attackDir > 0 ? Math.max(0.2, aim.x) : Math.min(-0.2, aim.x);
      const projected = shooter.pos.z + (aim.z / Math.abs(forwardX)) * Math.abs(targetX - shooter.pos.x);
      aimZ = Math.max(-PITCH.GOAL_W * 0.42, Math.min(PITCH.GOAL_W * 0.42, projected * 0.28 + shooter.pos.z * 0.72));
    } else {
      aimZ = Math.max(-PITCH.GOAL_W * 0.36, Math.min(PITCH.GOAL_W * 0.36, shooter.pos.z * 0.25 + (Math.random() - 0.5) * 2.2));
    }

    const dx = targetX - this.ball.pos.x;
    const dz = aimZ - this.ball.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const foot = strikeFoot(shooter, this.ball);
    const shootingAccuracy = skillAccuracy(shooter, 'shooting', this.nearestOpponentPressure(shooter), foot) * dominantFootFactor(shooter, foot);
    const aimError = (1 - shootingAccuracy) * (shooter.number % 2 ? 1 : -1) * 2.4;
    aimZ = Math.max(-PITCH.GOAL_W * 0.6, Math.min(PITCH.GOAL_W * 0.6, aimZ + aimError));
    const spd = 22 + power * 10;
    const vy = 3.2 + power * 3.8;

    const curveSide = shooter.isControlled ? Math.max(-1, Math.min(1, this.controls.getMoveVector().x * attackDir)) : (shooter.number % 2 ? 0.35 : -0.35);
    const spin = shotSpin(shooter, foot, power, curveSide);
    this.ball.kick((dx / d) * spd, vy, (dz / d) * spd, shooter, spin);
    this.ball.lastShotPlayer = shooter;
    this.ball.lastShotAt = this.match.elapsedMatchTime;
    this.ball.lastShotSpeed = spd;
    shooter.facing = Math.atan2(dx, dz);
    shooter.actionCooldown = 0.34;
    shooter.triggerAnim('shoot', 0.34);

    this.match.stats[shooter.team].shots++;
    if (shooter.isControlled) this.playerMatchStats.shots++;
    this.match.recordEvent('shot', shooter.team, shooter.name);
    if (Math.abs(aimZ) <= PITCH.GOAL_W * 0.48) {
      this.match.stats[shooter.team].onTarget++;
    }
    this.audio?.playFx('kick');
    return true;
  }

  pressBallCarrier(player) {
    if (!player || this.ball.owner?.team === player.team) return false;
    const carrier = this.ball.owner;
    const target = carrier && carrier.team !== player.team
      ? carrier
      : this.players.filter(p => p.team !== player.team && p.role !== 'GK')
          .sort((a, b) => Math.hypot(a.pos.x - this.ball.pos.x, a.pos.z - this.ball.pos.z) - Math.hypot(b.pos.x - this.ball.pos.x, b.pos.z - this.ball.pos.z))[0];
    if (!target) return false;
    const dx = target.pos.x - player.pos.x;
    const dz = target.pos.z - player.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    player.facing = Math.atan2(dx, dz);
    if (d > 1.45) {
      player.vel.x = (dx / d) * 7.2;
      player.vel.z = (dz / d) * 7.2;
      player.actionCooldown = 0.24;
      player.triggerAnim('run', 0.28);
    } else this.tryTackle(player);
    return true;
  }

  tryGoalkeeperDive(player) {
    if (!player || player.role !== 'GK' || player.actionCooldown > 0) return false;
    const ballDx = this.ball.pos.x - player.pos.x;
    const ballDz = this.ball.pos.z - player.pos.z;
    const distance = Math.hypot(ballDx, ballDz);
    if (distance > 9 || this.ball.owner?.team === player.team) return false;
    const manual = this.controls.getMoveVector();
    const magnitude = Math.hypot(manual.x, manual.z);
    const diveDx = magnitude > 0.18 ? manual.x / magnitude : ballDx / Math.max(1, distance);
    const diveDz = magnitude > 0.18 ? manual.z / magnitude : ballDz / Math.max(1, distance);
    player.facing = Math.atan2(diveDx, diveDz);
    player.diveDir = Math.sign(diveDz) || Math.sign(ballDz) || 1;
    player.triggerAnim('dive', 0.58, player.diveDir);
    player.actionCooldown = 0.62;
    const reach = Math.min(1, 7 / Math.max(1, distance));
    player.vel.x = diveDx * 8.5 * reach;
    player.vel.z = diveDz * 8.5 * reach;
    const ballSpeed = Math.hypot(this.ball.vel.x, this.ball.vel.y, this.ball.vel.z);
    const saveReach = goalkeeperSaveReach(distance, player, ballSpeed);
    const approaching = (this.ball.vel.x * ballDx + this.ball.vel.z * ballDz) < 0;
    const ballDirectionX = ballDx / Math.max(1, distance);
    const ballDirectionZ = ballDz / Math.max(1, distance);
    const alignment = Math.max(0, diveDx * ballDirectionX + diveDz * ballDirectionZ);
    if (distance < saveReach * Math.max(0.12, alignment) && alignment > 0.28 && this.ball.vel.y < 5.5 && (approaching || ballSpeed < 2.2)) {
      this.ball.owner = player;
      this.ball.lastTouchTeam = player.team;
      this.ball.lastTouchPlayer = player;
      this.ball.vel.x = 0; this.ball.vel.y = 0; this.ball.vel.z = 0;
      this.ui.setStatus('ARRÊT DU GARDIEN');
      this.audio?.playFx('save');
    }
    return true;
  }

  tryTackle(player) {
    if (player.tackleTimer > 0 || player.actionCooldown > 0) return;
    // Ne jamais arracher le ballon à un partenaire : le tacle vise un adversaire ou un ballon libre.
    if (this.ball.owner?.team === player.team) return;

    // Détection simple d'une faute : contact de tacle par derrière sur un porteur.
    const victim = this.players.find((other) => {
      if (other.team === player.team || this.ball.owner !== other) return false;
      const dist = Math.hypot(player.pos.x - other.pos.x, player.pos.z - other.pos.z);
      const closingSpeed = Math.hypot(player.vel.x - other.vel.x, player.vel.z - other.vel.z);
      return classifyTackle({ tackler: player, victim: other, distance: dist, closingSpeed }).foul;
    });
    if (victim) {
      player.actionCooldown = 0.8;
      player.triggerAnim('tackle', 0.36);
      this.match.stats[player.team].fouls++;
      this.match.recordEvent('foul', player.team, player.name);
      const direction = this.ai.attackDirection[victim.team] || (victim.team === 'blue' ? 1 : -1);
      const distanceToGoal = PITCH.HALF_L - direction * victim.pos.x;
      const penaltyAwarded = distanceToGoal >= 0 && distanceToGoal <= 16.5 && Math.abs(victim.pos.z) <= 10.5;
      const restartX = penaltyAwarded ? direction * (PITCH.HALF_L - 11) : victim.pos.x;
      const restartZ = penaltyAwarded ? 0 : victim.pos.z;
      this.ui.setStatus((penaltyAwarded ? 'PÉNALTY' : 'FAUTE — COUP FRANC') + ' ' + (victim.team === 'blue' ? 'BLEU' : 'ROUGE'));
      this.audio?.playFx('whistle');
      this.handleBallEvent({ type: penaltyAwarded ? 'penalty' : 'freekick', team: victim.team, foulingTeam: player.team, x: restartX, z: restartZ });
      return;
    }

    player.tackleTimer = 0.32;
    player.actionCooldown = 0.55;
    player.triggerAnim('tackle', 0.36);

    const fx = Math.sin(player.facing);
    const fz = Math.cos(player.facing);
    player.vel.x = fx * 11.5;
    player.vel.z = fz * 11.5;

    const distBall = Math.hypot(this.ball.pos.x - player.pos.x, this.ball.pos.z - player.pos.z);
    const opponentCarrier = this.ball.owner && this.ball.owner.team !== player.team ? this.ball.owner : null;
    const closingSpeed = opponentCarrier ? Math.hypot(player.vel.x - opponentCarrier.vel.x, player.vel.z - opponentCarrier.vel.z) : 0;
    const duelScore = opponentCarrier ? tackleControlScore(player, opponentCarrier, distBall, closingSpeed) : 0.62;
    const recoveryReach = 1.28 + duelScore * 0.72;
    if (distBall < recoveryReach && (!opponentCarrier || duelScore >= 0.48)) {
      this.ball.owner = player;
      this.ball.lastTouchTeam = player.team;
      this.ball.lastTouchPlayer = player;
      this.ball.vel.set(player.vel.x * 0.22, 0, player.vel.z * 0.22);
      this.match.stats[player.team].tackles++;
      if (player.isControlled) this.playerMatchStats.tackles++;
      this.match.recordEvent('tackle', player.team, player.name);
      this.ui.setStatus(`TACLE RÉUSSI (${player.name})`);
      this.audio?.playFx('tackle');
    } else if (opponentCarrier && distBall < 2.15) {
      // Un tacle manqué peut dévier le ballon, sans attribuer automatiquement la possession.
      const dx = this.ball.pos.x - player.pos.x;
      const dz = this.ball.pos.z - player.pos.z;
      const length = Math.hypot(dx, dz) || 1;
      this.ball.owner = null;
      this.ball.vel.x += (dx / length) * (1.8 + duelScore * 2.2);
      this.ball.vel.z += (dz / length) * (1.8 + duelScore * 2.2);
      this.ball.vel.y = Math.max(this.ball.vel.y, 0.45);
    }
  }

  updateControlledPlayer(dt) {
    // Football RP : l'utilisateur conserve toujours le contrôle de son propre avatar.
    const p = this.activePlayer;
    if (!p) return;

    if (p.actionCooldown > 0) p.actionCooldown = Math.max(0, p.actionCooldown - dt);
    this.callForPassCooldown = Math.max(0, this.callForPassCooldown - dt);
    p.callTimer = Math.max(0, (p.callTimer || 0) - dt);
    if (p.tackleTimer > 0) {
      p.tackleTimer = Math.max(0, p.tackleTimer - dt);
      p.pos.x += p.vel.x * dt;
      p.pos.z += p.vel.z * dt;
      p.vel.x *= Math.pow(0.15, dt);
      p.vel.z *= Math.pow(0.15, dt);
      return;
    }

    const ballSituation = this.ball.owner === p ? 'own'
      : this.ball.owner ? (this.ball.owner.team === p.team ? 'teammate' : 'opponent')
        : 'loose';
    this.controls.setRole(p.role, ballSituation);
    const mv = this.controls.getMoveVector();
    const sprinting = this.controls.isSprinting() && p.stamina > 0.08 && mv.mag > 0.15;
    p.dribbleSprintHeld = this.ball.owner === p && sprinting;

    updateStamina(p, dt, { sprinting, effort: this.ball.owner === p ? 1.08 : 1, endurance: p.attributes?.stamina ?? 50 });
    const staminaFactor = staminaSpeedFactor(p.stamina);
    const paceFactor = paceSpeedFactor(p);
    const accelerationRate = paceAccelerationRate(p) * staminaAccelerationFactor(p.stamina);
    const baseSpeed = (this.ball.owner === p ? 8.1 : 8.8) * staminaFactor * paceFactor;
    const maxSpeed = sprinting ? baseSpeed * 1.32 : baseSpeed;

    if (mv.mag > 0.08) {
      const tx = mv.x * maxSpeed;
      const tz = mv.z * maxSpeed;
      p.vel.x += (tx - p.vel.x) * Math.min(1, dt * accelerationRate);
      p.vel.z += (tz - p.vel.z) * Math.min(1, dt * accelerationRate);
      p.facing = Math.atan2(mv.x, mv.z);
    } else {
      p.vel.x *= Math.pow(0.02, dt);
      p.vel.z *= Math.pow(0.02, dt);
    }

    p.pos.x += p.vel.x * dt;
    p.pos.z += p.vel.z * dt;

    // Actions tactiles / clavier
    const passReq = this.controls.consumePass();
    const pressReq = this.controls.consumePress();
    const shootReq = this.controls.consumeShoot();
    const lobReq = this.controls.consumeLob();
    const skillReq = this.controls.consumeSkillMove();
    const callReq = this.controls.consumeCallForPass();
    if (callReq && this.callForPassCooldown <= 0 && this.ball.owner !== p) {
      p.callTimer = 3.2;
      this.callForPassCooldown = 4.5;
      this.ui.setStatus('APPEL DE BALLE — DEMANDE TRANSMISE');
    }

    if (this.ball.owner === p) {
      if (shootReq) this.executeShoot(p, shootReq.power);
      else if (lobReq) this.executePass(p, true);
      else if (skillReq) this.executeSkillMove(p);
      else if (passReq) this.executePass(p, false);
    } else {
      // B déclenche une pression vers le porteur adverse ; A reste le tacle.
      if (pressReq) this.pressBallCarrier(p);
      if (shootReq) { if (p.role === 'GK') this.tryGoalkeeperDive(p); else this.tryTackle(p); }
      if (lobReq && p.role === 'GK') this.tryGoalkeeperDive(p);
    }
  }

  noteLocalReplayOpportunity(type, now = this.lastTime || performance.now()) {
    if (this.onlineBridge || !this.localReplay || this.localReplay.active) return false;
    const shooter = this.ball.lastShotPlayer;
    const shotAt = this.ball.lastShotAt;
    if (!shooter || !Number.isFinite(shotAt) || this.match.elapsedMatchTime - shotAt > 8) return false;
    return this.localReplay.noteOpportunity(type, `${shooter.id}:${shotAt}`, now);
  }

  startLocalReplay(type, durationMs, now = this.lastTime || performance.now(), events = []) {
    if (this.onlineBridge || !this.localReplay || this.localReplay.active) return false;
    if (!this.localReplay.begin(this, type, durationMs, now, events)) return false;
    this.controls.setReplayMode(true);
    const label = type === 'goal' ? 'BUT' : type === 'woodwork' ? 'POTEAU / BARRE' :
      type === 'exceptional-save' ? 'PARADE EXCEPTIONNELLE' : 'OCCASION IMPORTANTE';
    this.ui.setStatus(`REPLAY · ${label}`);
    return true;
  }

  handleBallEvent(ev) {
    if (!ev) return;
    if (ev.shotMissed) this.noteLocalReplayOpportunity('one-on-one-miss');

    if (ev.type === 'goal') {
      this.nextKickoffTeam = ev.scoringTeam === 'blue' ? 'red' : 'blue';
      this.field.triggerGoal();
      this.match.recordGoal(ev.scoringTeam);
      this.startLocalReplay('goal', 4_000);
      if (ev.scoringTeam === 'blue' && this.ball.lastTouchPlayer === this.activePlayer) this.playerMatchStats.goals++;
      const label = ev.scoringTeam === 'blue' ? 'BUT POUR LES BLEUS !' : 'BUT POUR LES ROUGES !';
      this.ui.setStatus(label);
      this.audio?.playFx('goal');
      this.announceCommentary('goal', { team: ev.scoringTeam, teamName: ev.scoringTeam === 'blue' ? 'les bleus' : 'les rouges' });
      for (const p of this.players) {
        if (p.team === ev.scoringTeam) p.triggerAnim('celebrate', 2.0);
      }
      return;
    }

    if (ev.type === 'goalkick' || ev.type === 'corner') {
      const shooter = this.ball.lastShotPlayer;
      const shotAge = this.match.elapsedMatchTime - (Number.isFinite(this.ball.lastShotAt) ? this.ball.lastShotAt : -Infinity);
      if (shooter && shotAge >= 0 && shotAge <= 8) {
        const direction = this.ai.attackDirection[shooter.team] || (shooter.team === 'blue' ? 1 : -1);
        const distanceToGoal = direction * (direction * PITCH.HALF_L - shooter.pos.x);
        const missedInFront = direction * this.ball.pos.x > PITCH.HALF_L - 1 &&
          Math.abs(this.ball.pos.z) <= PITCH.GOAL_W / 2 + 3.5;
        if (missedInFront && distanceToGoal >= 0 && distanceToGoal <= 12 && Math.abs(shooter.pos.z) <= 8) {
          this.noteLocalReplayOpportunity('one-on-one-miss');
        }
      }
    }

    if (ev.type === 'throwin' || ev.type === 'corner' || ev.type === 'goalkick' || ev.type === 'freekick' || ev.type === 'penalty') {
      if (ev.type === 'throwin') this.match.stats[ev.team].throwIns++;
      if (ev.type === 'corner') this.match.stats[ev.team].corners++;
      if (ev.type === 'goalkick') this.match.stats[ev.team].goalKicks++;
      this.match.recordEvent(ev.type, ev.team, ev.foulingTeam || '');
      const labelMap = { throwin: 'TOUCHE', corner: 'CORNER', goalkick: 'SIX MÈTRES', freekick: 'COUP FRANC', penalty: 'PÉNALTY' };
      this.ui.setStatus(`${labelMap[ev.type]} — ${ev.team === 'blue' ? 'BLEU' : 'ROUGE'}`);
      this.audio?.playFx(ev.type === 'penalty' ? 'whistle' : 'pass');
      this.announceCommentary(ev.type, { team: ev.team });
      this.ball.reset(ev.x, ev.z);

      // Sélection du bot qui exécute la reprise ; le contrôle humain reste attaché à son avatar.
      let taker = ev.type === 'penalty' && this.activePlayer && this.activePlayer.team === ev.team && this.activePlayer.role !== 'GK' ? this.activePlayer : null;
      let bestDist = Infinity;
      for (const p of this.players) {
        if (p.team !== ev.team || (taker && ev.type === 'penalty')) continue;
        if (ev.type === 'goalkick' && p.role === 'GK') { taker = p; break; }
        if (ev.type !== 'goalkick' && p.role === 'GK') continue;
        const d = Math.hypot(p.pos.x - ev.x, p.pos.z - ev.z);
        if (d < bestDist) { bestDist = d; taker = p; }
      }
      if (taker) {
        taker.pos.x = ev.x;
        taker.pos.z = ev.z;
        this.ball.owner = taker;
        this.ball.lastTouchTeam = taker.team;
      }
    }
      if (ev.type === 'penalty') {
        const direction = this.ai.attackDirection[ev.team] || (ev.team === 'blue' ? 1 : -1);
        const keeper = this.players.find(p => p.team !== ev.team && p.role === 'GK');
        if (keeper) {
          keeper.pos.x = -direction * (PITCH.HALF_L - 0.8); keeper.pos.z = 0;
          keeper.vel.x = 0; keeper.vel.z = 0;
          keeper.facing = Math.atan2(ev.x - keeper.pos.x, ev.z - keeper.pos.z);
        }
      }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.lastFrameAt = this.lastTime;
    this.ui.setStatus('COUP D\'ENVOI — BON MATCH !');
    const tick = (now) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(tick);
      const targetFps = this.sceneMgr.targetFps || 30;
      const frameInterval = 1000 / targetFps;
      if (now - this.lastFrameAt < frameInterval - 0.5) return;
      this.lastFrameAt = now;
      const rawDt = (now - this.lastTime) / 1000;
      // Temps réel pour le règlement du match : le plafond de physique ne doit
      // jamais rallonger artificiellement un match lorsque le GPU ralentit.
      const clockDt = Math.max(0, Number.isFinite(rawDt) ? rawDt : 0);
      // Delta physique plafonné pour éviter les téléportations après une frame lente.
      const dt = Math.min(1 / 30, clockDt);
      this.lastTime = now;

      this.fpsAccum += dt;
      this.fpsFrames++;
      if (this.fpsAccum >= 0.5) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
        this.fpsAccum = 0;
        this.fpsFrames = 0;
      }

      if (this.onlineBridge) {
        this.onlineBridge.update(now).catch(() => {});
        for (const p of this.players) p.updateVisual(dt);
        if (this.match.phase === 'halftime' && !this.onlineHalftimeShown) {
          this.onlineHalftimeShown = true;
          this.ui.showPauseMenu(this.match, this.activePlayer);
        } else if (this.match.phase === 'halftime' && this.onlineHalftimeShown) {
          this.ui.updatePauseCountdown(this.match.phaseTimer);
        } else if (this.match.phase === 'playing' && this.onlineHalftimeShown) {
          this.onlineHalftimeShown = false;
          this.ui.hideOverlay();
          this.ui.setStatus(this.match.period === 2 ? '2E PÉRIODE — COUP D’ENVOI' : this.match.period === 3 ? 'PROLONGATION 1 — COUP D’ENVOI' : 'PROLONGATION 2 — COUP D’ENVOI');
        }
        if (this.match.phase === 'fulltime' && !this.matchResultReported) {
          this.reportMatchEnd();
          this.ui.showOverlay('Fin du match', `Score final : ${this.match.blueScore} – ${this.match.redScore}`, 'RETOUR');
        }
      } else if (this.localReplay?.active) {
        const completed = this.localReplay.render(this, now, dt);
        const replayDt = this.localReplay.playbackDelta(dt);
        for (const player of this.players) player.updateVisual(replayDt);
        if (completed) {
          const replay = this.localReplay.finish();
          this.controls.setReplayMode(false);
          this.ui.setStatus(replay?.type === 'goal' ? 'REPRISE DU MATCH' : 'REPRISE DU JEU');
        }
      } else if (this.match.phase === 'halftime') {
        this.match.phaseTimer = Math.max(0, this.match.phaseTimer - dt);
        this.ui.updatePauseCountdown(this.match.phaseTimer);
        if (this.match.phaseTimer <= 0) {
          this.match.startSecondHalf();
          this.swapEnds();
          this.nextKickoffTeam = this.firstKickoffTeam === 'blue' ? 'red' : 'blue';
          this.resetPositions();
          this.ui.hideOverlay();
          this.ui.setStatus(this.match.period === 2 ? '2E PÉRIODE — COUP D’ENVOI' : this.match.period === 3 ? 'PROLONGATION 1 — COUP D’ENVOI' : 'PROLONGATION 2 — COUP D’ENVOI');
        }
        for (const p of this.players) p.updateVisual(dt);
      } else if (this.match.phase === 'goal') {
        this.match.phaseTimer -= dt;
        for (const p of this.players) p.updateVisual(dt);
        const goalPeriodEnd = this.match.stepClock(clockDt, this.ball.owner?.team || this.ball.lastTouchTeam);
        if (goalPeriodEnd === 'halftime') {
          this.audio?.playFx('halftime');
          this.announceCommentary('halftime');
          this.match.phaseTimer = this.match.halftimePauseSeconds;
          this.ui.showPauseMenu(this.match, this.activePlayer);
        } else if (goalPeriodEnd === 'fulltime') {
          this.finishLocalFulltime();
        } else if (this.match.phase === 'goal' && this.match.phaseTimer <= 0) {
          this.match.phase = 'playing';
          this.resetPositions();
          this.ui.setStatus('COUP D’ENVOI');
        }
      } else if (this.match.phase === 'playing' && this.localKickoffTimer > 0) {
        this.localKickoffTimer = Math.max(0, this.localKickoffTimer - dt);
        this.ui.setStatus(`COUP D’ENVOI · ${Math.ceil(this.localKickoffTimer)}`);
        for (const player of this.players) {
          player.vel.x = 0; player.vel.z = 0;
          player.updateVisual(dt);
        }
        if (this.localKickoffTimer <= 0) this.ui.setStatus('BON MATCH');
      } else if (this.match.phase === 'playing') {
        this.updateControlledPlayer(dt);
        this.ai.update(this.players, this.ball, dt, {
          aiPass: (p, target) => this.executePass(p, false, target),
          aiShoot: (p) => this.executeShoot(p, 0.82),
          tryTackle: (p) => this.tryTackle(p),
          requestedReceiver: this.activePlayer?.callTimer > 0 ? this.activePlayer : null
        });
        this.processAISubstitutions(dt);

        this.physics.resolvePlayerCollisions(this.players);

        const ballEvent = this.physics.stepBall(
          this.ball,
          this.players,
          dt,
          this.weather.rainFrictionFactor,
          {
            attackDirection: this.ai.attackDirection,
            matchTime: this.match.elapsedMatchTime,
            onBounce: () => this.playTone(120, 0.04, 0.025),
            onPostHit: () => { this.ui.setStatus('POTEAU !'); this.audio?.playFx('woodwork'); this.noteLocalReplayOpportunity('woodwork', now); },
            onSave: (gk, details = {}) => { this.match.stats[gk.team].saves++; this.ui.setStatus(`ARRÊT DE ${gk.name} !`); if (details.shooter && details.shotSpeed >= 26) this.noteLocalReplayOpportunity('exceptional-save', now); },
            onInterception: (p) => {
              this.match.stats[p.team].interceptions++;
              if (p.isControlled) this.playerMatchStats.interceptions++;
              this.match.recordEvent('interception', p.team, p.name);
              if (this.ball.lastShotPlayer && this.ball.lastShotPlayer.team !== p.team &&
                  Math.abs(Math.abs(this.ball.pos.x) - PITCH.HALF_L) <= 4 &&
                  Math.abs(this.ball.pos.z) <= PITCH.GOAL_W / 2 + 2.5) {
                this.noteLocalReplayOpportunity('goal-line-clearance', now);
              }
            }
          }
        );

        // Une passe contrôlée n'est validée que si le coéquipier ciblé reçoit réellement le ballon.
        if (this.pendingControlledPass) {
          this.pendingControlledPass.remaining -= dt;
          if (this.ball.owner === this.pendingControlledPass.target) {
            this.playerMatchStats.completedPasses++;
            this.pendingControlledPass = null;
          } else if (this.ball.owner && this.ball.owner.team !== this.pendingControlledPass.passer.team || this.pendingControlledPass.remaining <= 0) {
            this.pendingControlledPass = null;
          }
        }

        // La possession d'un coéquipier IA ne change jamais l'avatar contrôlé par l'humain.
        this.handleBallEvent(ballEvent);
        this.localReplay.capture(this, now);
        const pendingLocalReplay = this.localReplay.takePending(now);
        if (pendingLocalReplay) {
          const replayDuration = ['woodwork', 'goal-line-clearance'].includes(pendingLocalReplay.type) ? 4_000 : 3_500;
          this.startLocalReplay(pendingLocalReplay.type, replayDuration, now, pendingLocalReplay.events);
        }

        for (const p of this.players) p.updateVisual(dt);

        const posTeam = this.ball.owner ? this.ball.owner.team : this.ball.lastTouchTeam;
        const endEvt = this.localReplay.active ? null : this.match.stepClock(clockDt, posTeam);
        if (endEvt === 'halftime') {
          this.audio?.playFx('halftime');
          this.announceCommentary('halftime');
          this.match.phaseTimer = this.match.halftimePauseSeconds;
          this.ui.showPauseMenu(this.match, this.activePlayer);
        } else if (endEvt === 'fulltime') {
          this.finishLocalFulltime();
        }
      }

      this.field.update(dt);
      this.weather.update(dt, this.ball.pos.x);
      this.controls.setRole(this.activePlayer?.role);
      this.cam.update(this.ball, this.activePlayer, dt);
      this.sceneMgr.render();
      this.ui.updateHUD(this.match, this.activePlayer, this.currentFps, this.ball);
      if (!this.ui.statsPanel.classList.contains('hidden')) this.ui.renderStats(this.match);
      if ((this.fpsFrames % 2) === 0) this.ui.updateMinimapAndLabels(this.players, this.ball, this.sceneMgr.camera);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  dispose() {
    this.running = false;
    this.teamVoice?.dispose();
    this.onlineBridge?.dispose();
    if (this.rafId) cancelAnimationFrame(this.rafId);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this.controls?.dispose?.();
    this.ui?.dispose?.();
    this.weather?.dispose?.();
    this.sceneMgr?.dispose?.();
    this.audio?.dispose();
    if (this.audioCtx && this.audioCtx.state !== 'closed') this.audioCtx.close().catch(() => {});
  }
}