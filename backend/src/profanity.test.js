import test from 'node:test';
import assert from 'node:assert/strict';
import { hasProfanity } from './profanity.js';

test('does not flag substrings inside real names', () => {
  for (const name of ['Dickinson', 'Scunthorpe', 'peacock', 'dickinson@school.edu']) {
    assert.equal(hasProfanity(name), false, name);
  }
});

test('flags profanity, including obfuscated spacing', () => {
  for (const text of ['fuck', 'F U C K', 'f.u.c.k', 'fucking', 'shitting']) {
    assert.equal(hasProfanity(text), true, text);
  }
});
