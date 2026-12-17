// Host-sidebar 智能体团队 tab: the `sidebar.teams` occupant, the shared
// navigation link it uses to drive the page, and the page's chat-only layout
// while that list is mounted. No DOM renderer and no browser: the shell double
// below is the same shape bot-team already injects (slots + layout + locale).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient, plain, text, walk } from './client-harness.js';

const PAGE = 'bot-team';

const memory = () => {
  const map = new Map();
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    clear: () => map.clear(),
  };
};

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const BOT = { botId: 'bot-a', name: '研究员', provider: 'deepseek', model: 'deepseek-chat', createdAt: 1 };
const OTHER = { botId: 'bot-b', name: '审阅者', provider: 'deepseek', model: 'deepseek-chat', createdAt: 2 };
const STAMP = Date.UTC(2026, 10, 29, 2, 0);

const directChat = (bot, overrides = {}) => ({
  groupId: `dm-${bot.botId}`,
  kind: 'direct',
  botId: bot.botId,
  title: bot.name,
  memberIds: [bot.botId],
  lastMessage: { text: '已经读完了', authorName: bot.name, createdAt: STAMP },
  ...overrides,
});

const groupChat = (overrides = {}) => ({
  groupId: 'team-1',
  kind: 'group',
  title: '发布小组',
  memberIds: [BOT.botId, OTHER.botId],
  lastMessage: { text: '我来写摘要', authorName: BOT.name, createdAt: STAMP },
  ...overrides,
});

/**
 * Minimal shell double: records slot registrations and panel selections, and
 * lets a test declare `sidebar.teams` late the way ui-sidebar will.
 */
function hostShell({ declared = ['main', 'sidebar.panellist'] } = {}) {
  const selects = [];
  const registrations = [];
  const injects = [];
  const disposers = [];
  const declaredSlots = new Set(declared);
  const runInject = (entry) => {
    if (entry.ran) return;
    entry.ran = true;
    const disposer = entry.callback();
    if (typeof disposer === 'function') disposers.push(disposer);
  };
  const ctx = {
    effect(fn) {
      const disposer = fn();
      if (typeof disposer === 'function') disposers.push(disposer);
      return () => {};
    },
    locale: {
      register: () => () => {},
      bind: () => (key, params) => String(key).replace(/\{(\w+)\}/g, (match, name) => (
        params && name in params ? String(params[name]) : match
      )),
      getSnapshot: () => ({ active: 'zh' }),
      subscribe: () => () => {},
    },
    layout: {
      selectPanel: id => { selects.push(id); },
      panelInfo: { getSnapshot: () => ({ activePanelId: null }), subscribe: () => () => {} },
      toggleSidebar: () => {},
    },
    slots: {
      entries: () => [],
      register(options, component) {
        registrations.push({ options, component });
        return () => {};
      },
      inject(key, callback) {
        const entry = { key, callback, ran: false };
        injects.push(entry);
        if (declaredSlots.has(key)) runInject(entry);
        return () => {};
      },
    },
    get: () => null,
    remote: { account: null },
  };
  return {
    ctx,
    selects,
    registrations,
    injects,
    declared: declaredSlots,
    declare(key) {
      declaredSlots.add(key);
      for (const entry of injects) if (entry.key === key) runInject(entry);
    },
    dispose() {
      for (const disposer of disposers.splice(0)) {
        try { disposer(); } catch { /* the shell owns cleanup order */ }
      }
    },
  };
}

const rows = tree => walk(tree).filter(node => typeof node.type === 'string' && node.props && node.props.className === 'btn-team-row');
const nameOf = (node) => {
  const span = walk(node).find(child => child.props && child.props.className === 'btn-team-name');
  return span ? text(span) : '';
};
const byLabel = (tree, label) => walk(tree).find(node => node.props && node.props['aria-label'] === label);
const byName = (tree, name) => rows(tree).find(node => nameOf(node) === name);

const boot = (client, shell, extra = {}) => {
  const direct = directChat(BOT);
  const chat = groupChat();
  if (shell) client.apply(shell.ctx);
  client.teamLink.publish({ bots: [BOT, OTHER], groups: [direct, chat], folders: [], activeGroupId: direct.groupId, ...extra });
  return { direct, chat };
};

// ── registration ──────────────────────────────────────────────────────────

