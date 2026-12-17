import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient, walk, text, plain } from './client-harness.js';

const noop = () => {};
const settle = () => new Promise(resolve => setImmediate(resolve));
const group = { groupId: 'project-chat', currentConversationId: 'project-c1', conversationVersion: 1, kind: 'direct', title: 'Developer', workspaceCwd: '/default/chat', projectWorkspaceCwd: '' };
const props = (overrides = {}) => ({ group, locked: false, onClose: noop, onSaved: noop, ...overrides });
const button = (tree, label) => {
  const result = walk(tree).find(node => node.type === 'button' && text(node) === label);
  assert.ok(result, 'button: ' + label);
  return result;
};
const input = tree => walk(tree).find(node => node.type === 'input' && node.props.className === 'bt-project-path');
const composerProps = (overrides = {}) => ({ state: { statusByMember: {} }, dispatch: noop, group, members: [], bots: [], ...overrides });

function folderItem(client, options) {
  const render = () => walk(client.render(client.Composer, options));
  const plus = render().find(node => node.props?.className === 'bt-add-btn');
  if (!plus.props['aria-expanded']) plus.props.onClick();
  return render().find(node => node.props?.role === 'menuitem' && node.props['aria-label'] === '文件夹');
}

function applyContext(client, uiWorkspace) {
  client.apply({
    uiWorkspace, remote: {}, effect() {},
    locale: { register() {}, bind: () => (key, params = {}) => Object.entries(params).reduce((value, [name, replacement]) => value.replaceAll('{' + name + '}', replacement), key), getSnapshot: () => ({ active: 'zh' }) },
    slots: { inject() {} },
  });
}

test('folder menu is available in both chat types and opens the project dialog', () => {
  for (const kind of ['direct', 'group']) {
    const client = loadClient();
    const options = composerProps({ group: { ...group, kind } });
    let tree = client.render(client.Composer, options);
    walk(tree).find(node => node.props?.className === 'bt-add-btn').props.onClick();
    tree = client.render(client.Composer, options);
    const folder = walk(tree).find(node => node.props?.role === 'menuitem' && text(node) === '文件夹');
    assert.ok(folder);
    assert.equal(folder.props.disabled, false);
    folder.props.onClick();
    tree = client.render(client.Composer, options);
    const dialog = walk(tree).find(node => node.type === client.ProjectWorkspaceDialog);
    assert.equal(dialog.props.group.groupId, group.groupId);
  }
});

test('native cancellation and errors retain the draft without invoking a second picker', async () => {
  let hostCalls = 0;
  let rejectPicker = false;
  const client = loadClient({ window: { __DSH_DIRECTORY_PICKER__: { pick: async () => {
    if (rejectPicker) throw new Error('native picker unavailable');
    return null;
  } } } });
  applyContext(client, { pickDirectory: async () => { hostCalls += 1; return '/wrong'; } });
  const options = props({ group: { ...group, projectWorkspaceCwd: '/Users/example/项目 with spaces' } });
  let tree = client.render(client.ProjectWorkspaceDialog, options);
  button(tree, '选择文件夹…').props.onClick();
  await settle();
  tree = client.render(client.ProjectWorkspaceDialog, options);
  assert.equal(input(tree).props.value, '');
  assert.ok(text(tree).includes(options.group.projectWorkspaceCwd));
  assert.equal(hostCalls, 0);
  rejectPicker = true;
  button(tree, '选择文件夹…').props.onClick();
  await settle();
  tree = client.render(client.ProjectWorkspaceDialog, options);
  assert.match(text(tree), /native picker unavailable/);
  assert.equal(input(tree).props.value, '');
  assert.ok(text(tree).includes(options.group.projectWorkspaceCwd));
  assert.equal(hostCalls, 0);
});

