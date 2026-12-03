import { rolePresentation, shapeJoystickVector } from './role-presentation.js';
import { isDoubleTap } from './touch-gestures.js';

export class ControlsManager {
  constructor() {
    this.abortController = new AbortController();
    this.listenerOptions = { signal: this.abortController.signal };
    this.stickZone = document.getElementById('stick-zone');
    this.stickBase = document.getElementById('stick-base');
    this.stickKnob = document.getElementById('stick-knob');
    this.joy = { x: 0, z: 0, active: false, pointerId: null, originX: 0, originY: 0 };
    this.keys = new Set();
    this.sprintHeld = false;
    this.passPressAt = 0;
    this.pendingPass = null;
    this.pendingPress = false;
    this.pendingShoot = null; // Bouton A : tir en attaque, tacle en défense.
    this.pendingLob = false;  // Bouton C : ballon lobé.
    this.pendingSkillMove = false;
    this.lastSkillTap = null;
    this.pendingCallForPass = false;
    this.callPressAt = 0;
    this.role = null;
    this.ballSituation = 'loose';
    this.actionStateKey = '';
    this.benchMode = false;
    this.replayMode = false;
    this.penaltyMode = null;
    this.penaltyPoint = { x: 0, y: 0.5 };
    this.pendingPenalty = null;
    this.penaltyPressAt = 0;
    this.actionLabels = { shoot: document.querySelector('#shoot small'), pass: document.querySelector('#pass small'), defend: document.querySelector('#defend small') };
    this.bindPenaltyPanel();
    this.bindJoystick();
    this.bindButtons();
    this.bindSkillDoubleTap();
    this.bindKeyboard();
  }

  setBenchMode(benched) {
    const next = benched === true;
    if (next === this.benchMode) return;
    this.benchMode = next;
    const root = document.getElementById('controls');
    if (root) {
      root.hidden = next || this.replayMode;
      root.setAttribute('aria-hidden', String(next));
    }
    if (next) {
      this.keys.clear(); this.sprintHeld = false; this.passPressAt = 0;
      this.pendingPass = null; this.pendingPress = false; this.pendingShoot = null;
      this.pendingLob = false; this.pendingSkillMove = false; this.lastSkillTap = null; this.pendingCallForPass = false;
      this.joy.active = false; this.joy.pointerId = null; this.joy.x = 0; this.joy.z = 0;
      this.stickBase?.classList.remove('on');
      if (this.stickKnob) this.stickKnob.style.transform = 'translate(0px, 0px)';
      document.querySelectorAll('.control.active').forEach(el => el.classList.remove('active'));
    }
  }

  setReplayMode(active) {
    const next = active === true;
    if (next === this.replayMode) return;
    this.replayMode = next;
    const root = document.getElementById('controls');
    if (root) {
      root.hidden = next || this.benchMode;
      root.setAttribute('aria-hidden', String(next || this.benchMode));
    }
    if (next) {
      this.keys.clear(); this.sprintHeld = false; this.passPressAt = 0;
      this.pendingPass = null; this.pendingPress = false; this.pendingShoot = null;
      this.pendingLob = false; this.pendingSkillMove = false; this.lastSkillTap = null; this.pendingCallForPass = false; this.callPressAt = 0;
      this.joy.active = false; this.joy.pointerId = null; this.joy.x = 0; this.joy.z = 0;
      this.stickBase?.classList.remove('on');
      if (this.stickKnob) this.stickKnob.style.transform = 'translate(0px, 0px)';
      document.querySelectorAll('.control.active').forEach(el => el.classList.remove('active'));
    }
  }

