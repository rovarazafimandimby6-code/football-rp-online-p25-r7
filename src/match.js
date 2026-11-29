let localMatchSequence = 0;

function createLocalMatchId() {
  localMatchSequence = (localMatchSequence + 1) % Number.MAX_SAFE_INTEGER;
  const random = Math.random().toString(36).slice(2, 10);
  return `local-${Date.now().toString(36)}-${localMatchSequence.toString(36)}-${random}`;
}

export class MatchState {
  constructor() {
    // P27 : quatre minutes de jeu au total, réparties en deux périodes de 120 s.
    // Les pauses réelles ne sont jamais ajoutées au chronomètre des 90 minutes.
    this.durationMinutes = 4;
    this.halfDuration = 120;
    this.halftimePauseSeconds = 15;
    this.reset();
  }

  setDurationMinutes() {
    // La durée réglementaire est fixe : aucun choix 3/5 minutes ne doit la modifier.
    return false;
  }

  reset() {
    this.matchId = createLocalMatchId();
    this.blueScore = 0;
    this.redScore = 0;
    this.period = 1;
    this.halftimeKind = null;
    this.timeLeft = this.halfDuration;
    this.phase = 'playing';
    this.phaseTimer = 0;
    this.totalPossessionTime = { blue: 0, red: 0 };
    this.elapsedMatchTime = 0;
    this.eventSequence = 0;
    this.events = [];
    this.stats = { blue: this.createTeamStats(), red: this.createTeamStats() };
  }

  createTeamStats() {
    return { shots: 0, onTarget: 0, passes: 0, interceptions: 0, tackles: 0, saves: 0, fouls: 0, corners: 0, throwIns: 0, goalKicks: 0 };
  }

  recordEvent(type, team = null, detail = '') {
    const event = { id: ++this.eventSequence, type, team, detail, period: this.period, timeLeft: this.timeLeft };
    this.events.push(event);
    if (this.events.length > 80) this.events.shift();
    return event;
  }

  stepClock(dt, possessionTeam) {
    if (this.phase !== 'playing' && this.phase !== 'goal') return null;
    const safeDt = Math.min(this.timeLeft, Math.max(0, Number.isFinite(dt) ? dt : 0));
    if (!safeDt) return null;
    if (possessionTeam === 'blue' || possessionTeam === 'red') this.totalPossessionTime[possessionTeam] += safeDt;
    this.elapsedMatchTime = Math.min(this.halfDuration * 2, this.elapsedMatchTime + safeDt);
    this.timeLeft = Math.max(0, this.timeLeft - safeDt);
    if (this.timeLeft <= 0) {
      if (this.period === 1) { this.phase = 'halftime'; this.phaseTimer = this.halftimePauseSeconds; return 'halftime'; }
      this.phase = 'fulltime';
      return 'fulltime';
    }
    return null;
  }

  startSecondHalf() {
    if (this.phase !== 'halftime' || this.period !== 1) return false;
    this.period = 2;
    this.timeLeft = this.halfDuration;
    this.phase = 'playing';
    this.phaseTimer = 0;
    this.recordEvent('second-half-start');
    return true;
  }

  recordGoal(team) {
    if (this.phase !== 'playing' || (team !== 'blue' && team !== 'red')) return false;
    if (team === 'blue') this.blueScore++; else this.redScore++;
    this.recordEvent('goal', team, `${this.blueScore}-${this.redScore}`);
    this.phase = 'goal';
    this.phaseTimer = 2.0;
    return true;
  }

  getResult() {
    if (this.phase !== 'fulltime') return null;
    return { matchId: this.matchId, winner: this.blueScore === this.redScore ? null : (this.blueScore > this.redScore ? 'blue' : 'red'), blueScore: this.blueScore, redScore: this.redScore, durationSeconds: Math.min(this.elapsedMatchTime, this.halfDuration * 2), possession: this.getPossessionPercent() };
  }

  getPossessionPercent() {
    const total = this.totalPossessionTime.blue + this.totalPossessionTime.red;
    if (total < 0.1) return { blue: 50, red: 50 };
    const blue = Math.round((this.totalPossessionTime.blue / total) * 100);
    return { blue, red: 100 - blue };
  }

  formatClock() {
    // Conversion linéaire du temps réel vers 90 minutes virtuelles.
    // Le temps additionnel reste visible après 45:00 et 90:00.
    const virtualSeconds = Math.max(0, Math.floor((this.elapsedMatchTime / (this.halfDuration * 2)) * 90 * 60));
    const periodBase = this.period === 1 ? 45 * 60 : this.period === 2 ? 90 * 60 : this.period === 3 ? 105 * 60 : this.halftimeKind === 'extra-time-break' ? 105 * 60 : 120 * 60;
    if (virtualSeconds > periodBase) {
      const addedSeconds = virtualSeconds - periodBase;
      const addedMinutes = Math.floor(addedSeconds / 60);
      const seconds = addedSeconds % 60;
      return String(periodBase / 60) + '+' + addedMinutes + ':' + String(seconds).padStart(2, '0');
    }
    const minutes = Math.floor(virtualSeconds / 60);
    const seconds = virtualSeconds % 60;
    return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
  }
}
