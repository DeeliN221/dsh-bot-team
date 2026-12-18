import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient, walk, text, plain } from './client-harness.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const noop = () => {};
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const button = (tree, label) => walk(tree).find(node => node.type === 'button' && text(node) === label);

function fixture(props, options = {}) {
  const requests = [], saved = [], closed = [], keyHandlers = [];
  const pending = options.pending || deferred();
  const client = loadClient({
    lifecycleEffects: true,
    window: { addEventListener(type, fn) { if (type === 'keydown') keyHandlers.push(fn); }, removeEventListener() {} },
    fetch: async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      requests.push({ url, ...body });
      return options.fetch ? options.fetch({ url, body, requests }) : pending.promise;
    },
  });
  const merged = { ...props, onClose: () => closed.push(true), onSaved: result => saved.push(result) };
  const render = () => client.render(options.component, merged);
  return { client, merged, render, requests, saved, closed, keyHandlers, pending };
}

test('group, folder, review and discussion dialogs allow dismissal while preventing duplicate submit', async () => {
  const cases = [
    {
      name: 'group', component: 'GroupFormDialog', props: { group: null, folders: [] },
      fill: tree => walk(tree).find(node => node.type === 'input' && node.props.placeholder === '例如：产品方案评审')?.props.onChange({ target: { value: 'Team' } }),
      submit: '创建', busy: '创建中…', action: 'group.create', result: { group: { groupId: 'g1', title: 'Team' } }, savedCount: 1,
    },
    {
      name: 'folder', component: 'FolderFormDialog', props: { folder: null },
      fill: tree => walk(tree).find(node => node.type === 'input' && node.props.placeholder === '例如：工作')?.props.onChange({ target: { value: 'Work' } }),
      submit: '创建', busy: '创建中…', action: 'folder.create', result: { folder: { folderId: 'f1', title: 'Work' } }, savedCount: 1,
    },
    {
      name: 'review', component: 'ReviewDialog',
      props: {
        target: { messageId: 'm1', seq: 1, text: 'review me', conversationId: 'c1' },
        group: { groupId: 'g1', title: 'Team', currentConversationId: 'c1' },
        members: [{ membershipId: 'mem1', botId: 'b1', groupId: 'g1' }],
        bots: [{ botId: 'b1', name: 'Bot 1' }],
      },
      submit: '发起评审', busy: '发起中…', action: 'review.request', result: {}, savedCount: 1,
    },
    {
      name: 'discussion', component: 'DiscussionDialog',
      props: {
        group: { groupId: 'g1', title: 'Team', currentConversationId: 'c1' },
        members: [1, 2].map(id => ({ membershipId: 'mem' + id, botId: 'b' + id, groupId: 'g1' })),
        bots: [1, 2].map(id => ({ botId: 'b' + id, name: 'Bot ' + id })),
      },
      fill: tree => walk(tree).find(node => node.props?.id === 'bt-discussion-topic')?.props.onChange({ target: { value: 'Topic' } }),
      submit: '开始讨论', busy: '发起中…', action: 'discussion.start', result: { discussion: { discussionId: 'd1', status: 'running' } }, savedCount: 1,
    },
  ];
  for (const item of cases) {
    const f = fixture(item.props, { component: null });
    const client = f.client;
    const component = client[item.component];
    const merged = { ...f.merged };
    const render = () => client.render(component, merged);
    let tree = render();
    if (item.fill) { tree = render(); item.fill(tree); tree = render(); }
    client.flushEffects();
    const primary = button(tree, item.submit);
    assert.ok(primary, item.name + ' primary button');
    assert.equal(primary.props.disabled, false, item.name + ' enabled');
    primary.props.onClick();
    await tick();
    tree = render();
    assert.equal(f.requests.filter(r => r.action === item.action).length, 1, item.name + ' one request');
    assert.equal(button(tree, item.busy)?.props.disabled, true, item.name + ' busy label disabled');
    button(tree, item.busy).props.onClick();
    await tick();
    assert.equal(f.requests.filter(r => r.action === item.action).length, 1, item.name + ' duplicate blocked');
    assert.notEqual(button(tree, '关闭').props.disabled, true, item.name + ' close enabled');
    button(tree, '关闭').props.onClick();
    assert.equal(f.closed.length, 1, item.name + ' close allowed');
    walk(tree).find(node => node.type === client.Modal).props.onClose();
    assert.equal(f.closed.length, 2, item.name + ' backdrop or Escape can close');
    assert.equal(f.requests.filter(r => r.action === item.action).length, 1);
    f.pending.resolve(Response.json({ ok: true, result: item.result }));
    await tick(); await tick();
    tree = render();
    assert.equal(f.saved.length, item.savedCount, item.name + ' saved once');
    assert.equal(button(tree, item.busy), undefined, item.name + ' busy cleared');
    walk(tree).find(node => node.type === client.Modal).props.onClose();
    assert.equal(f.closed.length, 3, item.name + ' close still allowed after settle');
  }
});

