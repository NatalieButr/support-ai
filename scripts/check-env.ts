import 'dotenv/config';
import { EnvSchema } from '../src/config/env.schema';

function checkNode(): boolean {
    const major = Number(process.versions.node.split('.')[0]);
    if (major < 22) {
        console.log(`Node.js ${process.versions.node} — version 22 or newer is required`);
        return false;
    }
    console.log(`Node.js ${process.versions.node}`);
    return true;
}

function checkPackages(): boolean {
    const required = [
        '@nestjs/core',
        '@nestjs/config',
        'zod',
        '@langchain/langgraph',
        '@langchain/ollama',
        '@langchain/langgraph-checkpoint-postgres',
    ];
    const missing = required.filter((pkg) => {
        try {

            require.resolve(pkg);
            return false;
        } catch {
            return true;
        }
    });

    if (missing.length > 0) {
        console.log(`Missing packages: ${missing.join(', ')}`);
        console.log('   Run: npm install');
        return false;
    }
    console.log(`Dependencies: installed (${required.length} packages)`);
    return true;
}

function checkConfig(): boolean {
    const result = EnvSchema.safeParse(process.env);
    if (!result.success) {
        console.log('Configuration: invalid values in .env');
        for (const issue of result.error.issues) {
            console.log(`   - ${issue.path.join('.')}: ${issue.message}`);
        }
        return false;
    }

    if (result.data.SECRET_KEY.startsWith('change-me')) {
        console.log('SECRET_KEY is not set (using the example value)');
    }
    console.log(`Configuration: loaded (mode: ${result.data.APP_ENV}, model: ${result.data.LLM_MODEL})`);
    return true;
}

console.log('Checking environment...\n');
const checks = [checkNode(), checkPackages(), checkConfig()];
console.log();

if (checks.every(Boolean)) {
    console.log('Environment is ready for development!');
    process.exit(0);
} else {
    console.log('Fix the errors above before continuing');
    process.exit(1);
}
