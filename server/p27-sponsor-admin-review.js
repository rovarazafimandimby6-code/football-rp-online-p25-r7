import { randomUUID } from 'node:crypto';
import { isAdminTokenConfigured, isValidAdminToken } from './admin-auth.js';

export function reviewP27SponsorApplicationAdmin({
  service, applicationId, token, body, now = Date.now(),
  expectedToken = process.env.P27_ADMIN_TOKEN
} = {}) {
  if (!isAdminTokenConfigured(expectedToken))
    return { status:503, body:{ error:'ADMIN_TOKEN_NOT_CONFIGURED' } };
  if (!isValidAdminToken(token, expectedToken))
    return { status:401, body:{ error:'ADMIN_UNAUTHORIZED' } };
  if (typeof applicationId !== 'string' || !/^[A-Za-z0-9_-]{1,48}$/.test(applicationId) ||
      !body || typeof body !== 'object' || Array.isArray(body) ||
      !['approved', 'rejected'].includes(body.decision) ||
      (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 240)) ||
      !Number.isSafeInteger(now) || now < 0) {
    return { status:400, body:{ error:'INVALID_SPONSOR_APPLICATION_REVIEW' } };
  }
  if (!service || typeof service.reviewApplication !== 'function')
    return { status:503, body:{ error:'SPONSOR_REVIEW_SERVICE_UNAVAILABLE' } };
  const result = service.reviewApplication(applicationId, {
    decision:body.decision,
    reviewerId:'p27-admin',
    reviewedAt:now,
    note:body.note || ''
  });
  if (result.ok) return { status:200, body:result };
  if (result.reason === 'sponsor-application-not-found')
    return { status:404, body:{ error:'SPONSOR_APPLICATION_NOT_FOUND' } };
  if (result.reason === 'invalid-sponsor-application-review')
    return { status:400, body:{ error:'INVALID_SPONSOR_APPLICATION_REVIEW' } };
  if (result.reason === 'sponsor-persistence-failed')
    return { status:503, body:{ error:'SPONSOR_PERSISTENCE_FAILED' } };
  return { status:409, body:{ error:'SPONSOR_APPLICATION_NOT_REVIEWABLE', reason:result.reason } };
}

const REVIEWABLE_APPLICATION_STATUSES = new Set([
  'pending', 'withdrawn', 'approved', 'rejected', 'offered', 'contracted'
]);

export function listP27SponsorApplicationsAdmin({
  service, token, status = 'pending',
  expectedToken = process.env.P27_ADMIN_TOKEN
} = {}) {
  if (!isAdminTokenConfigured(expectedToken))
    return { status:503, body:{ error:'ADMIN_TOKEN_NOT_CONFIGURED' } };
  if (!isValidAdminToken(token, expectedToken))
    return { status:401, body:{ error:'ADMIN_UNAUTHORIZED' } };
  if (typeof status !== 'string' || (status !== 'all' && !REVIEWABLE_APPLICATION_STATUSES.has(status)))
    return { status:400, body:{ error:'INVALID_SPONSOR_APPLICATION_STATUS' } };
  if (!service || typeof service.getApplications !== 'function')
    return { status:503, body:{ error:'SPONSOR_REVIEW_SERVICE_UNAVAILABLE' } };
  const applications = service.getApplications(status === 'all' ? {} : { status });
  return { status:200, body:{ applications } };
}


/**
 * Create an explicit sponsor offer from an approved application.
 * Commercial terms are supplied by the authorized admin; this helper never
 * calculates or invents amounts, bonuses, eligibility thresholds or durations.
 */
export function createP27SponsorOfferAdmin({
  service, applicationId, token, body, now = Date.now(),
  expectedToken = process.env.P27_ADMIN_TOKEN,
  createId = () => randomUUID()
} = {}) {
  if (!isAdminTokenConfigured(expectedToken))
    return { status:503, body:{ error:'ADMIN_TOKEN_NOT_CONFIGURED' } };
  if (!isValidAdminToken(token, expectedToken))
    return { status:401, body:{ error:'ADMIN_UNAUTHORIZED' } };
  if (typeof applicationId !== 'string' || !/^[A-Za-z0-9_-]{1,48}$/.test(applicationId) ||
      !body || typeof body !== 'object' || Array.isArray(body) ||
      !Number.isSafeInteger(now) || now < 0 ||
      !Number.isSafeInteger(body.fixedAmount) || body.fixedAmount <= 0 || body.fixedAmount > 1_000_000_000 ||
      (body.bonusBudget !== undefined &&
        (!Number.isSafeInteger(body.bonusBudget) || body.bonusBudget < 0 || body.bonusBudget > 1_000_000_000)) ||
      !Number.isSafeInteger(body.expiresAt) || body.expiresAt <= now ||
      !Number.isSafeInteger(body.midSeasonAt) || body.midSeasonAt <= now ||
      body.expiresAt >= body.midSeasonAt ||
      !Number.isSafeInteger(body.endsAt) || body.endsAt <= body.midSeasonAt) {
    return { status:400, body:{ error:'INVALID_SPONSOR_OFFER_TERMS' } };
  }
  if (!service || typeof service.getApplications !== 'function' ||
      typeof service.createOffer !== 'function')
    return { status:503, body:{ error:'SPONSOR_OFFER_SERVICE_UNAVAILABLE' } };
  const application = service.getApplications().find(item => item.id === applicationId);
  if (!application) return { status:404, body:{ error:'SPONSOR_APPLICATION_NOT_FOUND' } };
  if (application.status !== 'approved')
    return { status:409, body:{ error:'SPONSOR_APPLICATION_NOT_APPROVED' } };
  let id;
  try { id = createId(); } catch {
    return { status:503, body:{ error:'SPONSOR_OFFER_ID_UNAVAILABLE' } };
  }
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,48}$/.test(id))
    return { status:503, body:{ error:'SPONSOR_OFFER_ID_UNAVAILABLE' } };
  const result = service.createOffer({
    id,
    sponsorId:application.sponsorId,
    division:application.division,
    contractType:application.contractType,
    recipientId:application.recipientId,
    fixedAmount:body.fixedAmount,
    bonusBudget:body.bonusBudget ?? 0,
    offeredAt:now,
    expiresAt:body.expiresAt,
    midSeasonAt:body.midSeasonAt,
    endsAt:body.endsAt,
    applicationId:application.id
  });
  if (result.ok) return { status:201, body:result };
  if (result.reason === 'sponsor-persistence-failed')
    return { status:503, body:{ error:'SPONSOR_PERSISTENCE_FAILED' } };
  return { status:409, body:{ error:'SPONSOR_OFFER_NOT_CREATED', reason:result.reason } };
}
