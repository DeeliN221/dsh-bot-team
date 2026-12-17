import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../host/engine.js';
import {
  DEFAULT_GROUP_SETTINGS,
  groupSettingsKey,
  normalizeGroupSettings,
  readGroupSettings,
} from '../host/group-settings.js';

const MEMBERS = [
  { membershipId: 'm-a', botId: 'bot-a', groupId: 'group' },
  { membershipId: 'm-b', botId: 'bot-b', groupId: 'group' },
  { membershipId: 'm-off', botId: 'bot-off', groupId: 'group', enabled: false },
  { membershipId: 'm-orphan', botId: 'bot-missing', groupId: 'group' },
  { membershipId: 'm-other', botId: 'bot-a', groupId: 'other-group' },
];
const BOTS = new Map([['bot-a', { botId: 'bot-a' }], ['bot-b', { botId: 'bot-b' }], ['bot-off', { botId: 'bot-off' }]]);

function engine(settings) {
  const meta = new Map();
  if (settings) meta.set(groupSettingsKey('group'), settings);
  const repo = {
    getMember: id => MEMBERS.find(member => member.membershipId === id),
    getBot: id => BOTS.get(id),
    membersOf: groupId => MEMBERS.filter(member => member.groupId === groupId),
    getMeta: key => meta.get(key),
  };
  const ctx = { on: () => () => {}, get: () => undefined, agents: { get: () => undefined } };
  return new Engine({ ctx, repo, pool: {}, personas: {}, bus: { emit() {} }, config: {}, logger: { warn() {}, info() {} } });
}

const ids = targets => targets.map(member => member.membershipId).sort();

test('a group message without an explicit mention is silent by default', () => {
  assert.equal(DEFAULT_GROUP_SETTINGS.replyAllWithoutMention, false);
  assert.deepEqual(engine().dispatchTargets('group', []), []);
});

test('a missing settings record falls back to the silent default', () => {
  assert.deepEqual(normalizeGroupSettings(undefined), { replyAllWithoutMention: false });
  assert.deepEqual(readGroupSettings({ getMeta: () => undefined }, 'group'), { replyAllWithoutMention: false });
});

test('legacy true settings do not dispatch unmentioned messages', () => {
  assert.deepEqual(normalizeGroupSettings({ replyAllWithoutMention: true }), { replyAllWithoutMention: true });
  assert.deepEqual(engine({ replyAllWithoutMention: true }).dispatchTargets('group', []), []);
});

test('an explicit mention targets only that member', () => {
  assert.deepEqual(ids(engine().dispatchTargets('group', ['m-a'])), ['m-a']);
});

test('disabled members, missing bots and foreign members are never dispatched', () => {
  assert.deepEqual(engine().dispatchTargets('group', ['m-off']), []);
  assert.deepEqual(engine().dispatchTargets('group', ['m-orphan']), []);
  assert.deepEqual(engine().dispatchTargets('group', ['m-other']), []);
});

test('repeated mentions collapse to one target', () => {
  assert.deepEqual(ids(engine().dispatchTargets('group', ['m-a', 'm-a'])), ['m-a']);
});
