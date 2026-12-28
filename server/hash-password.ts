import { hashPassword } from './auth.ts';
const password = process.argv[2];
if (!password || password.length < 10) { console.error('Usage: npm run hash-password -- "a password of 10 or more characters"'); process.exit(1); }
console.log(`OWNER_PASSWORD_HASH=${hashPassword(password)}`);
