export type AppRole = 'admin' | 'sales_rep' | 'sales_manager';
export type Actor = { id: string; role: AppRole };
export const canCreateVisit = (role: AppRole) => role === 'sales_rep';
