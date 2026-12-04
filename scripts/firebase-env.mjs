#!/usr/bin/env node
/**
 * Copies a Firebase service-account key (the JSON file downloaded from
 * Firebase Console -> Project settings -> Service accounts -> Generate new
 * private key) into .env.local, then checks that Firestore can be reached.
 *
 *   npm run firebase:env -- "C:\path\to\advm-xxxx-firebase-adminsdk-xxxx.json"
 *
 * Nothing secret is printed. Delete the downloaded JSON afterwards (or keep
 * it somewhere safe outside the project): never commit it.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const file = process.argv[2];
if (!file) {
  console.error('Usage: npm run firebase:env -- "<path to service-account .json>"');
  process.exit(1);
}

let key;
try {
  key = JSON.parse(readFileSync(path.resolve(file), "utf8"));
} catch (err) {
  console.error(`Could not read ${file}: ${err.message}`);
  process.exit(1);
}
if (key.type !== "service_account" || !key.project_id || !key.client_email || !key.private_key) {
  console.error("This is not a Firebase service-account key file (expected type: service_account).");
  process.exit(1);
}

const envPath = path.resolve(".env.local");
const lines = existsSync(envPath) ? readFileSync(envPath, "utf8").split(/\r?\n/) : [];
const values = {
  FIREBASE_PROJECT_ID: key.project_id,
  FIREBASE_CLIENT_EMAIL: key.client_email,
  FIREBASE_PRIVATE_KEY: `"${key.private_key.replace(/\r?\n/g, "\\n")}"`,
};
for (const [name, value] of Object.entries(values)) {
  const i = lines.findIndex((l) => l.startsWith(`${name}=`));
  if (i === -1) lines.push(`${name}=${value}`);
  else lines[i] = `${name}=${value}`;
}
writeFileSync(envPath, lines.join("\n").replace(/\n*$/, "\n"), "utf8");
console.log(`Saved Firebase service account for project "${key.project_id}" to .env.local.`);

// Connection check (read-only).
const { cert, initializeApp } = await import("firebase-admin/app");
const { getFirestore } = await import("firebase-admin/firestore");
try {
  const app = initializeApp({ credential: cert({ projectId: key.project_id, clientEmail: key.client_email, privateKey: key.private_key }) });
  await getFirestore(app).collection("superAdmins").limit(1).get();
  console.log("Firestore connection OK. Set DATA_STORE=firebase in .env.local and restart the server.");
} catch (err) {
  const msg = String(err?.message ?? err);
  if (/NOT_FOUND|database .* does not exist/i.test(msg)) {
    console.error("Credentials work, but no Firestore database exists yet. Create one in Firebase Console -> Firestore Database (location asia-south1, production mode), then run this again.");
  } else if (/PERMISSION_DENIED/i.test(msg)) {
    console.error("Permission denied. Make sure the Cloud Firestore API is enabled and the key belongs to this project.");
  } else {
    console.error(`Firestore check failed: ${msg}`);
  }
  process.exit(2);
}