test('the team list registers only once the shell declares its slot', () => {
  const shell = hostShell();
  const client = loadClient();
  client.apply(shell.ctx);
  assert.deepEqual(shell.registrations.map(entry => entry.options.name), ['main', 'sidebar.panellist'],
    'an undeclared slot is not registered');
  assert.equal(shell.injects.some(entry => entry.key === 'sidebar.teams'), true,
    'the registration waits for the declaration instead of failing the load');

  shell.declare('sidebar.teams');
  const teams = shell.registrations.find(entry => entry.options.name === 'sidebar.teams');
  assert.ok(teams, 'declaring the slot installs one occupant');
  assert.equal(teams.component, client.TeamsSidebarSection);
  shell.dispose();
});

test('advisor group is pinned once above folders, while direct chats initially stay folded', () => {
  const client = loadClient({ localStorage: memory() });
  const hub = groupChat({ groupId: 'hub', title: '顾问组', advisorWorkspaceId: 'root' });
  boot(client, null, { groups: [directChat(BOT), groupChat({ folderId: 'f' }), hub], folders: [{ folderId: 'f', title: '聊天' }] });
  const tree = client.render(client.TeamsSidebarSection, { wide: true });
  assert.deepEqual(rows(tree).map(nameOf), ['顾问组', '发布小组', '在页面中管理', 'Bot Team 设置']);
  assert.match(text(rows(tree)[0]), /2 位顾问/);
  assert.match(text(tree), /历史会话.*仅自己可见/);
  const toggle = walk(tree).find(n => n.type === 'button' && text(n).startsWith('单聊'));
  toggle.props.onClick();
  const expanded = client.remount(client.TeamsSidebarSection, { wide: true });
  assert.ok(byName(expanded, BOT.name));
});

test('a closed advisor history stays closed when the advisor group disappears and returns', () => {
  const client = loadClient({ localStorage: memory(), lifecycleEffects: true });
  const hub = groupChat({ groupId: 'hub', title: '顾问组', advisorWorkspaceId: 'root' });
  boot(client, null, { groups: [hub] });
  const render = () => client.render(client.TeamsSidebarSection, { wide: true });
  const open = () => walk(render()).find(node => node.type === 'button' && text(node).startsWith('历史会话'));
  let tree = render();
  client.flushEffects();
  open().props.onClick();
  tree = render();
  client.flushEffects();
  assert.equal(walk(tree).some(node => typeof node.type === 'function' && node.props?.onClose), true,
    'clicking the foot row opens the history dialog');
  client.teamLink.publish({ bots: [], groups: [], folders: [], config: { advisorWorkspacePath: null } });
  tree = render();
  client.flushEffects();
  tree = render();
  assert.equal(walk(tree).some(node => typeof node.type === 'function' && node.props?.onClose), false,
    'losing the advisor group closes the dialog');
  boot(client, null, { groups: [hub] });
  tree = render();
  client.flushEffects();
  tree = render();
  assert.equal(walk(tree).some(node => typeof node.type === 'function' && node.props?.onClose), false,
    'the dialog stays closed after the group returns');
  client.unmount();
});

test('advisor paths published from config, direct fields and empty values follow one rule', () => {
  const client = loadClient({ localStorage: memory() });
  const publish = extra => client.teamLink.publish({ bots: [], groups: [], folders: [], ...extra });
  publish({ advisorWorkspacePath: '  /team  ' });
  assert.equal(client.teamLink.getAdvisorWorkspacePath(), '/team');
  assert.equal(client.teamLink.getIndex().advisorWorkspacePath, '/team');
  publish({ bots: [BOT], groups: [], folders: [] });
  assert.equal(client.teamLink.getAdvisorWorkspacePath(), '/team', 'a chat list update keeps the configured root');
  publish({ advisorWorkspacePath: '/other', config: { advisorWorkspacePath: '/from-config' } });
  assert.equal(client.teamLink.getAdvisorWorkspacePath(), '/from-config', 'the config field wins');
  publish({ advisorWorkspacePath: '/direct', config: {} });
  assert.equal(client.teamLink.getAdvisorWorkspacePath(), '/direct', 'a config without the field keeps the direct path');
  for (const cleared of [null, '', '   ', 17, {}]) {
    publish({ advisorWorkspacePath: '/team' });
    publish({ advisorWorkspacePath: cleared });
    assert.equal(client.teamLink.getAdvisorWorkspacePath(), null, `clearing with ${JSON.stringify(cleared)}`);
    publish({ advisorWorkspacePath: '/team' });
    publish({ config: { advisorWorkspacePath: cleared } });
    assert.equal(client.teamLink.getAdvisorWorkspacePath(), null, `clearing from config with ${JSON.stringify(cleared)}`);
  }
  publish({ advisorWorkspacePath: '/team' });
  publish({ config: { advisorWorkspacePath: '/t2' }, advisorWorkspacePath: null });
  assert.equal(client.teamLink.getAdvisorWorkspacePath(), '/t2', 'an explicit config field beats a null direct field');
});

