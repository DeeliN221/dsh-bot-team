/**
 * Backward-compatible per-group settings, one meta record per group.
 *
 * A meta key (instead of fields on the group record) keeps existing group
 * records byte-identical: no startup migration writes, no unknown field for
 * other group consumers, and a missing record simply means "defaults". The
 * legacy replyAllWithoutMention field remains available to existing API clients,
 * but group dispatch now requires explicit mentions.
 *
 * `group-settings:<groupId>` → { replyAllWithoutMention: boolean }
 */
export const GROUP_SETTINGS_KEY_PREFIX = 'group-settings:';

/** New groups keep the legacy switch off; dispatch requires explicit mentions. */
export const DEFAULT_GROUP_SETTINGS = Object.freeze({ replyAllWithoutMention: false });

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
