import assert from 'node:assert/strict';
import test from 'node:test';
import { loadClient, plain } from './client-harness.js';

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
