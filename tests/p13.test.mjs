import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerProfileStore } from '../src/player-profile.js';
import { ClubManager } from '../src/club-manager.js';
import { buildLocalLeagueSchedule } from '../src/local-league-schedule.js';

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('P13: identité et apparence du joueur sont modifiables et sauvegardées localement', () => {
  const storage = memoryStorage();
  const profile = new PlayerProfileStore(storage, 'p13-test');
  profile.updateIdentity({ displayName: 'Rova', number: 27, role: 'FWD', preferredFoot: 'left' });
  profile.updateAppearance({ kit: 'violet', skinTone: 'dark', hairStyle: 'curly', hairColor: 'brown' });
  const reloaded = new PlayerProfileStore(storage, 'p13-test');
  assert.equal(reloaded.profile.identity.displayName, 'Rova');
  assert.equal(reloaded.profile.identity.number, 27);
  assert.equal(reloaded.profile.identity.role, 'FWD');
  assert.equal(reloaded.profile.identity.preferredFoot, 'left');
  assert.equal(reloaded.profile.appearance.kit, 'violet');
  assert.equal(reloaded.profile.appearance.skinTone, 'dark');
  assert.equal(reloaded.profile.appearance.hairStyle, 'curly');
  assert.equal(reloaded.profile.appearance.hairColor, 'brown');
});

test('P13: une reprise de club ouvert est autorisée une seule fois par joueur', () => {
  const clubs = new ClubManager();
  const first = clubs.takeOver('mahajanga-city', 'local-player');
  assert.equal(first.ok, true);
  assert.equal(first.club.control, 'player');
  assert.equal(clubs.takeOver('fianarantsoa-athletic', 'local-player').reason, 'manager-already-has-club');
  assert.equal(clubs.takeOver('antananarivo-fc', 'another-player').reason, 'club-not-available');
});

test('P27: le calendrier local complet conserve les 1 892 matchs des neuf ligues', () => {
  const storage = memoryStorage();
  const clubs = new ClubManager(undefined, storage, 'p27-calendar');
  const schedule = buildLocalLeagueSchedule(clubs.listClubs(), { seasonId: 'p27-local-season', startAt: 1767225600000 });
  assert.equal(schedule.groups.length, 9);
  assert.equal(schedule.fixtures.length, 1892);
  assert.ok(schedule.fixtures.length > 500);
  assert.ok(schedule.fixtures.every(fixture => fixture.type === 'league' && fixture.competitionId && fixture.division && fixture.round));
  clubs.fixtures = schedule.fixtures.map(fixture => ({ ...fixture, status: 'scheduled', result: null }));
  assert.equal(clubs.saveSeason(), true);
  const restored = new ClubManager(undefined, storage, 'p27-calendar');
  assert.equal(restored.fixtures.length, 1892);
  const first = restored.fixtures[0];
  const duplicate = restored.createFixture({ id: first.id, homeClubId: first.homeClubId, awayClubId: first.awayClubId, scheduledAt: first.scheduledAt });
  assert.equal(duplicate.reason, 'duplicate-fixture');
});

test('P13: le match amical démarre automatiquement sans sélection manuelle', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(source, /data-action="choose-match"/);
  assert.match(source, /await startMatch\(null\)/);
  assert.doesNotMatch(source, /data-action="show-lineup"/);
  assert.doesNotMatch(source, /Modifier les équipes/);
  assert.match(source, /new Game\(container/);
});

test('P13: les écrans profil, clubs et compétitions sont intégrés au menu', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(source, /page === 'player'/);
  assert.match(source, /id="profile-editor"/);
  assert.match(source, /page === 'clubs'/);
  assert.match(source, /page === 'competitions'/);
  assert.match(source, /data-action="create-schedule"/);
});
