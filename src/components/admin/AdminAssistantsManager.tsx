import { useEffect, useState, type FormEvent } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ShieldCheck,
  UserPlus,
  KeyRound,
  Copy,
  Check,
  Trash2,
  Pencil,
  X,
  Lock,
  AlertCircle,
  ExternalLink,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  db,
  FIREBASE_PROJECT_ID,
  handleFirestoreError,
  OperationType,
} from '../../lib/firebase';
import {
  deleteAccountCredentialSafe,
  deleteLoginAliasSafe,
  provisionManagedAuthUser,
  saveAccountCredentialRecord,
  syncLoginAlias,
  updateManagedAuthPassword,
} from '../../lib/credentials';
import {
  assistantUsernameToEmail,
  formatDateTimeDisplay,
  generateSecurePassword,
  getRepStatusColor,
  getRepStatusLabel,
} from '../../lib/utils';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import {
  BLUEPRINT_LIMITS,
  type AccountCredential,
  type AdminProfile,
  type RepStatus,
} from '../../types/domain';

interface AdminAssistantsManagerProps {
  admins: AdminProfile[];
}

export function AdminAssistantsManager({ admins }: AdminAssistantsManagerProps) {
  const { user, isSuperAdmin } = useAuth();
  const { language, t } = useLanguage();
  const { showToast } = useToast();

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState(() => generateSecurePassword());
  const [submitting, setSubmitting] = useState(false);
  const [providerMissing, setProviderMissing] = useState(false);
  const [copiedCreds, setCopiedCreds] = useState(false);

  const [createdCreds, setCreatedCreds] = useState<{
    fullName: string;
    username: string;
    password: string;
  } | null>(null);

  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);

  // Super Admin password visibility & credential editing for assistants
  const [credentialsByUid, setCredentialsByUid] = useState<Record<string, AccountCredential>>({});
  const [showAllPasswords, setShowAllPasswords] = useState(false);
  const [revealedPasswordUids, setRevealedPasswordUids] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [credsModalAssistant, setCredsModalAssistant] = useState<AdminProfile | null>(null);
  const [credUsername, setCredUsername] = useState('');
  const [credNewPassword, setCredNewPassword] = useState('');
  const [credLegacyCurrentPassword, setCredLegacyCurrentPassword] = useState('');
  const [savingCreds, setSavingCreds] = useState(false);

  const superAdmins = admins.filter((a) => a.role === 'super_admin');
  const assistants = admins.filter((a) => a.role === 'assistant');
  const limitReached = assistants.length >= BLUEPRINT_LIMITS.MAX_ASSISTANTS;

  useEffect(() => {
    if (!isSuperAdmin) {
      setCredentialsByUid({});
      return;
    }
    const q = query(
      collection(db, 'account_credentials'),
      where('accountType', '==', 'assistant'),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const next: Record<string, AccountCredential> = {};
        for (const d of snap.docs) {
          next[d.id] = d.data() as AccountCredential;
        }
        setCredentialsByUid(next);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'account_credentials')
    );
    return unsub;
  }, [isSuperAdmin]);

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const openCredsModal = (asst: AdminProfile) => {
    setCredsModalAssistant(asst);
    setCredUsername(asst.username);
    setCredNewPassword('');
    setCredLegacyCurrentPassword('');
  };

  const handleSaveAssistantCreds = async (e: FormEvent) => {
    e.preventDefault();
    if (!credsModalAssistant || !user || !isSuperAdmin) return;

    const cleanNewUser = credUsername.trim().toLowerCase();
    const cleanOldUser = credsModalAssistant.username.trim().toLowerCase();
    const usernameChanged = cleanNewUser !== cleanOldUser;
    const newPass = credNewPassword;
    const passwordChanged = newPass.length > 0;

    if (!usernameChanged && !passwordChanged) {
      showToast({ type: 'info', title: t('creds.noChangesTitle') });
      return;
    }

    if (
      cleanNewUser.length < BLUEPRINT_LIMITS.USERNAME_MIN ||
      cleanNewUser.length > BLUEPRINT_LIMITS.USERNAME_MAX ||
      !BLUEPRINT_LIMITS.USERNAME_REGEX.test(cleanNewUser)
    ) {
      showToast({
        type: 'error',
        title: t('reps.invalidUsernameTitle'),
        description: t('reps.invalidUsernameDesc'),
      });
      return;
    }

    if (
      usernameChanged &&
      assistants.some(
        (a) => a.uid !== credsModalAssistant.uid && a.username.toLowerCase() === cleanNewUser
      )
    ) {
      showToast({ type: 'error', title: t('reps.duplicateUserTitle') });
      return;
    }

    if (
      passwordChanged &&
      (newPass.length < BLUEPRINT_LIMITS.PASSWORD_MIN ||
        newPass.length > BLUEPRINT_LIMITS.PASSWORD_MAX)
    ) {
      showToast({
        type: 'error',
        title: t('reps.weakPasswordTitle'),
        description: t('reps.weakPasswordDesc'),
      });
      return;
    }

    const existingCred = credentialsByUid[credsModalAssistant.uid];
    const authEmail =
      existingCred?.authEmail ||
      credsModalAssistant.authEmail ||
      credsModalAssistant.email ||
      assistantUsernameToEmail(credsModalAssistant.username);
    const currentPassword = existingCred?.password || credLegacyCurrentPassword;

    if (passwordChanged && !currentPassword) {
      showToast({
        type: 'error',
        title: t('creds.needCurrentPasswordTitle'),
        description: t('creds.needCurrentPasswordDesc'),
      });
      return;
    }

    setSavingCreds(true);
    try {
      if (passwordChanged) {
        await updateManagedAuthPassword(authEmail, currentPassword, newPass);
      }

      if (usernameChanged) {
        await updateDoc(doc(db, 'admins', credsModalAssistant.uid), {
          username: cleanNewUser,
          authEmail,
          updatedAt: serverTimestamp(),
        });
        await syncLoginAlias({
          role: 'assistant',
          uid: credsModalAssistant.uid,
          newUsername: cleanNewUser,
          oldUsername: cleanOldUser,
          authEmail,
        });
      }

      if (passwordChanged || existingCred) {
        await saveAccountCredentialRecord({
          uid: credsModalAssistant.uid,
          accountType: 'assistant',
          username: cleanNewUser,
          authEmail,
          password: passwordChanged ? newPass : existingCred.password,
          actorUid: user.uid,
        });
      }

      setCredsModalAssistant(null);
      showToast({
        type: 'success',
        title: t('creds.updatedTitle'),
        description:
          usernameChanged && passwordChanged
            ? t('creds.updatedBothDesc')
            : usernameChanged
              ? t('creds.updatedUsernameDesc', { username: cleanNewUser })
              : t('creds.updatedPasswordDesc'),
      });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        showToast({
          type: 'error',
          title: t('creds.wrongCurrentPasswordTitle'),
          description: t('creds.wrongCurrentPasswordDesc'),
        });
      } else {
        showToast({
          type: 'error',
          title: t('creds.updateFailedTitle'),
          description: err instanceof Error ? err.message : undefined,
        });
      }
    } finally {
      setSavingCreds(false);
    }
  };

  const handleAddAssistant = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !isSuperAdmin) return;
    setProviderMissing(false);

    if (limitReached) {
      showToast({
        type: 'error',
        title: t('asst.limitReachedTitle'),
        description: t('asst.limitReachedDesc', { max: BLUEPRINT_LIMITS.MAX_ASSISTANTS }),
      });
      return;
    }

    const cleanName = fullName.trim();
    const cleanUser = username.trim().toLowerCase();

    if (
      cleanName.length < BLUEPRINT_LIMITS.FULL_NAME_MIN ||
      cleanName.length > BLUEPRINT_LIMITS.FULL_NAME_MAX
    ) {
      showToast({ type: 'error', title: t('asst.invalidNameTitle') });
      return;
    }

    if (
      cleanUser.length < BLUEPRINT_LIMITS.USERNAME_MIN ||
      cleanUser.length > BLUEPRINT_LIMITS.USERNAME_MAX ||
      !BLUEPRINT_LIMITS.USERNAME_REGEX.test(cleanUser)
    ) {
      showToast({
        type: 'error',
        title: t('reps.invalidUsernameTitle'),
        description: t('reps.invalidUsernameDesc'),
      });
      return;
    }

    if (password.length < 8) {
      showToast({
        type: 'error',
        title: t('reps.weakPasswordTitle'),
        description: t('reps.weakPasswordDesc'),
      });
      return;
    }

    if (assistants.some((a) => a.username.toLowerCase() === cleanUser)) {
      showToast({
        type: 'error',
        title: t('reps.duplicateUserTitle'),
      });
      return;
    }

    setSubmitting(true);
    try {
      const { uid: newUid, authEmail } = await provisionManagedAuthUser(
        'assistant',
        cleanUser,
        password
      );

      await setDoc(doc(db, 'admins', newUid), {
        uid: newUid,
        email: authEmail,
        authEmail,
        username: cleanUser,
        fullName: cleanName,
        role: 'assistant',
        status: 'active',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await syncLoginAlias({
        role: 'assistant',
        uid: newUid,
        newUsername: cleanUser,
        authEmail,
      });

      await saveAccountCredentialRecord({
        uid: newUid,
        accountType: 'assistant',
        username: cleanUser,
        authEmail,
        password,
        actorUid: user.uid,
      });

      setCreatedCreds({
        fullName: cleanName,
        username: cleanUser,
        password,
      });
      setFullName('');
      setUsername('');
      setPassword(generateSecurePassword());

      showToast({
        type: 'success',
        title: t('asst.addedTitle'),
        description: cleanName,
      });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/operation-not-allowed') {
        setProviderMissing(true);
        showToast({
          type: 'error',
          title: t('reps.emailProviderToastTitle'),
          description: t('reps.emailProviderToastDesc'),
        });
      } else if (code === 'auth/email-already-in-use') {
        showToast({
          type: 'error',
          title: t('asst.emailInUseTitle'),
        });
      } else {
        showToast({
          type: 'error',
          title: t('asst.addFailedTitle'),
          description: err instanceof Error ? err.message : undefined,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveName = async (assistant: AdminProfile) => {
    if (!isSuperAdmin) return;
    const cleanName = editName.trim();
    if (cleanName.length < BLUEPRINT_LIMITS.FULL_NAME_MIN) {
      showToast({ type: 'error', title: t('asst.invalidNameTitle') });
      return;
    }
    try {
      await updateDoc(doc(db, 'admins', assistant.uid), {
        fullName: cleanName.slice(0, BLUEPRINT_LIMITS.FULL_NAME_MAX),
        updatedAt: serverTimestamp(),
      });
      setEditingUid(null);
      showToast({ type: 'success', title: t('asst.nameUpdatedTitle') });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `admins/${assistant.uid}`);
    }
  };

  const handleStatusChange = async (assistant: AdminProfile, nextStatus: RepStatus) => {
    if (!isSuperAdmin) return;
    try {
      await updateDoc(doc(db, 'admins', assistant.uid), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      showToast({
        type: 'success',
        title: t('asst.statusChangedTitle', {
          status: getRepStatusLabel(nextStatus, language),
        }),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `admins/${assistant.uid}`);
    }
  };

  const handleDeleteAssistant = async (assistant: AdminProfile) => {
    if (!isSuperAdmin || assistant.role !== 'assistant') return;
    try {
      await deleteDoc(doc(db, 'admins', assistant.uid));
      await Promise.all([
        deleteLoginAliasSafe('assistant', assistant.username),
        deleteAccountCredentialSafe(assistant.uid),
      ]);
      setConfirmDeleteUid(null);
      showToast({
        type: 'success',
        title: t('asst.removedTitle'),
        description: t('asst.removedDesc', { name: assistant.fullName }),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `admins/${assistant.uid}`);
    }
  };

  const copyNewCreds = async () => {
    if (!createdCreds) return;
    try {
      await navigator.clipboard.writeText(
        t('asst.credsCopyText', {
          username: createdCreds.username,
          password: createdCreds.password,
        })
      );
      setCopiedCreds(true);
      setTimeout(() => setCopiedCreds(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6">
      {!isSuperAdmin && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3 text-xs text-amber-900 leading-relaxed">
          <Lock className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">{t('asst.noticeTitle')}</p>
            <p className="mt-1">{t('asst.noticeDesc')}</p>
          </div>
        </div>
      )}

      {/* Primary Administrator Card (Immutable & Protected) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-teal-700" />
            <h2 className="text-base font-bold text-slate-900">{t('asst.primaryCardTitle')}</h2>
          </div>
          <span className="text-xs font-semibold text-teal-800">
            {t('asst.protectedBadge')}
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {superAdmins.map((sa) => (
            <div
              key={sa.uid}
              className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
            >
              <div>
                <p className="font-bold text-slate-900">{sa.fullName}</p>
                <p className="text-xs text-slate-500 font-mono-num" dir="ltr">
                  {sa.email}
                </p>
              </div>
              <div className="text-xs text-slate-500 flex items-center gap-2">
                <Lock className="h-3.5 w-3.5 text-slate-400" />
                <span>{t('asst.fullAuthorityBadge')}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {providerMissing && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900 flex items-start gap-2.5">
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          <div className="space-y-1.5">
            <p className="font-bold">{t('asst.enableProviderTitle')}</p>
            <a
              href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-bold text-rose-700 underline"
            >
              <span>{t('asst.openProvidersShort')}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      )}

      {createdCreds && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-emerald-900">
              {t('asst.newCredsTitle', { name: createdCreds.fullName })}
            </p>
            <p className="mt-1 text-xs text-emerald-800 font-mono-num" dir="ltr">
              Username: {createdCreds.username} · Password: {createdCreds.password}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyNewCreds}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
            >
              {copiedCreds ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedCreds ? t('app.copied') : t('app.copy')}</span>
            </button>
            <button
              type="button"
              onClick={() => setCreatedCreds(null)}
              className="rounded p-1.5 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
              aria-label={t('app.close')}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Add Assistant Form (Only visible to Primary Admin) */}
      {isSuperAdmin && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <h2 className="text-base font-bold text-slate-900">
              {t('asst.addTitle')}
            </h2>
            <span className="text-xs font-semibold font-mono-num text-slate-600">
              {t('asst.countRatio', {
                count: assistants.length,
                max: BLUEPRINT_LIMITS.MAX_ASSISTANTS,
              })}
            </span>
          </div>

          {limitReached ? (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3.5">
              {t('asst.limitReachedNotice', { max: BLUEPRINT_LIMITS.MAX_ASSISTANTS })}
            </p>
          ) : (
            <form
              onSubmit={handleAddAssistant}
              className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
            >
              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('reps.fullNameLabel')}
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.FULL_NAME_MAX}
                  placeholder={t('asst.namePlaceholder')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  required
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('reps.usernameEnLabel')}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.USERNAME_MAX}
                  placeholder="assistant1"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  required
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('asst.passwordShortLabel')}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    dir="ltr"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setPassword(generateSecurePassword())}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                    title={t('asst.newPasswordTitle')}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>{t('app.add')}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Assistants Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {t('asst.listTitle', { count: assistants.length })}
            </h2>
            <span className="text-xs text-slate-500">
              {t('asst.listSubtitle')}
            </span>
          </div>
          {isSuperAdmin && assistants.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAllPasswords((prev) => !prev)}
              className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              {showAllPasswords ? (
                <EyeOff className="h-3.5 w-3.5 text-slate-500" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-teal-700" />
              )}
              <span>
                {showAllPasswords ? t('creds.hideAllPasswords') : t('creds.showAllPasswords')}
              </span>
            </button>
          )}
        </div>

        {assistants.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {t('asst.empty')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">{t('reps.fullNameLabel')}</th>
                  <th className="py-3 px-4">{t('excel.colUsername')}</th>
                  {isSuperAdmin && <th className="py-3 px-4">{t('creds.colPassword')}</th>}
                  <th className="py-3 px-4">{t('asst.colCreatedAt')}</th>
                  <th className="py-3 px-4">{t('app.status')}</th>
                  {isSuperAdmin && <th className="py-3 px-4 text-left">{t('app.actions')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {assistants.map((asst) => {
                  const isEditing = editingUid === asst.uid;
                  const isConfirmDelete = confirmDeleteUid === asst.uid;
                  const asstCred = credentialsByUid[asst.uid];
                  const isPassVisible = showAllPasswords || Boolean(revealedPasswordUids[asst.uid]);

                  return (
                    <tr key={asst.uid} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            maxLength={BLUEPRINT_LIMITS.FULL_NAME_MAX}
                            className="rounded border border-slate-300 px-2.5 py-1 text-sm"
                          />
                        ) : (
                          asst.fullName
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono-num text-slate-600" dir="ltr">
                        {asst.username || '—'}
                      </td>
                      {isSuperAdmin && (
                        <td className="py-3 px-4">
                          {asstCred?.password ? (
                            <div className="inline-flex items-center gap-1.5">
                              <span
                                className="font-mono-num text-xs font-semibold text-slate-800 select-all"
                                dir="ltr"
                              >
                                {isPassVisible ? asstCred.password : '••••••••'}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedPasswordUids((prev) => ({
                                    ...prev,
                                    [asst.uid]: !prev[asst.uid],
                                  }))
                                }
                                aria-label={
                                  isPassVisible
                                    ? t('creds.hidePasswordAria')
                                    : t('creds.showPasswordAria')
                                }
                                className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                              >
                                {isPassVisible ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(asstCred.password, `asst-pass-${asst.uid}`)
                                }
                                aria-label={t('creds.copyPasswordAria')}
                                className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-teal-700 cursor-pointer"
                              >
                                {copiedId === `asst-pass-${asst.uid}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {t('creds.notSyncedYet')}
                            </span>
                          )}
                        </td>
                      )}
                      <td className="py-3 px-4 text-xs font-mono-num text-slate-500">
                        {formatDateTimeDisplay(asst.createdAt)}
                      </td>
                      <td className="py-3 px-4">
                        {isSuperAdmin ? (
                          <select
                            value={asst.status}
                            onChange={(e) =>
                              handleStatusChange(asst, e.target.value as RepStatus)
                            }
                            className={`rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold cursor-pointer ${getRepStatusColor(asst.status)}`}
                          >
                            <option value="active">{getRepStatusLabel('active', language)}</option>
                            <option value="suspended">{getRepStatusLabel('suspended', language)}</option>
                            <option value="inactive">{getRepStatusLabel('inactive', language)}</option>
                          </select>
                        ) : (
                          <span
                            className={`text-xs font-semibold ${getRepStatusColor(asst.status)}`}
                          >
                            {getRepStatusLabel(asst.status, language)}
                          </span>
                        )}
                      </td>
                      {isSuperAdmin && (
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleSaveName(asst)}
                                  className="rounded-md bg-teal-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
                                >
                                  {t('app.save')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingUid(null)}
                                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 cursor-pointer"
                                >
                                  {t('app.cancel')}
                                </button>
                              </>
                            ) : isConfirmDelete ? (
                              <>
                                <span className="text-xs text-rose-700 font-semibold ml-1">
                                  {t('app.confirmQuestion')}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAssistant(asst)}
                                  className="rounded-md bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-800 cursor-pointer"
                                >
                                  {t('asst.confirmRemoveBtn')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUid(null)}
                                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 cursor-pointer"
                                >
                                  {t('app.no')}
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openCredsModal(asst)}
                                  className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100 cursor-pointer whitespace-nowrap"
                                >
                                  <KeyRound className="h-3.5 w-3.5" />
                                  <span>{t('creds.manageBtn')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingUid(asst.uid);
                                    setEditName(asst.fullName);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  <span>{t('app.edit')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUid(asst.uid)}
                                  className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>{t('asst.removeBtn')}</span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {credsModalAssistant && isSuperAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2 min-w-0">
                <KeyRound className="h-4 w-4 text-teal-700 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  {t('creds.modalTitle', { name: credsModalAssistant.fullName })}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCredsModalAssistant(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label={t('app.close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAssistantCreds} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('creds.usernameLabel')}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={credUsername}
                  onChange={(e) => setCredUsername(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.USERNAME_MAX}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('creds.newPasswordLabel')}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    dir="ltr"
                    value={credNewPassword}
                    onChange={(e) => setCredNewPassword(e.target.value)}
                    maxLength={BLUEPRINT_LIMITS.PASSWORD_MAX}
                    placeholder={t('creds.newPasswordPlaceholder')}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setCredNewPassword(generateSecurePassword())}
                    title={t('asst.newPasswordTitle')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>{t('reps.newPassBtn')}</span>
                  </button>
                </div>
              </div>

              {!credentialsByUid[credsModalAssistant.uid]?.password && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
                  <p className="text-[11px] text-amber-900 leading-relaxed">
                    {t('creds.legacyHint')}
                  </p>
                  {credNewPassword.length > 0 && (
                    <div>
                      <label className="block text-xs font-semibold text-amber-900 mb-1">
                        {t('creds.currentLegacyPasswordLabel')}
                      </label>
                      <input
                        type="password"
                        dir="ltr"
                        value={credLegacyCurrentPassword}
                        onChange={(e) => setCredLegacyCurrentPassword(e.target.value)}
                        placeholder={t('creds.currentLegacyPasswordPlaceholder')}
                        className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCredsModalAssistant(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {t('app.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingCreds}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  {savingCreds ? t('creds.savingBtn') : t('creds.saveBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
