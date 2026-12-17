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
  UserPlus,
  KeyRound,
  Copy,
  Check,
  Pencil,
  History,
  X,
  ExternalLink,
  AlertCircle,
  Search,
  Trash2,
  MessageCircle,
  Plus,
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
  createProductsByIdMap,
  formatDateTimeDisplay,
  generateSecurePassword,
  getRepStatusColor,
  getRepStatusLabel,
  getSubmissionStatusClass,
  getSubmissionStatusLabel,
  groupSubmissionItemsByBrand,
  normalizeWhatsAppGroupLink,
  resolveSubmissionItemProductName,
  usernameToEmail,
} from '../../lib/utils';
import { deleteSubmissionWithAuditLogs } from '../../lib/submissions';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { AdminSubmissionEditModal } from './AdminSubmissionEditModal';
import {
  BLUEPRINT_LIMITS,
  type AccountCredential,
  type Brand,
  type City,
  type Product,
  type RepStatus,
  type Representative,
  type Submission,
} from '../../types/domain';

interface RepManagerProps {
  representatives: Representative[];
  cities: City[];
  brands: Brand[];
  products: Product[];
}

export function RepManager({ representatives, cities, brands, products }: RepManagerProps) {
  const { user, isSuperAdmin } = useAuth();
  const { language, t } = useLanguage();
  const { showToast } = useToast();

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [region, setRegion] = useState('');
  const [assignedCities, setAssignedCities] = useState<string[]>([]);
  const [assignedBrands, setAssignedBrands] = useState<string[]>([]);
  const [password, setPassword] = useState(() => generateSecurePassword());
  const [notes, setNotes] = useState('');
  const [whatsappGroupLink, setWhatsappGroupLink] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [providerMissing, setProviderMissing] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Managed credentials & password visibility
  const [credentialsByUid, setCredentialsByUid] = useState<Record<string, AccountCredential>>({});
  const [showAllPasswords, setShowAllPasswords] = useState(false);
  const [revealedPasswordUids, setRevealedPasswordUids] = useState<Record<string, boolean>>({});
  const [credsModalRep, setCredsModalRep] = useState<Representative | null>(null);
  const [credUsername, setCredUsername] = useState('');
  const [credNewPassword, setCredNewPassword] = useState('');
  const [credLegacyCurrentPassword, setCredLegacyCurrentPassword] = useState('');
  const [savingCreds, setSavingCreds] = useState(false);

  // Newly created credential card
  const [createdCreds, setCreatedCreds] = useState<{
    fullName: string;
    username: string;
    password: string;
  } | null>(null);

  // Edit modal/row state
  const [editingRep, setEditingRep] = useState<Representative | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRegion, setEditRegion] = useState('');
  const [editAssignedCities, setEditAssignedCities] = useState<string[]>([]);
  const [editAssignedBrands, setEditAssignedBrands] = useState<string[]>([]);
  const [editWhatsappGroupLink, setEditWhatsappGroupLink] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStatus, setEditStatus] = useState<RepStatus>('active');

  const activeCities = cities.filter((c) => c.isActive);
  const cityMap = new Map(cities.map((c) => [c.id, c]));
  const activeBrands = brands.filter((b) => b.isActive);
  const brandMap = new Map(brands.map((b) => [b.id, b]));

  const toggleCreateCity = (cityId: string) => {
    setAssignedCities((prev) =>
      prev.includes(cityId) ? prev.filter((id) => id !== cityId) : [...prev, cityId]
    );
  };

  const toggleEditCity = (cityId: string) => {
    setEditAssignedCities((prev) =>
      prev.includes(cityId) ? prev.filter((id) => id !== cityId) : [...prev, cityId]
    );
  };

  const toggleCreateBrand = (brandId: string) => {
    setAssignedBrands((prev) =>
      prev.includes(brandId) ? prev.filter((id) => id !== brandId) : [...prev, brandId]
    );
  };

  const toggleEditBrand = (brandId: string) => {
    setEditAssignedBrands((prev) =>
      prev.includes(brandId) ? prev.filter((id) => id !== brandId) : [...prev, brandId]
    );
  };

  const getRepCityLabels = (rep: Representative): string => {
    const ids = rep.assignedCities ?? [];
    const names = ids
      .map((id) => cityMap.get(id)?.name)
      .filter((name): name is string => Boolean(name));
    if (names.length > 0) return names.join('، ');
    return rep.region || '—';
  };

  const getRepBrandNames = (rep: Representative): string[] => {
    return (rep.assignedBrands ?? [])
      .map((id) => brandMap.get(id)?.name)
      .filter((name): name is string => Boolean(name));
  };

  // History drawer & delete states
  const [selectedRepForHistory, setSelectedRepForHistory] = useState<Representative | null>(null);
  const [repHistory, setRepHistory] = useState<Submission[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);
  const [deletingUid, setDeletingUid] = useState<string | null>(null);
  const [editingSubmission, setEditingSubmission] = useState<Submission | null>(null);
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(null);
  const [deletingSubId, setDeletingSubId] = useState<string | null>(null);
  const [profileGroupEditing, setProfileGroupEditing] = useState(false);
  const [profileGroupInput, setProfileGroupInput] = useState('');
  const [savingProfileGroup, setSavingProfileGroup] = useState(false);
  const [confirmDeleteProfileGroup, setConfirmDeleteProfileGroup] = useState(false);

  const selectedRepUidForHistory = selectedRepForHistory?.uid ?? null;
  const liveProfileRep = selectedRepUidForHistory
    ? representatives.find((r) => r.uid === selectedRepUidForHistory) ?? selectedRepForHistory
    : null;

  useEffect(() => {
    setProfileGroupEditing(false);
    setConfirmDeleteProfileGroup(false);
    setProfileGroupInput('');
    if (!selectedRepUidForHistory) {
      setRepHistory([]);
      return;
    }
    setHistoryLoading(true);
    const q = query(
      collection(db, 'submissions'),
      where('repId', '==', selectedRepUidForHistory),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Submission, 'id'>),
          }))
          .sort((a, b) => b.workingDate.localeCompare(a.workingDate));
        setRepHistory(list);
        setHistoryLoading(false);
      },
      (err) => {
        setHistoryLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'submissions');
      }
    );
    return unsub;
  }, [selectedRepUidForHistory]);

  useEffect(() => {
    const q = query(
      collection(db, 'account_credentials'),
      where('accountType', '==', 'rep'),
      limit(200)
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
  }, []);

  const openCredsModal = (rep: Representative) => {
    setCredsModalRep(rep);
    setCredUsername(rep.username);
    setCredNewPassword('');
    setCredLegacyCurrentPassword('');
  };

  const handleSaveCredentials = async (e: FormEvent) => {
    e.preventDefault();
    if (!credsModalRep || !user) return;

    const cleanNewUser = credUsername.trim().toLowerCase();
    const cleanOldUser = credsModalRep.username.trim().toLowerCase();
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
      representatives.some(
        (r) => r.uid !== credsModalRep.uid && r.username.toLowerCase() === cleanNewUser
      )
    ) {
      showToast({
        type: 'error',
        title: t('reps.duplicateUserTitle'),
        description: t('reps.duplicateUserDesc', { username: cleanNewUser }),
      });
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

    const existingCred = credentialsByUid[credsModalRep.uid];
    const authEmail =
      existingCred?.authEmail ||
      credsModalRep.authEmail ||
      usernameToEmail(credsModalRep.username);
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
        await updateDoc(doc(db, 'representatives', credsModalRep.uid), {
          username: cleanNewUser,
          authEmail,
          updatedAt: serverTimestamp(),
        });
        await syncLoginAlias({
          role: 'rep',
          uid: credsModalRep.uid,
          newUsername: cleanNewUser,
          oldUsername: cleanOldUser,
          authEmail,
        });
      }

      if (passwordChanged || existingCred) {
        await saveAccountCredentialRecord({
          uid: credsModalRep.uid,
          accountType: 'rep',
          username: cleanNewUser,
          authEmail,
          password: passwordChanged ? newPass : existingCred.password,
          actorUid: user.uid,
        });
      }

      setCredsModalRep(null);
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

  const handleCreateRep = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setProviderMissing(false);

    const cleanName = fullName.trim();
    const cleanUser = username.trim().toLowerCase();
    const cleanPhone = phone.trim();
    const cleanRegion = region.trim();
    const cleanNotes = notes.trim();

    if (
      cleanName.length < BLUEPRINT_LIMITS.FULL_NAME_MIN ||
      cleanName.length > BLUEPRINT_LIMITS.FULL_NAME_MAX
    ) {
      showToast({ type: 'error', title: t('reps.invalidFullName') });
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
    if (representatives.some((r) => r.username.toLowerCase() === cleanUser)) {
      showToast({
        type: 'error',
        title: t('reps.duplicateUserTitle'),
        description: t('reps.duplicateUserDesc', { username: cleanUser }),
      });
      return;
    }

    const rawGroupLink = whatsappGroupLink.trim();
    const normalizedGroupLink = rawGroupLink ? normalizeWhatsAppGroupLink(rawGroupLink) : '';
    if (rawGroupLink && !normalizedGroupLink) {
      showToast({
        type: 'error',
        title: t('reps.invalidWaGroupTitle'),
        description: t('reps.invalidWaGroupDesc'),
      });
      return;
    }

    setSubmitting(true);
    try {
      const { uid: newUid, authEmail } = await provisionManagedAuthUser('rep', cleanUser, password);

      const selectedNames = assignedCities
        .map((id) => cityMap.get(id)?.name)
        .filter((n): n is string => Boolean(n))
        .join('، ');
      const finalRegion = (cleanRegion || selectedNames).slice(0, BLUEPRINT_LIMITS.REGION_MAX);

      await setDoc(doc(db, 'representatives', newUid), {
        uid: newUid,
        username: cleanUser,
        authEmail,
        fullName: cleanName,
        phone: cleanPhone.slice(0, BLUEPRINT_LIMITS.PHONE_MAX),
        region: finalRegion,
        assignedCities,
        assignedBrands,
        whatsappGroupLink: normalizedGroupLink ?? '',
        status: 'active',
        notes: cleanNotes.slice(0, BLUEPRINT_LIMITS.NOTES_MAX),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await syncLoginAlias({
        role: 'rep',
        uid: newUid,
        newUsername: cleanUser,
        authEmail,
      });

      await saveAccountCredentialRecord({
        uid: newUid,
        accountType: 'rep',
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
      setPhone('');
      setRegion('');
      setAssignedCities([]);
      setAssignedBrands([]);
      setWhatsappGroupLink('');
      setNotes('');
      setPassword(generateSecurePassword());

      showToast({
        type: 'success',
        title: t('reps.createdTitle'),
        description: `${cleanName} (${cleanUser})`,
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
          title: t('reps.emailInUseTitle'),
        });
      } else {
        showToast({
          type: 'error',
          title: t('reps.createFailedTitle'),
          description: err instanceof Error ? err.message : undefined,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (rep: Representative) => {
    setEditingRep(rep);
    setEditFullName(rep.fullName);
    setEditPhone(rep.phone);
    setEditRegion(rep.region);
    setEditAssignedCities(rep.assignedCities ?? []);
    setEditAssignedBrands(rep.assignedBrands ?? []);
    setEditWhatsappGroupLink(rep.whatsappGroupLink ?? '');
    setEditNotes(rep.notes);
    setEditStatus(rep.status);
  };

  const handleSaveRepEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingRep) return;

    const cleanName = editFullName.trim();
    if (cleanName.length < BLUEPRINT_LIMITS.FULL_NAME_MIN) {
      showToast({ type: 'error', title: t('asst.invalidNameTitle') });
      return;
    }

    const rawGroupLink = editWhatsappGroupLink.trim();
    const normalizedGroupLink = rawGroupLink ? normalizeWhatsAppGroupLink(rawGroupLink) : '';
    if (rawGroupLink && !normalizedGroupLink) {
      showToast({
        type: 'error',
        title: t('reps.invalidWaGroupTitle'),
        description: t('reps.invalidWaGroupDesc'),
      });
      return;
    }

    const selectedNames = editAssignedCities
      .map((id) => cityMap.get(id)?.name)
      .filter((n): n is string => Boolean(n))
      .join('، ');
    const finalRegion = (editRegion.trim() || selectedNames).slice(
      0,
      BLUEPRINT_LIMITS.REGION_MAX
    );

    setSubmitting(true);
    try {
      await updateDoc(doc(db, 'representatives', editingRep.uid), {
        fullName: cleanName.slice(0, BLUEPRINT_LIMITS.FULL_NAME_MAX),
        phone: editPhone.trim().slice(0, BLUEPRINT_LIMITS.PHONE_MAX),
        region: finalRegion,
        assignedCities: editAssignedCities,
        assignedBrands: editAssignedBrands,
        whatsappGroupLink: normalizedGroupLink ?? '',
        notes: editNotes.trim().slice(0, BLUEPRINT_LIMITS.NOTES_MAX),
        status: editStatus,
        updatedAt: serverTimestamp(),
      });
      setEditingRep(null);
      showToast({ type: 'success', title: t('reps.updatedTitle') });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `representatives/${editingRep.uid}`);
    } finally {
      setSubmitting(false);
    }
  };

  const quickChangeStatus = async (rep: Representative, nextStatus: RepStatus) => {
    try {
      await updateDoc(doc(db, 'representatives', rep.uid), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      showToast({
        type: 'success',
        title: t('reps.statusChangedTitle', {
          status: getRepStatusLabel(nextStatus, language),
        }),
        description: rep.fullName,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `representatives/${rep.uid}`);
    }
  };

  const handleDeleteRep = async (rep: Representative) => {
    setDeletingUid(rep.uid);
    try {
      await deleteDoc(doc(db, 'representatives', rep.uid));
      await Promise.all([
        deleteLoginAliasSafe('rep', rep.username),
        deleteAccountCredentialSafe(rep.uid),
      ]);
      setConfirmDeleteUid(null);
      if (editingRep?.uid === rep.uid) setEditingRep(null);
      if (selectedRepForHistory?.uid === rep.uid) setSelectedRepForHistory(null);
      showToast({
        type: 'success',
        title: t('reps.deletedTitle'),
        description: `${rep.fullName} (@${rep.username})`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `representatives/${rep.uid}`);
    } finally {
      setDeletingUid(null);
    }
  };

  const handleSaveProfileGroupLink = async (rep: Representative) => {
    const rawGroupLink = profileGroupInput.trim();
    if (!rawGroupLink) {
      showToast({
        type: 'error',
        title: t('reps.emptyLinkTitle'),
        description: t('reps.emptyLinkDesc'),
      });
      return;
    }
    const normalized = normalizeWhatsAppGroupLink(rawGroupLink);
    if (!normalized) {
      showToast({
        type: 'error',
        title: t('reps.invalidWaGroupTitle'),
        description: t('reps.invalidWaGroupDesc'),
      });
      return;
    }

    setSavingProfileGroup(true);
    try {
      await updateDoc(doc(db, 'representatives', rep.uid), {
        whatsappGroupLink: normalized,
        updatedAt: serverTimestamp(),
      });
      setProfileGroupEditing(false);
      setConfirmDeleteProfileGroup(false);
      showToast({
        type: 'success',
        title: t('reps.waLinkSavedTitle'),
        description: rep.fullName,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `representatives/${rep.uid}`);
    } finally {
      setSavingProfileGroup(false);
    }
  };

  const handleDeleteProfileGroupLink = async (rep: Representative) => {
    setSavingProfileGroup(true);
    try {
      await updateDoc(doc(db, 'representatives', rep.uid), {
        whatsappGroupLink: '',
        updatedAt: serverTimestamp(),
      });
      setProfileGroupEditing(false);
      setConfirmDeleteProfileGroup(false);
      setProfileGroupInput('');
      showToast({
        type: 'success',
        title: t('reps.waLinkDeletedTitle'),
        description: rep.fullName,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `representatives/${rep.uid}`);
    } finally {
      setSavingProfileGroup(false);
    }
  };

  const handleDeleteSubmission = async (sub: Submission) => {
    setDeletingSubId(sub.id);
    try {
      await deleteSubmissionWithAuditLogs(sub.id);
      setConfirmDeleteSubId(null);
      showToast({
        type: 'success',
        title: t('demand.deletedToast'),
        description: `${sub.workingDate}${sub.cityName ? ` · ${sub.cityName}` : ''}`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `submissions/${sub.id}`);
    } finally {
      setDeletingSubId(null);
    }
  };

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const filtered = representatives.filter((r) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      r.fullName.toLowerCase().includes(q) ||
      r.username.toLowerCase().includes(q) ||
      r.region.toLowerCase().includes(q) ||
      getRepCityLabels(r).toLowerCase().includes(q) ||
      getRepBrandNames(r).join(' ').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {providerMissing && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p className="font-bold">{t('reps.providerDisabledTitle')}</p>
              <p className="text-xs leading-relaxed">
                {t('reps.providerDisabledDesc')}
              </p>
              <a
                href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 underline"
              >
                <span>{t('reps.openProviders')}</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        </div>
      )}

      {createdCreds && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-emerald-900">
                {t('reps.newCredsTitle', { name: createdCreds.fullName })}
              </p>
              <p className="mt-1 text-xs text-emerald-800 font-mono-num" dir="ltr">
                Username: {createdCreds.username} · Password: {createdCreds.password}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  copyText(
                    t('reps.credsCopyText', {
                      username: createdCreds.username,
                      password: createdCreds.password,
                    }),
                    'new-creds'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
              >
                {copiedId === 'new-creds' ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedId === 'new-creds' ? t('app.copied') : t('reps.copyCredsBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => setCreatedCreds(null)}
                className="rounded-lg p-1.5 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                aria-label={t('app.close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-base font-bold text-slate-900 mb-4">{t('reps.createTitle')}</h2>
        <form onSubmit={handleCreateRep} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label htmlFor="rep-fullname" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('reps.fullNameLabel')}
            </label>
            <input
              id="rep-fullname"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              maxLength={BLUEPRINT_LIMITS.FULL_NAME_MAX}
              placeholder={t('reps.fullNamePlaceholder')}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
              required
            />
          </div>

          <div>
            <label htmlFor="rep-uname" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('reps.usernameEnLabel')}
            </label>
            <input
              id="rep-uname"
              type="text"
              dir="ltr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={BLUEPRINT_LIMITS.USERNAME_MAX}
              placeholder="ahmad.karim"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
              required
            />
          </div>

          <div>
            <label htmlFor="rep-pass" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('reps.securePassLabel')}
            </label>
            <div className="flex gap-1.5">
              <input
                id="rep-pass"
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
                title={t('reps.newPassTitle')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{t('reps.newPassBtn')}</span>
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="rep-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('reps.phoneLabel')}
            </label>
            <input
              id="rep-phone"
              type="tel"
              dir="ltr"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
              placeholder="07501234567"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="rep-region" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('reps.regionLabel')}
            </label>
            <input
              id="rep-region"
              type="text"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              maxLength={BLUEPRINT_LIMITS.REGION_MAX}
              placeholder={t('reps.regionPlaceholder')}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="rep-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('app.note')}
            </label>
            <input
              id="rep-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
              placeholder={t('reps.notePlaceholder')}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <label htmlFor="rep-wa-group" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('reps.waGroupLabel')}
            </label>
            <input
              id="rep-wa-group"
              type="url"
              dir="ltr"
              value={whatsappGroupLink}
              onChange={(e) => setWhatsappGroupLink(e.target.value)}
              maxLength={BLUEPRINT_LIMITS.WHATSAPP_GROUP_LINK_MAX}
              placeholder="https://chat.whatsapp.com/..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <span className="block text-xs font-semibold text-slate-700 mb-2">
              {t('reps.assignedCitiesLabel')}
            </span>
            {activeCities.length === 0 ? (
              <p className="rounded-lg border border-dashed border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                {t('reps.noActiveCitiesWarning')}
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                {activeCities.map((city) => {
                  const checked = assignedCities.includes(city.id);
                  return (
                    <label
                      key={city.id}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer transition-colors ${
                        checked
                          ? 'border-teal-600 bg-teal-50 text-teal-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCreateCity(city.id)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600 cursor-pointer"
                      />
                      <span className="truncate">{city.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="block text-xs font-semibold text-slate-700">
                {t('reps.assignedBrandsLabel')}
              </span>
              {activeBrands.length > 0 && (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setAssignedBrands(activeBrands.map((b) => b.id))}
                    className="font-semibold text-teal-700 hover:underline cursor-pointer"
                  >
                    {t('reps.selectAll')}
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={() => setAssignedBrands([])}
                    className="font-semibold text-slate-500 hover:text-slate-800 hover:underline cursor-pointer"
                  >
                    {t('reps.clearAll')}
                  </button>
                </div>
              )}
            </div>
            {activeBrands.length === 0 ? (
              <p className="rounded-lg border border-dashed border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                {t('reps.noActiveBrandsWarning')}
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                {activeBrands.map((brand) => {
                  const checked = assignedBrands.includes(brand.id);
                  return (
                    <label
                      key={brand.id}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer transition-colors ${
                        checked
                          ? 'border-teal-600 bg-teal-50 text-teal-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCreateBrand(brand.id)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600 cursor-pointer"
                      />
                      <span className="truncate">{brand.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="h-4 w-4" />
              <span>{submitting ? t('reps.creatingBtn') : t('reps.createBtn')}</span>
            </button>
          </div>
        </form>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2 text-sm">
            <h2 className="font-bold text-slate-900">{t('reps.registryTitle')}</h2>
            <span className="text-slate-400">·</span>
            <span className="text-xs text-slate-500 font-mono-num">
              {t('reps.countSuffix', { count: representatives.length })}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setShowAllPasswords((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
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
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('repOrders.searchRepPlaceholder')}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 pr-9 pl-3 py-1.5 text-xs focus:bg-white focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {t('reps.empty')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">{t('reps.fullNameLabel')}</th>
                  <th className="py-3 px-4">{t('excel.colUsername')}</th>
                  {isSuperAdmin && <th className="py-3 px-4">{t('creds.colPassword')}</th>}
                  <th className="py-3 px-4">{t('reps.colPhoneRegion')}</th>
                  <th className="py-3 px-4">{t('reps.colAssignedBrands')}</th>
                  <th className="py-3 px-4">{t('reps.colAccountStatus')}</th>
                  <th className="py-3 px-4 text-left">{t('app.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((rep) => {
                  const repBrandNames = getRepBrandNames(rep);
                  const repCred = credentialsByUid[rep.uid];
                  const isPassVisible = showAllPasswords || Boolean(revealedPasswordUids[rep.uid]);
                  return (
                  <tr key={rep.uid} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-semibold text-slate-900">{rep.fullName}</td>
                    <td className="py-3 px-4 font-mono-num text-slate-600" dir="ltr">
                      {rep.username}
                    </td>
                    {isSuperAdmin && (
                      <td className="py-3 px-4">
                        {repCred?.password ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              className="font-mono-num text-xs font-semibold text-slate-800 select-all"
                              dir="ltr"
                            >
                              {isPassVisible ? repCred.password : '••••••••'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedPasswordUids((prev) => ({
                                  ...prev,
                                  [rep.uid]: !prev[rep.uid],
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
                              onClick={() => void copyText(repCred.password, `pass-${rep.uid}`)}
                              aria-label={t('creds.copyPasswordAria')}
                              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-teal-700 cursor-pointer"
                            >
                              {copiedId === `pass-${rep.uid}` ? (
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
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div>
                        <span className="font-mono-num" dir="ltr">
                          {rep.phone || '—'}
                        </span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="font-medium text-slate-800">{getRepCityLabels(rep)}</span>
                      </div>
                      <div className="mt-1">
                        {normalizeWhatsAppGroupLink(rep.whatsappGroupLink) ? (
                          <a
                            href={normalizeWhatsAppGroupLink(rep.whatsappGroupLink)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline"
                          >
                            <MessageCircle className="h-3 w-3" />
                            <span>{t('reps.waLinked')}</span>
                          </a>
                        ) : (
                          <span className="text-[11px] text-slate-400">{t('reps.noWaGroup')}</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {repBrandNames.length === 0 ? (
                        <span className="text-amber-700 font-medium">
                          {t('reps.noBrandsAssigned')}
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {repBrandNames.map((name) => (
                            <span
                              key={name}
                              className="inline-block rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-800"
                            >
                              {name}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <select
                        value={rep.status}
                        onChange={(e) => quickChangeStatus(rep, e.target.value as RepStatus)}
                        aria-label={t('reps.statusAria', { name: rep.fullName })}
                        className={`rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold cursor-pointer ${getRepStatusColor(rep.status)}`}
                      >
                        <option value="active">{getRepStatusLabel('active', language)}</option>
                        <option value="suspended">{getRepStatusLabel('suspended', language)}</option>
                        <option value="inactive">{getRepStatusLabel('inactive', language)}</option>
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setSelectedRepForHistory(rep)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          <History className="h-3.5 w-3.5" />
                          <span>{t('reps.historyAndProfileBtn')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openCredsModal(rep)}
                          className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100 cursor-pointer whitespace-nowrap"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          <span>{t('creds.manageBtn')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(rep)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>{t('app.edit')}</span>
                        </button>
                        {confirmDeleteUid === rep.uid ? (
                          <div className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5">
                            <span className="text-[11px] font-semibold text-rose-800">
                              {t('app.confirmQuestion')}
                            </span>
                            <button
                              type="button"
                              disabled={deletingUid === rep.uid}
                              onClick={() => void handleDeleteRep(rep)}
                              className="rounded bg-rose-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-800 cursor-pointer"
                            >
                              {deletingUid === rep.uid ? '...' : t('app.yes')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUid(null)}
                              className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              {t('app.no')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteUid(rep.uid)}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>{t('app.delete')}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Edit Representative Modal */}
      {editingRep && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-slate-900">
                {t('reps.editModalTitle', { username: editingRep.username })}
              </h3>
              <button
                type="button"
                onClick={() => setEditingRep(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label={t('app.close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveRepEdit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('reps.fullNameLabel')}
                </label>
                <input
                  type="text"
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.FULL_NAME_MAX}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('reps.editPhoneLabel')}
                  </label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('reps.editRegionLabel')}
                  </label>
                  <input
                    type="text"
                    value={editRegion}
                    onChange={(e) => setEditRegion(e.target.value)}
                    maxLength={BLUEPRINT_LIMITS.REGION_MAX}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('reps.editCitiesLabel')}
                </label>
                {activeCities.length === 0 ? (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                    {t('reps.noCitiesInSettings')}
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    {activeCities.map((city) => {
                      const checked = editAssignedCities.includes(city.id);
                      return (
                        <label
                          key={city.id}
                          className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                            checked
                              ? 'border-teal-600 bg-teal-50 text-teal-900'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleEditCity(city.id)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 cursor-pointer"
                          />
                          <span className="truncate">{city.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('reps.editBrandsLabel')}
                  </label>
                  {activeBrands.length > 0 && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setEditAssignedBrands(activeBrands.map((b) => b.id))}
                        className="font-semibold text-teal-700 hover:underline cursor-pointer"
                      >
                        {t('reps.allShort')}
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => setEditAssignedBrands([])}
                        className="font-semibold text-slate-500 hover:text-slate-800 hover:underline cursor-pointer"
                      >
                        {t('reps.clearShort')}
                      </button>
                    </div>
                  )}
                </div>
                {activeBrands.length === 0 ? (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                    {t('reps.noBrandsRegistered')}
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    {activeBrands.map((brand) => {
                      const checked = editAssignedBrands.includes(brand.id);
                      return (
                        <label
                          key={brand.id}
                          className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                            checked
                              ? 'border-teal-600 bg-teal-50 text-teal-900'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleEditBrand(brand.id)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 cursor-pointer"
                          />
                          <span className="truncate">{brand.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('reps.editWaGroupLabel')}
                  </label>
                  {editWhatsappGroupLink.trim() && (
                    <button
                      type="button"
                      onClick={() => setEditWhatsappGroupLink('')}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>{t('reps.clearLinkBtn')}</span>
                    </button>
                  )}
                </div>
                <input
                  type="url"
                  dir="ltr"
                  value={editWhatsappGroupLink}
                  onChange={(e) => setEditWhatsappGroupLink(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.WHATSAPP_GROUP_LINK_MAX}
                  placeholder="https://chat.whatsapp.com/..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('reps.colAccountStatus')}
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as RepStatus)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="active">{getRepStatusLabel('active', language)}</option>
                  <option value="suspended">{getRepStatusLabel('suspended', language)}</option>
                  <option value="inactive">{getRepStatusLabel('inactive', language)}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('app.note')}
                </label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingRep(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {t('app.discard')}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  {t('reps.saveShort')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Representative Profile & Submission History Modal */}
      {liveProfileRep && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {liveProfileRep.fullName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  @{liveProfileRep.username} · {getRepCityLabels(liveProfileRep)} ·{' '}
                  <span className={getRepStatusColor(liveProfileRep.status)}>
                    {getRepStatusLabel(liveProfileRep.status, language)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRepForHistory(null)}
                className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label={t('app.close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                <div>
                  <span className="text-slate-500 block">{t('reps.phoneLabel')}</span>
                  <span className="font-semibold text-slate-900 font-mono-num" dir="ltr">
                    {liveProfileRep.phone || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">{t('reps.registeredAt')}</span>
                  <span className="font-semibold text-slate-900 font-mono-num">
                    {formatDateTimeDisplay(liveProfileRep.createdAt)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">{t('reps.totalOrdersLabel')}</span>
                  <span className="font-semibold text-slate-900 font-mono-num">
                    {t('reps.totalOrdersCount', { count: repHistory.length })}
                  </span>
                </div>
                <div className="col-span-2 sm:col-span-3 pt-2 border-t border-slate-200/80">
                  <span className="text-slate-500 block mb-1">{t('reps.colAssignedBrands')}</span>
                  <span className="font-semibold text-slate-900">
                    {getRepBrandNames(liveProfileRep).length > 0
                      ? getRepBrandNames(liveProfileRep).join('، ')
                      : t('reps.noBrandsAssigned')}
                  </span>
                </div>
                <div className="col-span-2 sm:col-span-3 pt-2.5 border-t border-slate-200/80 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-700 font-semibold flex items-center gap-1.5">
                      <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                      <span>{t('repProfile.waGroupLink')}</span>
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {t('reps.waOnlyAdminHint')}
                    </span>
                  </div>

                  {profileGroupEditing ? (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="url"
                        dir="ltr"
                        value={profileGroupInput}
                        onChange={(e) => setProfileGroupInput(e.target.value)}
                        maxLength={BLUEPRINT_LIMITS.WHATSAPP_GROUP_LINK_MAX}
                        placeholder="https://chat.whatsapp.com/..."
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono-num focus:border-teal-600 focus:outline-none"
                        autoFocus
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={savingProfileGroup}
                          onClick={() => void handleSaveProfileGroupLink(liveProfileRep)}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>{savingProfileGroup ? '...' : t('app.save')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={savingProfileGroup}
                          onClick={() => setProfileGroupEditing(false)}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          {t('app.discard')}
                        </button>
                      </div>
                    </div>
                  ) : normalizeWhatsAppGroupLink(liveProfileRep.whatsappGroupLink) ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2">
                      <a
                        href={normalizeWhatsAppGroupLink(liveProfileRep.whatsappGroupLink)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        dir="ltr"
                        className="inline-flex items-center gap-1.5 font-mono-num font-semibold text-emerald-700 hover:underline break-all"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                        <span>{normalizeWhatsAppGroupLink(liveProfileRep.whatsappGroupLink)}</span>
                      </a>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setProfileGroupInput(liveProfileRep.whatsappGroupLink ?? '');
                            setProfileGroupEditing(true);
                            setConfirmDeleteProfileGroup(false);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" />
                          <span>{t('app.edit')}</span>
                        </button>
                        {confirmDeleteProfileGroup ? (
                          <div className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5">
                            <span className="text-[11px] font-semibold text-rose-800">
                              {t('app.confirmQuestion')}
                            </span>
                            <button
                              type="button"
                              disabled={savingProfileGroup}
                              onClick={() => void handleDeleteProfileGroupLink(liveProfileRep)}
                              className="rounded bg-rose-700 px-1.5 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-800 cursor-pointer"
                            >
                              {savingProfileGroup ? '...' : t('app.yes')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProfileGroup(false)}
                              className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 cursor-pointer"
                            >
                              {t('app.no')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteProfileGroup(true)}
                            className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{t('app.delete')}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2">
                      <span className="font-medium text-slate-400">
                        {t('reps.noWaLinkBadge')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileGroupInput('');
                          setProfileGroupEditing(true);
                          setConfirmDeleteProfileGroup(false);
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{t('reps.addLinkBtn')}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <h4 className="text-sm font-bold text-slate-900">{t('reps.historyTitle')}</h4>

              {historyLoading ? (
                <p className="text-xs text-slate-500 py-4">{t('demand.loadingHistory')}</p>
              ) : repHistory.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded-lg">
                  {t('reps.historyOrdersEmpty')}
                </p>
              ) : (
                <div className="space-y-3">
                  {repHistory.map((sub) => (
                    <div key={sub.id} className="rounded-lg border border-slate-200 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                        <div className="flex items-center gap-2 text-sm">
                          <span className="font-bold font-mono-num text-slate-900">
                            {sub.workingDate}
                          </span>
                          {sub.cityName && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="text-xs font-semibold text-teal-700">
                                {sub.cityName}
                              </span>
                            </>
                          )}
                          <span className="text-slate-300">·</span>
                          <span
                            className={`rounded border px-2 py-0.5 text-xs font-medium ${getSubmissionStatusClass(sub.status)}`}
                          >
                            {getSubmissionStatusLabel(sub.status, language)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-slate-500 font-mono-num">
                            {formatDateTimeDisplay(sub.updatedAt ?? sub.createdAt)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditingSubmission(sub)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" />
                            <span>{t('app.edit')}</span>
                          </button>
                          {confirmDeleteSubId === sub.id ? (
                            <div className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5">
                              <button
                                type="button"
                                disabled={deletingSubId === sub.id}
                                onClick={() => void handleDeleteSubmission(sub)}
                                className="rounded bg-rose-700 px-1.5 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-800 cursor-pointer"
                              >
                                {deletingSubId === sub.id ? '...' : t('app.yes')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSubId(null)}
                                className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 cursor-pointer"
                              >
                                {t('app.no')}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSubId(sub.id)}
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>{t('app.delete')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="text-xs text-slate-700 space-y-2">
                        {(() => {
                          const productsById = createProductsByIdMap(products);
                          const brandGroups = groupSubmissionItemsByBrand(sub.items, {
                            brands,
                            productsById,
                            lang: language,
                          });
                          return brandGroups.map((group) => (
                            <div
                              key={group.brandId}
                              className="rounded-lg border border-slate-200 overflow-hidden"
                            >
                              <div className="flex items-center justify-between gap-2 bg-slate-50 border-b border-slate-200 px-3 py-1.5">
                                <span className="font-bold text-teal-800 truncate">
                                  {group.brandName}
                                </span>
                                <span className="font-mono-num font-bold text-slate-700 shrink-0">
                                  {t('demand.brandTotalLabel', { total: group.totalQuantity })}
                                </span>
                              </div>
                              <div className="divide-y divide-slate-100 px-3">
                                {group.items.map((item) => (
                                  <div
                                    key={item.productId}
                                    className="flex items-center justify-between gap-2 py-1.5"
                                  >
                                    <span className="min-w-0 font-semibold text-slate-900 truncate">
                                      {resolveSubmissionItemProductName(
                                        item,
                                        productsById,
                                        language
                                      )}
                                    </span>
                                    <span className="font-mono-num font-semibold shrink-0">
                                      {item.quantity} {item.unit}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ));
                        })()}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {credsModalRep && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2 min-w-0">
                <KeyRound className="h-4 w-4 text-teal-700 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  {t('creds.modalTitle', { name: credsModalRep.fullName })}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCredsModalRep(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label={t('app.close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCredentials} className="space-y-4">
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
                    title={t('reps.newPassTitle')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>{t('reps.newPassBtn')}</span>
                  </button>
                </div>
              </div>

              {!credentialsByUid[credsModalRep.uid]?.password && (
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
                  onClick={() => setCredsModalRep(null)}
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

      {editingSubmission && (
        <AdminSubmissionEditModal
          submission={editingSubmission}
          brands={brands}
          products={products}
          cities={cities}
          onClose={() => setEditingSubmission(null)}
        />
      )}
    </div>
  );
}
