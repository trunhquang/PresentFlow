import test from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { buildServer } from '../src/server.js';

test('health works and readiness fails closed without database', async () => {
  const {app} = buildServer();
  try {
    const health = await app.inject('/healthz');
    assert.equal(health.statusCode,200);
    assert.deepEqual(health.json(),{status:'ok',service:'presentflow-api'});
    const ready = await app.inject('/readyz');
    assert.equal(ready.statusCode,503);
    assert.equal((await app.inject('/v1/sessions/example/snapshot')).statusCode,404);
  } finally { await app.close(); }
});

test('default Socket.IO handshake fails closed on a real local server', async () => {
  const {app} = buildServer();
  const url = await app.listen({host:'127.0.0.1',port:0});
  const client = connect(url,{transports:['websocket'],reconnection:false,autoConnect:false,timeout:3000});
  try {
    const err = await new Promise<Error>((resolve,reject)=>{
      client.once('connect',()=>reject(new Error('Unauthenticated socket was accepted')));
      client.once('connect_error',resolve);
      client.connect();
    });
    assert.equal(err.message,'UNAUTHORIZED');
  } finally { client.disconnect(); await app.close(); }
});

test('Fastify + Socket.IO integration with isolated test authenticator', async () => {
  const {app} = buildServer({authenticateSocket:async socket=>socket.handshake.auth.proof==='synthetic-test-only'});
  const url = await app.listen({host:'127.0.0.1',port:0});
  const client = connect(url,{transports:['websocket'],reconnection:false,autoConnect:false,timeout:3000,auth:{proof:'synthetic-test-only'}});
  try {
    const event = await new Promise<unknown>((resolve,reject)=>{
      client.once('foundation.connected',resolve);
      client.once('connect_error',reject);
      client.connect();
    });
    assert.deepEqual(event,{version:'v1'});
  } finally { client.disconnect(); await app.close(); }
});
