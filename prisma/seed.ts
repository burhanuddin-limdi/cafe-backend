import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  await prisma.store.upsert({
    where: { id: 'thoughtfully-liverpool' },
    update: {},
    create: {
      id: 'thoughtfully-liverpool',
      name: 'Thoughtfully Café',
      addressLine: '15 Cleveland Square, Liverpool',
      postcode: 'L1 5BE',
      phone: '0151 709 1516',
      currency: 'GBP',
    },
  });

  await prisma.clubSettings.upsert({
    where: { storeId: 'thoughtfully-liverpool' },
    update: {},
    create: {
      storeId: 'thoughtfully-liverpool',
    },
  });

  console.log('[seed] Seeded thoughtfully-liverpool store and club settings.');
}

main()
  .catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
