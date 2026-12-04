import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { LocalPlayerBackup, LOCAL_PLAYER_BACKUP_KEYS } from '../src/local-player-backup.js';

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    values
  };
}
const profile = { identity: { displayName: 'Joueur' }, progression: { level: 4, coins: 600 } };
const career = { wallet: 750, history: [{ type: 'signing' }] };
const season = { totals: { matches: 2 }, matches: [{ result: 'win' }] };
const seed = () => ({
  [LOCAL_PLAYER_BACKUP_KEYS.profile]: JSON.stringify(profile),
  [LOCAL_PLAYER_BACKUP_KEYS.career]: JSON.stringify(career),
  [LOCAL_PLAYER_BACKUP_KEYS.season]: JSON.stringify(season)
});
const make = storage => new LocalPlayerBackup({ storage, cryptoImpl: webcrypto });

test('P27 sauvegarde locale : exporte les trois blocs joueur avec empreinte SHA-256', async () => {
  const backup = await make(memoryStorage(seed())).export();
  assert.equal(backup.format, 'football-rp-player-backup');
  assert.equal(backup.version, 1);
  assert.match(backup.checksum, /^[a-f0-9]{64}$/);
  assert.deepEqual((await make(memoryStorage()).verify(backup)).files, ['profile', 'career', 'season']);
});

test('P27 sauvegarde locale : restaure profil, carrière et saison sur un autre appareil', async () => {
  const backup = await make(memoryStorage(seed())).export();
  const target = memoryStorage({
    [LOCAL_PLAYER_BACKUP_KEYS.profile]: JSON.stringify({ ...profile, identity: { displayName: 'Ancien profil' } }),
    [LOCAL_PLAYER_BACKUP_KEYS.career]: JSON.stringify({ wallet: 1, history: [] })
  });
  const result = await make(target).restore(backup);
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(target.getItem(LOCAL_PLAYER_BACKUP_KEYS.profile)), profile);
  assert.deepEqual(JSON.parse(target.getItem(LOCAL_PLAYER_BACKUP_KEYS.career)), career);
  assert.deepEqual(JSON.parse(target.getItem(LOCAL_PLAYER_BACKUP_KEYS.season)), season);
  assert.deepEqual(JSON.parse(target.getItem(LOCAL_PLAYER_BACKUP_KEYS.profile + '.backup')), profile);
  assert.deepEqual(JSON.parse(target.getItem(LOCAL_PLAYER_BACKUP_KEYS.career + '.backup')), career);
});

test('P27 sauvegarde locale : refuse une archive modifiée avant toute écriture', async () => {
  const backup = await make(memoryStorage(seed())).export();
  backup.files.profile = JSON.stringify({ ...profile, progression: { level: 99 } });
  const target = memoryStorage(seed());
  await assert.rejects(make(target).restore(backup), /BACKUP_CHECKSUM_INVALID/);
  assert.deepEqual(JSON.parse(target.getItem(LOCAL_PLAYER_BACKUP_KEYS.profile)), profile);
});

test('P27 sauvegarde locale : refuse les fichiers inconnus et les structures invalides', async () => {
  const backup = await make(memoryStorage(seed())).export();
  backup.files.credentials = JSON.stringify({ password: 'secret' });
  assert.equal((await make(memoryStorage()).verify(backup)).reason, 'BACKUP_CONTENT_INVALID');
  const invalid = await make(memoryStorage(seed())).export();
  invalid.files.career = JSON.stringify({ wallet: 'bad', history: [] });
  assert.equal((await make(memoryStorage()).verify(invalid)).reason, 'BACKUP_FILE_INVALID:career');
});

test('P27 sauvegarde locale : restaure les anciennes valeurs si le stockage échoue en cours', async () => {
  const backup = await make(memoryStorage(seed())).export();
  const original = memoryStorage(seed());
  const set = original.setItem.bind(original);
  let writes = 0;
  original.setItem = (key, value) => { writes++; if (writes === 2) throw new Error('QUOTA'); set(key, value); };
  await assert.rejects(make(original).restore(backup), /LOCAL_BACKUP_RESTORE_FAILED/);
  assert.deepEqual(JSON.parse(original.getItem(LOCAL_PLAYER_BACKUP_KEYS.profile)), profile);
  assert.deepEqual(JSON.parse(original.getItem(LOCAL_PLAYER_BACKUP_KEYS.career)), career);
});

test('P27 sauvegarde locale : récupère une source principale corrompue depuis sa copie de secours', async () => {
  const storage = memoryStorage({
    [LOCAL_PLAYER_BACKUP_KEYS.profile]: '{broken',
    [LOCAL_PLAYER_BACKUP_KEYS.profile + '.backup']: JSON.stringify(profile)
  });
  const backup = await make(storage).export();
  assert.deepEqual(JSON.parse(backup.files.profile), profile);
});

test('P27 sauvegarde locale : ne crée pas de fichier vide et refuse une source corrompue sans secours', async () => {
  await assert.rejects(make(memoryStorage()).export(), /LOCAL_BACKUP_NO_PLAYER_DATA/);
  const storage = memoryStorage({ [LOCAL_PLAYER_BACKUP_KEYS.profile]: '{broken' });
  await assert.rejects(make(storage).export(), /LOCAL_BACKUP_SOURCE_CORRUPT:profile/);
});

test('P27 sauvegarde locale : inclut aussi identité FRP, clubs, finances et paramètres', async () => {
  const extended = {
    ...seed(),
    [LOCAL_PLAYER_BACKUP_KEYS.localIdentity]: JSON.stringify({ version: 1, profile: { id: 'FRP-123456', displayName: 'Joueur local' } }),
    [LOCAL_PLAYER_BACKUP_KEYS.clubSeason]: JSON.stringify({ version: 8, clubs: [{ id: 'club-a' }], fixtures: [] }),
    [LOCAL_PLAYER_BACKUP_KEYS.coc]: JSON.stringify({ type: 'cup', name: 'CUP OF CHAMPION (COC)', members: Array.from({ length: 156 }, (_, index) => ({ id: `club-${index}` })), groups: Array.from({ length: 26 }, (_, index) => ({ id: String(index) })), fixtures: [] }),
    [LOCAL_PLAYER_BACKUP_KEYS.finance]: JSON.stringify({ version: 1, accounts: [{ clubId: 'club-a' }] }),
    [LOCAL_PLAYER_BACKUP_KEYS.preferences]: JSON.stringify({ cameraMode: 'broadcast', quality: 'low' })
  };
  const source = make(memoryStorage(extended));
  const backup = await source.export();
  const target = memoryStorage();
  await make(target).restore(backup);
  for (const key of Object.values(LOCAL_PLAYER_BACKUP_KEYS)) {
    assert.equal(target.getItem(key), extended[key]);
  }
});
