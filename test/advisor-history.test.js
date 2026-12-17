import assert from 'node:assert/strict';
import test from 'node:test';
import { loadClient, plain, text, walk } from './client-harness.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function historyShell({ workspaces, sessions, navigation, openSession = () => {}, events = async () => ({ ok: false }) }) {
  const ctx = {
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') ctx.disposers.push(dispose); return () => {}; },
    disposers: [],
    get(key) { return { workspaces, sessions }[key] ?? null; },
    locale: {
      register: () => () => {},
      bind: () => (key, params) => params
        ? key.replace(/\{(\w+)\}/g, (_, name) => params[name] ?? '') : key,
      getSnapshot: () => ({ active: 'zh' }),
      subscribe: () => () => {},
    },
    slots: { inject(name, fn) { fn(); }, register() { return () => {}; }, entries() { return []; } },
    uiWorkspace: { openSession },
    remote: { session: { events } },
  };
  const fetch = async url => {
    assert.match(String(url), /view=navigation/);
    return { ok: true, status: 200, json: async () => navigation };
  };
  return { ctx, fetch, dispose() { for (const dispose of ctx.disposers.splice(0)) dispose(); } };
}

const tree = () => ({ phase: 'ready', archivedSessionIds: ['old'], items: [
  { workspaceId: 'root', title: 'Team', path: '/team', sessionIds: ['im', 'private', 'child', 'session-botteam-a'] },
  { workspaceId: 'empty', title: 'Empty', path: '/team/empty', sessionIds: [] },
  { workspaceId: 'job', title: 'Weekly', path: '/team/scheduled/task', sessionIds: ['old'] },
  { workspaceId: 'other', title: 'Team', path: '/team-2', sessionIds: ['unrelated'] },
] });

test('the history catalog needs both live lists and only shows visible top-level advisor sessions', () => {
  const { advisorRows } = loadClient();
  const byId = {
    im: { displayTitle: 'Question', projectionValues: { dshImChannel: 'weixin' }, updatedAt: 2 },
    old: { title: 'Summary', updatedAt: 3 }, private: {}, child: { parentId: 'im' }, 'session-botteam-a': {}, unrelated: {},
  };
  const sessions = { phase: 'ready', ids: Object.keys(byId).filter(id => id !== 'private'), byId };
  assert.equal(advisorRows(tree(), {}, 'root'), null);
  assert.deepEqual(plain(advisorRows(tree(), sessions, 'missing')), []);
  const rows = plain(advisorRows(tree(), sessions, 'root'));
  assert.deepEqual(rows.map(r => r.id), ['old', 'im']);
  assert.equal(rows[0].scheduled && rows[0].archived && rows[1].im, true);
  assert.equal(rows[0].label, 'Team · Weekly');
});

test('workspace filter tracks empty descendants, unrelated prefixes, group removal and plugin disposal', () => {
  let source, update, removed = false, released = false;
  const style = { dataset: {}, remove() { removed = true; } };
  const client = loadClient({ document: { createElement: () => style, head: { appendChild() {} } }, CSS: { escape: String } });
  const ws = tree();
  const ctx = {
    get: () => ({ list: { getSnapshot: () => ws, subscribe: fn => { update = fn; return () => { update = null; }; } } }),
    uiWorkspace: { registerSidebarHiddenSessions: value => { source = value; return () => { released = true; }; } },
  };
  const stop = client.installAdvisorFilter(ctx, []);
  assert.equal(source, undefined);
  assert.equal(update, undefined);
  client.teamLink.publish({ groups: [{ advisorWorkspaceId: 'root' }] });
  assert.match(style.textContent, /workspace:empty/);
  assert.doesNotMatch(style.textContent, /workspace:other/);
  const before = source.getSnapshot();
  update();
  assert.equal(source.getSnapshot(), before);
  assert.ok(before.includes('old') && !before.includes('unrelated'));
  ws.items[1].sessionIds.push('new');
  update();
  assert.ok(source.getSnapshot().includes('new'));
  client.teamLink.publish({ groups: [] });
  assert.equal(style.textContent, '');
  assert.equal(source.getSnapshot().length, 0);
  assert.ok(removed && released && !update);
  removed = released = false;
  client.teamLink.publish({ groups: [{ advisorWorkspaceId: 'root' }] });
  assert.ok(update && source.getSnapshot().includes('new'));
  stop();
  assert.ok(removed && released && !update);
});

