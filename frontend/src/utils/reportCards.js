import { ROLES } from './rbac';

// Dashboard cards and the report pages they open. What each one counts,
// and which role gets which, is decided by backend/utils/reportScope.js.
const CARDS = {
  'all-users': { title: 'All Users Requests', icon: 'Users', tone: 'primary', path: '/reports/users' },
  'this-month': { title: 'This Month Requests', icon: 'CalendarDays', tone: 'info' },
  'pending-approval': { title: 'Pending Approval', icon: 'Hourglass', tone: 'warning' },
  vendors: { title: 'Total Vendors', icon: 'Building2', tone: 'neutral', path: '/reports/vendors', hint: 'Active and inactive vendors' },
  'my-requests': { title: 'My Requests', icon: 'ClipboardList', tone: 'success', hint: 'All my requests, drafts included' },
  total: { title: 'Total Requests', icon: 'ClipboardList', tone: 'primary', hint: 'All my requests, drafts included' },
  'pending-hr': { title: 'Pending from HR', icon: 'Hourglass', tone: 'warning', hint: 'My requests waiting on Admin / HR' },
  'pending-manager': { title: 'Pending from Manager / BH', icon: 'Clock', tone: 'warning', hint: 'My requests waiting on an approver' }
};

const PEOPLE = {
  [ROLES.HR_ADMIN]: 'all users',
  [ROLES.MAIN_ADMIN]: 'all users',
  [ROLES.CMD]: 'all users',
  [ROLES.BUSINESS_HEAD]: 'users in my business',
  [ROLES.MANAGER]: 'my team'
};

/** PDF / Excel download: only roles that oversee other people, not the User role. */
export const canDownloadReports = (role) => Boolean(PEOPLE[role]);

/** { title, hint, icon, tone, path } of a card for this role, or null when unknown. */
export function reportCardInfo(key, role) {
  const card = CARDS[key];
  if (!card) return null;
  const people = PEOPLE[role];
  const hints = {
    'all-users': `Requests of ${people}, drafts excluded`,
    'this-month': people ? `Created this month by ${people}` : 'My requests created this month',
    'pending-approval': `Requests of ${people} waiting on an approver or Admin / HR`
  };
  return { path: `/reports/requests/${key}`, ...card, hint: card.hint || hints[key] };
}
