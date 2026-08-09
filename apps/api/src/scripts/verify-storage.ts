import 'dotenv/config';
import { S3StorageService, MockStorageService } from '../shared/storage/storage.service.js';
import { parseResumeText } from '../modules/identity/import.service.js';

/**
 * Verifies the object-storage abstraction (mock + S3/MinIO) and the résumé
 * extraction pipeline. Run against MinIO:
 *   S3_ENDPOINT=http://localhost:9000 pnpm --filter @twinid/api exec tsx src/scripts/verify-storage.ts
 */

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

async function roundtrip(name: string, store: MockStorageService | S3StorageService): Promise<void> {
  const body = Buffer.from('evidence-bytes-' + name);
  const put = await store.put('verify', body, 'application/octet-stream');
  assert(put.hash.length === 64, `${name}: hash`);
  const got = await store.get(put.key);
  assert(got !== null && got.equals(body), `${name}: get roundtrip`);
  await store.delete(put.key);
  const gone = await store.get(put.key);
  assert(gone === null, `${name}: delete`);
  console.log(`✓ storage roundtrip (${name}): put → get → delete`);
}

async function main(): Promise<void> {
  await roundtrip('mock', new MockStorageService());

  if (process.env.S3_ENDPOINT) {
    await roundtrip('s3', new S3StorageService(process.env.S3_BUCKET ?? 'twinid-evidence'));
  } else {
    console.log('· S3_ENDPOINT unset — skipping real MinIO roundtrip');
  }

  // Résumé text parser (extraction from PDF/DOCX is delegated to pdf-parse/mammoth
  // in resume.service; this asserts the signal-extraction the app owns).
  const resumeText = [
    'Dana Rivera',
    'dana.rivera@example.com  (512) 555-0199',
    'Experience: Senior Engineer, Acme Systems (2019-2023)',
    'Education: University of Texas, B.S. 2019',
  ].join('\n');
  const suggestions = parseResumeText(resumeText);
  assert(suggestions.emails.includes('dana.rivera@example.com'), 'résumé parse: email');
  assert(suggestions.names.includes('Dana Rivera'), `résumé parse: name (got ${JSON.stringify(suggestions.names)})`);
  assert(suggestions.schools.some((s) => /University of Texas/.test(s)), 'résumé parse: school');
  assert(suggestions.employers.some((e) => /Acme Systems/.test(e)), 'résumé parse: employer');
  console.log(
    `✓ résumé parse: name+email+school+employer (emails=${suggestions.emails.length} schools=${suggestions.schools.length} employers=${suggestions.employers.length} years=${suggestions.years.length})`,
  );

  console.log('\n🎉 storage + résumé parsing verified');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ VERIFY FAILED');
  console.error(err);
  process.exit(1);
});
