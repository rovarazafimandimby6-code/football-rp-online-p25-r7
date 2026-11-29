const normalize = value => String(value ?? '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLocaleLowerCase('fr');

const DIVISION_ORDER = { D1:1, D2:2, D3:3, D4:4, D5:5 };
const CONFERENCE_ORDER = { A:1, B:2, C:3, D:4 };

export function buildP27Rankings(snapshot, { division = 'all', conference = 'all' } = {}) {
  if (!snapshot || !Array.isArray(snapshot.competitions)) return { ok:false, reason:'invalid-snapshot' };
  if (snapshot.scheduleAudit?.ok !== true || snapshot.scheduleAudit.fixtureCount !== 1892) {
    return { ok:false, reason:'schedule-audit-failed' };
  }
  const leagues = snapshot.competitions.filter(item => item?.type === 'league');
  if (leagues.length !== 9) return { ok:false, reason:'league-count-mismatch' };
  const allIds = leagues.flatMap(item => Array.isArray(item.members) ? item.members.map(member => member?.id) : []);
  if (allIds.length !== 156 || allIds.some(id => typeof id !== 'string' || !id) || new Set(allIds).size !== 156) {
    return { ok:false, reason:'club-membership-invalid' };
  }
  const groups = leagues
    .filter(item => (division === 'all' || item.division === division) &&
      (conference === 'all' || (item.conference || '') === conference))
    .sort((a,b) => (DIVISION_ORDER[a.division] || 99) - (DIVISION_ORDER[b.division] || 99) ||
      (CONFERENCE_ORDER[a.conference] || 0) - (CONFERENCE_ORDER[b.conference] || 0))
    .map(item => {
      const names = new Map(item.members.map(member => [member.id, member.name]));
      const rows = (Array.isArray(item.standings) ? item.standings : []).map(row => ({
        id:row.id,
        name:String(row.name || names.get(row.id) || row.id || 'Club inconnu'),
        played:Number(row.played) || 0,
        wins:Number(row.wins) || 0,
        draws:Number(row.draws) || 0,
        losses:Number(row.losses) || 0,
        goalsFor:Number(row.goalsFor) || 0,
        goalsAgainst:Number(row.goalsAgainst) || 0,
        points:Number(row.points) || 0
      })).sort((a,b) => b.points-a.points ||
        (b.goalsFor-b.goalsAgainst)-(a.goalsFor-a.goalsAgainst) ||
        b.goalsFor-a.goalsFor || b.wins-a.wins ||
        normalize(a.name).localeCompare(normalize(b.name)) || String(a.id).localeCompare(String(b.id)));
      return {
        id:item.id,
        division:item.division,
        conference:item.conference || null,
        name:item.name,
        matchFormat:item.matchFormat,
        members:item.members.length,
        completedFixtures:(item.fixtures || []).filter(fixture => fixture.status === 'completed').length,
        totalFixtures:item.fixtures.length,
        rows:rows.map((row,index) => ({ ...row, position:index+1, goalDifference:row.goalsFor-row.goalsAgainst }))
      };
    });
  return {
    ok:true,
    seasonId:String(snapshot.season?.id || ''),
    clubCount:allIds.length,
    groupCount:groups.length,
    completedFixtures:groups.reduce((sum,group)=>sum+group.completedFixtures,0),
    groups
  };
}
