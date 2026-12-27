// First-admin onboarding. Prompts for the password (hidden); never reads a default and never prints it.
//   node scripts/create-admin.mjs you@example.com "Your Name" [role]
// Non-interactive (CI): TS252_ADMIN_PASSWORD env var.
import readline from 'node:readline';
import { openDb } from '../server/db.js';
import { hashPassword, uuid, nowIso, ROLES } from '../server/security.js';

const [email, name, role = 'super_admin'] = process.argv.slice(2);
if (!email || !name || !ROLES[role]) { console.error('Usage: node scripts/create-admin.mjs <email> "<name>" [role]\nRoles: ' + Object.keys(ROLES).join(', ')); process.exit(1); }

async function readHidden(q) {
  if (process.env.TS252_ADMIN_PASSWORD) return process.env.TS252_ADMIN_PASSWORD;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); };
  return new Promise((r) => rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); r(a); }));
}
const pw = await readHidden('Password (min 12 chars): ');
if (pw.length < 12) { console.error('Password must be at least 12 characters.'); process.exit(1); }
const db = openDb();
const now = nowIso();
db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)')
  .run(uuid(), email.toLowerCase(), name, hashPassword(pw), role, now, now);
db.prepare('INSERT INTO audit_logs VALUES (?,?,?,?,?,?,?,?,?,?)').run(uuid(), now, null, 'cli', 'create_staff', 'user', null, 'ok', null, JSON.stringify({ email: email.toLowerCase(), role }));
console.log(`Created ${role} account for ${email}.`);
