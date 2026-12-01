import { prisma } from "../lib/db";

async function main() {
  const count = await prisma.category.count();
  const categories = await prisma.category.findMany({
    select: { id: true, name: true, slug: true },
    orderBy: { displayOrder: "asc" },
  });

  console.log(`Found ${count} categories in the seed database:`);
  categories.forEach((c) => console.log(` - [${c.id}] ${c.name} (${c.slug})`));

  if (count === 8) {
    console.log("SUCCESS: Category count matches expected value of 8.");
  } else {
    console.error(`FAILURE: Expected 8 categories, got ${count}`);
    process.exit(1);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
