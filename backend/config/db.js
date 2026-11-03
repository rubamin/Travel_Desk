const sql = require('mssql');
const dotenv = require('dotenv');

dotenv.config();

// Builds the mssql config from environment variables (see
// backend/.env.example). If DB_USER/DB_PASS are set, SQL Server
// authentication is used; otherwise this falls back to a trusted
// (Windows) connection, which is convenient for local dev against a
// SQL Server instance running on the same machine.
const useSqlAuth = Boolean(process.env.DB_USER && process.env.DB_PASS);

const config = {
  server: process.env.DB_SERVER || 'localhost',
  database: process.env.DB_NAME || 'travel_desk_db',
  user: useSqlAuth ? process.env.DB_USER : undefined,
  password: useSqlAuth ? process.env.DB_PASS : undefined,
  options: {
    trustedConnection: !useSqlAuth,
    encrypt: process.env.DB_ENCRYPT === 'true',
    trustServerCertificate: true,
    // DATETIME values are stored and read as UTC (GETUTCDATE() on the
    // SQL side); the app shows them in India time (Asia/Kolkata).
    useUTC: true,
    port: Number(process.env.DB_PORT) || 1433
  }
};

// ============================================================================
// FIX (round 2) - "Connection is closed" / "No connection is specified for
// that request" / "Cannot read properties of undefined (reading 'stream')"
// ----------------------------------------------------------------------------
// The previous version of this file relied on the `mssql` package's
// IMPLICIT "global connection" feature: calling the bare `sql.connect()`
// and then `new sql.Request()` (no arguments) with no explicit pool. That
// implicit binding resolves `globalConnection.pool` at the *moment each
// Request object is constructed* (see mssql/lib/base/request.js). It is
// fragile in exactly the way this app was hitting: any code path that
// legitimately calls `sql.connect()` more than once, or the pool briefly
// cycling through a re-connect, can leave `new sql.Request()` bound to
// a pool object that isn't in the state the query code expects - which is
// exactly the mix of "Connection is closed" (ECONNCLOSED), "No connection
// is specified for that request" (ENOCONN), and "Cannot read properties of
// undefined (reading 'stream')" errors that were showing up.
//
// The fix: stop relying on the implicit global pool entirely. This module
// now owns ONE explicit `sql.ConnectionPool` instance for the whole
// process. `connectDB()` returns that exact pool object, and every
// controller calls `pool.request()` on it directly (the documented,
// non-magic way to use this package) instead of `new sql.Request()`.
//
// FIX (round 3) - the ENOCONN/ECONNCLOSED errors were STILL happening
// even after round 2's fix, right after a fresh connect (e.g. when a
// page loads and several widgets fire their first requests at once).
// Rather than keep chasing the exact trigger blind (it's almost
// certainly a tedious/mssql-internal timing quirk around a pool that
// just finished connecting), this pool is now wrapped so that any
// individual query that fails with ENOCONN/ECONNCLOSED transparently
// reconnects and is retried EXACTLY ONCE, instead of surfacing a 500 to
// the controller. This is self-healing regardless of the exact internal
// cause, and only ever touches this one file — no controller changes.
// ============================================================================
let pool = null;
let connectingPromise = null;

const TRANSIENT_CONNECTION_ERROR_CODES = new Set(['ENOCONN', 'ECONNCLOSED']);

/**
 * Wraps `poolInstance.request()` so that every Request it produces will
 * transparently reconnect the pool and retry its `.query()` exactly once
 * if the first attempt fails with a transient "not connected" error.
 * Applied once per ConnectionPool instance.
 */
function makeSelfHealing(poolInstance) {
  if (poolInstance.__selfHealingApplied) {
    return poolInstance;
  }
  poolInstance.__selfHealingApplied = true;

  const originalRequestFactory = poolInstance.request.bind(poolInstance);

  poolInstance.request = function patchedRequest(conf) {
    const request = originalRequestFactory(conf);
    const originalQuery = request.query.bind(request);

    request.query = async function selfHealingQuery(...args) {
      try {
        return await originalQuery(...args);
      } catch (error) {
        if (!error || !TRANSIENT_CONNECTION_ERROR_CODES.has(error.code)) {
          throw error;
        }

        console.warn(`SQL request hit a transient "${error.code}" — reconnecting and retrying once.`);
        await connectDB();
        // Build a brand-new, plain (unwrapped) request bound to the same
        // pool instance (now reconnected) for the retry, so a second
        // failure surfaces immediately instead of looping.
        const retryRequest = originalRequestFactory(conf);
        // Re-apply any .input()/.output() params that were set on the
        // original request before `.query()` was called.
        retryRequest.parameters = request.parameters;
        return retryRequest.query(...args);
      }
    };

    return request;
  };

  return poolInstance;
}

/**
 * Returns the single shared ConnectionPool for the process, creating and
 * connecting it on first use. Safe to call from any number of concurrent
 * request handlers - they'll all await the same in-flight connect.
 *
 * @returns {Promise<import('mssql').ConnectionPool>}
 */
const connectDB = async () => {
  if (pool && pool.connected) {
    return pool;
  }

  // The pool object exists but dropped its connection (e.g. a network
  // blip, or SQL Server closing an idle connection) - reconnect the SAME
  // pool instance rather than abandoning it, so nothing else holding a
  // reference to `pool` is left pointing at a dead object.
  if (pool && !pool.connected && !pool.connecting && !connectingPromise) {
    connectingPromise = pool.connect()
      .then(() => {
        console.log(`MS SQL Database re-connected (${useSqlAuth ? 'SQL Server auth' : 'trusted/Windows auth'}) - server: ${config.server}, db: ${config.database}`);
        connectingPromise = null;
        return pool;
      })
      .catch((error) => {
        connectingPromise = null;
        throw error;
      });
    return connectingPromise;
  }

  if (!connectingPromise) {
    pool = makeSelfHealing(new sql.ConnectionPool(config));
    // Prevent an unhandled 'error' event (emitted on idle-connection
    // errors, etc.) from crashing the whole Node process.
    pool.on('error', (error) => {
      console.error('SQL connection pool error:', error);
    });

    connectingPromise = pool.connect()
      .then(() => {
        console.log(`MS SQL Database connected (${useSqlAuth ? 'SQL Server auth' : 'trusted/Windows auth'}) - server: ${config.server}, db: ${config.database}`);
        connectingPromise = null;
        return pool;
      })
      .catch((error) => {
        connectingPromise = null;
        pool = null; // allow a clean retry on the next call
        throw error;
      });
  }

  try {
    return await connectingPromise;
  } catch (error) {
    console.error('Database Connection Failed:', error);
    throw error;
  }
};

/**
 * Only used for a graceful process shutdown (see server.js), never from
 * inside a per-request controller.
 */
const closeDB = async () => {
  try {
    if (pool) {
      await pool.close();
    }
  } catch (error) {
    console.error('Error while closing SQL connection pool:', error);
  } finally {
    pool = null;
    connectingPromise = null;
  }
};

module.exports = { sql, config, connectDB, closeDB };
