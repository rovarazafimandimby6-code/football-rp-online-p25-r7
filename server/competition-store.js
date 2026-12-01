import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { getCompetitionGroups, conferenceForClub } from '../src/league-structure.js';
import { calculateSeasonMovements, createPromotionPlayoff, advancePromotionPlayoff, REQUIRED_PROMOTION_PLAYOFFS } from '../src/season-movement-policy.js';
import { auditLeagueSchedules } from '../src/league-schedule-audit.js';
import { auditCupBracket } from '../src/cup-bracket-audit.js';
import { auditSeasonTimeline } from '../src/season-timeline-audit.js';
import { auditSeasonArchives } from '../src/season-archive-audit.js';
import { buildAlternatingCompetitionCalendar } from '../src/competition-calendar-scheduler.js';
import { createCupOfChampion, applyCocGroupResult, qualifyCocTeams, createCocKnockout, advanceCocKnockout, auditCupOfChampion } from '../src/cup-of-champion.js';

const clean = (value, max = 64) => String(value ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
const scoreValue = value => Number.isSafeInteger(value) && value >= 0 && value <= 99 ? value : null;
const clone = value => JSON.parse(JSON.stringify(value));

function createSeason(seasonId, clubs, now) {
  const season = { id: seasonId, status: 'active', startedAt: now, competitions: [], trophies: [] };
  for (const group of getCompetitionGroups()) {
    const members = clubs
      .filter(club => club.division === group.division && (!group.conference || conferenceForClub(club) === group.conference))
      .map(club => ({ id: club.id, name: club.name, division: club.division, conference: conferenceForClub(club) || null }));
    const fixtures = [];
    const rotation = members.map(member => member.id);
    const scheduled = rotation.length % 2 ? [...rotation, null] : [...rotation];
    const rounds = Math.max(0, scheduled.length - 1);
    const homeCounts = new Map(rotation.map(id => [id,0]));
    const awayCounts = new Map(rotation.map(id => [id,0]));
    const groupKey = group.conference ? `-${group.conference.toLocaleUpperCase('fr')}` : '';
    const competitionId = `${seasonId}-league-${group.division}${groupKey}`;
    const matchFormat = ['D1','D2','D3'].includes(group.division) ? 'home-away' : 'single-leg';
    const firstLegFixtures = [];
    for (let round = 1; round <= rounds; round++) {
      for (let match = 0; match < scheduled.length / 2; match++) {
        let home = scheduled[match], away = scheduled[scheduled.length - 1 - match];
        if (!home || !away) continue;
        const homeBalance=homeCounts.get(home)-awayCounts.get(home);
        const awayBalance=homeCounts.get(away)-awayCounts.get(away);
        if (homeBalance > awayBalance || (homeBalance === awayBalance && (round + match) % 2))
          [home, away] = [away, home];
        homeCounts.set(home,homeCounts.get(home)+1);
        awayCounts.set(away,awayCounts.get(away)+1);
        firstLegFixtures.push({ id: `${seasonId}-${group.division}${groupKey}-R${round}-M${match+1}-L1`, competitionId, type: 'league', round, leg:1, homeClubId: home, awayClubId: away, status: 'scheduled', result: null, roomId: null });
      }
      const last = scheduled.pop();
      scheduled.splice(1, 0, last);
    }
    fixtures.push(...firstLegFixtures);
    if (matchFormat === 'home-away') {
      for (const fixture of firstLegFixtures) fixtures.push({
        ...fixture,
        id: fixture.id.replace(/-L1$/, '-L2'),
        round: fixture.round + rounds,
        leg:2,
        homeClubId:fixture.awayClubId,
        awayClubId:fixture.homeClubId
      });
    }
    const targetClubCount = group.conference ? 16 : ({ D1: 16, D2: 20, D3: 24 }[group.division]);
    season.competitions.push({
      id: competitionId,
      type: 'league',
      name: group.competitionName,
      leagueName: group.leagueName,
      division: group.division,
      conference: group.conference,
      status: members.length >= targetClubCount ? 'active' : 'pending-population',
      members,
      targetClubCount,
      matchFormat,
      fixtures,
      standings: members.map(club => ({ ...club, played:0, wins:0, draws:0, losses:0, goalsFor:0, goalsAgainst:0, points:0 }))
    });
  }
  season.competitions.push(createCupOfChampion({seasonId,clubs,drawSeed:randomUUID()}));
  return season;
}

export class JsonCompetitionStore {
  constructor(directory, { clubs = DEFAULT_CLUBS, seasonId = '2026-27', now = () => Date.now() } = {}) {
    this.directory = path.resolve(directory); this.file = path.join(this.directory,'competitions.json');
    this.clubs = new Map(clubs.map(club => [club.id,{...club}]));
    this.now = now; mkdirSync(this.directory,{recursive:true});
    const storedState = this.read();
    this.state = storedState || { version:1, seasons:[createSeason(seasonId,clubs,this.now())] };
    if (Array.isArray(this.state.clubAssignments)) this.clubs = new Map(this.state.clubAssignments.map(club => [club.id,{...club}]));
    if (!this.state.seasons.length) this.state.seasons.push(createSeason(seasonId,clubs,this.now()));
    if (!storedState) this.persist();
    if (this.migrateActiveSeasonCalendars()) this.persist();
  }
  read() {
    try { const value=JSON.parse(readFileSync(this.file,'utf8')); if(value?.version!==1||!Array.isArray(value.seasons)) throw new Error('schema'); return value; }
    catch(error){ if(error.code==='ENOENT') return null; throw new Error('COMPETITION_STORE_CORRUPT'); }
  }
  persist() {
    if (this._transactionDepth) { this._transactionDirty = true; return true; }
    const temp=`${this.file}.${process.pid}.${randomUUID()}.tmp`;
    try { writeFileSync(temp,JSON.stringify(this.state),{mode:0o600}); renameSync(temp,this.file); }
    catch(error){ try{unlinkSync(temp);}catch{} throw error; }
    return true;
  }
  transaction(mutator) {
    if (this._transactionDepth) return mutator();
    // Keep live object identity during successful writes: room and UI services may
    // hold references to competition records while a result is being committed.
    const snapshotState = clone(this.state);
    const snapshotClubs = new Map([...this.clubs].map(([id, club]) => [id, clone(club)]));
    this._transactionDepth = 1;
    this._transactionDirty = false;
    try {
      const result = mutator();
      const dirty = this._transactionDirty;
      this._transactionDepth = 0;
      this._transactionDirty = false;
      if (dirty) this.persist();
      return result;
    } catch (error) {
      this.state = snapshotState;
      this.clubs = snapshotClubs;
      this._transactionDepth = 0;
      this._transactionDirty = false;
      throw error;
    }
  }
  migrateActiveSeasonCalendars() {
    const season=this.state.seasons.find(item=>item.status==='active');
    if(!season)return false;
    let changed=false;
    const existingCup=(season.competitions||[]).find(item=>item.type==='cup');
    if(existingCup&&existingCup.name!=='CUP OF CHAMPION (COC)'&&
      !(existingCup.fixtures||[]).some(item=>item.status==='completed')) {
      const replacement=createCupOfChampion({seasonId:season.id,clubs:[...this.clubs.values()],drawSeed:randomUUID()});
      const index=season.competitions.indexOf(existingCup);
      season.competitions[index]=replacement;
      season.trophies=(season.trophies||[]).filter(item=>item.competitionId!==existingCup.id);
      changed=true;
    }
    for(const competition of season.competitions||[]) {
      if(competition.type!=='league'||!['D1','D2','D3','D4','D5'].includes(competition.division))continue;
      const format=['D1','D2','D3'].includes(competition.division)?'home-away':'single-leg';
      const fixtures=competition.fixtures||[];
      const clubCount=competition.members?.length||0;
      const baseRounds=Math.max(0,clubCount-1);
      if(competition.matchFormat!==format){competition.matchFormat=format;changed=true;}
      for(const fixture of fixtures)if(!fixture.leg){fixture.leg=1;changed=true;}
      if(format!=='home-away')continue;
      const existingReturns=new Set(fixtures.filter(item=>item.leg===2).map(item=>[item.homeClubId,item.awayClubId].sort().join('|')));
      const additions=[];
      for(const fixture of fixtures.filter(item=>item.leg===1)) {
        const pair=[fixture.homeClubId,fixture.awayClubId].sort().join('|');
        if(existingReturns.has(pair))continue;
        additions.push({...fixture,id:`${fixture.id}-RETURN`,round:fixture.round+baseRounds,leg:2,
          homeClubId:fixture.awayClubId,awayClubId:fixture.homeClubId,status:'scheduled',result:null,roomId:null});
        existingReturns.add(pair);
      }
      if(additions.length) {
        competition.fixtures.push(...additions);
        if(competition.status==='completed') {
          competition.status='active';
          competition.championClubId=null;
          season.trophies=(season.trophies||[]).filter(item=>item.competitionId!==competition.id);
        }
        changed=true;
      }
    }
    return changed;
  }
  get activeSeason(){ return this.state.seasons.find(season=>season.status==='active') || this.state.seasons.at(-1); }
  getFixture(fixtureId) {
    const id=clean(fixtureId,96);
    for(const competition of this.activeSeason.competitions){ const fixture=competition.fixtures.find(item=>item.id===id); if(fixture) return clone({...fixture,competitionName:competition.name}); }
    return null;
  }
  recordFixtureResult(fixtureId, input = {}) { return this.transaction(() => this._recordFixtureResult(fixtureId, input)); }
  _recordFixtureResult(fixtureId,{roomId,homeGoals,awayGoals,extraTime=null,penalties=null,fairPlay=null,finalizedAt=this.now()}={}) {
    const id=clean(fixtureId,96), room=clean(roomId,64), home=scoreValue(homeGoals), away=scoreValue(awayGoals);
    if(!id||!room||home===null||away===null||!Number.isFinite(finalizedAt)) return {ok:false,reason:'invalid-result'};
    const validPair=value=>value&&scoreValue(value.home)!==null&&scoreValue(value.away)!==null
      ? {home:scoreValue(value.home),away:scoreValue(value.away)} : null;
    const extra=extraTime===null?null:validPair(extraTime);
    const shootout=penalties===null?null:validPair(penalties);
    if((extraTime!==null&&!extra)||(penalties!==null&&!shootout))return {ok:false,reason:'invalid-tiebreak-result'};
    const fairPlayPoints=fairPlay===null?null:validPair(fairPlay);
    if(fairPlay!==null&&!fairPlayPoints)return {ok:false,reason:'invalid-fair-play-result'};
    for(const competition of this.activeSeason.competitions){
      const fixture=competition.fixtures.find(item=>item.id===id);
      if(!fixture) continue;
      if(fixture.status==='completed') return fixture.roomId===room ? {ok:true,duplicate:true,fixture:clone(fixture)} : {ok:false,reason:'fixture-already-completed'};
      if(!['scheduled','replay-required'].includes(fixture.status)||!fixture.homeClubId||!fixture.awayClubId) return {ok:false,reason:'fixture-not-ready'};
      let winnerId=null;
      const isCocKnockout=competition.type==='cup'&&fixture.stage==='knockout';
      if(!isCocKnockout&&(extra||shootout))return {ok:false,reason:'tiebreak-not-allowed-for-fixture'};
      if(isCocKnockout) {
        if(home!==away&&(extra||shootout))return {ok:false,reason:'tiebreak-not-allowed-after-regulation-winner'};
        let decisiveHome=home,decisiveAway=away;
        if(home===away) {
          if(!extra)return {ok:false,reason:'coc-extra-time-required'};
          decisiveHome+=extra.home;decisiveAway+=extra.away;
          if(decisiveHome===decisiveAway) {
            if(!shootout||shootout.home===shootout.away)return {ok:false,reason:'coc-penalty-shootout-required'};
            winnerId=shootout.home>shootout.away?fixture.homeClubId:fixture.awayClubId;
          } else {
            if(shootout)return {ok:false,reason:'coc-penalties-not-allowed-after-extra-time-winner'};
            winnerId=decisiveHome>decisiveAway?fixture.homeClubId:fixture.awayClubId;
          }
        } else winnerId=home>away?fixture.homeClubId:fixture.awayClubId;
      }
      if(fixture.result) fixture.replays=[...(fixture.replays||[]),fixture.result];
      fixture.roomId=room; fixture.result={home,away,...(extra?{extraTime:extra}:{}),...(shootout?{penalties:shootout}:{}),...(fairPlayPoints?{fairPlay:fairPlayPoints}:{}),finalizedAt};
      fixture.status='completed';
      if(competition.type==='league') this.applyLeagueResult(competition,fixture);
      else if(competition.type==='promotion-playoff') advancePromotionPlayoff(competition,fixture);
      else if(competition.type==='cup'&&fixture.stage==='group') {
        applyCocGroupResult(competition,fixture);
        if(competition.fixtures.filter(item=>item.stage==='group').every(item=>item.status==='completed')) {
          const qualifiers=qualifyCocTeams(competition);
          createCocKnockout(competition,qualifiers);
        }
      } else if(competition.type==='cup'&&fixture.stage==='knockout') {
        const trophy=advanceCocKnockout(competition,fixture,winnerId,finalizedAt);
        if(trophy&&!this.activeSeason.trophies.some(item=>item.competitionId===competition.id))this.activeSeason.trophies.push(trophy);
      } else this.advanceCup(competition,fixture);
      this.persist(); return {ok:true,duplicate:false,fixture:clone(fixture)};
    }
    return {ok:false,reason:'fixture-not-found'};
  }
  applyLeagueResult(competition,fixture) {
    const home=competition.standings.find(row=>row.id===fixture.homeClubId), away=competition.standings.find(row=>row.id===fixture.awayClubId);
    if(!home||!away) throw new Error('COMPETITION_CLUB_MISSING');
    const {home: hg,away:ag}=fixture.result;
    home.played++; away.played++; home.goalsFor+=hg; home.goalsAgainst+=ag; away.goalsFor+=ag; away.goalsAgainst+=hg;
    if(hg>ag){home.wins++;home.points+=3;away.losses++;} else if(ag>hg){away.wins++;away.points+=3;home.losses++;} else {home.draws++;away.draws++;home.points++;away.points++;}
    competition.standings.sort((a,b)=>b.points-a.points||(b.goalsFor-b.goalsAgainst)-(a.goalsFor-a.goalsAgainst)||b.goalsFor-a.goalsFor||a.name.localeCompare(b.name));
    if(competition.fixtures.every(item=>item.status==='completed')){
      competition.status='completed'; competition.championClubId=competition.standings[0]?.id||null;
      if(competition.championClubId&&!this.activeSeason.trophies.some(item=>item.competitionId===competition.id)) this.activeSeason.trophies.push({id:`${competition.id}-champion`,competitionId:competition.id,competitionName:competition.name,clubId:competition.championClubId,clubName:competition.standings[0].name,awardedAt:fixture.result.finalizedAt});
    }
  }
  advanceCup(competition,fixture) {
    if(fixture.result.home===fixture.result.away){fixture.status='replay-required';fixture.replayCount=(fixture.replayCount||0)+1;return;}
    const winnerId=fixture.result.home>fixture.result.away?fixture.homeClubId:fixture.awayClubId;
    const next=competition.fixtures.find(item=>item.round===fixture.round+1&&(!item.homeClubId||!item.awayClubId));
    if(next){if(!next.homeClubId) next.homeClubId=winnerId; else if(!next.awayClubId) next.awayClubId=winnerId; if(next.homeClubId&&next.awayClubId) next.status='scheduled';}
    if(fixture.round===8){competition.status='completed';competition.championClubId=winnerId;const club=this.clubs.get(winnerId);if(club&&!this.activeSeason.trophies.some(item=>item.competitionId===competition.id))this.activeSeason.trophies.push({id:`${competition.id}-champion`,competitionId:competition.id,competitionName:competition.name,clubId:winnerId,clubName:club.name,awardedAt:fixture.result.finalizedAt});}
  }
  ensurePromotionPlayoffs() { return this.transaction(() => this._ensurePromotionPlayoffs()); }
  _ensurePromotionPlayoffs() {
    const season=this.activeSeason;
    let changed=false;
    for(const [division,conference] of REQUIRED_PROMOTION_PLAYOFFS) {
      const league=season.competitions.find(item=>item.type==='league'&&item.division===division&&(item.conference||null)===conference);
      if(!league||league.status!=='completed')continue;
      const expectedCount=conference?16:({D2:20,D3:24}[division]);
      if(!Array.isArray(league.standings)||league.standings.length!==expectedCount)continue;
      const existing=season.competitions.find(item=>item.type==='promotion-playoff'&&item.division===division&&(item.conference||null)===conference);
      if(existing)continue;
      season.competitions.push(createPromotionPlayoff({seasonId:season.id,division,conference,standings:league.standings}));
      changed=true;
    }
    if(changed)this.persist();
    return changed;
  }
  previewSeasonMovements() {
    const season=this.activeSeason;
    this.ensurePromotionPlayoffs();
    const preview=calculateSeasonMovements({competitions:season.competitions,clubs:[...this.clubs.values()]});
    return {...preview,seasonId:season.id,seasonStatus:season.status};
  }
  finalizeSeason(input = {}) { return this.transaction(() => this._finalizeSeason(input)); }
  _finalizeSeason({ nextSeasonId, movements = [], completedAt = this.now() } = {}) {
    const current = this.activeSeason;
    const nextId = clean(nextSeasonId, 48);
    if (!Array.isArray(movements)) return { ok:false, reason:'invalid-movement-list' };
    if (!nextId || !Number.isSafeInteger(completedAt) || completedAt < 0 || current.status !== 'active') return { ok:false, reason:'invalid-season-transition' };
    this.ensurePromotionPlayoffs();
    if(current.competitions.some(competition=>competition.status!=='completed'))return {ok:false,reason:'season-competitions-incomplete'};
    const approved=this.previewSeasonMovements();
    if(!approved.ok)return {ok:false,reason:'season-movements-not-ready',details:approved.reason};
    const expectedMoves=new Map(approved.movements.map(item=>[item.clubId,item]));
    if(movements.length!==expectedMoves.size||movements.some(item=>{
      const expected=expectedMoves.get(item?.clubId);
      return !expected||item.toDivision!==expected.toDivision||(item.toConference||null)!==expected.toConference||item.type!==expected.type||item.finalPosition!==expected.finalPosition;
    }))return {ok:false,reason:'movement-list-does-not-match-approved-preview'};
    if (this.state.seasons.some(season => season.id === nextId)) return { ok:false, reason:'season-already-exists' };
    if (current.competitions.some(competition => competition.status !== 'completed')) return { ok:false, reason:'season-competitions-incomplete' };
    const divisionOrder = { D1:1, D2:2, D3:3, D4:4, D5:5 };
    const nextClubs = new Map([...this.clubs].map(([id,club]) => [id,{...club}]));
    const moved = new Set();
    for (const movement of movements) {
      const clubId = clean(movement?.clubId, 80);
      const target = movement?.toDivision;
      const club = nextClubs.get(clubId);
      if (!club || moved.has(clubId)) return { ok:false, reason:'invalid-or-duplicate-club-movement' };
      if (!divisionOrder[target] || Math.abs(divisionOrder[club.division] - divisionOrder[target]) !== 1)
        return { ok:false, reason:'movement-must-be-adjacent-division' };
      const conference = target === 'D4' || target === 'D5' ? clean(movement.toConference, 16) : null;
      if ((target === 'D4' && !['A','B'].includes(conference)) ||
          (target === 'D5' && !['A','B','C','D'].includes(conference)))
        return { ok:false, reason:'destination-conference-required' };
      club.division = target;
      club.conference = conference;
      moved.add(clubId);
    }
    const targets = { D1:16, D2:20, D3:24, D4:32, D5:64 };
    const counts = Object.fromEntries(Object.keys(targets).map(division => [division,0]));
    const conferenceCounts = { D4:{A:0,B:0}, D5:{A:0,B:0,C:0,D:0} };
    for (const club of nextClubs.values()) {
      if (!Object.hasOwn(counts,club.division)) return { ok:false, reason:'invalid-club-division' };
      counts[club.division]++;
      if (club.division === 'D4' || club.division === 'D5') {
        const conference = club.conference;
        if (!Object.hasOwn(conferenceCounts[club.division],conference)) return { ok:false, reason:'invalid-club-conference' };
        conferenceCounts[club.division][conference]++;
      }
    }
    if (Object.entries(targets).some(([division,count]) => counts[division] !== count))
      return { ok:false, reason:'division-capacity-mismatch', counts };
    if (Object.values(conferenceCounts.D4).some(count => count !== 16) ||
        Object.values(conferenceCounts.D5).some(count => count !== 16))
      return { ok:false, reason:'conference-capacity-mismatch', conferenceCounts };
    current.status = 'completed';
    current.completedAt = completedAt;
    current.movements = movements.map(item => {
      const clubId=clean(item.clubId,80);
      const club=this.clubs.get(clubId);
      return {
        clubId, clubName:club.name,
        fromDivision:club.division, fromConference:conferenceForClub(club),
        toDivision:item.toDivision, toConference:item.toConference || null,
        type:['promotion','relegation'].includes(item.type) ? item.type : null,
        finalPosition:Number.isSafeInteger(item.finalPosition) ? item.finalPosition : null,
        competitionId:clean(item.competitionId,96) || null,
        competitionName:clean(item.competitionName,100) || null,
        qualificationStage:item.qualificationStage==='playoff'?'playoff':'direct'
      };
    });
    this.clubs = nextClubs;
    this.state.clubAssignments = [...nextClubs.values()].map(club => ({...club}));
    const nextSeason = createSeason(nextId,[...nextClubs.values()],completedAt);
    this.state.seasons.push(nextSeason);
    this.persist();
    return { ok:true, seasonId:current.id, nextSeasonId:nextId, movements:current.movements.length, nextSeasonStatus:nextSeason.status };
  }
  seasonHistory() {
    return this.state.seasons.map(season => ({
      id:season.id, status:season.status, startedAt:season.startedAt,
      completedAt:season.completedAt || null,
      competitions:season.competitions.map(competition => ({
        id:competition.id, name:competition.name, type:competition.type,
        division:competition.division || null, conference:competition.conference || null,
        status:competition.status, championClubId:competition.championClubId || null,
        championClubName:competition.type === 'league'
          ? competition.standings?.find(row => row.id === competition.championClubId)?.name || null
          : this.clubs.get(competition.championClubId)?.name || null,
        finalStandings:clone(competition.standings || []),
        results:(competition.fixtures || []).filter(fixture => fixture.status === 'completed').map(fixture => ({
          fixtureId:fixture.id, round:fixture.round, stage:fixture.stage||null, homeClubId:fixture.homeClubId,
          awayClubId:fixture.awayClubId, result:clone(fixture.result), roomId:fixture.roomId
        }))
      })),
      trophies:clone(season.trophies || []),
      movements:clone(season.movements || [])
    }));
  }
  clubHistoricalRecords() {
    const records = new Map([...this.clubs.values()].map(club => [club.id, {
      clubId:club.id, clubName:club.name, seasonsParticipated:0,
      leagueTitles:0, cupTitles:0, trophies:[], bestLeaguePosition:null,
      promotions:0, relegations:0, matches:0, wins:0, draws:0, losses:0,
      goalsFor:0, goalsAgainst:0, competitions:0, seasonIds:[]
    }]));
    const meetings = new Map();
    for (const season of this.state.seasons) {
      const participated = new Set();
      for (const competition of season.competitions || []) {
        const competitionParticipants = new Set();
        const names = new Map((competition.members || []).map(member => [member.id, member.name]));
        for (const row of competition.standings || []) names.set(row.id, row.name);
        for (const member of competition.members || []) { participated.add(member.id); competitionParticipants.add(member.id); }
        for (const row of competition.standings || []) {
          participated.add(row.id); competitionParticipants.add(row.id);
          const record = records.get(row.id);
          if (record && competition.type === 'league') {
            const position = (competition.standings || []).findIndex(item => item.id === row.id) + 1;
            if (position > 0 && (record.bestLeaguePosition === null || position < record.bestLeaguePosition))
              record.bestLeaguePosition = position;
          }
        }
        for (const fixture of competition.fixtures || []) {
          if (fixture.status !== 'completed' || !fixture.result ||
              !fixture.homeClubId || !fixture.awayClubId) continue;
          const home = records.get(fixture.homeClubId), away = records.get(fixture.awayClubId);
          const hg = fixture.result.home, ag = fixture.result.away;
          if (!home || !away || !Number.isSafeInteger(hg) || !Number.isSafeInteger(ag)) continue;
          participated.add(home.clubId); participated.add(away.clubId);
          competitionParticipants.add(home.clubId); competitionParticipants.add(away.clubId);
          home.matches++; away.matches++;
          home.goalsFor += hg; home.goalsAgainst += ag;
          away.goalsFor += ag; away.goalsAgainst += hg;
          if (hg > ag) { home.wins++; away.losses++; }
          else if (ag > hg) { away.wins++; home.losses++; }
          else { home.draws++; away.draws++; }
          const pair = [fixture.homeClubId, fixture.awayClubId].sort();
          const key = pair.join('|');
          if (!meetings.has(key)) meetings.set(key, { clubAId:pair[0], clubBId:pair[1], matches:0, clubAWins:0, draws:0, clubBWins:0, goalsA:0, goalsB:0 });
          const duel = meetings.get(key); duel.matches++;
          const aGoals = fixture.homeClubId === pair[0] ? hg : ag;
          const bGoals = fixture.homeClubId === pair[1] ? hg : ag;
          duel.goalsA += aGoals; duel.goalsB += bGoals;
          if (aGoals > bGoals) duel.clubAWins++;
          else if (bGoals > aGoals) duel.clubBWins++;
          else duel.draws++;
        }
        for (const clubId of competitionParticipants) {
          const record = records.get(clubId);
          if (record) record.competitions++;
        }
      }
      for (const clubId of participated) {
        const record = records.get(clubId);
        if (record && !record.seasonIds.includes(season.id)) {
          record.seasonsParticipated++;
          record.seasonIds.push(season.id);
        }
      }
      for (const trophy of season.trophies || []) {
        const record = records.get(trophy.clubId);
        if (!record) continue;
        record.trophies.push({ ...trophy, seasonId:season.id });
        if (trophy.competitionId?.includes('-cup') || trophy.competitionId?.includes('-coc') || trophy.competitionName?.includes('CUP OF CHAMPION')) record.cupTitles++;
        else record.leagueTitles++;
      }
      for (const movement of season.movements || []) {
        const record = records.get(movement.clubId);
        if (!record) continue;
        const order = { D1:1, D2:2, D3:3, D4:4, D5:5 };
        if (order[movement.toDivision] < order[movement.fromDivision]) record.promotions++;
        if (order[movement.toDivision] > order[movement.fromDivision]) record.relegations++;
      }
    }
    return [...records.values()].map(record => ({
      ...record, trophies:clone(record.trophies), seasonIds:[...record.seasonIds]
    })).sort((a,b) => a.clubName.localeCompare(b.clubName));
  }
  auditHistoricalRecords(records = this.clubHistoricalRecords()) {
    const fail = (reason, details = {}) => ({ ok:false, reason, ...details });
    if (!Array.isArray(records) || records.length !== this.clubs.size)
      return fail('historical-record-count-mismatch', { expected:this.clubs.size, actual:records?.length ?? null });
    const ids = new Set();
    const completedCompetitions = new Map();
    for(const season of this.state.seasons)for(const competition of season.competitions||[])
      if(competition.status==='completed'&&competition.championClubId)
        completedCompetitions.set(`${season.id}|${competition.id}`,competition.championClubId);
    for (const record of records) {
      if (!record?.clubId || ids.has(record.clubId) || !this.clubs.has(record.clubId))
        return fail('historical-club-identity-invalid', { clubId:record?.clubId || null });
      ids.add(record.clubId);
      if (!Number.isSafeInteger(record.seasonsParticipated) || record.seasonsParticipated < 0 ||
          !Array.isArray(record.seasonIds) || new Set(record.seasonIds).size !== record.seasonIds.length ||
          record.seasonsParticipated !== record.seasonIds.length)
        return fail('historical-season-count-invalid', { clubId:record.clubId });
      if (!Number.isSafeInteger(record.matches) || record.matches < 0 ||
          !Number.isSafeInteger(record.wins) || !Number.isSafeInteger(record.draws) || !Number.isSafeInteger(record.losses) ||
          record.wins + record.draws + record.losses !== record.matches)
        return fail('historical-match-totals-invalid', { clubId:record.clubId });
      for (const field of ['goalsFor','goalsAgainst','promotions','relegations','competitions','leagueTitles','cupTitles']) {
        if (!Number.isSafeInteger(record[field]) || record[field] < 0)
          return fail('historical-counter-invalid', { clubId:record.clubId, field });
      }
      if (!Array.isArray(record.trophies) || record.trophies.length !== record.leagueTitles + record.cupTitles)
        return fail('historical-trophy-count-invalid', { clubId:record.clubId });
      for (const trophy of record.trophies) {
        if (trophy.clubId !== record.clubId ||
            completedCompetitions.get(`${trophy.seasonId}|${trophy.competitionId}`) !== record.clubId)
          return fail('historical-trophy-reference-invalid', { clubId:record.clubId, seasonId:trophy.seasonId || null, competitionId:trophy.competitionId || null });
      }
      if (record.seasonIds.some(id => !this.state.seasons.some(season => season.id === id)))
        return fail('historical-season-reference-invalid', { clubId:record.clubId });
    }
    if (ids.size !== this.clubs.size)
      return fail('historical-club-coverage-incomplete', { expected:this.clubs.size, actual:ids.size });

    // Recompute the public history from source seasons and fixtures. Structural
    // checks above provide precise errors; this final comparison catches
    // plausible but falsified counters, positions, trophy lists and season links.
    const expectedById = new Map(this.clubHistoricalRecords().map(item => [item.clubId, item]));
    const scalarFields = [
      'clubName','seasonsParticipated','leagueTitles','cupTitles','bestLeaguePosition',
      'promotions','relegations','matches','wins','draws','losses',
      'goalsFor','goalsAgainst','competitions'
    ];
    for (const record of records) {
      const expected = expectedById.get(record.clubId);
      for (const field of scalarFields) {
        if (record[field] !== expected[field])
          return fail('historical-derived-stat-mismatch', { clubId:record.clubId, field });
      }
      if (JSON.stringify(record.seasonIds) !== JSON.stringify(expected.seasonIds))
        return fail('historical-season-order-mismatch', { clubId:record.clubId });
      if (JSON.stringify(record.trophies) !== JSON.stringify(expected.trophies))
        return fail('historical-trophy-provenance-mismatch', { clubId:record.clubId });
    }
    return { ok:true, clubs:records.length, completedSeasons:this.state.seasons.filter(season=>season.status==='completed').length };
  }
  competitionHistoricalRecords() {
    const records = [];
    for (const season of this.state.seasons) {
      for (const competition of season.competitions || []) {
        const clubs = new Map();
        const addClub = id => {
          if (!id || !this.clubs.has(id)) return null;
          if (!clubs.has(id)) clubs.set(id, {
            clubId:id, clubName:competition.members?.find(item=>item.id===id)?.name
              || competition.standings?.find(item=>item.id===id)?.name || this.clubs.get(id).name,
            matches:0,wins:0,draws:0,losses:0,goalsFor:0,goalsAgainst:0
          });
          return clubs.get(id);
        };
        for (const member of competition.members || []) addClub(member.id);
        for (const row of competition.standings || []) addClub(row.id);
        let completedFixtures = 0;
        for (const fixture of competition.fixtures || []) {
          if (fixture.status !== 'completed' || !fixture.result) continue;
          const home=addClub(fixture.homeClubId), away=addClub(fixture.awayClubId);
          if (!home || !away || !Number.isSafeInteger(fixture.result.home) ||
              !Number.isSafeInteger(fixture.result.away) || fixture.result.home < 0 || fixture.result.away < 0) continue;
          const hg=fixture.result.home, ag=fixture.result.away;
          completedFixtures++; home.matches++; away.matches++;
          home.goalsFor+=hg; home.goalsAgainst+=ag; away.goalsFor+=ag; away.goalsAgainst+=hg;
          if(hg>ag){home.wins++;away.losses++;}
          else if(ag>hg){away.wins++;home.losses++;}
          else{home.draws++;away.draws++;}
        }
        records.push({
          seasonId:season.id, competitionId:competition.id, competitionType:competition.type,
          completedFixtures, clubs:[...clubs.values()].sort((a,b)=>a.clubId.localeCompare(b.clubId))
        });
      }
    }
    return records;
  }
  auditCompetitionHistoricalRecords(records = this.competitionHistoricalRecords()) {
    const expected=this.competitionHistoricalRecords();
    if(!Array.isArray(records)||records.length!==expected.length)
      return {ok:false,reason:'historical-competition-count-mismatch',expected:expected.length,actual:records?.length??null};
    const key=item=>`${item?.seasonId}|${item?.competitionId}`;
    const actualByKey=new Map();
    for(const item of records){
      const id=key(item);
      if(!item?.seasonId||!item?.competitionId||actualByKey.has(id))
        return {ok:false,reason:'historical-competition-identity-invalid',competitionId:item?.competitionId||null};
      actualByKey.set(id,item);
    }
    for(const source of expected){
      const actual=actualByKey.get(key(source));
      if(!actual||actual.competitionType!==source.competitionType||actual.completedFixtures!==source.completedFixtures||
        JSON.stringify(actual.clubs)!==JSON.stringify(source.clubs))
        return {ok:false,reason:'historical-competition-stat-mismatch',seasonId:source.seasonId,competitionId:source.competitionId};
    }
    return {ok:true,competitions:records.length,completedFixtures:records.reduce((sum,item)=>sum+item.completedFixtures,0)};
  }
  headToHead(clubAId, clubBId) {
    const a = clean(clubAId, 80), b = clean(clubBId, 80);
    if (!a || !b || a === b || !this.clubs.has(a) || !this.clubs.has(b)) return null;
    const pair = [a,b].sort();
    const record = new Map(this.clubHistoricalRecords().map(item => [item.clubId,item]));
    const meetings = { matches:0, clubAWins:0, draws:0, clubBWins:0, goalsA:0, goalsB:0 };
    for (const season of this.state.seasons) for (const competition of season.competitions || [])
      for (const fixture of competition.fixtures || []) {
        if (fixture.status !== 'completed' || !fixture.result ||
            ![fixture.homeClubId,fixture.awayClubId].includes(a) ||
            ![fixture.homeClubId,fixture.awayClubId].includes(b)) continue;
        const aGoals = fixture.homeClubId === a ? fixture.result.home : fixture.result.away;
        const bGoals = fixture.homeClubId === b ? fixture.result.home : fixture.result.away;
        meetings.matches++; meetings.goalsA += aGoals; meetings.goalsB += bGoals;
        if (aGoals > bGoals) meetings.clubAWins++;
        else if (bGoals > aGoals) meetings.clubBWins++;
        else meetings.draws++;
      }
    return { clubAId:a, clubAName:record.get(a)?.clubName, clubBId:b, clubBName:record.get(b)?.clubName, ...meetings };
  }
  snapshot() {
    const season=this.activeSeason;
    const leagueTablesComplete = season.competitions.filter(item=>item.type==='league').length===9 && season.competitions.filter(item=>item.type==='league').every(item=>item.status==='completed');
    const movementPreview = leagueTablesComplete ? this.previewSeasonMovements() : null;
    const scheduleAudit = auditLeagueSchedules(season.competitions);
    const cupCompetition=season.competitions.find(item=>item.type==='cup');
    const cupAudit = cupCompetition?.name==='CUP OF CHAMPION (COC)'
      ? auditCupOfChampion(cupCompetition) : auditCupBracket(cupCompetition);
    const timelineAudit = auditSeasonTimeline(this.state);
    const archiveAudit = auditSeasonArchives(this.state);
    const historicalAudit = this.auditHistoricalRecords();
    const competitionHistoryAudit = this.auditCompetitionHistoricalRecords();
    const leagueRounds = Array.from(new Set(season.competitions.filter(item=>item.type==='league').flatMap(item=>item.fixtures.filter(fixture=>fixture.status==='scheduled').map(fixture=>fixture.round))))
      .sort((a,b)=>a-b).map(round=>({round,fixtures:season.competitions.filter(item=>item.type==='league').flatMap(item=>item.fixtures.filter(fixture=>fixture.status==='scheduled'&&fixture.round===round))}));
    const cup = season.competitions.find(item=>item.type==='cup');
    const cupRoundKeys = [...new Map((cup?.fixtures||[]).filter(fixture=>fixture.status==='scheduled')
      .map(fixture=>[`${fixture.stage||'knockout'}:${fixture.round}`,{stage:fixture.stage||'knockout',round:fixture.round}])).values()]
      .sort((a,b)=>(a.stage==='group'?0:1)-(b.stage==='group'?0:1)||a.round-b.round);
    const cupRounds = cupRoundKeys.map(({stage,round})=>({stage,round,fixtures:(cup?.fixtures||[])
      .filter(fixture=>fixture.status==='scheduled'&&(fixture.stage||'knockout')===stage&&fixture.round===round)}));
    const alternatingCalendar = buildAlternatingCompetitionCalendar({leagueRounds,cupRounds,minimumRestSlots:1});
    return {season:{id:season.id,status:season.status,startedAt:season.startedAt},competitions:season.competitions.map(item=>({...clone(item),fixtures:item.fixtures.map(f=>({...f}))})),trophies:clone(season.trophies),movementPreview,scheduleAudit,cupAudit,alternatingCalendar,timelineAudit,archiveAudit,historicalAudit,competitionHistoryAudit};
  }
}
