/** RNX-420: the logger context of the one timing line each request writes; AppLogger writes this context at `log` level even where `log` is off (production). */
export const REQUEST_TIMING_LOG_CONTEXT = "RequestTiming";
