// Made-up secrets for the e2e server, and for a trial on a local copy of the
// data. They are never for production, and must never be the real ones. The hash
// uses 1,000 iterations (it records its own count) and was generated with
// hashPassword(E2E_PASSPHRASE, 1000).
export const E2E_PASSPHRASE = "test e2e sel poivre thym laurier";
export const E2E_PASSWORD_HASH =
  "pbkdf2$1000$Jduys+ETMQUOLukK15Y95Q==$o/8BkBMAJefB5P1C89onoEKPUXeiVmwY3gyKJlO3DZM=";
export const E2E_SESSION_SECRET = "e2e-session-secret-not-a-real-one";
