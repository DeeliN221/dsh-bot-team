import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient, text, walk } from './client-harness.js';

function renderPage(loading) {
  const base = loadClient();
  const client = loadClient({ state: { ...base.initialState, loading } });
  return { client, tree: client.render(client.BotTeamPage) };
}

test('loading never paints a full-area mask over the chat view', () => {
  const { client, tree } = renderPage(true);
  const chat = walk(tree).find(node => node.props?.className === 'bt-chat-view');
  assert.ok(chat, 'chat view is present while loading');
  const masks = walk(tree).filter(node => node.props?.style?.position === 'absolute' && node.props?.style?.inset === 0);
  assert.equal(masks.length, 0, 'no absolute full-inset loading mask');
  assert.equal(walk(tree).some(node => node.props?.className === 'bt-root' && text(node).includes('加载 Bot Team')), false);
  const status = walk(tree).find(node => node.props?.role === 'status' && text(node).includes('加载 Bot Team'));
  assert.ok(status, 'loading is a local inline status');
  assert.equal(status.props.style.position, undefined);
  const ready = renderPage(false).tree;
  assert.equal(walk(ready).some(node => node.props?.role === 'status' && text(node).includes('加载 Bot Team')), false);
});

test('a failed load stops loading and offers a retry', () => {
  const base = loadClient();
  const client = loadClient({ state: { ...base.initialState, loading: true, error: '无法连接 Host：boom' } });
  const tree = client.render(client.BotTeamPage);
  const retry = walk(tree).find(node => node.type === 'button' && text(node) === '重试');
  assert.ok(retry, 'retry button appears after a failure');
  retry.props.onClick();
  assert.equal(client.effects.length > 0, true);
});

test('loading=false with a settled state stays dismissed', () => {
  const base = loadClient();
  const client = loadClient({ state: { ...base.initialState, loading: false } });
  const tree = client.render(client.BotTeamPage);
  assert.equal(walk(tree).some(node => text(node).includes('正在加载 Bot Team')), false);
});

test('dialog backdrop remains viewport fixed', () => {
  const client = loadClient();
  const modal = client.render(client.Modal, { title: 'Test', onClose() {} });
  assert.equal(modal.props.style.position, 'fixed');
  assert.equal(modal.props.style.inset, 0);
  assert.equal(modal.props.style.zIndex, 100);
  assert.ok(walk(modal).some(node => node.props?.role === 'dialog' && node.props['aria-modal'] === 'true'));
});