  setRole(role, ballSituation = 'loose') {
    const nextRole = ['GK','DEF','MID','FWD'].includes(role) ? role : 'MID';
    const nextSituation = ['own','opponent','teammate','loose'].includes(ballSituation) ? ballSituation : 'loose';
    this.role = nextRole;
    this.ballSituation = nextSituation;
    const stateKey = nextRole + ':' + nextSituation;
    if (stateKey === this.actionStateKey) return;
    this.actionStateKey = stateKey;

    const hasPossession = nextSituation === 'own';
    const isGoalkeeper = nextRole === 'GK';
    const labels = hasPossession
      ? {
          shoot: isGoalkeeper ? 'DÉGAGEMENT' : nextRole === 'FWD' ? 'FRAPPE' : 'TIR',
          pass: 'PASSE',
          defend: 'PASSE LOBÉE'
        }
      : {
          shoot: isGoalkeeper ? 'PLONGEON' : 'TACLE',
          pass: nextSituation === 'teammate' ? 'APPEL' : 'PRESSION',
          defend: 'INDISP.'
        };
    for (const key of Object.keys(this.actionLabels)) {
      const element = this.actionLabels[key];
      if (element) element.textContent = labels[key];
    }

    const buttons = document.getElementById('action-buttons');
    buttons?.setAttribute('data-role', nextRole.toLowerCase());
    buttons?.setAttribute('data-situation', nextSituation);
    const roleNames = { GK: 'gardien', DEF: 'défenseur', MID: 'milieu', FWD: 'attaquant' };
    buttons?.setAttribute('aria-label', `Commandes ${roleNames[nextRole]}`);
    const context = document.getElementById('action-context');
    if (context) {
      const contextLabels = { own: 'EN POSSESSION', opponent: 'À LA RÉCUPÉRATION', teammate: 'SOUTIEN AU PARTENAIRE', loose: 'BALLON LIBRE' };
      context.textContent = contextLabels[nextSituation];
    }

    const shootButton = document.getElementById('shoot');
    const passButton = document.getElementById('pass');
    const lobButton = document.getElementById('defend');
    if (shootButton) {
      shootButton.disabled = nextSituation === 'teammate';
      shootButton.setAttribute('aria-label', hasPossession
        ? (isGoalkeeper ? 'Dégagement' : 'Tir')
        : (isGoalkeeper ? 'Plongeon' : 'Tacle'));
    }
    if (passButton) {
      passButton.setAttribute('aria-label', hasPossession
        ? 'Passe ; maintenir pour demander le ballon'
        : nextSituation === 'teammate'
          ? 'Demander le ballon'
          : 'Pression ; maintenir pour demander le ballon');
    }
    if (lobButton) {
      lobButton.disabled = !hasPossession;
      lobButton.setAttribute('aria-label', hasPossession ? 'Passe lobée' : 'Passe lobée indisponible sans le ballon');
    }
    const sprintLabel = document.querySelector('#sprint');
    if (sprintLabel) sprintLabel.setAttribute('aria-label', isGoalkeeper ? 'Déplacement rapide du gardien' : 'Maintenir pour sprinter');
  }

  setPenaltyMode(shootout, playerId) {
    const panel = document.getElementById('penalty-panel');
    const controls = document.getElementById('controls');
    if (!shootout || shootout.phase !== 'active' || !shootout.turn) {
      this.penaltyMode = null;
      if (panel) panel.hidden = true;
      if (controls) controls.hidden = this.benchMode || this.replayMode;
      this.pendingPenalty = null;
      return;
    }
    const assignment = (shootout.control || []).find(item => item.playerId === playerId)?.control || 'spectator';
    if (this.penaltyMode !== assignment) {
      this.pendingPass = null; this.pendingPress = false; this.pendingShoot = null; this.pendingLob = false;
      this.pendingPenalty = null; this.keys.clear();
    }
    this.penaltyMode = assignment;
    if (panel) panel.hidden = assignment === 'spectator';
    if (controls) controls.hidden = true;
    const role = document.getElementById('penalty-panel-role');
    const score = document.getElementById('penalty-panel-score');
    const help = document.getElementById('penalty-panel-help');
    const action = document.getElementById('penalty-action');
    if (role) role.textContent = assignment === 'goalkeeper' ? 'GARDIEN · PLONGEON' : 'TIREUR · FRAPPE';
    if (score) score.textContent = `${shootout.blue} — ${shootout.red}`;
    if (help) help.textContent = assignment === 'goalkeeper'
      ? 'Glisse vers la zone choisie, puis plonge.'
      : 'Glisse pour viser, maintiens FRAPPER pour régler la puissance.';
    if (action) action.textContent = assignment === 'goalkeeper' ? 'PLONGER' : 'FRAPPER';
  }