// ── the list itself ───────────────────────────────────────────────────────

test('the list shows one line per single chat and per group, like the session tree', () => {
  const client = loadClient({ localStorage: memory() });
  const { direct, chat } = boot(client);
  const tree = client.render(client.TeamsSidebarSection, { wide: true });
  const labels = rows(tree).map(nameOf);
  assert.ok(labels.includes(BOT.name), 'the single chat row carries the bot name');
  assert.ok(labels.includes(chat.title), 'the group row carries the group title');
  assert.ok(labels.includes(OTHER.name), 'a bot without a chat still gets its "start the chat" row');
  const directRow = byName(tree, BOT.name);
  assert.equal(directRow.props['data-active'], 'true', 'the open chat is the selected row');
  assert.equal(directRow.props['data-indent'], undefined, 'single chats stay at the top level');
  // One line means no preview paragraph: the row's text is the name plus time.
  assert.equal(directRow.props.title.startsWith(BOT.name), true, 'the preview lives in the tooltip');
});

test('group chats inside a folder are indented under a collapsible header', () => {
  const client = loadClient({ localStorage: memory() });
  client.teamLink.publish({
    bots: [BOT],
    groups: [groupChat({ folderId: 'f-1' })],
    folders: [{ folderId: 'f-1', title: '在研项目', order: 0 }],
    activeGroupId: null,
  });
  const tree = client.render(client.TeamsSidebarSection, { wide: true });
  const header = walk(tree).find(node => node.props && node.props.className === 'btn-team-fold' && text(node).includes('在研项目'));
  assert.ok(header, 'the folder has its own row');
  assert.equal(header.props['aria-expanded'], true, 'the folder starts expanded');
  const row = byName(tree, '发布小组');
  assert.equal(row.props['data-indent'], 'true', 'groups in a folder are indented');
});

// ── navigation ────────────────────────────────────────────────────────────

test('a row opens the page and selects that chat, nothing else', () => {
  const shell = hostShell();
  const client = loadClient({ localStorage: memory() });
  const { direct } = boot(client, shell);
  const actions = [];
  client.teamLink.attachPage(action => actions.push(action));
  const tree = client.render(client.TeamsSidebarSection, { wide: true });

  byName(tree, BOT.name).props.onClick();
  assert.deepEqual(shell.selects, [PAGE], 'the main column shows the Bot Team panel');
  assert.deepEqual(plain(actions), [{ type: 'selectGroup', groupId: direct.groupId }],
    'the page receives the chat selection; no management surface is opened');
  client.teamLink.publish({ bots: [BOT], groups: [direct], folders: [] });
});

test('a click before the page mounts waits for it instead of being dropped', () => {
  const shell = hostShell();
  const client = loadClient({ localStorage: memory() });
  const { direct } = boot(client, shell);
  const tree = client.render(client.TeamsSidebarSection, { wide: true });
  byName(tree, BOT.name).props.onClick();
  assert.deepEqual(shell.selects, [PAGE], 'the panel is selected even before it mounts');

  const actions = [];
  client.teamLink.attachPage(action => actions.push(action));
  assert.deepEqual(plain(actions), [{ type: 'selectGroup', groupId: direct.groupId }],
    'the queued intent lands as soon as the page is there');
});

test('a bot without a single chat asks the host to create one first', async () => {
  const shell = hostShell();
  const calls = [];
  const client = loadClient({
    localStorage: memory(),
    fetch: (url, options) => {
      calls.push({ url, options });
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
    },
  });
  client.apply(shell.ctx);
  client.teamLink.publish({ bots: [BOT], groups: [], folders: [] });
  const actions = [];
  client.teamLink.attachPage(action => actions.push(action));
  const tree = client.render(client.TeamsSidebarSection, { wide: true });
  assert.equal(byName(tree, BOT.name).props['data-active'], 'false');

  byName(tree, BOT.name).props.onClick();
  assert.deepEqual(plain(actions[0]), { type: 'pendingDirect', botId: BOT.botId });
  await flush();
  // The host-navigation defaults read the same bootstrap route; only the action post matters here.
  const posted = calls.find(call => call.url === '/api/bot-team.action');
  assert.ok(posted, 'the host is asked to create the single chat');
  assert.deepEqual(JSON.parse(posted.options.body), { action: 'direct.open', payload: { botId: BOT.botId } });
  assert.deepEqual(plain(actions[actions.length - 1]), { type: 'refreshTick' });
  assert.deepEqual(shell.selects, [PAGE]);
});

