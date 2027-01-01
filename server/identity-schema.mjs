import { pairSchema } from './identity-pair.mjs'

// Keep private login identifiers out of members.* and out of shared snapshots.
export const admissionFormLifetime = 10 * 60_000

// The previous release did not record the issuing client. Both runtimes
// migrate only unclassified bearers in their startup transaction. Explicit
// browser sessions and new identity sessions keep their original scope.
export const identitySchema = `
  ${pairSchema}
  CREATE TABLE IF NOT EXISTS session_scopes (
    hash TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE,
    identityOnly INTEGER NOT NULL CHECK(identityOnly IN (0,1))
  );
  CREATE TABLE IF NOT EXISTS migrated_sessions (
    hash TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE
  );
  INSERT OR IGNORE INTO migrated_sessions(hash)
    SELECT s.hash FROM sessions s LEFT JOIN session_scopes p ON p.hash=s.hash WHERE p.hash IS NULL;
  INSERT OR IGNORE INTO session_scopes(hash,identityOnly)
    SELECT hash,1 FROM migrated_sessions;
  CREATE TABLE IF NOT EXISTS wechat_links (
    identityHash TEXT PRIMARY KEY,
    memberId TEXT NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
    linkedAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admission_sites (
    id TEXT PRIMARY KEY, creator TEXT NOT NULL REFERENCES members(id),
    label TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('dynamic','review')),
    capacity INTEGER NOT NULL, createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL,
    seed TEXT NOT NULL, stoppedAt INTEGER
  );
  CREATE INDEX IF NOT EXISTS admission_expiry ON admission_sites(expiresAt);
  CREATE TABLE IF NOT EXISTS admission_closed_counts (
    siteId TEXT PRIMARY KEY NOT NULL REFERENCES admission_sites(id) ON DELETE CASCADE,
    joinedCount INTEGER NOT NULL CHECK(joinedCount > 0)
  );
  CREATE TABLE IF NOT EXISTS admission_claims (
    id TEXT PRIMARY KEY,
    claimHash TEXT NOT NULL UNIQUE,
    siteId TEXT NOT NULL REFERENCES admission_sites(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK(status IN ('draft','pending','approved','denied','joined')),
    createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL,
    profile TEXT, kind TEXT, identityHash TEXT,
    memberId TEXT UNIQUE REFERENCES members(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS admission_by_site ON admission_claims(siteId,status,expiresAt);
  CREATE INDEX IF NOT EXISTS admission_by_expiry ON admission_claims(expiresAt);
  CREATE INDEX IF NOT EXISTS admission_by_wechat ON admission_claims(identityHash);
  CREATE TABLE IF NOT EXISTS identity_claims (
    claimHash TEXT PRIMARY KEY REFERENCES admission_claims(claimHash) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS admission_devices (
    claimHash TEXT PRIMARY KEY REFERENCES admission_claims(claimHash) ON DELETE CASCADE,
    deviceHash TEXT NOT NULL, expiresAt INTEGER NOT NULL, deliveryNonce TEXT
  );
  CREATE INDEX IF NOT EXISTS admission_device_lookup ON admission_devices(deviceHash,expiresAt);
  CREATE TABLE IF NOT EXISTS admission_closed_batches (
    deviceHash TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS admission_batch_expiry ON admission_closed_batches(expiresAt);
`
