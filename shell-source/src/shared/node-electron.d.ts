/**
 * Electron extends Node's `process` with a few members. Declare only the ones
 * this shell reads, so the ambient electron declaration stays honest and small.
 */
declare namespace NodeJS {
  interface Process {
    /** Present in Electron main/preload: the app's resources directory. */
    readonly resourcesPath: string;
  }
}
