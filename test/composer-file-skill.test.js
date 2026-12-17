import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient, walk, text, plain } from './client-harness.js';

const noop = () => {};
const now = Date.now();

function state(overrides = {}) {
  return {
    statusByMember: {},
    bots: [],
    members: [],
    ...overrides,
  };
}

function composerProps(overrides = {}) {
  return {
    state: state(),
    dispatch: noop,
    group: { groupId: 'g1', kind: 'group', title: '群聊' },
    members: [],
    bots: [],
    replyTarget: null,
    userProfile: null,
    onClearReply: noop,
    onSent: noop,
    onResize: noop,
    ...overrides,
  };
}

test('file and skill trigger helpers normalize names, queries and sizes', () => {
  const client = loadClient();
  assert.equal(client.formatFileSize(0), '0 B');
  assert.equal(client.formatFileSize(1536), '1.5 KB');
  assert.equal(client.formatFileSize(10 * 1024 * 1024), '10 MB');
  assert.equal(client.formatFileSize(-1), '');
  assert.equal(client.formatFileSize('nope'), '');

  assert.deepEqual(plain(client.findSkillTrigger('/', 1)), { start: 0, query: '' });
  assert.deepEqual(plain(client.findSkillTrigger('请 /off', 6)), { start: 2, query: 'off' });
  assert.deepEqual(plain(client.findSkillTrigger('hello /office-doc', 'hello /office-doc'.length)), { start: 6, query: 'office-doc' });
  assert.equal(client.findSkillTrigger('https://', 8), null);
  assert.equal(client.findSkillTrigger('a / b', 5), null);
  assert.equal(client.findSkillTrigger('/office ', 8), null);
  assert.equal(client.findSkillTrigger('x@y', 3), null);

  const skills = [
    { name: 'office' },
    { name: 'office-docx' },
    { name: 'pdf' },
    { name: 'data-analysis' },
  ];
  assert.deepEqual(plain(client.rankSkills(skills, '').map((skill) => skill.name)), ['office', 'office-docx', 'pdf', 'data-analysis']);
  assert.deepEqual(plain(client.rankSkills(skills, 'off').map((skill) => skill.name)), ['office', 'office-docx']);
  assert.deepEqual(plain(client.rankSkills(skills, 'odx').map((skill) => skill.name)), ['office-docx']);
  assert.deepEqual(plain(client.rankSkills(skills, 'zzz')), []);
});

test('the plus menu only offers attachments, including while a bot replies', () => {
  for (const kind of ['group', 'direct', 'advisor']) {
    for (const running of [false, true]) {
      const client = loadClient();
      const props = composerProps({
        group: { groupId: 'g1', kind: kind === 'direct' ? 'direct' : 'group', title: 'Timi',
          ...(kind === 'advisor' ? { advisorWorkspaceId: 'root', workspaceCwd: '/project' } : {}) },
        members: [{ membershipId: 'm1', botId: 'b1', groupId: 'g1' }],
        bots: [{ botId: 'b1', name: 'Timi' }],
        state: state({ statusByMember: running ? { m1: 'running' } : {} }),
      });
      const nodes = () => walk(client.render(client.Composer, props));
      const plus = () => nodes().find(n => n.type === 'button' && n.props['aria-label'] === '添加附件');
      assert.equal(plus().props['aria-haspopup'], 'menu');
      plus().props.onClick();
      const menu = nodes().find(n => n.props.role === 'menu');
      const items = walk(menu).filter(n => n.props.role === 'menuitem');
      assert.deepEqual(items.map(n => n.props['aria-label'] || text(n)), ['文件', '文件夹']);
      assert.equal(text(menu), running ? '文件文件夹任务进行中' : '文件文件夹');
      assert.equal(items[1].props.disabled, running);
      assert.equal(nodes().some(n => n.type === 'button' && n.props['aria-label'] === '停止回复'), running);
      assert.ok(!nodes().some(n => n.type === 'button' && text(n).includes('正在回复')));
      const input = nodes().find(n => n.type === 'input' && n.props.type === 'file');
      assert.equal(input.props.multiple, true);
      let clicks = 0;
      input.props.ref.current = { click() { clicks++; } };
      items[0].props.onClick();
      assert.equal(clicks, 1);
      assert.equal(plus().props['aria-expanded'], false);
    }
  }
});

test('typing @ opens member suggestions only in groups', () => {
  for (const kind of ['group', 'direct']) {
    const client = loadClient();
    const props = composerProps({
      group: { groupId: 'g1', kind, title: 'Timi' },
      members: [{ membershipId: 'm1', botId: 'b1', groupId: 'g1' }],
      bots: [{ botId: 'b1', name: 'Timi' }],
    });
    const nodes = () => walk(client.render(client.Composer, props));
    const input = nodes().find(n => n.type === 'textarea');
    if (kind === 'direct') assert.equal(input.props.placeholder, '给 Timi 发消息…');
    input.props.onChange({ target: { value: '@', selectionStart: 1 } });
    const options = nodes().filter(n => n.props.role === 'option');
    assert.deepEqual(options.map(n => text(n)), kind === 'direct' ? [] : ['Timi']);
  }
});

test('advisor groups retain their project path when editing settings', () => {
  const group = { ...composerProps().group, advisorWorkspaceId: 'root', workspaceCwd: '/project' };
  const form = loadClient().GroupFormDialog({ group, folders: [], onSaved: noop, onClose: noop });
  assert.ok(walk(form).some(node => node.type === 'input' && node.props.value === '/project'));
});

test('typing / fetches and opens the user-invocable skill picker', async () => {
  const calls = [];
  const client = loadClient({
    fetch: async (url) => {
      calls.push(String(url));
      return {
        status: 200,
        json: async () => ({
          ok: true,
          skills: [
            { name: 'office', description: 'Office documents', modelInvocable: true },
            { name: 'manual', description: 'Manual only', modelInvocable: false },
          ],
        }),
      };
    },
  });
  const props = composerProps();
  let tree = client.render(client.Composer, props);
  const input = walk(tree).find((node) => node.type === 'textarea');
  input.props.onChange({ target: { value: '/off', selectionStart: 4 } });
  await new Promise((resolve) => setTimeout(resolve, 10));
  tree = client.render(client.Composer, props);
  const rendered = text(tree);
  assert.match(rendered, /选择指令或 Skill/);
  assert.match(rendered, /office/);
  assert.doesNotMatch(rendered, /Manual only/);
  assert.ok(calls.some((url) => url.includes('/api/bot-team.skills?groupId=g1')));
  assert.equal(walk(tree).filter((node) => node.props && node.props.role === 'option').length, 1);
});

test('message rows render durable attachment cards', () => {
  const client = loadClient();
  const message = {
    messageId: 'm1',
    groupId: 'g1',
    seq: 1,
    author: { type: 'human', name: '用户' },
    kind: 'chat',
    text: '',
    mentions: [],
    attachments: [
      { attachmentId: 'sha256:' + 'a'.repeat(64), name: 'brief.pdf', bytes: 1536, path: '/tmp/brief.pdf' },
    ],
    status: 'done',
    createdAt: now,
  };
  const row = client.MessageRow({
    message,
    bots: [],
    allMessages: [message],
    tasks: [],
    groupStart: true,
    groupEnd: true,
    chatDisplaySettings: client.DEFAULT_CHAT_DISPLAY_SETTINGS,
  });
  const rendered = text(row);
  assert.match(rendered, /brief\.pdf/);
  assert.match(rendered, /1\.5 KB/);
  assert.match(rendered, /只读附件/);
});
