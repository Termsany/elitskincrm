/** Rules for a NEW password (current ones keep working). */
export const MIN_PASSWORD = 8;
const COMMON = /^(?:(?:password|passw0rd|qwerty\w*|admin|welcome|letmein|iloveyou|elite\s?skin|eliteskin)[\d!@#$%^&*._-]*|0?123456789?\d*|9876543210?|1q2w3e4r\w*)$/i;
/** The Arabic reason a new password is refused, or null. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < MIN_PASSWORD) return `كلمة المرور ${MIN_PASSWORD} أحرف على الأقل`;
  if (COMMON.test(pw.trim()) || new Set(pw).size < 4) return "كلمة المرور هذه سهلة التخمين، اختر كلمة أخرى";
  return null;
}
