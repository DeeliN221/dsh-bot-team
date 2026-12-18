import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BotTeamService } from '../host/service.js';
import { offlineUpdateDependencies } from './update-check-fixture.js';
import { resolveConfig } from '../host/util.js';

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'bot-team-message-idempotency-')));
  const records = new Map();
  const storage = { beforePut: null, failPut: null };
  const storageRoot = path.join(root, 'storages');
  const domain = {
    unit: { constructor: { name: 'PerRecordJsonUnit' }, descriptor: { name: 'bot_team', layout: 'per-record' }, dir: path.join(storageRoot, 'bot_team') },
    table(name) {
      if (!records.has(name)) records.set(name, new Map());
      const table = records.get(name);
      return {
        entries: () => [...table].map(([key, value]) => [key, structuredClone(value)]),
        async put(key, value) {
          const snapshot = structuredClone(value);
          await storage.beforePut?.(name, snapshot);
          if (storage.failPut?.(name, snapshot)) throw new Error('disk write failed: ' + name);
          table.set(key, snapshot);
        },
        async delete(key) { table.delete(key); },
      };
    },
    async close() {},
  };
  const activity = { capability: () => ({ supported: true, missing: [] }), collect: () => [] };
  const adapter = { capability: (...args) => activity.capability(...args), collect: (args) => activity.collect(args) };
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    storageDomain: {
      config: { backend: 'json' },
      ctx: { storage: { backend: { get: () => ({ constructor: { name: 'JsonStorageBackend' }, root: storageRoot }) } } },
      open: async () => domain, get: () => undefined,
    },
    connection: { fetch: { register: () => () => {} } },
    tools: { register: () => () => {} }, on: () => () => {},
    get: (name) => name === 'botTeamNativeActivity' ? adapter : name === 'skills' ? { list: async () => [] } : undefined,
    agents: { get: () => undefined, create() { assert.fail('Unexpected agent creation'); } },
  };
  const config = resolveConfig({ dataDir: path.join(root, 'data'), defaultCwd: root, migrateLegacyLayout: false, autoDispatchReady: true });
  const frames = [];
  let service;
  const open = async () => {
    service = new BotTeamService(ctx, config, offlineUpdateDependencies);
    await service.ready;
    for (const current of service.repo.allGroups()) service.bus.subscribe(current.groupId, (frame) => frames.push(structuredClone(frame)));
    // Never run a real model turn in these persistence-focused tests.
    t.mock.method(service.engine, 'pump', () => {});
    return service;
  };
  await open();
  const bot = await service.createBot({ name: 'Alpha', provider: 'mock', model: 'mock' });
  const group = await service.createGroup({ title: 'Idempotent team' });
  const member = await service.addMember({ groupId: group.groupId, botId: bot.botId });
  service.bus.subscribe(group.groupId, (frame) => frames.push(structuredClone(frame)));
  t.after(async () => {
    storage.beforePut = null;
    storage.failPut = null;
    service.engine.running.clear();
    service.engine.queue = [];
    service.engine.pendingWork.clear();
    service.pool.preparing.clear();
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  });
  const f = {
    root, records, storage, frames, group, member, bot,
    get service() { return service; },
    get repo() { return service.repo; },
    async restart() {
      await service.dispose();
      await open();
      return f;
    },
    request(text = 'Hello', extra = {}) {
      return {
        groupId: group.groupId,
        expectedConversationId: service.repo.getGroup(group.groupId).activeConversationId,
        text,
        mentions: [member.membershipId],
        ...extra,
      };
    },
  };
  return f;
}

