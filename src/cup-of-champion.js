const DIVISION_WEIGHT = Object.freeze({ D1:5000, D2:4000, D3:3000, D4:2000, D5:1000 });
const GROUPS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const KNOCKOUT_LABELS = Object.freeze({1:'32es de finale',2:'16es de finale',3:'8es de finale',4:'Quarts de finale',5:'Demi-finales',6:'Finale'});
const clone = value => JSON.parse(JSON.stringify(value));
const hashSeed = value => { let hash=2166136261; for(const char of String(value)){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619);} return hash>>>0 || 1; };
const rngFor = seed => { let state=hashSeed(seed); return ()=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)/4294967296;}; };
const shuffle = (items,rng) => { const out=[...items]; for(let i=out.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[out[i],out[j]]=[out[j],out[i]];} return out; };
const coefficientOf = club => DIVISION_WEIGHT[club.division] + Math.max(0,Math.min(99,Math.round(Number(club.rating)||0)))*10;
const fixture = (competitionId,id,stage,round,home,away,groupId=null) => ({
 id,competitionId,type:'cup',stage,round,roundLabel:stage==='group'?`Journée ${round}`:KNOCKOUT_LABELS[round],groupId,homeClubId:home?.id||null,awayClubId:away?.id||null,
 status:home&&away?'scheduled':'waiting',extraTimeEnabled:stage==='knockout',result:null,roomId:null
});
const blankStanding = member => ({...member,played:0,wins:0,draws:0,losses:0,goalsFor:0,goalsAgainst:0,points:0,fairPlay:0});

function assignGroups(pots,rng) {
 const groups=GROUPS.map(id=>({id,members:[],divisionCounts:{}}));
 for(let pot=0;pot<6;pot++) {
  const draw=shuffle(pots[pot],rng);
  for(const club of draw) {
   const minimum=Math.min(...groups.map(group=>group.divisionCounts[club.division]||0));
   let candidates=groups.filter(group=>(group.divisionCounts[club.division]||0)===minimum&&group.members.length<6&&!group.members.some(member=>member.pot===pot+1));
   if(!candidates.length)candidates=groups.filter(group=>group.members.length<6&&!group.members.some(member=>member.pot===pot+1));
   if(!candidates.length)throw new Error('COC_POT_ASSIGNMENT_EXHAUSTED');
   const selected=candidates[Math.floor(rng()*candidates.length)];
   selected.members.push({...club,pot:pot+1});
   selected.divisionCounts[club.division]=(selected.divisionCounts[club.division]||0)+1;
  }
 }
 return groups;
}
function groupFixtures(competitionId,group) {
 const ids=group.members.map(item=>item.id), rounds=[];
 const ring=[...ids];
 for(let round=1;round<=5;round++) {
  const matches=[];
  for(let i=0;i<3;i++) {
   const home=ring[i],away=ring[5-i];
   matches.push({round,homeClubId:home,awayClubId:away});
  }
  rounds.push(matches);
  const last=ring.pop();ring.splice(1,0,last);
 }
 return rounds.flatMap((matches,roundIndex)=>matches.map((match,index)=>fixture(
  competitionId,`${competitionId}-group-${group.id}-md${roundIndex+1}-${index+1}`,
  'group',roundIndex+1,
  group.members.find(item=>item.id===match.homeClubId),
  group.members.find(item=>item.id===match.awayClubId),group.id
 )));
}
const resultGoals = (fixture,clubId) => fixture.homeClubId===clubId?fixture.result.home:fixture.result.away;
function headToHead(groupFixtures,ids) {
 const table=new Map(ids.map(id=>[id,{points:0,gf:0,ga:0}]));
 for(const match of groupFixtures) if(match.status==='completed'&&table.has(match.homeClubId)&&table.has(match.awayClubId)) {
  const home=table.get(match.homeClubId),away=table.get(match.awayClubId),hg=match.result.home,ag=match.result.away;
  home.gf+=hg;home.ga+=ag;away.gf+=ag;away.ga+=hg;
  if(hg>ag)home.points+=3;else if(ag>hg)away.points+=3;else{home.points++;away.points++;}
 }
 return table;
}
function rankedGroup(group,fixtures,standings) {
 const rows=standings.filter(item=>item.groupId===group.id);
 const overall=(a,b)=>b.points-a.points||(b.goalsFor-b.goalsAgainst)-(a.goalsFor-a.goalsAgainst)||b.goalsFor-a.goalsFor||a.goalsAgainst-b.goalsAgainst||a.fairPlay-b.fairPlay||a.drawRank-b.drawRank;
 rows.sort((a,b)=>{
  if(a.points!==b.points)return b.points-a.points;
  const tied=rows.filter(item=>item.points===a.points);
  if(tied.length>1) {
   const mini=headToHead(fixtures,tied.map(item=>item.id)),ma=mini.get(a.id),mb=mini.get(b.id);
   const miniDiff=(mb.points-ma.points)||(mb.gf-mb.ga)-(ma.gf-ma.ga)||(mb.gf-ma.gf);
   if(miniDiff)return miniDiff;
  }
  return overall(a,b);
 });
 return rows;
}
function pairAcrossGroups(qualifiers,rng) {
 const remaining=shuffle(qualifiers,rng),pairs=[];
 while(remaining.length) {
  remaining.sort((a,b)=>remaining.filter(x=>x.groupId===b.groupId).length-remaining.filter(x=>x.groupId===a.groupId).length);
  const first=remaining.shift();
  let index=remaining.findIndex(item=>item.groupId!==first.groupId);
  if(index<0)index=0;
  const second=remaining.splice(index,1)[0];
  pairs.push([first,second]);
 }
 return pairs;
}

