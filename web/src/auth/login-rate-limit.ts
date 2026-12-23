/**
 * Login attempts allowed per client IP in each fixed 60-second window (see rate-limit-storage.ts).
 * School NATs put about 300 students and alumni on one IP, so the limit lets all of them sign in
 * within one minute. Passwords chosen by users are weaker than issued ones, so online guessing is
 * stopped by the limit per login ID (see login-attempt-limit.ts), not by this one.
 */
export const loginRateLimit: { window: number; max: number } = { window: 60, max: 300 };