test('bot create retries only file upload with the same bot id and permits closing while saving', async () => {
  const created = [], saved = [], closed = [], requests = [];
  let putAttempt = 0;
  let resolveCreate;
  const createWait = new Promise(resolve => { resolveCreate = resolve; });
  const putWait = deferred();
  const client = loadClient({
    lifecycleEffects: true,
    window: { addEventListener() {}, removeEventListener() {} },
    fetch: async (url, init) => {
      if (url.includes('/api/bot-team.file')) {
        putAttempt += 1;
        requests.push({ kind: 'file', url, method: init.method, body: init.body });
        return putAttempt === 1 ? putWait.promise : Response.json({ ok: true });
      }
      const body = JSON.parse(init.body);
      requests.push({ kind: 'action', ...body });
      return body.action === 'bot.create' ? createWait : Response.json({ ok: true, result: {} });
    },
  });
  const props = {
    bot: null,
    modelCatalog: { groups: [{ id: 'deepseek', models: [{ id: 'deepseek-chat', name: 'chat' }] }], default: 'deepseek/deepseek-chat' },
    onClose: () => closed.push(true),
    onSaved: result => saved.push(result),
    onCreated: result => created.push(result),
  };
  const render = () => client.render(client.BotFormDialog, props);
  let tree = render();
  walk(tree).find(node => node.type === 'input' && node.props.placeholder === '例如：架构师 Alice').props.onChange({ target: { value: 'Alice' } });
  tree = render();
  client.flushEffects();
  button(tree, '创建 Bot').props.onClick();
  await tick();
  assert.equal(requests.filter(r => r.action === 'bot.create').length, 1);
  resolveCreate(Response.json({ ok: true, result: { botId: 'b-new' } }));
  await tick(); await tick(); await tick();
  assert.deepEqual(plain(created), [{ botId: 'b-new', created: true, result: { ok: true, result: { botId: 'b-new' } } }]);
  tree = render();
  assert.equal(saved.length, 0, 'upload still pending');
  assert.equal(button(tree, '创建中…')?.props.disabled, true);
  button(tree, '关闭').props.onClick();
  walk(tree).find(node => node.type === client.Modal).props.onClose();
  assert.equal(closed.length, 2, 'closing the dialog does not cancel its pending upload');
  putWait.resolve(Response.json({ ok: false, error: { message: 'disk full' } }, { status: 500 }));
  await tick(); await tick(); await tick();
  tree = render();
  assert.equal(saved.length, 0, 'failed upload does not save');
  assert.match(text(tree), /disk full/);
  assert.equal(requests.filter(r => r.action === 'bot.create').length, 1, 'bot created once');
  assert.equal(requests.filter(r => r.kind === 'file').length, 1);
  button(tree, '创建 Bot').props.onClick();
  await tick(); await tick(); await tick();
  assert.equal(requests.filter(r => r.action === 'bot.create').length, 1, 'retry skips bot.create');
  assert.equal(requests.filter(r => r.kind === 'file').length, 2, 'retry uploads again');
  const fileBodies = requests.filter(r => r.kind === 'file').map(r => JSON.parse(r.body));
  assert.equal(fileBodies[0].botId ?? fileBodies[0].path, fileBodies[1].botId ?? fileBodies[1].path, 'same bot on retry');
  assert.deepEqual(plain(saved), [{ botId: 'b-new', created: true }]);
});
