import { type ChildProcess, spawn } from "node:child_process";

const WINDOWS_TASKKILL_TIMEOUT_MS = 2_000;

/**
 * Terminates a spawned child process together with its descendant process tree.
 * - Windows: invokes `taskkill /PID <pid> /T /F` WITHOUT racing `child.kill()` ahead of it
 *   (killing the parent shell first would orphan grandchildren before `taskkill /T` can walk them),
 *   resolving once `taskkill` finishes so directory/file handles held by descendants are released.
 * - POSIX: kills the process group (`-pid`) when spawned detached, falling back to `child.kill("SIGKILL")`.
 */
export function killProcessTree(child: ChildProcess | null | undefined): Promise<void> {
  if (!child) return Promise.resolve();
  const pid = child.pid;

  if (process.platform === "win32" && typeof pid === "number" && pid > 0) {
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(guardTimer);
        resolve();
      };

      const fallbackKill = () => {
        try {
          child.kill();
        } catch {
          // ignore
        }
      };

      const guardTimer = setTimeout(() => {
        fallbackKill();
        done();
      }, WINDOWS_TASKKILL_TIMEOUT_MS);
      guardTimer.unref();

      try {
        const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
        });
        killer.on("error", () => {
          fallbackKill();
          done();
        });
        killer.on("close", (code) => {
          if (code !== 0) {
            fallbackKill();
          }
          done();
        });
        killer.unref();
      } catch {
        fallbackKill();
        done();
      }
    });
  }

  if (typeof pid === "number" && pid > 0) {
    try {
      process.kill(-pid, "SIGKILL");
      return Promise.resolve();
    } catch {
      // Not a process group leader or already exited; fall back to direct kill.
    }
  }

  try {
    child.kill("SIGKILL");
  } catch {
    // ignore
  }
  return Promise.resolve();
}
