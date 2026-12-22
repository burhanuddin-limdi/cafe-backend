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

  // Seed Tables 1..10 with QR tokens for table-service ordering
  for (let i = 1; i <= 10; i++) {
    const tableNumber = String(i);
    await prisma.cafeTable.upsert({
      where: {
        storeId_tableNumber: {
          storeId: 'thoughtfully-liverpool',
          tableNumber,
        },
      },
      update: {},
      create: {
        storeId: 'thoughtfully-liverpool',
        tableNumber,
        qrToken: `thoughtfully-table-${i}`,
      },
    });
  }

  // Seed demo customer for pre-auth UI testing
  await prisma.user.upsert({
    where: { id: '00000000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: '00000000-0000-4000-8000-000000000001',
      firstName: 'Sara',
      lastName: 'M.',
      email: 'sara.demo@thoughtfully.uk',
      phone: '+447700900123',
      authProvider: 'phone',
    },
  });

  console.log('[seed] Seeded thoughtfully-liverpool store, club settings, tables 1-10, and demo user.');
}

main()
  .catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