export function createCupOfChampion({seasonId,clubs,drawSeed}={}) {
 if(typeof seasonId!=='string'||!seasonId.trim()||!Array.isArray(clubs)||clubs.length!==156||
   clubs.some(club=>!club?.id||!DIVISION_WEIGHT[club.division])||new Set(clubs.map(club=>club.id)).size!==156)
  throw new TypeError('COC_REQUIRES_156_VALID_CLUBS');
 const competitionId=`${seasonId}-coc`,seed=String(drawSeed||seasonId),rng=rngFor(seed);
 const ranked=[...clubs].map(club=>({...club,sportingCoefficient:coefficientOf(club)}))
  .sort((a,b)=>b.sportingCoefficient-a.sportingCoefficient||a.id.localeCompare(b.id));
 const pots=Array.from({length:6},(_,index)=>ranked.slice(index*26,(index+1)*26).map(club=>({...club,pot:index+1})));
 const groups=assignGroups(pots,rng);
 const members=ranked.map(club=>({id:club.id,name:club.name,division:club.division,rating:club.rating||0,sportingCoefficient:club.sportingCoefficient,pot:Math.floor(ranked.findIndex(item=>item.id===club.id)/26)+1}));
 const groupRecords=groups.map(group=>({
  id:group.id,members:group.members.map(item=>({id:item.id,name:item.name,division:item.division,pot:item.pot,sportingCoefficient:item.sportingCoefficient,drawRank:Math.floor(rng()*1000000)})),
  standings:group.members.map(item=>({...blankStanding(item),groupId:group.id,drawRank:Math.floor(rng()*1000000)}))
   .sort((a,b)=>a.drawRank-b.drawRank)
 }));
 const fixtures=groups.flatMap(group=>groupFixtures(competitionId,group));
 const potRecords=pots.map((pot,index)=>({number:index+1,clubIds:pot.map(item=>item.id)}));
 return {
  id:competitionId,type:'cup',name:'CUP OF CHAMPION (COC)',status:'active',stage:'group-stage',
  members,coefficientRule:'division-weighted-rating-v1',drawSeed:seed,pots:potRecords,groups:groupRecords,
  fixtures,qualifiers:[],championClubId:null,drawCompletedAt:null
 };
}

export function applyCocGroupResult(competition,match) {
 const group=competition.groups?.find(item=>item.id===match.groupId);
 if(!group)throw new Error('COC_GROUP_NOT_FOUND');
 const home=group.standings.find(item=>item.id===match.homeClubId),away=group.standings.find(item=>item.id===match.awayClubId);
 if(!home||!away)throw new Error('COC_GROUP_CLUB_MISSING');
 const hg=match.result.home,ag=match.result.away;
 home.played++;away.played++;home.goalsFor+=hg;home.goalsAgainst+=ag;away.goalsFor+=ag;away.goalsAgainst+=hg;
 home.fairPlay+=match.result.fairPlay?.home||0;away.fairPlay+=match.result.fairPlay?.away||0;
 if(hg>ag){home.wins++;home.points+=3;away.losses++;}else if(ag>hg){away.wins++;away.points+=3;home.losses++;}else{home.draws++;away.draws++;home.points++;away.points++;}
 group.standings=rankedGroup(group,competition.fixtures,group.standings);
}

