// DANGER: erases everything in the database (all tables and data) so you can start clean.
// Run:  npm run reset
import readline from 'node:readline/promises';
import { pool } from '../src/db.js';
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const a = (process.env.RESET_CONFIRM ?? (await rl.question('This ERASES ALL DATA in the database. Type YES to continue: '))).trim();
rl.close();
if (a !== 'YES') { console.log('Cancelled. Nothing was changed.'); await pool.end(); process.exit(1); }
await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
console.log('Database is empty now.'); await pool.end();
