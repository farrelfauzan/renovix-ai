/** RNX-127: the rows of one model a purge run erased, left in place on purpose (skipped) and failed on. */
export interface PurgeModelCount {
  readonly model: string;
  purged: number;
  skipped: number;
  failed: number;
}
