const { sql, connectDB } = require('../config/db');

/**
 * Runs `work(tx)` inside one SQL transaction: commits when it resolves,
 * rolls back and re-throws when it fails.
 */
async function withTransaction(work) {
  const pool = await connectDB();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();

  try {
    const result = await work(transaction);
    await transaction.commit();
    return result;
  } catch (error) {
    await transaction.rollback().catch((rollbackError) => {
      console.error('Transaction rollback failed:', rollbackError);
    });
    throw error;
  }
}

module.exports = { withTransaction };
