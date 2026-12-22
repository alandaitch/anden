'use strict';

// Sólo publicamos categorías controladas; nunca mensajes, URLs ni credenciales.
const REASONS = new Set(['http-error', 'timeout', 'invalid-response', 'stale-response',
  'not-configured', 'network-error', 'local-error']);

function queryError(reason, httpStatus) {
  const error = new Error('bus query failed');
  error.queryReason = REASONS.has(reason) ? reason : 'local-error';
  if (Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599) error.httpStatus = httpStatus;
  return error;
}

function failureDetails(error) {
  const reason = REASONS.has(error?.queryReason) ? error.queryReason
    : error?.name === 'AbortError' || error?.name === 'TimeoutError' ? 'timeout'
    : error?.name === 'TypeError' && error?.message === 'fetch failed' ? 'network-error'
    : error?.name === 'SyntaxError' || ['respuesta demasiado grande', 'respuesta no JSON',
      'respuesta no HTML', 'respuesta vacía'].includes(error?.message) ? 'invalid-response'
    : 'local-error';
  return { reason, ...(Number.isInteger(error?.httpStatus) ? { httpStatus: error.httpStatus } : {}) };
}

function queryMetadata(provider, selected, settled) {
  const stopStatuses = selected.map((stop, index) => {
    const outcome = settled[index];
    const value = outcome?.value;
    const arrivals = value?.arrivals || value?.result?.arrivals || value?.result?.data?.arrivals || [];
    return {
      stopId: String(stop.id), routeIds: [...(stop.routeIds || [])], provider,
      ...(outcome?.status === 'fulfilled'
        ? { state: arrivals.length ? 'live' : 'empty', reason: arrivals.length ? null : 'no-predictions' }
        : { state: 'query-failed', ...failureDetails(outcome?.reason) }),
    };
  });
  const failed = stopStatuses.filter((stop) => stop.state === 'query-failed');
  const succeeded = stopStatuses.length - failed.length;
  const live = stopStatuses.some((stop) => stop.state === 'live');
  const state = !selected.length ? 'no-coverage' : failed.length
    ? succeeded ? 'partial' : 'query-failed' : live ? 'live' : 'empty';
  const failureReasons = [...new Set(failed.map((stop) => stop.reason))];
  return {
    queryStatus: {
      state, provider,
      reason: !selected.length ? 'no-matching-stops' : failed.length
        ? failureReasons.length === 1 ? failureReasons[0] : 'multiple-failures'
        : live ? null : 'no-predictions',
      queriedStopCount: selected.length, succeededStopCount: succeeded, failedStopCount: failed.length,
    },
    stopStatuses,
  };
}

module.exports = { failureDetails, queryError, queryMetadata };