test('opening a chat or settings leaves the phone drawer closed by panel selection', () => {
  const shell = hostShell();
  const client = loadClient({ localStorage: memory(), window: { innerWidth: 390 } });
  const hub = groupChat({ groupId: 'hub', title: '顾问组', advisorWorkspaceId: 'root' });
  boot(client, shell, { groups: [directChat(BOT), hub] });
  let expanded = true;
  shell.ctx.layout.selectPanel = id => { shell.selects.push(id); expanded = false; };
  shell.ctx.layout.toggleSidebar = () => { expanded = !expanded; };
  const initial = client.render(client.TeamsSidebarSection, { wide: true });
  walk(initial).find(n => n.type === 'button' && text(n).startsWith('单聊')).props.onClick();
  assert.equal(expanded, true);
  const tree = client.remount(client.TeamsSidebarSection, { wide: true });
  for (const name of [hub.title, BOT.name, 'Bot Team 设置']) {
    expanded = true;
    byName(tree, name).props.onClick();
    assert.equal(expanded, false, name);
  }
  assert.deepEqual(shell.selects, [PAGE, PAGE, PAGE]);
});

test('a desktop column keeps its width on the same click', () => {
  const shell = hostShell();
  const client = loadClient({ localStorage: memory(), window: { innerWidth: 1440 } });
  boot(client, shell);
  let toggles = 0;
  shell.ctx.layout.toggleSidebar = () => { toggles += 1; };
  const tree = client.render(client.TeamsSidebarSection, { wide: true });
  byName(tree, BOT.name).props.onClick();
  assert.equal(toggles, 0, 'a wide column is not a drawer');
});

test('management entries are secondary: header icons and the foot row', () => {
  const shell = hostShell();
  const client = loadClient({ localStorage: memory() });
  boot(client, shell);
  const actions = [];
  client.teamLink.attachPage(action => actions.push(action));
  const tree = client.render(client.TeamsSidebarSection, { wide: true });

  byLabel(tree, 'Bot 管理').props.onClick();
  assert.deepEqual(plain(actions[0]), { type: 'dialog', dialog: { kind: 'bots' } });
  byLabel(tree, '创建 Bot').props.onClick();
  assert.deepEqual(plain(actions[1]), { type: 'dialog', dialog: { kind: 'bot' } });
  byLabel(tree, '新建群 / 话题').props.onClick();
  assert.deepEqual(plain(actions[2]), { type: 'dialog', dialog: { kind: 'group', folderId: null } });
  byLabel(tree, '新建分组').props.onClick();
  assert.deepEqual(plain(actions[3]), { type: 'dialog', dialog: { kind: 'folder' } });
  assert.deepEqual(shell.selects, [PAGE, PAGE, PAGE, PAGE], 'every entry opens the page that owns the dialog');
});

test('collapsing a section is a stored preference, not a navigation', () => {
  const shell = hostShell();
  const store = memory();
  const client = loadClient({ localStorage: store });
  client.teamLink.publish({ bots: [BOT], groups: [groupChat()], folders: [], activeGroupId: null });
  const actions = [];
  client.teamLink.attachPage(action => actions.push(action));
  const tree = client.render(client.TeamsSidebarSection, { wide: true });

  byLabel(tree, '收起群聊').props.onClick();
  assert.deepEqual(plain(actions), [{ type: 'sectionCollapsed', key: 'groups', collapsed: true }],
    'the in-page list stays in step with the same preference');
  assert.deepEqual(shell.selects, [], 'collapsing never opens the page');
  assert.equal(JSON.parse(store.getItem('bot-team.sidebar.sections')).groups, true);
});

