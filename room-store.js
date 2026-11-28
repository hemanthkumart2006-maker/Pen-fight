'use strict';

const lifetimeSeconds = 2 * 60 * 60;

function createMemoryStore() {
  const entries = new Map();
  function read(code) {
    const entry = entries.get(code);
    if (!entry) return null;
    if (entry.expires > Date.now()) return entry.value;
    entries.delete(code);
    return null;
  }
  function save(code, value) {
    entries.set(code, { value, expires: Date.now() + lifetimeSeconds * 1000 });
  }

  return {
    read,
    insert(code, value) {
      if (read(code) !== null) return false;
      if (entries.size >= 500) {
        for (const key of entries.keys()) read(key);
        if (entries.size >= 500) return null;
      }
      save(code, value);
      return true;
    },
    compareAndSet(code, previous, value) {
      if (read(code) !== previous) return false;
      if (value === null) entries.delete(code);
      else save(code, value);
      return true;
    },
  };
}

const compareScript = [
  "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end",
  "if ARGV[2] == '' then return redis.call('DEL', KEYS[1]) end",
  "redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])",
  'return 1',
].join('\n');

function createRedisStore(url, token, environment = 'production') {
  async function command(parts) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(parts),
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) throw new Error('Redis request failed (' + response.status + ')');
    const reply = await response.json();
    if (reply.error) throw new Error('Redis rejected the room command');
    return reply.result;
  }
  const key = code => 'penfight:' + environment + ':room:' + code;

  return {
    read(code) {
      return command(['GET', key(code)]);
    },
    async insert(code, value) {
      return await command(['SET', key(code), value, 'NX', 'EX', lifetimeSeconds]) === 'OK';
    },
    async compareAndSet(code, previous, value) {
      return await command(['EVAL', compareScript, 1, key(code), previous, value ?? '', lifetimeSeconds]) === 1;
    },
  };
}

module.exports = { createMemoryStore, createRedisStore };
