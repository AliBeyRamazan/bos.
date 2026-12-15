import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildPgClientConfig,
  createWebSocketStream,
  getDatabaseTransportMode,
  isCloudDatabaseUrl,
  isNeonDatabaseUrl,
  isTransactionPoolerUrl,
  isTransientDatabaseError,
  resolveDatabaseSslConfig,
  runWithDatabaseRetry,
  setDatabaseTransportMode,
} from '../../dist/database/postgres.js';

test('resolveDatabaseSslConfig handles auto, require, no-verify, and disable modes for free cloud PostgreSQL hosts', () => {
  assert.equal(resolveDatabaseSslConfig('postgres://u:p@127.0.0.1:5432/db', 'auto'), undefined);
  assert.deepEqual(
    resolveDatabaseSslConfig('postgresql://u:p@ep-cool-leaf.eu-central-1.aws.neon.tech/neondb', 'auto'),
    { rejectUnauthorized: true }
  );
  assert.deepEqual(
    resolveDatabaseSslConfig('postgresql://u:p@db.example.com:5432/app?sslmode=require', 'auto'),
    { rejectUnauthorized: true }
  );
  assert.deepEqual(resolveDatabaseSslConfig('postgres://u:p@127.0.0.1:5432/db', 'require'), { rejectUnauthorized: true });
  assert.deepEqual(resolveDatabaseSslConfig('postgres://u:p@127.0.0.1:5432/db', 'no-verify'), { rejectUnauthorized: false });
  assert.equal(resolveDatabaseSslConfig('postgresql://u:p@ep-cool-leaf.neon.tech/neondb?sslmode=require', 'disable'), undefined);
});

test('isTransactionPoolerUrl detects Neon -pooler and Supabase port 6543 URLs while allowing direct/session URLs', () => {
  assert.equal(isTransactionPoolerUrl('postgresql://u:p@ep-abc-pooler.us-east-2.aws.neon.tech/neondb'), true);
  assert.equal(isTransactionPoolerUrl('postgresql://u:p@aws-0-eu.pooler.supabase.com:6543/postgres'), true);
  assert.equal(isTransactionPoolerUrl('postgresql://u:p@ep-abc.us-east-2.aws.neon.tech/neondb?sslmode=require'), false);
  assert.equal(isTransactionPoolerUrl('postgresql://u:p@aws-0-eu.pooler.supabase.com:5432/postgres?sslmode=require'), false);
  assert.equal(isTransactionPoolerUrl(''), false);
});