test('message.post with requestId persists accepted targets and replays the original result', async (t) => {
  const f = await fixture(t);
  const requestId = 'send-1';
  const first = await f.service.dispatch('message.post', f.request('Hello', { requestId }));
  assert.equal(first.duplicate, false);
  assert.equal(first.requestId, requestId);
  assert.deepEqual(first.accepted, [f.member.membershipId]);
  assert.equal(first.message.requestId, requestId);
  assert.equal(first.message.requestDigest?.length, 64);
  assert.deepEqual(first.message.accepted, [f.member.membershipId]);
  await f.repo.flushGroupWrites(f.group.groupId);
  assert.equal(f.records.get('messages').get(first.message.messageId).requestId, requestId);
  assert.equal(f.frames.filter((frame) => frame.type === 'message.added').length, 1);
  assert.equal(f.service.engine.queue.length, 1);
  assert.equal(f.service.capabilitiesPayload().sendIdempotency, true);

  const second = await f.service.dispatch('message.post', f.request('Hello', { requestId }));
  assert.equal(second.duplicate, true);
  assert.equal(second.requestId, requestId);
  assert.equal(second.message.messageId, first.message.messageId);
  assert.deepEqual(second.accepted, [f.member.membershipId]);
  assert.equal(f.repo.messagesOf(f.group.groupId).length, 1);
  assert.equal(f.frames.filter((frame) => frame.type === 'message.added').length, 1);
  assert.equal(f.service.engine.queue.length, 1, 'A replay must not enqueue another job');
});

test('concurrent requests with the same requestId create and enqueue only once', async (t) => {
  const f = await fixture(t);
  const input = f.request('Concurrent', { requestId: 'send-concurrent' });
  const results = await Promise.all(Array.from({ length: 4 }, () => f.service.dispatch('message.post', input)));
  assert.equal(results.filter((result) => result.duplicate === false).length, 1);
  assert.equal(results.filter((result) => result.duplicate === true).length, 3);
  assert.equal(new Set(results.map((result) => result.message.messageId)).size, 1);
  assert.ok(results.every((result) => result.accepted[0] === f.member.membershipId));
  assert.equal(f.repo.messagesOf(f.group.groupId).length, 1);
  assert.equal(f.frames.filter((frame) => frame.type === 'message.added').length, 1);
  assert.equal(f.service.engine.queue.length, 1);
});

test('stopping a group or member cancels admissions that are still being persisted', async (t) => {
  const f = await fixture(t);
  for (const stop of ['group', 'member']) {
    let entered, release;
    const writing = new Promise(resolve => { entered = resolve; });
    const held = new Promise(resolve => { release = resolve; });
    const payload = f.request(`Stop ${stop}`, { requestId: 'send-stop-' + stop });
    f.storage.beforePut = (table, value) => {
      if (table === 'messages' && value.requestId === payload.requestId) {
        entered();
        return held;
      }
    };
    const send = f.service.dispatch('message.post', payload);
    try {
      await writing;
      assert.equal(f.service.engine.hasPendingWork(f.group.groupId), true);
      const stopped = stop === 'group' ? f.service.engine.stopGroup(f.group.groupId) : f.service.engine.stopMember(f.member.membershipId);
      assert.equal(stopped.stopped, 1);
    } finally { release(); }
    const result = await send;
    assert.ok(f.repo.getMessage(result.message.messageId));
    assert.equal(f.service.engine.hasPendingWork(f.group.groupId), false);
    assert.equal(f.service.engine.queue.length, 0);
    assert.equal((await f.service.dispatch('message.post', payload)).duplicate, true);
    assert.equal(f.service.engine.queue.length, 0);
    f.storage.beforePut = null;
  }
  await f.service.dispatch('message.post', f.request('New send', { requestId: 'send-after-stop' }));
  assert.equal(f.service.engine.queue.length, 1, 'a later send can still start');
});

test('reusing a requestId with different content conflicts without side effects', async (t) => {
  const f = await fixture(t);
  const requestId = 'send-conflict';
  const first = await f.service.dispatch('message.post', f.request('Original', { requestId }));
  await assert.rejects(
    f.service.dispatch('message.post', f.request('Changed', { requestId })),
    (error) => error.code === 'conflict',
  );
  assert.equal(f.repo.messagesOf(f.group.groupId).length, 1);
  assert.equal(f.repo.messagesOf(f.group.groupId)[0].messageId, first.message.messageId);
  assert.equal(f.frames.filter((frame) => frame.type === 'message.added').length, 1);
  assert.equal(f.service.engine.queue.length, 1);
});

