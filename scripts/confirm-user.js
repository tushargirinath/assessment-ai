const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  await prisma.$executeRawUnsafe("UPDATE auth.users SET email_confirmed_at = NOW() WHERE email = 'perf75112@gmail.com'");
  console.log('Confirmed perf75112@gmail.com');
}

main().finally(() => prisma.$disconnect());