test('isCloudDatabaseUrl, transport fallback, and WebSocket stream behave cleanly', async () => {
  assert.equal(isCloudDatabaseUrl('postgresql://u:p@ep-dawn-haze.eu-central-1.aws.neon.tech/neondb'), true);
  assert.equal(isCloudDatabaseUrl('postgres://u:p@127.0.0.1:5432/db'), false);
  assert.equal(isCloudDatabaseUrl(''), false);
  assert.equal(isNeonDatabaseUrl('postgresql://u:p@ep-dawn-haze.eu-central-1.aws.neon.tech/neondb'), true);
  assert.equal(isNeonDatabaseUrl(''), false);

  assert.equal(isTransientDatabaseError(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })), true);
  assert.equal(isTransientDatabaseError(new Error('timeout expired')), true);
  assert.equal(isTransientDatabaseError('Connection terminated unexpectedly'), true);
  assert.equal(isTransientDatabaseError(new Error('Another backend already holds the database application lock')), false);
  assert.equal(isTransientDatabaseError(null), false);

  let transientCalls = 0;
  const result = await runWithDatabaseRetry(
    async () => {
      transientCalls += 1;
      if (transientCalls < 2) throw new Error('timeout expired');
      return 'ok';
    },
    { delayMs: 1 }
  );
  assert.equal(result, 'ok');
  assert.equal(transientCalls, 2);

  let nonTransientCalls = 0;
  await assert.rejects(
    runWithDatabaseRetry(
      async () => {
        nonTransientCalls += 1;
        throw new Error('Another backend already holds the database application lock');
      },
      { attempts: 3, delayMs: 1 }
    ),
    /application lock/
  );
  assert.equal(nonTransientCalls, 1);

  let exhaustedCalls = 0;
  await assert.rejects(
    runWithDatabaseRetry(
      async () => {
        exhaustedCalls += 1;
        throw new Error('timeout expired');
      },
      { attempts: 2, delayMs: 1 }
    ),
    /timeout expired/
  );
  assert.equal(exhaustedCalls, 2);

  setDatabaseTransportMode('postgres');
  let fallbackCalls = 0;
  const finalMode = await runWithDatabaseRetry(
    async () => {
      fallbackCalls += 1;
      if (fallbackCalls <= 2) throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
      return getDatabaseTransportMode();
    },
    { attempts: 4, delayMs: 1, cloudHost: true, neonHost: true, hasWebSocket: true }
  );
  assert.equal(finalMode, 'websocket');

  const wsConfig = buildPgClientConfig('postgresql://u:p%21@ep-cool.neon.tech:5432/neondb?sslmode=require');
  assert.equal(wsConfig.ssl, false);
  assert.equal(wsConfig.password, 'p!');
  assert.equal(typeof wsConfig.stream, 'function');
  const defaultWsConfig = buildPgClientConfig('postgresql://u@ep-cool.neon.tech/');
  assert.equal(defaultWsConfig.database, 'u');
  assert.equal(typeof defaultWsConfig.stream?.({}), 'object');

  setDatabaseTransportMode('direct-tls');
  const directConfig = buildPgClientConfig('postgresql://u:p@ep-cool.neon.tech/neondb?sslmode=require');
  assert.equal(directConfig.sslnegotiation, 'direct');
  setDatabaseTransportMode('postgres');

  class FakeWebSocket extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    binaryType = 'blob';
    sent = [];
    closed = false;
    constructor(url) {
      super();
      this.url = url;
    }
    send(data) {
      this.sent.push(Buffer.from(data));
    }
    close() {
      this.closed = true;
      this.readyState = 3;
    }
  }

  const sockets = [];
  class TrackingSocket extends FakeWebSocket {
    constructor(url) {
      super(url);
      sockets.push(this);
    }
  }
  const latestSocket = () => sockets[sockets.length - 1];

  const stream = createWebSocketStream('wss://ep-cool.neon.tech/v2', TrackingSocket);
  stream.setNoDelay();
  stream.setKeepAlive();
  stream.ref();
  stream.unref();
  const connected = new Promise((resolve) => stream.once('connect', resolve));
  stream.connect();
  latestSocket().readyState = FakeWebSocket.OPEN;
  latestSocket().dispatchEvent(new Event('open'));
  await connected;

  await new Promise((resolve, reject) => stream.write(Buffer.from('hi'), (err) => (err ? reject(err) : resolve())));
  assert.equal(latestSocket().sent[0].toString(), 'hi');

  const received = [];
  stream.on('data', (chunk) => received.push(chunk.toString()));
  latestSocket().dispatchEvent(new MessageEvent('message', { data: new Uint8Array([97, 98]).buffer }));
  latestSocket().dispatchEvent(new MessageEvent('message', { data: 'cd' }));
  assert.deepEqual(received, ['ab', 'cd']);

  await new Promise((resolve) => stream.end(resolve));
  latestSocket().dispatchEvent(new Event('close'));
  assert.equal(latestSocket().closed, true);

  const errorStream = createWebSocketStream('wss://ep-cool.neon.tech/v2', TrackingSocket);
  const writeFailed = new Promise((resolve) => errorStream.write(Buffer.from('fail'), resolve));
  assert.match((await writeFailed).message, /not open/);

  const errStream = createWebSocketStream('wss://ep-cool.neon.tech/v2', TrackingSocket);
  errStream.connect();
  const errored = new Promise((resolve) => errStream.once('error', resolve));
  latestSocket().dispatchEvent(Object.assign(new Event('error'), { message: 'boom' }));
  assert.match((await errored).message, /boom/);
});
