// ====================================================================
// AUDIO MANAGER — Web Audio API synthesizer for game sounds
// ====================================================================

class AudioManager {
    constructor() { this.ctx = null; }

    init() {
        if (this.ctx) return;
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    }

    _tone(freq, dur, type, vol, freqEnd) {
        if (!this.ctx) return;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.connect(g); g.connect(this.ctx.destination);
        o.type = type;
        o.frequency.setValueAtTime(freq, this.ctx.currentTime);
        if (freqEnd) o.frequency.linearRampToValueAtTime(freqEnd, this.ctx.currentTime + dur);
        g.gain.setValueAtTime(vol, this.ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
        o.start(); o.stop(this.ctx.currentTime + dur);
    }

    collect() {
        this._tone(880, 0.12, 'sine', 0.25);
        setTimeout(() => this._tone(1320, 0.15, 'sine', 0.2), 70);
    }

    flip() { this._tone(250, 0.18, 'sawtooth', 0.12, 500); }

    hit() {
        this._tone(90, 0.25, 'square', 0.18);
        this._tone(60, 0.3, 'sawtooth', 0.1);
    }

    complete() {
        [523, 659, 784, 1047].forEach((f, i) =>
            setTimeout(() => this._tone(f, 0.35, 'sine', 0.18), i * 110)
        );
    }

    portalHum() { this._tone(220, 0.5, 'sine', 0.05); }
}

// Singleton
const audio = new AudioManager();
