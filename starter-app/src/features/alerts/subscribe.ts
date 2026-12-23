// The shared "turn on notifications" step: asks permission, subscribes this device and saves it.
import { db } from "../../app/firebase";
import { Timestamp, doc, getDoc, setDoc } from "../../app/data";
import { subscriptionPath } from "../../app/paths";
import { keyBytes, mergeDevices } from "../../domain/push";

// The public push key, set when the app is built. Without it the button explains that alerts are not ready.
const publicKey = import.meta.env.VITE_PUSH_PUBLIC_KEY as string | undefined;

// Asks the browser for permission, subscribes this device and saves it. Returns what to tell the person.
export async function allow(uid: string) {
  if (!publicKey) return "Notifications are not set up yet.";
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  )
    return "This browser cannot show notifications. On iPhone, add the app to your Home Screen first (iOS 16.4 or later), then open it from there.";
  const permission = canAsk()
    ? await Notification.requestPermission()
    : Notification.permission;
  if (permission === "default")
    return "Notifications are optional. You can turn them on later in Alerts.";
  if (permission !== "granted")
    return "Notifications are blocked. Turn them on for this site in your browser or phone settings, then try again.";
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration)
    return "The app is still starting. Reload the page and try again.";
  const sub =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  const { endpoint, keys } = sub.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth)
    return "This device did not give a usable address. Try again.";
  const ref = doc(db, subscriptionPath(uid));
  const saved = (await getDoc(ref)).get("endpoints") ?? [];
  await setDoc(ref, {
    endpoints: mergeDevices(saved, {
      endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
      createdAt: Timestamp.now(),
    }),
  });
  return "Notifications are on for this device.";
}

// True on an iPhone or iPad. These only allow notifications once the app is on the Home Screen.
export const onApple = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// True when the app was opened from the Home Screen or as an installed app.
export const installedApp = () =>
  matchMedia("(display-mode: standalone)").matches ||
  !!(navigator as Navigator & { standalone?: boolean }).standalone;

// True when the browser has not been asked yet and could be asked now.
export const canAsk = () =>
  !!publicKey &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window &&
  Notification.permission === "default" &&
  !(onApple() && !installedApp());

// A dismissal applies to both the reminder and the automatic entry prompt.
const dismissedKey = "crinkly.notifyBanner.dismissedAt";
export function dismissReminder() {
  try {
    localStorage.setItem(dismissedKey, String(Date.now()));
  } catch {
    // Some browsers disable storage.
  }
}

export function recentlyDismissed() {
  try {
    const saved = localStorage.getItem(dismissedKey);
    return (
      saved !== null && Date.now() - Number(saved) < 7 * 24 * 60 * 60 * 1000
    );
  } catch {
    return false;
  }
}
