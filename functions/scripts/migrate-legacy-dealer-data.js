const { initializeApp, getApps } = require("firebase-admin/app");
const { FieldPath, getFirestore } = require("firebase-admin/firestore");

function option(name) {
  const index = process.argv.indexOf(name);
  return index < 0 ? "" : process.argv[index + 1] || "";
}

const projectId = option("--project");
const dealerId = option("--dealer-id");
const apply = process.argv.includes("--apply");

if (!projectId || !/^[A-Za-z0-9_-]{1,128}$/.test(dealerId)) {
  console.error("Usage: npm run migrate:legacy-data -- --project <firebase-project-id> --dealer-id <dealer-id> [--apply]");
  process.exit(1);
}

if (getApps().length === 0) initializeApp({ projectId });
const db = getFirestore();

async function migrateCollection(sourceName, targetName) {
  let cursor;
  let scanned = 0;
  let copied = 0;
  let skipped = 0;

  while (true) {
    let query = db.collection(sourceName).orderBy(FieldPath.documentId()).limit(250);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) break;
    cursor = page.docs[page.docs.length - 1];
    scanned += page.size;

    const targetRefs = page.docs.map((source) =>
      db.doc(`dealers/${dealerId}/${targetName}/${source.id}`)
    );
    const existing = await db.getAll(...targetRefs);
    const batch = db.batch();
    let batchWrites = 0;

    page.docs.forEach((source, index) => {
      if (existing[index].exists) {
        skipped += 1;
        return;
      }
      copied += 1;
      if (apply) {
        batch.create(targetRefs[index], source.data());
        batchWrites += 1;
      }
    });

    if (apply && batchWrites > 0) await batch.commit();
    if (page.size < 250) break;
  }

  return { sourceName, targetName, scanned, copied, skipped };
}

async function main() {
  const dealerRef = db.doc(`dealers/${dealerId}`);
  const dealer = await dealerRef.get();
  if (!dealer.exists || dealer.data()?.status !== "active") {
    throw new Error("The target dealership must exist and be active in the specified Firebase project.");
  }

  const results = [];
  results.push(await migrateCollection("vehicles", "inventory"));
  results.push(await migrateCollection("sold_vehicles", "sold_vehicles"));

  console.log(`${apply ? "Migration applied" : "Dry run only"} for dealer ${dealerId} in ${projectId}.`);
  for (const result of results) {
    console.log(`${result.sourceName} -> ${result.targetName}: scanned=${result.scanned}, ${apply ? "copied" : "would-copy"}=${result.copied}, skipped-existing=${result.skipped}`);
  }
  if (!apply) console.log("No documents were changed. Add --apply only after reviewing the counts and confirming a backup.");
}

main().catch((error) => {
  console.error("Legacy data migration failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
