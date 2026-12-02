import { runStaffBrowser } from './staff-browser-session.mjs';
import { checkAdmissionBrowser } from './admissions-browser.mjs';
import { checkRegistrationPanel } from './registration.mjs';
import { checkPanelConsumers } from './panel-consumers.mjs';
import { checkLearningBrowser } from './learning-browser.mjs';
import { checkSettlementBrowser } from './settlement-browser.mjs';
import { checkPhase2Layouts } from './phase2-layout.mjs';
import { portalBrowser } from './portal-browser.mjs';

await runStaffBrowser(
  [
    checkRegistrationPanel,
    checkAdmissionBrowser,
    checkLearningBrowser,
    checkSettlementBrowser,
    portalBrowser,
    checkPhase2Layouts,
    checkPanelConsumers,
  ],
  process.env.STAFF_PHASE2_SCENARIO,
);
