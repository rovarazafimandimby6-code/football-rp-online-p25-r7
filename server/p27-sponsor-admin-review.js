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