test('a folded column keeps one avatar per chat instead of an empty region', () => {
  const shell = hostShell();
  const client = loadClient({ localStorage: memory() });
  const { direct } = boot(client, shell);
  const tree = client.render(client.TeamsSidebarSection, { wide: false });
  const rail = walk(tree).filter(node => node.props && node.props.className === 'btn-team-railBtn');
  assert.equal(rail.length, 3, 'two bots and one group chat');
  assert.equal(walk(tree).some(node => node.props && node.props.className === 'btn-team-row'), false,
    'the wide list is not rendered into the 56px rail');
  const actions = [];
  client.teamLink.attachPage(action => actions.push(action));
  rail[0].props.onClick();
  assert.deepEqual(plain(actions), [{ type: 'selectGroup', groupId: direct.groupId }]);
  assert.deepEqual(shell.selects, [PAGE]);
});

test('the foot row is a detour into the full layout, not a mode that sticks', () => {
  const client = loadClient({ localStorage: memory() });
  assert.equal(client.teamLink.chromeMode(), 'page', 'a shell without the region keeps the page layout');
  const detach = client.teamLink.attachSection();
  assert.equal(client.teamLink.chromeMode(), 'sidebar');
  client.teamLink.setChromeMode('page');
  assert.equal(client.teamLink.chromeMode(), 'page', 'the foot row brings the in-page list back');
  client.teamLink.open({ kind: 'open', groupId: 'dm-bot-a' });
  assert.equal(client.teamLink.chromeMode(), 'sidebar', 'a chat click returns to the sidebar list');
  detach();
  assert.equal(client.teamLink.chromeMode(), 'page');
});

// ── data while no page is mounted ─────────────────────────────────────────

const sidebarResponse = (bots = [BOT]) => ({
  ok: true, status: 200, json: async () => ({ ok: true, bots, groups: bots.map(bot => directChat(bot)), folders: [] }),
});

test('startup and repeated switches share one read even when the list unmounts before it resolves', async () => {
  const urls = [];
  const pending = Promise.withResolvers();
  const store = memory();
  const client = loadClient({ localStorage: store, lifecycleEffects: true, fetch(url) {
    urls.push(url);
    return pending.promise;
  } });
  const dispose = client.installHostNavigation(hostShell().ctx);
  const render = () => client.render(client.TeamsSidebarSection, { wide: true });
  for (let i = 0; i < 2; i++) {
    const tree = render();
    assert.match(text(tree), /正在读取/);
    assert.doesNotMatch(text(tree), /还没有/);
    client.flushEffects();
    client.unmount();
  }
  pending.resolve(sidebarResponse());
  await flush();
  assert.ok(byName(render(), BOT.name));
  client.flushEffects();
  assert.deepEqual(urls, ['/api/bot-team.bootstrap?view=sidebar']);
  assert.equal(loadClient({ localStorage: store }).teamLink.getIndex(), null, 'another client cannot inherit chat names');
  dispose();
});

test('an opening page can use the fast list and late responses cannot overwrite a live page', async () => {
  const pending = Promise.withResolvers();
  const client = loadClient({ fetch: () => pending.promise });
  client.teamLink.attachPage(() => {});
  const read = client.teamLink.refreshSidebar();
  client.teamLink.publish({ bots: [OTHER], groups: [], folders: [], activeGroupId: 'latest' });
  pending.resolve(sidebarResponse());
  await read;
  assert.equal(client.teamLink.getIndex().activeGroupId, 'latest');
  assert.equal(client.teamLink.getIndex().bots[0].name, OTHER.name);
});

test('a failed first read offers retry, a failed refresh keeps rows, and only confirmed empty lists show hints', async () => {
  let attempts = 0;
  const client = loadClient({ localStorage: memory(), lifecycleEffects: true, fetch: async () => {
    if (++attempts === 2) return sidebarResponse();
    if (attempts === 4) return sidebarResponse([]);
    throw new Error('offline');
  } });
  const render = (wide = true) => client.render(client.TeamsSidebarSection, { wide });
  render(); client.flushEffects(); await flush();
  assert.doesNotMatch(text(render()), /还没有|正在读取/);
  assert.ok(walk(render(false)).some(node => node.props?.['aria-label'] === '重试'));
  rows(render()).find(row => row.props['aria-label']?.includes('重试')).props.onClick();
  await flush();
  assert.ok(byName(render(), BOT.name));
  await assert.rejects(client.teamLink.loadSidebar(), /offline/);
  assert.ok(byName(render(), BOT.name));
  await client.teamLink.loadSidebar();
  assert.match(text(render()), /还没有单聊/);
  assert.match(text(render()), /还没有群聊/);
});

