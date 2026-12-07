// Delivers dashboard state to widgets.
// GitHub Pages has no backend, so state goes through ntfy.sh (public pub/sub with CORS)
// and, for a widget in the same browser, through BroadcastChannel instantly.
(() => {
  const DEFAULT_RELAY = 'https://ntfy.sh';
  const LIMIT = 3800;

  const b64 = {
    enc: (bytes) => { let s = ''; bytes.forEach((b) => { s += String.fromCharCode(b); }); return btoa(s); },
    dec: (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0)),
  };

  async function pipe(bytes, stream) {
    const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
    return new Uint8Array(await out.arrayBuffer());
  }

  async function pack(text) {
    if (text.length < LIMIT || typeof CompressionStream === 'undefined') return text;
    return 'z:' + b64.enc(await pipe(new TextEncoder().encode(text), new CompressionStream('gzip')));
  }

  async function unpack(text) {
    if (!text.startsWith('z:')) return text;
    return new TextDecoder().decode(await pipe(b64.dec(text.slice(2)), new DecompressionStream('gzip')));
  }

  class Relay {
    constructor(roomId, base) {
      this.base = (base || DEFAULT_RELAY).replace(/\/+$/, '');
      this.topic = 'tk-roulette-' + roomId;
      this.channel = 'BroadcastChannel' in window ? new BroadcastChannel(this.topic) : null;
    }

    async publish(text) {
      if (this.channel) this.channel.postMessage(text);
      const body = await pack(text);
      const res = await fetch(`${this.base}/${this.topic}`, { method: 'POST', body });
      if (!res.ok) throw new Error('relay ' + res.status);
    }

    // onText(text, { live }) — live=false for messages replayed right after connecting
    subscribe(onText, onStatus = () => {}) {
      if (this.channel) this.channel.onmessage = (e) => onText(e.data, { live: true });
      let openedAt = 0;
      const es = new EventSource(`${this.base}/${this.topic}/sse?since=all`);
      es.onopen = () => { openedAt = Date.now(); onStatus(true); };
      es.onerror = () => onStatus(false);
      es.onmessage = async (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.event && msg.event !== 'message') return;
        if (typeof msg.message !== 'string') return;
        try { onText(await unpack(msg.message), { live: Date.now() - openedAt > 1500 }); } catch { /* foreign/garbled message */ }
      };
      return () => es.close();
    }
  }

  Relay.DEFAULT = DEFAULT_RELAY;
  window.Relay = Relay;
})();
