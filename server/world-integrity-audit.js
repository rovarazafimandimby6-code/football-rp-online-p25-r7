const asList = value => value instanceof Map ? [...value.values()] : Array.isArray(value) ? value : [];
const safeText = value => typeof value === 'string' && value.length > 0;
const validScore = value => Number.isSafeInteger(value) && value >= 0 && value <= 99;

/** Read-only consistency audit across the persistent P27 world stores. */
export function auditP27World({
  clubs = [], competitionClubs = [], transferState = null, systemTransferState = null, financeAccounts = [], financeJournal = null, competitionState = null, resultArchive = [],
  expectedClubCount = 156, playerCareerState = null, accountState = null,
  profileState = null, progressionState = null
} = {}) {
  const errors = [], warnings = [];
  const catalogue = asList(clubs);
  const clubById = new Map();
  const rosterIds = new Set();
  const activeSystemContractIds = new Map();
  const rosterPlayersById = new Map();
  let rosterPlayers = 0, humanPlayers = 0, systemPlayers = 0;
  for (const club of catalogue) {
    if (!safeText(club?.id)) { errors.push({ code:'CLUB_ID_MISSING' }); continue; }
    if (clubById.has(club.id)) errors.push({ code:'CLUB_ID_DUPLICATE', clubId:club.id });
    clubById.set(club.id, club);
    const numbers = new Set();
    const roster = Array.isArray(club.roster) ? club.roster : [];
    if (roster.length > Number(club.capacity || 12)) errors.push({ code:'ROSTER_CAPACITY_EXCEEDED', clubId:club.id, count:roster.length, capacity:club.capacity });
    for (const player of roster) {
      rosterPlayers++;
      if (!safeText(player?.id)) errors.push({ code:'PLAYER_ID_MISSING', clubId:club.id });
      else if (rosterIds.has(player.id)) errors.push({ code:'PLAYER_REGISTERED_MULTIPLE_TIMES', playerId:player.id });
      else {
        rosterIds.add(player.id);
        if (!rosterPlayersById.has(player.id)) rosterPlayersById.set(player.id, []);
        rosterPlayersById.get(player.id).push({ clubId:club.id, player });
      }
      if (Number.isInteger(player?.number)) {
        if (numbers.has(player.number)) errors.push({ code:'SHIRT_NUMBER_DUPLICATE', clubId:club.id, number:player.number });
        numbers.add(player.number);
      }
      if (player?.playerType === 'human') humanPlayers++; else systemPlayers++;
      if (player?.contract?.status === 'active' && player.contract.clubId !== club.id) {
        errors.push({ code:'ROSTER_CONTRACT_CLUB_MISMATCH', clubId:club.id, playerId:player.id, contractClubId:player.contract.clubId });
      }
      if (player?.playerType === 'system' && player?.contract?.status === 'active' && player.contract.playerId !== player.id) {
        errors.push({ code:'SYSTEM_CONTRACT_PLAYER_MISMATCH', clubId:club.id, playerId:player.id });
      }
      if (player?.playerType === 'system' && player?.contract?.status === 'active' && player.contract.type === 'system-roster') {
        const contractId = player.contract.id;
        if (!safeText(contractId)) {
          errors.push({ code:'SYSTEM_CONTRACT_ID_MISSING', clubId:club.id, playerId:player.id });
        } else if (activeSystemContractIds.has(contractId)) {
          const previous = activeSystemContractIds.get(contractId);
          errors.push({ code:'SYSTEM_CONTRACT_ID_DUPLICATE', contractId, playerId:player.id, previousPlayerId:previous.playerId, clubId:club.id, previousClubId:previous.clubId });
        } else {
          activeSystemContractIds.set(contractId, { playerId:player.id, clubId:club.id });
        }
      }
      if (player?.playerType === 'system' && player?.contract?.status === 'active') {
        const contract = player.contract;
        const expiry = Date.parse(contract.expiresAt || '');
        if (contract.expiresAt && !Number.isFinite(expiry))
          errors.push({ code:'SYSTEM_CONTRACT_EXPIRY_INVALID', clubId:club.id, playerId:player.id });
        else if (Number.isFinite(expiry) && expiry <= Date.now())
          errors.push({ code:'SYSTEM_CONTRACT_EXPIRED_STILL_REGISTERED', clubId:club.id, playerId:player.id, expiresAt:contract.expiresAt });
        const wage = contract.weeklyWage ?? contract.salary;
        if (wage !== undefined && (!Number.isSafeInteger(wage) || wage <= 0 ||
            (contract.salary !== undefined && contract.salary !== wage) ||
            (contract.weeklyWage !== undefined && contract.weeklyWage !== wage)))
          errors.push({ code:'SYSTEM_CONTRACT_WAGE_INVALID', clubId:club.id, playerId:player.id });
        if (contract.clubJoinedAt !== undefined) {
          const joinedAt = Date.parse(contract.clubJoinedAt || '');
          const transferredAt = contract.transferredAt === undefined ? null : Date.parse(contract.transferredAt || '');
          if (!Number.isFinite(joinedAt) || joinedAt < 0)
            errors.push({ code:'SYSTEM_CONTRACT_CLUB_JOIN_DATE_INVALID', clubId:club.id, playerId:player.id });
          else if (contract.transferredAt !== undefined && (!Number.isFinite(transferredAt) || transferredAt !== joinedAt))
            errors.push({ code:'SYSTEM_CONTRACT_TRANSFER_DATE_MISMATCH', clubId:club.id, playerId:player.id });
        }
        const hasTerm = contract.durationWeeks !== undefined || contract.expiresAt !== undefined;
        if (hasTerm) {
          const signedAt = Date.parse(contract.signedAt || '');
          if (!Number.isFinite(signedAt) || !Number.isInteger(contract.durationWeeks) ||
              contract.durationWeeks < 4 || contract.durationWeeks > 104 || !Number.isFinite(expiry))
            errors.push({ code:'SYSTEM_CONTRACT_TERM_INVALID', clubId:club.id, playerId:player.id });
          else if (!Array.isArray(contract.termHistory) || contract.termHistory.length === 0) {
            const expectedExpiry = signedAt + contract.durationWeeks * 7 * 86400000;
            if (expiry !== expectedExpiry)
              errors.push({ code:'SYSTEM_CONTRACT_TERM_EXPIRY_MISMATCH', clubId:club.id, playerId:player.id });
            if ((contract.renewalCount || 0) !== 0)
              errors.push({ code:'SYSTEM_CONTRACT_RENEWAL_HISTORY_MISSING', clubId:club.id, playerId:player.id });
          }
        }
        if (Array.isArray(contract.termHistory)) {
          const history = contract.termHistory;
          if (!Number.isSafeInteger(contract.renewalCount) || contract.renewalCount < history.length ||
              history.length > 20)
            errors.push({ code:'SYSTEM_CONTRACT_RENEWAL_COUNT_INVALID', clubId:club.id, playerId:player.id });
          let previousRenewalExpiry = null;
          let historyInvalid = false;
          for (const item of history) {
            const previousExpiry = Date.parse(item?.previousExpiresAt || '');
            const renewedAt = Date.parse(item?.renewedAt || '');
            const duration = item?.durationWeeks;
            const nextExpiry = Math.max(previousExpiry, renewedAt) + Number(duration) * 7 * 86400000;
            if (!Number.isFinite(previousExpiry) || !Number.isFinite(renewedAt) ||
                !Number.isInteger(duration) || duration < 4 || duration > 104 ||
                !Number.isSafeInteger(item?.weeklyWage) || item.weeklyWage <= 0 ||
                !Number.isSafeInteger(nextExpiry) ||
                (previousRenewalExpiry !== null && previousExpiry !== previousRenewalExpiry)) {
              historyInvalid = true;
              break;
            }
            previousRenewalExpiry = nextExpiry;
          }
          const latest = history.at(-1);
          const latestRenewedAt = Date.parse(latest?.renewedAt || '');
          if (historyInvalid || !latest ||
              expiry !== previousRenewalExpiry || contract.durationWeeks !== latest.durationWeeks ||
              contract.renewedAt !== latest.renewedAt || !Number.isFinite(latestRenewedAt))
            errors.push({ code:'SYSTEM_CONTRACT_RENEWAL_HISTORY_MISMATCH', clubId:club.id, playerId:player.id });
        }
      }
    }
    const humans = roster.filter(player => player?.playerType === 'human').length;
    if (humans > 7) errors.push({ code:'HUMAN_ROSTER_LIMIT_EXCEEDED', clubId:club.id, count:humans });
  }
  const freeAgentArchive = new Map();
  const transferArchives = new Map();
  for (const club of catalogue) {
    for (const entry of Array.isArray(club.releasedPlayers) ? club.releasedPlayers : []) {
      const playerId = entry?.player?.id;
      if (!safeText(playerId)) continue;
      if (entry.player?.playerType === 'system' && entry.player?.contract?.status === 'active' &&
          ['contract-expired','contract-not-renewed'].includes(entry.reason))
        errors.push({ code:'EXPIRED_SYSTEM_PLAYER_ARCHIVE_HAS_ACTIVE_CONTRACT', clubId:club.id, playerId });
      if (entry.reason === 'transferred') {
        const at = Date.parse(entry.releasedAt || '');
        const contract = entry.player?.contract;
        if (!Number.isFinite(at) || !contract || contract.status !== 'active' ||
            contract.clubId !== club.id || (entry.player?.playerType === 'system' && contract.playerId !== playerId)) {
          errors.push({ code:'TRANSFER_ARCHIVE_SNAPSHOT_INVALID', clubId:club.id, playerId });
        }
        if (!transferArchives.has(playerId)) transferArchives.set(playerId, []);
        transferArchives.get(playerId).push({ clubId:club.id, releasedAt:entry.releasedAt || null, at, player:entry.player });
        continue;
      }
      if (rosterIds.has(playerId)) continue;
      if (!freeAgentArchive.has(playerId)) freeAgentArchive.set(playerId, []);
      freeAgentArchive.get(playerId).push({ clubId:club.id, releasedAt:entry.releasedAt || null });
    }
  }
  for (const [playerId, records] of transferArchives) {
    records.sort((left,right) => left.at - right.at || left.clubId.localeCompare(right.clubId));
    const seenMovements = new Set();
    for (let index = 0; index < records.length; index++) {
      const current = records[index];
      const movementKey = `${current.clubId}:${current.releasedAt}`;
      if (seenMovements.has(movementKey))
        errors.push({ code:'TRANSFER_ARCHIVE_DUPLICATE_MOVEMENT', playerId, clubId:current.clubId });
      seenMovements.add(movementKey);
      const next = records[index + 1];
      if (next) {
        if (next.player?.contract?.previousClubId !== current.clubId ||
            next.player?.contract?.transferredAt !== current.releasedAt)
          errors.push({ code:'TRANSFER_ARCHIVE_CHAIN_BROKEN', playerId, fromClubId:current.clubId, toClubId:next.clubId });
      } else {
        const active = rosterPlayersById.get(playerId)?.[0];
        const laterRelease = catalogue.some(club => (club.releasedPlayers || []).some(entry =>
          entry?.player?.id === playerId && entry.reason !== 'transferred' &&
          Date.parse(entry.releasedAt || '') > current.at));
        if (active && (active.clubId === current.clubId ||
            active.player?.contract?.previousClubId !== current.clubId ||
            active.player?.contract?.transferredAt !== current.releasedAt))
          errors.push({ code:'TRANSFER_ARCHIVE_ACTIVE_ROSTER_MISMATCH', playerId, fromClubId:current.clubId, activeClubId:active.clubId });
        if (!active && !laterRelease)
          warnings.push({ code:'TRANSFER_ARCHIVE_DESTINATION_NOT_FOUND', playerId, fromClubId:current.clubId });
      }
    }
  }
  let duplicateFreeAgentSnapshots = 0;
  for (const [playerId, records] of freeAgentArchive) {
    if (records.length > 1) {
      duplicateFreeAgentSnapshots += records.length - 1;
      warnings.push({ code:'FREE_AGENT_ARCHIVE_DUPLICATE_SNAPSHOTS', playerId, snapshots:records.length });
    }
  }

  if (Number.isInteger(expectedClubCount) && catalogue.length !== expectedClubCount) {
    warnings.push({ code:'CLUB_CATALOGUE_SIZE_MISMATCH', expected:expectedClubCount, actual:catalogue.length });
  }

  // Audit the canonical pyramid only when the complete 156-club catalogue is supplied.
  if (expectedClubCount === 156 && catalogue.length === 156) {
    const expectedDivisions = { D1:16, D2:20, D3:24, D4:32, D5:64 };
    const divisionCounts = Object.fromEntries(Object.keys(expectedDivisions).map(id => [id, 0]));
    const conferenceCounts = new Map();
    for (const club of catalogue) {
      if (!Object.hasOwn(expectedDivisions, club.division)) {
        errors.push({ code:'CLUB_DIVISION_INVALID', clubId:club.id, division:club.division || null });
        continue;
      }
      divisionCounts[club.division]++;
      if (['D1','D2','D3'].includes(club.division) && club.conference != null)
        errors.push({ code:'NATIONAL_DIVISION_CONFERENCE_FORBIDDEN', clubId:club.id, division:club.division });
      if (club.division === 'D4' || club.division === 'D5') {
        const allowed = club.division === 'D4' ? ['A','B'] : ['A','B','C','D'];
        if (!allowed.includes(club.conference))
          errors.push({ code:'CLUB_CONFERENCE_INVALID', clubId:club.id, division:club.division, conference:club.conference || null });
        const key = `${club.division}:${club.conference || 'NONE'}`;
        conferenceCounts.set(key, (conferenceCounts.get(key) || 0) + 1);
      }
    }
    for (const [division, expected] of Object.entries(expectedDivisions)) {
      if (divisionCounts[division] !== expected)
        errors.push({ code:'DIVISION_CLUB_COUNT_INVALID', division, expected, actual:divisionCounts[division] });
    }
    for (const division of ['D4','D5']) {
      const groups = division === 'D4' ? ['A','B'] : ['A','B','C','D'];
      for (const conference of groups) {
        const key = `${division}:${conference}`;
        const actual = conferenceCounts.get(key) || 0;
        if (actual !== 16)
          errors.push({ code:'DIVISION_CONFERENCE_CLUB_COUNT_INVALID', division, conference, expected:16, actual });
      }
    }
  }

  const officialCompetitionClubs = asList(competitionClubs);
  if (officialCompetitionClubs.length) {
    const seenCompetitionClubIds = new Set();
    for (const official of officialCompetitionClubs) {
      if (!safeText(official?.id) || seenCompetitionClubIds.has(official.id)) {
        errors.push({ code:'COMPETITION_CLUB_ID_INVALID_OR_DUPLICATE', clubId:official?.id || null });
        continue;
      }
      seenCompetitionClubIds.add(official.id);
      const rosterClub = clubById.get(official.id);
      if (!rosterClub) errors.push({ code:'COMPETITION_CLUB_UNKNOWN', clubId:official.id });
      else if (rosterClub.division !== official.division ||
          (rosterClub.conference || null) !== (official.conference || null))
        errors.push({ code:'CLUB_ASSIGNMENT_CATALOGUE_MISMATCH', clubId:official.id,
          rosterDivision:rosterClub.division, competitionDivision:official.division,
          rosterConference:rosterClub.conference || null, competitionConference:official.conference || null });
    }
    if (officialCompetitionClubs.length !== catalogue.length)
      errors.push({ code:'COMPETITION_CLUB_CATALOGUE_SIZE_MISMATCH', expected:catalogue.length, actual:officialCompetitionClubs.length });
    for (const club of catalogue) if (!seenCompetitionClubIds.has(club.id))
      errors.push({ code:'COMPETITION_CLUB_ASSIGNMENT_MISSING', clubId:club.id });
  }

  const transferClubs = Array.isArray(transferState?.clubs) ? transferState.clubs : [];
  const transferClubIds = new Set();
  for (const club of transferClubs) {
    if (!safeText(club?.id) || transferClubIds.has(club.id)) {
      errors.push({ code:'TRANSFER_CLUB_ID_INVALID_OR_DUPLICATE', clubId:club?.id || null });
      continue;
    }
    transferClubIds.add(club.id);
    if (!clubById.has(club.id)) errors.push({ code:'TRANSFER_CLUB_UNKNOWN', clubId:club.id });
    if (!Number.isSafeInteger(club.budget) || club.budget < 0 || club.budget > 1_000_000_000)
      errors.push({ code:'TRANSFER_CLUB_BUDGET_INVALID', clubId:club.id, budget:club.budget });
  }
  if (Array.isArray(transferState?.clubs) && transferClubs.length !== catalogue.length) {
    warnings.push({ code:'TRANSFER_BUDGET_CATALOGUE_SIZE_MISMATCH', expected:catalogue.length, actual:transferClubs.length });
  }
  if (transferClubs.length) {
    if (transferClubs.length !== catalogue.length)
      errors.push({ code:'TRANSFER_CLUB_CATALOGUE_SIZE_MISMATCH', expected:catalogue.length, actual:transferClubs.length });
    for (const club of catalogue) if (!transferClubIds.has(club.id))
      errors.push({ code:'TRANSFER_CLUB_MISSING', clubId:club.id });
  }
  if (Array.isArray(transferState?.clubs)) {
    for (const club of catalogue) if (!transferClubIds.has(club.id))
      warnings.push({ code:'TRANSFER_BUDGET_CLUB_MISSING', clubId:club.id });
  }
  const financeAccountList = asList(financeAccounts);
  if (financeAccountList.length !== catalogue.length)
    warnings.push({ code:'FINANCE_ACCOUNT_CATALOGUE_SIZE_MISMATCH', expected:catalogue.length, actual:financeAccountList.length });
  const financeClubIdsPresent = new Set(financeAccountList.map(account => account?.clubId).filter(safeText));
  for (const club of catalogue) if (!financeClubIdsPresent.has(club.id))
    warnings.push({ code:'FINANCE_ACCOUNT_CLUB_MISSING', clubId:club.id });

  const accounts = Array.isArray(accountState?.accounts) ? accountState.accounts : [];
  const accountRecordIds = new Set();
  const usernames = new Set();
  for (const account of accounts) {
    if (!safeText(account?.id) || accountRecordIds.has(account.id))
      errors.push({ code:'ACCOUNT_ID_INVALID_OR_DUPLICATE', accountId:account?.id || null });
    if (safeText(account?.id)) accountRecordIds.add(account.id);
    const username = typeof account?.username === 'string' ? account.username.toLowerCase() : '';
    if (!username || usernames.has(username))
      errors.push({ code:'ACCOUNT_USERNAME_INVALID_OR_DUPLICATE', accountId:account?.id || null });
    if (username) usernames.add(username);
    if (typeof account?.passwordHash !== 'string' || !/^[a-f0-9]{128}$/i.test(account.passwordHash) ||
        typeof account?.passwordSalt !== 'string' || !/^[a-f0-9]{32}$/i.test(account.passwordSalt))
      errors.push({ code:'ACCOUNT_PASSWORD_CREDENTIAL_INVALID', accountId:account?.id || null });
  }
  const accountSessions = Array.isArray(accountState?.sessions) ? accountState.sessions : [];
  const sessionHashes = new Set();
  for (const session of accountSessions) {
    if (!safeText(session?.tokenHash) || !/^[a-f0-9]{64}$/i.test(session.tokenHash) ||
        sessionHashes.has(session.tokenHash) || !accountRecordIds.has(session.accountId) ||
        !Number.isFinite(session.expiresAt))
      errors.push({ code:'ACCOUNT_SESSION_INVALID_OR_ORPHANED', accountId:session?.accountId || null });
    if (safeText(session?.tokenHash)) sessionHashes.add(session.tokenHash);
  }

  const profileRows = Array.isArray(profileState?.profiles) ? profileState.profiles : [];
  const profileAccounts = new Set();
  for (const row of profileRows) {
    if (!safeText(row?.accountId) || profileAccounts.has(row.accountId))
      errors.push({ code:'PLAYER_PROFILE_ACCOUNT_INVALID_OR_DUPLICATE', accountId:row?.accountId || null });
    if (safeText(row?.accountId)) profileAccounts.add(row.accountId);
    if (Array.isArray(accountState?.accounts) && !accountRecordIds.has(row?.accountId))
      errors.push({ code:'PLAYER_PROFILE_ACCOUNT_UNKNOWN', accountId:row?.accountId || null });
    if (!row?.profile || row.profile.schemaVersion !== 1 ||
        !safeText(row.profile.identity?.displayName) ||
        !['GK','DEF','MID','FWD'].includes(row.profile.identity?.role) ||
        !Number.isInteger(row.profile.identity?.number) || row.profile.identity.number < 1 || row.profile.identity.number > 99)
      errors.push({ code:'PLAYER_PROFILE_SCHEMA_INVALID', accountId:row?.accountId || null });
  }

  const progressionRows = Array.isArray(progressionState?.players) ? progressionState.players : [];
  const progressionAccounts = new Set();
  for (const row of progressionRows) {
    const p = row?.progression;
    if (!safeText(row?.accountId) || progressionAccounts.has(row.accountId))
      errors.push({ code:'PLAYER_PROGRESSION_ACCOUNT_INVALID_OR_DUPLICATE', accountId:row?.accountId || null });
    if (safeText(row?.accountId)) progressionAccounts.add(row.accountId);
    if (Array.isArray(accountState?.accounts) && !accountRecordIds.has(row?.accountId))
      errors.push({ code:'PLAYER_PROGRESSION_ACCOUNT_UNKNOWN', accountId:row?.accountId || null });
    const attributes = p?.attributes;
    const attributeKeys = ['pace','shooting','passing','defense','stamina','control'];
    if (!p || !Number.isInteger(p.level) || p.level < 1 || p.level > 99 ||
        !Number.isSafeInteger(p.experience) || p.experience < 0 ||
        !Number.isSafeInteger(p.coins) || p.coins < 0 ||
        !Number.isSafeInteger(p.trainingPoints) || p.trainingPoints < 0 ||
        !attributes || attributeKeys.some(key => !Number.isInteger(attributes[key]) || attributes[key] < 1 || attributes[key] > 99) ||
        !Array.isArray(p.processedMatchIds) ||
        new Set(p.processedMatchIds).size !== p.processedMatchIds.length ||
        p.processedMatchIds.some(id => !safeText(id)))
      errors.push({ code:'PLAYER_PROGRESSION_STATE_INVALID', accountId:row?.accountId || null });
  }

  const careers = Array.isArray(transferState?.careers) ? transferState.careers : [];
  const accountIds = new Set();
  const careerPlayerIds = new Set();
  for (const career of careers) {
    if (!safeText(career?.accountId)) { errors.push({ code:'CAREER_ACCOUNT_ID_MISSING' }); continue; }
    if (accountIds.has(career.accountId)) errors.push({ code:'CAREER_ACCOUNT_DUPLICATE', accountId:career.accountId });
    accountIds.add(career.accountId);
    if (career.playerId) {
      if (careerPlayerIds.has(career.playerId)) errors.push({ code:'CAREER_PLAYER_DUPLICATE', playerId:career.playerId });
      careerPlayerIds.add(career.playerId);
    }
    const active = career.contract?.status === 'active';
    const careerEvents = Array.isArray(career.history) ? career.history : [];
    let previousMovement = null;
    let previousEventAt = -Infinity;
    for (const event of careerEvents) {
      const at = typeof event?.at === 'number' ? event.at : Date.parse(event?.at || '');
      if (!Number.isFinite(at) || at < previousEventAt)
        errors.push({ code:'CAREER_EVENT_CHRONOLOGY_INVALID', accountId:career.accountId, eventId:event?.id || null });
      else previousEventAt = at;
      if (['transfer','loan','loan-return'].includes(event?.type)) {
        if (!safeText(event.fromClubId) || !safeText(event.toClubId) ||
            event.fromClubId === event.toClubId || !clubById.has(event.fromClubId) || !clubById.has(event.toClubId)) {
          errors.push({ code:'CAREER_MOVEMENT_EVENT_INVALID', accountId:career.accountId, eventId:event?.id || null });
        }
        if (previousMovement && previousMovement.toClubId !== event.fromClubId)
          errors.push({ code:'CAREER_MOVEMENT_CHAIN_BROKEN', accountId:career.accountId, eventId:event?.id || null,
            expectedFromClubId:previousMovement.toClubId, actualFromClubId:event.fromClubId || null });
        previousMovement = event;
      }
    }
    if (career.playerId) {
      const memberships = rosterPlayersById.get(career.playerId) || [];
      if (active && memberships.length === 0) {
        const detail = { accountId:career.accountId, playerId:career.playerId, clubId:career.clubId || null };
        if (!safeText(career.contract?.playerId)) {
          warnings.push({ code:'CAREER_PLAYER_NOT_IN_ROSTER', ...detail });
        } else {
          const pendingUpsert = asList(transferState?.rosterSync).some(entry =>
            entry?.playerId === career.playerId && entry?.action === 'upsert' && entry?.status === 'pending' &&
            entry?.clubId === career.clubId && entry?.contract?.status === 'active');
          if (pendingUpsert) warnings.push({ code:'CAREER_PLAYER_ROSTER_SYNC_PENDING', ...detail });
          else errors.push({ code:'CAREER_ACTIVE_PLAYER_ORPHANED', ...detail });
        }
      } else if (active && memberships.length > 1) {
        errors.push({ code:'CAREER_PLAYER_ROSTER_DUPLICATE', accountId:career.accountId, playerId:career.playerId, count:memberships.length });
      } else if (active && memberships.length === 1) {
        const membership = memberships[0];
        if (membership.clubId !== career.clubId) errors.push({ code:'CAREER_ROSTER_CLUB_MISMATCH', accountId:career.accountId, playerId:career.playerId, careerClubId:career.clubId, rosterClubId:membership.clubId });
        if (membership.player?.playerType !== 'human') errors.push({ code:'CAREER_ROSTER_TYPE_MISMATCH', accountId:career.accountId, playerId:career.playerId, rosterPlayerType:membership.player?.playerType || null });
        const rosterContract = membership.player?.contract;
        if (rosterContract?.status === 'active') {
          if (rosterContract.clubId && rosterContract.clubId !== career.clubId)
            errors.push({ code:'CAREER_ROSTER_CONTRACT_CLUB_MISMATCH', accountId:career.accountId, playerId:career.playerId, careerClubId:career.clubId, rosterContractClubId:rosterContract.clubId });
          if (rosterContract.playerId && rosterContract.playerId !== career.playerId)
            errors.push({ code:'CAREER_ROSTER_CONTRACT_PLAYER_MISMATCH', accountId:career.accountId, playerId:career.playerId, rosterContractPlayerId:rosterContract.playerId });
          const rosterSalary = rosterContract.salary ?? rosterContract.weeklyWage;
          if (rosterSalary !== undefined && rosterSalary !== career.contract.salary)
            errors.push({ code:'CAREER_ROSTER_CONTRACT_SALARY_MISMATCH', accountId:career.accountId, playerId:career.playerId, careerSalary:career.contract.salary, rosterSalary });
          if (rosterContract.expiresAt && Date.parse(rosterContract.expiresAt) !== Date.parse(career.contract.expiresAt))
            errors.push({ code:'CAREER_ROSTER_CONTRACT_EXPIRY_MISMATCH', accountId:career.accountId, playerId:career.playerId });
        }
      } else if (!active && memberships.some(item => item.player?.playerType === 'human')) {
        warnings.push({ code:'INACTIVE_CAREER_PLAYER_STILL_REGISTERED', accountId:career.accountId, playerId:career.playerId, rosterClubIds:memberships.map(item => item.clubId) });
      }
    }
    if (active && (!career.clubId || career.clubId !== career.contract.clubId)) {
      errors.push({ code:'CAREER_CONTRACT_LINK_MISMATCH', accountId:career.accountId, clubId:career.clubId, contractClubId:career.contract.clubId });
    }
    if (active && !clubById.has(career.clubId)) errors.push({ code:'CAREER_REFERENCES_UNKNOWN_CLUB', accountId:career.accountId, clubId:career.clubId });
    if (active && career.contract.playerId && career.playerId && career.contract.playerId !== career.playerId) errors.push({ code:'CAREER_CONTRACT_PLAYER_MISMATCH', accountId:career.accountId, playerId:career.playerId, contractPlayerId:career.contract.playerId });
    if (active && career.contract.loan?.status === 'active') {
      const loan = career.contract.loan;
      const parent = loan.parentContract;
      if (!clubById.has(loan.parentClubId) || loan.parentClubId === career.clubId ||
          !parent || parent.status !== 'active' || parent.clubId !== loan.parentClubId ||
          !Number.isFinite(Date.parse(loan.startedAt)) || !Number.isFinite(Date.parse(loan.expiresAt)) || !Number.isFinite(Date.parse(parent.expiresAt)) ||
          Date.parse(loan.expiresAt) <= Date.parse(loan.startedAt) ||
          Date.parse(loan.expiresAt) > Date.parse(parent.expiresAt))
        errors.push({ code:'CAREER_LOAN_TERMS_INVALID', accountId:career.accountId, playerId:career.playerId });
      const membership = (rosterPlayersById.get(career.playerId) || [])[0];
      if (membership && (membership.clubId !== career.clubId ||
          membership.player?.contract?.loan?.status !== 'active' ||
          membership.player.contract.loan.parentClubId !== loan.parentClubId ||
          Date.parse(membership.player.contract.loan.expiresAt) !== Date.parse(loan.expiresAt)))
        errors.push({ code:'CAREER_LOAN_ROSTER_MISMATCH', accountId:career.accountId, playerId:career.playerId });
    }
    if (active && (!Number.isSafeInteger(career.contract.salary) || career.contract.salary < 0))
      errors.push({ code:'CAREER_CONTRACT_SALARY_INVALID', accountId:career.accountId });
    if (active && (!Number.isFinite(Date.parse(career.contract.signedAt)) ||
        !Number.isFinite(Date.parse(career.contract.expiresAt)) ||
        Date.parse(career.contract.expiresAt) <= Date.parse(career.contract.signedAt)))
      errors.push({ code:'CAREER_CONTRACT_DATES_INVALID', accountId:career.accountId });
  }

  const rosterSyncEntries = Array.isArray(transferState?.rosterSync) ? transferState.rosterSync : [];
  const rosterSyncIds = new Set();
  const rosterSyncEventIds = new Set();
  const careerByPlayerId = new Map(careers.filter(career => safeText(career?.playerId)).map(career => [career.playerId,career]));
  const transferEventsForRoster = new Map(asList(transferState?.events).filter(event => safeText(event?.id)).map(event => [event.id,event]));
  const transferEventIdsForRoster = new Set(transferEventsForRoster.keys());
  let pendingRosterSync = 0, completedRosterSync = 0;
  for (const entry of rosterSyncEntries) {
    if (!safeText(entry?.id) || rosterSyncIds.has(entry.id))
      errors.push({ code:'ROSTER_SYNC_ID_INVALID_OR_DUPLICATE', syncId:entry?.id || null });
    rosterSyncIds.add(entry?.id);
    if (!safeText(entry?.playerId) || !entry.playerId.startsWith('human-') ||
        !['upsert','release'].includes(entry?.action) ||
        !['pending','completed'].includes(entry?.status) ||
        !Number.isSafeInteger(entry?.attempts) || entry.attempts < 0 ||
        !Number.isFinite(Date.parse(entry?.createdAt)))
      errors.push({ code:'ROSTER_SYNC_ENTRY_INVALID', syncId:entry?.id || null });
    if (!careerByPlayerId.has(entry?.playerId))
      errors.push({ code:'ROSTER_SYNC_CAREER_LINK_MISSING', syncId:entry?.id || null, playerId:entry?.playerId || null });
    if (entry?.eventId) {
      if (rosterSyncEventIds.has(entry.eventId))
        errors.push({ code:'ROSTER_SYNC_EVENT_DUPLICATE', eventId:entry.eventId });
      rosterSyncEventIds.add(entry.eventId);
      if (!entry.id.endsWith(entry.eventId))
        errors.push({ code:'ROSTER_SYNC_EVENT_LINK_INVALID', syncId:entry.id, eventId:entry.eventId });
      const sourceEvent = transferEventsForRoster.get(entry.eventId);
      if (!sourceEvent && entry.status === 'pending')
        errors.push({ code:'ROSTER_SYNC_EVENT_MISSING', syncId:entry.id, eventId:entry.eventId });
      else if (!sourceEvent && entry.status === 'completed')
        warnings.push({ code:'ROSTER_SYNC_COMPLETED_EVENT_ARCHIVED', syncId:entry.id, eventId:entry.eventId });
      if (sourceEvent) {
        const expectedAction = ['contract-termination','contract-expired'].includes(sourceEvent.type) ? 'release' :
          ['signing','transfer','renewal','loan','loan-return'].includes(sourceEvent.type) ? 'upsert' : null;
        if (sourceEvent.playerId !== entry.playerId)
          errors.push({ code:'ROSTER_SYNC_EVENT_PLAYER_MISMATCH', syncId:entry.id, eventId:entry.eventId });
        if (expectedAction && expectedAction !== entry.action)
          errors.push({ code:'ROSTER_SYNC_EVENT_ACTION_MISMATCH', syncId:entry.id, eventId:entry.eventId, expectedAction, actualAction:entry.action });
        if (sourceEvent.fromClubId !== undefined && (sourceEvent.fromClubId || null) !== (entry.previousClubId || null))
          errors.push({ code:'ROSTER_SYNC_EVENT_SOURCE_CLUB_MISMATCH', syncId:entry.id, eventId:entry.eventId });
        if (sourceEvent.toClubId !== undefined && (sourceEvent.toClubId || null) !== (entry.clubId || null))
          errors.push({ code:'ROSTER_SYNC_EVENT_TARGET_CLUB_MISMATCH', syncId:entry.id, eventId:entry.eventId });
      }
    }
    if (entry?.action === 'upsert' && (!safeText(entry.clubId) || entry.contract?.status !== 'active' ||
        entry.contract?.playerId !== entry.playerId || entry.contract?.clubId !== entry.clubId))
      errors.push({ code:'ROSTER_SYNC_UPSERT_LINK_INVALID', syncId:entry?.id || null });
    if (entry?.action === 'release' && entry.clubId !== null)
      errors.push({ code:'ROSTER_SYNC_RELEASE_LINK_INVALID', syncId:entry?.id || null });
    if (entry?.status === 'completed') {
      completedRosterSync++;
      if (!Number.isFinite(Date.parse(entry?.completedAt)))
        errors.push({ code:'ROSTER_SYNC_COMPLETION_DATE_INVALID', syncId:entry?.id || null });
    }
    if (entry?.status === 'pending') {
      pendingRosterSync++;
      warnings.push({ code:'ROSTER_SYNC_PENDING', syncId:entry.id, playerId:entry.playerId, action:entry.action, attempts:entry.attempts });
    }
  }

  let financeBalanceTotal = 0, financeEntries = 0;
  const financeClubIds = new Set();
  const globalSponsorIds = new Set();
  for (const account of asList(financeAccounts)) {
    if (financeClubIds.has(account?.clubId)) errors.push({ code:'FINANCE_ACCOUNT_DUPLICATE', clubId:account?.clubId });
    financeClubIds.add(account?.clubId);
    if (!clubById.has(account?.clubId)) errors.push({ code:'FINANCE_ACCOUNT_UNKNOWN_CLUB', clubId:account?.clubId });
    const ids = new Set();
    let balance = account?.openingBalance;
    if (!Number.isSafeInteger(balance) || balance < 0) {
      errors.push({ code:'FINANCE_OPENING_BALANCE_INVALID', clubId:account?.clubId });
      continue;
    }
    for (const entry of Array.isArray(account.entries) ? account.entries : []) {
      financeEntries++;
      if (!safeText(entry?.id) || ids.has(entry.id)) errors.push({ code:'FINANCE_ENTRY_ID_INVALID_OR_DUPLICATE', clubId:account.clubId, entryId:entry?.id || null });
      ids.add(entry?.id);
      const validCategories = new Set(['sponsorship','ticketing','matchday','merchandise','transfer-income','transfer-expense','wages','staff','stadium-maintenance','medical','training','travel','competition-prize','loan','other']);
      if (!Number.isSafeInteger(entry?.amount) || entry.amount <= 0 || entry.amount > 1_000_000_000_000 ||
          !['income','expense'].includes(entry.direction) || !validCategories.has(entry.category) ||
          !Number.isSafeInteger(entry.createdAt) || entry.createdAt < 0) {
        errors.push({ code:'FINANCE_ENTRY_INVALID', clubId:account.clubId, entryId:entry?.id || null });
        continue;
      }
      balance += entry.direction === 'income' ? entry.amount : -entry.amount;
    }
    if (!Number.isSafeInteger(balance) || balance < 0 || balance !== account.balance) {
      errors.push({ code:'FINANCE_BALANCE_MISMATCH', clubId:account.clubId, calculated:balance, stored:account.balance });
    } else financeBalanceTotal += balance;
    const entriesById = new Map((Array.isArray(account.entries) ? account.entries : []).filter(entry => safeText(entry?.id)).map(entry => [entry.id,entry]));
    const sponsors = Array.isArray(account.sponsors) ? account.sponsors : [];
    const sponsorIds = new Set();
    for (const sponsor of sponsors) {
      if (!safeText(sponsor?.id) || sponsorIds.has(sponsor.id) || globalSponsorIds.has(sponsor.id))
        errors.push({ code:'SPONSOR_CONTRACT_ID_INVALID_OR_DUPLICATE', clubId:account.clubId, sponsorId:sponsor?.id || null });
      sponsorIds.add(sponsor?.id);
      if (safeText(sponsor?.id)) globalSponsorIds.add(sponsor.id);
      if (sponsor?.contractValue === undefined) continue;
      const value = sponsor.contractValue;
      const activation = Math.floor(value * 0.30);
      const midSeason = Math.floor(value * 0.40);
      const completion = value - activation - midSeason;
      const expectedMilestones = { activation, 'mid-season':midSeason, completion };
      const paid = Array.isArray(sponsor.paidMilestones) ? sponsor.paidMilestones : [];
      const validMilestones = ['activation','mid-season','completion'];
      if (!Number.isSafeInteger(value) || value <= 0 || value > 1_000_000_000_000 ||
          !Number.isSafeInteger(sponsor.durationWeeks) || sponsor.durationWeeks < 1 || sponsor.durationWeeks > 104 ||
          !Number.isSafeInteger(sponsor.signedAt) || sponsor.signedAt < 0 ||
          !sponsor.milestones || validMilestones.some(key => sponsor.milestones[key] !== expectedMilestones[key]) ||
          new Set(paid).size !== paid.length || paid.some(key => !validMilestones.includes(key)) ||
          sponsor.status !== (validMilestones.every(key => paid.includes(key)) ? 'completed' : 'active')) {
        errors.push({ code:'SPONSOR_MILESTONE_CONTRACT_INVALID', clubId:account.clubId, sponsorId:sponsor?.id || null });
        continue;
      }
      for (const milestone of validMilestones) {
        const entryId = 'sponsor-'+sponsor.id+'-'+milestone;
        const entry = entriesById.get(entryId);
        if (paid.includes(milestone) && (expectedMilestones[milestone] > 0 &&
            (!entry || entry.category !== 'sponsorship' || entry.direction !== 'income' ||
             entry.amount !== expectedMilestones[milestone] || entry.referenceId !== sponsor.id)))
          errors.push({ code:'SPONSOR_MILESTONE_LEDGER_MISMATCH', clubId:account.clubId, sponsorId:sponsor.id, milestone });
        if (!paid.includes(milestone) && entry)
          errors.push({ code:'SPONSOR_MILESTONE_UNCHECKPOINTED_ENTRY', clubId:account.clubId, sponsorId:sponsor.id, milestone });
      }
    }
    for (const entry of Array.isArray(account.entries) ? account.entries : []) {
      if (typeof entry?.id === 'string' && entry.id.startsWith('sponsor-bonus-') &&
          (!sponsorIds.has(entry.referenceId) || entry.category !== 'sponsorship' || entry.direction !== 'income'))
        errors.push({ code:'SPONSOR_BONUS_LEDGER_LINK_INVALID', clubId:account.clubId, entryId:entry.id, sponsorId:entry.referenceId || null });
    }
  }

  const transferEvents = Array.isArray(transferState?.events) ? transferState.events : [];
  const transferEventIds = new Set();
  const transferEventById = new Map(transferEvents.filter(event => event?.type === 'transfer' && safeText(event.id)).map(event => [event.id,event]));
  const salaryEventById = new Map(transferEvents.filter(event => event?.type === 'salary-payment' && safeText(event.id)).map(event => [event.id,event]));
  const careerByPlayer = new Map(careers.filter(career => safeText(career?.playerId)).map(career => [career.playerId,career]));

  for (const event of transferEvents) {
    if (!safeText(event?.id) || transferEventIds.has(event.id)) errors.push({ code:'TRANSFER_EVENT_ID_INVALID_OR_DUPLICATE', eventId:event?.id || null });
    transferEventIds.add(event?.id);
    if (event?.type === 'transfer') {
      if (!clubById.has(event.fromClubId) || !clubById.has(event.toClubId) || event.fromClubId === event.toClubId)
        errors.push({ code:'TRANSFER_EVENT_CLUB_LINK_INVALID', eventId:event.id, fromClubId:event.fromClubId || null, toClubId:event.toClubId || null });
      if (!Number.isSafeInteger(event.fee) || event.fee < 0) errors.push({ code:'TRANSFER_EVENT_FEE_INVALID', eventId:event.id });
    }
    if (event?.type === 'salary-payment') {
      if (!safeText(event.playerId) || !careerByPlayer.has(event.playerId))
        errors.push({ code:'SALARY_EVENT_CAREER_LINK_INVALID', eventId:event.id, playerId:event.playerId || null });
      if (!clubById.has(event.clubId))
        errors.push({ code:'SALARY_EVENT_CLUB_LINK_INVALID', eventId:event.id, clubId:event.clubId || null });
      if (!Number.isSafeInteger(event.amount) || event.amount <= 0 ||
          !Number.isSafeInteger(event.periods) || event.periods <= 0 ||
          !Number.isFinite(Number(event.at)))
        errors.push({ code:'SALARY_EVENT_AMOUNT_OR_DATE_INVALID', eventId:event.id });
    }
  }
  const financeEntryById = new Map();
  const financeEntryIds = new Set();
  for (const account of asList(financeAccounts)) {
    for (const entry of Array.isArray(account.entries) ? account.entries : []) {
      if (!safeText(entry?.id)) continue;
      if (financeEntryIds.has(entry.id)) {
        const original = financeEntryById.get(entry.id);
        errors.push({ code:'FINANCE_ENTRY_GLOBAL_ID_DUPLICATE', entryId:entry.id,
          clubId:account?.clubId || null, originalClubId:original?.account?.clubId || null });
        continue;
      }
      financeEntryIds.add(entry.id);
      financeEntryById.set(entry.id, { account, entry });
    }
  }
  const transferJournal = financeJournal && typeof financeJournal === 'object' ? financeJournal : null;
  const journalTransfers = Array.isArray(transferJournal?.transfers) ? transferJournal.transfers : [];
  const journalTransferIds = new Set();
  let pendingTransferSettlements = 0;
  for (const record of journalTransfers) {
    if (!safeText(record?.id) || journalTransferIds.has(record.id)) {
      errors.push({ code:'TRANSFER_FINANCE_JOURNAL_ID_INVALID_OR_DUPLICATE', eventId:record?.id || null });
      continue;
    }
    journalTransferIds.add(record.id);
    const event = transferEventById.get(record.id);
    if (event && (record.fromClubId !== event.fromClubId || record.toClubId !== event.toClubId || record.fee !== event.fee))
      errors.push({ code:'TRANSFER_FINANCE_JOURNAL_EVENT_MISMATCH', eventId:record.id });
    if (!Number.isSafeInteger(record.fee) || record.fee <= 0 ||
        (record.createdAt !== undefined && (!Number.isSafeInteger(record.createdAt) || record.createdAt < 0)) ||
        !clubById.has(record.fromClubId) || !clubById.has(record.toClubId) ||
        record.fromClubId === record.toClubId ||
        typeof record.debitPosted !== 'boolean' || typeof record.creditPosted !== 'boolean' ||
        !['pending','completed'].includes(record.status)) {
      errors.push({ code:'TRANSFER_FINANCE_JOURNAL_RECORD_INVALID', eventId:record.id });
      continue;
    }
    if (event && Number.isSafeInteger(event.at) && record.createdAt !== undefined && record.createdAt !== event.at)
      errors.push({ code:'TRANSFER_FINANCE_JOURNAL_DATE_MISMATCH', eventId:record.id });
    const debit = financeEntryById.get(`transfer-fee-out-${record.id}`);
    const credit = financeEntryById.get(`transfer-fee-in-${record.id}`);
    if (record.debitPosted && (!debit || debit.account.clubId !== record.fromClubId ||
        debit.entry.direction !== 'expense' || debit.entry.category !== 'transfer-expense' || debit.entry.amount !== record.fee))
      errors.push({ code:'TRANSFER_FINANCE_DEBIT_CHECKPOINT_MISMATCH', eventId:record.id });
    if (!record.debitPosted && debit)
      errors.push({ code:'TRANSFER_FINANCE_DEBIT_UNEXPECTED_ENTRY', eventId:record.id });
    if (record.creditPosted && (!credit || credit.account.clubId !== record.toClubId ||
        credit.entry.direction !== 'income' || credit.entry.category !== 'transfer-income' || credit.entry.amount !== record.fee))
      errors.push({ code:'TRANSFER_FINANCE_CREDIT_CHECKPOINT_MISMATCH', eventId:record.id });
    if (!record.creditPosted && credit)
      errors.push({ code:'TRANSFER_FINANCE_CREDIT_UNEXPECTED_ENTRY', eventId:record.id });
    if ((record.status === 'completed') !== (record.debitPosted && record.creditPosted))
      errors.push({ code:'TRANSFER_FINANCE_COMPLETION_INVALID', eventId:record.id });
    if (record.status !== 'completed' || !record.debitPosted || !record.creditPosted) pendingTransferSettlements++;
    if (debit && safeText(debit.entry.referenceId) && debit.entry.referenceId !== record.id)
      errors.push({ code:'TRANSFER_FINANCE_DEBIT_REFERENCE_MISMATCH', eventId:record.id });
    if (credit && safeText(credit.entry.referenceId) && credit.entry.referenceId !== record.id)
      errors.push({ code:'TRANSFER_FINANCE_CREDIT_REFERENCE_MISMATCH', eventId:record.id });
    if (debit && record.createdAt !== undefined && debit.entry.createdAt !== record.createdAt)
      errors.push({ code:'TRANSFER_FINANCE_DEBIT_DATE_MISMATCH', eventId:record.id });
    if (credit && record.createdAt !== undefined && credit.entry.createdAt !== record.createdAt)
      errors.push({ code:'TRANSFER_FINANCE_CREDIT_DATE_MISMATCH', eventId:record.id });
  }
  if (transferJournal) for (const event of transferEvents) {
    if (event?.type !== 'transfer' || !Number.isSafeInteger(event.fee) || event.fee <= 0) continue;
    if (!journalTransferIds.has(event.id)) {
      pendingTransferSettlements++;
      warnings.push({ code:'TRANSFER_FINANCE_JOURNAL_MISSING', eventId:event.id });
    }
  }
  const systemTransfers = Array.isArray(systemTransferState?.transfers) ? systemTransferState.transfers : [];
  const systemTransferIds = new Set();
  let pendingSystemTransfers = 0, completedSystemTransfers = 0;
  if (systemTransferState && (systemTransferState.version !== 1 || !Array.isArray(systemTransferState.transfers)))
    errors.push({ code:'SYSTEM_TRANSFER_OUTBOX_SCHEMA_INVALID' });
  const transfersByPlayer = new Map();
  for (const [index, record] of systemTransfers.entries()) {
    if (safeText(record?.playerId)) {
      if (!transfersByPlayer.has(record.playerId)) transfersByPlayer.set(record.playerId, []);
      transfersByPlayer.get(record.playerId).push({ record, index });
    }
  }
  const latestTransferByPlayer = new Map();
  for (const [playerId, entries] of transfersByPlayer) {
    entries.sort((a,b) => a.record.createdAt - b.record.createdAt || a.index - b.index);
    latestTransferByPlayer.set(playerId, entries[entries.length - 1]?.record || null);
    for (let index=0; index<entries.length; index++) {
      const current = entries[index].record;
      const next = entries[index+1]?.record;
      if (!next) continue;
      if (current.status !== 'completed' || next.fromClubId !== current.toClubId ||
          next.createdAt < current.createdAt) {
        errors.push({ code:'SYSTEM_TRANSFER_CHAIN_INVALID', eventId:current.id || null,
          nextEventId:next.id || null, playerId });
      }
    }
    const pending = entries.filter(item => item.record.status === 'pending');
    if (pending.length > 1)
      errors.push({ code:'SYSTEM_TRANSFER_PLAYER_MULTIPLE_PENDING', playerId, count:pending.length });
  }
  for (const record of systemTransfers) {
    if (!safeText(record?.id) || systemTransferIds.has(record.id)) {
      errors.push({ code:'SYSTEM_TRANSFER_OUTBOX_ID_INVALID_OR_DUPLICATE', eventId:record?.id || null });
      continue;
    }
    systemTransferIds.add(record.id);
    if (!['pending','completed','failed'].includes(record.status) ||
        !safeText(record.playerId) || !Number.isSafeInteger(record.fee) || record.fee <= 0 ||
        !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 ||
        !clubById.has(record.fromClubId) || !clubById.has(record.toClubId) ||
        record.fromClubId === record.toClubId)
      errors.push({ code:'SYSTEM_TRANSFER_OUTBOX_RECORD_INVALID', eventId:record.id });
    if ((record.attempts !== undefined && (!Number.isSafeInteger(record.attempts) || record.attempts < 0 || record.attempts > 1_000_000)) ||
        (record.lastError !== undefined && !(record.lastError === null || typeof record.lastError === 'string')) ||
        (record.lastAttemptAt !== undefined && (!Number.isSafeInteger(record.lastAttemptAt) || record.lastAttemptAt < 0)))
      errors.push({ code:'SYSTEM_TRANSFER_OUTBOX_RETRY_METADATA_INVALID', eventId:record.id });
    if (record.status === 'completed' && (!Number.isSafeInteger(record.completedAt) || record.completedAt < 0))
      errors.push({ code:'SYSTEM_TRANSFER_OUTBOX_COMPLETION_DATE_INVALID', eventId:record.id });
    const memberships = rosterPlayersById.get(record.playerId) || [];
    if (memberships.length !== 1) {
      errors.push({ code:'SYSTEM_TRANSFER_PLAYER_MEMBERSHIP_INVALID', eventId:record.id, playerId:record.playerId, count:memberships.length });
    } else {
      const membership = memberships[0];
      if (membership.player?.playerType !== 'system')
        errors.push({ code:'SYSTEM_TRANSFER_PLAYER_TYPE_INVALID', eventId:record.id, playerId:record.playerId });
      const latest = latestTransferByPlayer.get(record.playerId) === record;
      if (latest && record.status === 'completed' && membership.clubId !== record.toClubId)
        errors.push({ code:'SYSTEM_TRANSFER_COMPLETED_ROSTER_MISMATCH', eventId:record.id, playerId:record.playerId });
      if (latest && record.status === 'completed' && membership.clubId === record.toClubId) {
        const contract = membership.player?.contract;
        if (contract?.status !== 'active' || contract.clubId !== record.toClubId ||
            contract.playerId !== record.playerId || contract.previousClubId !== record.fromClubId ||
            !Number.isFinite(Date.parse(contract.transferredAt || '')))
          errors.push({ code:'SYSTEM_TRANSFER_CONTRACT_LINK_MISMATCH', eventId:record.id, playerId:record.playerId });
      }
      if (latest && record.status === 'pending' && ![record.fromClubId,record.toClubId].includes(membership.clubId))
        errors.push({ code:'SYSTEM_TRANSFER_PENDING_ROSTER_MISMATCH', eventId:record.id, playerId:record.playerId });
      if (latest && record.status === 'pending' && membership.clubId === record.toClubId) {
        const contract = membership.player?.contract;
        if (contract?.clubId !== record.toClubId || contract?.previousClubId !== record.fromClubId ||
            !Number.isFinite(Date.parse(contract.transferredAt || '')))
          errors.push({ code:'SYSTEM_TRANSFER_CONTRACT_LINK_MISMATCH', eventId:record.id, playerId:record.playerId });
      }
    }
    const journalRecord = journalTransfers.find(item => item?.id === record.id);
    if (journalRecord && (journalRecord.fromClubId !== record.toClubId ||
        journalRecord.toClubId !== record.fromClubId || journalRecord.fee !== record.fee))
      errors.push({ code:'SYSTEM_TRANSFER_FINANCE_LINK_MISMATCH', eventId:record.id });
    if (record.status === 'completed') {
      completedSystemTransfers++;
      if (!journalRecord || journalRecord.status !== 'completed' ||
          journalRecord.debitPosted !== true || journalRecord.creditPosted !== true)
        errors.push({ code:'SYSTEM_TRANSFER_FINANCE_NOT_SETTLED', eventId:record.id });
    } else if (record.status === 'pending') pendingSystemTransfers++;
  }

  for (const record of journalTransfers) {
    if (!transferEventById.has(record?.id) && !systemTransferIds.has(record?.id))
      errors.push({ code:'SYSTEM_TRANSFER_FINANCE_OUTBOX_MISSING', eventId:record?.id || null });
  }
  const journalPlayerWages = Array.isArray(transferJournal?.playerWages) ? transferJournal.playerWages : [];
  const journalWageIds = new Set();
  let pendingPlayerWages = 0;
  for (const record of journalPlayerWages) {
    if (!safeText(record?.id) || journalWageIds.has(record.id)) {
      errors.push({ code:'PLAYER_WAGE_JOURNAL_ID_INVALID_OR_DUPLICATE', eventId:record?.id || null });
      continue;
    }
    journalWageIds.add(record.id);
    const event = salaryEventById.get(record.id);
    if (event && (record.clubId !== event.clubId || record.amount !== event.amount))
      errors.push({ code:'PLAYER_WAGE_JOURNAL_EVENT_MISMATCH', eventId:record.id });
    if (!event) errors.push({ code:'PLAYER_WAGE_JOURNAL_EVENT_MISSING', eventId:record.id });
    if (!clubById.has(record.clubId) || !Number.isSafeInteger(record.amount) || record.amount <= 0 ||
        typeof record.posted !== 'boolean')
      errors.push({ code:'PLAYER_WAGE_JOURNAL_RECORD_INVALID', eventId:record.id });
    const expense = financeEntryById.get(`player-wage-${record.id}`);
    if (record.posted && (!expense || expense.account.clubId !== record.clubId ||
        expense.entry.direction !== 'expense' || expense.entry.category !== 'wages' || expense.entry.amount !== record.amount))
      errors.push({ code:'PLAYER_WAGE_CHECKPOINT_MISMATCH', eventId:record.id });
    if (!record.posted) pendingPlayerWages++;
  }
  if (transferJournal) for (const event of transferEvents) {
    if (event?.type !== 'salary-payment' || !Number.isSafeInteger(event.amount) || event.amount <= 0) continue;
    if (!journalWageIds.has(event.id)) {
      pendingPlayerWages++;
      warnings.push({ code:'PLAYER_WAGE_JOURNAL_MISSING', eventId:event.id });
    }
  }
  for (const [entryId, record] of financeEntryById) {
    if (entryId.startsWith('transfer-fee-out-')) {
      const eventId = entryId.slice('transfer-fee-out-'.length);
      if (!journalTransferIds.has(eventId))
        errors.push({ code:'TRANSFER_FINANCE_ORPHAN_DEBIT_ENTRY', eventId });
    } else if (entryId.startsWith('transfer-fee-in-')) {
      const eventId = entryId.slice('transfer-fee-in-'.length);
      if (!journalTransferIds.has(eventId))
        errors.push({ code:'TRANSFER_FINANCE_ORPHAN_CREDIT_ENTRY', eventId });
    } else if (entryId.startsWith('player-wage-')) {
      const eventId = entryId.slice('player-wage-'.length);
      if (!journalWageIds.has(eventId))
        errors.push({ code:'PLAYER_WAGE_ORPHAN_LEDGER_ENTRY', eventId });
    }
  }

  const playerCareers = Array.isArray(playerCareerState?.playerCareers) ? playerCareerState.playerCareers : [];
  const transferCareerByPlayer = new Map(careers.filter(row => safeText(row?.playerId)).map(row => [row.playerId, row]));
  const playerCareerIds = new Set();
  let auditedPlayerCareers = 0;
  for (const playerCareer of playerCareers) {
    if (!safeText(playerCareer?.playerId) || playerCareerIds.has(playerCareer.playerId)) {
      errors.push({ code:'PLAYER_CAREER_ID_INVALID_OR_DUPLICATE', playerId:playerCareer?.playerId || null });
      continue;
    }
    playerCareerIds.add(playerCareer.playerId);
    auditedPlayerCareers++;
    const matches = Array.isArray(playerCareer.matches) ? playerCareer.matches : [];
    const totals = playerCareer.totals;
    if (!totals || !Number.isSafeInteger(totals.matches) || totals.matches < matches.length ||
        !Number.isSafeInteger(totals.wins) || !Number.isSafeInteger(totals.draws) ||
        !Number.isSafeInteger(totals.losses) || totals.matches !== totals.wins + totals.draws + totals.losses) {
      errors.push({ code:'PLAYER_CAREER_TOTALS_INVALID', playerId:playerCareer.playerId });
    }
    const matchIds = new Set();
    const retained = { matches:0, wins:0, draws:0, losses:0, minutesPlayedMs:0,
      goals:0, assists:0, shots:0, passes:0, completedPasses:0, tackles:0, interceptions:0, saves:0 };
    for (const match of matches) {
      if (!safeText(match?.matchId) || matchIds.has(match.matchId)) {
        errors.push({ code:'PLAYER_CAREER_MATCH_ID_INVALID_OR_DUPLICATE', playerId:playerCareer.playerId, matchId:match?.matchId || null });
        continue;
      }
      matchIds.add(match.matchId);
      retained.matches++;
      if (!['win','draw','loss'].includes(match.result) || !Number.isFinite(match.finalizedAt) ||
          !Number.isSafeInteger(match.minutesPlayedMs) || match.minutesPlayedMs < 0) {
        errors.push({ code:'PLAYER_CAREER_MATCH_RECORD_INVALID', playerId:playerCareer.playerId, matchId:match.matchId });
      } else retained.minutesPlayedMs += match.minutesPlayedMs;
      if (['win','draw','loss'].includes(match.result)) retained[match.result === 'win' ? 'wins' : match.result === 'draw' ? 'draws' : 'losses']++;
      for (const field of ['goals','assists','shots','passes','completedPasses','tackles','interceptions','saves']) {
        const value = match.stats?.[field];
        if (!Number.isSafeInteger(value) || value < 0) {
          errors.push({ code:'PLAYER_CAREER_MATCH_STAT_INVALID', playerId:playerCareer.playerId, matchId:match.matchId, field });
        } else retained[field] += value;
      }
      if (Number.isSafeInteger(match.stats?.passes) && Number.isSafeInteger(match.stats?.completedPasses) &&
          match.stats.completedPasses > match.stats.passes)
        errors.push({ code:'PLAYER_CAREER_PASS_TOTAL_INVALID', playerId:playerCareer.playerId, matchId:match.matchId });
    }
    for (const [field, value] of Object.entries(retained)) {
      if (!Number.isSafeInteger(totals?.[field]) || totals[field] < value)
        errors.push({ code:'PLAYER_CAREER_TOTAL_BELOW_RETAINED_MATCHES', playerId:playerCareer.playerId, field });
    }
    const transferCareer = transferCareerByPlayer.get(playerCareer.playerId);
    if (!transferCareer) {
      warnings.push({ code:'PLAYER_CAREER_TRANSFER_LINK_MISSING', playerId:playerCareer.playerId });
      continue;
    }
    if (transferCareer.contract?.status === 'active') {
      if (transferCareer.contract.playerId && transferCareer.contract.playerId !== playerCareer.playerId)
        errors.push({ code:'PLAYER_CAREER_CONTRACT_ID_MISMATCH', playerId:playerCareer.playerId });
      if (transferCareer.contract.clubId !== transferCareer.clubId)
        errors.push({ code:'PLAYER_CAREER_CONTRACT_CLUB_MISMATCH', playerId:playerCareer.playerId, careerClubId:transferCareer.clubId || null, contractClubId:transferCareer.contract.clubId || null });
      const loan = transferCareer.contract.loan;
      if (loan?.status === 'active' && (!clubById.has(loan.parentClubId) || loan.parentClubId === transferCareer.clubId))
        errors.push({ code:'PLAYER_CAREER_LOAN_PARENT_INVALID', playerId:playerCareer.playerId, parentClubId:loan.parentClubId || null });
    }
  }

  const seasons = Array.isArray(competitionState?.seasons) ? competitionState.seasons : [];
  const seasonIds = new Set();
  for (const season of seasons) {
    if (!safeText(season?.id) || seasonIds.has(season.id))
      errors.push({ code:'SEASON_ID_INVALID_OR_DUPLICATE', seasonId:season?.id || null });
    seasonIds.add(season?.id);
  }
  const activeSeasons = seasons.filter(season => season?.status === 'active');
  if (seasons.length && activeSeasons.length !== 1) errors.push({ code:'ACTIVE_SEASON_COUNT_INVALID', count:activeSeasons.length });
  let fixtures = 0, completedFixtures = 0;
  const allFixtureIds = new Set();
  for (const season of seasons) {
    const fixtureIds = new Set();
    let seasonLeagueCount = 0, seasonLeagueFixtures = 0;
    const competitionIds = new Set();
    for (const competition of Array.isArray(season.competitions) ? season.competitions : []) {
      if (!safeText(competition?.id) || competitionIds.has(competition.id))
        errors.push({ code:'COMPETITION_ID_INVALID_OR_DUPLICATE', seasonId:season.id, competitionId:competition?.id || null });
      competitionIds.add(competition?.id);
      if (competition?.type === 'league') seasonLeagueCount++;
      const memberIds = new Set();
      for (const member of Array.isArray(competition.members) ? competition.members : []) {
        if (!clubById.has(member?.id)) errors.push({ code:'COMPETITION_UNKNOWN_CLUB', seasonId:season.id, competitionId:competition.id, clubId:member?.id });
        if (memberIds.has(member?.id)) errors.push({ code:'COMPETITION_MEMBER_DUPLICATE', seasonId:season.id, competitionId:competition.id, clubId:member?.id });
        memberIds.add(member?.id);
      }
      for (const fixture of Array.isArray(competition.fixtures) ? competition.fixtures : []) {
        fixtures++;
        if (competition?.type === 'league') seasonLeagueFixtures++;
        if (!safeText(fixture?.id) || fixtureIds.has(fixture.id) || allFixtureIds.has(fixture.id))
          errors.push({ code:'FIXTURE_ID_INVALID_OR_DUPLICATE', seasonId:season.id, fixtureId:fixture?.id || null });
        fixtureIds.add(fixture?.id);
        allFixtureIds.add(fixture?.id);
        if (fixture.competitionId && fixture.competitionId !== competition.id) errors.push({ code:'FIXTURE_COMPETITION_LINK_MISMATCH', seasonId:season.id, competitionId:competition.id, fixtureId:fixture.id });
        if (fixture.homeClubId && fixture.homeClubId === fixture.awayClubId) errors.push({ code:'FIXTURE_SELF_PLAY_INVALID', seasonId:season.id, competitionId:competition.id, fixtureId:fixture.id });
        if (fixture.status === 'completed') {
          completedFixtures++;
          if (!validScore(fixture.result?.home) || !validScore(fixture.result?.away) ||
              !memberIds.has(fixture.homeClubId) || !memberIds.has(fixture.awayClubId)) {
            errors.push({ code:'COMPLETED_FIXTURE_INVALID', seasonId:season.id, competitionId:competition.id, fixtureId:fixture.id });
          }
        }
      }
    }
    if (seasonLeagueCount > 0 && (seasonLeagueCount !== 9 || seasonLeagueFixtures !== 1892))
      errors.push({ code:'LEAGUE_SEASON_STRUCTURE_INVALID', seasonId:season.id,
        expectedCompetitions:9, actualCompetitions:seasonLeagueCount, expectedFixtures:1892, actualFixtures:seasonLeagueFixtures });
  }

  const resultRoomIds = new Set();
  const resultFixtureIds = new Set();
  const fixtureById = new Map();
  for (const season of seasons) for (const competition of Array.isArray(season.competitions) ? season.competitions : [])
    for (const fixture of Array.isArray(competition.fixtures) ? competition.fixtures : []) fixtureById.set(fixture.id, fixture);
  for (const result of asList(resultArchive)) {
    if (!safeText(result?.roomId) || resultRoomIds.has(result.roomId))
      errors.push({ code:'RESULT_ROOM_ID_INVALID_OR_DUPLICATE', roomId:result?.roomId || null });
    resultRoomIds.add(result?.roomId);
    if (result?.phase !== 'fulltime' || !Number.isSafeInteger(result?.score?.blue) ||
        result.score.blue < 0 || !Number.isSafeInteger(result?.score?.red) || result.score.red < 0 ||
        !Number.isFinite(result?.finalizedAt))
      errors.push({ code:'RESULT_ARCHIVE_ENTRY_INVALID', roomId:result?.roomId || null });
    const fixtureId = result?.competition?.fixtureId;
    if (!fixtureId) continue;
    if (resultFixtureIds.has(fixtureId))
      errors.push({ code:'RESULT_FIXTURE_ARCHIVE_DUPLICATE', fixtureId });
    resultFixtureIds.add(fixtureId);
    const fixture = fixtureById.get(fixtureId);
    if (!fixture) {
      errors.push({ code:'RESULT_ARCHIVE_UNKNOWN_FIXTURE', roomId:result.roomId, fixtureId });
      continue;
    }
    if (fixture.status !== 'completed' || fixture.roomId !== result.roomId ||
        fixture.result?.home !== result.score?.blue || fixture.result?.away !== result.score?.red)
      errors.push({ code:'RESULT_ARCHIVE_FIXTURE_MISMATCH', roomId:result.roomId, fixtureId });
  }

  return {
    ok:errors.length === 0,
    errors,
    warnings,
    counts:{
      clubs:catalogue.length, rosterPlayers, humanPlayers, systemPlayers,
      freeAgents:freeAgentArchive.size, duplicateFreeAgentSnapshots,
      pendingSystemTransfers, completedSystemTransfers,
      accounts:accountRecordIds.size, accountSessions:accountSessions.length, playerProfiles:profileRows.length, progressionPlayers:progressionRows.length,
      careers:careers.length, playerCareers:auditedPlayerCareers, pendingRosterSync, completedRosterSync, financeAccounts:asList(financeAccounts).length,
      financeEntries, financeBalanceTotal, pendingTransferSettlements, pendingPlayerWages, seasons:seasons.length, fixtures, completedFixtures, archivedResults:asList(resultArchive).length
    }
  };
}
