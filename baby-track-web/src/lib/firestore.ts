import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  documentId,
  limit as limitQuery,
  startAfter,
  onSnapshot,
  runTransaction,
  Timestamp,
  arrayUnion,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from './firestoreClient';
import { useAppStore } from '@/stores/appStore';

// Helper to mark pending writes for offline indicator
function markPendingWrite() {
  useAppStore.getState().setPendingWrites(true);
}

// Helper to get local date string (YYYY-MM-DD) from a Date object
// This ensures dates are stored in local timezone, not UTC
function getLocalDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
import type {
  Baby, CreateBabyInput, UpdateBabyInput,
  FeedingSession, CreateFeedingSessionInput,
  PumpSession, CreatePumpSessionInput,
  BottleSession, CreateBottleSessionInput,
  MilkStash, CreateMilkStashInput, MilkStorageLocation,
  SleepSession, CreateSleepSessionInput,
  DiaperChange, CreateDiaperChangeInput, DiaperType,
  GrowthEntry, CreateGrowthEntryInput,
  Milestone, CreateMilestoneInput,
  Medicine, CreateMedicineInput,
  MedicineLog, CreateMedicineLogInput,
  Vaccination, CreateVaccinationInput,
  TeethingEvent, CreateTeethingEventInput,
  SolidFood, CreateSolidFoodInput, UpdateSolidFoodInput,
  DiaryEntry, CreateDiaryEntryInput,
  PediatricianNote, CreatePediatricianNoteInput,
  AppSettings, UpdateAppSettingsInput,
  PlaySession, PlayType,
  WalkSession,
  BabyMood,
  MomMood,
} from '@/types';
import { DEFAULT_SETTINGS, calculateMilkExpiration, calculateMilkStashRemainingVolume, convertVolume } from '@/types';

// Helper to convert Firestore timestamps
function convertTimestamps<T extends object>(data: T): T {
  const result = { ...data } as Record<string, unknown>;
  for (const key in result) {
    const value = result[key];
    if (value instanceof Timestamp) {
      result[key] = value.toDate().toISOString();
    }
  }
  return result as T;
}

export const DEFAULT_QUERY_LIMIT = 100;

export interface CollectionPageCursor {
  sortValue: unknown;
  documentId: string;
}

export interface CollectionPage<T> {
  items: T[];
  nextCursor: CollectionPageCursor | null;
  hasMore: boolean;
}

interface ActivityCollectionTypes {
  feedingSessions: FeedingSession;
  pumpSessions: PumpSession;
  bottleSessions: BottleSession;
  sleepSessions: SleepSession;
  diaperChanges: DiaperChange;
  playSessions: PlaySession;
  walkSessions: WalkSession;
}

export type ActivityCollectionKey = keyof ActivityCollectionTypes;

const activityCollectionConfigs: Record<ActivityCollectionKey, { sortField: string }> = {
  feedingSessions: { sortField: 'startTime' },
  pumpSessions: { sortField: 'startTime' },
  bottleSessions: { sortField: 'timestamp' },
  sleepSessions: { sortField: 'startTime' },
  diaperChanges: { sortField: 'timestamp' },
  playSessions: { sortField: 'startTime' },
  walkSessions: { sortField: 'startTime' },
};

function mapDocuments<T>(documents: QueryDocumentSnapshot<DocumentData>[]): T[] {
  return documents.map((docSnap) => ({
    id: docSnap.id,
    ...convertTimestamps(docSnap.data()),
  })) as T[];
}

function buildCollectionQuery(
  collectionPath: string,
  whereField: string,
  whereValue: string,
  sortField: string,
  sortDirection: 'asc' | 'desc',
  queryLimit: number,
  cursor?: CollectionPageCursor | null
) {
  const constraints: QueryConstraint[] = [
    where(whereField, '==', whereValue),
    orderBy(sortField, sortDirection),
    orderBy(documentId(), sortDirection),
  ];

  if (cursor) {
    constraints.push(startAfter(cursor.sortValue, cursor.documentId));
  }
  constraints.push(limitQuery(queryLimit));

  return query(collection(db, collectionPath), ...constraints);
}

function subscribeWithClientSortFallback<T>(
  collectionPath: string,
  whereField: string,
  whereValue: string,
  sortField: string,
  sortDirection: 'asc' | 'desc',
  callback: (items: T[]) => void,
  queryLimit: number
): () => void {
  const fallbackQuery = query(collection(db, collectionPath), where(whereField, '==', whereValue));

  return onSnapshot(fallbackQuery, (snapshot) => {
    const items = mapDocuments<T>(snapshot.docs);
    items.sort((a, b) => {
      const aVal = (a as Record<string, unknown>)[sortField] as string;
      const bVal = (b as Record<string, unknown>)[sortField] as string;
      const dateDifference = new Date(aVal).getTime() - new Date(bVal).getTime();

      if (dateDifference === 0) {
        const idDifference = String((a as { id?: string }).id).localeCompare(String((b as { id?: string }).id));
        return sortDirection === 'desc' ? -idDifference : idDifference;
      }
      if (sortDirection === 'desc') {
        return -dateDifference;
      }
      return dateDifference;
    });
    callback(items.slice(0, queryLimit));
  }, (error) => {
    console.error(`Error subscribing to ${collectionPath} fallback:`, error);
    callback([]);
  });
}

function subscribeToCollection<T>(
  collectionPath: string,
  whereField: string,
  whereValue: string,
  sortField: string,
  sortDirection: 'asc' | 'desc',
  callback: (items: T[]) => void,
  queryLimit: number = DEFAULT_QUERY_LIMIT
): () => void {
  const optimizedQuery = buildCollectionQuery(
    collectionPath,
    whereField,
    whereValue,
    sortField,
    sortDirection,
    queryLimit
  );
  let isActive = true;
  let fallbackUnsubscribe: (() => void) | null = null;

  const unsubscribe = onSnapshot(optimizedQuery, (snapshot) => {
    callback(mapDocuments<T>(snapshot.docs));
  }, (error) => {
    if (error.code === 'failed-precondition' && isActive) {
      console.warn(`Index for ${collectionPath} is not ready; using temporary client-side sorting.`);
      fallbackUnsubscribe = subscribeWithClientSortFallback(
        collectionPath,
        whereField,
        whereValue,
        sortField,
        sortDirection,
        callback,
        queryLimit
      );
      return;
    }

    console.error(`Error subscribing to ${collectionPath}:`, error);
    callback([]);
  });

  return () => {
    isActive = false;
    unsubscribe();
    fallbackUnsubscribe?.();
  };
}

async function getCollectionPage<T>(
  collectionPath: string,
  whereField: string,
  whereValue: string,
  sortField: string,
  cursor: CollectionPageCursor | null,
  pageSize: number
): Promise<CollectionPage<T>> {
  const safePageSize = Math.max(1, Math.min(pageSize, DEFAULT_QUERY_LIMIT));
  const pageQuery = buildCollectionQuery(
    collectionPath,
    whereField,
    whereValue,
    sortField,
    'desc',
    safePageSize + 1,
    cursor
  );
  const snapshot = await getDocs(pageQuery);
  const hasMore = snapshot.docs.length > safePageSize;
  const pageDocuments = snapshot.docs.slice(0, safePageSize);
  const lastDocument = pageDocuments.at(-1);

  return {
    items: mapDocuments<T>(pageDocuments),
    hasMore,
    nextCursor: hasMore && lastDocument
      ? {
          sortValue: lastDocument.get(sortField),
          documentId: lastDocument.id,
        }
      : null,
  };
}