test('a stalled prefetch releases the shared request and retry activates the advisor filter', async () => {
  let timeout, attempts = 0, installed = 0;
  const client = loadClient({
    setTimeout: fn => { timeout = fn; },
    document: { createElement: () => ({ dataset: {}, remove() {} }), head: { appendChild() {} } },
    CSS: { escape: String },
    fetch: async (url, { signal }) => {
      if (++attempts === 1) return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      return { json: async () => ({ ok: true, bots: [], folders: [], groups: [groupChat({ advisorWorkspaceId: 'hub' })] }) };
    },
  });
  const { ctx } = hostShell();
  ctx.get = () => ({ list: { getSnapshot: () => ({ phase: 'ready', items: [] }), subscribe: () => () => {} } });
  ctx.uiWorkspace = { registerSidebarHiddenSessions() { installed++; return () => { installed--; }; } };
  const dispose = client.installHostNavigation(ctx);
  timeout();
  await flush();
  assert.equal(installed, 0);
  await client.teamLink.refreshSidebar();
  assert.equal(attempts, 2);
  assert.equal(installed, 1);
  dispose();
  assert.equal(installed, 0);
});

test('unloading the plugin aborts a shared read and ignores its late response', async () => {
  let signal, resolveResponse, cancelled = 0;
  const client = loadClient({
    fetch: (_url, options) => {
      signal = options.signal;
      return new Promise(resolve => { resolveResponse = resolve; });
    },
    setTimeout: () => 1,
    clearTimeout: () => { cancelled++; },
  });
  const { ctx } = hostShell();
  const dispose = client.installHostNavigation(ctx);
  const pending = client.teamLink.loadSidebar();
  assert.equal(signal.aborted, false);
  dispose();
  assert.equal(signal.aborted, true);
  assert.equal(cancelled, 1);
  resolveResponse(sidebarResponse());
  await pending;
  assert.equal(client.teamLink.getIndex(), null);
  assert.equal(await client.teamLink.loadSidebar(), undefined);
});

test('a mounted page owns the index, so the list stops polling it', async () => {
  let reads = 0;
  const client = loadClient({
    localStorage: memory(),
    fetch: () => {
      reads += 1;
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, bots: [], groups: [], folders: [] }) });
    },
  });
  client.teamLink.attachPage(() => {});
  client.teamLink.publish({ bots: [BOT], groups: [], folders: [] });
  client.render(client.TeamsSidebarSection, { wide: true });
  client.flushEffects();
  await flush();
  assert.equal(reads, 0, 'the page already published a live index');
});

test('the welcome screen offers no trigger for a rail that is not rendered', () => {
  const client = loadClient();
  const standalone = client.render(client.WelcomeScreen, { hasBots: false, onOpenSidebar: () => {} });
  assert.ok(walk(standalone).some(node => node.props && node.props.className === 'bt-welcome-mobile-menu'),
    'a standalone shell keeps the in-page rail trigger');
  const embedded = client.render(client.WelcomeScreen, { hasBots: false, onOpenSidebar: undefined });
  assert.equal(walk(embedded).some(node => node.props && node.props.className === 'bt-welcome-mobile-menu'), false);
});

// ── the page's chat-only layout ───────────────────────────────────────────

test('the page keeps its in-page list for shells without the sidebar slot', () => {
  const client = loadClient({ localStorage: memory() });
  const page = client.render(client.BotTeamPage);
  assert.equal(walk(page).some(node => node.type === client.GroupList), true,
    'standalone shells still need the in-page list');
});

test('the page drops the in-page list while the host sidebar renders the tab', () => {
  const client = loadClient({ localStorage: memory() });
  const detach = client.teamLink.attachSection();
  try {
    const page = client.render(client.BotTeamPage);
    assert.equal(walk(page).some(node => node.type === client.GroupList), false,
      'a second list would be the management page the tab replaces');
  } finally {
    detach();
  }
  assert.equal(client.teamLink.sectionMounted(), false);
});

test('the page follows the sidebar region as it appears and goes away', () => {
  const client = loadClient();
  let revisions = 0;
  const unsubscribe = client.teamLink.subscribeChrome(() => { revisions += 1; });
  const detach = client.teamLink.attachSection();
  assert.equal(client.teamLink.sectionMounted(), true);
  assert.equal(revisions, 1, 'the page re-renders as soon as the region exists');
  detach();
  assert.equal(client.teamLink.sectionMounted(), false);
  assert.equal(revisions, 2);
  unsubscribe();
  detach();
  assert.equal(revisions, 2, 'stale detachments cannot go negative');
});
