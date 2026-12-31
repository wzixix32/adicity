export const SESSION_EXPIRES_KEY = "adicity.session.expiresAt";
export const SESSION_METADATA_KEY = "adicity.session.metadataKey";
export const THEME_KEY = "adicity.theme";
export const CONNECTED_SITES_KEY = "adicity.connectedSites";
export const AUTOLOCK_KEY = "adicity.autolockMinutes";
export const AUTOLOCK_MINUTES = [5, 15, 30] as const;
export const DEFAULT_AUTOLOCK_MINUTES = 15;
export const DEFAULT_SESSION_TTL_MS = DEFAULT_AUTOLOCK_MINUTES * 60 * 1000;

// Shared UI, retry, and cache policy constants.
export const IMAGE_FAILURE_TTL_MS = 10_000;
export const MAX_CACHED_IMAGES = 96;
export const ACTIVITY_PAGE_LIMIT = 20;

export const ADDRESS_BOOK_IMPORTED_IDS_KEY = "adicity.addressBookImportedIds";
export const BACKUP_RESTORED_KEY = "adicity.backupRestored";