  bindPenaltyPanel() {
    const pad = document.getElementById('penalty-aim-pad');
    const dot = document.getElementById('penalty-aim-dot');
    const action = document.getElementById('penalty-action');
    if (pad) {
      const update = event => {
        const rect = pad.getBoundingClientRect();
        const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
        const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
        this.penaltyPoint = { x: x * 2 - 1, y };
        if (dot) { dot.style.left = `${x * 100}%`; dot.style.top = `${y * 100}%`; }
      };
      pad.addEventListener('pointerdown', event => { event.preventDefault(); pad.setPointerCapture?.(event.pointerId); update(event); }, this.listenerOptions);
      pad.addEventListener('pointermove', event => { if (event.buttons) update(event); }, this.listenerOptions);
    }
    if (action) {
      action.addEventListener('pointerdown', event => { event.preventDefault(); this.penaltyPressAt = performance.now(); action.setPointerCapture?.(event.pointerId); }, this.listenerOptions);
      action.addEventListener('pointerup', event => {
        event.preventDefault();
        if (!['shooter','goalkeeper'].includes(this.penaltyMode)) return;
        const held = Math.max(0, performance.now() - this.penaltyPressAt);
        this.pendingPenalty = this.penaltyMode === 'shooter'
          ? { shot: { ...this.penaltyPoint, power: Math.max(.25, Math.min(1, .35 + held / 1100)) } }
          : { dive: { ...this.penaltyPoint } };
        this.penaltyPressAt = 0;
      }, this.listenerOptions);
      action.addEventListener('pointercancel', () => { this.penaltyPressAt = 0; }, this.listenerOptions);
    }
  }

  consumePenaltyCommand() {
    const command = this.pendingPenalty;
    this.pendingPenalty = null;
    return command;
  }

