import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, getSecondaryAuth } from './firebase';
import {
  assistantUsernameToEmail,
  createUniqueSyntheticEmail,
  makeLoginAliasId,
  usernameToEmail,
} from './utils';
import type { CredentialAccountType, LoginAlias } from '../types/domain';

export async function resolveLoginAuthEmail(
  role: CredentialAccountType,
  username: string
): Promise<string> {
  const cleanUser = username.trim().toLowerCase();
  const aliasId = makeLoginAliasId(role, cleanUser);
  try {
    const aliasSnap = await getDoc(doc(db, 'login_aliases', aliasId));
    if (aliasSnap.exists()) {
      const data = aliasSnap.data() as Partial<LoginAlias>;
      if (data.authEmail && typeof data.authEmail === 'string') {
        return data.authEmail;
      }
    }
  } catch {
    // Fallback to deterministic email for legacy accounts
  }
  return role === 'assistant'
    ? assistantUsernameToEmail(cleanUser)
    : usernameToEmail(cleanUser);
}

export async function provisionManagedAuthUser(
  role: CredentialAccountType,
  username: string,
  password: string
): Promise<{ uid: string; authEmail: string }> {
  const secondaryAuth = getSecondaryAuth();
  const cleanUser = username.trim().toLowerCase();
  const primaryEmail =
    role === 'assistant'
      ? assistantUsernameToEmail(cleanUser)
      : usernameToEmail(cleanUser);

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, primaryEmail, password);
    const uid = cred.user.uid;
    await signOut(secondaryAuth);
    return { uid, authEmail: primaryEmail };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/email-already-in-use') {
      // Previous renamed/deleted account may still hold the old synthetic email in Firebase Auth.
      // Create a fresh unique synthetic auth email and map the username via login_aliases.
      const uniqueEmail = createUniqueSyntheticEmail(role);
      const cred = await createUserWithEmailAndPassword(secondaryAuth, uniqueEmail, password);
      const uid = cred.user.uid;
      await signOut(secondaryAuth);
      return { uid, authEmail: uniqueEmail };
    }
    throw err;
  }
}

export async function updateManagedAuthPassword(
  authEmail: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const secondaryAuth = getSecondaryAuth();
  try {
    const cred = await signInWithEmailAndPassword(secondaryAuth, authEmail, currentPassword);
    await updatePassword(cred.user, newPassword);
  } finally {
    try {
      await signOut(secondaryAuth);
    } catch {
      // ignore secondary sign-out errors
    }
  }
}

export async function saveAccountCredentialRecord(params: {
  uid: string;
  accountType: CredentialAccountType;
  username: string;
  authEmail: string;
  password: string;
  actorUid: string;
}): Promise<void> {
  await setDoc(doc(db, 'account_credentials', params.uid), {
    uid: params.uid,
    accountType: params.accountType,
    username: params.username.trim().toLowerCase(),
    authEmail: params.authEmail.trim().toLowerCase(),
    password: params.password,
    updatedBy: params.actorUid,
    updatedAt: serverTimestamp(),
  });
}

export async function syncLoginAlias(params: {
  role: CredentialAccountType;
  uid: string;
  newUsername: string;
  oldUsername?: string;
  authEmail: string;
}): Promise<void> {
  const cleanNew = params.newUsername.trim().toLowerCase();
  const cleanOld = params.oldUsername?.trim().toLowerCase() ?? '';
  const newAliasId = makeLoginAliasId(params.role, cleanNew);

  await setDoc(doc(db, 'login_aliases', newAliasId), {
    uid: params.uid,
    role: params.role,
    authEmail: params.authEmail.trim().toLowerCase(),
    updatedAt: serverTimestamp(),
  });

  if (cleanOld && cleanOld !== cleanNew) {
    const oldAliasId = makeLoginAliasId(params.role, cleanOld);
    try {
      await deleteDoc(doc(db, 'login_aliases', oldAliasId));
    } catch {
      // ignore if old alias did not exist
    }
  }
}

export async function deleteLoginAliasSafe(
  role: CredentialAccountType,
  username: string
): Promise<void> {
  const clean = username.trim().toLowerCase();
  if (!clean) return;
  try {
    await deleteDoc(doc(db, 'login_aliases', makeLoginAliasId(role, clean)));
  } catch {
    // ignore if alias does not exist
  }
}

export async function deleteAccountCredentialSafe(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'account_credentials', uid));
  } catch {
    // ignore if credential record does not exist
  }
}

/**
 * One-time automatic capture for legacy accounts created before account_credentials existed.
 * Uses setDoc (without merge) so Firestore enforces allow-create-only; if a credential record
 * already exists, Firestore rejects update for non-super-admins and we silently ignore it.
 */
export async function syncLegacyCredentialOnce(params: {
  uid: string;
  accountType: CredentialAccountType;
  username: string;
  authEmail: string;
  password: string;
}): Promise<void> {
  try {
    await setDoc(doc(db, 'account_credentials', params.uid), {
      uid: params.uid,
      accountType: params.accountType,
      username: params.username.trim().toLowerCase(),
      authEmail: params.authEmail.trim().toLowerCase(),
      password: params.password,
      updatedBy: params.uid,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Expected when credential document already exists (no overwrite allowed)
  }
}
