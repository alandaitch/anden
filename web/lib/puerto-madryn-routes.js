'use strict';

const { catalog } = require('./puerto-madryn-static');
const { _test: { applyReachability } } = require('./routes');

const WALK_SPEED = 1.25;
const BUS_SPEED = 5;

function distanceMeters(a, b) {
  const earth = 6_371_000;
  const radians = (degrees) => degrees * Math.PI / 180;
  const dLat = radians(b.lat - a.lat), dLng = radians(b.lng - a.lng);
  const value = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(value));
}

function routeDistance(stops, start, end) {
  let meters = 0;
  for (let index = start + 1; index <= end; index += 1) {
    meters += distanceMeters(stops[index - 1], stops[index]);
  }
  return meters;
}

function directCandidates(origin, destination) {
  const routeById = new Map(catalog.routes.map((route) => [route.id, route]));
  return catalog.topologies.flatMap((topology) => {
    if (!Array.isArray(topology.stops) || topology.stops.length < 2) return [];
    let boardIndex = -1, alightIndex = -1, boardMeters = Infinity, alightMeters = Infinity;
    for (const [index, stop] of topology.stops.entries()) {
      const fromOrigin = distanceMeters(origin, stop);
      if (fromOrigin < boardMeters) { boardMeters = fromOrigin; boardIndex = index; }
    }
    for (let index = boardIndex + 1; index < topology.stops.length; index += 1) {
      const stop = topology.stops[index];
      const toDestination = distanceMeters(destination, stop);
      if (toDestination < alightMeters) { alightMeters = toDestination; alightIndex = index; }
    }
    if (boardIndex < 0 || alightIndex <= boardIndex || boardMeters > 1800 || alightMeters > 1800) return [];
    const route = routeById.get(topology.routeId);
    if (!route) return [];
    const rideMeters = routeDistance(topology.stops, boardIndex, alightIndex);
    const rideMinutes = Math.max(1, Math.ceil(rideMeters / BUS_SPEED / 60));
    const totalSeconds = Math.ceil(boardMeters / WALK_SPEED) + Math.ceil(alightMeters / WALK_SPEED) + rideMinutes * 60;
    return [{
      score: totalSeconds,
      route: {
        id: `madryn-${route.id}-${boardIndex}-${alightIndex}`,
        durationMinutes: Math.max(1, Math.ceil(totalSeconds / 60)),
        actionableMinutes: Math.max(1, Math.ceil(totalSeconds / 60)),
        departInSeconds: null,
        walkMeters: Math.round(boardMeters + alightMeters),
        finalWalkMeters: Math.round(alightMeters),
        finalWalkSource: 'straight-line-estimate',
        walkOnly: false,
        legs: [{
          id: `madryn-leg-${route.id}`, mode: 'bondi', line: route.shortName,
          name: `Línea ${route.shortName}`,
          board: { ...topology.stops[boardIndex], matchMeters: Math.round(boardMeters) },
          alight: topology.stops[alightIndex],
          direction: topology.direction || route.description,
          rideMinutes,
          accessWalkMeters: Math.round(boardMeters),
          walkSource: 'straight-line-estimate', arrivals: [],
          dataStatus: 'sin-arribos', officialLineId: route.id,
          source: { name: catalog.source, url: catalog.sourceUrl },
        }],
      },
    }];
  }).sort((a, b) => a.score - b.score);
}

function planPuertoMadrynRoutes(origin, destination, options = {}) {
  return directCandidates(origin, destination).slice(0, 4)
    .map(({ route }) => applyReachability(route, { originAccuracyMeters: options.originAccuracyMeters }));
}

module.exports = { directCandidates, planPuertoMadrynRoutes };
