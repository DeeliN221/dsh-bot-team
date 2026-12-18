import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient, plain, text, walk } from './client-harness.js';

function baseState(client, patch = {}) {
  const state = {
    ...client.initialState,
    loading: false,
    bots: [],
    groups: [],
    members: [],
    modelCatalog: { groups: [{ id: 'm1', name: 'model-1' }], default: 'm1' },
    config: { defaultLanding: 'chat' },
    capabilities: { conversations: true, expectedConversationId: true },
    pluginInfo: { version: '1.0.0' },
    smoke: { ok: true },
    chatDisplaySettings: { mode: 'compact' },
    ...patch,
  };
  return state;
}

test('lightweight sidebar preserves omitted catalog and settings', () => {
  const { reducer, initialState } = loadClient();
  const before = {
    ...initialState,
    loading: true,
    modelCatalog: { groups: [{ id: 'm1' }], default: 'm1' },
    pluginInfo: { version: '1' },
    chatDisplaySettings: { mode: 'compact' },
    smoke: { ok: true },
    members: [{ membershipId: 'old', groupId: 'g1', running: false }],
    config: { defaultLanding: 'chat', keep: true },
    capabilities: { conversations: true, extra: true },
  };
  const data = {
    view: 'sidebar',
    bots: [{ botId: 'b1' }],
    groups: [{ groupId: 'g1', title: 'G1' }],
    folders: [],
    config: { defaultLanding: 'bot' },
    capabilities: { advisorWorkspace: true },
  };
  const next = reducer(before, { type: 'bootstrap', data });
  assert.equal(next.loading, false);
  assert.deepEqual(next.modelCatalog, before.modelCatalog, 'catalog is not wiped by sidebar');
  assert.deepEqual(next.pluginInfo, before.pluginInfo);
  assert.equal(next.chatDisplaySettings.mode, before.chatDisplaySettings.mode);
  assert.equal(next.smoke.ok, true);
  assert.equal(next.members.length, 1, 'omitted members are preserved');
  assert.equal(next.config.defaultLanding, 'bot');
  assert.equal(next.config.keep, true);
  assert.equal(next.capabilities.extra, true);
  assert.equal(next.capabilities.advisorWorkspace, true);
});

test('legacy full bootstrap still replaces catalog and settings', () => {
  const { reducer, initialState } = loadClient();
  const before = {
    ...initialState,
    loading: true,
    modelCatalog: { groups: [{ id: 'stale' }], default: 'stale' },
    pluginInfo: { version: 'old' },
    chatDisplaySettings: { mode: 'compact' },
  };
  const data = {
    bots: [{ botId: 'b1' }],
    groups: [{ groupId: 'g1' }],
    folders: [],
    members: [{ membershipId: 'mem', groupId: 'g1', running: true }],
    modelCatalog: { groups: [{ id: 'fresh' }], default: 'fresh' },
    config: { defaultLanding: 'chat' },
    capabilities: { conversations: true },
    chatDisplaySettings: undefined,
    plugin: { version: '2' },
    smoke: null,
  };
  const next = reducer(before, { type: 'bootstrap', data });
  assert.equal(next.modelCatalog.default, 'fresh');
  assert.equal(next.pluginInfo.version, '2');
  assert.equal(next.members.length, 1);
  assert.equal(next.statusByMember.mem, 'running');
});

