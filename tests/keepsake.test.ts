import assert from 'node:assert/strict';
import test from 'node:test';
import { seedPrompts } from '../shared/domain';
import { closeDraft, newMemory, type Memory } from '../src/player/device';

const draft = newMemory('rehearsal',seedPrompts[0]);

test('cutoff leaves blank squares closed and recognizes each way to start a conversation', () => {
  const blank = {...draft,partner:' ',answer:' '};
  assert.equal(closeDraft(blank),blank);
  const photo = new Blob(['selfie']);
  for (const change of [{partner:'Ana'},{answer:'Chess'},{photo}]) {
    const memory = {...draft,...change};
    assert.deepEqual(closeDraft(memory),{...memory,status:'unfinished'});
  }
  const complete = {...draft,partner:'Ana',answer:'Chess',photo};
  assert.deepEqual(closeDraft(complete),{...complete,status:'local'});
});

test('cutoff can run again after refresh without resolving a claim or implicitly saving an edited partial', () => {
  for (const status of ['unfinished','pending','accepted','local'] as const) {
    const memory: Memory = {...draft,status,partner:'Ana',answer:'Chess'};
    assert.equal(closeDraft(memory),memory);
  }
});
