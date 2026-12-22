import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MINUTE_MS,
  backoffDelay,
  createArrivalRefreshScheduler,
  delayUntilNextMinute,
} from '../web/arrival-refresh.mjs';

function harness(start = 120_250) {
  let clock = start;
  let hidden = false;
  let visibilityHandler = null;
  let nextTimer = 1;
  const timers = new Map();
  const states = [];
  const scheduler = createArrivalRefreshScheduler({
    now: () => clock,
    random: () => 0,
    isHidden: () => hidden,
    setTimer: (callback, delay) => {
      const id = nextTimer++;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    subscribeVisibility: (handler) => {
      visibilityHandler = handler;
      return () => { visibilityHandler = null; };
    },
    onState: (state) => states.push(state),
  });
  return {
    scheduler,
    states,
    timers,
    setClock: (value) => { clock = value; },
    setHidden: (value) => { hidden = value; visibilityHandler?.(); },
    runTimer: async () => {
      const [id, timer] = timers.entries().next().value || [];
      assert.ok(timer, 'debe existir un timer programado');
      timers.delete(id);
      clock += timer.delay;
      timer.callback();
      await new Promise((resolve) => setImmediate(resolve));
      return timer.delay;
    },
  };
}

test('alinea el refresco con el próximo minuto y agrega jitter acotado', () => {
  assert.equal(delayUntilNextMinute(120_250, 4_000, () => 0), 59_750);
  assert.equal(delayUntilNextMinute(120_250, 4_000, () => 0.5), 61_750);
  assert.equal(delayUntilNextMinute(120_000, 4_000, () => 0), MINUTE_MS);
});

test('aplica backoff exponencial limitado y jitter', () => {
  assert.equal(backoffDelay(1, 4_000, () => 0), 60_000);
  assert.equal(backoffDelay(2, 4_000, () => 0.5), 122_000);
  assert.equal(backoffDelay(8, 4_000, () => 0, 8), 480_000);
});

test('consulta una sola vez al cambiar el minuto', async () => {
  const h = harness();
  let requests = 0;
  h.scheduler.start(async () => { requests += 1; });

  assert.equal([...h.timers.values()][0].delay, 59_750);
  await h.runTimer();
  assert.equal(requests, 1);
  assert.equal(h.scheduler.snapshot().lastSuccessMinute, 3);
  assert.equal([...h.timers.values()][0].delay, 60_000);
});

test('pausa la consulta oculta y retoma una vez al volver', async () => {
  const h = harness();
  let requests = 0;
  h.scheduler.start(async () => { requests += 1; });
  h.setHidden(true);
  assert.equal(h.timers.size, 0);
  assert.equal(h.states.at(-1).state, 'paused');

  h.setClock(180_500);
  h.setHidden(false);
  assert.equal([...h.timers.values()][0].delay, 0);
  await h.runTimer();
  assert.equal(requests, 1);
});

test('deduplica una consulta todavía pendiente', async () => {
  const h = harness();
  let requests = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  h.scheduler.start(async () => { requests += 1; await gate; });

  const first = h.scheduler.refreshNow({ force: true });
  const second = h.scheduler.refreshNow({ force: true });
  await Promise.resolve();
  assert.equal(requests, 1);
  assert.equal(h.scheduler.snapshot().inFlight, true);
  release();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
});

test('mantiene el dato previo y reintenta con backoff ante una falla', async () => {
  const h = harness();
  h.scheduler.start(async () => { throw new Error('upstream'); });

  await assert.rejects(h.scheduler.refreshNow({ force: true }), /upstream/);
  assert.equal(h.states.at(-1).state, 'backoff');
  assert.equal(h.scheduler.snapshot().failures, 1);
  assert.equal([...h.timers.values()][0].delay, 60_000);
});

test('permanece pausado si la pestaña se oculta durante la consulta', async () => {
  const h = harness();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  h.scheduler.start(async () => gate);

  const refresh = h.scheduler.refreshNow({ force: true });
  await Promise.resolve();
  h.setHidden(true);
  release();
  await refresh;

  assert.equal(h.states.at(-1).state, 'paused');
  assert.equal(h.timers.size, 0);
});

test('ignora el resultado anterior al reiniciar durante una consulta', async () => {
  const h = harness();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  h.scheduler.start(async () => gate);

  const obsolete = h.scheduler.refreshNow({ force: true });
  await Promise.resolve();
  h.setClock(180_250);
  h.scheduler.start(async () => {});
  const [currentTimerId, currentTimer] = h.timers.entries().next().value;

  h.setClock(240_250);
  release();
  assert.equal(await obsolete, false);
  assert.equal(h.scheduler.snapshot().lastSuccessMinute, 3);
  assert.deepEqual([...h.timers.entries()], [[currentTimerId, currentTimer]]);
  assert.equal(h.states.at(-1).state, 'idle');
});
