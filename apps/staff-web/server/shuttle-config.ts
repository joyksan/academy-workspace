export function localShuttleEnabled() {
  return /^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]+$/.test(process.env.STAFF_ORIGIN ?? '');
}
