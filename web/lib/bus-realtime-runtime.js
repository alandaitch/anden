'use strict';

const { createHash } = require('node:crypto');
const { getCache } = require('@vercel/functions');
const { createHealthStore, publicStatus } = require('./bus-realtime-state');

let store;

function busHealthStore() {
  if (!store) {
    store = createHealthStore(getCache({
      namespace: 'anden-bus-health-v1',
      keyHashFunction: (key) => createHash('sha256').update(key).digest('hex'),
    }));
  }
  return store;
}

async function activeBusProvider() {
  return busHealthStore().activeProvider();
}

async function currentBusStatus() {
  return publicStatus(await busHealthStore().read());
}

module.exports = { activeBusProvider, busHealthStore, currentBusStatus };
