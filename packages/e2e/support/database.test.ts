import assert from 'node:assert/strict';
import { test } from 'node:test';
import { databaseUrl } from './database.ts';

const env = (E2E_DATABASE_URL?: string) => ({ E2E_DATABASE_URL }) as NodeJS.ProcessEnv;

test('an unset database address names the variable and the README', () => {
  for (const value of [undefined, '', '  ']) {
    assert.throws(() => databaseUrl(env(value)), /E2E_DATABASE_URL[\s\S]*README/);
  }
});

test('a local lde_e2e database is accepted', () => {
  for (const url of [
    'postgresql://u:p@localhost:5432/lde_e2e',
    'postgres://u:p@127.0.0.1/lde_e2e',
    'postgresql://u:p@[::1]:5432/lde_e2e',
  ]) {
    assert.equal(databaseUrl(env(` ${url} `)), url);
  }
});

test('a database on another machine is refused', () => {
  assert.throws(
    () => databaseUrl(env('postgresql://u:p@db.example.org/lde_e2e')),
    /not on this machine/
  );
});

test('any database but lde_e2e is refused, the development library above all', () => {
  assert.throws(
    () => databaseUrl(env('postgresql://u:p@localhost:5432/lde_assets')),
    (e: Error) => /lde_e2e/.test(e.message) && /development library/.test(e.message)
  );
});

test('an address that is not Postgres is refused', () => {
  assert.throws(() => databaseUrl(env('http://localhost:5432/lde_e2e')), /postgres/);
});

test('a refusal never prints the password', () => {
  assert.throws(
    () => databaseUrl(env('postgresql://u:s3cret@localhost:5432/lde_assets')),
    (e: Error) => !e.message.includes('s3cret')
  );
});

test('a refusal never prints a password with characters a URL encodes', () => {
  assert.throws(
    () => databaseUrl(env('postgresql://u:pa;ss@localhost:5432/lde_assets')),
    (e: Error) => !e.message.includes('pa;ss') && !e.message.includes('pa%3Bss')
  );
});

test('a query string is refused: pg lets ?host= override the host', () => {
  for (const q of ['?host=db.example.org', '?port=6543', '?sslmode=disable']) {
    assert.throws(() => databaseUrl(env(`postgresql://u:p@localhost:5432/lde_e2e${q}`)), /query/);
  }
});
