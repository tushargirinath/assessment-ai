const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  console.log("Applying migration statements...");
  
  await prisma.$executeRawUnsafe(`ALTER TABLE assessments ADD COLUMN IF NOT EXISTS time_limit_seconds INTEGER;`);
  console.log("1. Added time_limit_seconds");

  await prisma.$executeRawUnsafe(`ALTER TABLE assessments ADD COLUMN IF NOT EXISTS report JSONB;`);
  console.log("2. Added report");

  await prisma.$executeRawUnsafe(`ALTER TABLE assessments ADD COLUMN IF NOT EXISTS report_generated_at TIMESTAMPTZ;`);
  console.log("3. Added report_generated_at");

  await prisma.$executeRawUnsafe(`ALTER TABLE assessment_questions ADD COLUMN IF NOT EXISTS marked_for_review BOOLEAN NOT NULL DEFAULT false;`);
  console.log("4. Added marked_for_review");

  await prisma.$executeRawUnsafe(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assessments_time_limit_chk') THEN
        ALTER TABLE assessments ADD CONSTRAINT assessments_time_limit_chk
          CHECK (time_limit_seconds IS NULL OR time_limit_seconds BETWEEN 300 AND 18000);
      END IF;
    END $$;
  `);
  console.log("5. Added check constraint");

  const res = await prisma.$queryRawUnsafe(`
    SELECT table_name, column_name, data_type 
    FROM information_schema.columns 
    WHERE table_schema = 'public' 
      AND column_name IN ('time_limit_seconds', 'report', 'report_generated_at', 'marked_for_review')
    ORDER BY table_name, column_name;
  `);
  console.log("Verification results (4 rows):", res);
}

main().catch(console.error).finally(() => prisma.$disconnect());
