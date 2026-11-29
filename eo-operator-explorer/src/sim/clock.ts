export type Speed = 1 | 10 | 60 | 300 | 1000;
export const SPEEDS: Speed[] = [1, 10, 60, 300, 1000];

export class SimClock {
  tSec = 36000;
  speed: Speed = 60;
  playing = true;
  private last = 0;
  private listeners = new Set<() => void>();

  constructor(private wrapSec: number) {}

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }
  private emit() {
    this.listeners.forEach((l) => l());
  }

  /** Advance by a real-time delta in seconds. */
  tick(dtReal: number): void {
    if (!this.playing) return;
    this.tSec += dtReal * this.speed;
    if (this.tSec >= this.wrapSec) this.tSec -= this.wrapSec;
  }

  frame(nowMs: number): void {
    if (this.last) this.tick(Math.min(0.25, (nowMs - this.last) / 1000));
    this.last = nowMs;
  }

  seek(sec: number): void {
    this.tSec = sec;
    this.emit();
  }
  setSpeed(s: Speed): void {
    this.speed = s;
    this.emit();
  }
  play(): void {
    this.playing = true;
    this.emit();
  }
  pause(): void {
    this.playing = false;
    this.emit();
  }
  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }
  reset(): void {
    this.tSec = 36000;
    this.emit();
  }
}