test('the requestId is scoped to group and conversation and cannot bypass conversation protection', async (t) => {
  const f = await fixture(t);
  const requestId = 'send-scope';
  const first = await f.service.dispatch('message.post', f.request('Scoped', { requestId, mentions: [] }));
  const oldConversationId = f.request().expectedConversationId;
  const newer = await f.service.dispatch('conversation.new', {
    groupId: f.group.groupId, expectedConversationId: oldConversationId, requestId: 'new-conversation',
  });
  await assert.rejects(
    f.service.dispatch('message.post', { ...f.request('Scoped', { requestId, mentions: [] }), expectedConversationId: oldConversationId }),
    (error) => error.code === 'stale-conversation',
  );
  const replay = await f.service.dispatch('message.post', f.request('Scoped', { requestId, mentions: [] }));
  assert.equal(replay.duplicate, false);
  assert.notEqual(replay.message.messageId, first.message.messageId);
  assert.equal(replay.message.conversationId, newer.currentConversationId);
});

test('a persisted requestId still replays after a service restart', async (t) => {
  const f = await fixture(t);
  const requestId = 'send-restart';
  const first = await f.service.dispatch('message.post', f.request('Durable', { requestId }));
  await f.repo.flushGroupWrites(f.group.groupId);
  await f.restart();
  assert.equal(f.frames.filter((frame) => frame.type === 'message.added').length, 1);
  const replay = await f.service.dispatch('message.post', f.request('Durable', { requestId }));
  assert.equal(replay.duplicate, true);
  assert.equal(replay.message.messageId, first.message.messageId);
  assert.deepEqual(replay.accepted, [f.member.membershipId]);
  assert.equal(f.repo.messagesOf(f.group.groupId).length, 1);
  assert.equal(f.frames.filter((frame) => frame.type === 'message.added').length, 1);
  assert.equal(f.service.engine.queue.length, 0);
});

test('a failed message write rejects, leaves no side effects, and can be retried with the same requestId', async (t) => {
  const f = await fixture(t);
  const requestId = 'send-retry';
  let failures = 0;
  f.storage.failPut = (name) => {
    if (name !== 'messages' || failures > 0) return false;
    failures += 1;
    return true;
  };
  await assert.rejects(
    f.service.dispatch('message.post', f.request('Retry me', { requestId })),
    /disk write failed/,
  );
  assert.equal(f.repo.messagesOf(f.group.groupId).length, 0);
  assert.equal(f.frames.filter((frame) => frame.type === 'message.added').length, 0);
  assert.equal(f.service.engine.queue.length, 0);
  f.storage.failPut = null;
  const retried = await f.service.dispatch('message.post', f.request('Retry me', { requestId }));
  assert.equal(retried.duplicate, false);
  assert.equal(retried.requestId, requestId);
  assert.equal(f.repo.messagesOf(f.group.groupId).length, 1);
  assert.equal(f.frames.filter((frame) => frame.type === 'message.added').length, 1);
  assert.equal(f.service.engine.queue.length, 1);
  assert.equal(f.records.get('messages').get(retried.message.messageId).text, 'Retry me');
});

test('posts without a requestId keep the legacy synchronous engine shape', async (t) => {
  const f = await fixture(t);
  const conversationId = f.repo.getGroup(f.group.groupId).activeConversationId;
  const result = f.service.engine.postHumanMessage({
    groupId: f.group.groupId,
    text: 'Legacy',
    mentions: [],
    expectedConversationId: conversationId,
  });
  assert.equal(typeof result.then, 'undefined');
  assert.deepEqual(Object.keys(result).sort(), ['accepted', 'message']);
  assert.deepEqual(result.accepted, []);
  assert.equal(result.message.requestId, undefined);
  assert.equal(result.message.requestDigest, undefined);
  assert.equal(result.message.accepted, undefined);
  await f.repo.flushGroupWrites(f.group.groupId);
  assert.equal(f.records.get('messages').get(result.message.messageId).text, 'Legacy');
});

