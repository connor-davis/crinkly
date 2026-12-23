import { records, act, seedClub } from "./fixtures.js";
seedClub();
const observers = new Set(),
  grants = new Set();
export function notify() {
  for (const fn of [...observers]) fn();
}
const app = { options: { projectId: "offline" }, name: "preview" };
export const initializeApp = () => app,
  getFirestore = () => ({}),
  browserSessionPersistence = {},
  browserPopupRedirectResolver = {};
export const connectFirestoreEmulator = () => {},
  connectAuthEmulator = () => {},
  enableNetwork = () => {},
  disableNetwork = () => {};
export const auth = { app, currentUser: null };
export const initializeAuth = () => auth;
export function switchRole(role) {
  const uid = "demo-" + role,
    info = records["members/" + uid];
  auth.currentUser =
    role === "guest"
      ? null
      : { uid, email: info.email, displayName: info.name, emailVerified: true };
  for (const fn of grants) fn(auth.currentUser);
}
export function onAuthStateChanged(a, f) {
  grants.add(f);
  f(a.currentUser);
  return () => grants.delete(f);
}
export const signOut = async () => {
  switchRole("guest");
  window.showRole("guest");
};
export class GoogleAuthProvider {
  setCustomParameters() {}
}
export const signInWithPopup = async () => {
  switchRole("player");
  window.showRole("player");
  return { user: auth.currentUser };
};
export const signInWithEmailAndPassword = signInWithPopup,
  deleteUser = signOut,
  reauthenticateWithPopup = signInWithPopup;
export class Timestamp {
  constructor(n) {
    this.millis = n;
  }
  toMillis() {
    return this.millis;
  }
  toDate() {
    return new Date(this.millis);
  }
  static fromMillis(n) {
    return new Timestamp(n);
  }
  static now() {
    return new Timestamp(Date.now());
  }
}
records["registrationWindows/practice"] = {
  monday: "2027-02-15",
  open: true,
  close: Timestamp.fromMillis(Date.now() + 86400000),
};
Object.entries(records)
  .filter(([k]) => k.includes("/audit/"))
  .forEach(
    ([, v], i) => (v.at = Timestamp.fromMillis(Date.now() - i * 300000)),
  );
export const serverTimestamp = () => Timestamp.now();
export const doc = (db, ...parts) => ({ path: parts.join("/") }),
  collection = (db, ...parts) => ({ ...doc(db, ...parts), list: true });
export const documentId = () => "__id__";
export const where = (field, op, value) => (row, id) =>
  field === "__id__"
    ? id === value
    : op === "in"
      ? value.includes(row[field])
      : row[field] === value;
export const query = (ref, ...filters) => ({
    ...ref,
    filters: filters.filter((x) => typeof x === "function"),
  }),
  limit = () => null,
  orderBy = () => null;
const metadata = { fromCache: false, hasPendingWrites: false };
export let blankView = false;
export function setBlank(value) {
  blankView = value;
  notify();
}
function read(ref) {
  const { path, list, filters = [] } = ref;
  if (list) {
    const docs = Object.keys(records)
      .filter(
        (k) =>
          k.startsWith(path + "/") &&
          !k.slice(path.length + 1).includes("/") &&
          filters.every((f) => f(records[k], k.split("/").at(-1))) &&
          !(blankView && path === "publicCompetitions"),
      )
      .map((path) => read({ path }));
    return {
      metadata,
      docs,
      size: docs.length,
      empty: !docs.length,
      forEach: (cb) => docs.forEach(cb),
    };
  }
  const data = records[path];
  return {
    id: path.split("/").pop(),
    ref,
    metadata,
    exists: () => !!data,
    get: (key) => data?.[key],
    data: () => data,
  };
}
export function onSnapshot(ref, ...args) {
  const cb = args.find((a) => typeof a === "function");
  let previous = new Map();
  const fn = () => {
    const snapshot = read(ref);
    if (ref.list) {
      const next = new Map(snapshot.docs.map((doc) => [doc.id, doc]));
      const changes = [];
      for (const [id, doc] of previous)
        if (!next.has(id)) changes.push({ type: "removed", doc });
      for (const [id, doc] of next)
        if (previous.get(id)?.data() !== doc.data())
          changes.push({ type: previous.has(id) ? "modified" : "added", doc });
      previous = next;
      snapshot.docChanges = () => changes;
    }
    cb(snapshot);
  };
  observers.add(fn);
  fn();
  return () => observers.delete(fn);
}
export const getDoc = async (ref) => read(ref),
  getDocs = getDoc;
export const setDoc = async (ref, data) => {
  records[ref.path] = data;
  notify();
};
export const updateDoc = async (ref, data) =>
  setDoc(ref, { ...records[ref.path], ...data });
export const runTransaction = async (_, fn) =>
  fn({ get: getDoc, set: setDoc, update: updateDoc });
export async function call(path, body) {
  const user = auth.currentUser?.uid;
  if (path === "profile") Object.assign(records["members/" + user], body);
  if (path === "setup") records["publicCompetitions/installation"].ready = true;
  const result = path === "act" ? act(user, body) : {};
  if (body?.action?.kind === "create") blankView = false;
  notify();
  return result;
}
