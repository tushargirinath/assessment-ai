const fs = require('fs');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function run() {
  const sql = fs.readFileSync('db/003_indexes.sql', 'utf8');
  const statements = sql
    .split(';')
    .map(s => s.trim())
    .filter(s => s.length > 0 && !s.startsWith('--'));

  for (const stmt of statements) {
    console.log('Executing:', stmt.substring(0, 60) + '...');
    await prisma.$executeRawUnsafe(stmt);
  }
  console.log('All indexes applied successfully!');
}

run().finally(() => prisma.$disconnect());