export function qualifyCocTeams(competition) {
 if(!competition||competition.groups?.length!==26)throw new TypeError('INVALID_COC_GROUPS');
 const groupRanks=competition.groups.map(group=>rankedGroup(group,competition.fixtures,group.standings));
 const winners=groupRanks.map(rows=>({...rows[0],qualification:'group-winner'}));
 const runners=groupRanks.map(rows=>({...rows[1],qualification:'runner-up'}));
 const thirds=groupRanks.map(rows=>({...rows[2],qualification:'third-place'}))
  .sort((a,b)=>b.points-a.points||(b.goalsFor-b.goalsAgainst)-(a.goalsFor-a.goalsAgainst)||b.goalsFor-a.goalsFor||a.goalsAgainst-b.goalsAgainst||a.fairPlay-b.fairPlay||b.sportingCoefficient-a.sportingCoefficient||a.drawRank-b.drawRank||a.groupId.localeCompare(b.groupId))
  .slice(0,12);
 const qualifiers=[...winners,...runners,...thirds];
 if(qualifiers.length!==64||new Set(qualifiers.map(item=>item.id)).size!==64)throw new Error('COC_QUALIFIER_COUNT_INVALID');
 return qualifiers;
}

export function createCocKnockout(competition,qualifiers) {
 const rng=rngFor(`${competition.drawSeed}:knockout`);
 const pairs=pairAcrossGroups(qualifiers,rng);
 const knockout=pairs.map((pair,index)=>fixture(competition.id,`${competition.id}-r32-${index+1}`,'knockout',1,pair[0],pair[1]));
 let count=16;
 for(let round=2;round<=6;round++) {
  for(let index=0;index<count;index++)knockout.push(fixture(competition.id,`${competition.id}-r${round}-${index+1}`,'knockout',round,null,null));
  count=Math.floor(count/2);
 }
 competition.qualifiers=qualifiers.map(item=>({id:item.id,name:item.name,groupId:item.groupId,qualification:item.qualification}));
 competition.fixtures.push(...knockout);
 competition.stage='knockout';
 competition.knockoutDrawCompletedAt=Date.now();
 return knockout;
}

export function advanceCocKnockout(competition,match,winnerId,awardedAt=Date.now()) {
 const next=competition.fixtures.find(item=>item.stage==='knockout'&&item.round===match.round+1&&(!item.homeClubId||!item.awayClubId));
 if(next) {
  if(!next.homeClubId)next.homeClubId=winnerId;else if(!next.awayClubId)next.awayClubId=winnerId;
  if(next.homeClubId&&next.awayClubId)next.status='scheduled';
 }
 if(match.round===6) {
  competition.status='completed';competition.stage='completed';competition.championClubId=winnerId;
  const champion=competition.members.find(item=>item.id===winnerId);
  return {id:`${competition.id}-champion`,competitionId:competition.id,competitionName:competition.name,clubId:winnerId,clubName:champion?.name||null,awardedAt};
 }
 return null;
}

