export type BrowserNotificationPermission =
  | "granted"
  | "denied"
  | "default"
  | "unsupported";

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export function playNotificationChime(outcome: "Completed" | "Failed") {
  if (typeof window === "undefined") return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes =
      outcome === "Completed" ? [523.25, 659.25, 783.99] : [329.63, 246.94];

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = outcome === "Completed" ? "sine" : "triangle";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);

      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.24);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.26);
    });

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 800);
  } catch {
    // Ignore autoplay restriction if user hasn't interacted yet
  }
}

export function sendBrowserJobNotification(params: {
  title: string;
  body: string;
  tag: string;
  onClick?: () => void;
}) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  try {
    const notification = new Notification(params.title, {
      body: params.body,
      tag: params.tag,
      requireInteraction: false,
    });
    notification.onclick = () => {
      try {
        window.focus();
        params.onClick?.();
        notification.close();
      } catch {
        // Ignore focus errors in restricted frames
      }
    };
  } catch {
    // Some embedded contexts restrict Notification constructor
  }
}

const DEFAULT_DOCUMENT_TITLE = "AI VIDEO TRANSLATOR PRO";

export function setBackgroundTabAlertTitle(
  projectTitle: string,
  status: "Completed" | "Failed"
) {
  if (typeof document === "undefined") return;
  if (!document.hidden) return;
  const prefix = status === "Completed" ? "✓ Completed" : "✕ Failed";
  document.title = `${prefix}: ${projectTitle} — AI VIDEO TRANSLATOR PRO`;
}

export function restoreDocumentTitle() {
  if (typeof document === "undefined") return;
  if (document.title !== DEFAULT_DOCUMENT_TITLE) {
    document.title = DEFAULT_DOCUMENT_TITLE;
  }
}
