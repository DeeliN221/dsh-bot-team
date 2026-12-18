/**
 * Shared helpers for the Bot Team Host half: config normalization, ids, small
 * validators, SSE bus and tiny HTTP helpers. No DSH package imports so a
 * profile-installed plain-JS bundle stays resolvable.
 */
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export function resolveConfig(raw = {}) {
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const dataDir = typeof raw.dataDir === 'string' && raw.dataDir.trim().length > 0
    ? raw.dataDir.trim()
    : path.join(dshHome, 'dsh-bot-team');
  const botsDir = typeof raw.botsDir === 'string' && raw.botsDir.trim().length > 0
    ? raw.botsDir.trim()
    : path.join(dataDir, 'bots');
  const defaultCwd = typeof raw.defaultCwd === 'string' && raw.defaultCwd.trim().length > 0
    ? raw.defaultCwd.trim()
    : process.cwd();
  let advisorWorkspacePath;
  if (typeof raw.advisorWorkspacePath === 'string' && raw.advisorWorkspacePath.trim().length > 0) {
    const configured = raw.advisorWorkspacePath.trim();
    if (!path.isAbsolute(configured) || configured.includes('\0')) {
      throw new Error('advisorWorkspacePath must be an absolute directory path');
    }
    advisorWorkspacePath = path.resolve(configured);
    if (advisorWorkspacePath === path.parse(advisorWorkspacePath).root) {
      throw new Error('advisorWorkspacePath must be narrower than the filesystem root');
    }
  } else if (raw.advisorWorkspacePath !== undefined && raw.advisorWorkspacePath !== '') {
    throw new Error('advisorWorkspacePath must be an absolute directory path');
  } else {
    advisorWorkspacePath = undefined;
  }
  const positiveInt = (value, fallback, min, max) =>
    Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  return {
    dataDir: path.resolve(dataDir),
    botsDir: path.resolve(botsDir),
    defaultCwd: path.resolve(defaultCwd),
    advisorWorkspacePath,
    migrateLegacyLayout: raw.migrateLegacyLayout !== false,
    maxParallelTurns: positiveInt(raw.maxParallelTurns, 3, 1, 8),
    maxContextMessages: positiveInt(raw.maxContextMessages, 40, 5, 200),
    // Native sessions may wait for approval, children, or a continuing goal.
    // Zero follows the native lifecycle instead of imposing a five-minute cap.
    turnTimeoutMs: raw.turnTimeoutMs === 0 || raw.turnTimeoutMs === undefined ? 0 : positiveInt(raw.turnTimeoutMs, 0, 5000, 3600000),
    maxMessageChars: positiveInt(raw.maxMessageChars, 40000, 1000, 200000),
    maxGroups: positiveInt(raw.maxGroups, 50, 1, 500),
    enableModelTools: raw.enableModelTools !== false,
    botSandbox: raw.botSandbox !== false,
    botApprovalPolicy: raw.botApprovalPolicy === 'never' ? 'never' : 'ask',
    autoDispatchReady: raw.autoDispatchReady === true,
    // 'final' projects only the turn's final answer into the reply body; 'full'
    // keeps the legacy accumulated step transcript.
    resultMode: raw.resultMode === 'final' ? 'final' : 'full',
    // Extra absolute roots whose files the native `present` tool may expose in
    // the group timeline; the Bot working directory is always allowed.
    // 'bot-team' opts the client into the Bot Team daily landing; everything
    // else keeps the host's own default so the migration is config-gated.
    defaultLanding: raw.defaultLanding === 'bot-team' ? 'bot-team' : 'auto',
    deliveryRoots: Array.isArray(raw.deliveryRoots)
      ? raw.deliveryRoots.filter(root => typeof root === 'string' && path.isAbsolute(root)).map(root => path.resolve(root))
      : [],
    dailyTokenBudget: positiveInt(raw.dailyTokenBudget, 5000000, 1000, 100000000),
    toolWaitTimeoutMs: positiveInt(raw.toolWaitTimeoutMs, 180000, 10000, 900000),
    maxMembersPerGroup: positiveInt(raw.maxMembersPerGroup, 12, 1, 50),
    pdfFontPath: typeof raw.pdfFontPath === 'string' ? raw.pdfFontPath.trim() : '',
    smokeTest: raw.smokeTest === true,
    smokeResultsDir: typeof raw.smokeResultsDir === 'string' && raw.smokeResultsDir.trim().length > 0
      ? path.resolve(raw.smokeResultsDir)
      : path.resolve(process.cwd(), '.bot-team'),
  };
}

export const newId = (prefix) => `${prefix}-${randomUUID()}`;

export const now = () => Date.now();

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function fail(code, message) {
  return { ok: false, error: { code, message } };
}

