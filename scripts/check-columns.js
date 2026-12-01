const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const res = await prisma.$queryRawUnsafe(`
    select table_name, column_name, data_type 
    from information_schema.columns 
    where table_schema = 'public' 
      and column_name in ('time_limit_seconds', 'report', 'report_generated_at', 'marked_for_review');
  `);
  console.log("Found columns:", res);
}

main().catch(console.error).finally(() => prisma.$disconnect());