test('chat view preserves local conversation guard and applies blockers status', () => {
  const { reducer, initialState } = loadClient();
  const before = {
    ...initialState,
    loading: false,
    activeGroupId: 'g1',
    groups: [
      { groupId: 'g1', title: 'G1', currentConversationId: 'c1', conversationVersion: 2, canStartConversation: false, conversationBlockers: [{ message: 'old blocker' }], blockersStatus: 'known', running: false },
      { groupId: 'g2', title: 'G2', currentConversationId: 'c2' },
    ],
    messagesByGroup: { g1: [{ messageId: 'm1', seq: 1 }, { messageId: 'm2', seq: 2 }] },
    deletedMessageIdsByGroup: {},
  };
  const next = reducer(before, {
    type: 'chatView',
    groupId: 'g1',
    data: {
      view: 'chat',
      groupId: 'g1',
      group: { groupId: 'g1', title: 'G1', canStartConversation: false, conversationBlockers: [{ message: 'old blocker' }] },
      conversation: { currentConversationId: 'c1', conversationVersion: 2, currentConversation: { conversationId: 'c1' }, canStartConversation: null, conversationBlockers: [], blockersStatus: 'unknown' },
      messagesPage: { messages: [{ messageId: 'm1', seq: 1 }], hasMore: false, running: true },
      members: [{ membershipId: 'mem1', groupId: 'g1', running: true }],
    },
  });
  const group = next.groups.find(item => item.groupId === 'g1');
  assert.equal(group.currentConversationId, 'c1');
  assert.equal(group.blockersStatus, 'unknown');
  assert.notEqual(group.canStartConversation, false, 'unknown blockers do not freeze into a false block');
  assert.equal(group.running, true);
  assert.equal(next.activeGroupId, 'g1');
  assert.equal(next.groups.find(item => item.groupId === 'g2').currentConversationId, 'c2');
  assert.equal(next.members.length, 1);
  assert.equal(next.members[0].membershipId, 'mem1');
});

test('unknown blockers allow local start without a persistent loading banner', () => {
  const client = loadClient();
  const state = baseState(client, {
    activeGroupId: 'g1',
    groups: [{ groupId: 'g1', title: 'G1', currentConversationId: 'c1', canStartConversation: null, blockersStatus: 'unknown' }],
  });
  const client2 = loadClient({ state });
  const tree = client2.render(client2.BotTeamPage);
  const hint = walk(tree).find(node => node.props?.className === 'bt-blocker-hint');
  assert.equal(hint, undefined, 'normal chat is usable without an indefinite status banner');
  assert.equal(client2.conversationBlockReason(state.groups[0], state.capabilities), '');
  assert.ok(client2.conversationActivityHint(state.groups[0]).includes('新建会话时将检查当前工作状态'));
});

test('replaying a stale message snapshot keeps newer SSE and deleted state', () => {
  const { reducer, initialState } = loadClient();
  let state = {
    ...initialState,
    activeGroupId: 'g1',
    groups: [{ groupId: 'g1', title: 'G1', currentConversationId: 'c1' }],
    messagesByGroup: { g1: [{ messageId: 'm1', seq: 1, content: 'old' }, { messageId: 'm2', seq: 2, content: 'sse', updatedAt: 200 }, { messageId: 'm3', seq: 3, content: 'late-sse' }] },
    deletedMessageIdsByGroup: {},
  };
  state = reducer(state, { type: 'messageDeleted', groupId: 'g1', messageId: 'm1' });
  state = reducer(state, {
    type: 'messages',
    groupId: 'g1',
    messages: [{ messageId: 'm1', seq: 1, content: 'old' }, { messageId: 'm2', seq: 2, content: 'old-snapshot', updatedAt: 100 }],
    hasMore: false,
    knownMessages: [{ messageId: 'm2', seq: 2, updatedAt: 100 }],
  });
  const messages = state.messagesByGroup.g1;
  assert.equal(messages.some(item => item.messageId === 'm1'), false, 'deleted message is not resurrected');
  assert.equal(messages.find(item => item.messageId === 'm2').content, 'sse');
  assert.equal(messages.find(item => item.messageId === 'm3').content, 'late-sse', 'messages that arrived after the GET began are kept');
});