test('paged history joins completed replies once and omits tools, system messages and interrupted turns', () => {
  const { advisorTranscript } = loadClient();
  const record = (seq, type, data) => ({ event: { seq, type, data, surfaceOp: 'append' } });
  const content = text => [{ type: 'text', text }, { type: 'reasoning', text: 'hidden' }];
  const reply = (seq, turn, msg, extra) => record(seq, 'assistant/message', { turn, message: { content: content(msg) }, ...extra });
  const end = (seq, turn) => record(seq, 'turn/end', { turn, reason: { kind: 'completed' } });
  const current = advisorTranscript([end(6, 1), reply(7, 2, 'partial'), reply(8, 2, '', { interrupted: true }), end(9, 2),
    reply(10, 3, 'draft'), record(11, 'assistant/message', { turn: 3, message: { content: [{ type: 'tool-call' }] } }), end(12, 3)]);
  assert.equal(current.messages.length, 0);
  const earlier = advisorTranscript([
    record(1, 'user/message', { source: { kind: 'system' }, content: content('secret') }),
    record(2, 'user/message', { source: { kind: 'user' }, content: content('Question') }),
    record(3, 'tool/result', { text: 'secret' }), reply(4, 1, 'progress'), reply(5, 1, 'Answer'), end(6, 1),
  ], current.entries);
  assert.deepEqual(plain(earlier.messages.map(m => m.text)), ['Question', 'Answer']);
  assert.doesNotMatch(JSON.stringify(earlier), /secret|hidden/);
});

test('advisor paths normalize platform roots and reject ambiguous or relative forms', () => {
  const { advisorPath, advisorWithin } = loadClient();
  assert.equal(advisorPath('/team/'), '/team');
  assert.equal(advisorPath('/Team/./A/../B'), '/Team/B');
  assert.equal(advisorPath('/'), '/');
  assert.equal(advisorPath('C:\\Team\\Sub'), 'c:/team/sub');
  assert.equal(advisorPath('C:/Team/'), 'c:/team');
  assert.equal(advisorPath('\\\\Server\\Share\\Dir'), '//server/share/dir');
  assert.equal(advisorPath('\\team'), null, 'a single leading backslash is not a root');
  assert.equal(advisorPath('C:'), null, 'a bare drive does not identify a directory');
  assert.equal(advisorPath('C:foo'), null);
  assert.equal(advisorPath('team'), null);
  assert.equal(advisorPath('../team'), null);
  assert.equal(advisorPath(''), null);
  assert.equal(advisorPath(null), null);
  assert.equal(advisorPath(' /team'), null, 'paths are not silently trimmed');
  assert.equal(advisorWithin('/team', '/team'), true);
  assert.equal(advisorWithin('/team/', '/team/sub'), true);
  assert.equal(advisorWithin('/team', '/team-2'), false);
  assert.equal(advisorWithin('/', '/anything'), true);
  assert.equal(advisorWithin('/team', 'relative'), false);
  assert.equal(advisorWithin(null, '/team'), false);
});

test('an explicit advisor path filters unregistered sessions and ignores lookalike prefixes', () => {
  const { advisorRows } = loadClient();
  const sessions = { phase: 'ready', ids: ['unregistered', 'sub', 'wrong', 'missing', 'im'], byId: {
    unregistered: { cwd: '/team', displayTitle: 'Loose', projectionValues: { dshImChannel: 'weixin' }, updatedAt: 5 },
    sub: { cwd: '/team/sub', title: 'Sub dir', updatedAt: 4 },
    wrong: { cwd: '/team-2', title: 'Wrong root', updatedAt: 3 },
    missing: { title: 'No directory', updatedAt: 2 },
    im: { title: 'Question', updatedAt: 1 },
  } };
  const rows = advisorRows(tree(), sessions, null, '/team');
  assert.deepEqual(plain(rows.map(row => row.id)), ['unregistered', 'sub', 'im']);
  assert.deepEqual(plain(advisorRows(tree(), sessions, null, 'relative')), []);
  assert.deepEqual(plain(advisorRows(tree(), sessions, null, '/legacy')), []);
  assert.deepEqual(plain(advisorRows(tree(), sessions, 'root', '/team').map(row => row.id)), ['unregistered', 'sub', 'im']);
});

