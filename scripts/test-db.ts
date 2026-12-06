/**
 * Database connection and basic operations test.
 * Run: npm run db:test
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import {
    Prisma,
    PrismaClient,
    TicketPriority,
    TicketStatus,
} from '../src/generated/prisma/client';

// Sentinel error used to force a rollback at the end of the test transaction
class RollbackSignal extends Error {}

async function testConnection(prisma: PrismaClient): Promise<boolean> {
    try {
        // Simple query to verify the connection
        await prisma.$queryRaw`SELECT 1`;
        console.log('✅ Database connection: OK');

        await prisma.$transaction(async (tx) => {
            // Test insert (rolled back below, so the database stays clean)
            const testTicket = await tx.ticket.create({
                data: {
                    threadId: 'test_session_123',
                    userInput: 'Test ticket',
                    category: 'technical',
                    priority: TicketPriority.low,
                    status: TicketStatus.new,
                },
            });
            console.log(`✅ Ticket created: id=${testTicket.id}`);

            // Test read
            const ticket = await tx.ticket.findUnique({ where: { id: testTicket.id } });
            if (ticket) {
                console.log(
                    `✅ Ticket read back: <Ticket(id=${ticket.id}, thread_id='${ticket.threadId}', priority=${ticket.priority})>`,
                );
            } else {
                console.log('⚠️  Could not read the created ticket');
            }

            // Abort the transaction to roll back all test changes
            throw new RollbackSignal();
        });

        return true;
    } catch (error) {
        if (error instanceof RollbackSignal) {
            console.log('✅ Test changes rolled back');
            return true;
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
            console.log(`❌ Database error [${error.code}]: ${error.message}`);
            return false;
        }
        console.log(`❌ Unexpected error: ${error instanceof Error ? error.message : String(error)}`);
        return false;
    }
}

async function main(): Promise<number> {
    console.log('🔍 Testing database connection...\n');

    const prisma = new PrismaClient({
        adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    });

    try {
        const success = await testConnection(prisma);

        console.log();
        if (success) {
            console.log('🎉 Database is ready!');
            return 0;
        }
        console.log('⚠️  Check DATABASE_URL and database availability');
        return 1;
    } finally {
        // Always close the connection pool, even on failure
        await prisma.$disconnect();
    }
}

main().then((code) => process.exit(code));