test('initial page state reuses the sidebar index and cached snapshot without loading', () => {
  const client = loadClient();
  const bots = [{ botId: 'b1', name: 'A' }];
  const groups = [
    { groupId: 'g1', title: 'First', kind: 'group', memberIds: ['m1'] },
    { groupId: 'g2', title: 'Second', kind: 'group', memberIds: ['m2'] },
  ];
  const folders = [{ folderId: 'f1', title: 'Work', order: 0 }];
  client.teamLink.publish({ bots, groups, folders, config: { defaultLanding: 'chat' }, capabilities: { conversations: true } });
  client.teamLink.open({ kind: 'open', groupId: 'g2' });
  client.rememberGroupSnapshot('g2', {
    members: [{ membershipId: 'mem2', groupId: 'g2' }],
    messages: [{ messageId: 'm2', seq: 2 }],
    hasMore: true,
    conversations: [{ conversationId: 'c2' }],
    conversationHasMore: true,
  });
  const state = client.initialPageState(client.initialState);
  assert.equal(state.loading, false, 'cached index paints without a spinner');
  assert.equal(state.activeGroupId, 'g2', 'pending sidebar click wins over index active');
  assert.equal(plain(state.groups).length, 2);
  assert.equal(plain(state.folders)[0].title, 'Work');
  assert.equal(plain(state.members)[0].membershipId, 'mem2');
  assert.equal(plain(state.messagesByGroup.g2)[0].messageId, 'm2');
  assert.equal(state.hasMoreByGroup.g2, true);
  assert.equal(state.conversationHasMoreByGroup.g2, true);
  client.teamLink.clearIndex();
  client.clearSensitiveClientCaches();
});

test('lightweight bootstrap merges group, folder and member metadata instead of erasing it', () => {
  const { reducer, initialState } = loadClient();
  const before = {
    ...initialState,
    loading: true,
    activeGroupId: 'g1',
    groups: [{ groupId: 'g1', title: 'G1', workspaceCwd: '/work/a', currentConversationId: 'c1', conversationVersion: 2, canStartConversation: false, conversationBlockers: [{ message: 'busy' }] }],
    folders: [{ folderId: 'f1', title: 'Work', order: 3 }],
    members: [{ membershipId: 'old', groupId: 'g1', running: false }],
  };
  const next = reducer(before, {
    type: 'bootstrap',
    data: { view: 'sidebar', bots: [{ botId: 'b1' }], groups: [{ groupId: 'g1', title: 'Renamed', workspaceCwd: undefined }], folders: [{ folderId: 'f1', title: 'Renamed folder' }], config: {}, capabilities: {} },
  });
  const group = next.groups[0];
  assert.equal(group.title, 'Renamed');
  assert.equal(group.workspaceCwd, '/work/a', 'omitted workspace metadata is kept');
  assert.equal(group.currentConversationId, 'c1');
  assert.equal(plain(group.conversationBlockers)[0].message, 'busy');
  assert.equal(next.folders[0].title, 'Renamed folder');
  assert.equal(next.folders[0].order, 3, 'omitted folder metadata is kept');
  assert.equal(next.members.length, 1);
  const withoutFolders = reducer(before, {
    type: 'bootstrap',
    data: { view: 'sidebar', bots: [], groups: [], folders: undefined, config: {}, capabilities: {} },
  });
  assert.equal(withoutFolders.folders, before.folders, 'an omitted folder list keeps its exact reference');
});

test('action and direct.open helpers accept wrapped and legacy payloads', () => {
  const { actionEntity, directOpenResult } = loadClient();
  const group = { groupId: 'g1', title: 'G1' };
  assert.equal(actionEntity({ ok: true, result: { group } }, 'group'), group);
  assert.equal(actionEntity({ ok: true, result: group }, 'group'), group, 'plain entity result is returned as-is');
  assert.equal(actionEntity({ ok: true, result: null }, 'group'), null);
  const folder = { folderId: 'f1' };
  assert.equal(actionEntity({ ok: true, result: folder }, 'folder'), folder);
  assert.deepEqual(plain(directOpenResult({ ok: true, result: { groupId: 'g1', group } })), { groupId: 'g1', group });
  assert.deepEqual(plain(directOpenResult({ groupId: 'g1', group })), { groupId: 'g1', group });
  assert.deepEqual(plain(directOpenResult({ groupId: 'g1' })), { groupId: 'g1', group: { groupId: 'g1' } }, 'legacy groupId-only payload becomes the entity');
  assert.deepEqual(plain(directOpenResult(null)), { groupId: null, group: null });
});

