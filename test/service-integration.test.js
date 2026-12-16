import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BotTeamService, PLUGIN_INFO } from '../host/service.js';
import { nativeFixture, deferred } from './agent-native-fixture.js';
import { offlineUpdateDependencies } from './update-check-fixture.js';
import { resolveConfig } from '../host/util.js';
import { loadClient, walk, text } from './client-harness.js';
import { buildTurnPrompt, buildTaskPrompt, buildTaskRevisionPrompt } from '../host/prompt.js';

/** The DSH services the Host half touches during startup (no agents are run). */
function fakeCtx(storageRoot) {
  const tables = new Map();
  const domain = {
    unit: { constructor: { name: 'PerRecordJsonUnit' }, descriptor: { name: 'bot_team', layout: 'per-record' }, dir: path.join(storageRoot, 'bot_team') },
    table(name) {
      if (!tables.has(name)) tables.set(name, new Map());
      const records = tables.get(name);
      return {
        entries: () => [...records.entries()].map(([key, value]) => [key, structuredClone(value)]),
        async put(key, value) { records.set(key, structuredClone(value)); },
        async delete(key) { records.delete(key); },
      };
    },
    async close() {},
  };
  const routes = [];
  const tools = [];
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    storageDomain: {
      config: { backend: 'json' },
      ctx: { storage: { backend: { get: () => ({ constructor: { name: 'JsonStorageBackend' }, root: storageRoot }) } } },
      get: () => undefined,
      open: async () => domain,
    },
    connection: { fetch: { register: (route) => { routes.push(route); return () => {}; } } },
    tools: { register: (definition) => { tools.push(definition); return () => {}; } },
    on: () => () => {},
    get: () => undefined,
    agents: {},
    agentPresets: {},
  };
  return { ctx, routes, tools };
}

test('bootstrap stays available when optional native services are absent from a guarded scope', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'bot-team-bootstrap-scope-'));
  const { ctx, routes } = fakeCtx(path.join(home, 'storages'));
  for (const name of ['botTeamNativeActivity', 'jobs', 'goals', 'subagents']) {
    Object.defineProperty(ctx, name, { get() {
      throw new Error('cannot get property "' + name + '" without inject');
    } });
  }
  const service = new BotTeamService(ctx, resolveConfig({
    dataDir: path.join(home, 'data'), defaultCwd: home, migrateLegacyLayout: false,
  }), offlineUpdateDependencies);
  t.after(async () => {
    await service.dispose();
    await rm(home, { recursive: true, force: true });
  });
  await service.ready;
  const route = routes.find(entry => entry.path === '/api/bot-team.bootstrap');
  const bootstrap = () => route.fetch(new Request('http://localhost/api/bot-team.bootstrap'));
  const empty = await bootstrap();
  const emptyBody = await empty.json();
  assert.equal(empty.status, 200, JSON.stringify(emptyBody));
  assert.equal(emptyBody.ok, true);
  assert.deepEqual(emptyBody.groups, []);
  assert.equal(emptyBody.capabilities.conversations, false);

  const group = await service.createGroup({ title: 'Existing chat' });
  const populated = await bootstrap();
  const body = await populated.json();
  assert.equal(populated.status, 200, JSON.stringify(body));
  assert.equal(body.groups[0].groupId, group.groupId);
  assert.equal(body.groups[0].canStartConversation, false);
  assert.ok(body.groups[0].conversationBlockers.some(item => item.code === 'native-capability-unavailable'));
});

