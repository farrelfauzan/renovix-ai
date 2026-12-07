/**
 * RNX-432: the health check's interval while the platform setting `providerHealthIntervalMinutes` is not set. Each check
 * is one paid chat completion ("ping", max_tokens 16) per active provider, so the default keeps it to 24 a day.
 */
export const PROVIDER_HEALTH_DEFAULT_INTERVAL_MINUTES = 60;
