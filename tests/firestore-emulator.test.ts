/**
 * Run only against the local Firestore emulator (see docs/launch-readiness.md).
 * Uses the Firebase SDK's emulator-only mock tokens, never live user accounts.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  collection, connectFirestoreEmulator, doc, getDocFromServer, getDocsFromServer,
  getFirestore, query, serverTimestamp, setDoc, updateDoc, where, writeBatch,
  type Firestore,
} from 'firebase/firestore';

const projectId = 'demo-menuqr';
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is required. Never run these tests against production.');
const endpoint = new URL('http://' + host);
if (!['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) {
  throw new Error('Only a local emulator is allowed.');
}
const apps: FirebaseApp[] = [];
const unique = () => randomUUID().replaceAll('-', '');

function client(uid?: string, email = 'owner@example.test', verified = true): Firestore {
  const app = initializeApp({ projectId }, 'test-' + unique());
  apps.push(app);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, endpoint.hostname, Number(endpoint.port), uid ? {
    mockUserToken: { sub: uid, email, email_verified: verified },
  } : {});
  return db;
}

after(async () => {
  await Promise.all(apps.map((app) => deleteApp(app)));
});

async function denied(promise: Promise<unknown>) {
  await assert.rejects(promise, (error: unknown) => {
    const code = (error as { code?: string })?.code;
    return typeof code === 'string' && code.endsWith('permission-denied');
  });
}

async function createRestaurant(db: Firestore, ownerId: string) {
  const id = 'rest_' + unique();
  const restaurant = doc(db, 'restaurants', id);
  await setDoc(restaurant, {
    id, ownerId, name: 'Emulator Cafe', slug: id.replaceAll('_', '-'),
    restaurantType: 'cafe', description: '', logoUrl: '', coverUrl: '',
    city: 'Delhi', address: '', phone: '', email: '', openingHours: '',
    whatsappNumber: '', promoBanner: '', currency: 'INR', theme: '#FF9F43',
    isPublished: false, isSuspended: false, plan: 'free',
    subscriptionStatus: 'active', subscriptionExpiresAt: '',
    dishCount: 0, categoryCount: 0, onboardingStep: 2,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  return id;
}

test('published children are public only while the parent restaurant is public', async () => {
  const ownerId = 'owner_' + unique();
  const owner = client(ownerId);
  const visitor = client();
  const stranger = client('stranger_' + unique());
  const admin = client('admin_' + unique(), 'raghavanvermaa@gmail.com');
  const id = await createRestaurant(owner, ownerId);
  const categoryId = 'cat_1';
  await setDoc(doc(owner, 'restaurants', id, 'categories', categoryId), {
    id: categoryId, restaurantId: id, ownerId, name: 'Coffee', sortOrder: 0,
    isActive: true, isPublished: true,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  const batch = writeBatch(owner);
  batch.set(doc(owner, 'restaurants', id, 'menu_items', 'dish_1'), {
    id: 'dish_1', restaurantId: id, ownerId, categoryId, name: 'Latte',
    description: '', price: 150, imageUrl: '', foodType: 'veg',
    isAvailable: true, isFeatured: false, isPublished: true, sortOrder: 0,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  batch.update(doc(owner, 'restaurants', id), { dishCount: 1, updatedAt: serverTimestamp() });
  await batch.commit();

  const checks = [
    { name: 'categories', id: categoryId },
    { name: 'menu_items', id: 'dish_1' },
  ];
  for (const child of checks) {
    await denied(getDocFromServer(doc(visitor, 'restaurants', id, child.name, child.id)));
    await denied(getDocsFromServer(query(collection(visitor, 'restaurants', id, child.name), where('isPublished', '==', true))));
    await denied(getDocFromServer(doc(stranger, 'restaurants', id, child.name, child.id)));
    assert.equal((await getDocFromServer(doc(owner, 'restaurants', id, child.name, child.id))).exists(), true);
  }

  await updateDoc(doc(owner, 'restaurants', id), { isPublished: true, updatedAt: serverTimestamp() });
  for (const child of checks) {
    assert.equal((await getDocFromServer(doc(visitor, 'restaurants', id, child.name, child.id))).exists(), true);
    assert.equal((await getDocsFromServer(query(collection(visitor, 'restaurants', id, child.name), where('isPublished', '==', true)))).size, 1);
  }

  await updateDoc(doc(admin, 'restaurants', id), { isSuspended: true, updatedAt: serverTimestamp() });
  for (const child of checks) {
    await denied(getDocFromServer(doc(visitor, 'restaurants', id, child.name, child.id)));
    await denied(getDocsFromServer(query(collection(visitor, 'restaurants', id, child.name), where('isPublished', '==', true))));
    assert.equal((await getDocFromServer(doc(owner, 'restaurants', id, child.name, child.id))).exists(), true);
  }
});

test('a verified owner must redeem a premium pass atomically, and it cannot be reused', async () => {
  const ownerId = 'owner_' + unique();
  const adminId = 'admin_' + unique();
  const owner = client(ownerId);
  const unverifiedOwner = client(ownerId, 'owner@example.test', false);
  const admin = client(adminId, 'raghavanvermaa@gmail.com');
  const id = await createRestaurant(owner, ownerId);
  const secondId = await createRestaurant(owner, ownerId);
  const passId = 'MQR-PRO-' + unique();
  const expiresAt = '2099-12-31';
  await setDoc(doc(admin, 'premium_passes', passId), {
    id: passId, tier: 'pro', assignedEmail: 'owner@example.test',
    status: 'active', redeemedByUid: '', redeemedRestaurantId: '',
    expiresAt, notes: '', createdByUid: adminId, createdAt: serverTimestamp(),
  });

  const upgrade = () => ({
    plan: 'pro', subscriptionStatus: 'active', subscriptionExpiresAt: expiresAt,
    premiumPassId: passId, updatedAt: serverTimestamp(),
  });
  const redeem = (restaurantId: string) => ({
    status: 'redeemed', redeemedByUid: ownerId, redeemedRestaurantId: restaurantId,
    redeemedAt: serverTimestamp(),
  });
  function atomic(db: Firestore, restaurantId: string, passRestaurantId: string) {
    const batch = writeBatch(db);
    batch.update(doc(db, 'restaurants', restaurantId), upgrade());
    batch.update(doc(db, 'premium_passes', passId), redeem(passRestaurantId));
    return batch.commit();
  }

  await denied(updateDoc(doc(owner, 'restaurants', id), upgrade()));
  await denied(updateDoc(doc(owner, 'premium_passes', passId), redeem(id)));
  await denied(atomic(owner, id, secondId));
  await denied(atomic(unverifiedOwner, id, id));
  await atomic(owner, id, id);

  assert.equal((await getDocFromServer(doc(owner, 'restaurants', id))).data()?.plan, 'pro');
  assert.equal((await getDocFromServer(doc(owner, 'premium_passes', passId))).data()?.status, 'redeemed');
  await denied(atomic(owner, secondId, secondId));
  assert.equal((await getDocFromServer(doc(owner, 'restaurants', secondId))).data()?.plan, 'free');
});