test('random Bot illustration colors survive saving, reopening and renaming', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'bot-team-avatar-colors-'));
  const { ctx } = fakeCtx(path.join(home, 'storages'));
  const service = new BotTeamService(ctx, resolveConfig({
    dataDir: path.join(home, 'data'), defaultCwd: home, migrateLegacyLayout: false,
  }), offlineUpdateDependencies);
  t.after(async () => {
    await service.dispose();
    await rm(home, { recursive: true, force: true });
  });
  await service.ready;
  const client = loadClient();
  const reopenedClient = loadClient();
  const svg = (renderer, bot) => {
    const node = renderer.Avatar({ bot });
    return JSON.parse(JSON.stringify(node.type(node.props)));
  };
  const ids = ['bot-orbit', 'bot-spark', 'bot-circuit', 'bot-pixel', 'bot-scout', 'bot-assistant', 'bot-core', 'bot-android'];
  const palettes = ['sky', 'violet', 'mint', 'orange', 'pink', 'indigo', 'teal', 'slate'];
  let bot;
  for (const id of ids) {
    bot = await service.createBot({ name: id, provider: 'deepseek', model: 'deepseek-chat', avatar: 'art:' + id + ':sky' });
    assert.equal(bot.avatar, 'art:' + id + ':sky');
    for (const palette of palettes) {
      const avatar = 'art:' + id + ':' + palette;
      await service.updateBot({ botId: bot.botId, avatar });
      const boot = await service.bootstrapPayload();
      const saved = boot.bots.find(entry => entry.botId === bot.botId);
      assert.equal(saved.avatar, avatar);
      assert.deepEqual(svg(reopenedClient, { ...saved, name: 'Renamed Bot' }), svg(client, saved));
    }
  }
  const previous = service.repo.getBot(bot.botId).avatar;
  for (const avatar of [
    'art:bot-orbit:unknown', 'art:bot-orbit:', 'art:bot-orbit:sky:extra',
    'art:bot-unknown:sky', 'art:constructor:sky', 'art:bot-orbit:Sky',
    'art:group-team:sky', 'art:planet:sky',
  ]) {
    await assert.rejects(service.updateBot({ botId: bot.botId, avatar }), /未知的/);
    assert.equal(service.repo.getBot(bot.botId).avatar, previous, 'invalid colors cannot alter a saved avatar');
  }
  const trimmed = await service.updateBot({ botId: bot.botId, avatar: '  art:bot-orbit:mint  ' });
  assert.equal(trimmed.avatar, 'art:bot-orbit:mint');
  const legacy = await service.updateBot({ botId: bot.botId, avatar: 'preset:r-previous' });
  assert.equal(legacy.avatar, 'preset:r-previous');
});