export function sseFrame(type, data) {
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function asString(value, max = 100000) {
  if (typeof value !== 'string') return '';
  return value.length > max ? value.slice(0, max) : value;
}

export function trimmed(value, max = 500) {
  return asString(value, max).trim();
}

/** Minimal record validator used by the domain tables (domain calls parse on load). */
export function recordSchema(label, requiredFields) {
  return {
    parse(value) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${label}: record must be an object`);
      }
      for (const field of requiredFields) {
        if (value[field] === undefined) throw new Error(`${label}: record is missing '${field}'`);
      }
      return value;
    },
  };
}

/** In-process SSE fan-out plus last-sequence bookkeeping, one topic per group. */
export class GroupBus {
  constructor({ bufferSize = 500 } = {}) {
    this.subscribers = new Map();
    this.lastSeq = new Map();
    // Host-process scoped event sequence (strictly separate from timeline and
    // native event seq). Cursors wrap the process epoch so a restarted Host can
    // tell a stale cursor apart from an ordinary gap.
    this.epoch = newId('evt');
    this.eventSeq = 0;
    this.bufferSize = Math.max(50, bufferSize);
    this.buffer = [];
  }

  subscribe(groupId, write) {
    const set = this.subscribers.get(groupId) ?? new Set();
    set.add(write);
    this.subscribers.set(groupId, set);
    return () => {
      set.delete(write);
      if (set.size === 0) this.subscribers.delete(groupId);
    };
  }

  emit(groupId, frame) {
    // Execution seq belongs to a member's session log, not the group timeline.
    if (frame && frame.type !== 'execution.updated' && typeof frame.seq === 'number') this.lastSeq.set(groupId, frame.seq);
    const eventSeq = ++this.eventSeq;
    const cursor = `${this.epoch}:${eventSeq}`;
    let enriched = frame && typeof frame === 'object'
      ? { ...frame, eventSeq, cursor, ...(frame.groupId ? {} : { groupId }) }
      : frame;
    if (enriched && typeof enriched === 'object') {
      // Preserve a single snapshot for queued live delivery and replay.
      try { enriched = structuredClone(enriched); } catch { /* legacy non-record values */ }
      this.buffer.push({ eventSeq, groupId, frame: enriched });
      if (this.buffer.length > this.bufferSize) this.buffer.splice(0, this.buffer.length - this.bufferSize);
    }
    const set = this.subscribers.get(groupId);
    if (!set) return enriched;
    for (const write of [...set]) {
      try {
        write(enriched);
      } catch {
        set.delete(write);
      }
    }
    return enriched;
  }

  seqOf(groupId) {
    return this.lastSeq.get(groupId) ?? 0;
  }

  /** Current global event cursor, including the epoch. */
  cursor() {
    return `${this.epoch}:${this.eventSeq}`;
  }

  /**
   * Reserve a monotonic cursor for a connection-local frame (hello, resync,
   * member.status). These frames are not broadcast or buffered, but giving
   * each one its own eventSeq keeps client de-duplication unambiguous.
   */
  issueCursor() {
    const eventSeq = ++this.eventSeq;
    return { eventSeq, cursor: `${this.epoch}:${eventSeq}` };
  }

  /**
   * Replay missed frames for one group after a client cursor.
   * Returns { ok:true, frames, cursor } or { ok:false, resync, groups }.
   */
  replay(groupId, afterCursor) {
    const groups = groupId ? [groupId] : [];
    if (typeof afterCursor !== 'string' || !afterCursor) return { ok: true, frames: [], cursor: this.cursor() };
    const separator = afterCursor.lastIndexOf(':');
    if (separator <= 0) return { ok: false, resync: 'cursor-expired', groups };
    const epoch = afterCursor.slice(0, separator);
    const seq = Number(afterCursor.slice(separator + 1));
    if (epoch !== this.epoch) return { ok: false, resync: 'epoch-changed', groups };
    if (!Number.isSafeInteger(seq) || seq < 0 || seq > this.eventSeq) return { ok: false, resync: 'cursor-expired', groups };
    if (seq === this.eventSeq) return { ok: true, frames: [], cursor: this.cursor() };
    const oldest = this.buffer.length ? this.buffer[0].eventSeq : this.eventSeq + 1;
    if (seq < oldest - 1) return { ok: false, resync: 'cursor-expired', groups };
    const frames = this.buffer
      .filter(entry => entry.eventSeq > seq && (!groupId || entry.groupId === groupId))
      .map(entry => entry.frame);
    return { ok: true, frames, cursor: this.cursor() };
  }

  closeGroup(groupId) {
    this.subscribers.delete(groupId);
    this.lastSeq.delete(groupId);
  }
}

/** Run one async function with an upper bound, resolving a value on timeout. */
export function withTimeout(promise, ms, onTimeout) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(onTimeout()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        resolve({ ok: false, error: String(error && error.message ? error.message : error) });
      },
    );
  });
}
