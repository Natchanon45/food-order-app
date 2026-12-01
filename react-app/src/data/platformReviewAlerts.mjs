// Only new, signed, pending manual-review inbox IDs can trigger alerts.
// Opening the page never replays old requests. Incomplete-source fetches
// cannot create false "new request" notifications when a source recovers.
export function createReviewArrivalTracker() {
  let initialized = false;
  const seen = new Set();
  return {
    observe(inbox) {
      if (inbox?.partial || !Array.isArray(inbox?.items)) return [];
      const items = inbox.items.filter(item => ["wallet", "platform", "daily"].includes(item?.kind) &&
        /^[A-Za-z0-9_-]{1,128}$/.test(String(item?.id || "")) &&
        String(item?.key || "") === item.kind + ":" + item.id &&
        /^\/admin\/tenants\?/.test(String(item.href || "")));
      const arrivals = initialized ? items.filter(item => !seen.has(item.key)) : [];
      for (const item of items) seen.add(item.key);
      initialized = true;
      return arrivals.slice(0, 5);
    },
    get initialized() { return initialized; },
  };
}

// An original 2-tone message-like chime (not a recording). Browsers require
// a user gesture before AudioContext can be resumed or audible.
export function createReviewMessageChime(scope = globalThis) {
  let ctx = null;
  let armed = false;
  return {
    async arm() {
      const Audio = scope?.AudioContext || scope?.webkitAudioContext;
      if (!Audio) return false;
      try {
        if (!ctx || ctx.state === "closed") ctx = new Audio();
        if (ctx.state === "suspended") await ctx.resume();
        armed = ctx.state === "running";
      } catch { armed = false; }
      return armed;
    },
    play() {
      if (!armed || ctx?.state !== "running") return false;
      try {
        const t = ctx.currentTime + .015;
        for (const [pitch, offset, duration] of [[783.99, 0, .17], [1046.5, .18, .22]]) {
          const oscillator = ctx.createOscillator();
          const gain = ctx.createGain();
          oscillator.type = "sine";
          oscillator.frequency.setValueAtTime(pitch, t + offset);
          gain.gain.setValueAtTime(.0001, t + offset);
          gain.gain.exponentialRampToValueAtTime(.14, t + offset + .025);
          gain.gain.exponentialRampToValueAtTime(.0001, t + offset + duration);
          oscillator.connect(gain);
          gain.connect(ctx.destination);
          oscillator.start(t + offset);
          oscillator.stop(t + offset + duration + .02);
        }
        return true;
      } catch { return false; }
    },
    get armed() { return armed; },
  };
}

export function createStripeWalletArrivalTracker() {
  let initialized = false;
  const seen = new Set();
  return {
    observe(items) {
      if (!Array.isArray(items)) return [];
      const valid = items.filter(item =>
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(item?.paymentId || "") &&
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(item?.referenceId || "") &&
        Number.isSafeInteger(item?.amountSatang) && item.amountSatang > 0);
      const fresh = initialized ? valid.filter(item => !seen.has(item.paymentId)) : [];
      for (const item of valid) seen.add(item.paymentId);
      initialized = true;
      return fresh.slice(0, 5);
    },
    get initialized() { return initialized; },
  };
}
