// ==========================================================
// The FIXED list of e-mails the system sends. The Main Admin can edit
// the subject, heading and body of each one (Email Templates screen),
// but cannot add or delete templates: the list lives here, in code.
//
// Each definition:
//   key          - stable id, stored in tbl_email_templates.template_key
//   name         - shown in the admin list
//   group        - section in the admin list
//   trigger      - when the system sends it (text, or a function for
//                  reminders: their schedule comes from backend/.env)
//   canDisable   - false for e-mails people need to sign in (new account,
//                  admin password reset, forgot-password code): the Main
//                  Admin can stop every other e-mail, never delete it.
//   recipient    - who gets it
//   placeholders - {{key}} values the body / subject / heading can use
//                  (sample = what the preview shows)
//   defaults     - the built-in subject / heading / body (the text the
//                  system sent before templates became editable)
//   cta(vars)    - optional button under the body, built from the values
//
// Placeholder values are HTML-escaped when inserted into the body, so
// a name like "A & B" can never break the layout.
// ==========================================================

const { approvalReminderSettings, tripReminderSettings, describeCron } = require('../reminderSchedule');
const { isExpenseModuleEnabled } = require('../features');

const P = (text) => `<p>${text}</p>`;

// The grey "details" box the account e-mails use (Login ID, password...).
function detailsBox(rows) {
  const cells = rows.map(([label, value]) => (
    '<tr><td style="padding:4px 12px 4px 0; color:#64748b;">' + label + '</td>' +
    '<td style="padding:4px 0; font-family:Consolas, Menlo, monospace; font-size:15px; font-weight:600;">' + value + '</td></tr>'
  )).join('');
  return '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 16px; padding:12px 16px; ' +
    'background:#f8fafc; border:1px solid #e5e7f0; border-radius:4px;">' + cells + '</table>';
}

const GROUPS = Object.freeze({
  ACCOUNT: 'Account & password',
  WORKFLOW: 'Travel workflow',
  REMINDER: 'Reminders',
  VENDOR: 'Vendor'
});

const signInCta = (vars) => ({ label: 'Sign in', url: vars.signInUrl });

