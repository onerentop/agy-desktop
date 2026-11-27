import { powerSaveBlocker } from "electron";

export class PowerService {
  private appSuspensionBlockerId: number | null = null;
  private displaySleepBlockerId: number | null = null;

  apply(opts: { keepAwake: boolean; preventScreenSleep: boolean }): void {
    if (opts.keepAwake) {
      if (
        this.appSuspensionBlockerId === null ||
        !powerSaveBlocker.isStarted(this.appSuspensionBlockerId)
      ) {
        this.appSuspensionBlockerId = powerSaveBlocker.start("prevent-app-suspension");
      }
    } else if (this.appSuspensionBlockerId !== null) {
      if (powerSaveBlocker.isStarted(this.appSuspensionBlockerId)) {
        powerSaveBlocker.stop(this.appSuspensionBlockerId);
      }
      this.appSuspensionBlockerId = null;
    }

    if (opts.preventScreenSleep) {
      if (
        this.displaySleepBlockerId === null ||
        !powerSaveBlocker.isStarted(this.displaySleepBlockerId)
      ) {
        this.displaySleepBlockerId = powerSaveBlocker.start("prevent-display-sleep");
      }
    } else if (this.displaySleepBlockerId !== null) {
      if (powerSaveBlocker.isStarted(this.displaySleepBlockerId)) {
        powerSaveBlocker.stop(this.displaySleepBlockerId);
      }
      this.displaySleepBlockerId = null;
    }
  }

  dispose(): void {
    this.apply({ keepAwake: false, preventScreenSleep: false });
  }
}