  bindJoystick() {
    const maxR = 46;
    const reset = () => {
      this.joy.active = false; this.joy.pointerId = null; this.joy.x = 0; this.joy.z = 0;
      this.stickBase.classList.remove('on');
      this.stickKnob.style.transform = 'translate(0px, 0px)';
    };
    this.stickZone.addEventListener('pointerdown', (e) => {
      e.preventDefault(); if (this.joy.active) return;
      this.stickZone.setPointerCapture(e.pointerId);
      const r = this.stickBase.getBoundingClientRect();
      this.joy.active = true; this.joy.pointerId = e.pointerId;
      this.joy.originX = r.left + r.width / 2; this.joy.originY = r.top + r.height / 2;
      this.stickBase.classList.add('on'); this.updateStick(e.clientX, e.clientY, maxR);
    }, this.listenerOptions);
    this.stickZone.addEventListener('pointermove', (e) => {
      if (this.joy.active && e.pointerId === this.joy.pointerId) this.updateStick(e.clientX, e.clientY, maxR);
    }, this.listenerOptions);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.stickZone.addEventListener(type, (e) => { if (e.pointerId === this.joy.pointerId) reset(); }, this.listenerOptions);
    }
  }

  updateStick(cx, cy, maxR) {
    let dx = cx - this.joy.originX, dy = cy - this.joy.originY;
    const d = Math.hypot(dx, dy);
    if (d > maxR) { dx = dx / d * maxR; dy = dy / d * maxR; }
    this.stickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    this.joy.x = dx / maxR; this.joy.z = dy / maxR;
  }

  bindButtons() {
    const bindTap = (id, onTap) => {
      const el = document.getElementById(id);
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture?.(e.pointerId); el.classList.add('active'); }, this.listenerOptions);
      const end = (e) => {
        if (e) e.preventDefault();
        el.classList.remove('active');
        if (this.replayMode || this.benchMode) return;
        onTap();
      };
      el.addEventListener('pointerup', end, this.listenerOptions);
      el.addEventListener('pointercancel', () => el.classList.remove('active'), this.listenerOptions);
    };
    const a = document.getElementById('shoot');
    a.addEventListener('pointerdown', (e) => { e.preventDefault(); a.setPointerCapture?.(e.pointerId); a.classList.add('active'); }, this.listenerOptions);
    a.addEventListener('pointerup', (e) => {
      e.preventDefault(); a.classList.remove('active');
      if (this.replayMode || this.benchMode) return;
      this.pendingShoot = { power: 0.9 };
    }, this.listenerOptions);
    a.addEventListener('pointercancel', () => a.classList.remove('active'), this.listenerOptions);

    const b = document.getElementById('pass');
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); b.classList.add('active'); this.passPressAt = performance.now(); }, this.listenerOptions);
    b.addEventListener('pointerup', (e) => {
      e.preventDefault(); b.classList.remove('active');
      if (this.replayMode || this.benchMode) { this.passPressAt = 0; return; }
      const heldFor = this.passPressAt ? performance.now() - this.passPressAt : 0;
      if (this.ballSituation === 'own') { this.pendingPass = { lofted: false }; this.pendingPress = false; }
      else if (heldFor >= 480 || this.ballSituation === 'teammate') this.pendingCallForPass = true;
      else { this.pendingPress = true; }
      this.passPressAt = 0;
    }, this.listenerOptions);
    b.addEventListener('pointercancel', () => { b.classList.remove('active'); this.passPressAt = 0; }, this.listenerOptions);

    bindTap('defend', () => { this.pendingLob = true; });

    const sprint = document.getElementById('sprint');
    sprint.addEventListener('pointerdown', (e) => { e.preventDefault(); sprint.setPointerCapture?.(e.pointerId); this.sprintHeld = true; sprint.classList.add('active'); }, this.listenerOptions);
    const stopSprint = () => { this.sprintHeld = false; sprint.classList.remove('active'); };
    sprint.addEventListener('pointerup', stopSprint, this.listenerOptions); sprint.addEventListener('pointercancel', stopSprint, this.listenerOptions); sprint.addEventListener('lostpointercapture', stopSprint, this.listenerOptions);
  }

  bindSkillDoubleTap() {
    const shell = document.getElementById('game-shell');
    if (!shell) return;
    shell.addEventListener('pointerdown', (e) => {
      if (this.replayMode || this.benchMode) {
        this.lastSkillTap = null;
        return;
      }
      // La moitié droite est réservée au geste, mais les commandes et panneaux restent prioritaires.
      if (e.clientX < window.innerWidth * 0.52 ||
          e.target?.closest?.('#action-buttons, #stick-zone, #board, #match-top-actions, #overlay, #minimap, #stats-panel, #penalty-panel, button, input, select, textarea, a')) {
        this.lastSkillTap = null;
        return;
      }
      const tap = { x: e.clientX, y: e.clientY, time: performance.now() };
      if (isDoubleTap(this.lastSkillTap, tap)) {
        this.pendingSkillMove = true;
        this.lastSkillTap = null;
      } else {
        this.lastSkillTap = tap;
      }
    }, this.listenerOptions);
  }

  bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (this.replayMode || this.benchMode || e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyE') { this.pendingPass = { lofted: false }; this.pendingPress = true; }
      if (e.code === 'Space') { e.preventDefault(); this.pendingShoot = { power: 0.92 }; }
      if (e.code === 'KeyC') this.pendingLob = true;
      if (e.code === 'KeyF') this.pendingSkillMove = true;
      if (e.code === 'KeyQ') this.pendingCallForPass = true;
    }, this.listenerOptions);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), this.listenerOptions);
    window.addEventListener('blur', () => {
      this.keys.clear(); this.sprintHeld = false; this.passPressAt = 0;
      this.pendingPass = null; this.pendingPress = false; this.pendingShoot = null; this.pendingLob = false; this.pendingSkillMove = false; this.lastSkillTap = null; this.pendingCallForPass = false; this.callPressAt = 0;
      this.joy.active = false; this.joy.pointerId = null; this.joy.x = 0; this.joy.z = 0;
      this.stickBase.classList.remove('on'); this.stickKnob.style.transform = 'translate(0px, 0px)';
      document.querySelectorAll('.control.active').forEach((el) => el.classList.remove('active'));
    }, this.listenerOptions);
  }

  getMoveVector() {
    if (this.benchMode || this.replayMode) return { x: 0, z: 0 };
    let x = this.joy.x, z = this.joy.z;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) x -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) x += 1;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) z -= 1;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) z += 1;
    const mag = Math.hypot(x, z);
    if (mag > 1) { x /= mag; z /= mag; }
    return shapeJoystickVector(x, z, this.role);
  }
  isSprinting() { return !this.replayMode && !this.benchMode && (this.sprintHeld || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')); }
  consumePass() { const v = this.pendingPass; this.pendingPass = null; return v; }
  consumePress() { const v = this.pendingPress; this.pendingPress = false; return v; }
  consumeShoot() { const v = this.pendingShoot; this.pendingShoot = null; return v; }
  consumeLob() { const v = this.pendingLob; this.pendingLob = false; return v; }
  consumeSkillMove() { const v = this.pendingSkillMove; this.pendingSkillMove = false; return v; }
  consumeCallForPass() { const v = this.pendingCallForPass; this.pendingCallForPass = false; return v; }

  dispose() {
    this.abortController.abort();
    this.keys.clear();
    this.pendingPenalty = null;
    this.penaltyMode = null;
    this.sprintHeld = false;
    this.pendingSkillMove = false;
    this.lastSkillTap = null;
    this.joy.active = false;
    this.joy.pointerId = null;
    this.joy.x = 0;
    this.joy.z = 0;
    this.stickBase?.classList.remove('on');
    if (this.stickKnob) this.stickKnob.style.transform = 'translate(0px, 0px)';
    document.querySelectorAll('.control.active').forEach((el) => el.classList.remove('active'));
  }
}
