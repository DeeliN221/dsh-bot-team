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

test('default group settings answer everyone: an unmentioned message reaches every enabled bot', () => {
  assert.equal(DEFAULT_GROUP_SETTINGS.replyAllWithoutMention, true);
  assert.deepEqual(ids(engine().dispatchTargets('group', [])), ['m-a', 'm-b']);
});

test('a missing settings record falls back to the default (全员应答) instead of the legacy silence', () => {
  assert.deepEqual(normalizeGroupSettings(undefined), { replyAllWithoutMention: true });
  assert.deepEqual(readGroupSettings({ getMeta: () => undefined }, 'group'), { replyAllWithoutMention: true });
});

test('an explicit mention still wins and never fans out to the rest', () => {
  assert.deepEqual(ids(engine().dispatchTargets('group', ['m-a'])), ['m-a']);
});

test('a group that switches the mode off keeps the historical silence', () => {
  assert.deepEqual(engine({ replyAllWithoutMention: false }).dispatchTargets('group', []), []);
});

test('disabled members and members without a bot are never addressed by the fan-out', () => {
  assert.deepEqual(ids(engine().dispatchTargets('group', [])), ['m-a', 'm-b']);
});

test('mentions of disabled, botless or foreign members dispatch to nobody (and never fan out)', () => {
  assert.deepEqual(engine().dispatchTargets('group', ['m-off']), []);
  assert.deepEqual(engine().dispatchTargets('group', ['m-orphan']), []);
  assert.deepEqual(engine().dispatchTargets('group', ['m-other']), []);
});

test('repeated mentions collapse to one target', () => {
  assert.deepEqual(ids(engine().dispatchTargets('group', ['m-a', 'm-a'])), ['m-a']);
});