test('an older configured path still works when the workspace root changed and Windows paths match', () => {
  const { advisorRows } = loadClient();
  const sessions = { phase: 'ready', ids: ['legacy', 'oldcwd'], byId: {
    legacy: { cwd: '/legacy/sub', title: 'Legacy', updatedAt: 2 },
    oldcwd: { cwd: '/team', title: 'Old root', updatedAt: 1 },
  } };
  assert.deepEqual(plain(advisorRows(tree(), sessions, null, '/legacy').map(row => row.id)), ['legacy']);
  const windows = { phase: 'ready', archivedSessionIds: [], items: [
    { workspaceId: 'root', title: 'Team', path: 'C:\\Team', sessionIds: ['root'] },
    { workspaceId: 'job', title: 'Weekly', path: 'C:/Team/Scheduled/Weekly', sessionIds: ['job'] },
  ] };
  const records = { phase: 'ready', ids: ['root', 'job'], byId: {
    root: { title: 'Root', updatedAt: 1 },
    job: { title: 'Job', updatedAt: 2 },
  } };
  const rows = advisorRows(windows, records, 'root');
  assert.deepEqual(plain(rows.map(row => row.id)), ['job', 'root']);
  assert.equal(rows[0].scheduled, true);
  assert.equal(rows[0].label, 'Team · Weekly');
});

test('history refuses missing or non-array group data and mismatched capabilities without throwing', async () => {
  const cases = [
    ['missing groups', { groups: undefined }],
    ['object groups', { groups: { root: { groupId: 'hub', advisorWorkspaceId: 'root' } } }],
    ['empty groups', { groups: [] }],
    ['other advisor root', { groups: [{ groupId: 'hub', advisorWorkspaceId: 'other' }] }],
    ['disabled capability', { capabilities: { advisorWorkspace: false }, groups: [{ groupId: 'hub', advisorWorkspaceId: 'root' }] }],
  ];
  for (const [name, overrides] of cases) {
    const workspaces = { list: { getSnapshot: () => ({ phase: 'ready', archivedSessionIds: [], items: [] }), subscribe: () => () => {} } };
    const sessions = { list: { getSnapshot: () => ({ phase: 'ready', ids: [], byId: {} }), subscribe: () => () => {} } };
    const shell = historyShell({
      workspaces, sessions,
      navigation: { ok: true, capabilities: { advisorWorkspace: true }, config: { advisorWorkspacePath: null }, groups: [], ...overrides },
    });
    const client = loadClient({ fetch: shell.fetch, lifecycleEffects: true });
    client.apply(shell.ctx);
    const props = { workspaceId: 'root', workspacePath: null, onClose() {} };
    client.render(client.AdvisorHistory, props);
    client.flushEffects();
    await flush();
    const tree = client.render(client.AdvisorHistory, props);
    const alert = walk(tree).find(node => node.props?.role === 'alert');
    assert.ok(alert, `${name}: alert is rendered`);
    assert.match(text(alert), /无法读取会话/);
    assert.equal(walk(tree).some(node => node.type === 'dialog' && node.props?.onCancel === props.onClose), true);
    client.unmount();
    shell.dispose();
  }
});

test('an invalid explicit advisor path does not discard the configured root', async () => {
  let notify = null;
  const workspaces = { list: {
    getSnapshot: () => ({ phase: 'ready', archivedSessionIds: [], items: [] }),
    subscribe: () => () => {},
  } };
  const sessions = { list: {
    getSnapshot: () => ({ phase: 'ready', ids: ['loose'], byId: {
      loose: { title: 'Loose', cwd: '/team/docs', updatedAt: 1 },
    } }),
    subscribe(fn) { notify = fn; return () => { notify = null; }; },
  } };
  const shell = historyShell({
    workspaces, sessions,
    navigation: { ok: true, capabilities: { advisorWorkspace: true }, config: { advisorWorkspacePath: '/team' }, groups: null },
  });
  const client = loadClient({ fetch: shell.fetch, lifecycleEffects: true });
  client.apply(shell.ctx);
  const props = { workspaceId: 'missing', workspacePath: 'relative', onClose() {} };
  client.render(client.AdvisorHistory, props);
  client.flushEffects();
  await flush();
  let tree = client.render(client.AdvisorHistory, props);
  assert.equal(walk(tree).some(node => node.props?.role === 'alert'), false);
  assert.match(text(tree), /Loose/);
  assert.equal(typeof notify, 'function', 'the authorized history subscribes to session changes');
  notify();
  tree = client.render(client.AdvisorHistory, props);
  assert.match(text(tree), /Loose/);
  client.unmount();
  shell.dispose();
});
