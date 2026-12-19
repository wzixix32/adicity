export const SESSION_EXPIRES_KEY = "adicity.session.expiresAt";
export const CONNECTED_SITES_KEY = "adicity.connectedSites";
export const AUTOLOCK_KEY = "adicity.autolockMinutes";
export const AUTOLOCK_MINUTES = [5, 15, 30] as const;
export const DEFAULT_AUTOLOCK_MINUTES = 15;
export const DEFAULT_SESSION_TTL_MS = DEFAULT_AUTOLOCK_MINUTES * 60 * 1000;
