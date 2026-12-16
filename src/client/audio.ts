// 全部用 WebAudio 即時合成的音效與配樂，沒有外部音檔。
import type { WeaponId } from '../config';
import type { GameEvent } from '../sim/types';

type Track = 'menu' | 'match' | null;

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

interface Song {
  bpm: number;
  chords: { root: number; minor: boolean }[]; // 每個和弦 2 小節
  melody: (number | null)[]; // 每格 16 分音符，相對 MIDI 音高；長度 = 和弦數 × 32
  drums: boolean;
  bassOctave: number;
  arpOctave: number;
}

// 對局：F 大調，輕快
const MATCH_SONG: Song = {
  bpm: 126,
  chords: [
    { root: 53, minor: false },
    { root: 50, minor: true },
    { root: 46, minor: false },
    { root: 48, minor: false },
  ],
  // prettier-ignore
  melody: [
    77, null, 76, null, 72, null, 69, null, 72, null, null, 74, 72, null, 69, null,
    65, null, 67, null, 69, null, 72, null, 74, null, 72, null, 69, null, null, null,
    74, null, 72, null, 69, null, 65, null, 69, null, null, 72, 69, null, 65, null,
    62, null, 65, null, 69, null, 72, null, 74, null, null, null, 72, null, null, null,
    70, null, 69, null, 65, null, 62, null, 65, null, null, 67, 65, null, 62, null,
    58, null, 62, null, 65, null, 69, null, 70, null, 69, null, 65, null, null, null,
    72, null, 74, null, 76, null, 79, null, 77, null, 76, null, 74, null, 72, null,
    67, null, 69, null, 70, null, 72, null, 76, null, null, null, 72, null, null, null,
  ],
  drums: true,
  bassOctave: -12,
  arpOctave: 12,
};

// 選單／大廳：C 大調，悠閒
const MENU_SONG: Song = {
  bpm: 88,
  chords: [
    { root: 48, minor: false },
    { root: 45, minor: true },
    { root: 41, minor: false },
    { root: 43, minor: false },
  ],
  // prettier-ignore
  melody: [
    76, null, null, null, 79, null, null, null, 76, null, 74, null, 72, null, null, null,
    74, null, null, null, 76, null, null, null, 72, null, null, null, null, null, null, null,
    72, null, null, null, 76, null, null, null, 72, null, 69, null, 67, null, null, null,
    69, null, null, null, 72, null, null, null, 69, null, null, null, null, null, null, null,
    69, null, null, null, 72, null, null, null, 77, null, 76, null, 72, null, null, null,
    74, null, null, null, 72, null, null, null, 69, null, null, null, null, null, null, null,
    71, null, null, null, 74, null, null, null, 79, null, 77, null, 74, null, null, null,
    76, null, null, null, 74, null, null, null, 71, null, null, null, null, null, null, null,
  ],
  drums: false,
  bassOctave: -12,
  arpOctave: 12,
};

/** 按住攻擊時有持續水聲的武器（單發武器改用射擊音效）。 */
export function hasSprayLoop(weapon: WeaponId): boolean {
  return weapon !== 'balloon' && weapon !== 'jet' && weapon !== 'dew';
}

