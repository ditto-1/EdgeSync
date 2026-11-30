import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { Writable } from 'node:stream';
let muted = false;
const output = new Writable({ write(chunk, _encoding, callback) { if (!muted) process.stdout.write(chunk); callback(); } });
const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
try {
  process.stdout.write('Choose a central admin password (12+ characters; input hidden): ');
  muted = true;
  const password = await rl.question('');
  muted = false;
  process.stdout.write('\n');
  if (password.length < 12 || password.length > 512) throw new Error('Use a password between 12 and 512 characters.');
  const salt = crypto.randomBytes(16).toString('hex');
  console.log('Copy ONLY the following value into CENTRAL_ADMIN_PASSWORD_HASH on Render:');
  console.log(`scrypt$${salt}$${crypto.scryptSync(password, salt, 64).toString('hex')}`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { muted = false; rl.close(); }
