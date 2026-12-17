import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { resolveLoginAuthEmail, syncLegacyCredentialOnce } from '../lib/credentials';
import { syncAppNotificationBadge } from '../lib/utils';
import { isValidAppLanguage, type AppLanguage } from '../i18n';
import type {
  AdminProfile,
  NotificationSoundId,
  Representative,
  UserNotificationPreference,
  UserRole,
} from '../types/domain';

const BOOTSTRAP_ADMIN_EMAIL = 'garmianyagrin@gmail.com';
export const GUEST_LANG_STORAGE_KEY = 'shahriyar_guest_lang';

export function getUserLanguageStorageKey(uid: string): string {
  return `shahriyar_lang_${uid}`;
}

const DEFAULT_NOTIFICATION_PREFS: UserNotificationPreference = {
  soundId: 'chime',
  volume: 100,
};

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  role: UserRole | null;
  adminProfile: AdminProfile | null;
  isSuperAdmin: boolean;
  repProfile: Representative | null;
  notificationPrefs: UserNotificationPreference;
  userLanguage: AppLanguage | null;
  saveNotificationPrefs: (soundId: NotificationSoundId, volume: number) => Promise<void>;
  resetNotificationPrefs: () => Promise<void>;
  saveLanguagePref: (lang: AppLanguage) => Promise<{ cloudSynced: boolean }>;
  signInAdminWithGoogle: () => Promise<void>;
  signInAssistantWithUsername: (username: string, password: string) => Promise<void>;
  signInRepWithUsername: (username: string, password: string) => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [role, setRole] = useState<UserRole | null>(null);
  const [adminProfile, setAdminProfile] = useState<AdminProfile | null>(null);
  const [repProfile, setRepProfile] = useState<Representative | null>(null);
  const [notificationPrefs, setNotificationPrefs] = useState<UserNotificationPreference>(
    DEFAULT_NOTIFICATION_PREFS
  );
  const [userLanguage, setUserLanguage] = useState<AppLanguage | null>(null);

  useEffect(() => {
    void getRedirectResult(auth).catch(() => {});
    let unsubRep: (() => void) | null = null;
    let unsubAdmin: (() => void) | null = null;
    let active = true;

    const unsubAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      if (unsubRep) {
        unsubRep();
        unsubRep = null;
      }
      if (unsubAdmin) {
        unsubAdmin();
        unsubAdmin = null;
      }

      if (!active) return;

      if (!firebaseUser) {
        setUser(null);
        setRole(null);
        setAdminProfile(null);
        setRepProfile(null);
        setUserLanguage(null);
        setAuthReady(true);
        return;
      }

      setUser(firebaseUser);
      setAuthReady(false);

      try {
        const isBootstrapAdmin =
          firebaseUser.emailVerified &&
          firebaseUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;

        const adminDocRef = doc(db, 'admins', firebaseUser.uid);
        let adminSnap;
        try {
          adminSnap = await getDoc(adminDocRef);
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `admins/${firebaseUser.uid}`);
        }

        if (!active) return;

        if (isBootstrapAdmin || adminSnap.exists()) {
          const existingData = adminSnap.exists()
            ? (adminSnap.data() as Partial<AdminProfile>)
            : null;

          // Ensure primary admin always has complete super_admin profile fields
          if (
            isBootstrapAdmin &&
            (!adminSnap.exists() ||
              existingData?.role !== 'super_admin' ||
              existingData?.status !== 'active' ||
              existingData?.username === undefined ||
              !existingData?.createdBy)
          ) {
            const payload = {
              uid: firebaseUser.uid,
              email: firebaseUser.email ?? BOOTSTRAP_ADMIN_EMAIL,
              username: existingData?.username ?? '',
              fullName: (
                existingData?.fullName ||
                firebaseUser.displayName ||
                'بەڕێوەبەری سەرەکی'
              ).slice(0, 80),
              role: 'super_admin' as const,
              status: 'active' as const,
              createdBy: existingData?.createdBy || firebaseUser.uid,
              createdAt: existingData?.createdAt ?? serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            try {
              await setDoc(adminDocRef, payload);
            } catch (err) {
              handleFirestoreError(
                err,
                adminSnap.exists() ? OperationType.UPDATE : OperationType.CREATE,
                `admins/${firebaseUser.uid}`
              );
            }
          }

          if (!active) return;

          // Listen in real time so assistant suspension/deletion takes effect immediately
          unsubAdmin = onSnapshot(
            adminDocRef,
            (snap) => {
              if (!active) return;
              if (snap.exists()) {
                const data = snap.data() as AdminProfile;
                setAdminProfile({
                  ...data,
                  role: data.role ?? (isBootstrapAdmin ? 'super_admin' : 'assistant'),
                  status: data.status ?? 'active',
                });
                setRepProfile(null);
                setRole('admin');
              } else if (isBootstrapAdmin) {
                setAdminProfile({
                  uid: firebaseUser.uid,
                  email: firebaseUser.email ?? BOOTSTRAP_ADMIN_EMAIL,
                  username: '',
                  fullName: firebaseUser.displayName || 'بەڕێوەبەری سەرەکی',
                  role: 'super_admin',
                  status: 'active',
                  createdBy: firebaseUser.uid,
                });
                setRepProfile(null);
                setRole('admin');
              } else {
                setAdminProfile(null);
                setRole('unauthorized');
              }
              setAuthReady(true);
            },
            (err) => {
              handleFirestoreError(err, OperationType.GET, `admins/${firebaseUser.uid}`);
            }
          );
          return;
        }

        // Not an admin -> subscribe to representative profile in real time
        const repDocRef = doc(db, 'representatives', firebaseUser.uid);
        unsubRep = onSnapshot(
          repDocRef,
          (snap) => {
            if (!active) return;
            if (snap.exists()) {
              const data = snap.data() as Omit<Representative, 'id'>;
              setRepProfile({ ...data, id: snap.id });
              setAdminProfile(null);
              setRole('rep');
            } else {
              setRepProfile(null);
              setAdminProfile(null);
              setRole('unauthorized');
            }
            setAuthReady(true);
          },
          (error) => {
            handleFirestoreError(error, OperationType.GET, `representatives/${firebaseUser.uid}`);
          }
        );
      } catch (err) {
        console.error('Auth resolution failed:', err);
        if (active) {
          setRole('unauthorized');
          setAuthReady(true);
        }
      }
    });

    return () => {
      active = false;
      unsubAuth();
      if (unsubRep) unsubRep();
      if (unsubAdmin) unsubAdmin();
    };
  }, []);

  const signInAdminWithGoogle = useCallback(async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(auth, provider);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        await signInWithRedirect(auth, provider);
        return;
      }
      throw err;
    }
  }, []);

  const signInAssistantWithUsername = useCallback(async (username: string, password: string) => {
    const cleanUser = username.trim().toLowerCase();
    const email = await resolveLoginAuthEmail('assistant', cleanUser);
    const cred = await signInWithEmailAndPassword(auth, email, password);

    const adminSnap = await getDoc(doc(db, 'admins', cred.user.uid));
    if (!adminSnap.exists()) {
      await signOut(auth);
      throw { code: 'auth/invalid-credential' };
    }
    const data = adminSnap.data() as Partial<AdminProfile>;
    const storedUser = (data.username ?? '').trim().toLowerCase();
    if (data.role !== 'assistant' || (storedUser && storedUser !== cleanUser)) {
      await signOut(auth);
      throw { code: 'auth/invalid-credential' };
    }

    if (data.status === 'active') {
      void syncLegacyCredentialOnce({
        uid: cred.user.uid,
        accountType: 'assistant',
        username: storedUser || cleanUser,
        authEmail: email,
        password,
      });
    }
  }, []);

  const signInRepWithUsername = useCallback(async (username: string, password: string) => {
    const cleanUser = username.trim().toLowerCase();
    const email = await resolveLoginAuthEmail('rep', cleanUser);
    const cred = await signInWithEmailAndPassword(auth, email, password);

    const repSnap = await getDoc(doc(db, 'representatives', cred.user.uid));
    if (!repSnap.exists()) {
      await signOut(auth);
      throw { code: 'auth/invalid-credential' };
    }
    const data = repSnap.data() as Partial<Representative>;
    const storedUser = (data.username ?? '').trim().toLowerCase();
    if (storedUser && storedUser !== cleanUser) {
      await signOut(auth);
      throw { code: 'auth/invalid-credential' };
    }

    if (data.status === 'active') {
      void syncLegacyCredentialOnce({
        uid: cred.user.uid,
        accountType: 'rep',
        username: storedUser || cleanUser,
        authEmail: email,
        password,
      });
    }
  }, []);

  const signOutUser = useCallback(async () => {
    void syncAppNotificationBadge(0);
    await signOut(auth);
  }, []);

  const uid = user?.uid;

  const canAccessUserPrefs =
    (role === 'admin' && (!adminProfile || adminProfile.status === 'active')) ||
    (role === 'rep' && repProfile?.status === 'active');

  useEffect(() => {
    if (!authReady || !uid || !canAccessUserPrefs) {
      setNotificationPrefs(DEFAULT_NOTIFICATION_PREFS);
      setUserLanguage(null);
      return;
    }

    // Hydrate UID-scoped cached preference immediately for instant UI render
    try {
      const cached = localStorage.getItem(getUserLanguageStorageKey(uid));
      if (isValidAppLanguage(cached)) {
        setUserLanguage(cached);
      } else {
        setUserLanguage(null);
      }
    } catch {
      setUserLanguage(null);
    }

    const prefRef = doc(db, 'user_preferences', uid);
    const unsubPref = onSnapshot(
      prefRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<UserNotificationPreference>;
          const cloudLang = isValidAppLanguage(data.language) ? data.language : undefined;
          setNotificationPrefs({
            soundId: data.soundId ?? 'chime',
            volume: typeof data.volume === 'number' ? data.volume : 80,
            language: cloudLang,
            updatedAt: data.updatedAt,
          });
          if (cloudLang) {
            setUserLanguage(cloudLang);
            try {
              localStorage.setItem(getUserLanguageStorageKey(uid), cloudLang);
            } catch {
              // ignore storage quota errors
            }
          }
        } else {
          setNotificationPrefs(DEFAULT_NOTIFICATION_PREFS);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `user_preferences/${uid}`)
    );

    return () => unsubPref();
  }, [authReady, uid, canAccessUserPrefs]);

  const saveNotificationPrefs = useCallback(
    async (soundId: NotificationSoundId, volume: number) => {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const cleanVolume = Math.round(Math.max(0, Math.min(100, volume)));
      try {
        await setDoc(
          doc(db, 'user_preferences', currentUser.uid),
          {
            soundId,
            volume: cleanVolume,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `user_preferences/${currentUser.uid}`);
      }
    },
    []
  );

  const resetNotificationPrefs = useCallback(async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    try {
      await deleteDoc(doc(db, 'user_preferences', currentUser.uid));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `user_preferences/${currentUser.uid}`);
    }
  }, []);

  const saveLanguagePref = useCallback(
    async (lang: AppLanguage): Promise<{ cloudSynced: boolean }> => {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        try {
          localStorage.setItem(GUEST_LANG_STORAGE_KEY, lang);
        } catch {
          // ignore storage restrictions
        }
        return { cloudSynced: false };
      }

      setUserLanguage(lang);
      try {
        localStorage.setItem(getUserLanguageStorageKey(currentUser.uid), lang);
      } catch {
        // ignore storage restrictions
      }

      if (!canAccessUserPrefs) {
        return { cloudSynced: false };
      }

      try {
        await setDoc(
          doc(db, 'user_preferences', currentUser.uid),
          {
            soundId: notificationPrefs.soundId,
            volume: notificationPrefs.volume,
            language: lang,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        return { cloudSynced: true };
      } catch (err) {
        const code = (err as { code?: string })?.code ?? '';
        if (code !== 'permission-denied') {
          console.warn('Language preference Firestore sync skipped:', err);
        }
        return { cloudSynced: false };
      }
    },
    [canAccessUserPrefs, notificationPrefs.soundId, notificationPrefs.volume]
  );

  const isSuperAdmin =
    role === 'admin' &&
    (adminProfile?.role === 'super_admin' ||
      (Boolean(user?.emailVerified) &&
        user?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL));

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        role,
        adminProfile,
        isSuperAdmin,
        repProfile,
        notificationPrefs,
        userLanguage,
        saveNotificationPrefs,
        resetNotificationPrefs,
        saveLanguagePref,
        signInAdminWithGoogle,
        signInAssistantWithUsername,
        signInRepWithUsername,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
