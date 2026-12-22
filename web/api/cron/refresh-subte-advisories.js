'use strict';

const { timingSafeEqual } = require('node:crypto');
const catalog = require('../../data/subte-estaciones.json');
const { fetchText } = require('../../lib/http');
const {
  SOURCE_LIST_URL,
  argentinaDate,
  candidateCard,
  daysBetween,
  mergeAdvisoryState,
  parseArticle,
  parseListing,
  parseOfficialArticle,
  reviewFor,
} = require('../../lib/subte-advisories');
const {
  readStoredAdvisories,
  writeStoredAdvisories,
} = require('../../lib/subte-advisories-runtime');

const MAX_NEW_ARTICLES = 8;
const CANDIDATE_MAX_AGE_DAYS = 45;
const SOURCE_HEADERS = Object.freeze({
  Accept: 'text/html,application/xhtml+xml',
  'User-Agent': 'Anden-Subte-Advisories/1.0 (+https://anden.app/)',
});

function authorized(value, secret) {
  const expected = Buffer.from(`Bearer ${secret || ''}`);
  const received = Buffer.from(String(value || ''));
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function eligibleCards(cards, previous, now) {
  const seen = new Map((previous?.seenArticles || []).map((item) => [item.officialUrl, item]));
  const today = argentinaDate(now);
  return cards.filter(candidateCard).filter((card) => {
    const age = daysBetween(card.publishedAt, today);
    return Number.isFinite(age) && age >= 0 && age <= CANDIDATE_MAX_AGE_DAYS;
  }).sort((left, right) => {
    const leftSeen = seen.get(left.officialUrl)?.lastSeenAt || '';
    const rightSeen = seen.get(right.officialUrl)?.lastSeenAt || '';
    return Number(Boolean(leftSeen)) - Number(Boolean(rightSeen))
      || leftSeen.localeCompare(rightSeen)
      || right.publishedAt.localeCompare(left.publishedAt);
  }).slice(0, MAX_NEW_ARTICLES);
}

function createHandler({
  fetchTextImpl = fetchText,
  readState = readStoredAdvisories,
  writeState = writeStoredAdvisories,
  now = () => new Date(),
  logger = console,
} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ error: 'método no permitido' });
    }
    if (!process.env.CRON_SECRET || !authorized(req.headers.authorization, process.env.CRON_SECRET)) {
      return res.status(401).json({ error: 'no autorizado' });
    }
    try {
      const checkedAt = now();
      const previous = await readState();
      const listingResponse = await fetchTextImpl(SOURCE_LIST_URL, {
        timeoutMs: 10_000, maxBytes: 2 * 1024 * 1024, headers: SOURCE_HEADERS,
      });
      if (!listingResponse.ok) throw new Error(`listado oficial HTTP ${listingResponse.status}`);
      const cards = parseListing(listingResponse.data);
      if (!cards.length) throw new Error('listado oficial sin noticias estructuradas');
      const candidates = eligibleCards(cards, previous, checkedAt);
      const fetched = await Promise.all(candidates.map(async (card) => {
        try {
          const response = await fetchTextImpl(card.officialUrl, {
            timeoutMs: 10_000, maxBytes: 2 * 1024 * 1024, headers: SOURCE_HEADERS,
          });
          if (!response.ok) return { card, error: `HTTP ${response.status}` };
          const article = parseArticle(response.data, card.officialUrl);
          if (article.publishedAt && article.publishedAt !== card.publishedAt) {
            return { card, parsed: { events: [], review: reviewFor(
              { ...article, publishedAt: card.publishedAt },
              'La fecha publicada difiere entre el listado y el artículo.', checkedAt,
            ) } };
          }
          return { card, article, parsed: parseOfficialArticle(article, catalog, checkedAt) };
        } catch (error) { return { card, error: error.message }; }
      }));
      const events = [];
      const reviews = [];
      const processedArticles = [];
      let failedArticles = 0;
      for (const item of fetched) {
        if (item.error) { failedArticles += 1; continue; }
        events.push(...(item.parsed?.events || []));
        if (item.parsed?.review) reviews.push(item.parsed.review);
        processedArticles.push({
          officialUrl: item.card.officialUrl,
          publishedAt: item.card.publishedAt,
          result: item.parsed?.events?.length ? 'accepted' : 'review',
        });
      }
      const next = mergeAdvisoryState(previous, { events, reviews, processedArticles }, checkedAt);
      const changed = await writeState(next, previous);
      return res.status(200).json({
        ok: true,
        changed,
        listingCards: cards.length,
        checkedCandidates: candidates.length,
        failedArticles,
        newEvents: next.newEventIds.length,
        newReviews: next.newReviewIds.length,
      });
    } catch (error) {
      logger.error('Subte advisory refresh failed:', error.message);
      return res.status(502).json({
        ok: false,
        error: 'fuente oficial no válida; se mantiene el último estado conocido',
      });
    }
  };
}

module.exports = createHandler();
module.exports._test = { authorized, createHandler, eligibleCards };