test('a deleted requestId stays deleted after retry and restart without resurrecting the message', async (t) => {
  const f = await fixture(t);
  const first = await f.service.dispatch('message.post', f.request('Delete me', { requestId: 'send-delete' }));
  await f.repo.flushGroupWrites(f.group.groupId);
  await f.repo.deleteMessageStrict(first.message.messageId);
  await assert.rejects(
    f.service.dispatch('message.post', f.request('Delete me', { requestId: 'send-delete' })),
    { code: 'conflict' },
  );
  assert.equal(f.repo.messagesOf(f.group.groupId).length, 0);
  assert.equal(f.frames.filter((frame) => frame.type === 'message.added').length, 1);
  assert.equal(f.service.engine.queue.length, 1);
  await f.restart();
  assert.equal(f.repo.messagesOf(f.group.groupId).length, 0);
  await assert.rejects(
    f.service.dispatch('message.post', f.request('Delete me', { requestId: 'send-delete' })),
    { code: 'conflict' },
  );
  assert.equal(f.repo.messagesOf(f.group.groupId).length, 0);
});

test('message pages are ordered and report hasMore for limit and sequence bounds', async (t) => {
  const f = await fixture(t);
  for (let index = 0; index < 5; index += 1) {
    await f.service.dispatch('message.post', { groupId: f.group.groupId, text: 'm' + index, mentions: [] });
  }
  const all = f.repo.messagesOf(f.group.groupId);
  assert.deepEqual(all.map((message) => message.seq), [1, 2, 3, 4, 5]);
  const latest = f.repo.messagesPage(f.group.groupId, { limit: 2 });
  assert.deepEqual(latest.messages.map((message) => message.seq), [4, 5]);
  assert.equal(latest.hasMore, true);
  const earlier = f.repo.messagesPage(f.group.groupId, { limit: 2, beforeSeq: 4 });
  assert.deepEqual(earlier.messages.map((message) => message.seq), [2, 3]);
  assert.equal(earlier.hasMore, true);
  const after = f.repo.messagesPage(f.group.groupId, { limit: 2, afterSeq: 3 });
  assert.deepEqual(after.messages.map((message) => message.seq), [4, 5]);
  assert.equal(after.hasMore, false);
});

test('a direct chat bootstrap read succeeds without undefined helper references', async (t) => {
  const f = await fixture(t);
  const response = await f.service.handleBootstrap(
    new Request('http://localhost/api/bot-team.bootstrap?view=chat&groupId=' + encodeURIComponent(f.group.groupId)),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.view, 'chat');
  assert.equal(body.group.groupId, f.group.groupId);
  assert.ok(Array.isArray(body.messagesPage.messages));
  assert.ok(Array.isArray(body.group.queue.runningTaskIds));
});

test('failure to persist a deleted request receipt leaves its original message intact', async (t) => {
  const f = await fixture(t);
  const payload = f.request('Keep on storage failure', { requestId: 'send-delete-failure', mentions: [] });
  const first = await f.service.dispatch('message.post', payload);
  f.storage.failPut = name => name === 'meta';
  await assert.rejects(f.repo.deleteMessageStrict(first.message.messageId), /disk write failed: meta/);
  assert.equal(f.records.get('messages').get(first.message.messageId).text, payload.text);
  assert.equal(f.repo.getMessage(first.message.messageId).messageId, first.message.messageId);
  assert.equal((await f.service.dispatch('message.post', payload)).duplicate, true);
  f.storage.failPut = null;
  await f.repo.deleteMessageStrict(first.message.messageId);
  await f.restart();
  await assert.rejects(f.service.dispatch('message.post', payload), { code: 'conflict' });
});

test('lightweight chat and sidebar can load while native warmup and model listing are unavailable', async (t) => {
  const f = await fixture(t);
  const service = f.service;
  const originalReady = service.ready;
  service.ready = new Promise(() => {});
  t.mock.method(service, 'conversationBlockers', () => assert.fail('native blockers cannot be read by lightweight views'));
  t.mock.method(service, 'getModelCatalog', () => assert.fail('lightweight views cannot wait for models'));
  t.mock.method(f.repo, 'messagesOf', () => assert.fail('chat pagination cannot copy all history'));
  try {
    for (const query of ['view=sidebar', 'view=chat&groupId=' + f.group.groupId]) {
      const response = await service.handleBootstrap(new Request('http://localhost/api/bot-team.bootstrap?' + query));
      assert.equal(response.status, 200);
      const result = await response.json();
      if (result.view === 'chat') {
        assert.equal(result.conversation.blockersStatus, 'checking');
        assert.equal(result.conversation.canStartConversation, null);
      }
    }
  } finally {
    service.ready = originalReady;
  }
});