test('Bot and group preset selections stay distinct and survive saving and reopening', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'bot-team-avatar-'));
  const { ctx } = fakeCtx(path.join(home, 'storages'));
  const service = new BotTeamService(ctx, resolveConfig({
    dataDir: path.join(home, 'data'), defaultCwd: home, migrateLegacyLayout: false,
  }), offlineUpdateDependencies);
  t.after(async () => {
    await service.dispose();
    await rm(home, { recursive: true, force: true });
  });
  await service.ready;
  const noop = () => {};
  const client = loadClient();
  const modelCatalog = { groups: [{ id: 'deepseek', models: [{ id: 'deepseek-chat' }] }] };
  const presetButtons = (tree) => {
    const picker = walk(tree).find(node => node.props?.role === 'group' && node.props['aria-label'] === '预置头像');
    assert.ok(picker, 'preset picker is named for assistive technology');
    return walk(picker).filter(node => node.type === 'button');
  };
  const assertArt = (kind, record, id) => {
    const node = kind === 'bot' ? client.Avatar({ bot: record }) : client.GroupAvatar({ group: record });
    const art = walk(node).find(child => typeof child.type === 'function' && child.props.id === id);
    assert.ok(art, 'saved preset resolves to its illustration');
    assert.equal(art.type(art.props).type, 'svg');
  };
  const selectedIds = [];
  const records = {};
  for (const kind of ['bot', 'group']) {
    const component = kind === 'bot' ? client.BotFormDialog : client.GroupFormDialog;
    const props = { onClose: noop, onSaved: noop, modelCatalog, folders: [] };
    const buttons = presetButtons(client.remount(component, props));
    assert.ok(buttons.length >= 6, 'each entity offers its own selection');
    const ids = buttons.map(button => button.props.key);
    assert.ok(ids.every(id => id.startsWith(kind + '-')), 'picker contains only its own category');
    selectedIds.push(ids);
    let record;
    for (const id of ids) {
      presetButtons(client.render(component, props)).find(button => button.props.key === id).props.onClick();
      const tree = client.render(component, props);
      const preview = walk(tree).find(node => node.type === (kind === 'bot' ? client.Avatar : client.GroupAvatar));
      const avatar = preview.props[kind].avatar;
      assert.equal(avatar, 'art:' + id);
      assert.deepEqual(presetButtons(tree).filter(button => button.props['aria-pressed']).map(button => button.props.key), [id]);
      record = record
        ? await service.dispatch(kind + '.update', { [kind + 'Id']: record[kind + 'Id'], avatar })
        : await service.dispatch(kind + '.create', { name: 'Avatar Bot', title: 'Avatar group', provider: 'deepseek', model: 'deepseek-chat', avatar });
      const boot = await service.bootstrapPayload();
      const saved = boot[kind === 'bot' ? 'bots' : 'groups'].find(entry => entry[kind + 'Id'] === record[kind + 'Id']);
      assert.equal(saved.avatar, avatar);
      const reopened = client.remount(component, { ...props, [kind]: saved });
      assert.equal(presetButtons(reopened).find(button => button.props['aria-pressed']).props.key, id);
      assertArt(kind, saved, id);
    }
    records[kind] = record;
  }
  assert.equal(selectedIds[0].some(id => selectedIds[1].includes(id)), false);
  for (const id of ['planet', 'rocket', 'cloud', 'bolt', 'leaf', 'flame', 'star', 'moon', 'wave', 'flower']) {
    for (const kind of ['bot', 'group']) {
      const saved = await service.dispatch(kind + '.update', { [kind + 'Id']: records[kind][kind + 'Id'], avatar: 'art:' + id });
      assert.equal(saved.avatar, 'art:' + id, 'legacy illustrations still save');
      assertArt(kind, saved, id);
    }
  }
  await assert.rejects(service.updateBot({ botId: records.bot.botId, avatar: 'art:bot-unknown' }), /未知的插画头像/);
  await assert.rejects(service.updateGroup({ groupId: records.group.groupId, avatar: 'art:group-unknown' }), /未知的插画头像/);
});

test('bootstrap and health omit hourly quotas while the real engine enforces the daily budget', async (t) => {
  t.mock.method(Date, 'now', () => new Date(2026, 9, 27, 12).getTime());
  const home = await mkdtemp(path.join(os.tmpdir(), 'bot-team-quota-'));
  const { ctx } = fakeCtx(path.join(home, 'storages'));
  const service = new BotTeamService(ctx, resolveConfig({
    dataDir: path.join(home, 'data'),
    defaultCwd: home,
    migrateLegacyLayout: false,
    maxTurnsPerHour: 120,
    dailyTokenBudget: 1000,
  }), offlineUpdateDependencies);
  t.after(async () => {
    await service.dispose();
    await rm(home, { recursive: true, force: true });
  });
  await service.ready;
  const group = await service.createGroup({ title: 'Quota test' });
  const boot = await service.bootstrapPayload();
  for (const config of [service.config, boot.config, boot.health.config, service.healthPayload().config]) {
    assert.equal(Object.hasOwn(config, 'maxTurnsPerHour'), false);
    assert.equal(config.dailyTokenBudget, 1000);
  }
  assert.deepEqual(boot.health.quotas[group.groupId], { ok: true, tokensToday: 0, tokenLimit: 1000 });
  assert.doesNotThrow(() => service.engine.assertQuota(group.groupId));

  const reply = service.engine.createMessage({ groupId: group.groupId, author: { type: 'bot' }, text: 'used budget' });
  reply.usage = { inputTokens: 600, outputTokens: 400 };
  await service.repo.putMessage(reply);
  assert.throws(() => service.engine.assertQuota(group.groupId), (error) => error.code === 'quota' && /今日 token/.test(error.message));
  const health = await (await service.handleHealth()).json();
  assert.deepEqual(health.quotas[group.groupId], {
    ok: false,
    reason: '本群今日 token 用量已达上限（1000 / 1000），请明天再试或调整配额',
    tokensToday: 1000,
    limit: 1000,
  });
  assert.equal(Object.hasOwn(health.config, 'maxTurnsPerHour'), false);
});

