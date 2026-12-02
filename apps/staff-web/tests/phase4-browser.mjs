import { runStaffBrowser } from './staff-browser-session.mjs';
import { checkSheetHorizontalAnchor } from './sheet-horizontal-anchor-browser.mjs';
import { checkCommonSelectAlignment } from './common-select-browser.mjs';
import { checkPersonnelBrowser } from './personnel-browser.mjs';
import { checkRatePolicy } from './rate-policy-browser.mjs';
import { checkBankReconciliation } from './bank-reconciliation-browser.mjs';
import { checkFinanceLedger, checkFinanceLayouts } from './finance-ledger-browser.mjs';
import { checkOperatingRegistersBrowser } from './operating-registers-browser.mjs';
import { checkPhase5EmptyTables } from './phase5-empty-tables.mjs';
import { checkShuttleDispatch } from './shuttle-dispatch-browser.mjs';
import { checkShuttleCrew } from './shuttle-crew-browser.mjs';
import { checkAttendanceDeviceReview } from './attendance-device-browser.mjs';
import { checkTextbookStock } from './textbook-stock-browser.mjs';
import { checkAccessEntry } from './access-entry-browser.mjs';
import { portalAccessBrowser, portalBrowser } from './portal-browser.mjs';
import { checkWorkspaceTree } from "./workspace-tree-browser.mjs";

const requested = process.env.STAFF_PHASE4_SCENARIO;

await runStaffBrowser(
  requested === portalAccessBrowser.name ? [portalAccessBrowser] : [
    checkRatePolicy,
    checkBankReconciliation,
    checkFinanceLedger,
    checkFinanceLayouts,
    checkPersonnelBrowser,
    checkCommonSelectAlignment,
    checkSheetHorizontalAnchor,
    checkOperatingRegistersBrowser,
    checkPhase5EmptyTables,
    checkTextbookStock,
    checkAttendanceDeviceReview,
    checkShuttleCrew,
    checkShuttleDispatch,
    checkAccessEntry,
    portalBrowser,
    checkWorkspaceTree,
  ],
  requested,
);
