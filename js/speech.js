/**
 * Thin wrapper over the Web Speech API.
 *
 * The two mobile browsers behave very differently: Chrome on Android honours
 * `continuous` and will run for minutes, while Safari on iOS stops after every
 * utterance. So the listener treats every `end` as normal and simply starts
 * again until the player turns it off.
 */

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export function isSupported() {
  return Boolean(SpeechRecognition);
}

/** Errors that mean "there is no point trying again". */
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture']);

const MESSAGES = {
  'not-allowed': 'Microphone access was blocked. Allow it in your browser settings and try again.',
  'service-not-allowed': 'This browser refused to start speech recognition.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs a network connection.',
};

export class Listener {
  /**
   * @param {object} handlers
   * @param {(text:string) => void} [handlers.onInterim] partial transcript, for display
   * @param {(text:string) => void} [handlers.onFinal]   settled transcript, for parsing
   * @param {(listening:boolean) => void} [handlers.onState]
   * @param {(message:string) => void} [handlers.onError]
   */
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.recognition = null;
    this.wantListening = false;
    this.restartTimer = null;
    this.failuresInARow = 0;
  }

  get listening() {
    return this.wantListening;
  }

  start() {
    if (!SpeechRecognition) {
      this.handlers.onError?.('This browser can\'t listen for speech. You can still tap numbers in.');
      return false;
    }
    if (this.wantListening) return true;

    this.wantListening = true;
    this.failuresInARow = 0;
    this.#spinUp();
    this.handlers.onState?.(true);
    return true;
  }

  stop() {
    this.wantListening = false;
    clearTimeout(this.restartTimer);
    this.restartTimer = null;

    if (this.recognition) {
      try { this.recognition.stop(); } catch { /* already stopped */ }
      try { this.recognition.abort(); } catch { /* not running */ }
      this.recognition = null;
    }
    this.handlers.onState?.(false);
  }

  #spinUp() {
    const recognition = new SpeechRecognition();
    recognition.lang = navigator.language || 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      this.failuresInARow = 0;
      let interim = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript || '';
        if (result.isFinal) this.handlers.onFinal?.(text);
        else interim += text;
      }

      if (interim.trim()) this.handlers.onInterim?.(interim.trim());
    };

    recognition.onerror = (event) => {
      const code = event.error;

      // Silence isn't a failure; the restart on `end` handles it.
      if (code === 'no-speech' || code === 'aborted') return;

      this.failuresInARow++;
      if (FATAL.has(code)) {
        this.handlers.onError?.(MESSAGES[code] || `Speech recognition stopped: ${code}.`);
        this.stop();
        return;
      }
      if (this.failuresInARow >= 5) {
        this.handlers.onError?.(MESSAGES[code] || 'Speech recognition keeps failing. Tap numbers in instead.');
        this.stop();
        return;
      }
      this.handlers.onError?.(MESSAGES[code] || `Hiccup: ${code}. Still listening.`);
    };

    recognition.onend = () => {
      if (!this.wantListening) return;
      // Back off a little when restarts fail immediately, so a broken mic
      // doesn't spin the CPU.
      const delay = Math.min(200 * 2 ** this.failuresInARow, 4000);
      this.restartTimer = setTimeout(() => {
        if (this.wantListening) this.#spinUp();
      }, delay);
    };

    try {
      recognition.start();
      this.recognition = recognition;
    } catch {
      // start() throws if the previous instance hasn't fully released the mic.
      this.failuresInARow++;
      this.restartTimer = setTimeout(() => {
        if (this.wantListening) this.#spinUp();
      }, 400);
    }
  }
}