test('the real service boots, registers its routes/tools, and drives direct chats + folders end to end', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'bot-team-service-'));
  const { ctx, routes, tools } = fakeCtx(path.join(home, 'storages'));
  const service = new BotTeamService(
    ctx,
    resolveConfig({
      dataDir: path.join(home, 'data'),
      botsDir: path.join(home, 'data', 'bots'),
      defaultCwd: home,
      migrateLegacyLayout: false,
      smokeResultsDir: path.join(home, 'smoke'),
    }),
    offlineUpdateDependencies,
  );
  try {
    await service.ready;
    assert.equal(routes.length, 15, 'bootstrap/update/messages/conversations/execution/session-history/session-export/events/action/health/file/upload/attachment/skills/export-pdf routes');
    assert.deepEqual(
      routes.map((route) => route.path).sort(),
      [
        '/api/bot-team.action',
        '/api/bot-team.attachment',
        '/api/bot-team.bootstrap',
        '/api/bot-team.conversations',
        '/api/bot-team.events',
        '/api/bot-team.export.pdf',
        '/api/bot-team.file',
        '/api/bot-team.health',
        '/api/bot-team.message-execution',
        '/api/bot-team.messages',
        '/api/bot-team.session-export',
        '/api/bot-team.session-history',
        '/api/bot-team.skills',
        '/api/bot-team.update',
        '/api/bot-team.upload',
      ],
    );
    assert.equal(tools.length, 10, 'all model tools registered');

    const health = service.healthPayload();
    assert.equal(health.domain.schemaVersion, 8);
    assert.equal(health.domain.counts.folders, 0);

    const bot = await service.dispatch('bot.create', {
      name: '集成测试 Bot',
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    assert.ok(bot.directGroupId);
    const direct = service.repo.getGroup(bot.directGroupId);
    assert.equal(direct.workspaceCwd, path.join(home, 'data', 'direct', bot.botId));
    assert.equal((await stat(direct.workspaceCwd)).isDirectory(), true);
    const boot = await service.bootstrapPayload();
    assert.equal(boot.folders.length, 0);
    assert.equal(boot.groups.filter((group) => group.kind === 'direct').length, 1);
    assert.equal(boot.plugin.packageName, 'dsh-bot-team');
    assert.equal(boot.plugin.version, PLUGIN_INFO.version);
    assert.equal(boot.plugin.author, 'shper');
    assert.equal(service.healthPayload().pluginVersion, PLUGIN_INFO.version);

    const folder = await service.dispatch('folder.create', { title: '工作' });
    const group = await service.dispatch('group.create', { title: '集成群', folderId: folder.folderId });
    assert.equal(group.folderId, folder.folderId);
    assert.equal(group.workspaceCwd, path.join(home, 'data', 'groups', group.groupId));
    assert.equal((await stat(group.workspaceCwd)).isDirectory(), true);
    await service.dispatch('group.reorder', {
      kind: 'group',
      folderId: folder.folderId,
      movedGroupId: group.groupId,
      orderedIds: [group.groupId],
    });
    const after = await service.bootstrapPayload();
    assert.equal(after.folders[0].folderId, folder.folderId);
    assert.equal(after.groups.find((entry) => entry.groupId === group.groupId).folderId, folder.folderId);
    assert.equal(service.healthPayload().domain.counts.folders, 1);
  } finally {
    await service.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

test('manual exceptions stay out of shared task records and apply only to the confirmed native input', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'bot-team-agreement-'));
  const { ctx } = fakeCtx(path.join(home, 'storages'));
  const service = new BotTeamService(ctx, resolveConfig({
    dataDir: path.join(home, 'data'), defaultCwd: home, migrateLegacyLayout: false,
  }), offlineUpdateDependencies);
  t.after(async () => { await service.dispose(); await rm(home, { recursive: true, force: true }); });
  await service.ready;
  const { repo } = service;
  const { botId } = await service.dispatch('bot.create', { name: 'Alice', provider: 'deepseek', model: 'deepseek-chat' });
  const group = async title => {
    const { groupId } = await service.dispatch('group.create', { title });
    const { membershipId } = await service.dispatch('member.add', { botId, groupId });
    return { groupId, assigneeMembershipId: membershipId, title: 'Update', acceptance: 'Update all' };
  };
  const first = await group('One');
  const original = await service.dispatch('task.create', first);
  const { groupId, taskId } = original;
  const inspect = task => service.dispatch('task.inspect', { groupId: task.groupId, taskId: task.taskId });
  const initial = (await inspect(original)).agreement;
  const write = extra => service.dispatch('task.agreement', { groupId, taskId, scope: 'task', version: initial.version,
    operation: 'confirm', sendToBot: true, text: 'keep-private-card', ...extra });
  for (const invalid of [{ operation: 'suggest' }, { scope: 'workspace' }, { text: ' ' }, { text: 'x'.repeat(2001) }]) {
    await assert.rejects(write(invalid), { code: 'invalid-input' });
  }
  assert.equal(repo.getMeta('task-agreement:' + taskId), undefined);
  const native = await nativeFixture(t);
  native.pool.repo = repo;
  native.durable.members = repo.members;
  service.engine.pool = native.pool;
  ctx.agents = native.ctx.agents;
  service.engine.taskHook = () => {};
  const submit = native.pool.submit.bind(native.pool);
  const deliver = async (task, phase = 'dispatch') => {
    const sent = deferred();
    native.pool.submit = async (...args) => { await submit(...args); sent.resolve(native.calls.submissions.at(-1)); };
    let job;
    if (phase === 'review') {
      service.engine.requestReview({ groupId, targetMessageId: repo.messagesOf(groupId).at(-1).messageId,
        reviewerMembershipId: first.assigneeMembershipId, taskId: task.taskId });
      job = service.engine.running.get(first.assigneeMembershipId);
    } else job = service.engine.enqueueTaskTurn({ taskId: task.taskId, phase });
    const request = await Promise.race([sent.promise, job.done.then(() => assert.fail(job.error || 'no input'))]);
    assert.doesNotMatch(job.promptPreview, /keep-private-card|updated exception/);
    service.engine.finishJob(job, 'done');
    await job.done;
    return { session: request.agent.id, input: request.input.content.map(part => part.text).join('') };
  };
  await write({ sendToBot: undefined });
  const legacy = (await inspect(original)).agreement;
  assert.equal(legacy.outdated, true);
  assert.doesNotMatch((await deliver(original)).input, /keep-private-card/);
  const results = await Promise.allSettled([write({ version: legacy.version }), write({ version: legacy.version })]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const saved = (await inspect(original)).agreement;
  assert.equal(saved.text, 'keep-private-card');
  const priorGroup = structuredClone(repo.getGroup(groupId));
  await repo.putGroup({ ...priorGroup, workspaceCwd: path.join(home, 'other-project') });
  assert.equal((await inspect(original)).agreement.text, '');
  await assert.rejects(write({ version: saved.version }), { code: 'invalid-input' });
  await repo.putGroup(priorGroup);
  const second = await service.dispatch('task.create', first);
  const approved = await deliver(original);
  assert.match(approved.input, /keep-private-card/);
  assert.match((await deliver(original, 'review')).input, /keep-private-card/);
  const unrelated = await deliver(second);
  assert.notEqual(unrelated.session, approved.session);
  assert.doesNotMatch(unrelated.input, /keep-private-card/);
  const other = await service.dispatch('task.create', await group('Two'));
  await assert.rejects(write({ groupId: other.groupId }), { code: 'not-found' });
  for (const task of [second, other]) {
    assert.equal((await inspect(task)).agreement.text, '');
    await assert.rejects(write({ groupId: task.groupId, taskId: task.taskId }), { code: 'invalid-input' });
  }
  for (const task of [original, second, other]) {
    const params = { repo, botId, groupId: task.groupId, task: repo.getTask(task.taskId), contextMessages: repo.messagesOf(task.groupId) };
    for (const build of [buildTurnPrompt, buildTaskPrompt, buildTaskRevisionPrompt]) assert.doesNotMatch(build(params), /keep-private-card/);
    assert.doesNotMatch(JSON.stringify([params.task, service.taskSearchRows(), service.listTasks(task.groupId)]), /keep-private-card/);
  }
  await service.dispatch('task.update', { groupId, taskId, acceptance: 'Changed' });
  await assert.rejects(write({ version: saved.version }), { code: 'invalid-input' });
  const changed = (await inspect(original)).agreement;
  assert.equal(changed.outdated, true);
  assert.doesNotMatch((await deliver(original)).input, /keep-private-card/);
  await write({ version: changed.version, text: 'updated exception' });
  const edited = (await inspect(original)).agreement;
  assert.equal(edited.text, 'updated exception');
  assert.equal(edited.outdated, false);
  const revision = await deliver(original, 'revision');
  assert.match(revision.input, /updated exception/);
  const count = native.calls.submissions.length;
  native.pool.submit = async (...args) => {
    await write({ operation: 'revoke', version: edited.version });
    await submit(...args);
  };
  const pending = service.engine.enqueueTaskTurn({ taskId, phase: 'revision' });
  await pending.done;
  assert.match(pending.error, /任务例外已变化/);
  assert.equal(native.calls.submissions.length, count);
  assert.equal((await inspect(original)).agreement.text, '');
  const revoked = await deliver(original, 'revision');
  assert.notEqual(revoked.session, revision.session);
  assert.doesNotMatch(revoked.input, /updated exception/);
  assert.equal(repo.getMeta('task-agreement:' + taskId).text, '');
  await assert.rejects(write(), { code: 'invalid-input' });
  await repo.commitConversation(groupId, { requestId: 'next', expectedConversationId: original.conversationId });
  await assert.rejects(inspect(original), { code: 'historical-target' });
  const fresh = await service.dispatch('task.create', first);
  assert.equal((await inspect(fresh)).agreement.text, '');
  assert.doesNotMatch(buildTurnPrompt({ repo, botId, groupId, contextMessages: repo.messagesOf(groupId) }), /keep-private-card|updated exception/);
  await repo.deleteTask(taskId);
  assert.equal(repo.getMeta('task-agreement:' + taskId), undefined);
});

test('rejecting a manual draft never sends an action', () => {
  const client = loadClient();
  const writes = [];
  const props = { task: { description: 'Original' }, agreement: { version: 'v', text: '' },
    button: (label, onClick, disabled) => ({ type: 'button', props: { onClick, disabled, children: label } }),
    mutate: (name, payload) => writes.push([name, payload]) };
  const panel = () => client.render(client.TaskAgreement, props);
  const field = () => walk(panel()).find(node => node.type === 'textarea');
  const click = label => walk(panel()).find(node => node.type === 'button' && text(node) === label).props.onClick();
  assert.match(text(panel()), /Original/);
  field().props.onChange({ target: { value: 'draft' } });
  click('拒绝修改');
  assert.equal(field().props.value, '');
  assert.equal(writes.length, 0);
  field().props.onChange({ target: { value: 'edited' } });
  click('确认保存');
  assert.deepEqual(JSON.parse(JSON.stringify(writes)), [['agreement', { operation: 'confirm', scope: 'task', version: 'v', sendToBot: true, text: 'edited' }]]);
});

test('group task history, annotation revision, handoff retries and late delivery', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'bot-team-history-'));
  const { ctx } = fakeCtx(path.join(home, 'storages'));
  const service = new BotTeamService(ctx, resolveConfig({
    dataDir: path.join(home, 'data'), defaultCwd: home, migrateLegacyLayout: false,
  }), offlineUpdateDependencies);
  t.after(async () => { await service.dispose(); await rm(home, { recursive: true, force: true }); });
  await service.ready;
  const { groupId, workspaceCwd } = await service.dispatch('group.create', { title: 'Group' });
  const ids = [];
  for (const name of ['Alice', 'Bob']) {
    const { botId } = await service.dispatch('bot.create', { name, provider: 'deepseek', model: 'deepseek-chat' });
    ids.push((await service.dispatch('member.add', { groupId, botId })).membershipId);
  }
  const { taskId } = await service.dispatch('task.create', { groupId, title: 'Review', description: 'Update\n分支：fix/one', assigneeMembershipId: ids[0] });
  const [row] = service.taskSearchRows();
  assert.deepEqual(row, { id: taskId, groupId, title: 'Review', groupTitle: 'Group', branch: 'fix/one', cwd: workspaceCwd, updatedAt: row.updatedAt, status: 'pending' });
  assert.ok(row.updatedAt > 1e12);
  const call = (name, extra) => service.dispatch('task.' + name, { groupId, taskId, ...extra });
  const jobs = [];
  let fail = false;
  service.engine.enqueueTaskTurn = ({ phase }) => {
    if (fail) throw new Error('Cannot start');
    const task = service.repo.getTask(taskId);
    jobs.push({ kind: phase === 'revision' ? 'task_revision' : 'task', groupId, membershipId: task.assigneeMembershipId, meta: { taskId, attemptId: task.attemptId } });
    return jobs.at(-1);
  };
  const deliver = async (job, text) => {
    const message = service.engine.createMessage({ groupId, author: { type: 'bot', name: 'Bot' }, kind: 'task', status: 'done', text, meta: job.meta });
    await service.onTaskJobFinished(job, message, 'done');
    return message.messageId;
  };
  const realDateNow = Date.now;
  const sameTime = 1_800_000_000_000;
  t.after(() => { Date.now = realDateNow; });
  const atSameTime = async action => {
    Date.now = () => sameTime;
    try { return await action(); }
    finally { Date.now = realDateNow; }
  };
  await atSameTime(() => service.engine.createMessage({ groupId, author: { type: 'human', name: 'User' }, text: 'Question' }));
  await call('dispatch');
  assert.equal((await call('inspect')).live, 'unknown');
  const deliveryId = await atSameTime(() => deliver(jobs[0], 'old\ncontext'));
  assert.equal((await call('source', { messageId: deliveryId })).text, 'old\ncontext');
  const notes = ['one', 'two', 'three'].map(text => ({ text, excerpt: 'old' }));
  await assert.rejects(call('annotate', { deliveryId, notes: [{ text: 'one', excerpt: 'missing' }] }));
  const revision = await atSameTime(() => call('annotate', { deliveryId, notes }));
  assert.equal(jobs.length, 2);
  assert.equal(revision.notes.length, 3);
  fail = true;
  const handoff = { assigneeMembershipId: ids[1], attemptId: revision.attemptId };
  await assert.rejects(call('handoff', handoff), /原生活动/);
  assert.equal(jobs.length, 2);
  const stopping = (await call('inspect')).task;
  assert.equal(stopping.handoff.state, 'stopping');
  ctx.get = name => name === 'botTeamNativeActivity' ? { capability: { supported: true }, collect: () => [] } : undefined;
  await assert.rejects(call('handoff', { ...handoff, attemptId: stopping.attemptId }), /Cannot start/);
  const failed = (await call('inspect')).task;
  assert.equal(failed.handoff.state, 'failed');
  assert.ok(failed.handoff.stoppedAt);
  fail = false;
  const retry = () => call('handoff', { ...handoff, attemptId: failed.attemptId });
  const retries = await Promise.allSettled([retry(), retry()]);
  assert.equal(retries.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(jobs.length, 3);
  assert.equal((await call('inspect')).task.handoff.state, 'waiting');
  await service.onTaskJobFinished(jobs[2], null, 'claimed');
  assert.equal((await call('inspect')).task.handoff.state, 'confirmed');
  const latest = await atSameTime(() => deliver(jobs[2], 'context\nnew'));
  await atSameTime(() => deliver(jobs[1], 'late'));
  await assert.rejects(call('accept', { deliveryId }), /版本已变化/);
  await atSameTime(() => call('accept'));
  for (const n of revision.notes.slice(0, 2)) await call('resolve', { noteId: n.id, resolved: true });
  const result = await call('inspect');
  assert.ok(result.entries.every(entry => entry.at === sameTime));
  assert.equal(result.task.notes.filter(n => !n.resolved).length, 1);
  assert.equal(result.task.deliverableMessageId, latest);
  assert.deepEqual(result.versions, ['old\ncontext', 'context\nnew']);
  assert.deepEqual(result.entries.map(e => e.kind), ['question', 'delivery', 'changes', 'delivery', 'accepted']);
  assert.equal(result.entries.find(e => e.kind === 'changes').messageId, deliveryId);
  const acceptedEntry = result.entries.find(e => e.kind === 'accepted');
  assert.equal(acceptedEntry.version, 2);
  assert.equal(acceptedEntry.messageId, latest);
  await call('resolve', { noteId: revision.notes[0].id, resolved: false });
  assert.equal((await call('inspect')).task.notes.filter(n => !n.resolved).length, 2);
  await service.repo.deleteMessage(deliveryId);
  await assert.rejects(call('source', { messageId: deliveryId }), /原文/);
  assert.equal((await call('inspect')).versions[0], null);
});

