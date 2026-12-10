// Staff-only "see the app as this member" mode. Read only: every action that would change anything
// is refused in httpsCallable, and only signed-in staff can switch it on (see AuthProvider).
const KEY = 'viewAsMemberId'
export const viewingAsMemberId = (): string | null => { try { return sessionStorage.getItem(KEY) } catch { return null } }
export const startViewingAs = (id: string) => { try { sessionStorage.setItem(KEY, id) } catch { /* ignore */ } }
export const stopViewingAs = () => { try { sessionStorage.removeItem(KEY) } catch { /* ignore */ } }