test('the ordinary Web client uses DSH host directory picker and saves only on submit', async () => {
  const requests = [], saved = [];
  const chosen = '/Users/example/项目 with spaces';
  const client = loadClient({ fetch: async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return { json: async () => ({ ok: true, result: { ...group, workspaceCwd: chosen, projectWorkspaceCwd: chosen } }) };
  } });
  applyContext(client, { pickDirectory: async () => chosen });
  const options = props({ onSaved: value => saved.push(plain(value)) });
  let tree = client.render(client.ProjectWorkspaceDialog, options);
  assert.equal(button(tree, '引入项目').props.disabled, true);
  button(tree, '选择文件夹…').props.onClick();
  await settle();
  tree = client.render(client.ProjectWorkspaceDialog, options);
  assert.equal(input(tree).props.value, chosen);
  assert.equal(requests.length, 0);
  button(tree, '引入项目').props.onClick();
  button(tree, '引入项目').props.onClick();
  await settle();
  assert.equal(requests.length, 1, 'double clicks cannot dispatch duplicate changes');
  assert.equal(requests[0].url, '/api/bot-team.action');
  assert.deepEqual(requests[0].body, { action: 'group.workspace.set', payload: { groupId: group.groupId, expectedConversationId: group.currentConversationId, workspaceCwd: chosen } });
  assert.equal(saved[0].projectWorkspaceCwd, chosen);
});

test('missing picker supports manual paths and server errors preserve the editable draft', async () => {
  const client = loadClient({ fetch: async () => ({ json: async () => ({ ok: false, error: { code: 'invalid-input', message: 'Directory does not exist' } }) }) });
  const options = props();
  let tree = client.render(client.ProjectWorkspaceDialog, options);
  button(tree, '选择文件夹…').props.onClick();
  await settle();
  tree = client.render(client.ProjectWorkspaceDialog, options);
  assert.match(text(tree), /绝对路径/);
  input(tree).props.onChange({ target: { value: '/missing/project' } });
  tree = client.render(client.ProjectWorkspaceDialog, options);
  button(tree, '引入项目').props.onClick();
  await settle();
  tree = client.render(client.ProjectWorkspaceDialog, options);
  assert.match(text(tree), /Directory does not exist/);
  assert.equal(input(tree).props.value, '/missing/project');
  assert.equal(input(tree).props.disabled, false);
});

test('a late directory-picker result is discarded after closing the dialog', async () => {
  let resolvePicker;
  const client = loadClient({ lifecycleEffects: true, window: { __DSH_DIRECTORY_PICKER__: { pick: () => new Promise(resolve => { resolvePicker = resolve; }) } } });
  const options = props();
  const tree = client.render(client.ProjectWorkspaceDialog, options);
  client.flushEffects();
  button(tree, '选择文件夹…').props.onClick();
  client.unmount();
  resolvePicker('/late/project');
  await settle();
  const next = client.render(client.ProjectWorkspaceDialog, options);
  assert.equal(input(next).props.value, '');
});

test('project removal updates only its conversation and disables sending while pending', async () => {
  const frames = [], calls = [];
  let resolveRequest;
  const client = loadClient();
  const modal = loadClient({ fetch: async (url, options) => {
    calls.push(JSON.parse(options.body));
    return new Promise(resolve => { resolveRequest = resolve; });
  } });
  const selected = { ...group, workspaceCwd: '/project', projectWorkspaceCwd: '/project' };
  let options = composerProps({ group: selected, dispatch: frame => frames.push(plain(frame)) });
  let tree = client.render(client.Composer, options);
  assert.doesNotMatch(text(tree), /当前项目|\/project/);
  assert.deepEqual(walk(tree).filter(node => node.type === 'button').map(node => node.props['aria-label'] || text(node)), ['添加附件', '发送']);
  walk(tree).find(node => node.type === 'textarea').props.onChange({ target: { value: 'search this project', selectionStart: 19 } });
  const folder = folderItem(client, options);
  assert.equal(folder.props.title, '/project');
  folder.props.onClick();
  const dialog = walk(client.render(client.Composer, options)).find(node => node.type === client.ProjectWorkspaceDialog);
  const body = modal.render(modal.ProjectWorkspaceDialog, dialog.props);
  button(body, '移除项目').props.onClick();
  button(body, '移除项目').props.onClick();
  tree = client.render(client.Composer, options);
  assert.equal(button(tree, '发送').props.disabled, true);
  assert.deepEqual(calls, [{ action: 'group.workspace.set', payload: { groupId: group.groupId, expectedConversationId: group.currentConversationId, workspaceCwd: '' } }]);
  options = { ...options, group: { ...group, groupId: 'another-chat', projectWorkspaceCwd: '/another' } };
  client.render(client.Composer, options);
  resolveRequest({ json: async () => ({ ok: true, result: group }) });
  await settle();
  assert.equal(frames[0].frame.group.groupId, group.groupId);
  assert.equal(frames[0].frame.group.projectWorkspaceCwd, '');
  const state = { groups: [selected, options.group] };
  const next = client.reducer(state, frames[0]);
  assert.equal(next.groups[0].projectWorkspaceCwd, '');
  assert.equal(next.groups[1].projectWorkspaceCwd, '/another');
});

