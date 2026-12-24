import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import express from 'express';
import mongoose from 'mongoose';
import { createAuth, oauthConfig, accountOwner } from '../src/auth.js';

test('guest default, origin validation and stable distinct owners', () => {
  assert.equal(oauthConfig({}), null);
  assert.throws(() => oauthConfig({ GITHUB_CLIENT_ID: 'only' }));
  assert.throws(() => oauthConfig({ GITHUB_CLIENT_ID: 'x', GITHUB_CLIENT_SECRET: 'y', APP_ORIGIN: 'http://example.org' }));
  assert.notEqual(accountOwner(1), accountOwner(2));
  assert.throws(() => accountOwner(-1));
});

test('browser-bound GitHub login, replay rejection, account isolation and revocation', async t => {
  try {
    await mongoose.connect(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/repolens_test',
      { serverSelectionTimeoutMS: 3000 });
  } catch (err) {
    if (process.env.REQUIRE_MONGO_TESTS === '1') throw err;
    t.skip('MongoDB unavailable');
    return;
  }
  t.after(async () => { await mongoose.disconnect(); });
  const origin = 'https://example.org';
  let id = 123;
  const auth = createAuth({ id: 'test', secret: 'test', secure: true, origin }, async (url, init) => {
    if (String(url).endsWith('/access_token')) {
      assert.ok(String(init?.body).includes('code_verifier='));
      return Response.json({ access_token: 'temporary' });
    }
    return Response.json({ id, login: 'example' });
  });
  const app = express();
  app.use('/api/auth', auth.router);
  app.use('/api/reports', auth.identity, (_req, res) => res.json(res.locals.sessionHash || 'guest'));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port + '/api';
  const get = (path: string, cookie = '') => fetch(base + path, { redirect: 'manual', headers: { cookie } });
  async function login() {
    const start = await get('/auth/github');
    const params = new URL(start.headers.get('location')!).searchParams;
    assert.equal(params.get('code_challenge_method'), 'S256');
    const flow = start.headers.getSetCookie()[0].split(';')[0];
    const path = '/auth/github/callback?code=test&state=' + params.get('state');
    assert.equal((await get(path)).headers.get('location'), '/?auth=failed');
    const response = await get(path, flow);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/?auth=success');
    assert.equal((await get(path, flow)).headers.get('location'), '/?auth=failed');
    const cookie = response.headers.getSetCookie().find(v => v.startsWith('__Host-repolens_account='))!;
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    return cookie.split(';')[0];
  }
  const first = await login();
  const second = await login();
  id++;
  const other = await login();
  const owner = async (cookie: string) => (await get('/reports', cookie)).json();
  assert.equal(await owner(first), accountOwner(123));
  assert.equal(await owner(second), await owner(first));
  assert.notEqual(await owner(other), await owner(first));
  assert.equal(await owner(''), 'guest');
  for (const cookie of [first, second, other]) {
    const logout = (source: string) => fetch(base + '/auth/logout', {
      method: 'POST', headers: { cookie, origin: source, 'x-repolens': 'logout' },
    });
    assert.equal((await logout('https://invalid.example')).status, 403);
    assert.equal((await logout(origin)).status, 204);
    assert.equal((await get('/reports', cookie)).status, 401);
  }
});
