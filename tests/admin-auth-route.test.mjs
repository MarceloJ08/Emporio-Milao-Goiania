import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const app = readFileSync(new URL('../src/js/app.js', import.meta.url), 'utf8');
const init = app.slice(app.indexOf('async function initSupabase(){'), app.indexOf('/* Interação frontal'));
const finish = app.slice(app.indexOf('async function finishLogin()'), app.indexOf('const requestReset'));

test('preserva a rota ADM do carregamento inicial até concluir o login', async () => {
  const opened = [];
  const location = new URL('https://example.test/?admin=1');
  const ctx = {
    location, URLSearchParams, recoveryReturn: false, isAdmin: false,
    history: {replaceState() { throw Error('A rota foi descartada'); }},
    supa: {auth: {onAuthStateChange() {}}},
    mfaChallenge: {isOpen: () => false}, mfaEnrollmentUserId: null,
    signupConfirmation: {initial() {}}, refreshAuth: async () => {},
    document: {getElementById: () => ({classList: {remove() {}}})},
    window: {scrollTo() {}}, toast() {},
    openAdminPanel: async value => opened.push(value),
  };
  const actions = runInNewContext(init + finish + '\n({initSupabase, finishLogin})', ctx);
  await actions.initSupabase();
  assert.equal(location.search, '?admin=1');
  ctx.isAdmin = true;
  await actions.finishLogin();
  assert.deepEqual(opened, [true, true]);
});