export function getActivityPage<K extends ActivityCollectionKey>(
  collectionPath: K,
  babyId: string,
  cursor: CollectionPageCursor | null = null,
  pageSize = 50
): Promise<CollectionPage<ActivityCollectionTypes[K]>> {
  return getCollectionPage<ActivityCollectionTypes[K]>(
    collectionPath,
    'babyId',
    babyId,
    activityCollectionConfigs[collectionPath].sortField,
    cursor,
    pageSize
  );
}

// ============ BABIES ============
export async function createBaby(userId: string, input: CreateBabyInput): Promise<string> {
  const now = new Date().toISOString();
  const babyData = {
    ...input,
    userId,
    birthDate: input.birthDate || null,
    photoUrl: input.photoUrl || null,
    color: input.color || 'purple',
    isActive: true,
    sharedWith: [],
    shareCode: null,
    createdAt: now,
    updatedAt: now,
  };
  const docRef = await addDoc(collection(db, 'babies'), babyData);
  return docRef.id;
}

export async function updateBaby(babyId: string, input: UpdateBabyInput): Promise<void> {
  await updateDoc(doc(db, 'babies', babyId), {
    ...input,
    updatedAt: new Date().toISOString(),
  });
}

// Helper to delete all documents in a collection matching a babyId
async function deleteCollectionByBabyId(collectionName: string, babyId: string): Promise<number> {
  const q = query(collection(db, collectionName), where('babyId', '==', babyId));
  const snapshot = await getDocs(q);

  if (snapshot.empty) return 0;

  // Use batched writes for efficiency (max 500 operations per batch)
  const batchSize = 500;
  let deleted = 0;

  for (let i = 0; i < snapshot.docs.length; i += batchSize) {
    const batch = writeBatch(db);
    const chunk = snapshot.docs.slice(i, i + batchSize);

    chunk.forEach((docSnap) => {
      batch.delete(docSnap.ref);
    });

    await batch.commit();
    deleted += chunk.length;
  }

  return deleted;
}

// Delete baby and all related data (cascade delete)
export async function deleteBaby(babyId: string): Promise<void> {
  // List of all collections that have babyId references
  const collectionsToDelete = [
    'feedingSessions',
    'pumpSessions',
    'bottleSessions',
    'sleepSessions',
    'diaperChanges',
    'growthEntries',
    'milestones',
    'medicines',
    'medicineLogs',
    'vaccinations',
    'teethingEvents',
    'solidFoods',
    'diaryEntries',
    'pediatricianNotes',
    'playSessions',
    'walkSessions',
  ];

  // Delete all related data in parallel
  await Promise.all(
    collectionsToDelete.map((collectionName) =>
      deleteCollectionByBabyId(collectionName, babyId)
    )
  );

  // Finally delete the baby document itself
  await deleteDoc(doc(db, 'babies', babyId));
}

export async function getBaby(babyId: string): Promise<Baby | null> {
  const docSnap = await getDoc(doc(db, 'babies', babyId));
  if (!docSnap.exists()) return null;
  return { id: docSnap.id, ...convertTimestamps(docSnap.data()) } as Baby;
}

export function subscribeToBabies(userId: string, callback: (babies: Baby[]) => void): () => void {
  // Subscribe to both owned babies and shared babies
  const ownedQuery = query(collection(db, 'babies'), where('userId', '==', userId));
  const sharedQuery = query(collection(db, 'babies'), where('sharedWith', 'array-contains', userId));

  let ownedBabies: Baby[] = [];
  let sharedBabies: Baby[] = [];

  const mergeBabies = () => {
    // Combine and deduplicate
    const allBabies = [...ownedBabies];
    for (const baby of sharedBabies) {
      if (!allBabies.some(b => b.id === baby.id)) {
        allBabies.push(baby);
      }
    }
    // Sort by creation date
    allBabies.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    callback(allBabies);
  };

  const unsubOwned = onSnapshot(ownedQuery, (snapshot) => {
    ownedBabies = snapshot.docs.map((docSnap) => ({
      id: docSnap.id,
      ...convertTimestamps(docSnap.data()),
    })) as Baby[];
    mergeBabies();
  }, (error) => {
    console.error('Error subscribing to owned babies:', error);
  });

  const unsubShared = onSnapshot(sharedQuery, (snapshot) => {
    sharedBabies = snapshot.docs.map((docSnap) => ({
      id: docSnap.id,
      ...convertTimestamps(docSnap.data()),
    })) as Baby[];
    mergeBabies();
  }, (error) => {
    console.error('Error subscribing to shared babies:', error);
  });

  return () => {
    unsubOwned();
    unsubShared();
  };
}

export async function setActiveBaby(userId: string, babyId: string): Promise<void> {
  // First, deactivate all babies
  const babiesQuery = query(collection(db, 'babies'), where('userId', '==', userId));
  const snapshot = await getDocs(babiesQuery);

  const updates = snapshot.docs.map(async (docSnap) => {
    await updateDoc(doc(db, 'babies', docSnap.id), { isActive: docSnap.id === babyId });
  });

  await Promise.all(updates);
}

// Generate a random 6-character share code
function generateRandomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Exclude confusing chars like 0/O, 1/I
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

// Generate or get existing share code for a baby
export async function generateShareCode(babyId: string): Promise<string> {
  const baby = await getBaby(babyId);
  if (!baby) throw new Error('Baby not found');

  // If already has a share code, return it
  if (baby.shareCode) return baby.shareCode;

  // Generate a new unique code
  let code = generateRandomCode();
  let attempts = 0;

  // Check if code is already in use
  while (attempts < 10) {
    const existingQuery = query(collection(db, 'babies'), where('shareCode', '==', code));
    const existingDocs = await getDocs(existingQuery);
    if (existingDocs.empty) break;
    code = generateRandomCode();
    attempts++;
  }

  // Save the code
  await updateDoc(doc(db, 'babies', babyId), {
    shareCode: code,
    updatedAt: new Date().toISOString(),
  });

  return code;
}

// Join a baby using a share code
export async function joinBabyByShareCode(userId: string, code: string): Promise<Baby> {
  const normalizedCode = code.toUpperCase().trim();

  // Find baby with this share code
  const q = query(collection(db, 'babies'), where('shareCode', '==', normalizedCode));
  const snapshot = await getDocs(q);

  if (snapshot.empty) {
    throw new Error('Invalid share code');
  }

  const babyDoc = snapshot.docs[0];
  const baby = { id: babyDoc.id, ...convertTimestamps(babyDoc.data()) } as Baby;

  // Check if user is already the owner
  if (baby.userId === userId) {
    throw new Error('You are already the owner of this baby');
  }

  // Check if user is already shared
  if (baby.sharedWith?.includes(userId)) {
    throw new Error('You already have access to this baby');
  }

  // Add user to sharedWith array
  await updateDoc(doc(db, 'babies', babyDoc.id), {
    sharedWith: arrayUnion(userId),
    updatedAt: new Date().toISOString(),
  });

  return { ...baby, sharedWith: [...(baby.sharedWith || []), userId] };
}

// Remove a shared user from a baby (only owner can do this)
export async function removeSharedUser(babyId: string, ownerUserId: string, userIdToRemove: string): Promise<void> {
  const baby = await getBaby(babyId);
  if (!baby) throw new Error('Baby not found');

  // Verify the requester is the owner
  if (baby.userId !== ownerUserId) {
    throw new Error('Only the owner can remove shared users');
  }

  // Remove user from sharedWith array
  const newSharedWith = (baby.sharedWith || []).filter(id => id !== userIdToRemove);
  await updateDoc(doc(db, 'babies', babyId), {
    sharedWith: newSharedWith,
    updatedAt: new Date().toISOString(),
  });
}