test('running and queued work prevents project changes; an existing project remains visible', () => {
  for (const status of ['running', 'queued']) {
    const client = loadClient();
    const options = composerProps({
      group: { ...group, projectWorkspaceCwd: '/project' },
      members: [{ membershipId: 'm1', botId: 'b1' }],
      state: { statusByMember: { m1: status } },
    });
    const current = folderItem(client, options);
    assert.equal(current.props.disabled, false);
    current.props.onClick();
    const dialog = walk(client.render(client.Composer, options)).find(node => node.type === client.ProjectWorkspaceDialog);
    const modal = loadClient();
    const body = modal.render(modal.ProjectWorkspaceDialog, dialog.props);
    assert.match(text(body), /\/project/);
    assert.match(text(body), /任务结束后/);
    assert.equal(input(body), undefined);
    assert.doesNotMatch(text(body), /选择文件夹|移除项目/);
    dialog.props.onClose();
    const folder = folderItem(client, { ...options, group });
    assert.equal(folder.props.disabled, true);
    assert.match(text(folder), /任务进行中/);
  }
});

test('English project controls keep the selected path verbatim', () => {
  const client = loadClient();
  client.setTestLocale('en');
  const tree = client.render(client.ProjectWorkspaceDialog, props({ group: { ...group, projectWorkspaceCwd: '/项目/设置' } }));
  assert.equal(tree.props.title, 'Current project');
  assert.ok(text(tree).includes('/项目/设置'));
  assert.equal(input(tree).props.value, '');
  assert.ok(button(tree, 'Choose folder…'));
  assert.equal(button(tree, 'Change').props.disabled, true);
  assert.ok(button(tree, 'Remove project'));
});

test('project dialogs belong to the chat and conversation that opened them', () => {
  const client = loadClient();
  const selected = { ...group, projectWorkspaceCwd: '/path/project' };
  const render = chat => client.render(client.Composer, composerProps({ group: chat }));
  const dialog = chat => walk(render(chat)).find(node => node.type === client.ProjectWorkspaceDialog);
  const folder = () => folderItem(client, composerProps({ group: selected }));
  folder().props.onClick();
  const first = dialog(selected);
  assert.ok(first);
  first.props.onSavingChange(true);
  assert.equal(dialog({ ...selected, groupId: 'other' }), undefined);
  assert.equal(folder().props.disabled, true);
  first.props.onSavingChange(false);
  folder().props.onClick();
  const second = dialog(selected);
  assert.ok(second);
  first.props.onSaved(selected);
  assert.ok(dialog(selected));
  assert.equal(dialog({ ...selected, currentConversationId: 'project-c2' }), undefined);
});

test('multiple replies share one stop action with an explicit scope', () => {
  const client = loadClient();
  const options = composerProps({
    group: { ...group, kind: 'group' }, members: [{ membershipId: 'a' }, { membershipId: 'b' }],
    state: { statusByMember: { a: 'running', b: 'running' } },
  });
  const buttons = walk(client.render(client.Composer, options)).filter(node => node.type === 'button' && /停止/.test(node.props.title));
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].props['aria-label'], '停止全部回复');
});
