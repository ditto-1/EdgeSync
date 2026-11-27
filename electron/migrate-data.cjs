require('dotenv').config();

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const source = path.resolve(
  process.env.LOCAL_SQLITE_PATH || '.data/local-hospital.db'
);

if (!process.env.APPDATA) {
  throw new Error('Run this migration on your Windows laptop.');
}

const destinationDir = path.join(
  process.env.APPDATA,
  'EdgeSync India',
  'hospital'
);

const destination = path.join(
  destinationDir,
  'local-hospital.db'
);

if (!fs.existsSync(source)) {
  throw new Error('Existing hospital database not found.');
}

if (fs.existsSync(destination)) {
  throw new Error(
    'The installed-app database already exists. Nothing was overwritten.'
  );
}

fs.mkdirSync(destinationDir, { recursive: true });

const database = new DatabaseSync(source);

try {
  // Produces a consistent SQLite copy, including committed WAL data.
  database.prepare('VACUUM INTO ?').run(destination);

  console.log('Database copied successfully to:');
  console.log(destination);
  console.log('Your original database was retained.');
} finally {
  database.close();
}