// Regenerate share code (invalidates old code)
export async function regenerateShareCode(babyId: string): Promise<string> {
  // Generate a new unique code
  let code = generateRandomCode();
  let attempts = 0;

  while (attempts < 10) {
    const existingQuery = query(collection(db, 'babies'), where('shareCode', '==', code));
    const existingDocs = await getDocs(existingQuery);
    if (existingDocs.empty) break;
    code = generateRandomCode();
    attempts++;
  }

  await updateDoc(doc(db, 'babies', babyId), {
    shareCode: code,
    updatedAt: new Date().toISOString(),
  });

  return code;
}

// ============ FEEDING SESSIONS ============

// Start a new feeding session (timer mode)
export async function startFeedingSession(
  babyId: string,
  userId: string,
  input: {
    startTime: string;
    breastSide: 'left' | 'right';
  }
): Promise<string> {
  markPendingWrite();
  const now = new Date().toISOString();
  const startTime = new Date(input.startTime);

  const docRef = await addDoc(collection(db, 'feedingSessions'), {
    babyId,
    userId,
    breastSide: input.breastSide,
    startTime: input.startTime,
    endTime: null,
    date: getLocalDateString(startTime),
    duration: 0,
    isActive: true,
    // Pause state
    isPaused: false,
    pausedAt: null,
    totalPausedDuration: 0,
    notes: null,
    babyMood: null,
    momMood: null,
    loggedBy: null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

// Pause a feeding session
export async function pauseFeedingSession(sessionId: string): Promise<void> {
  await updateDoc(doc(db, 'feedingSessions', sessionId), {
    isPaused: true,
    pausedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

// Resume a paused feeding session
export async function resumeFeedingSession(sessionId: string): Promise<void> {
  const docSnap = await getDoc(doc(db, 'feedingSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Feeding session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const pausedAt = session.pausedAt ? new Date(session.pausedAt) : null;
  const additionalPausedTime = pausedAt
    ? Math.floor((Date.now() - pausedAt.getTime()) / 1000)
    : 0;

  await updateDoc(doc(db, 'feedingSessions', sessionId), {
    isPaused: false,
    pausedAt: null,
    totalPausedDuration: (session.totalPausedDuration || 0) + additionalPausedTime,
    updatedAt: new Date().toISOString(),
  });
}

// End an active feeding session
export async function endFeedingSession(
  sessionId: string,
  endTime: string,
  notes?: string | null,
  babyMood?: BabyMood | null,
  momMood?: MomMood | null,
  measuredDuration?: number
): Promise<void> {
  markPendingWrite();
  const docSnap = await getDoc(doc(db, 'feedingSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Feeding session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const startTime = new Date(session.startTime);
  const end = new Date(endTime);
  const totalPausedDuration = session.totalPausedDuration || 0;
  const duration = measuredDuration ?? Math.max(0, Math.floor((end.getTime() - startTime.getTime()) / 1000) - totalPausedDuration);

  await updateDoc(doc(db, 'feedingSessions', sessionId), {
    endTime,
    duration,
    isActive: false,
    notes: notes ?? session.notes ?? null,
    babyMood: babyMood ?? session.babyMood ?? null,
    momMood: momMood ?? session.momMood ?? null,
    updatedAt: new Date().toISOString(),
  });
}

// Create a complete feeding session (manual entry)
export async function createFeedingSession(
  babyId: string,
  userId: string,
  input: CreateFeedingSessionInput
): Promise<string> {
  const startTime = new Date(input.startTime);
  const endTime = new Date(input.endTime);
  const duration = Math.floor((endTime.getTime() - startTime.getTime()) / 1000);
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'feedingSessions'), {
    ...input,
    babyId,
    userId,
    date: getLocalDateString(startTime),
    duration,
    isActive: false,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export function subscribeToFeedingSessions(
  babyId: string,
  callback: (sessions: FeedingSession[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<FeedingSession>(
    'feedingSessions',
    'babyId',
    babyId,
    'startTime',
    'desc',
    callback,
    queryLimit
  );
}

// ============ PUMP SESSIONS ============

// Start a new pump session (timer mode)
export async function startPumpSession(
  babyId: string,
  userId: string,
  input: {
    startTime: string;
    side: 'left' | 'right' | 'both';
    volumeUnit: 'oz' | 'ml';
  }
): Promise<string> {
  markPendingWrite();
  const now = new Date().toISOString();
  const startTime = new Date(input.startTime);

  const docRef = await addDoc(collection(db, 'pumpSessions'), {
    babyId,
    userId,
    side: input.side,
    startTime: input.startTime,
    endTime: null,
    date: getLocalDateString(startTime),
    duration: 0,
    volume: 0,
    volumeUnit: input.volumeUnit,
    isActive: true,
    // Pause state
    isPaused: false,
    pausedAt: null,
    totalPausedDuration: 0,
    notes: null,
    momMood: null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

// Pause a pump session
export async function pausePumpSession(sessionId: string): Promise<void> {
  await updateDoc(doc(db, 'pumpSessions', sessionId), {
    isPaused: true,
    pausedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

// Resume a paused pump session
export async function resumePumpSession(sessionId: string): Promise<void> {
  const docSnap = await getDoc(doc(db, 'pumpSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Pump session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const pausedAt = session.pausedAt ? new Date(session.pausedAt) : null;
  const additionalPausedTime = pausedAt
    ? Math.floor((Date.now() - pausedAt.getTime()) / 1000)
    : 0;

  await updateDoc(doc(db, 'pumpSessions', sessionId), {
    isPaused: false,
    pausedAt: null,
    totalPausedDuration: (session.totalPausedDuration || 0) + additionalPausedTime,
    updatedAt: new Date().toISOString(),
  });
}

// End an active pump session
export async function endPumpSession(
  sessionId: string,
  endTime: string,
  volume: number,
  volumeUnit: 'oz' | 'ml',
  notes?: string | null,
  momMood?: MomMood | null,
  measuredDuration?: number
): Promise<void> {
  const docSnap = await getDoc(doc(db, 'pumpSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Pump session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const startTime = new Date(session.startTime);
  const end = new Date(endTime);
  const totalPausedDuration = session.totalPausedDuration || 0;
  const duration = measuredDuration ?? Math.max(0, Math.floor((end.getTime() - startTime.getTime()) / 1000) - totalPausedDuration);

  await updateDoc(doc(db, 'pumpSessions', sessionId), {
    endTime,
    duration,
    volume,
    volumeUnit,
    isActive: false,
    notes: notes ?? session.notes ?? null,
    momMood: momMood ?? session.momMood ?? null,
    updatedAt: new Date().toISOString(),
  });
}

// Create a complete pump session (manual entry)
export async function createPumpSession(
  babyId: string,
  userId: string,
  input: CreatePumpSessionInput
): Promise<string> {
  const startTime = new Date(input.startTime);
  const endTime = new Date(input.endTime);
  const duration = Math.floor((endTime.getTime() - startTime.getTime()) / 1000);
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'pumpSessions'), {
    ...input,
    babyId,
    userId,
    date: getLocalDateString(startTime),
    duration,
    isActive: false,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export function subscribeToPumpSessions(
  babyId: string,
  callback: (sessions: PumpSession[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<PumpSession>(
    'pumpSessions',
    'babyId',
    babyId,
    'startTime',
    'desc',
    callback,
    queryLimit
  );
}

// ============ BOTTLE SESSIONS ============
export async function createBottleSession(
  babyId: string,
  userId: string,
  input: CreateBottleSessionInput
): Promise<string> {
  const now = new Date().toISOString();
  const timestamp = new Date(input.timestamp);

  const docRef = await addDoc(collection(db, 'bottleSessions'), {
    ...input,
    babyId,
    userId,
    date: getLocalDateString(timestamp),
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function createBottleSessionFromMilkStash(
  babyId: string,
  userId: string,
  input: CreateBottleSessionInput & { milkStashId: string }
): Promise<string> {
  markPendingWrite();

  const stashRef = doc(db, 'milkStash', input.milkStashId);
  const stashSnap = await getDoc(stashRef);
  if (!stashSnap.exists()) {
    throw new Error('Selected milk bottle was not found.');
  }

  const stash = convertTimestamps(stashSnap.data()) as MilkStash;
  if (stash.isUsed) {
    throw new Error('Selected milk bottle has already been used.');
  }
  if (stash.babyId !== babyId) {
    throw new Error('Selected milk bottle does not belong to this baby profile.');
  }

  const usedVolumeInStashUnit = convertVolume(input.volume, input.volumeUnit, stash.volumeUnit);
  const remainingVolume = stash.volume - usedVolumeInStashUnit;
  const volumeTolerance = 0.0001;

  if (remainingVolume < -volumeTolerance) {
    const availableVolume = convertVolume(stash.volume, stash.volumeUnit, input.volumeUnit);
    throw new Error(`Selected bottle only has ${availableVolume.toFixed(1)} ${input.volumeUnit} available.`);
  }

  const now = new Date().toISOString();
  const timestamp = new Date(input.timestamp);
  const bottleRef = doc(collection(db, 'bottleSessions'));
  const batch = writeBatch(db);

  batch.set(bottleRef, {
    ...input,
    babyId,
    userId,
    date: getLocalDateString(timestamp),
    createdAt: now,
    updatedAt: now,
  });

  if (remainingVolume <= volumeTolerance) {
    batch.update(stashRef, {
      volume: 0,
      isUsed: true,
      usedDate: now,
      isInUse: false,
      inUseStartDate: null,
      updatedAt: now,
    });
  } else {
    batch.update(stashRef, {
      volume: remainingVolume,
      updatedAt: now,
    });
  }

  await batch.commit();
  return bottleRef.id;
}

export function subscribeToBottleSessions(
  babyId: string,
  callback: (sessions: BottleSession[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<BottleSession>(
    'bottleSessions',
    'babyId',
    babyId,
    'timestamp',
    'desc',
    callback,
    queryLimit
  );
}

// ============ MILK STASH ============
export async function createMilkStash(
  babyId: string,
  userId: string,
  input: CreateMilkStashInput
): Promise<string> {
  markPendingWrite();
  const now = new Date().toISOString();
  const expirationDate = calculateMilkExpiration(input.pumpedDate, input.location);

  const docRef = await addDoc(collection(db, 'milkStash'), {
    ...input,
    babyId,
    userId,
    date: getLocalDateString(new Date()),
    expirationDate,
    isUsed: false,
    usedDate: null,
    isInUse: false,
    inUseStartDate: null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function migrateMilkStashToBaby(userId: string, babyId: string): Promise<void> {
  const snapshot = await getDocs(query(
    collection(db, 'milkStash'),
    where('userId', '==', userId)
  ));
  if (snapshot.empty) return;

  const now = new Date().toISOString();
  let batch = writeBatch(db);
  let pendingWrites = 0;

  const commitBatch = async () => {
    if (pendingWrites === 0) return;
    markPendingWrite();
    await batch.commit();
    batch = writeBatch(db);
    pendingWrites = 0;
  };

  for (const docSnap of snapshot.docs) {
    const data = docSnap.data() as Partial<MilkStash>;
    if (data.babyId) continue;

    batch.update(docSnap.ref, {
      babyId,
      updatedAt: now,
    });
    pendingWrites += 1;

    if (pendingWrites >= 450) {
      await commitBatch();
    }
  }

  await commitBatch();
}

export async function markMilkStashInUse(stashId: string, inUse: boolean): Promise<void> {
  await updateDoc(doc(db, 'milkStash', stashId), {
    isInUse: inUse,
    inUseStartDate: inUse ? new Date().toISOString() : null,
    updatedAt: new Date().toISOString(),
  });
}

export async function markMilkStashUsed(stashId: string): Promise<void> {
  await updateDoc(doc(db, 'milkStash', stashId), {
    isUsed: true,
    usedDate: new Date().toISOString(),
    isInUse: false,
    updatedAt: new Date().toISOString(),
  });
}

export async function updateMilkStashVolume(stashId: string, newVolume: number): Promise<void> {
  await updateDoc(doc(db, 'milkStash', stashId), {
    volume: newVolume,
    updatedAt: new Date().toISOString(),
  });
}

export async function updateMilkStashLocation(
  stashId: string,
  location: MilkStorageLocation,
  pumpedDate: string
): Promise<void> {
  await updateDoc(doc(db, 'milkStash', stashId), {
    location,
    expirationDate: calculateMilkExpiration(pumpedDate, location),
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteMilkStashEntry(stashId: string): Promise<void> {
  await deleteDoc(doc(db, 'milkStash', stashId));
}

export async function deleteMilkStashEntries(stashIds: string[]): Promise<void> {
  if (stashIds.length === 0) return;

  const batch = writeBatch(db);
  for (const stashId of stashIds) {
    batch.delete(doc(db, 'milkStash', stashId));
  }
  await batch.commit();
}

export function subscribeToMilkStash(
  babyId: string,
  callback: (stash: MilkStash[]) => void,
  legacyUserIds: string[] = []
): () => void {
  const sourceItems = new Map<string, MilkStash[]>();
  const emitMergedItems = () => {
    const merged = new Map<string, MilkStash>();

    sourceItems.forEach((items) => {
      items.forEach((item) => {
        merged.set(item.id, item);
      });
    });

    const items = Array.from(merged.values());
    items.sort((a, b) => new Date(a.expirationDate).getTime() - new Date(b.expirationDate).getTime());
    callback(items);
  };

  const unsubscribers: Array<() => void> = [];
  const babyScopedQuery = query(
    collection(db, 'milkStash'),
    where('babyId', '==', babyId),
    where('isUsed', '==', false)
  );

  unsubscribers.push(onSnapshot(babyScopedQuery, (snapshot) => {
    const items = snapshot.docs.map((docSnap) => ({
      id: docSnap.id,
      ...convertTimestamps(docSnap.data()),
    })) as MilkStash[];
    sourceItems.set('baby', items);
    emitMergedItems();
  }, (error) => {
    console.error('Error subscribing to milkStash:', error);
    sourceItems.set('baby', []);
    emitMergedItems();
  }));

  const uniqueLegacyUserIds = Array.from(new Set(legacyUserIds.filter(Boolean)));
  uniqueLegacyUserIds.forEach((legacyUserId) => {
    const legacyQuery = query(
      collection(db, 'milkStash'),
      where('userId', '==', legacyUserId),
      where('isUsed', '==', false)
    );
    const sourceKey = `legacy:${legacyUserId}`;

    unsubscribers.push(onSnapshot(legacyQuery, (snapshot) => {
      const items = snapshot.docs
        .map((docSnap) => ({
          id: docSnap.id,
          ...convertTimestamps(docSnap.data()),
        })) as MilkStash[];
      sourceItems.set(sourceKey, items.filter((item) => !item.babyId));
      emitMergedItems();
    }, (error) => {
      console.error(`Error subscribing to legacy milkStash for ${legacyUserId}:`, error);
      sourceItems.set(sourceKey, []);
      emitMergedItems();
    }));
  });

  return () => {
    unsubscribers.forEach((unsubscribe) => unsubscribe());
  };
}

// ============ SLEEP SESSIONS ============
export async function createSleepSession(
  babyId: string,
  userId: string,
  input: CreateSleepSessionInput
): Promise<string> {
  markPendingWrite();
  const now = new Date().toISOString();
  const startTime = new Date(input.startTime);

  const docRef = await addDoc(collection(db, 'sleepSessions'), {
    ...input,
    babyId,
    userId,
    date: getLocalDateString(startTime),
    duration: 0,
    endTime: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

// Create a complete sleep session (for manual entry)
export async function createCompleteSleepSession(
  babyId: string,
  userId: string,
  input: {
    startTime: string;
    endTime: string;
    type: 'nap' | 'night';
    notes?: string | null;
    babyMood?: BabyMood | null;
  }
): Promise<string> {
  const now = new Date().toISOString();
  const startTime = new Date(input.startTime);
  const endTime = new Date(input.endTime);
  const duration = Math.floor((endTime.getTime() - startTime.getTime()) / 1000);

  const docRef = await addDoc(collection(db, 'sleepSessions'), {
    babyId,
    userId,
    startTime: input.startTime,
    endTime: input.endTime,
    type: input.type,
    date: getLocalDateString(startTime),
    duration,
    isActive: false,
    notes: input.notes || null,
    babyMood: input.babyMood || null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function endSleepSession(
  sessionId: string,
  endTime: string,
  notes?: string | null,
  babyMood?: BabyMood | null,
  measuredDuration?: number
): Promise<void> {
  const docSnap = await getDoc(doc(db, 'sleepSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Sleep session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const startTime = new Date(session.startTime);
  const end = new Date(endTime);
  const duration = measuredDuration ?? Math.max(0, Math.floor((end.getTime() - startTime.getTime()) / 1000));

  await updateDoc(doc(db, 'sleepSessions', sessionId), {
    endTime,
    duration,
    isActive: false,
    notes: notes ?? session.notes ?? null,
    babyMood: babyMood ?? session.babyMood ?? null,
    updatedAt: new Date().toISOString(),
  });
}

export function subscribeToSleepSessions(
  babyId: string,
  callback: (sessions: SleepSession[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<SleepSession>(
    'sleepSessions',
    'babyId',
    babyId,
    'startTime',
    'desc',
    callback,
    queryLimit
  );
}

// ============ DIAPER CHANGES ============
export async function createDiaperChange(
  babyId: string,
  userId: string,
  input: CreateDiaperChangeInput
): Promise<string> {
  markPendingWrite();
  const now = new Date().toISOString();
  const timestamp = new Date(input.timestamp);

  const docRef = await addDoc(collection(db, 'diaperChanges'), {
    ...input,
    babyId,
    userId,
    date: getLocalDateString(timestamp),
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export function subscribeToDiaperChanges(
  babyId: string,
  callback: (changes: DiaperChange[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<DiaperChange>(
    'diaperChanges',
    'babyId',
    babyId,
    'timestamp',
    'desc',
    callback,
    queryLimit
  );
}

// ============ GROWTH ENTRIES ============
export async function createGrowthEntry(
  babyId: string,
  userId: string,
  input: CreateGrowthEntryInput
): Promise<string> {
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'growthEntries'), {
    ...input,
    babyId,
    userId,
    weight: input.weight ?? null,
    weightUnit: input.weightUnit ?? 'lbs',
    height: input.height ?? null,
    heightUnit: input.heightUnit ?? 'in',
    headCircumference: input.headCircumference ?? null,
    headCircumferenceUnit: input.headCircumferenceUnit ?? 'in',
    photoUrl: input.photoUrl ?? null,
    notes: input.notes ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export function subscribeToGrowthEntries(
  babyId: string,
  callback: (entries: GrowthEntry[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<GrowthEntry>(
    'growthEntries',
    'babyId',
    babyId,
    'date',
    'desc',
    callback,
    queryLimit
  );
}

// ============ MILESTONES ============
export async function createMilestone(
  babyId: string,
  userId: string,
  input: CreateMilestoneInput
): Promise<string> {
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'milestones'), {
    ...input,
    babyId,
    userId,
    isAchieved: !!input.achievedDate,
    achievedDate: input.achievedDate ?? null,
    photoUrl: input.photoUrl ?? null,
    notes: input.notes ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function markMilestoneAchieved(
  milestoneId: string,
  achievedDate: string
): Promise<void> {
  await updateDoc(doc(db, 'milestones', milestoneId), {
    isAchieved: true,
    achievedDate,
    updatedAt: new Date().toISOString(),
  });
}

export function subscribeToMilestones(
  babyId: string,
  callback: (milestones: Milestone[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<Milestone>(
    'milestones',
    'babyId',
    babyId,
    'createdAt',
    'desc',
    callback,
    queryLimit
  );
}

// ============ MEDICINES ============
export async function createMedicine(
  babyId: string,
  userId: string,
  input: CreateMedicineInput
): Promise<string> {
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'medicines'), {
    ...input,
    babyId,
    userId,
    hoursInterval: input.hoursInterval ?? null,
    instructions: input.instructions ?? null,
    photoUrl: input.photoUrl ?? null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function updateMedicine(medicineId: string, updates: Partial<Medicine>): Promise<void> {
  await updateDoc(doc(db, 'medicines', medicineId), {
    ...updates,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteMedicine(medicineId: string): Promise<void> {
  const logsQuery = query(
    collection(db, 'medicineLogs'),
    where('medicineId', '==', medicineId)
  );
  const logsSnapshot = await getDocs(logsQuery);
  const refsToDelete = [
    ...logsSnapshot.docs.map((docSnap) => docSnap.ref),
    doc(db, 'medicines', medicineId),
  ];

  for (let index = 0; index < refsToDelete.length; index += 450) {
    const batch = writeBatch(db);
    refsToDelete.slice(index, index + 450).forEach((ref) => {
      batch.delete(ref);
    });
    await batch.commit();
  }
}

export function subscribeToMedicines(
  babyId: string,
  callback: (medicines: Medicine[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<Medicine>(
    'medicines',
    'babyId',
    babyId,
    'createdAt',
    'desc',
    callback,
    queryLimit
  );
}

// ============ MEDICINE LOGS ============
export async function createMedicineLog(
  medicineId: string,
  babyId: string,
  userId: string,
  input: CreateMedicineLogInput
): Promise<string> {
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'medicineLogs'), {
    ...input,
    medicineId,
    babyId,
    userId,
    givenBy: input.givenBy ?? null,
    notes: input.notes ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function completeOneTimeMedicine(
  medicineId: string,
  babyId: string,
  userId: string,
  input: CreateMedicineLogInput
): Promise<string> {
  const now = new Date().toISOString();
  const logRef = doc(collection(db, 'medicineLogs'));
  const batch = writeBatch(db);

  batch.set(logRef, {
    ...input,
    medicineId,
    babyId,
    userId,
    givenBy: input.givenBy ?? null,
    notes: input.notes ?? null,
    createdAt: now,
    updatedAt: now,
  });
  batch.update(doc(db, 'medicines', medicineId), {
    isActive: false,
    updatedAt: now,
  });

  await batch.commit();
  return logRef.id;
}

// Correct an existing dose without recording another administration or changing its author.
export async function updateMedicineLogTime(log: MedicineLog, timestamp: string): Promise<void> {
  const time = Date.parse(timestamp);
  if (!Number.isFinite(time) || time > Date.now()) throw new Error('Invalid dose time');

  const ref = doc(db, 'medicineLogs', log.id);
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error('Dose no longer exists');
    const current = convertTimestamps(snapshot.data()) as MedicineLog;
    if (current.babyId !== log.babyId || current.medicineId !== log.medicineId ||
        current.timestamp !== log.timestamp) {
      throw new Error('Dose has changed since editing started');
    }
    transaction.update(ref, { timestamp, updatedAt: new Date().toISOString() });
  });
}

export function subscribeToMedicineLogs(
  medicineId: string,
  callback: (logs: MedicineLog[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<MedicineLog>(
    'medicineLogs',
    'medicineId',
    medicineId,
    'timestamp',
    'desc',
    callback,
    queryLimit
  );
}

// ============ VACCINATIONS ============
export async function createVaccination(
  babyId: string,
  userId: string,
  input: CreateVaccinationInput
): Promise<string> {
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'vaccinations'), {
    ...input,
    babyId,
    userId,
    administeredDate: input.administeredDate ?? null,
    location: input.location ?? null,
    notes: input.notes ?? null,
    reminderEnabled: input.reminderEnabled ?? true,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function markVaccinationAdministered(
  vaccinationId: string,
  administeredDate: string,
  location?: string
): Promise<void> {
  await updateDoc(doc(db, 'vaccinations', vaccinationId), {
    administeredDate,
    location: location ?? null,
    updatedAt: new Date().toISOString(),
  });
}

export function subscribeToVaccinations(
  babyId: string,
  callback: (vaccinations: Vaccination[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<Vaccination>(
    'vaccinations',
    'babyId',
    babyId,
    'scheduledDate',
    'asc',
    callback,
    queryLimit
  );
}

// ============ TEETHING EVENTS ============
export async function createTeethingEvent(
  babyId: string,
  userId: string,
  input: CreateTeethingEventInput
): Promise<string> {
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'teethingEvents'), {
    ...input,
    babyId,
    userId,
    firstSignsDate: input.firstSignsDate ?? null,
    eruptionDate: input.eruptionDate ?? null,
    symptoms: input.symptoms ?? [],
    remediesUsed: input.remediesUsed ?? null,
    notes: input.notes ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function updateTeethingEvent(
  eventId: string,
  updates: Partial<TeethingEvent>
): Promise<void> {
  await updateDoc(doc(db, 'teethingEvents', eventId), {
    ...updates,
    updatedAt: new Date().toISOString(),
  });
}

export function subscribeToTeethingEvents(
  babyId: string,
  callback: (events: TeethingEvent[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<TeethingEvent>(
    'teethingEvents',
    'babyId',
    babyId,
    'createdAt',
    'desc',
    callback,
    queryLimit
  );
}

// ============ SOLID FOODS ============
export async function createSolidFood(
  babyId: string,
  userId: string,
  input: CreateSolidFoodInput
): Promise<string> {
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'solidFoods'), {
    ...input,
    babyId,
    userId,
    timestamp: input.timestamp ?? null,
    isFirstIntroduction: input.isFirstIntroduction ?? false,
    reaction: input.reaction ?? null,
    reactionNotes: input.reactionNotes ?? null,
    liked: input.liked ?? null,
    photoUrl: input.photoUrl ?? null,
    notes: input.notes ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export function subscribeToSolidFoods(
  babyId: string,
  callback: (foods: SolidFood[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<SolidFood>(
    'solidFoods',
    'babyId',
    babyId,
    'date',
    'desc',
    callback,
    queryLimit
  );
}

export async function updateSolidFood(
  foodId: string,
  input: UpdateSolidFoodInput
): Promise<void> {
  await updateDoc(doc(db, 'solidFoods', foodId), {
    ...input,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteSolidFood(foodId: string): Promise<void> {
  await deleteDoc(doc(db, 'solidFoods', foodId));
}

// ============ DIARY ENTRIES ============
export async function createDiaryEntry(
  babyId: string,
  userId: string,
  input: CreateDiaryEntryInput
): Promise<string> {
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'diaryEntries'), {
    ...input,
    babyId,
    userId,
    title: input.title ?? null,
    notes: input.notes ?? null,
    photoUrl: input.photoUrl ?? null,
    mood: input.mood ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export function subscribeToDiaryEntries(
  babyId: string,
  callback: (entries: DiaryEntry[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<DiaryEntry>(
    'diaryEntries',
    'babyId',
    babyId,
    'date',
    'desc',
    callback,
    queryLimit
  );
}

// ============ PEDIATRICIAN NOTES ============
export async function createPediatricianNote(
  babyId: string,
  userId: string,
  input: CreatePediatricianNoteInput
): Promise<string> {
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'pediatricianNotes'), {
    ...input,
    babyId,
    userId,
    isResolved: input.isResolved ?? false,
    resolution: input.resolution ?? null,
    resolvedDate: null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function resolvePediatricianNote(
  noteId: string,
  resolution: string
): Promise<void> {
  await updateDoc(doc(db, 'pediatricianNotes', noteId), {
    isResolved: true,
    resolution,
    resolvedDate: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

export function subscribeToPediatricianNotes(
  babyId: string,
  callback: (notes: PediatricianNote[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<PediatricianNote>(
    'pediatricianNotes',
    'babyId',
    babyId,
    'date',
    'desc',
    callback,
    queryLimit
  );
}

// ============ APP SETTINGS ============
function normalizeSettings(docId: string, data: Record<string, unknown>): AppSettings {
  return {
    id: docId,
    ...DEFAULT_SETTINGS,
    ...convertTimestamps(data),
  } as AppSettings;
}

export async function getOrCreateSettings(userId: string): Promise<AppSettings> {
  const settingsQuery = query(
    collection(db, 'appSettings'),
    where('userId', '==', userId)
  );
  const snapshot = await getDocs(settingsQuery);

  if (!snapshot.empty) {
    const doc = snapshot.docs[0];
    return normalizeSettings(doc.id, doc.data());
  }

  // Create default settings
  const now = new Date().toISOString();
  const docRef = await addDoc(collection(db, 'appSettings'), {
    ...DEFAULT_SETTINGS,
    userId,
    createdAt: now,
    updatedAt: now,
  });

  return {
    id: docRef.id,
    userId,
    ...DEFAULT_SETTINGS,
    createdAt: now,
    updatedAt: now,
  };
}

export async function updateSettings(
  settingsId: string,
  input: UpdateAppSettingsInput
): Promise<void> {
  await updateDoc(doc(db, 'appSettings', settingsId), {
    ...input,
    updatedAt: new Date().toISOString(),
  });
}

export function subscribeToSettings(
  userId: string,
  callback: (settings: AppSettings | null) => void
): () => void {
  const q = query(collection(db, 'appSettings'), where('userId', '==', userId));
  return onSnapshot(q, (snapshot) => {
    if (snapshot.empty) {
      callback(null);
      return;
    }
    const docSnap = snapshot.docs[0];
    callback(normalizeSettings(docSnap.id, docSnap.data()));
  }, (error) => {
    console.error('Error subscribing to settings:', error);
    callback(null);
  });
}

// ============ UPDATE SESSION OPERATIONS ============

// Update a sleep session
export async function updateSleepSession(
  sessionId: string,
  updates: {
    startTime?: string;
    endTime?: string | null;
    type?: 'nap' | 'night';
    notes?: string | null;
    babyMood?: BabyMood | null;
  }
): Promise<void> {
  const docSnap = await getDoc(doc(db, 'sleepSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Sleep session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const startTime = updates.startTime ? new Date(updates.startTime) : new Date(session.startTime);
  const endTime = updates.endTime ? new Date(updates.endTime) : (session.endTime ? new Date(session.endTime) : null);

  const duration = endTime
    ? Math.max(0, Math.floor((endTime.getTime() - startTime.getTime()) / 1000))
    : session.duration;

  await updateDoc(doc(db, 'sleepSessions', sessionId), {
    ...updates,
    date: getLocalDateString(startTime),
    duration,
    // Mark session as inactive if endTime is provided
    ...(updates.endTime && { isActive: false }),
    updatedAt: new Date().toISOString(),
  });
}

// Update a feeding (breastfeeding) session
export async function updateFeedingSession(
  sessionId: string,
  updates: {
    startTime?: string;
    endTime?: string;
    breastSide?: 'left' | 'right';
    notes?: string | null;
    babyMood?: BabyMood | null;
    momMood?: MomMood | null;
  }
): Promise<void> {
  const docSnap = await getDoc(doc(db, 'feedingSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Feeding session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const startTime = updates.startTime ? new Date(updates.startTime) : new Date(session.startTime);
  const endTime = updates.endTime ? new Date(updates.endTime) : new Date(session.endTime);
  const duration = Math.max(0, Math.floor((endTime.getTime() - startTime.getTime()) / 1000));

  await updateDoc(doc(db, 'feedingSessions', sessionId), {
    ...updates,
    date: getLocalDateString(startTime),
    duration,
    // Mark session as inactive if endTime is provided
    ...(updates.endTime && { isActive: false }),
    updatedAt: new Date().toISOString(),
  });
}

// Update a pump session
export async function updatePumpSession(
  sessionId: string,
  updates: {
    startTime?: string;
    endTime?: string;
    side?: 'left' | 'right' | 'both';
    volume?: number;
    volumeUnit?: 'oz' | 'ml';
    notes?: string | null;
    momMood?: MomMood | null;
  }
): Promise<void> {
  const docSnap = await getDoc(doc(db, 'pumpSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Pump session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const startTime = updates.startTime ? new Date(updates.startTime) : new Date(session.startTime);
  const endTime = updates.endTime ? new Date(updates.endTime) : new Date(session.endTime);
  const duration = Math.max(0, Math.floor((endTime.getTime() - startTime.getTime()) / 1000));

  await updateDoc(doc(db, 'pumpSessions', sessionId), {
    ...updates,
    date: getLocalDateString(startTime),
    duration,
    // Mark session as inactive if endTime is provided
    ...(updates.endTime && { isActive: false }),
    updatedAt: new Date().toISOString(),
  });
}

// Update a bottle session
export async function updateBottleSession(
  sessionId: string,
  updates: {
    timestamp?: string;
    volume?: number;
    volumeUnit?: 'oz' | 'ml';
    contentType?: 'breastMilk' | 'formula' | 'mixed';
    milkStashId?: string | null;
    notes?: string | null;
    babyMood?: BabyMood | null;
  }
): Promise<void> {
  const sessionRef = doc(db, 'bottleSessions', sessionId);
  const now = new Date().toISOString();
  const volumeTolerance = 0.0001;

  await runTransaction(db, async (transaction) => {
    const sessionSnap = await transaction.get(sessionRef);
    if (!sessionSnap.exists()) {
      throw new Error(`Bottle session ${sessionId} not found`);
    }

    const currentSession = convertTimestamps(sessionSnap.data()) as BottleSession;
    const nextTimestamp = updates.timestamp ?? currentSession.timestamp;
    const nextVolume = updates.volume ?? currentSession.volume;
    const nextVolumeUnit = updates.volumeUnit ?? currentSession.volumeUnit;
    const nextContentType = updates.contentType ?? currentSession.contentType;
    const originalStashId = currentSession.milkStashId ?? null;
    const requestedStashId = Object.prototype.hasOwnProperty.call(updates, 'milkStashId')
      ? updates.milkStashId ?? null
      : originalStashId;
    const nextStashId = nextContentType === 'breastMilk' ? requestedStashId : null;
    const linkedStashIds = Array.from(new Set([originalStashId, nextStashId].filter(Boolean))) as string[];
    const stashDocs = new Map<string, { ref: ReturnType<typeof doc>; data: MilkStash }>();

    for (const stashId of linkedStashIds) {
      const stashRef = doc(db, 'milkStash', stashId);
      const stashSnap = await transaction.get(stashRef);
      if (!stashSnap.exists()) {
        throw new Error('Selected milk bottle was not found.');
      }

      const stash = convertTimestamps(stashSnap.data()) as MilkStash;
      if (stash.babyId !== currentSession.babyId) {
        throw new Error('Selected milk bottle does not belong to this baby profile.');
      }

      stashDocs.set(stashId, { ref: stashRef, data: stash });
    }

    const adjustments = new Map<string, { previousConsumedVolume: number; nextConsumedVolume: number }>();
    const getAdjustment = (stashId: string) => {
      const existing = adjustments.get(stashId);
      if (existing) return existing;
      const created = { previousConsumedVolume: 0, nextConsumedVolume: 0 };
      adjustments.set(stashId, created);
      return created;
    };

    if (originalStashId) {
      const stash = stashDocs.get(originalStashId);
      if (stash) {
        getAdjustment(originalStashId).previousConsumedVolume = convertVolume(
          currentSession.volume,
          currentSession.volumeUnit,
          stash.data.volumeUnit
        );
      }
    }

    if (nextStashId) {
      const stash = stashDocs.get(nextStashId);
      if (stash) {
        getAdjustment(nextStashId).nextConsumedVolume = convertVolume(
          nextVolume,
          nextVolumeUnit,
          stash.data.volumeUnit
        );
      }
    }

    adjustments.forEach((adjustment, stashId) => {
      const stash = stashDocs.get(stashId);
      if (!stash) return;

      const remainingVolume = calculateMilkStashRemainingVolume(
        stash.data.volume,
        adjustment.previousConsumedVolume,
        adjustment.nextConsumedVolume
      );
      if (remainingVolume < -volumeTolerance) {
        const availableVolume = stash.data.volume + adjustment.previousConsumedVolume;
        throw new Error(`Selected bottle only has ${availableVolume.toFixed(1)} ${stash.data.volumeUnit} available.`);
      }

      const nextStashVolume = remainingVolume <= volumeTolerance ? 0 : remainingVolume;
      const stashUpdate: Record<string, unknown> = {
        volume: nextStashVolume,
        updatedAt: now,
      };

      if (nextStashVolume === 0) {
        stashUpdate.isUsed = true;
        stashUpdate.usedDate = now;
        stashUpdate.isInUse = false;
        stashUpdate.inUseStartDate = null;
      } else if (stash.data.isUsed) {
        stashUpdate.isUsed = false;
        stashUpdate.usedDate = null;
      }

      transaction.update(stash.ref, stashUpdate);
    });

    const nextDate = updates.timestamp ? { date: getLocalDateString(new Date(nextTimestamp)) } : {};
    const shouldUpdateMilkStashLink =
      originalStashId !== nextStashId ||
      Object.prototype.hasOwnProperty.call(updates, 'milkStashId');

    transaction.update(sessionRef, {
      ...updates,
      ...nextDate,
      ...(shouldUpdateMilkStashLink ? { milkStashId: nextStashId } : {}),
      updatedAt: now,
    });
  });
}

// ============ DELETE SESSION OPERATIONS ============
export async function deleteSleepSession(sessionId: string): Promise<void> {
  await deleteDoc(doc(db, 'sleepSessions', sessionId));
}

export async function deleteFeedingSession(sessionId: string): Promise<void> {
  await deleteDoc(doc(db, 'feedingSessions', sessionId));
}

export async function deletePumpSession(sessionId: string): Promise<void> {
  await deleteDoc(doc(db, 'pumpSessions', sessionId));
}

export async function deleteBottleSession(sessionId: string): Promise<void> {
  const sessionRef = doc(db, 'bottleSessions', sessionId);

  await runTransaction(db, async (transaction) => {
    const sessionSnap = await transaction.get(sessionRef);
    if (!sessionSnap.exists()) return;

    const session = convertTimestamps(sessionSnap.data()) as BottleSession;
    if (session.milkStashId) {
      const stashRef = doc(db, 'milkStash', session.milkStashId);
      const stashSnap = await transaction.get(stashRef);

      if (stashSnap.exists()) {
        const stash = convertTimestamps(stashSnap.data()) as MilkStash;
        if (stash.babyId === session.babyId) {
          transaction.update(stashRef, {
            volume:
              stash.volume +
              convertVolume(session.volume, session.volumeUnit, stash.volumeUnit),
            isUsed: false,
            usedDate: null,
            updatedAt: new Date().toISOString(),
          });
        }
      }
    }

    transaction.delete(sessionRef);
  });
}

export async function deleteDiaperChange(changeId: string): Promise<void> {
  await deleteDoc(doc(db, 'diaperChanges', changeId));
}

export async function updateDiaperChange(
  changeId: string,
  updates: {
    type?: DiaperType;
    timestamp?: string;
    notes?: string | null;
    babyMood?: BabyMood | null;
  }
): Promise<void> {
  const updateData: Record<string, unknown> = {
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  if (updates.timestamp) {
    updateData.date = updates.timestamp.split('T')[0];
  }

  await updateDoc(doc(db, 'diaperChanges', changeId), updateData);
}

// ============ PLAY SESSIONS ============
export async function createPlaySession(
  babyId: string,
  userId: string,
  input: { type: PlayType; startTime: string; notes?: string | null; babyMood?: BabyMood | null }
): Promise<string> {
  markPendingWrite();
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'playSessions'), {
    ...input,
    babyId,
    userId,
    duration: 0,
    endTime: null,
    isActive: true,
    notes: input.notes || null,
    babyMood: input.babyMood || null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function createCompletePlaySession(
  babyId: string,
  userId: string,
  input: {
    startTime: string;
    endTime: string;
    type: PlayType;
    notes?: string | null;
    babyMood?: BabyMood | null;
  }
): Promise<string> {
  const now = new Date().toISOString();
  const startTime = new Date(input.startTime);
  const endTime = new Date(input.endTime);
  const duration = Math.floor((endTime.getTime() - startTime.getTime()) / 1000);

  const docRef = await addDoc(collection(db, 'playSessions'), {
    babyId,
    userId,
    startTime: input.startTime,
    endTime: input.endTime,
    type: input.type,
    duration,
    isActive: false,
    notes: input.notes || null,
    babyMood: input.babyMood || null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function endPlaySession(
  sessionId: string,
  endTime: string,
  notes?: string | null,
  babyMood?: BabyMood | null
): Promise<void> {
  const docSnap = await getDoc(doc(db, 'playSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Play session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const startTime = new Date(session.startTime);
  const end = new Date(endTime);
  const duration = Math.max(0, Math.floor((end.getTime() - startTime.getTime()) / 1000));

  await updateDoc(doc(db, 'playSessions', sessionId), {
    endTime,
    duration,
    isActive: false,
    notes: notes ?? session.notes ?? null,
    babyMood: babyMood ?? session.babyMood ?? null,
    updatedAt: new Date().toISOString(),
  });
}

export function subscribeToPlaySessions(
  babyId: string,
  callback: (sessions: PlaySession[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<PlaySession>(
    'playSessions',
    'babyId',
    babyId,
    'startTime',
    'desc',
    callback,
    queryLimit
  );
}

export async function deletePlaySession(sessionId: string): Promise<void> {
  await deleteDoc(doc(db, 'playSessions', sessionId));
}

export async function updatePlaySession(
  sessionId: string,
  updates: {
    startTime?: string;
    endTime?: string | null;
    type?: PlayType;
    notes?: string | null;
    babyMood?: BabyMood | null;
  }
): Promise<void> {
  const docSnap = await getDoc(doc(db, 'playSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Play session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const startTime = updates.startTime ? new Date(updates.startTime) : new Date(session.startTime);
  const endTime = updates.endTime ? new Date(updates.endTime) : (session.endTime ? new Date(session.endTime) : null);

  const duration = endTime
    ? Math.max(0, Math.floor((endTime.getTime() - startTime.getTime()) / 1000))
    : session.duration;

  await updateDoc(doc(db, 'playSessions', sessionId), {
    ...updates,
    duration,
    updatedAt: new Date().toISOString(),
  });
}

// ============ WALK SESSIONS ============
export async function createWalkSession(
  babyId: string,
  userId: string,
  input: { startTime: string; notes?: string | null; babyMood?: BabyMood | null }
): Promise<string> {
  const now = new Date().toISOString();

  const docRef = await addDoc(collection(db, 'walkSessions'), {
    ...input,
    babyId,
    userId,
    duration: 0,
    endTime: null,
    isActive: true,
    notes: input.notes || null,
    babyMood: input.babyMood || null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function createCompleteWalkSession(
  babyId: string,
  userId: string,
  input: {
    startTime: string;
    endTime: string;
    notes?: string | null;
    babyMood?: BabyMood | null;
  }
): Promise<string> {
  const now = new Date().toISOString();
  const startTime = new Date(input.startTime);
  const endTime = new Date(input.endTime);
  const duration = Math.floor((endTime.getTime() - startTime.getTime()) / 1000);

  const docRef = await addDoc(collection(db, 'walkSessions'), {
    babyId,
    userId,
    startTime: input.startTime,
    endTime: input.endTime,
    duration,
    isActive: false,
    notes: input.notes || null,
    babyMood: input.babyMood || null,
    createdAt: now,
    updatedAt: now,
  });
  return docRef.id;
}

export async function endWalkSession(
  sessionId: string,
  endTime: string,
  notes?: string | null,
  babyMood?: BabyMood | null
): Promise<void> {
  const docSnap = await getDoc(doc(db, 'walkSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Walk session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const startTime = new Date(session.startTime);
  const end = new Date(endTime);
  const duration = Math.max(0, Math.floor((end.getTime() - startTime.getTime()) / 1000));

  await updateDoc(doc(db, 'walkSessions', sessionId), {
    endTime,
    duration,
    isActive: false,
    notes: notes ?? session.notes ?? null,
    babyMood: babyMood ?? session.babyMood ?? null,
    updatedAt: new Date().toISOString(),
  });
}

export function subscribeToWalkSessions(
  babyId: string,
  callback: (sessions: WalkSession[]) => void,
  queryLimit = DEFAULT_QUERY_LIMIT
): () => void {
  return subscribeToCollection<WalkSession>(
    'walkSessions',
    'babyId',
    babyId,
    'startTime',
    'desc',
    callback,
    queryLimit
  );
}

export async function deleteWalkSession(sessionId: string): Promise<void> {
  await deleteDoc(doc(db, 'walkSessions', sessionId));
}

export async function updateWalkSession(
  sessionId: string,
  updates: {
    startTime?: string;
    endTime?: string | null;
    notes?: string | null;
    babyMood?: BabyMood | null;
  }
): Promise<void> {
  const docSnap = await getDoc(doc(db, 'walkSessions', sessionId));
  if (!docSnap.exists()) {
    throw new Error(`Walk session ${sessionId} not found`);
  }

  const session = convertTimestamps(docSnap.data());
  const startTime = updates.startTime ? new Date(updates.startTime) : new Date(session.startTime);
  const endTime = updates.endTime ? new Date(updates.endTime) : (session.endTime ? new Date(session.endTime) : null);

  const duration = endTime
    ? Math.max(0, Math.floor((endTime.getTime() - startTime.getTime()) / 1000))
    : session.duration;

  await updateDoc(doc(db, 'walkSessions', sessionId), {
    ...updates,
    duration,
    updatedAt: new Date().toISOString(),
  });
}

// ============ GENERIC DELETE OPERATION ============
export async function deleteDocument(collectionPath: string, docId: string): Promise<void> {
  await deleteDoc(doc(db, collectionPath, docId));
}
