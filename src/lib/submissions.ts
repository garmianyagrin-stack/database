import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';

/**
 * Deletes a submission document together with its audit_logs subcollection
 * inside a batched write so no orphaned audit records remain.
 */
export async function deleteSubmissionWithAuditLogs(submissionId: string): Promise<void> {
  const logsSnap = await getDocs(
    query(collection(db, 'submissions', submissionId, 'audit_logs'), limit(150))
  );
  const batch = writeBatch(db);
  for (const logDoc of logsSnap.docs) {
    batch.delete(logDoc.ref);
  }
  batch.delete(doc(db, 'submissions', submissionId));
  await batch.commit();
}
