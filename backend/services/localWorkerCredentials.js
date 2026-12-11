const { randomBytes, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");

const deriveKey = promisify(scrypt);
const keyLength = 64;
const settings = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function getWorkerCredential(db, userId) {
  return (db.local_worker_credentials || []).find(row => String(row.user_id) === String(userId));
}

async function makeWorkerCredential(userId, password) {
  const salt = randomBytes(16).toString("hex");
  const hash = await deriveKey(password, salt, keyLength, settings);
  return { user_id: userId, salt, password_hash: hash.toString("hex") };
}

async function verifyWorkerCredential(credential, password) {
  if (!credential || typeof password !== "string" || password.length > 128 ||
      !/^[a-f0-9]{32}$/.test(credential.salt) || !/^[a-f0-9]{128}$/.test(credential.password_hash)) return false;
  const expected = Buffer.from(credential.password_hash, "hex");
  return timingSafeEqual(expected, await deriveKey(password, credential.salt, keyLength, settings));
}

module.exports = { getWorkerCredential, makeWorkerCredential, verifyWorkerCredential };
