import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

async function main(): Promise<void> {
    const prisma = new PrismaClient({
        adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    });

    try {
        console.log('🔍 Checking database connection...\n');

        await prisma.$queryRaw`SELECT 1`;
        console.log('✅ Connection: OK');

        const ticket = await prisma.ticket.create({
            data: {
                text: 'Payment page returns 500',
                threadId: `test-${randomUUID()}`,
                history: {
                    create: { field: 'status', newValue: 'new', changedBy: 'test-script' },
                },
            },
            include: { history: true },
        });
        console.log(`✅ Ticket created: ${ticket.id} (status: ${ticket.status})`);
        console.log(`✅ History entries: ${ticket.history.length}`);

        const found = await prisma.ticket.findUnique({ where: { id: ticket.id } });
        console.log(`✅ Ticket read back: "${found?.text}"`);

        await prisma.ticket.delete({ where: { id: ticket.id } });
        const historyLeft = await prisma.ticketHistory.count({ where: { ticketId: ticket.id } });
        console.log(`✅ Ticket deleted, history cascade: ${historyLeft === 0 ? 'OK' : 'FAILED'}`);

        console.log('\n🎉 Database is ready!');
    } catch (error) {
        console.error('❌ Database check failed:', error);
        process.exitCode = 1;
    } finally {
        await prisma.$disconnect();
    }
}

main();