test('a reconnected queue stays unverified across panel remounts until a new execution record arrives', async () => {
  const record = { taskId: 't', title: 'Review', attemptId: 'a', status: 'in_progress', confirmedAt: 1234 };
  const group = { groupId: 'g', tasks: [record] };
  const requests = [];
  let live = 'queued';
  const client = loadClient({ lifecycleEffects: true, fetch: async (_, options) => {
    requests.push(JSON.parse(options.body).action);
    return { ok: true, json: async () => ({ ok: true, result: { task: record, entries: [], live, confirmedAt: 1234, versions: ['old\nsame', 'new\nsame'] } }) };
  } });
  let state = { ...client.initialState, groups: [group] };
  const connect = offline => { state = client.reducer(state, { type: 'taskConnection', groupId: 'g', offline }); };
  const panel = async () => {
    const props = { group, members: [], bots: [], record, id: 't', connection: state.taskConnection };
    client.render(client.TaskDetail, props);
    client.flushEffects();
    await new Promise(resolve => setImmediate(resolve));
    return client.render(client.TaskDetail, props);
  };
  connect(false);
  assert.match(text(await panel()), /排队中/);
  connect(true);
  assert.match(text(await panel()), /离线，待核实/);
  client.unmount();
  assert.match(text(await panel()), /任务记录 · 进行中实时执行 · 离线，待核实最后确认/);
  connect(false);
  assert.match(text(await panel()), /实时执行 · 待核实/);
  client.unmount();
  const tree = await panel();
  assert.match(text(tree), /实时执行 · 待核实/);
  assert.equal(text(walk(tree).find(n => n.type === 'pre')), '− old\n+ new');
  live = 'running';
  walk(tree).find(n => n.type === 'button' && text(n) === '核对执行记录').props.onClick();
  const running = await panel();
  assert.match(text(running), /实时执行 · 执行中/);
  assert.ok(walk(running).some(n => n.type === 'button' && n.props['aria-label'] === '核对执行记录'));
  assert.deepEqual(requests, Array(4).fill('task.inspect'));
  client.unmount();
});
