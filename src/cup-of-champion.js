const DIVISION_WEIGHT = Object.freeze({ D1:5000, D2:4000, D3:3000, D4:2000, D5:1000 });
const GROUPS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const clone = value => JSON.parse(JSON.stringify(value));
const hashSeed = value => { let hash=2166136261; for(const char of String(value)){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619);} return hash>>>0 || 1; };
const rngFor = seed => { let state=hashSeed(seed); return ()=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)/4294967296;}; };
const shuffle = (items,rng) => { const out=[...items]; for(let i=out.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[out[i],out[j]]=[out[j],out[i]];} return out; };
const coefficientOf = club => DIVISION_WEIGHT[club.division] + Math.max(0,Math.min(99,Math.round(Number(club.rating)||0)))*10;
const fixture = (competitionId,id,stage,round,home,away,groupId=null) => ({
 id,competitionId,type:'cup',stage,round,groupId,homeClubId:home?.id||null,awayClubId:away?.id||null,
 status:home&&away?'scheduled':'waiting',result:null,roomId:null
});
const blankStanding = member => ({...member,played:0,wins:0,draws:0,losses:0,goalsFor:0,goalsAgainst:0,points:0,fairPlay:0});

function assignGroups(pots,rng) {
 const groups=GROUPS.map(id=>({id,members:[],divisionCounts:{}}));
 for(let pot=0;pot<6;pot++) {
  const draw=shuffle(pots[pot],rng);
  for(const club of draw) {
   const minimum=Math.min(...groups.map(group=>group.divisionCounts[club.division]||0));
   const candidates=groups.filter(group=>(group.divisionCounts[club.division]||0)===minimum&&group.members.length<6&&!group.members.some(member=>member.pot===pot+1));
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
 if(hg>ag){home.wins++;home.points+=3;away.losses++;}else if(ag>hg){away.wins++;away.points+=3;home.losses++;}else{home.draws++;away.draws++;home.points++;away.points++;}
 group.standings.sort((a,b)=>b.points-a.points||(b.goalsFor-b.goalsAgainst)-(a.goalsFor-a.goalsAgainst)||b.goalsFor-a.goalsFor||a.goalsAgainst-b.goalsAgainst||a.fairPlay-b.fairPlay||a.drawRank-b.drawRank);
}

export function qualifyCocTeams(competition) {
 if(!competition||competition.groups?.length!==26)throw new TypeError('INVALID_COC_GROUPS');
 const groupRanks=competition.groups.map(group=>rankedGroup(group,competition.fixtures,group.standings));
 const winners=groupRanks.map(rows=>({...rows[0],qualification:'group-winner'}));
 const runners=groupRanks.map(rows=>({...rows[1],qualification:'runner-up'}));
 const thirds=groupRanks.map(rows=>({...rows[2],qualification:'third-place'}))
  .sort((a,b)=>b.points-a.points||(b.goalsFor-b.goalsAgainst)-(a.goalsFor-a.goalsAgainst)||b.goalsFor-a.goalsFor||a.goalsAgainst-b.goalsAgainst||a.fairPlay-b.fairPlay||b.sportingCoefficient-a.sportingCoefficient||a.groupId.localeCompare(b.groupId))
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
 if(competition.members?.length!==156||new Set(competition.members.map(item=>item.id)).size!==156)return fail('invalid-coc-members');
 if(competition.pots?.length!==6||competition.pots.some((pot,index)=>pot.number!==index+1||pot.clubIds?.length!==26||new Set(pot.clubIds).size!==26))return fail('invalid-coc-pots');
 const potIds=competition.pots.flatMap(pot=>pot.clubIds);
 if(new Set(potIds).size!==156||competition.members.some(item=>!potIds.includes(item.id)))return fail('invalid-coc-pot-coverage');
 if(competition.groups?.length!==26||competition.groups.some((group,index)=>group.id!==GROUPS[index]||group.members?.length!==6||new Set(group.members.map(item=>item.id)).size!==6))return fail('invalid-coc-groups');
 for(const group of competition.groups) {
  const potNumbers=group.members.map(item=>item.pot);
  if(new Set(potNumbers).size!==6||[1,2,3,4,5,6].some(number=>!potNumbers.includes(number)))return fail('invalid-coc-group-pot-mix',{groupId:group.id});
 }
 if(competition.fixtures?.filter(item=>item.stage==='group').length!==390)return fail('invalid-coc-group-fixture-count');
 const groupFixtureIds=new Set();
 for(const group of competition.groups) {
  const fixtures=competition.fixtures.filter(item=>item.stage==='group'&&item.groupId===group.id);
  if(fixtures.length!==15)return fail('invalid-coc-group-fixtures',{groupId:group.id});
  const seen=new Set();
  for(const match of fixtures) {
   const pair=[match.homeClubId,match.awayClubId].sort().join('|');
   if(seen.has(pair)||!group.members.some(item=>item.id===match.homeClubId)||!group.members.some(item=>item.id===match.awayClubId))return fail('invalid-coc-group-pairing',{groupId:group.id});
   seen.add(pair);groupFixtureIds.add(match.id);
  }
 }
 const groupDone=competition.fixtures.filter(item=>item.stage==='group').every(item=>item.status==='completed');
 if(competition.stage==='group-stage'&&competition.fixtures.some(item=>item.stage==='knockout'))return fail('knockout-before-groups-complete');
 if(['knockout','completed'].includes(competition.stage)) {
  if(!groupDone||competition.qualifiers?.length!==64||new Set(competition.qualifiers.map(item=>item.id)).size!==64)return fail('invalid-coc-qualification-state');
  if(competition.fixtures.filter(item=>item.stage==='knockout').length!==63)return fail('invalid-coc-knockout-fixture-count');
 }
 return {ok:true,clubs:156,pots:6,groups:26,groupFixtures:390,qualifiers:competition.qualifiers?.length||0,knockoutFixtures:competition.fixtures.filter(item=>item.stage==='knockout').length,completedFixtures:competition.fixtures.filter(item=>item.status==='completed').length,stage:competition.stage};
}
