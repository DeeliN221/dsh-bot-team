/**
 * Per-group chat behavior preferences, one meta record per group.
 *
 * A meta key (instead of fields on the group record) keeps existing group
 * records byte-identical: no startup migration writes, no unknown field for
 * other group consumers, and a missing record simply means "defaults". Meta is
 * loaded into memory once, so the engine can read the current value on every
 * dispatch without awaiting I/O.
 *
 * `group-settings:<groupId>` → { replyAllWithoutMention: boolean }
 */
export const GROUP_SETTINGS_KEY_PREFIX = 'group-settings:';

/**
 * Default is "every enabled bot answers a message that mentions nobody"
 * (2026-11-30 user decision: 不 @ 也要全员应答). A group can still turn the switch
 * off explicitly through `updateGroupSettings`; the record is then authoritative.
 */
export const DEFAULT_GROUP_SETTINGS = Object.freeze({ replyAllWithoutMention: true });

const SETTING_KEYS = Object.keys(DEFAULT_GROUP_SETTINGS);

export function groupSettingsKey(groupId) {
  return GROUP_SETTINGS_KEY_PREFIX + String(groupId ?? '');
}

/** Tolerant read: legacy/missing/corrupt records fall back field by field. */
export function normalizeGroupSettings(value) {
  const settings = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return Object.fromEntries(SETTING_KEYS.map((key) => [
    key,
    Object.hasOwn(settings, key) && typeof settings[key] === 'boolean' ? settings[key] : DEFAULT_GROUP_SETTINGS[key],
  ]));
}

/** Strict write validation: every setting present, no extras, canonical booleans. */
export function isGroupSettings(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === SETTING_KEYS.length
    && SETTING_KEYS.every((key) => Object.hasOwn(value, key) && typeof value[key] === 'boolean');
}

/** Current settings for one group, read from the repository meta table. */
export function readGroupSettings(repo, groupId) {
  return normalizeGroupSettings(repo?.getMeta?.(groupSettingsKey(groupId)));
}