test('a stale direct.open answer merges its group without stealing focus', async () => {
  const client = loadClient({ fetch: async () => ({ status: 200, json: async () => ({ ok: true, result: { groupId: 'dm-b', group: { groupId: 'dm-b', kind: 'direct', botId: 'b' } } }) }) });
  const link = client.createTeamLink();
  link.publish({ bots: [], groups: [{ groupId: 'g1', title: 'G1' }], folders: [] });
  const intents = [];
  link.attachPage(action => intents.push(action));
  link.open({ kind: 'open', botId: 'first' });
  link.open({ kind: 'open', botId: 'second' });
  await new Promise(resolve => setTimeout(resolve, 0));
  // The mock returns dm-b for both; only the newest click may select it.
  const selections = intents.filter(action => action.type === 'selectGroup');
  assert.equal(selections.length, 1, 'only the newest direct.open selects');
  assert.equal(selections[0].groupId, 'dm-b');
  assert.ok(link.getIndex().groups.some(group => group.groupId === 'dm-b'), 'the merged direct group stays in the sidebar index');
});

test('saving a group merges a legacy or wrapped answer into the index and reducer', () => {
  const { reducer, initialState } = loadClient();
  const state = reducer({ ...initialState, loading: false, activeGroupId: 'g1', groups: [{ groupId: 'g1', title: 'G1' }] }, {
    type: 'upsertGroup', group: { groupId: 'g2', title: 'G2' }, select: false,
  });
  assert.equal(state.groups.length, 2);
  assert.equal(state.activeGroupId, 'g1', 'select:false keeps the current chat');
  const selected = reducer(state, { type: 'upsertGroup', group: { groupId: 'g2', title: 'G2 renamed' }, select: true });
  assert.equal(selected.groups.find(group => group.groupId === 'g2').title, 'G2 renamed');
  assert.equal(selected.activeGroupId, 'g2');
  const removed = reducer(selected, { type: 'removeGroup', groupId: 'g2' });
  assert.equal(removed.groups.length, 1);
  assert.notEqual(removed.activeGroupId, 'g2');
  const withFolder = reducer({ ...initialState, folders: [{ folderId: 'f1', title: 'F1' }], groups: [{ groupId: 'g1', folderId: 'f1' }] }, {
    type: 'removeFolder', folderId: 'f1', groupIds: ['g1'],
  });
  assert.equal(withFolder.folders.length, 0);
  assert.equal(withFolder.groups[0].folderId, null);
});

test('authorization failures clear cached snapshots and the sidebar index', async () => {
  const client = loadClient({ fetch: async () => ({ status: 401, json: async () => ({ ok: false, error: { message: 'nope' } }) }) });
  client.teamLink.publish({ bots: [], groups: [{ groupId: 'g1', title: 'G1' }], folders: [] });
  client.rememberGroupSnapshot('g1', { messages: [{ messageId: 'm1' }] });
  assert.ok(client.readGroupSnapshot('g1'));
  await assert.rejects(() => client.request('/api/x'), error => error.status === 401);
  assert.equal(client.readGroupSnapshot('g1'), null);
  assert.equal(client.teamLink.getIndex(), null);
});

test('a 503 bootstrap keeps the local notice and retries a bounded number of times', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
  let calls = 0;
  const errors = [];
  const data = [];
  const controller = client_createBootstrap();
  function client_createBootstrap() {
    const client = loadClient();
    return client.createBootstrapController({
      load: async () => {
        calls += 1;
        const error = new Error('warming up');
        error.status = 503;
        throw error;
      },
      onData: value => data.push(value),
      onError: error => errors.push(error),
    });
  }
  const boot = controller;
  boot.refresh(true);
  await flush();
  assert.equal(calls, 1);
  assert.equal(errors.length, 1, 'the first failure is surfaced locally');
  t.mock.timers.tick(500);
  await flush();
  assert.equal(calls, 2);
  t.mock.timers.tick(1500);
  await flush();
  assert.equal(calls, 3);
  t.mock.timers.tick(3000);
  await flush();
  assert.equal(calls, 4);
  t.mock.timers.tick(10000);
  await flush();
  assert.equal(calls, 4, 'no unbounded retries after the third delay');
  assert.equal(errors.length, 4);
  assert.equal(data.length, 0);
  boot.dispose();
});