const DEFINITIONS = [
  {
    key: 'new_account',
    name: 'New account details',
    group: GROUPS.ACCOUNT,
    canDisable: false,
    trigger: 'Employee Master: a new employee is added, or bulk-uploaded employees are activated.',
    recipient: 'The new employee',
    placeholders: [
      { key: 'name', label: 'Employee name', sample: 'Ravi Patel' },
      { key: 'loginId', label: 'Login ID (official e-mail)', sample: 'ravi.patel@company.com' },
      { key: 'tempPassword', label: 'Temporary password', sample: 'Xy7#kP2m@Qa9Lt' },
      { key: 'signInUrl', label: 'Sign-in link', sample: 'https://traveldesk.example.com/login' }
    ],
    defaults: {
      subject: 'Travel Desk - Your account details',
      heading: 'Your Travel Desk account',
      bodyHtml:
        P('Hi {{name}},') +
        P('An account has been created for you on Travel Desk. Your sign-in details are:') +
        detailsBox([['Login ID', '{{loginId}}'], ['Temporary password', '{{tempPassword}}']]) +
        P('When you sign in with this temporary password you will be asked to set your own password before you can continue.')
    },
    cta: signInCta
  },
  {
    key: 'admin_password_reset',
    name: 'Password reset by admin',
    group: GROUPS.ACCOUNT,
    canDisable: false,
    trigger: 'Employee Master: the Main Admin clicks "E-mail new password".',
    recipient: 'The employee',
    placeholders: [
      { key: 'name', label: 'Employee name', sample: 'Ravi Patel' },
      { key: 'loginId', label: 'Login ID (official e-mail)', sample: 'ravi.patel@company.com' },
      { key: 'tempPassword', label: 'Temporary password', sample: 'Xy7#kP2m@Qa9Lt' },
      { key: 'signInUrl', label: 'Sign-in link', sample: 'https://traveldesk.example.com/login' }
    ],
    defaults: {
      subject: 'Travel Desk - Your password was reset',
      heading: 'Your password was reset',
      bodyHtml:
        P('Hi {{name}},') +
        P('An administrator has reset your Travel Desk password. Your old password no longer works. Your new sign-in details are:') +
        detailsBox([['Login ID', '{{loginId}}'], ['Temporary password', '{{tempPassword}}']]) +
        P('When you sign in with this temporary password you will be asked to set your own password before you can continue.')
    },
    cta: signInCta
  },
  {
    key: 'password_otp',
    name: 'Forgot password code',
    group: GROUPS.ACCOUNT,
    canDisable: false,
    trigger: 'Sign-in page: the employee uses "Forgot password".',
    recipient: 'The employee',
    placeholders: [
      { key: 'name', label: 'Employee name', sample: 'Ravi Patel' },
      { key: 'code', label: '6-digit code', sample: '482915' },
      { key: 'validMinutes', label: 'Minutes the code is valid', sample: '10' }
    ],
    defaults: {
      subject: 'Travel Desk - Your password reset code',
      heading: 'Your password reset code',
      bodyHtml:
        P('Hi {{name}},') +
        P('Use this code on the Travel Desk "Forgot password" page to set a new password:') +
        detailsBox([['Code', '{{code}}']]) +
        P('The code is valid for {{validMinutes}} minutes and can be used once.') +
        P('If you did not ask for this, ignore this email. Your password stays the same.')
    },
    cta: null
  },
  {
    key: 'password_changed',
    name: 'Password changed notice',
    group: GROUPS.ACCOUNT,
    trigger: 'The employee sets a password at first sign-in, changes it, or resets it with a code.',
    recipient: 'The employee',
    placeholders: [
      { key: 'name', label: 'Employee name', sample: 'Ravi Patel' },
      { key: 'signInUrl', label: 'Sign-in link', sample: 'https://traveldesk.example.com/login' }
    ],
    defaults: {
      subject: 'Travel Desk - Your password was changed',
      heading: 'Your password was changed',
      bodyHtml:
        P('Hi {{name}},') +
        P('The password for your Travel Desk account was just changed.') +
        P('If this was not you, use "Forgot password" on the sign-in page straight away or contact your administrator.')
    },
    cta: signInCta
  },
  {
    key: 'account_locked_employee',
    name: 'Account locked (to employee)',
    group: GROUPS.ACCOUNT,
    trigger: 'Sign-in: the wrong password is entered too many times in a row.',
    recipient: 'The employee',
    placeholders: [
      { key: 'name', label: 'Employee name', sample: 'Ravi Patel' },
      { key: 'loginId', label: 'Login ID (official e-mail)', sample: 'ravi.patel@company.com' },
      { key: 'lockedUntil', label: 'Locked until (IST)', sample: '25-11-2026 04:30 PM' },
      { key: 'maxAttempts', label: 'Wrong passwords allowed', sample: '5' },
      { key: 'lockMinutes', label: 'Lock time in minutes', sample: '30' }
    ],
    defaults: {
      subject: 'Travel Desk - Your account is locked',
      heading: 'Your account is locked',
      bodyHtml:
        P('Hi {{name}},') +
        P('Your Travel Desk account was locked after {{maxAttempts}} wrong password attempts in a row.') +
        detailsBox([['Login ID', '{{loginId}}'], ['Locked until', '{{lockedUntil}} (IST)']]) +
        P('You can sign in again after {{lockMinutes}} minutes, or ask your administrator to unlock it sooner.') +
        P('If these attempts were not made by you, change your password after signing in or contact your administrator.')
    },
    cta: null
  },
  {
    key: 'account_locked_admin',
    name: 'Account locked (to Main Admin)',
    group: GROUPS.ACCOUNT,
    trigger: 'Sign-in: an employee\'s account is locked after too many wrong passwords.',
    recipient: 'Every active Main Admin',
    placeholders: [
      { key: 'name', label: 'Employee name', sample: 'Ravi Patel' },
      { key: 'employeeCode', label: 'Employee code', sample: 'EMP1024' },
      { key: 'loginId', label: 'Login ID (official e-mail)', sample: 'ravi.patel@company.com' },
      { key: 'lockedUntil', label: 'Locked until (IST)', sample: '25-11-2026 04:30 PM' },
      { key: 'maxAttempts', label: 'Wrong passwords allowed', sample: '5' },
      { key: 'unlockUrl', label: 'Employee Master link (locked accounts)', sample: 'https://traveldesk.example.com/admin/employees?status=locked' }
    ],
    defaults: {
      subject: 'Travel Desk - Account locked: {{name}}',
      heading: 'An account was locked',
      bodyHtml:
        P('The Travel Desk account below was locked after {{maxAttempts}} wrong password attempts in a row.') +
        detailsBox([['Employee', '{{name}}'], ['Employee code', '{{employeeCode}}'], ['Login ID', '{{loginId}}'], ['Locked until', '{{lockedUntil}} (IST)']]) +
        P('To unlock it now, open Employee Master, find the employee and click "Unlock" (or "E-mail new password").')
    },
    cta: (vars) => ({ label: 'Open locked accounts', url: vars.unlockUrl })
  },
  {
    key: 'workflow_notification',
    name: 'Travel request notification',
    group: GROUPS.WORKFLOW,
    trigger: () => 'Every travel-request status change: request submitted, approved / rejected / '
      + 'sent back, escalated, quotation and booking updates, ticket uploaded, trip completed'
      + (isExpenseModuleEnabled() ? ', expense claim updates' : '')
      + '. (Reminders have their own templates below.) {{message}} holds the line describing the event.',
    recipient: 'The employee / approver / HR admin the event is for',
    placeholders: [
      { key: 'name', label: 'Recipient name', sample: 'Ravi Patel' },
      { key: 'message', label: 'Event message', sample: 'Your travel request #1052 (Ahmedabad to Mumbai) has been approved by your manager.' },
      { key: 'requestId', label: 'Request number', sample: '1052' },
      { key: 'requestUrl', label: 'Request link', sample: 'https://traveldesk.example.com/requests/1052' }
    ],
    defaults: {
      subject: 'Travel Desk Notification',
      heading: 'Travel Desk Notification',
      bodyHtml: P('{{message}}')
    },
    cta: (vars) => (vars.requestId ? { label: 'View Request', url: vars.requestUrl } : null)
  },
  {
    key: 'approval_reminder_approver',
    name: 'Approval reminder (to approver)',
    group: GROUPS.REMINDER,
    trigger: () => {
      const s = approvalReminderSettings();
      return `Sent ${describeCron(s.cron)} for every request that has waited more than ${s.staleHours} hours `
        + 'for its approver (Reporting Manager, Business Head or Specific Approver). Repeats each day until it is acted on.';
    },
    recipient: 'The approver the request is waiting for',
    placeholders: [
      { key: 'name', label: 'Approver name', sample: 'Meena Shah' },
      { key: 'requestId', label: 'Request number', sample: '1052' },
      { key: 'requesterCode', label: 'Requester employee code', sample: 'EMP1024' },
      { key: 'pendingSince', label: 'Waiting since (IST)', sample: '23-11-2026 10:15 AM' },
      { key: 'pendingHours', label: 'Reminder after (hours)', sample: '48' },
      { key: 'message', label: 'Reminder line', sample: 'Reminder: request #1052 from EMP1024 has been awaiting your approval since 23-11-2026 10:15 AM.' },
      { key: 'requestUrl', label: 'Request link', sample: 'https://traveldesk.example.com/requests/1052' }
    ],
    defaults: {
      subject: 'Travel Desk - Reminder: Request #{{requestId}} is waiting for your approval',
      heading: 'Approval reminder',
      bodyHtml:
        P('Hi {{name}},') +
        P('Travel request <strong>#{{requestId}}</strong> from {{requesterCode}} has been waiting for your approval since {{pendingSince}} (IST).') +
        P('Please approve or reject it so the booking can go ahead.')
    },
    cta: (vars) => (vars.requestId ? { label: 'Open Request', url: vars.requestUrl } : null)
  },
  {
    key: 'approval_reminder_hr',
    name: 'Approval reminder (to Admin / HR)',
    group: GROUPS.REMINDER,
    trigger: () => {
      const s = approvalReminderSettings();
      return `Sent ${describeCron(s.cron)} for every request that has waited more than ${s.staleHours} hours `
        + 'at the Admin / HR step. Repeats each day until it is acted on.';
    },
    recipient: 'The Admin / HR mapped to the request\'s service',
    placeholders: [
      { key: 'name', label: 'Admin / HR name', sample: 'Kunal Desai' },
      { key: 'requestId', label: 'Request number', sample: '1052' },
      { key: 'requesterCode', label: 'Requester employee code', sample: 'EMP1024' },
      { key: 'pendingSince', label: 'Waiting since (IST)', sample: '23-11-2026 10:15 AM' },
      { key: 'pendingHours', label: 'Reminder after (hours)', sample: '48' },
      { key: 'message', label: 'Reminder line', sample: 'Reminder: request #1052 from EMP1024 has been awaiting Admin / HR action since 23-11-2026 10:15 AM.' },
      { key: 'requestUrl', label: 'Request link', sample: 'https://traveldesk.example.com/requests/1052' }
    ],
    defaults: {
      subject: 'Travel Desk - Reminder: Request #{{requestId}} is waiting for Admin / HR',
      heading: 'Admin / HR reminder',
      bodyHtml:
        P('Hi {{name}},') +
        P('Travel request <strong>#{{requestId}}</strong> from {{requesterCode}} has been waiting for Admin / HR action since {{pendingSince}} (IST).') +
        P('Please book / approve it so the trip can go ahead.')
    },
    cta: (vars) => (vars.requestId ? { label: 'Open Request', url: vars.requestUrl } : null)
  },
  {
    key: 'trip_reminder',
    name: 'Trip departure reminder (to traveler)',
    group: GROUPS.REMINDER,
    trigger: () => {
      const s = tripReminderSettings();
      return `Sent ${describeCron(s.cron)} to travelers whose journey departs in ${s.leadHoursMin} to ${s.leadHoursMax} hours `
        + '(once per ticket). Also shown as an in-app notification.';
    },
    recipient: 'The traveler',
    placeholders: [
      { key: 'name', label: 'Traveler name', sample: 'Ravi Patel' },
      { key: 'requestId', label: 'Request number', sample: '1052' },
      { key: 'fromCity', label: 'From city', sample: 'Ahmedabad' },
      { key: 'toCity', label: 'To city', sample: 'Mumbai' },
      { key: 'departure', label: 'Departure (IST)', sample: '27-11-2026 07:00 AM' },
      { key: 'pnr', label: 'PNR / Booking ID', sample: 'X7K2LM' },
      { key: 'message', label: 'Reminder line', sample: 'Reminder: your trip from Ahmedabad to Mumbai departs at 27-11-2026 07:00 AM. PNR/Booking ID: X7K2LM.' },
      { key: 'requestUrl', label: 'Request link', sample: 'https://traveldesk.example.com/requests/1052' }
    ],
    defaults: {
      subject: 'Travel Desk - Reminder: your trip to {{toCity}} on {{departure}}',
      heading: 'Your trip is coming up',
      bodyHtml:
        P('Hi {{name}},') +
        P('This is a reminder that your trip from <strong>{{fromCity}}</strong> to <strong>{{toCity}}</strong> departs at <strong>{{departure}}</strong> (IST).') +
        detailsBox([['Request', '#{{requestId}}'], ['PNR / Booking ID', '{{pnr}}']]) +
        P('Your ticket is available on the request page. Have a safe journey!')
    },
    cta: (vars) => (vars.requestId ? { label: 'View Request', url: vars.requestUrl } : null)
  },
  {
    key: 'vendor_quotation_request',
    name: 'Quotation request to vendor',
    group: GROUPS.VENDOR,
    trigger: 'HR sends a travel request to vendors for quotation (Send for Quotation / vendor link).',
    recipient: 'Each selected vendor',
    placeholders: [
      { key: 'vendorName', label: 'Vendor name', sample: 'Sky Travels' },
      { key: 'requestId', label: 'Request number', sample: '1052' },
      { key: 'service', label: 'Service (Flight / Train / Hotel / Cab ...)', sample: 'Flight' },
      { key: 'fromCity', label: 'From city', sample: 'Ahmedabad' },
      { key: 'toCity', label: 'To city', sample: 'Mumbai' },
      { key: 'travelDateText', label: 'Travel date, e.g. " on 02-12-2026" (blank when not known)', sample: ' on 02-12-2026' },
      { key: 'quotationLink', label: 'Secure quotation link', sample: 'https://traveldesk.example.com/vendor/quotation/abc123' }
    ],
    defaults: {
      subject: 'Travel Desk - Quotation request for Request #{{requestId}}',
      heading: 'Quotation Request',
      bodyHtml:
        P('Hello {{vendorName}},') +
        P('Please submit your {{service}} quotation for the trip from <strong>{{fromCity}}</strong> to <strong>{{toCity}}</strong>{{travelDateText}}.') +
        P('Quote the <strong>Total Amount (including GST + Services)</strong>.') +
        P('Use the button below. This secure link expires in 48 hours and is single-use, tied only to this request.')
    },
    cta: (vars) => ({ label: 'Submit Quotation', url: vars.quotationLink })
  },
  {
    key: 'vendor_quotation_finalized',
    name: 'Quotation confirmed to vendor',
    group: GROUPS.VENDOR,
    trigger: 'A vendor\'s quotation is finalized (selected) for a request.',
    recipient: 'The winning vendor',
    placeholders: [
      { key: 'vendorName', label: 'Vendor name', sample: 'Sky Travels' },
      { key: 'requestId', label: 'Request number', sample: '1052' },
      { key: 'quotationNumber', label: 'Quotation number', sample: 'QT-1052-7' },
      { key: 'amount', label: 'Amount (incl. GST)', sample: '8,450.00' }
    ],
    defaults: {
      subject: 'Travel Desk - Your quotation for Request #{{requestId}} has been confirmed',
      heading: 'Quotation Confirmed',
      bodyHtml:
        P('Hello {{vendorName}},') +
        P('Your quotation (<strong>{{quotationNumber}}</strong>) for Request #{{requestId}} has been finalized at an amount of <strong>Rs. {{amount}}</strong>.') +
        P('Please proceed with the booking and upload the ticket/confirmation using the same link sent earlier.')
    },
    cta: null
  }
];

const BY_KEY = new Map(DEFINITIONS.map((d) => [d.key, d]));

// Built-in header / footer shared by every e-mail ({{year}} works in both).
const DEFAULT_LAYOUT = Object.freeze({
  showLogo: true,
  headerHtml: '<span style="font-weight:700; font-size:13px; letter-spacing:1.5px; text-transform:uppercase; color:#4f46e5;">Travel Desk</span>',
  footerHtml: 'This is an automated message from Travel Desk. Please don\'t reply directly to this email.<br/>&copy; {{year}} Rubamin Travel Desk.'
});

function getDefinition(key) {
  return BY_KEY.get(key) || null;
}

/** "When is it sent" text (reminders read their schedule from backend/.env). */
function triggerText(definition) {
  return typeof definition.trigger === 'function' ? definition.trigger() : definition.trigger;
}

/** Whether the Main Admin may stop this e-mail (default: yes). */
function canDisable(definition) {
  return definition.canDisable !== false;
}

module.exports = { DEFINITIONS, GROUPS, DEFAULT_LAYOUT, getDefinition, triggerText, canDisable };