export function auditCupOfChampion(competition) {
 const fail=(reason,details={})=>({ok:false,reason,...details});
 if(!competition||competition.type!=='cup'||competition.name!=='CUP OF CHAMPION (COC)')return fail('invalid-coc-competition');
 const members=Array.isArray(competition.members)?competition.members:[];
 if(members.length!==156||members.some(item=>!item?.id)||new Set(members.map(item=>item.id)).size!==156)return fail('invalid-coc-members');
 if(competition.coefficientRule!=='division-weighted-rating-v1'||typeof competition.drawSeed!=='string'||!competition.drawSeed)return fail('invalid-coc-draw-metadata');
 if(competition.pots?.length!==6||competition.pots.some((pot,index)=>pot.number!==index+1||pot.clubIds?.length!==26||new Set(pot.clubIds).size!==26))return fail('invalid-coc-pots');
 const potIds=competition.pots.flatMap(pot=>pot.clubIds);
 if(new Set(potIds).size!==156||members.some(item=>!potIds.includes(item.id)))return fail('invalid-coc-pot-coverage');
 const memberById=new Map(members.map(item=>[item.id,item]));
 if(competition.groups?.length!==26||competition.groups.some((group,index)=>group.id!==GROUPS[index]||group.members?.length!==6||new Set(group.members.map(item=>item.id)).size!==6||group.standings?.length!==6))return fail('invalid-coc-groups');
 const groupedIds=[];
 for(const group of competition.groups) {
  const potNumbers=group.members.map(item=>item.pot);
  if(new Set(potNumbers).size!==6||[1,2,3,4,5,6].some(number=>!potNumbers.includes(number)))return fail('invalid-coc-group-pot-mix',{groupId:group.id});
  for(const member of group.members) {
   if(!memberById.has(member.id)||memberById.get(member.id).pot!==member.pot||!competition.pots[member.pot-1].clubIds.includes(member.id))return fail('invalid-coc-group-member-reference',{groupId:group.id,clubId:member.id});
   groupedIds.push(member.id);
  }
  const standingIds=group.standings.map(item=>item.id);
  if(new Set(standingIds).size!==6||group.members.some(item=>!standingIds.includes(item.id)))return fail('invalid-coc-group-standings',{groupId:group.id});
 }
 if(groupedIds.length!==156||new Set(groupedIds).size!==156)return fail('invalid-coc-group-coverage');
 const fixtures=Array.isArray(competition.fixtures)?competition.fixtures:[];
 const ids=new Set();
 for(const item of fixtures) {
  if(!item?.id||ids.has(item.id)||item.type!=='cup'||item.competitionId!==competition.id||!['group','knockout'].includes(item.stage)||!['scheduled','waiting','completed'].includes(item.status))return fail('invalid-coc-fixture',{fixtureId:item?.id||null});
  ids.add(item.id);
  if(item.status==='scheduled'&&(!item.homeClubId||!item.awayClubId||item.homeClubId===item.awayClubId||item.result))return fail('invalid-coc-scheduled-fixture',{fixtureId:item.id});
  if(item.status==='waiting'&&(item.homeClubId||item.awayClubId||item.result))return fail('invalid-coc-waiting-fixture',{fixtureId:item.id});
  if(item.status==='completed'&&(!item.homeClubId||!item.awayClubId||!item.result||!Number.isSafeInteger(item.result.home)||!Number.isSafeInteger(item.result.away)||item.result.home<0||item.result.away<0))return fail('invalid-coc-completed-fixture',{fixtureId:item.id});
  if(item.status==='completed'&&item.stage==='group'&&(item.result.extraTime||item.result.penalties))return fail('coc-group-tiebreak-not-allowed',{fixtureId:item.id});
  if(item.status==='completed'&&item.stage==='knockout') {
   const {home,away,extraTime,penalties}=item.result;
   if(home!==away&&(extraTime||penalties))return fail('coc-tiebreak-after-regulation-winner',{fixtureId:item.id});
   if(home===away) {
    if(!extraTime||!Number.isSafeInteger(extraTime.home)||!Number.isSafeInteger(extraTime.away)||extraTime.home<0||extraTime.away<0)return fail('coc-extra-time-result-required',{fixtureId:item.id});
    if(extraTime.home===extraTime.away&&(!penalties||!Number.isSafeInteger(penalties.home)||!Number.isSafeInteger(penalties.away)||penalties.home<0||penalties.away<0||penalties.home===penalties.away))return fail('coc-penalty-result-required',{fixtureId:item.id});
    if(extraTime.home!==extraTime.away&&penalties)return fail('coc-penalties-after-extra-time-winner',{fixtureId:item.id});
   }
  }
 }
 const groupFixtures=fixtures.filter(item=>item.stage==='group');
 if(groupFixtures.length!==390)return fail('invalid-coc-group-fixture-count',{expected:390,actual:groupFixtures.length});
 for(const group of competition.groups) {
  const matches=groupFixtures.filter(item=>item.groupId===group.id);
  if(matches.length!==15)return fail('invalid-coc-group-fixtures',{groupId:group.id});
  const pairs=new Set(),roundCounts=new Map();
  for(const match of matches) {
   if(!group.members.some(item=>item.id===match.homeClubId)||!group.members.some(item=>item.id===match.awayClubId))return fail('invalid-coc-group-participants',{fixtureId:match.id});
   const pair=[match.homeClubId,match.awayClubId].sort().join('|');
   if(pairs.has(pair))return fail('invalid-coc-group-pairing',{groupId:group.id});
   pairs.add(pair);roundCounts.set(match.round,(roundCounts.get(match.round)||0)+1);
  }
  if([...roundCounts.keys()].sort((a,b)=>a-b).join(',')!=='1,2,3,4,5'||[...roundCounts.values()].some(count=>count!==3))return fail('invalid-coc-group-matchdays',{groupId:group.id});
 }
 const groupDone=groupFixtures.every(item=>item.status==='completed');
 const knockout=fixtures.filter(item=>item.stage==='knockout');
 if(competition.stage==='group-stage') {
  if(competition.championClubId)return fail('coc-champion-before-completion');
  if(knockout.length||competition.qualifiers?.length)return fail('coc-knockout-before-groups-complete');
 } else if(['knockout','completed'].includes(competition.stage)) {
  if(!groupDone||competition.qualifiers?.length!==64||new Set(competition.qualifiers.map(item=>item.id)).size!==64)return fail('invalid-coc-qualification-state');
  const expectedQualifiers=qualifyCocTeams(competition);
  const actualQualifierIds=new Set(competition.qualifiers.map(item=>item.id));
  if(expectedQualifiers.some(item=>!actualQualifierIds.has(item.id))||actualQualifierIds.size!==expectedQualifiers.length)return fail('invalid-coc-qualification-ranking');
  if(knockout.length!==63)return fail('invalid-coc-knockout-fixture-count',{expected:63,actual:knockout.length});
  const expected={1:32,2:16,3:8,4:4,5:2,6:1};
  for(const [round,count] of Object.entries(expected)) {
   const actual=knockout.filter(item=>item.round===Number(round));
   if(actual.length!==count)return fail('invalid-coc-knockout-round-count',{round:Number(round),expected:count,actual:actual.length});
  }
  const qualifierIds=new Set(competition.qualifiers.map(item=>item.id));
  const firstRound=knockout.filter(item=>item.round===1);
  const firstParticipants=firstRound.flatMap(item=>[item.homeClubId,item.awayClubId]);
  if(firstParticipants.length!==64||new Set(firstParticipants).size!==64||firstParticipants.some(id=>!qualifierIds.has(id))||[...qualifierIds].some(id=>!firstParticipants.includes(id)))return fail('invalid-coc-first-knockout-entrants');
  const qualifierGroup=new Map(competition.qualifiers.map(item=>[item.id,item.groupId]));
  if(firstRound.some(item=>qualifierGroup.get(item.homeClubId)===qualifierGroup.get(item.awayClubId)))return fail('coc-same-group-rematch-in-round32');
  for(let round=1;round<=5;round++) {
   const winners=knockout.filter(item=>item.round===round&&item.status==='completed').map(item=>{
    if(item.result.home!==item.result.away)return item.result.home>item.result.away?item.homeClubId:item.awayClubId;
    const extra=item.result.extraTime;
    if(!extra)return null;
    const home=item.result.home+extra.home,away=item.result.away+extra.away;
    if(home!==away)return home>away?item.homeClubId:item.awayClubId;
    const pens=item.result.penalties;
    return pens&&pens.home!==pens.away?(pens.home>pens.away?item.homeClubId:item.awayClubId):null;
   });
   if(winners.some(item=>!item))return fail('invalid-coc-knockout-winner',{round});
   const nextPlayers=knockout.filter(item=>item.round===round+1).flatMap(item=>[item.homeClubId,item.awayClubId].filter(Boolean));
   if(nextPlayers.length!==winners.length||new Set(nextPlayers).size!==winners.length||winners.some(id=>!nextPlayers.includes(id)))return fail('invalid-coc-knockout-progression',{round,expected:winners.length,actual:nextPlayers.length});
  }
  const allCompleted=fixtures.every(item=>item.status==='completed');
  if(competition.stage==='completed') {
   const final=knockout.find(item=>item.round===6);
   if(!allCompleted||!final||!competition.championClubId)return fail('coc-completion-without-final');
   const finalWinner=final.result.home!==final.result.away?(final.result.home>final.result.away?final.homeClubId:final.awayClubId):
    final.result.home+final.result.extraTime.home!==final.result.away+final.result.extraTime.away?
     (final.result.home+final.result.extraTime.home>final.result.away+final.result.extraTime.away?final.homeClubId:final.awayClubId):
     (final.result.penalties.home>final.result.penalties.away?final.homeClubId:final.awayClubId);
   if(finalWinner!==competition.championClubId)return fail('coc-final-champion-mismatch');
  } else if(competition.championClubId)return fail('coc-champion-before-completion');
 } else return fail('invalid-coc-stage',{stage:competition.stage});
 return {ok:true,clubs:156,pots:6,groups:26,groupFixtures:390,qualifiers:competition.qualifiers?.length||0,knockoutFixtures:knockout.length,completedFixtures:fixtures.filter(item=>item.status==='completed').length,stage:competition.stage};
}
