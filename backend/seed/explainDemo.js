require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const Loan = require('../models/Loan');

async function runExplainDemo() {
  await connectDB();

  const collection = Loan.collection;
  const query = { studentId: '101', isDeleted: false };

  console.log('--- Query Explain Demo: Loan.find({ studentId: "101", isDeleted: false }) ---');

  // 1. Force COLLSCAN (simulates query performance BEFORE index)
  const before = await collection
    .find(query)
    .hint({ $natural: 1 })
    .explain('executionStats');

  console.log('\n[BEFORE INDEX - COLLSCAN]');
  console.log('Stage:', before.queryPlanner.winningPlan.stage);
  console.log('Docs Examined:', before.executionStats.totalDocsExamined);
  console.log('Keys Examined:', before.executionStats.totalKeysExamined);
  console.log('Execution Time (ms):', before.executionStats.executionTimeMillis);

  // 2. Ensure indexes exist and run with query index (AFTER index)
  await Loan.syncIndexes();
  const after = await collection.find(query).explain('executionStats');

  const winStage = after.queryPlanner.winningPlan;
  console.log('\n[AFTER INDEX - IXSCAN]');
  console.log('Winning Plan Stage:', winStage.stage, '->', winStage.inputStage?.stage || '');
  console.log('Index Used:', winStage.inputStage?.indexName || winStage.indexName || 'N/A');
  console.log('Docs Examined:', after.executionStats.totalDocsExamined);
  console.log('Keys Examined:', after.executionStats.totalKeysExamined);
  console.log('Execution Time (ms):', after.executionStats.executionTimeMillis);

  await mongoose.disconnect();
}

runExplainDemo().catch((err) => {
  console.error('Explain demo failed:', err);
  process.exit(1);
});