/** 持續水聲的濾波參數：中心頻率、Q 值、音量。 */
const SPRAY_LOOPS: Partial<Record<WeaponId, { freq: number; q: number; gain: number }>> = {
  can: { freq: 2600, q: 0.6, gain: 0.09 },
  hose: { freq: 1300, q: 0.6, gain: 0.12 }, // 水柱比較低沉
  seeder: { freq: 5200, q: 1.8, gain: 0.04 }, // 種子的沙沙聲：又細又輕
  mister: { freq: 7500, q: 0.35, gain: 0.08 }, // 霧化的嘶嘶聲：高頻、頻寬很寬
  blower: { freq: 700, q: 0.45, gain: 0.13 }, // 吹葉機的風聲：低沉的轟轟聲
  drill: { freq: 220, q: 6, gain: 0.16 }, // 鑽頭的嗡嗡聲：窄頻、低沉
  spritzer: { freq: 3800, q: 1.1, gain: 0.05 }, // 連發噴瓶：細細的水霧聲，主要靠連射的噠噠聲
};

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private noise!: AudioBuffer;
  private sprayGain: GainNode | null = null;
  private track: Track = null;
  private song: Song | null = null;
  private step = 0;
  private nextTime = 0;
  private tempo = 1;
  private timer: number | null = null;
  muted = localStorage.getItem('bloom-muted') === '1';

  /** 需要在使用者操作（點擊、按鍵）時呼叫一次才能出聲。 */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    this.master.connect(ctx.destination);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.32;
    this.musicBus.connect(this.master);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.8;
    this.sfxBus.connect(this.master);
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.timer = window.setInterval(() => this.schedule(), 25);
    if (this.track) this.startSong(this.track);
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('bloom-muted', this.muted ? '1' : '0');
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.ctx.currentTime, 0.05);
    return this.muted;
  }

  // ── 配樂 ──

  playTrack(track: Track) {
    if (this.track === track) return;
    this.track = track;
    this.tempo = 1;
    if (this.ctx) this.startSong(track);
  }

  setRush(on: boolean) {
    this.tempo = on ? 1.2 : 1;
  }

  private startSong(track: Track) {
    this.song = track === 'match' ? MATCH_SONG : track === 'menu' ? MENU_SONG : null;
    this.step = 0;
    this.nextTime = this.ctx!.currentTime + 0.1;
  }

  private schedule() {
    const ctx = this.ctx;
    const song = this.song;
    if (!ctx || !song || this.timer === null) return;
    const stepDur = 60 / (song.bpm * this.tempo) / 4;
    while (this.nextTime < ctx.currentTime + 0.15) {
      this.playStep(song, this.step, this.nextTime, stepDur);
      this.step = (this.step + 1) % (song.chords.length * 32);
      this.nextTime += stepDur;
    }
  }

  private playStep(song: Song, step: number, t: number, dur: number) {
    const chord = song.chords[Math.floor(step / 32) % song.chords.length];
    const third = chord.minor ? 3 : 4;
    const tones = [0, third, 7, 12];
    const inBar = step % 16;
    // 低音
    if (inBar === 0 || inBar === 6 || inBar === 8 || inBar === 14) {
      this.tone(midiHz(chord.root + song.bassOctave + (inBar === 14 ? 7 : 0)), t, dur * 2.5, 'triangle', 0.32, this.musicBus);
    }
    // 琶音
    if (song.drums || step % 2 === 0) {
      const note = chord.root + song.arpOctave + tones[(song.drums ? inBar : inBar / 2) % 4];
      this.tone(midiHz(note), t, dur * 1.6, 'triangle', song.drums ? 0.07 : 0.09, this.musicBus);
    }
    // 旋律
    const m = song.melody[step % song.melody.length];
    if (m !== null) this.tone(midiHz(m), t, dur * (song.drums ? 1.8 : 3.5), 'square', song.drums ? 0.05 : 0.04, this.musicBus, 0.01);
    // 鼓
    if (song.drums) {
      if (inBar % 8 === 0 || inBar === 10) this.kick(t);
      if (inBar === 4 || inBar === 12) this.snare(t, 0.12);
      if (inBar % 2 === 0) this.hat(t, inBar % 4 === 2 ? 0.05 : 0.025);
    }
  }

  // ── 合成元件 ──

  private tone(freq: number, t: number, dur: number, type: OscillatorType, vol: number, bus: GainNode, attack = 0.005, endFreq?: number) {
    if (vol < 0.001) return; // 指數漸變不能到 0，太小聲就直接略過
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noiseHit(t: number, dur: number, vol: number, filter: BiquadFilterType, freq: number, bus: GainNode, q = 1, endFreq?: number) {
    if (vol < 0.001) return;
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.setValueAtTime(freq, t);
    if (endFreq) f.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(bus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  private kick(t: number) {
    this.tone(150, t, 0.18, 'sine', 0.5, this.musicBus, 0.002, 40);
  }

  private snare(t: number, vol: number) {
    this.noiseHit(t, 0.12, vol, 'bandpass', 1800, this.musicBus, 0.8);
  }

  private hat(t: number, vol: number) {
    this.noiseHit(t, 0.04, vol, 'highpass', 7000, this.musicBus);
  }

  // ── 音效 ──

  private sprayFilter: BiquadFilterNode | null = null;

  /** 自己在噴灑時持續的水聲；水管的水柱比較低沉。 */
  setSpraying(on: boolean, weapon: WeaponId = 'can') {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.sprayGain) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 2600;
      f.Q.value = 0.6;
      this.sprayFilter = f;
      this.sprayGain = ctx.createGain();
      this.sprayGain.gain.value = 0;
      src.connect(f).connect(this.sprayGain).connect(this.sfxBus);
      src.start();
    }
    const loop = SPRAY_LOOPS[weapon] ?? SPRAY_LOOPS.can!;
    this.sprayFilter?.frequency.setTargetAtTime(loop.freq, ctx.currentTime, 0.05);
    this.sprayFilter?.Q.setTargetAtTime(loop.q, ctx.currentTime, 0.05);
    this.sprayGain.gain.setTargetAtTime(on ? loop.gain : 0, ctx.currentTime, 0.03);
    if (on && weapon === 'seeder') this.seedPatter(ctx.currentTime);
    if (on && weapon === 'spritzer') this.spritzPatter(ctx.currentTime);
  }

  private nextSpritz = 0;

  /** 連發噴瓶：每秒 20 下又短又脆的「噠」。 */
  private spritzPatter(t: number) {
    if (t < this.nextSpritz) return;
    this.nextSpritz = (t - this.nextSpritz > 0.1 ? t : this.nextSpritz) + 0.05; // 照固定節奏排下一下；停過一陣子就從現在重新起算，不補打
    this.noiseHit(t, 0.025, 0.07, 'bandpass', 3200 + Math.random() * 800, this.sfxBus, 2);
    this.tone(1500 + Math.random() * 200, t, 0.02, 'square', 0.015, this.sfxBus, 0.001);
  }

  private nextPatter = 0;

  /** 撒種：沙沙聲之外，再隨機點幾下種子落地的細碎聲。 */
  private seedPatter(t: number) {
    if (t < this.nextPatter) return;
    this.nextPatter = t + 0.05 + Math.random() * 0.07;
    this.noiseHit(t, 0.03, 0.05, 'highpass', 4500 + Math.random() * 2500, this.sfxBus);
  }

  submerge() {
    const t = this.now();
    if (t === null) return;
    this.tone(320, t, 0.18, 'sine', 0.2, this.sfxBus, 0.005, 900);
    this.noiseHit(t, 0.15, 0.08, 'lowpass', 1200, this.sfxBus);
  }

  click() {
    const t = this.now();
    if (t === null) return;
    this.tone(880, t, 0.06, 'triangle', 0.15, this.sfxBus);
  }

  start() {
    const t = this.now();
    if (t === null) return;
    [72, 76, 79, 84].forEach((m, i) => this.tone(midiHz(m), t + i * 0.08, 0.35, 'triangle', 0.22, this.sfxBus));
  }

  rushAlert() {
    const t = this.now();
    if (t === null) return;
    this.tone(1046, t, 0.12, 'square', 0.12, this.sfxBus);
    this.tone(1046, t + 0.18, 0.12, 'square', 0.12, this.sfxBus);
  }

  endJingle(cleared: boolean) {
    const t = this.now();
    if (t === null) return;
    const notes = cleared ? [72, 76, 79, 84, 88] : [67, 64, 60, 55];
    notes.forEach((m, i) => this.tone(midiHz(m), t + i * 0.12, 0.5, 'triangle', 0.25, this.sfxBus));
  }

  /** 依事件播放音效；listener 為畫面中心，用距離衰減音量。 */
  events(events: GameEvent[], selfId: string, listener: { x: number; y: number }) {
    const t = this.now();
    if (t === null) return;
    const near = (x: number, y: number) => Math.max(0, 1 - Math.hypot(x - listener.x, y - listener.y) / 900);
    let hits = 0;
    for (const e of events) {
      switch (e.type) {
        case 'enemyHit':
          if (hits++ < 2) this.tone(900 + Math.random() * 200, t, 0.05, 'triangle', 0.06 * near(e.x, e.y), this.sfxBus);
          break;
        case 'enemyKilled': {
          const v = near(e.x, e.y);
          this.tone(620, t, 0.18, 'sine', 0.25 * v, this.sfxBus, 0.003, 180);
          this.noiseHit(t, 0.12, 0.12 * v, 'lowpass', 2000, this.sfxBus);
          break;
        }
        case 'nestDestroyed':
          this.tone(110, t, 0.8, 'sine', 0.5, this.sfxBus, 0.005, 30);
          this.noiseHit(t, 0.6, 0.25, 'lowpass', 900, this.sfxBus, 1, 120);
          [84, 88, 91, 96].forEach((m, i) => this.tone(midiHz(m), t + 0.15 + i * 0.07, 0.4, 'triangle', 0.15, this.sfxBus));
          break;
        case 'ult':
          this.ult(e.weapon, t, Math.max(0.3, near(e.x, e.y)));
          break;
        case 'shot': {
          const v = e.by === selfId ? 1 : near(e.x, e.y) * 0.6;
          if (v > 0) this.shot(e.weapon, t, v);
          break;
        }
        case 'splash': {
          const v = near(e.x, e.y);
          if (v > 0 && hits++ < 4) {
            this.noiseHit(t, 0.22, 0.16 * v, 'lowpass', 1400, this.sfxBus, 1, 300);
            this.tone(340, t, 0.16, 'sine', 0.14 * v, this.sfxBus, 0.003, 110);
          }
          break;
        }
        case 'playerHurt':
          if (e.id === selfId) this.tone(220, t, 0.14, 'square', 0.14, this.sfxBus, 0.003, 110);
          break;
        case 'playerDown':
          if (e.id === selfId) this.tone(600, t, 0.6, 'triangle', 0.25, this.sfxBus, 0.005, 120);
          break;
        case 'playerRespawn':
          if (e.id === selfId) this.tone(300, t, 0.4, 'triangle', 0.2, this.sfxBus, 0.005, 900);
          break;
        case 'sporeShot': {
          const v = near(e.x, e.y);
          if (v > 0) this.noiseHit(t, 0.15, 0.12 * v, 'lowpass', 600, this.sfxBus);
          break;
        }
        case 'dashNest': {
          // 撞擊巢穴：沉重的一擊＋碎裂聲
          const v = Math.max(0.4, near(e.x, e.y));
          this.tone(90, t, 0.5, 'sine', 0.45 * v, this.sfxBus, 0.002, 35);
          this.noiseHit(t, 0.4, 0.3 * v, 'lowpass', 1800, this.sfxBus, 1, 200);
          this.tone(160, t + 0.04, 0.25, 'square', 0.08 * v, this.sfxBus, 0.002, 60);
          break;
        }
        case 'sporeBlown': {
          const v = near(e.x, e.y);
          if (v > 0 && hits++ < 4) this.noiseHit(t, 0.18, 0.14 * v, 'bandpass', 1600, this.sfxBus, 1.2, 400);
          break;
        }
        case 'vines': {
          // 藤蔓從地面竄出、勒緊：低沉的嘎吱聲
          const v = Math.max(0.3, near(e.x, e.y));
          this.tone(70, t, 0.7, 'sawtooth', 0.12 * v, this.sfxBus, 0.02, 45);
          this.noiseHit(t, 0.5, 0.15 * v, 'lowpass', 500, this.sfxBus, 2, 150);
          [0, 0.12, 0.22].forEach((d) => this.tone(140 + d * 300, t + d, 0.12, 'square', 0.05 * v, this.sfxBus, 0.005, 90));
          break;
        }
        case 'summonGone': {
          const v = near(e.x, e.y);
          if (v <= 0) break;
          if (e.killed) {
            // 向日葵被打死：往下垂的哀鳴＋折斷聲
            this.tone(660, t, 0.6, 'triangle', 0.18 * v, this.sfxBus, 0.005, 160);
            this.noiseHit(t, 0.18, 0.15 * v, 'bandpass', 1200, this.sfxBus, 1.5, 300);
          } else {
            // 時間到：輕輕的兩聲往下
            this.tone(midiHz(79), t, 0.3, 'sine', 0.08 * v, this.sfxBus, 0.01);
            this.tone(midiHz(72), t + 0.12, 0.4, 'sine', 0.07 * v, this.sfxBus, 0.01);
          }
          break;
        }
        case 'healed': {
          // 露珠補給：兩聲清亮的叮咚（被補的人和施放者聽得最清楚）
          const v = e.id === selfId || e.by === selfId ? 1 : near(e.x, e.y) * 0.6;
          if (v > 0 && hits++ < 4) {
            this.tone(midiHz(84), t, 0.25, 'sine', 0.12 * v, this.sfxBus, 0.005);
            this.tone(midiHz(91), t + 0.07, 0.35, 'sine', 0.1 * v, this.sfxBus, 0.005);
          }
          break;
        }
        case 'sporeLand': {
          const v = near(e.x, e.y);
          if (v > 0) this.tone(160, t, 0.2, 'sine', 0.2 * v, this.sfxBus, 0.003, 70);
          break;
        }
        default:
          break;
      }
    }
  }

  /** 各武器的大絕音效。 */
  private ult(weapon: WeaponId, t: number, v: number) {
    switch (weapon) {
      case 'jet':
        // 加壓：快速往上衝的音＋嘶嘶聲
        this.tone(220, t, 0.45, 'sawtooth', 0.1 * v, this.sfxBus, 0.01, 1400);
        this.noiseHit(t, 0.5, 0.2 * v, 'highpass', 1500, this.sfxBus, 0.8, 6000);
        [72, 79, 84].forEach((m, i) => this.tone(midiHz(m), t + 0.3 + i * 0.06, 0.3, 'square', 0.06 * v, this.sfxBus));
        break;
      case 'hose':
        // 洪流：由低到高衝出去的水聲＋上行音階
        this.noiseHit(t, 1.0, 0.32 * v, 'bandpass', 250, this.sfxBus, 0.9, 3200);
        this.tone(110, t, 0.8, 'sine', 0.25 * v, this.sfxBus, 0.01, 60);
        [60, 64, 67, 72, 76].forEach((m, i) => this.tone(midiHz(m), t + i * 0.05, 0.5, 'triangle', 0.1 * v, this.sfxBus));
        break;
      case 'drill':
        // 衝刺：鑽頭猛然加速＋破風聲
        this.tone(140, t, 0.35, 'sawtooth', 0.12 * v, this.sfxBus, 0.005, 700);
        this.noiseHit(t, 0.35, 0.22 * v, 'bandpass', 900, this.sfxBus, 0.9, 3500);
        break;
      case 'blower':
        // 施放：一陣往上捲的風
        this.noiseHit(t, 0.5, 0.2 * v, 'bandpass', 400, this.sfxBus, 0.8, 1800);
        [55, 62, 67].forEach((m, i) => this.tone(midiHz(m), t + 0.1 + i * 0.08, 0.5, 'triangle', 0.09 * v, this.sfxBus));
        break;
      case 'mister':
        // 晨霧：慢慢湧起的霧聲＋往下飄的風鈴
        this.noiseHit(t, 1.6, 0.18 * v, 'lowpass', 700, this.sfxBus, 0.7, 2600);
        this.tone(330, t, 1.2, 'sine', 0.08 * v, this.sfxBus, 0.25, 220);
        [88, 84, 81, 76].forEach((m, i) => this.tone(midiHz(m), t + 0.15 + i * 0.14, 0.7, 'sine', 0.07 * v, this.sfxBus, 0.02));
        break;
      case 'seeder':
        // 起跑：往上掃的風聲＋輕快的上行琶音
        this.noiseHit(t, 0.6, 0.22 * v, 'bandpass', 500, this.sfxBus, 1.2, 4500);
        this.tone(180, t, 0.35, 'triangle', 0.15 * v, this.sfxBus, 0.01, 520);
        [67, 71, 74, 79, 83, 86].forEach((m, i) => this.tone(midiHz(m), t + 0.08 + i * 0.045, 0.28, 'triangle', 0.1 * v, this.sfxBus));
        break;
      case 'spritzer':
        // 種下向日葵：「咚」一聲埋進土裡，接著明亮地長出來
        this.tone(120, t, 0.25, 'sine', 0.3 * v, this.sfxBus, 0.003, 60);
        this.noiseHit(t, 0.15, 0.12 * v, 'lowpass', 800, this.sfxBus);
        this.tone(260, t + 0.12, 0.45, 'triangle', 0.1 * v, this.sfxBus, 0.02, 780);
        [72, 76, 79, 84].forEach((m, i) => this.tone(midiHz(m), t + 0.3 + i * 0.07, 0.35, 'triangle', 0.09 * v, this.sfxBus));
        break;
      case 'dew':
        // 甘霖：溫暖的和弦慢慢浮起＋一串往上的鐘聲（全隊都聽得到）
        [60, 64, 67, 72].forEach((m) => this.tone(midiHz(m), t, 1.4, 'sine', 0.09, this.sfxBus, 0.15));
        [79, 84, 88, 91, 96].forEach((m, i) => this.tone(midiHz(m), t + 0.2 + i * 0.09, 0.6, 'triangle', 0.07, this.sfxBus, 0.01));
        this.noiseHit(t, 1.0, 0.08, 'highpass', 4000, this.sfxBus, 0.7, 8000);
        break;
      case 'balloon':
        // 遠方雷聲＋往下掉的音
        this.noiseHit(t, 1.4, 0.3 * v, 'lowpass', 260, this.sfxBus, 0.8, 80);
        [79, 76, 72, 67].forEach((m, i) => this.tone(midiHz(m), t + 0.05 + i * 0.09, 0.4, 'triangle', 0.1 * v, this.sfxBus));
        break;
      case 'can':
        // 生命綻放
        this.noiseHit(t, 0.6, 0.25 * v, 'bandpass', 400, this.sfxBus, 1.5, 5000);
        [65, 69, 72, 77].forEach((m) => this.tone(midiHz(m), t + 0.05, 0.9, 'triangle', 0.12 * v, this.sfxBus, 0.05));
        break;
      default: {
        const missing: never = weapon; // 每把武器都要有自己的大絕音效
        void missing;
      }
    }
  }

  /** 單發武器的射擊音效。 */
  private shot(weapon: WeaponId, t: number, v: number) {
    switch (weapon) {
      case 'jet':
        // 「咻」的高壓水聲
        this.noiseHit(t, 0.07, 0.12 * v, 'highpass', 3000, this.sfxBus);
        this.tone(1300, t, 0.06, 'square', 0.04 * v, this.sfxBus, 0.002, 700);
        break;
      case 'dew':
        // 吹出泡泡：輕柔往上滑的「啵」
        this.tone(380, t, 0.12, 'sine', 0.14 * v, this.sfxBus, 0.01, 760);
        break;
      case 'balloon':
        // 「啵」的投擲聲
        this.tone(220, t, 0.14, 'sine', 0.22 * v, this.sfxBus, 0.003, 90);
        this.noiseHit(t, 0.08, 0.06 * v, 'lowpass', 900, this.sfxBus);
        break;
      default:
        break;
    }
  }

  private now(): number | null {
    return this.ctx && !this.muted ? this.ctx.currentTime : null;
  }
}
